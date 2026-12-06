"""
The raster records as the ingest worker sees them (#67): through PostgREST,
as the `raster_ingest` role.

The worker has no database login. It gets a token for its Keycloak service
account (client credentials) and calls PostgREST like any other client, so
the grants of migration 074 are what limit it: it can read api.edit_raster
and api.list_terms, and write only status, geom, filename, updated_at,
file_metadata and processing_error.

Taking a job is one conditional update ("set Processing where uuid = X and
status is still Uploaded"); whoever gets the row back has the job. That does
what SELECT ... FOR UPDATE SKIP LOCKED would, without a database connection.
"""

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

TIMEOUT_SECONDS = 30
TOKEN_MARGIN_SECONDS = 60
VIEW = "/edit_raster"


class RecordsError(Exception):
    """Keycloak or PostgREST refused or could not be reached."""


def iso(moment):
    return datetime.fromtimestamp(moment, timezone.utc).isoformat()


class ServiceToken:
    """A Keycloak client-credentials token, fetched again shortly before it expires."""

    def __init__(self, token_url, client_id, client_secret, opener=urllib.request.urlopen, clock=time.time):
        self.token_url, self.client_id, self.client_secret = token_url, client_id, client_secret
        self._open, self._clock = opener, clock
        self._token, self._expires = None, 0

    def forget(self):
        self._token = None

    def get(self):
        if self._token and self._clock() < self._expires:
            return self._token
        form = urllib.parse.urlencode({
            "grant_type": "client_credentials",
            "client_id": self.client_id,
            "client_secret": self.client_secret,
        }).encode("ascii")
        request = urllib.request.Request(self.token_url, data=form, method="POST")
        try:
            with self._open(request, timeout=TIMEOUT_SECONDS) as response:
                reply = json.loads(response.read())
        except urllib.error.HTTPError as exc:
            # Never the body or the form: they can carry the secret.
            raise RecordsError(f"Keycloak refused the worker's login ({exc.code}). Check the client id and secret.")
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise RecordsError(f"Keycloak could not be reached: {exc}")
        self._token = reply["access_token"]
        self._expires = self._clock() + max(0, int(reply.get("expires_in", 60)) - TOKEN_MARGIN_SECONDS)
        return self._token


class RasterRecords:
    def __init__(self, base_url, token, opener=urllib.request.urlopen, clock=time.time):
        self.base_url = (base_url or "").rstrip("/")
        self._token, self._open, self._clock = token, opener, clock
        self._terms = None  # {vocabulary type: {text_value: term uuid}}

    # -- HTTP ---------------------------------------------------------------

    def _request(self, method, path, body=None, retry=True):
        headers = {"Accept": "application/json", "Authorization": f"Bearer {self._token.get()}"}
        data = None
        if body is not None:
            data = json.dumps(body, allow_nan=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
            headers["Prefer"] = "return=representation"
        request = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self._open(request, timeout=TIMEOUT_SECONDS) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 401 and retry:
                self._token.forget()
                return self._request(method, path, body, retry=False)
            detail = ""
            try:
                detail = json.loads(exc.read()).get("message", "")
            except Exception:
                pass
            raise RecordsError(f"The database API answered {exc.code} {detail}".strip())
        except (urllib.error.URLError, OSError) as exc:
            raise RecordsError(f"The database API could not be reached: {exc}")
        return json.loads(raw) if raw else []

    def _query(self, **filters):
        return VIEW + "?" + urllib.parse.urlencode(filters)

    # -- vocabulary ---------------------------------------------------------

    def _vocab(self):
        if self._terms is None:
            rows = self._request("GET", "/list_terms?type=in.(media_status,raster_type)&select=type,terms")
            terms = {row["type"]: {t["text_value"]: t["value"] for t in (row.get("terms") or [])
                                   if t.get("text_value")} for row in rows}
            if not terms.get("media_status"):
                raise RecordsError("The media_status vocabulary is missing (migration 074).")
            self._terms = terms
        return self._terms

    def status_term(self, status):
        try:
            return self._vocab()["media_status"][status]
        except KeyError:
            raise RecordsError(f"The media_status term '{status}' is missing.")

    def raster_type(self, term):
        """The text_value (dem, orthophoto) of a raster_type term uuid, or None."""
        for text, value in self._vocab().get("raster_type", {}).items():
            if value == term:
                return text
        return None

    # -- records ------------------------------------------------------------

    def with_status(self, status, older_than=None, limit=20):
        """Records in a status, oldest change first; optionally only those untouched since a time."""
        filters = {"status": f"eq.{self.status_term(status)}", "select": "uuid,raster_type,updated_at,clip",
                   "order": "updated_at.asc.nullsfirst", "limit": str(limit)}
        if older_than is not None:
            filters["updated_at"] = f"lt.{iso(older_than)}"
        return self._request("GET", self._query(**filters))

    def move(self, file_id, from_status, to_status, **fields):
        """Change a record's status if it is still `from_status`. True if this call changed it."""
        body = dict(fields)
        body["status"] = self.status_term(to_status)
        body["updated_at"] = iso(self._clock())
        rows = self._request("PATCH", self._query(uuid=f"eq.{file_id}",
                                                  status=f"eq.{self.status_term(from_status)}"), body=body)
        return bool(rows)
