"""
Upload authentication (#49, step 2). Runs without S3, Keycloak or main.py:

    pytest --noconftest tests/test_auth.py

Tokens are signed with throwaway RSA keys; the public key is given as a JWK,
the same shape as PGRST_JWT_SECRET.
"""

import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

import auth
from auth import (
    DEFAULT_CLIENT, UploadAuth, client_from_role_claim_key, load_keys,
    require_raster_reader, require_uploader, upload_auth_from_env,
)

ISSUER = "https://keros.example/auth/realms/ikaros"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def jwk_of(private_key, kid="k1"):
    data = RSAAlgorithm.to_jwk(private_key.public_key(), as_dict=True)
    if kid is not None:
        data["kid"] = kid
    return data


JWK = json.dumps(jwk_of(KEY))                                        # as in PGRST_JWT_SECRET
JWKS = json.dumps({"keys": [jwk_of(KEY, "k1"), jwk_of(OTHER_KEY, "k2")]})


def make_token(roles=("user",), client=DEFAULT_CLIENT, key=KEY, kid="k1", issuer=ISSUER,
               expires_in=300, algorithm="RS256"):
    claims = {"exp": int(time.time()) + expires_in, "aud": "account",
              "resource_access": {client: {"roles": list(roles)}}}
    if issuer is not None:
        claims["iss"] = issuer
    signing_key = key if algorithm == "RS256" else "a-shared-secret-of-at-least-32-bytes!"
    return jwt.encode(claims, signing_key, algorithm=algorithm,
                      headers={"kid": kid} if kid is not None else None)


def status_of(upload_auth, token=None, header=None):
    try:
        upload_auth.verify(header if header is not None else f"Bearer {token}")
    except HTTPException as exc:
        return exc.status_code
    return 200


# --- keys and settings ---------------------------------------------------------

def test_load_keys_accepts_a_jwk_or_a_jwks_as_json_or_dict():
    assert list(load_keys(JWK)) == ["k1"]
    assert list(load_keys(json.loads(JWK))) == ["k1"]
    assert sorted(load_keys(JWKS)) == ["k1", "k2"]


@pytest.mark.parametrize("bad", [None, "", "not json", "{}", '{"kty": "RSA"}', '{"keys": []}'])
def test_load_keys_rejects_unusable_values(bad):
    with pytest.raises(ValueError):
        load_keys(bad)


@pytest.mark.parametrize("claim_key,client", [
    ("$.resource_access.ikaros.roles[0]", "ikaros"),      # PostgREST 16
    (".resource_access.ikaros.roles[0]", "ikaros"),       # before 16
    ('$.resource_access["my-client"].roles[0]', "my-client"),
    ("$.realm_access.roles[0]", None),
    ("", None),
    (None, None),
])
def test_client_from_role_claim_key(claim_key, client):
    assert client_from_role_claim_key(claim_key) == client


def test_settings_from_the_environment():
    off = upload_auth_from_env({"UPLOAD_AUTH": "off"})
    assert off.disabled and off.configured

    empty = upload_auth_from_env({})
    assert not empty.disabled and not empty.configured

    from_pgrst = upload_auth_from_env({
        "UPLOAD_AUTH_JWK": JWK,
        "UPLOAD_AUTH_ROLE_CLAIM_KEY": '$.resource_access["keros-app"].roles[0]',
        "UPLOAD_AUTH_CLIENT": "", "UPLOAD_AUTH_ROLES": "", "UPLOAD_AUTH_ISSUER": "",
    })
    assert from_pgrst.configured
    assert from_pgrst.client == "keros-app"          # taken from PostgREST's claim key
    assert from_pgrst.issuer is None                  # issuer check off unless set
    assert {"user", "read_write"} <= from_pgrst.roles

    explicit = upload_auth_from_env({"UPLOAD_AUTH_JWK": JWK, "UPLOAD_AUTH_CLIENT": "other",
                                     "UPLOAD_AUTH_ROLE_CLAIM_KEY": "$.resource_access.ikaros.roles[0]"})
    assert explicit.client == "other"


# --- verification --------------------------------------------------------------

def test_a_valid_token_with_an_upload_role_passes():
    claims = UploadAuth(jwk=JWK).verify(f"Bearer {make_token()}")
    assert claims["resource_access"][DEFAULT_CLIENT]["roles"] == ["user"]


@pytest.mark.parametrize("role", ["user", "specialist", "superuser", "admin", "read_write"])
def test_every_default_upload_role_passes(role):
    assert status_of(UploadAuth(jwk=JWK), make_token(roles=[role])) == 200


@pytest.mark.parametrize("roles,client", [
    (["read_only"], DEFAULT_CLIENT),
    (["anonymous"], DEFAULT_CLIENT),
    ([], DEFAULT_CLIENT),
    (["admin"], "some-other-client"),   # the role must be on our client
])
def test_no_upload_role_is_forbidden(roles, client):
    assert status_of(UploadAuth(jwk=JWK), make_token(roles=roles, client=client)) == 403


@pytest.mark.parametrize("header", ["", "Bearer", "Bearer   ", "Basic dXNlcjpwYXNz", "Token abc"])
def test_a_missing_or_non_bearer_header_is_unauthorized(header):
    with pytest.raises(HTTPException) as exc:
        UploadAuth(jwk=JWK).verify(header)
    assert exc.value.status_code == 401
    assert exc.value.headers["WWW-Authenticate"] == "Bearer"
    with pytest.raises(HTTPException):
        UploadAuth(jwk=JWK).verify(None)


