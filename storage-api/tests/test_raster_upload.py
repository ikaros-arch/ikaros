"""
Large raster uploads over tus (#66). Runs without S3, Keycloak, PostgREST or
main.py:

    pytest --noconftest tests/test_raster_upload.py

The routes are mounted on a bare app, files go to a temporary folder and the
raster records are an in-memory stand-in for PostgREST. Tokens (where a test
is about authentication) are signed with a throwaway RSA key.
"""

import asyncio
import base64
import io
import json
import os
import struct
import time
import urllib.error

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm
from starlette.requests import ClientDisconnect

import auth
import raster_routes
from auth import UploadAuth, require_uploader
from raster_records import RasterRecords, RecordsError
from raster_routes import RasterUploads, parse_metadata
from raster_upload import (
    NotATiff,
    NotGeoreferenced,
    UploadStore,
    check_geotiff,
    clean_filename,
    first_ifd_tags,
    originals_problem,
    start_refusal,
    tiff_layout,
)

UUID = "3f1c2b6e-8d4a-4c1e-9b7a-2e5d6f708192"
OTHER_UUID = "9a1c2b6e-8d4a-4c1e-9b7a-2e5d6f708193"
TUS = {"Tus-Resumable": "1.0.0"}
CHUNK = {**TUS, "Content-Type": "application/offset+octet-stream"}


# --- TIFF fixtures ------------------------------------------------------------

def tiff(tags=(256, 257, 34735), order="<", size=4096):
    """A classic TIFF: header, padding, and the tag directory at the END of the file."""
    entries = b"".join(struct.pack(order + "HHII", tag, 3, 1, 0) for tag in tags)
    ifd = struct.pack(order + "H", len(tags)) + entries + struct.pack(order + "I", 0)
    ifd_offset = size - len(ifd)
    header = (b"II" if order == "<" else b"MM") + struct.pack(order + "HI", 42, ifd_offset)
    return header + b"\0" * (ifd_offset - len(header)) + ifd


def bigtiff(tags=(256, 257, 33550), order="<", size=4096):
    entries = b"".join(struct.pack(order + "HHQQ", tag, 3, 1, 0) for tag in tags)
    ifd = struct.pack(order + "Q", len(tags)) + entries + struct.pack(order + "Q", 0)
    ifd_offset = size - len(ifd)
    header = (b"II" if order == "<" else b"MM") + struct.pack(order + "HHHQ", 43, 8, 0, ifd_offset)
    return header + b"\0" * (ifd_offset - len(header)) + ifd


GEOTIFF = tiff()
PLAIN_TIFF = tiff(tags=(256, 257))
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 4000


def write(tmp_path, data, name="x.tif"):
    path = tmp_path / name
    path.write_bytes(data)
    return str(path)


# --- Content checks -----------------------------------------------------------

def test_tiff_layout_recognises_both_byte_orders_and_bigtiff():
    assert tiff_layout(tiff(order="<")[:8]) == ("<", False)
    assert tiff_layout(tiff(order=">")[:8]) == (">", False)
    assert tiff_layout(bigtiff(order="<")[:8]) == ("<", True)
    assert tiff_layout(bigtiff(order=">")[:8]) == (">", True)


@pytest.mark.parametrize("header", [
    PNG[:8], b"II*\0"[:3], b"", b"II\x2b\x00\x04\x00\x00\x00",   # BigTIFF with a 4-byte offset size
    b"XX*\0\0\0\0\0", b"II\x2c\0\0\0\0\0",
])
def test_tiff_layout_refuses_anything_else(header):
    with pytest.raises(NotATiff):
        tiff_layout(header)


def test_geotiff_tags_are_found_at_the_end_of_the_file(tmp_path):
    # Fixture guard: the directory really is past the first chunk a client would send.
    assert struct.unpack("<I", GEOTIFF[4:8])[0] > 4000
    assert 34735 in first_ifd_tags(write(tmp_path, GEOTIFF))
    check_geotiff(write(tmp_path, GEOTIFF))
    check_geotiff(write(tmp_path, tiff(order=">")))
    check_geotiff(write(tmp_path, bigtiff()))
    check_geotiff(write(tmp_path, bigtiff(order=">")))


