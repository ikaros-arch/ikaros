import json
from tests.conftest import GROUP_ID, FILE_ID, FILE_NAME, FILE_PATH

def test_upload_file(test_client, check_s3_connection, setup_test_file):
    """
    Test the file upload endpoint.
    """

    with open(FILE_PATH, "rb") as f:
        response = test_client.post(
            "/upload",
            files={"file": (FILE_NAME, f, "text/plain")},
            data={
                "group_id": GROUP_ID, 
                "file_id": FILE_ID, 
                "file_description": "Test file", 
                "file_author": "Test author"
            }
        )

    print(response.json())
    assert response.status_code == 200
    assert response.json()["message"] == "File uploaded successfully"

def test_read_routes_are_gone(test_client):
    """
    /download and /metadata were removed (#49): they read straight from
    STORAGE_PATH (the host's /data, which also holds backups) without auth.
    """
    for path in (
        "/download/backups/backup.log",
        f"/download/{GROUP_ID}/{FILE_NAME}",
        f"/metadata/{GROUP_ID}",
    ):
        assert test_client.get(path).status_code == 404, path


# --- Upload path validation (#49) -------------------------------------------
# The checks run before anything is stored, so no S3 is needed; the happy path
# writes to a temporary local folder. Authentication is switched off for these
# (tested in test_auth.py and below).
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

import auth
import main
from auth import UploadAuth, require_uploader

UPLOAD_UUID = "3f1c2b6e-8d4a-4c1e-9b7a-2e5d6f708192"
PDF = ("report.pdf", b"%PDF-1.4", "application/pdf")


@pytest.fixture
def no_upload_auth():
    main.app.dependency_overrides[require_uploader] = lambda: None
    yield
    main.app.dependency_overrides.pop(require_uploader, None)



def test_upload_rejects_a_non_uuid_id(test_client, no_upload_auth, monkeypatch):
    monkeypatch.setattr(main, "UPLOAD_MEDIA_DIRS", ["Document"])
    for bad in ("../../x", "not-a-uuid", f"{UPLOAD_UUID}/x"):
        response = test_client.post("/", files={"file": PDF}, data={"uuid": bad, "media_type": "Document"})
        assert response.status_code == 400, bad


def test_upload_rejects_a_media_type_folder_not_in_media_dirs(test_client, no_upload_auth, monkeypatch):
    monkeypatch.setattr(main, "UPLOAD_MEDIA_DIRS", ["Document"])
    for folder in ("backups", "postgres", "../Document"):
        response = test_client.post("/", files={"file": PDF}, data={"uuid": UPLOAD_UUID, "media_type": folder})
        assert response.status_code == 400, folder


def test_non_photo_uploads_are_off_when_media_dirs_is_empty(test_client, no_upload_auth, monkeypatch):
    monkeypatch.setattr(main, "UPLOAD_MEDIA_DIRS", [])
    response = test_client.post("/", files={"file": PDF}, data={"uuid": UPLOAD_UUID, "media_type": "Document"})
    assert response.status_code == 400


def test_upload_rejects_markup_and_script_files(test_client, no_upload_auth, monkeypatch):
    monkeypatch.setattr(main, "UPLOAD_MEDIA_DIRS", ["Document"])
    for name in ("page.html", "image.svg", "x.js"):
        response = test_client.post(
            "/", files={"file": (name, b"<x/>", "text/plain")},
            data={"uuid": UPLOAD_UUID, "media_type": "Document"},
        )
        assert response.status_code == 400, name


def test_valid_non_photo_upload_is_stored_under_its_folder(test_client, no_upload_auth, monkeypatch, tmp_path):
    monkeypatch.setattr(main, "STORAGE_TYPE", "local")
    monkeypatch.setattr(main, "STORAGE_PATH", str(tmp_path))
    monkeypatch.setattr(main, "UPLOAD_MEDIA_DIRS", ["Document"])
    response = test_client.post("/", files={"file": PDF}, data={"uuid": UPLOAD_UUID, "media_type": "Document"})
    assert response.status_code == 200
    assert (tmp_path / "Document" / f"{UPLOAD_UUID}.pdf").read_bytes() == b"%PDF-1.4"


def test_uploads_are_refused_until_auth_is_configured(test_client, monkeypatch):
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth())  # no key (PGRST_JWT_SECRET unset)
    response = test_client.post("/", files={"file": PDF}, data={"uuid": UPLOAD_UUID, "media_type": "Document"})
    assert response.status_code == 503


def test_uploads_without_a_token_are_unauthorized(test_client, monkeypatch):
    public_jwk = RSAAlgorithm.to_jwk(rsa.generate_private_key(public_exponent=65537, key_size=2048).public_key())
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth(jwk=public_jwk))
    response = test_client.post("/", files={"file": PDF}, data={"uuid": UPLOAD_UUID, "media_type": "Document"})
    assert response.status_code == 401


def test_raster_auth_endpoint_is_guarded_and_answers_204(test_client, monkeypatch):
    # The route main.py really registers, not a copy: it must refuse a bare request
    # and say 204 with no body to a valid token (nginx reads only the status).
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth())  # no key: 503 for everyone
    assert test_client.get("/auth/raster").status_code == 503
    main.app.dependency_overrides[auth.require_raster_reader] = lambda: None
    try:
        response = test_client.get("/auth/raster")
    finally:
        main.app.dependency_overrides.pop(auth.require_raster_reader, None)
    assert response.status_code == 204
    assert response.content == b""
