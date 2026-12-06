"""The worker's PostgREST and Keycloak client (#67) against a fake HTTP opener."""

import io
import json
import urllib.error
import urllib.parse

import pytest

from records import RasterRecords, RecordsError, ServiceToken

NOW = 1_800_000_000.0
TERMS = [
    {"type": "media_status", "terms": [
        {"text_value": "uploading", "value": "t-uploading"}, {"text_value": "uploaded", "value": "t-uploaded"},
        {"text_value": "processing", "value": "t-processing"}, {"text_value": "ready", "value": "t-ready"},
        {"text_value": "failed", "value": "t-failed"}]},
    {"type": "raster_type", "terms": [
        {"text_value": "dem", "value": "t-dem"}, {"text_value": "orthophoto", "value": "t-ortho"}]},
]


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


class Reply:
    def __init__(self, body):
        self._body = json.dumps(body).encode() if not isinstance(body, bytes) else body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return self._body


def http_error(code, body=b"{}"):
    return urllib.error.HTTPError("http://x", code, "error", {}, io.BytesIO(body))


class Http:
    """Keycloak and PostgREST in one: records every request, answers from a script."""

    def __init__(self):
        self.requests, self.tokens_issued, self.expires_in = [], 0, 300
        self.rows, self.fail_api, self.fail_login = [], [], None

    def __call__(self, request, timeout):
        url = request.full_url
        body = request.data
        if url.startswith("https://kc/"):
            self.requests.append(("LOGIN", url, urllib.parse.parse_qs(body.decode())))
            if self.fail_login:
                raise self.fail_login
            self.tokens_issued += 1
            return Reply({"access_token": f"token-{self.tokens_issued}", "expires_in": self.expires_in})
        self.requests.append((request.get_method(), url, json.loads(body) if body else None,
                              dict(request.header_items())))
        if self.fail_api:
            raise self.fail_api.pop(0)
        if "/list_terms" in url:
            return Reply(TERMS)
        return Reply(self.rows)

    def api(self):
        return [r for r in self.requests if r[0] != "LOGIN" and "/list_terms" not in r[1]]


@pytest.fixture
def http():
    return Http()


@pytest.fixture
def records(http):
    clock = Clock()
    token = ServiceToken("https://kc/token", "ikaros-raster-ingest", "s3cret", opener=http, clock=clock)
    client = RasterRecords("http://postgrest:3000/", token, opener=http, clock=clock)
    client.clock = clock
    return client


def query(url):
    return urllib.parse.parse_qs(urllib.parse.urlparse(url).query)


def test_login_uses_client_credentials_and_the_token_is_sent(http, records):
    records.with_status("uploaded")
    login = http.requests[0]
    assert login[2] == {"grant_type": ["client_credentials"], "client_id": ["ikaros-raster-ingest"],
                        "client_secret": ["s3cret"]}
    assert all(r[3]["Authorization"] == "Bearer token-1" for r in http.requests[1:])


def test_token_is_reused_until_shortly_before_it_expires(http, records):
    records.with_status("uploaded")
    records.clock.now += 239          # 300 s lifetime, 60 s margin
    records.with_status("uploaded")
    assert http.tokens_issued == 1
    records.clock.now += 1
    records.with_status("uploaded")
    assert http.tokens_issued == 2
    assert http.api()[-1][3]["Authorization"] == "Bearer token-2"


def test_a_401_gets_one_retry_with_a_new_token(http, records):
    records.with_status("uploaded")
    http.fail_api = [http_error(401)]
    records.with_status("uploaded")
    assert http.tokens_issued == 2
    http.fail_api = [http_error(401), http_error(401)]
    with pytest.raises(RecordsError, match="401"):
        records.with_status("uploaded")
    assert http.tokens_issued == 3