@pytest.mark.parametrize("tag", [34735, 33550, 33922, 34264])
def test_each_georeferencing_tag_is_enough(tmp_path, tag):
    check_geotiff(write(tmp_path, tiff(tags=(256, tag))))


def test_a_tiff_without_georeferencing_is_refused(tmp_path):
    with pytest.raises(NotGeoreferenced):
        check_geotiff(write(tmp_path, PLAIN_TIFF))


def test_a_truncated_or_mangled_tiff_is_refused(tmp_path):
    with pytest.raises(NotATiff):       # directory offset points past the end
        check_geotiff(write(tmp_path, GEOTIFF[:2000]))
    with pytest.raises(NotATiff):       # directory cut off half way
        check_geotiff(write(tmp_path, GEOTIFF[:-10]))
    with pytest.raises(NotATiff):
        check_geotiff(write(tmp_path, PNG))


def test_an_absurdly_long_tag_directory_is_not_parsed(tmp_path):
    # 5000 tags, all present in the file and one of them a GeoTIFF tag: valid
    # as far as the format goes, but no raster has that many, so it is refused
    # instead of read.
    many = tiff(tags=tuple(range(1000, 5999)) + (34735,), size=100_000)
    assert struct.unpack("<H", many[struct.unpack("<I", many[4:8])[0]:][:2])[0] == 5000
    with pytest.raises(NotATiff):
        check_geotiff(write(tmp_path, many))
    # Just under the cap is read normally.
    check_geotiff(write(tmp_path, tiff(tags=tuple(range(1000, 5095)) + (34735,), size=100_000)))


def test_clean_filename_keeps_only_the_name():
    assert clean_filename("ortho.tif") == "ortho.tif"
    assert clean_filename("../../etc/ortho.tif") == "ortho.tif"
    assert clean_filename("C:\\data\\ortho.tif") == "ortho.tif"
    assert clean_filename("or\x00tho\n.tif") == "ortho.tif"
    assert clean_filename(None) == ""
    assert len(clean_filename("a" * 400 + ".tif")) == 255


# --- When a new upload may start ----------------------------------------------

def test_a_new_upload_may_start_unless_one_is_active_or_the_worker_is_busy():
    now, idle = 10_000, 3600
    for status in (None, "failed", "uploaded", "ready"):
        assert start_refusal(status, None, now, idle) is None, status
        # a leftover partial file doesn't block these states either
        assert start_refusal(status, now - 5, now, idle) is None, status
    assert start_refusal("processing", None, now, idle)
    assert start_refusal("uploading", now - 5, now, idle)             # receiving data
    assert start_refusal("uploading", now - 3599, now, idle)
    assert start_refusal("uploading", now - 3600, now, idle) is None  # abandoned
    assert start_refusal("uploading", None, now, idle) is None        # no partial file at all


def test_originals_must_not_be_in_a_public_media_folder(tmp_path):
    root = str(tmp_path)
    assert originals_problem("", root, []) is not None
    assert originals_problem("raster/original", root, []) is not None      # relative
    assert originals_problem(root, root, []) is not None                   # the root itself
    assert originals_problem(f"{root}/raster/original", root, ["Document"]) is None
    assert originals_problem(f"{root}/raster/original", root, ["Document", "raster"]) is not None
    assert originals_problem(f"{root}/Document/../raster/original", root, ["raster"]) is not None
    assert originals_problem("/somewhere/else", root, ["raster"]) is None  # outside what mediaserver sees


# --- The store ----------------------------------------------------------------

def test_stale_partial_uploads_are_purged_and_fresh_ones_kept(tmp_path):
    store = UploadStore(str(tmp_path))
    store.create(UUID, 100, "a.tif", None)
    store.create(OTHER_UUID, 100, "b.tif", None)
    old = time.time() - 8 * 86400
    os.utime(os.path.join(store.incoming, f"{UUID}.part"), (old, old))
    assert store.purge_stale(7 * 86400) == [UUID]
    assert store.info(UUID) is None
    assert store.info(OTHER_UUID) is not None


