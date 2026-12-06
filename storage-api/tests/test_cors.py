"""
CORS for the native app. Runs without S3 or the rest of main.py:

    pytest --noconftest tests/test_cors.py
"""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from cors import DEFAULT_CORS_ORIGINS, add_cors, parse_flag, parse_origins

APP_ORIGIN = "capacitor://localhost"


def make_client(origins, origin_from_proxy=False):
    app = FastAPI()
    add_cors(app, origins, origin_from_proxy=origin_from_proxy)

    @app.post("/")
    def upload():
        return {"message": "File uploaded successfully"}

    return TestClient(app)


def test_parse_origins():
    assert parse_origins(" capacitor://localhost , https://localhost/ ,,") == [
        "capacitor://localhost",
        "https://localhost",
    ]
    assert parse_origins("") == []
    assert parse_origins(None) == []
    assert parse_origins(DEFAULT_CORS_ORIGINS) == [APP_ORIGIN]


def test_preflight_from_the_app_is_allowed():
    client = make_client([APP_ORIGIN])
    r = client.options(
        "/",
        headers={
            "Origin": APP_ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,authorization",
        },
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == APP_ORIGIN
    assert "POST" in r.headers["access-control-allow-methods"]


# A multipart POST is a "simple" request: no preflight, but without this header
# on the reply the app cannot read it and reports the upload as failed.
def test_actual_response_carries_the_allow_origin_header():
    client = make_client([APP_ORIGIN])
    r = client.post("/", headers={"Origin": APP_ORIGIN})
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == APP_ORIGIN


def test_other_origins_get_no_allow_header():
    client = make_client([APP_ORIGIN])
    r = client.post("/", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in r.headers


def test_empty_origin_list_disables_cors():
    client = make_client([])
    r = client.post("/", headers={"Origin": APP_ORIGIN})
    assert "access-control-allow-origin" not in r.headers


# --- Behind a proxy that adds Access-Control-Allow-Origin itself (Keros) ------
# Browsers reject the header when it appears twice, so storage-api must leave it
# out, while still answering the preflight that the Authorization header triggers.

PREFLIGHT_HEADERS = {
    "Origin": APP_ORIGIN,
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "content-type,authorization",
}


def test_parse_flag():
    for truthy in ("1", "true", "TRUE", " yes ", "on"):
        assert parse_flag(truthy), truthy
    for falsy in ("", None, "0", "false", "no", "off", "maybe"):
        assert not parse_flag(falsy), falsy


def test_proxy_mode_preflight_omits_allow_origin_but_answers_the_rest():
    client = make_client([APP_ORIGIN], origin_from_proxy=True)
    r = client.options("/", headers=PREFLIGHT_HEADERS)
    assert r.status_code == 200
    assert "access-control-allow-origin" not in r.headers
    assert "POST" in r.headers["access-control-allow-methods"]
    assert "authorization" in r.headers["access-control-allow-headers"].lower()


def test_proxy_mode_actual_response_omits_allow_origin():
    client = make_client([APP_ORIGIN], origin_from_proxy=True)
    r = client.post("/", headers={"Origin": APP_ORIGIN})
    assert r.status_code == 200
    assert r.json()["message"] == "File uploaded successfully"
    assert "access-control-allow-origin" not in r.headers


def test_without_proxy_mode_the_header_is_still_sent():
    client = make_client([APP_ORIGIN])
    r = client.options("/", headers=PREFLIGHT_HEADERS)
    assert r.headers["access-control-allow-origin"] == APP_ORIGIN


# --- tus raster upload (#66): the native app uploads cross-origin ---------------

def test_preflight_allows_the_tus_methods_and_headers():
    client = make_client([APP_ORIGIN])
    for method in ("PATCH", "HEAD", "DELETE", "POST"):
        r = client.options(
            "/",
            headers={
                "Origin": APP_ORIGIN,
                "Access-Control-Request-Method": method,
                "Access-Control-Request-Headers": "authorization,tus-resumable,upload-offset,upload-length,upload-metadata,content-type",
            },
        )
        assert r.status_code == 200, method
        assert method in r.headers["access-control-allow-methods"], method
        assert "upload-offset" in r.headers["access-control-allow-headers"].lower()


def test_tus_response_headers_are_readable_cross_origin():
    client = make_client([APP_ORIGIN])
    r = client.post("/", headers={"Origin": APP_ORIGIN})
    exposed = {h.strip().lower() for h in r.headers["access-control-expose-headers"].split(",")}
    # Without these the tus client cannot find the upload or learn where to resume.
    for header in ("location", "upload-offset", "upload-length", "tus-resumable", "raster-registered"):
        assert header in exposed, header