def test_failed_login_does_not_show_the_secret(http, records):
    http.fail_login = http_error(401, b'{"error":"unauthorized_client","client_secret":"s3cret"}')
    with pytest.raises(RecordsError) as caught:
        records.with_status("uploaded")
    assert "s3cret" not in str(caught.value) and "401" in str(caught.value)


def test_with_status_filters_by_term_and_orders_oldest_first(http, records):
    http.rows = [{"uuid": "a"}]
    assert records.with_status("uploaded", limit=5) == [{"uuid": "a"}]
    method, url, body, _ = http.api()[-1]
    assert method == "GET" and url.startswith("http://postgrest:3000/edit_raster?")
    assert query(url) == {"status": ["eq.t-uploaded"], "select": ["uuid,raster_type,updated_at,clip"],
                          "order": ["updated_at.asc.nullsfirst"], "limit": ["5"]}


def test_older_than_becomes_a_timestamp_filter(http, records):
    records.with_status("processing", older_than=NOW - 3600)
    assert query(http.api()[-1][1])["updated_at"] == ["lt.2027-01-15T07:00:00+00:00"]
    assert "%2B00%3A00" in http.api()[-1][1]  # the + must be encoded, or it reads as a space


def test_move_is_conditional_on_the_current_status(http, records):
    http.rows = [{"uuid": "a"}]
    assert records.move("a", "uploaded", "processing", processing_error=None) is True
    method, url, body, headers = http.api()[-1]
    assert method == "PATCH"
    assert query(url) == {"uuid": ["eq.a"], "status": ["eq.t-uploaded"]}
    assert body == {"status": "t-processing", "processing_error": None,
                    "updated_at": "2027-01-15T08:00:00+00:00"}
    assert headers["Prefer"] == "return=representation"


def test_move_reports_when_nothing_changed(http, records):
    http.rows = []
    assert records.move("a", "uploaded", "processing") is False


def test_move_carries_the_extra_columns(http, records):
    http.rows = [{"uuid": "a"}]
    records.move("a", "processing", "ready", geom="SRID=32635;MULTIPOLYGON EMPTY", file_metadata={"band_count": 1})
    body = http.api()[-1][2]
    assert body["geom"] == "SRID=32635;MULTIPOLYGON EMPTY" and body["file_metadata"] == {"band_count": 1}
    assert body["status"] == "t-ready"


def test_nan_is_refused_rather_than_sent_as_invalid_json(http, records):
    with pytest.raises(ValueError):
        records.move("a", "processing", "ready", file_metadata={"nodata": float("nan")})


def test_terms_are_fetched_once(http, records):
    records.with_status("uploaded")
    records.move("a", "uploaded", "processing")
    assert records.raster_type("t-dem") == "dem"
    assert records.raster_type("t-ortho") == "orthophoto"
    assert records.raster_type(None) is None and records.raster_type("t-other") is None
    assert len([r for r in http.requests if "/list_terms" in r[1]]) == 1
    assert query(http.requests[1][1])["type"] == ["in.(media_status,raster_type)"]


def test_unknown_status_and_missing_vocabulary(http, records):
    with pytest.raises(RecordsError, match="'archived' is missing"):
        records.with_status("archived")
    TERMS[0]["terms"], kept = [], TERMS[0]["terms"]
    try:
        fresh = RasterRecords("http://postgrest:3000", records._token, opener=http)
        with pytest.raises(RecordsError, match="migration 074"):
            fresh.with_status("uploaded")
    finally:
        TERMS[0]["terms"] = kept


def test_api_errors_are_readable(http, records):
    records.with_status("uploaded")
    http.fail_api = [http_error(403, b'{"message":"permission denied for view edit_raster"}')]
    with pytest.raises(RecordsError, match="403 permission denied for view edit_raster"):
        records.move("a", "uploaded", "processing")
    http.fail_api = [urllib.error.URLError("connection refused")]
    with pytest.raises(RecordsError, match="could not be reached"):
        records.with_status("uploaded")