# --- The routes ---------------------------------------------------------------

class FakeRecords:
    """In-memory raster records with the two calls the routes make."""

    def __init__(self, rows):
        self.rows = {key: {"status": status} for key, status in rows.items()}
        self.fail_writes = None   # a RecordsError to raise from set_status
        self.tokens = []

    def get(self, file_id, authorization):
        self.tokens.append(authorization)
        row = self.rows.get(file_id)
        return None if row is None else {"uuid": file_id, "status": row["status"]}

    def set_status(self, file_id, authorization, status, **fields):
        self.tokens.append(authorization)
        if self.fail_writes:
            raise self.fail_writes
        if file_id not in self.rows:
            raise RecordsError(404, "gone")
        self.rows[file_id].update(fields, status=status)


class Harness:
    def __init__(self, tmp_path, monkeypatch, rows=None, max_bytes=10_000_000):
        self.originals = tmp_path / "raster" / "original"
        self.store = UploadStore(str(self.originals))
        self.records = FakeRecords({UUID: None} if rows is None else rows)
        self.uploads = RasterUploads(self.store, self.records, max_bytes=max_bytes)
        monkeypatch.setattr(raster_routes, "UPLOADS", self.uploads)
        app = FastAPI()
        app.include_router(raster_routes.router)
        app.dependency_overrides[require_uploader] = lambda: None
        self.app = app
        self.client = TestClient(app)

    def create(self, data=GEOTIFF, uuid=UUID, filename="ortho.tif", length=None, headers=None):
        meta = ",".join(f"{k} {base64.b64encode(v.encode()).decode()}"
                        for k, v in (("uuid", uuid), ("filename", filename)) if v is not None)
        return self.client.post("/rasters/uploads", headers={
            **TUS, "Upload-Length": str(len(data) if length is None else length),
            "Upload-Metadata": meta, "Authorization": "Bearer t-create", **(headers or {})})

    def patch(self, data, offset, uuid=UUID, token="t-chunk", headers=None):
        return self.client.patch(f"/rasters/uploads/{uuid}", content=data, headers={
            **CHUNK, "Upload-Offset": str(offset), "Authorization": f"Bearer {token}", **(headers or {})})

    def head(self, uuid=UUID):
        return self.client.head(f"/rasters/uploads/{uuid}", headers=TUS)

    def original(self, uuid=UUID):
        path = self.originals / f"{uuid}.tif"
        return path.read_bytes() if path.exists() else None

    def status(self, uuid=UUID):
        return self.records.rows[uuid]["status"]


@pytest.fixture
def h(tmp_path, monkeypatch):
    return Harness(tmp_path, monkeypatch)


def test_options_announces_tus_and_the_size_limit(h):
    response = h.client.options("/rasters/uploads")
    assert response.status_code == 204
    assert response.headers["Tus-Version"] == "1.0.0"
    assert response.headers["Tus-Extension"] == "creation,termination"
    assert response.headers["Tus-Max-Size"] == "10000000"


def test_a_whole_upload_in_chunks_ends_as_the_original_and_marks_the_record(h):
    created = h.create()
    assert created.status_code == 201
    assert created.headers["Location"] == f"/rasters/uploads/{UUID}"
    assert created.headers["Tus-Resumable"] == "1.0.0"
    assert h.status() == "uploading"
    assert h.records.rows[UUID]["filename"] == "ortho.tif"

    first = h.patch(GEOTIFF[:1500], 0)
    assert (first.status_code, first.headers["Upload-Offset"]) == (204, "1500")
    assert "Raster-Registered" not in first.headers
    assert h.original() is None and h.status() == "uploading"

    second = h.patch(GEOTIFF[1500:3000], 1500)
    assert second.headers["Upload-Offset"] == "3000"

    last = h.patch(GEOTIFF[3000:], 3000, token="t-last")
    assert (last.status_code, last.headers["Upload-Offset"]) == (204, str(len(GEOTIFF)))
    assert last.headers["Raster-Registered"] == "true"
    assert h.original() == GEOTIFF
    assert h.status() == "uploaded"
    assert h.head().status_code == 404                     # nothing in progress any more
    assert os.listdir(h.store.incoming) == []              # no partial file left behind
    # The record is written with the token of the request that finished the upload.
    assert h.records.tokens[-1] == "Bearer t-last"


