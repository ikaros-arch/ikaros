"""
Authentication for uploads (#49, step 2).

The frontend already sends the user's Keycloak access token on every upload
(axios interceptor in App.jsx; the offline queue posts through axios too).
storage-api accepts exactly the tokens PostgREST accepts, from the same settings:

- The signature is checked against PGRST_JWT_SECRET (passed in as
  UPLOAD_AUTH_JWK): the realm's public key as a JWK, or a JWKS with several
  keys, matched on the token's key id. No network call to Keycloak. After a key
  rotation, update PGRST_JWT_SECRET once and recreate both postgrest and
  storage-api.
- The role must be one of UPLOAD_AUTH_ROLES in resource_access.<client>.roles,
  where <client> is read from PGRST_ROLE_CLAIM_KEY (passed in as
  UPLOAD_AUTH_ROLE_CLAIM_KEY), e.g. `$.resource_access.ikaros.roles[0]`.
- `exp` is required. `iss` is checked only if UPLOAD_AUTH_ISSUER is set:
  PostgREST doesn't check it, and the realm's own key already identifies it.

Reading rasters (/auth/raster, #68) uses the same check with a wider role
list: every role that may upload, plus RASTER_READ_ROLES (default read_only),
so an account that may only look still sees the rasters on the maps.

Status codes follow what the offline queue expects (app/src/offline/flush.js):
401 (missing/invalid/expired token) and 5xx are retried; 403 (valid token, no
upload role) is shown as refused. Missing configuration answers 503, never a
refusal that would drop queued photos. UPLOAD_AUTH=off disables the check
(local development only).
"""

import json
import logging
import os
import re

import jwt
from jwt.exceptions import InvalidTokenError, PyJWTError
from fastapi import Header, HTTPException

logger = logging.getLogger(__name__)

# Keros ladder: user, specialist, superuser, admin may write media
# (scripts/schema-migration/keros/053_access_control_roles.sql); MIMA: read_write, admin.
DEFAULT_UPLOAD_ROLES = "user,specialist,superuser,admin,read_write"
# Roles that may look but not write: admitted for reading rasters only.
DEFAULT_RASTER_READ_ROLES = "read_only"
DEFAULT_CLIENT = "ikaros"
CLOCK_LEEWAY_SECONDS = 30

# resource_access.<client>.roles in a PostgREST role claim key, dotted or bracketed:
# `$.resource_access.ikaros.roles[0]`, `.resource_access.ikaros.roles[0]`,
# `$.resource_access["ikaros"].roles[0]`.
_CLAIM_CLIENT_RE = re.compile(
    r"resource_access(?:\.([A-Za-z0-9_-]+)|\[[\"']([^\"']+)[\"']\])\.roles"
)


def client_from_role_claim_key(claim_key):
    """The Keycloak client in a PostgREST role claim key, or None."""
    match = _CLAIM_CLIENT_RE.search(claim_key or "")
    return (match.group(1) or match.group(2)) if match else None


def load_keys(jwk):
    """Public keys from a JWK or JWKS (JSON string or dict) -> {kid: PyJWK}.

    Raises ValueError if the value isn't a usable JWK/JWKS.
    """
    if not jwk:
        raise ValueError("no key configured")
    try:
        data = json.loads(jwk) if isinstance(jwk, str) else jwk
        if isinstance(data, dict) and "keys" in data:
            keys = jwt.PyJWKSet.from_dict(data).keys
        else:
            keys = [jwt.PyJWK.from_dict(data)]
    except (ValueError, TypeError, KeyError, PyJWTError) as exc:
        raise ValueError(f"not a usable JWK/JWKS: {exc}") from exc
    return {key.key_id: key for key in keys}


