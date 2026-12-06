"""
The raster record behind an upload (#66), read and written through PostgREST.

storage-api has no database login. It calls PostgREST with the bearer token
the uploader sent, so the database decides what that person may see and
change, the audit log names them, and no secret lives here. A token is only
ever used within the request that carried it (each tus chunk is its own
request with a fresh token), so a long upload does not outlive it.

The record's state is the inherited `status` column, a vocab.terms value of
type `media_status` (migration 074). Code speaks the terms' text_value
(uploading, uploaded, processing, ready, failed) and this module translates.
"""

import json
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

STATUS_TYPE = "media_status"
TIMEOUT_SECONDS = 15


class RecordsError(Exception):
    """PostgREST refused or could not be reached. `status` is the HTTP status to answer with."""

    def __init__(self, status, detail):
        super().__init__(detail)
        self.status = status
        self.detail = detail


class RasterRecords:
    def __init__(self, base_url, opener=urllib.request.urlopen):
        self.base_url = (base_url or "").rstrip("/")
        self._open = opener
        self._terms = None  # {text_value: term uuid}

    def _request(self, method, path, authorization, body=None, prefer=None):
        headers = {"Accept": "application/json"}
        if authorization:
            headers["Authorization"] = authorization
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if prefer:
            headers["Prefer"] = prefer
        request = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self._open(request, timeout=TIMEOUT_SECONDS) as response:
                raw = response.read()
        except urllib.error.HTTPError as exc:
            # The uploader's own 401/403 go back as they are: the app retries a
            # 401 with a fresh token and shows a 403 as refused.
            if exc.code == 401:
                raise RecordsError(401, "Your session has expired. Log in again.")
            if exc.code == 403:
                raise RecordsError(403, "Your account may not edit raster records.")
            raise RecordsError(502, f"The database API answered {exc.code}.")
        except (urllib.error.URLError, OSError) as exc:
            raise RecordsError(502, f"The database API could not be reached: {exc}")
        return json.loads(raw) if raw else None

    def _status_terms(self, authorization):
        if self._terms is None:
            rows = self._request(
                "GET", f"/list_terms?type=eq.{STATUS_TYPE}&select=terms", authorization) or []
            terms = {t["text_value"]: t["value"]
                     for row in rows for t in (row.get("terms") or []) if t.get("text_value")}
            if not terms:
                raise RecordsError(502, "The media_status vocabulary is missing (migration 074).")
            self._terms = terms
        return self._terms

    def get(self, file_id, authorization):
        """{'uuid', 'status' (text_value or None)} for a raster record, or None if not visible."""
        query = urllib.parse.urlencode({"uuid": f"eq.{file_id}", "select": "uuid,status"})
        rows = self._request("GET", f"/edit_raster?{query}", authorization) or []
        if not rows:
            return None
        term = rows[0].get("status")
        status = None
        if term is not None:
            by_value = {value: text for text, value in self._status_terms(authorization).items()}
            status = by_value.get(term)
        return {"uuid": rows[0]["uuid"], "status": status}

    def set_status(self, file_id, authorization, status, **fields):
        """Set the record's status (a text_value, or None to clear it) and any other columns."""
        body = dict(fields)
        body["status"] = None if status is None else self._term(status, authorization)
        body["updated_at"] = datetime.now(timezone.utc).isoformat()
        query = urllib.parse.urlencode({"uuid": f"eq.{file_id}"})
        rows = self._request("PATCH", f"/edit_raster?{query}", authorization, body=body,
                             prefer="return=representation")
        if not rows:
            raise RecordsError(404, "The raster record no longer exists.")

    def _term(self, status, authorization):
        terms = self._status_terms(authorization)
        if status not in terms:
            raise RecordsError(502, f"The media_status term '{status}' is missing.")
        return terms[status]