def test_the_location_carries_the_reverse_proxys_prefix(h):
    assert h.create(headers={"X-Script-Name": "/upload"}).headers["Location"] == f"/upload/rasters/uploads/{UUID}"


def test_a_hostile_prefix_is_ignored(h):
    for prefix in ("//evil.example", "https://evil.example", "/a b", "/x\r\nSet-Cookie: a=b"):
        try:
            response = h.create(headers={"X-Script-Name": prefix})
        except Exception:
            continue   # the HTTP client itself refuses to send a header with a line break
        assert response.headers["Location"] == f"/rasters/uploads/{UUID}", prefix
        h.client.delete(f"/rasters/uploads/{UUID}", headers=TUS)


def test_an_interrupted_upload_resumes_where_it_stopped(h):
    h.create()
    h.patch(GEOTIFF[:1000], 0)
    # The connection is lost; the client asks where to continue.
    state = h.head()
    assert state.status_code == 200
    assert (state.headers["Upload-Offset"], state.headers["Upload-Length"]) == ("1000", str(len(GEOTIFF)))
    assert state.headers["Cache-Control"] == "no-store"
    # Sending from the wrong place is refused and stores nothing.
    for wrong in (0, 999, 1001, 2000):
        refused = h.patch(GEOTIFF[wrong:], wrong)
        assert refused.status_code == 409, wrong
        assert refused.headers["Upload-Offset"] == "1000"
    assert h.head().headers["Upload-Offset"] == "1000"
    assert h.patch(GEOTIFF[1000:], 1000).headers["Raster-Registered"] == "true"
    assert h.original() == GEOTIFF


def test_the_uuid_must_be_a_uuid(h):
    for bad in ("../../x", "not-a-uuid", f"{UUID}/x", ""):
        assert h.create(uuid=bad).status_code == 400, bad
    assert h.create(uuid=None).status_code == 400
    assert h.client.head("/rasters/uploads/not-a-uuid", headers=TUS).status_code == 400
    assert h.patch(b"x", 0, uuid="not-a-uuid").status_code == 400
    assert not h.originals.exists()


def test_only_tiff_file_names_are_accepted(h):
    for name in ("ortho.png", "ortho.tif.exe", "ortho", "", "ortho.html"):
        assert h.create(filename=name).status_code == 400, name
    assert h.create(filename=None).status_code == 400
    assert h.create(filename="ORTHO.TIFF").status_code == 201


def test_oversize_and_empty_files_are_refused_before_anything_is_stored(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, max_bytes=5000)
    assert h.create(length=5001).status_code == 413
    assert h.create(length=0).status_code == 400
    assert h.create(headers={"Upload-Length": "abc"}).status_code == 400
    assert h.create(headers={"Upload-Length": "-5"}).status_code == 400
    assert h.status() is None and not h.originals.exists()
    assert h.create(length=5000).status_code == 201


def test_sending_more_than_announced_is_refused_and_keeps_the_stored_bytes(h):
    h.create(length=len(GEOTIFF))
    h.patch(GEOTIFF[:1000], 0)
    too_much = h.patch(GEOTIFF[1000:] + b"extra", 1000)
    assert too_much.status_code == 413
    assert h.head().headers["Upload-Offset"] == "1000"
    assert h.original() is None
    assert h.patch(GEOTIFF[1000:], 1000).status_code == 204
    assert h.original() == GEOTIFF