class UploadAuth:
    def __init__(self, jwk=None, issuer=None, client=DEFAULT_CLIENT,
                 roles=DEFAULT_UPLOAD_ROLES, disabled=False, read_roles=DEFAULT_RASTER_READ_ROLES):
        self.disabled = disabled
        self.issuer = (issuer or "").strip() or None
        self.client = (client or DEFAULT_CLIENT).strip()
        self.roles = {r.strip() for r in (roles or "").split(",") if r.strip()}
        # Reading is never narrower than writing.
        self.read_roles = self.roles | {r.strip() for r in (read_roles or "").split(",") if r.strip()}
        self.key_error = None
        try:
            self.keys = load_keys(jwk)
        except ValueError as exc:
            self.keys, self.key_error = {}, str(exc)

    @property
    def configured(self):
        return self.disabled or bool(self.keys and self.roles)

    def _key_for(self, token):
        kid = jwt.get_unverified_header(token).get("kid")
        if kid is not None and kid in self.keys:
            return self.keys[kid]
        # A single key without a kid (or a token without one) is used as is,
        # as PostgREST does.
        if len(self.keys) == 1 and (kid is None or None in self.keys):
            return next(iter(self.keys.values()))
        raise InvalidTokenError("token signed with an unknown key")

    def verify(self, authorization, forbidden="Your account may not upload files.", reading=False):
        """Return the token's claims, or raise HTTPException (401/403/503).

        `reading` admits the read-only roles too (raster tiles); everything
        else about the check is the same.

        `forbidden` is the 403 message: the same role ladder guards uploads and,
        via /auth/raster, reading rasters (#68).
        """
        if self.disabled:
            return None
        if not self.configured:
            raise HTTPException(status_code=503, detail="Upload authentication is not configured.")
        scheme, _, token = (authorization or "").partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            raise _unauthorized("Missing bearer token.")
        token = token.strip()
        try:
            key = self._key_for(token)
            claims = jwt.decode(
                token,
                key.key,
                algorithms=[key.algorithm_name],  # the key's own algorithm (RS256)
                issuer=self.issuer,
                leeway=CLOCK_LEEWAY_SECONDS,
                # Keycloak access tokens usually carry aud=account; PostgREST
                # doesn't check the audience either.
                options={"require": ["exp"] + (["iss"] if self.issuer else []),
                         "verify_aud": False,
                         "verify_iss": bool(self.issuer)},
            )
        except InvalidTokenError as exc:
            raise _unauthorized(f"Invalid token: {exc}")
        roles = claims.get("resource_access", {}).get(self.client, {}).get("roles", [])
        if not (self.read_roles if reading else self.roles).intersection(roles):
            raise HTTPException(status_code=403, detail=forbidden)
        return claims


def _unauthorized(detail):
    return HTTPException(status_code=401, detail=detail, headers={"WWW-Authenticate": "Bearer"})


def upload_auth_from_env(env=os.environ):
    """Build UploadAuth from the environment (PostgREST's key and role claim key)."""
    disabled = (env.get("UPLOAD_AUTH") or "").strip().lower() in ("off", "false", "0", "no", "disabled")
    auth = UploadAuth(
        jwk=env.get("UPLOAD_AUTH_JWK"),
        issuer=env.get("UPLOAD_AUTH_ISSUER"),
        client=(env.get("UPLOAD_AUTH_CLIENT")
                or client_from_role_claim_key(env.get("UPLOAD_AUTH_ROLE_CLAIM_KEY"))
                or DEFAULT_CLIENT),
        roles=env.get("UPLOAD_AUTH_ROLES") or DEFAULT_UPLOAD_ROLES,
        read_roles=env.get("RASTER_READ_ROLES") or DEFAULT_RASTER_READ_ROLES,
        disabled=disabled,
    )
    if disabled:
        logger.warning("UPLOAD_AUTH=off: uploads are NOT authenticated (development only).")
    elif not auth.configured:
        logger.error("Upload auth is not configured (UPLOAD_AUTH_JWK, i.e. PGRST_JWT_SECRET: %s): "
                     "all uploads will be answered 503.", auth.key_error or "no upload roles")
    else:
        logger.info("Upload auth: key id(s) %s, client %s, roles %s, issuer check %s.",
                    ", ".join(str(k) for k in auth.keys), auth.client,
                    ", ".join(sorted(auth.roles)), auth.issuer or "off")
    return auth


UPLOAD_AUTH = upload_auth_from_env()


def require_uploader(authorization: str = Header(None)):
    """FastAPI dependency for the upload route."""
    return UPLOAD_AUTH.verify(authorization)


def require_raster_reader(authorization: str = Header(None)):
    """FastAPI dependency for /auth/raster: the nginx auth_request behind raster tiles.

    Same token check as uploads, admitting every role that may write and the
    read-only roles as well, so the web app, the native app and QGIS (an "API
    Header" authentication configuration sending `Authorization: Bearer
    <token>`) are all admitted by one rule. Anonymous access is deliberately
    not allowed, and neither is a signed-in account with no role at all.
    """
    return UPLOAD_AUTH.verify(authorization, forbidden="Your account may not read rasters.", reading=True)