@pytest.mark.parametrize("token", [
    make_token(key=OTHER_KEY),             # right kid, wrong key: signature fails
    make_token(kid="unknown"),             # a key the configuration doesn't have
    make_token(expires_in=-120),           # expired (beyond the 30 s leeway)
    make_token(algorithm="HS256"),         # algorithm confusion: only the key's RS256
    "not-a-jwt",
])
def test_invalid_tokens_are_unauthorized(token):
    assert status_of(UploadAuth(jwk=JWK), token) == 401


def test_the_issuer_is_checked_only_when_configured():
    other_issuer = make_token(issuer="https://elsewhere.example/realms/x")
    assert status_of(UploadAuth(jwk=JWK), other_issuer) == 200          # as PostgREST
    checked = UploadAuth(jwk=JWK, issuer=ISSUER)
    assert status_of(checked, make_token()) == 200
    assert status_of(checked, other_issuer) == 401
    assert status_of(checked, make_token(issuer=None)) == 401            # iss required then


def test_key_ids_select_the_key_and_a_lone_key_needs_none():
    jwks = UploadAuth(jwk=JWKS)
    assert status_of(jwks, make_token(key=OTHER_KEY, kid="k2")) == 200
    assert status_of(jwks, make_token(kid=None)) == 401                  # ambiguous: two keys
    assert status_of(UploadAuth(jwk=JWK), make_token(kid=None)) == 200   # one key
    no_kid = UploadAuth(jwk=json.dumps(jwk_of(KEY, kid=None)))
    assert status_of(no_kid, make_token(kid="anything")) == 200          # a key without kid


def test_not_configured_is_503_so_the_app_retries():
    for upload_auth in (UploadAuth(), UploadAuth(jwk="not json"), UploadAuth(jwk=JWK, roles="")):
        assert status_of(upload_auth, make_token()) == 503
    assert "not a usable" in UploadAuth(jwk="not json").key_error


def test_disabled_lets_everything_through():
    assert UploadAuth(disabled=True).verify(None) is None


def test_the_dependency_guards_a_route(monkeypatch):
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth(jwk=JWK))
    app = FastAPI()

    @app.post("/", dependencies=[Depends(require_uploader)])
    def upload():
        return {"ok": True}

    client = TestClient(app)
    assert client.post("/").status_code == 401
    assert client.post("/", headers={"Authorization": f"Bearer {make_token(roles=['read_only'])}"}).status_code == 403
    assert client.post("/", headers={"Authorization": f"Bearer {make_token()}"}).status_code == 200


# --- /auth/raster: the nginx auth_request for raster tiles and files (#68) ------

def raster_client(monkeypatch, upload_auth=None):
    monkeypatch.setattr(auth, "UPLOAD_AUTH", upload_auth or UploadAuth(jwk=JWK))
    app = FastAPI()

    @app.get("/auth/raster", status_code=204, dependencies=[Depends(require_raster_reader)])
    def raster_auth():
        return None

    return TestClient(app)


def test_raster_reading_needs_a_token(monkeypatch):
    client = raster_client(monkeypatch)
    assert client.get("/auth/raster").status_code == 401
    assert client.get("/auth/raster", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_raster_reading_is_open_to_every_role_that_may_write_and_to_read_only(monkeypatch):
    client = raster_client(monkeypatch)
    for role in ("user", "specialist", "superuser", "admin", "read_write", "read_only"):
        assert client.get("/auth/raster", headers={"Authorization": f"Bearer {make_token(roles=[role])}"}).status_code == 204, role


def test_raster_reading_is_refused_to_an_account_with_no_known_role(monkeypatch):
    client = raster_client(monkeypatch)
    for roles in ([], ["offline_access"]):
        forbidden = client.get("/auth/raster", headers={"Authorization": f"Bearer {make_token(roles=roles)}"})
        assert forbidden.status_code == 403, roles
        assert forbidden.json()["detail"] == "Your account may not read rasters."


def test_read_only_still_may_not_upload():
    reader = {"Authorization": f"Bearer {make_token(roles=['read_only'])}"}["Authorization"]
    with pytest.raises(HTTPException) as refused:
        UploadAuth(jwk=JWK).verify(reader)
    assert refused.value.status_code == 403
    assert UploadAuth(jwk=JWK).verify(reader, reading=True)["exp"]


def test_the_read_roles_can_be_set_and_never_shut_out_a_role_that_may_write():
    custom = upload_auth_from_env({"UPLOAD_AUTH_JWK": JWK, "UPLOAD_AUTH_ROLES": "admin", "RASTER_READ_ROLES": "guest, viewer"})
    assert custom.roles == {"admin"}
    assert custom.read_roles == {"admin", "guest", "viewer"}
    assert upload_auth_from_env({"UPLOAD_AUTH_JWK": JWK}).read_roles == {
        "user", "specialist", "superuser", "admin", "read_write", "read_only"}


def test_raster_reading_is_not_open_when_auth_is_off_by_accident(monkeypatch):
    # Not configured (no key): 503, never a free pass.
    client = raster_client(monkeypatch, UploadAuth())
    assert client.get("/auth/raster", headers={"Authorization": f"Bearer {make_token()}"}).status_code == 503