class PiecewiseBody:
    """A request whose body arrives in separate pieces, as it does over a real
    connection (the test client hands the whole body over in one piece)."""

    def __init__(self, pieces, then_disconnect=False):
        self.pieces = pieces
        self.then_disconnect = then_disconnect

    async def stream(self):
        for piece in self.pieces:
            yield piece
        if self.then_disconnect:
            raise ClientDisconnect()


def send_pieces(h, pieces, offset, then_disconnect=False):
    return asyncio.run(raster_routes.append_chunk(
        UUID, PiecewiseBody(pieces, then_disconnect), upload_offset=str(offset),
        content_type=CHUNK["Content-Type"], authorization="Bearer t-chunk", uploads=h.uploads))


def test_an_overlong_body_arriving_in_pieces_leaves_no_extra_bytes(h):
    # The first pieces fit and are written before the one that overshoots
    # arrives. They must be taken back, or the stored offset no longer matches
    # what the client was told.
    h.create(length=len(GEOTIFF))
    h.patch(GEOTIFF[:1000], 0)
    rest = GEOTIFF[1000:]
    with pytest.raises(HTTPException) as too_much:
        send_pieces(h, [rest[:1000], rest[1000:2000], rest[2000:], b"extra"], 1000)
    assert too_much.value.status_code == 413
    assert h.head().headers["Upload-Offset"] == "1000"
    assert h.patch(rest, 1000).status_code == 204
    assert h.original() == GEOTIFF


def test_a_connection_dropped_mid_chunk_keeps_what_arrived(h):
    h.create()
    send_pieces(h, [GEOTIFF[:700], GEOTIFF[700:1500]], 0, then_disconnect=True)
    assert h.head().headers["Upload-Offset"] == "1500"
    assert h.original() is None and h.status() == "uploading"
    # The lock is released, so the client can carry on from there.
    assert h.patch(GEOTIFF[1500:], 1500).headers["Raster-Registered"] == "true"
    assert h.original() == GEOTIFF


def test_a_piecewise_body_is_stored_in_order(h):
    h.create()
    result = send_pieces(h, [GEOTIFF[:10], b"", GEOTIFF[10:3000], GEOTIFF[3000:]], 0)
    assert result.headers["Upload-Offset"] == str(len(GEOTIFF))
    assert h.original() == GEOTIFF


def test_a_file_that_is_not_a_tiff_is_refused_after_the_first_chunk(h):
    h.create(data=PNG)
    refused = h.patch(PNG[:1000], 0)
    assert refused.status_code == 415
    assert h.head().status_code == 404                 # the upload is gone
    assert h.original() is None
    assert h.status() == "failed"
    assert "TIFF" in h.records.rows[UUID]["processing_error"]


def test_a_tiff_without_georeferencing_is_refused_when_complete(h):
    h.create(data=PLAIN_TIFF)
    assert h.patch(PLAIN_TIFF[:2000], 0).status_code == 204     # the header alone looks fine
    refused = h.patch(PLAIN_TIFF[2000:], 2000)
    assert refused.status_code == 422
    assert "georeferenc" in refused.json()["detail"]
    assert h.original() is None and h.head().status_code == 404
    assert h.status() == "failed"
    assert "georeferenc" in h.records.rows[UUID]["processing_error"]


def test_the_record_must_exist(h):
    assert h.create(uuid=OTHER_UUID).status_code == 404
    assert not h.originals.exists()


def test_upload_is_undone_if_the_record_cannot_be_marked(h):
    h.records.fail_writes = RecordsError(403, "Your account may not edit raster records.")
    refused = h.create()
    assert refused.status_code == 403
    assert h.head().status_code == 404 and h.status() is None


def test_a_missing_tus_version_is_refused(h):
    assert h.client.post("/rasters/uploads", headers={"Upload-Length": "10"}).status_code == 412
    assert h.client.head(f"/rasters/uploads/{UUID}").status_code == 412
    h.create()
    wrong_type = h.client.patch(f"/rasters/uploads/{UUID}", content=b"x",
                                headers={**TUS, "Upload-Offset": "0", "Content-Type": "application/octet-stream"})
    assert wrong_type.status_code == 415
    assert h.head().headers["Upload-Offset"] == "0"


def test_bad_metadata_is_a_400(h):
    response = h.client.post("/rasters/uploads", headers={
        **TUS, "Upload-Length": "10", "Upload-Metadata": "uuid !!!not-base64"})
    assert response.status_code == 400
    assert parse_metadata("a YQ==, b Yg==") == {"a": "a", "b": "b"}
    assert parse_metadata(None) == {}


# --- Re-upload rules ----------------------------------------------------------

@pytest.mark.parametrize("status", [None, "failed", "uploaded", "ready"])
def test_a_record_can_get_a_new_file_in_these_states(tmp_path, monkeypatch, status):
    h = Harness(tmp_path, monkeypatch, rows={UUID: status})
    assert h.create().status_code == 201
    assert h.status() == "uploading"


def test_no_new_upload_while_the_worker_is_processing(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, rows={UUID: "processing"})
    assert h.create().status_code == 409
    assert h.status() == "processing" and h.head().status_code == 404


def test_a_second_upload_is_refused_while_the_first_is_active_but_not_once_abandoned(h):
    h.create()
    h.patch(GEOTIFF[:1000], 0)
    assert h.create().status_code == 409
    assert h.head().headers["Upload-Offset"] == "1000"          # the first upload is untouched
    # An hour of silence: the first upload counts as abandoned.
    old = time.time() - 3601
    os.utime(os.path.join(h.store.incoming, f"{UUID}.part"), (old, old))
    assert h.create().status_code == 201
    assert h.head().headers["Upload-Offset"] == "0"             # started over


def test_replacing_a_ready_raster_keeps_the_old_file_until_the_new_one_is_complete(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, rows={UUID: None})
    h.create(); h.patch(GEOTIFF, 0)
    h.records.rows[UUID]["status"] = "ready"                    # the worker has converted it
    newer = tiff(size=6000)
    h.create(data=newer)
    h.patch(newer[:3000], 0)
    assert h.original() == GEOTIFF and h.status() == "uploading"
    h.patch(newer[3000:], 3000)
    assert h.original() == newer and h.status() == "uploaded"


def test_a_rejected_replacement_leaves_the_good_file_and_its_status(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, rows={UUID: None})
    h.create(); h.patch(GEOTIFF, 0)
    h.records.rows[UUID]["status"] = "ready"
    h.create(data=PNG)
    assert h.patch(PNG, 0).status_code == 415
    assert h.original() == GEOTIFF
    assert h.status() == "ready"                                # not "failed": the old file still serves


def test_abandoning_an_upload_restores_the_previous_status(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, rows={UUID: "failed"})
    h.create(); h.patch(GEOTIFF[:1000], 0)
    gone = h.client.delete(f"/rasters/uploads/{UUID}", headers=TUS)
    assert gone.status_code == 204
    assert h.status() == "failed" and h.head().status_code == 404
    assert os.listdir(h.store.incoming) == []
    assert h.client.delete(f"/rasters/uploads/{UUID}", headers=TUS).status_code == 404


def test_replacing_an_abandoned_upload_remembers_the_status_before_it(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch, rows={UUID: "failed"})
    h.create(); h.patch(GEOTIFF[:1000], 0)
    old = time.time() - 3601
    os.utime(os.path.join(h.store.incoming, f"{UUID}.part"), (old, old))
    h.create()                                                  # record says "uploading" at this point
    h.client.delete(f"/rasters/uploads/{UUID}", headers=TUS)
    assert h.status() == "failed"                               # not "uploading"


# --- When the record cannot be updated at the end ------------------------------

def test_the_file_is_kept_when_the_last_record_write_fails_and_complete_repairs_it(h):
    h.create()
    h.patch(GEOTIFF[:2000], 0)
    h.records.fail_writes = RecordsError(401, "Your session has expired. Log in again.")
    last = h.patch(GEOTIFF[2000:], 2000)
    assert last.status_code == 204                              # the bytes are safe: tus must see success
    assert last.headers["Raster-Registered"] == "false"
    assert h.original() == GEOTIFF and h.status() == "uploading"

    # Still failing: complete reports it and changes nothing.
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").status_code == 401
    h.records.fail_writes = None
    done = h.client.post(f"/rasters/uploads/{UUID}/complete", headers={"Authorization": "Bearer t-fresh"})
    assert (done.status_code, done.json()) == (200, {"status": "uploaded"})
    assert h.status() == "uploaded"
    assert h.records.tokens[-1] == "Bearer t-fresh"
    # Repeating it is harmless, also after the worker has moved on.
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").json() == {"status": "uploaded"}
    h.records.rows[UUID]["status"] = "ready"
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").json() == {"status": "ready"}
    assert h.status() == "ready"


def test_complete_does_not_pass_off_an_unfinished_or_missing_upload(h):
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").status_code == 404    # nothing uploaded
    h.create(); h.patch(GEOTIFF, 0)                                                 # a finished original exists
    h.create(); h.patch(GEOTIFF[:1000], 0)                                          # and a replacement is under way
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").status_code == 409
    assert h.status() == "uploading"


# --- Configuration and authentication ------------------------------------------

def test_the_routes_are_off_until_an_originals_folder_is_configured(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch)
    monkeypatch.setattr(raster_routes, "UPLOADS", raster_routes.raster_uploads_from_env({}))
    assert h.create().status_code == 503
    assert h.head().status_code == 503
    assert h.patch(b"x", 0).status_code == 503
    assert h.client.post(f"/rasters/uploads/{UUID}/complete").status_code == 503


def test_env_configuration(tmp_path):
    root = str(tmp_path)
    off = raster_routes.raster_uploads_from_env(
        {"RASTER_ORIGINALS_PATH": f"{root}/raster/original", "STORAGE_PATH": root, "MEDIA_DIRS": "Document,raster"})
    assert off.problem and off.store is None
    on = raster_routes.raster_uploads_from_env(
        {"RASTER_ORIGINALS_PATH": f"{root}/raster/original", "STORAGE_PATH": root, "MEDIA_DIRS": "Document",
         "RASTER_MAX_BYTES": "123", "RASTER_UPLOAD_IDLE_SECONDS": "nonsense", "RASTER_UPLOAD_EXPIRY_DAYS": "2"})
    assert on.problem is None and on.store.originals == f"{root}/raster/original"
    assert (on.max_bytes, on.idle_seconds, on.expiry_seconds) == (123, 3600, 2 * 86400)


KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
JWK = json.dumps({**RSAAlgorithm.to_jwk(KEY.public_key(), as_dict=True), "kid": "k1"})


def token(roles):
    return jwt.encode({"exp": int(time.time()) + 300, "resource_access": {"ikaros": {"roles": roles}}},
                      KEY, algorithm="RS256", headers={"kid": "k1"})


def test_every_route_needs_a_token_with_an_upload_role(tmp_path, monkeypatch):
    h = Harness(tmp_path, monkeypatch)
    h.create(); h.patch(GEOTIFF[:1000], 0)
    h.app.dependency_overrides.clear()                           # the real require_uploader
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth(jwk=JWK))
    url = f"/rasters/uploads/{UUID}"
    calls = [
        ("POST", "/rasters/uploads", {**TUS, "Upload-Length": "10"}),
        ("HEAD", url, TUS),
        ("PATCH", url, {**CHUNK, "Upload-Offset": "1000"}),
        ("DELETE", url, TUS),
        ("POST", f"{url}/complete", {}),
    ]
    for method, path, headers in calls:
        assert h.client.request(method, path, headers=headers).status_code == 401, (method, path)
        wrong_role = {**headers, "Authorization": f"Bearer {token(['read_only'])}"}
        assert h.client.request(method, path, headers=wrong_role).status_code == 403, (method, path)
        # the service account of the ingest worker may not upload either
        pipeline = {**headers, "Authorization": f"Bearer {token(['raster_ingest'])}"}
        assert h.client.request(method, path, headers=pipeline).status_code == 403, (method, path)
    # Nothing was changed by any of those.
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth(disabled=True))
    assert h.head().headers["Upload-Offset"] == "1000"
    # And a proper role gets through.
    monkeypatch.setattr(auth, "UPLOAD_AUTH", UploadAuth(jwk=JWK))
    ok = h.client.head(url, headers={**TUS, "Authorization": f"Bearer {token(['specialist'])}"})
    assert ok.status_code == 200


# --- The PostgREST client -------------------------------------------------------

TERMS = [{"terms": [{"value": f"term-{name}", "text_value": name, "label": name.title()}
                    for name in ("uploading", "uploaded", "processing", "ready", "failed")]}]


class FakePostgrest:
    """Stands in for urllib.request.urlopen."""

    def __init__(self, rasters=None, error=None):
        self.rasters = [{"uuid": UUID, "status": None}] if rasters is None else rasters
        self.error = error
        self.requests = []

    def __call__(self, request, timeout=None):
        self.requests.append(request)
        if self.error:
            raise self.error
        if "/list_terms" in request.full_url:
            payload = TERMS
        elif request.get_method() == "PATCH":
            payload = [dict(row, **json.loads(request.data)) for row in self.rasters]
        else:
            payload = self.rasters
        return io.BytesIO(json.dumps(payload).encode())


def http_error(code):
    return urllib.error.HTTPError("http://x", code, "nope", {}, io.BytesIO(b"{}"))


def test_records_translate_the_status_term_and_forward_the_token():
    api = FakePostgrest(rasters=[{"uuid": UUID, "status": "term-ready"}])
    records = RasterRecords("http://postgrest:3000/", opener=api)
    assert records.get(UUID, "Bearer abc") == {"uuid": UUID, "status": "ready"}
    assert all(r.get_header("Authorization") == "Bearer abc" for r in api.requests)
    assert api.requests[0].full_url.startswith("http://postgrest:3000/edit_raster?uuid=eq.")

    records.set_status(UUID, "Bearer abc", "uploaded", filename="a.tif", processing_error=None)
    patch = api.requests[-1]
    body = json.loads(patch.data)
    assert patch.get_method() == "PATCH" and patch.get_header("Prefer") == "return=representation"
    assert body["status"] == "term-uploaded" and body["filename"] == "a.tif"
    assert body["processing_error"] is None and "updated_at" in body
    # The vocabulary is fetched once, not per call.
    assert sum("/list_terms" in r.full_url for r in api.requests) == 1

    records.set_status(UUID, "Bearer abc", None)
    assert json.loads(api.requests[-1].data)["status"] is None


def test_records_report_a_missing_row_and_an_empty_status():
    assert RasterRecords("http://x", opener=FakePostgrest(rasters=[])).get(UUID, "Bearer a") is None
    assert RasterRecords("http://x", opener=FakePostgrest()).get(UUID, "Bearer a") == {"uuid": UUID, "status": None}
    with pytest.raises(RecordsError) as gone:
        RasterRecords("http://x", opener=FakePostgrest(rasters=[])).set_status(UUID, "Bearer a", "uploaded")
    assert gone.value.status == 404


@pytest.mark.parametrize("error, expected", [
    (http_error(401), 401), (http_error(403), 403), (http_error(500), 502), (http_error(404), 502),
    (urllib.error.URLError("refused"), 502), (TimeoutError("slow"), 502),
])
def test_records_map_api_failures_to_what_the_client_should_see(error, expected):
    with pytest.raises(RecordsError) as failure:
        RasterRecords("http://x", opener=FakePostgrest(error=error)).get(UUID, "Bearer a")
    assert failure.value.status == expected


def test_an_unknown_status_term_is_an_error_not_a_null():
    with pytest.raises(RecordsError):
        RasterRecords("http://x", opener=FakePostgrest()).set_status(UUID, "Bearer a", "finished")
