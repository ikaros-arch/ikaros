"""
Large raster uploads over tus (#66).

Rasters are 50 MB to 3 GB, far beyond what the multipart route in main.py can
take (it reads the whole file into memory). These routes speak the core of the
tus 1.0.0 resumable-upload protocol (https://tus.io) plus its creation and
termination extensions, so the stock tus-js-client can drive them from the
browser and the native app:

    OPTIONS /rasters/uploads              what this server supports
    POST    /rasters/uploads              start an upload for a raster record
    HEAD    /rasters/uploads/<uuid>       how many bytes have arrived
    PATCH   /rasters/uploads/<uuid>       append bytes at that offset
    DELETE  /rasters/uploads/<uuid>       abandon the upload
    POST    /rasters/uploads/<uuid>/complete   (not tus) record the finished upload

The upload's id is the raster record's uuid: one upload per record, and the
file name can't be influenced. Each chunk is written straight to disk as it
arrives, so memory use doesn't depend on the file size, and an interrupted
upload resumes from the last stored byte (HEAD, then PATCH).

Every request is authenticated like the other upload route (require_uploader)
and its token is forwarded to PostgREST for the record's status
(raster_records.py). The status goes Uploading at creation and Uploaded when
the last byte is in and the file has passed the GeoTIFF check. If that last
write to the record fails (PostgREST down, token expired on a slow line), the
bytes are safe and the reply says `Raster-Registered: false`; the client then
calls `/complete`, which is idempotent, with a fresh token. The ingest worker
(#67) catches the case where nobody does.

Off (503) until RASTER_ORIGINALS_PATH is set to a usable folder.
"""

import asyncio
import base64
import binascii
import logging
import os
import re
import time

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from auth import require_uploader
from raster_records import RasterRecords, RecordsError
from raster_upload import (
    HEADER_BYTES,
    UploadError,
    UploadStore,
    clean_filename,
    originals_problem,
    raster_extension,
    start_refusal,
    tiff_layout,
)
from upload_paths import UploadPathError, parse_media_dirs, validate_file_id

logger = logging.getLogger(__name__)

TUS_VERSION = "1.0.0"
TUS_EXTENSIONS = "creation,termination"
TUS_HEADERS = {"Tus-Resumable": TUS_VERSION}
CHUNK_CONTENT_TYPE = "application/offset+octet-stream"

DEFAULT_MAX_BYTES = 4 * 1024 ** 3       # rasters above ~3 GB arrive as several tiles
DEFAULT_IDLE_SECONDS = 60 * 60          # a silent upload no longer blocks a new one
DEFAULT_EXPIRY_DAYS = 7                 # partial uploads are deleted after this

# A reverse proxy's path prefix (X-Script-Name: /upload), for the Location header.
PREFIX_RE = re.compile(r"(/[A-Za-z0-9._~-]+)*")


class RasterUploads:
    """Settings and collaborators of the raster upload routes."""

    def __init__(self, store, records, max_bytes=DEFAULT_MAX_BYTES,
                 idle_seconds=DEFAULT_IDLE_SECONDS,
                 expiry_seconds=DEFAULT_EXPIRY_DAYS * 86400, problem=None):
        self.store = store
        self.records = records
        self.max_bytes = max_bytes
        self.idle_seconds = idle_seconds
        self.expiry_seconds = expiry_seconds
        self.problem = problem
        self.locks = {}

    def lock(self, file_id):
        return self.locks.setdefault(file_id, asyncio.Lock())


def _positive_int(value, default):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return number if number > 0 else default


def raster_uploads_from_env(env=os.environ):
    originals = (env.get("RASTER_ORIGINALS_PATH") or "").strip()
    problem = originals_problem(
        originals, env.get("STORAGE_PATH", "/files"), parse_media_dirs(env.get("MEDIA_DIRS", "")))
    if problem:
        if originals:
            logger.error("Raster uploads are off: %s", problem)
        else:
            logger.info("Raster uploads are off (RASTER_ORIGINALS_PATH is not set).")
    else:
        logger.info("Raster uploads go to %s.", originals)
    return RasterUploads(
        store=UploadStore(originals) if not problem else None,
        records=RasterRecords(env.get("RASTER_POSTGREST_URL") or "http://postgrest:3000"),
        max_bytes=_positive_int(env.get("RASTER_MAX_BYTES"), DEFAULT_MAX_BYTES),
        idle_seconds=_positive_int(env.get("RASTER_UPLOAD_IDLE_SECONDS"), DEFAULT_IDLE_SECONDS),
        expiry_seconds=_positive_int(env.get("RASTER_UPLOAD_EXPIRY_DAYS"), DEFAULT_EXPIRY_DAYS) * 86400,
        problem=problem,
    )


UPLOADS = raster_uploads_from_env()


def fail(status, detail, headers=None):
    return HTTPException(status_code=status, detail=detail, headers={**TUS_HEADERS, **(headers or {})})


def get_uploads():
    if UPLOADS.problem:
        raise fail(503, "Raster uploads are not configured on this server.")
    return UPLOADS


def tus_request(tus_resumable: str = Header(None)):
    """tus requires every request but OPTIONS to name the protocol version."""
    if tus_resumable != TUS_VERSION:
        raise fail(412, "Unsupported tus version.", {"Tus-Version": TUS_VERSION})


def _file_id(upload_id):
    try:
        return validate_file_id(upload_id).lower()
    except UploadPathError:
        raise fail(400, "The upload id must be a raster record's uuid.")


def _int_header(value, name):
    if value is None or not re.fullmatch(r"[0-9]+", value):
        raise fail(400, f"{name} must be a non-negative integer.")
    return int(value)


def parse_metadata(value):
    """tus Upload-Metadata ("key base64,key base64") as a dict of text values."""
    result = {}
    for pair in (value or "").split(","):
        key, _, encoded = pair.strip().partition(" ")
        if not key:
            continue
        try:
            result[key] = base64.b64decode(encoded, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            raise fail(400, "Upload-Metadata is not valid.")
    return result


async def _records(call, *args, **kwargs):
    """A PostgREST call off the event loop; its failure becomes the HTTP error to answer with."""
    try:
        return await run_in_threadpool(call, *args, **kwargs)
    except RecordsError as exc:
        raise fail(exc.status, exc.detail)


async def _records_quietly(call, *args, **kwargs):
    """As _records, but a failure is logged and reported as False instead of raised."""
    try:
        await run_in_threadpool(call, *args, **kwargs)
        return True
    except RecordsError as exc:
        logger.warning("Raster record not updated: %s", exc.detail)
        return False


async def _reject_content(uploads, file_id, info, authorization, message):
    """The uploaded bytes are not a GeoTIFF: drop them and say so on the record.

    If the record already had a good file (this was a replacement), that file
    is still in place, so the record goes back to the status it had.
    """
    uploads.store.abort(file_id)
    previous = info.get("previous_status")
    if previous in ("uploaded", "ready") and uploads.store.has_original(file_id):
        await _records_quietly(uploads.records.set_status, file_id, authorization, previous)
    else:
        await _records_quietly(uploads.records.set_status, file_id, authorization, "failed",
                               processing_error=message)


router = APIRouter(prefix="/rasters/uploads")


@router.options("")
def tus_options():
    max_bytes = UPLOADS.max_bytes
    return Response(status_code=204, headers={
        **TUS_HEADERS, "Tus-Version": TUS_VERSION, "Tus-Extension": TUS_EXTENSIONS,
        "Tus-Max-Size": str(max_bytes)})


@router.post("", status_code=201, dependencies=[Depends(require_uploader), Depends(tus_request)])
async def create_upload(
    request: Request,
    upload_length: str = Header(None),
    upload_metadata: str = Header(None),
    authorization: str = Header(None),
    x_script_name: str = Header(None),
    uploads: RasterUploads = Depends(get_uploads),
):
    """Start an upload. Upload-Metadata carries `uuid` (the raster record) and `filename`."""
    metadata = parse_metadata(upload_metadata)
    file_id = _file_id(metadata.get("uuid"))
    filename = clean_filename(metadata.get("filename"))
    try:
        raster_extension(filename)
    except UploadError as exc:
        raise fail(400, str(exc))
    length = _int_header(upload_length, "Upload-Length")
    if length == 0:
        raise fail(400, "The file is empty.")
    if length > uploads.max_bytes:
        raise fail(413, f"The file is larger than the {uploads.max_bytes} byte limit for rasters.")

    record = await _records(uploads.records.get, file_id, authorization)
    if record is None:
        raise fail(404, "No raster record with this uuid. Create the record first.")

    store = uploads.store
    lock = uploads.lock(file_id)
    if lock.locked():
        raise fail(409, "Another upload to this raster is in progress.")
    async with lock:
        refusal = start_refusal(record["status"], store.last_activity(file_id), time.time(),
                                uploads.idle_seconds)
        if refusal:
            raise fail(409, refusal)
        store.purge_stale(uploads.expiry_seconds)

        # What to go back to if this upload is abandoned or rejected. Replacing
        # an abandoned upload keeps *its* starting point, not "uploading".
        previous = record["status"]
        if previous == "uploading":
            stale = store.info(file_id)
            previous = stale.get("previous_status") if stale else None
        store.create(file_id, length, filename, previous)
        try:
            await _records(uploads.records.set_status, file_id, authorization, "uploading",
                           filename=filename, processing_error=None)
        except HTTPException:
            store.abort(file_id)
            raise

    prefix = x_script_name if x_script_name and PREFIX_RE.fullmatch(x_script_name) else ""
    return Response(status_code=201, headers={
        **TUS_HEADERS, "Location": f"{prefix}/rasters/uploads/{file_id}"})


@router.head("/{upload_id}", dependencies=[Depends(require_uploader), Depends(tus_request)])
def upload_offset(upload_id: str, uploads: RasterUploads = Depends(get_uploads)):
    file_id = _file_id(upload_id)
    info = uploads.store.info(file_id)
    if info is None:
        raise fail(404, "No upload in progress for this raster.", {"Cache-Control": "no-store"})
    return Response(status_code=200, headers={
        **TUS_HEADERS, "Cache-Control": "no-store",
        "Upload-Offset": str(uploads.store.offset(file_id)), "Upload-Length": str(info["length"])})


@router.patch("/{upload_id}", dependencies=[Depends(require_uploader), Depends(tus_request)])
async def append_chunk(
    upload_id: str,
    request: Request,
    upload_offset: str = Header(None),
    content_type: str = Header(None),
    authorization: str = Header(None),
    uploads: RasterUploads = Depends(get_uploads),
):
    file_id = _file_id(upload_id)
    if content_type != CHUNK_CONTENT_TYPE:
        raise fail(415, f"Content-Type must be {CHUNK_CONTENT_TYPE}.")
    offset = _int_header(upload_offset, "Upload-Offset")
    store = uploads.store
    info = store.info(file_id)
    if info is None:
        raise fail(404, "No upload in progress for this raster.")
    lock = uploads.lock(file_id)
    if lock.locked():
        raise fail(423, "This upload is receiving another chunk.")

    async with lock:
        start = store.offset(file_id)
        if offset != start:
            raise fail(409, "Upload-Offset does not match the bytes stored so far.",
                       {"Upload-Offset": str(start)})
        length = info["length"]
        written = start
        too_long = False
        f = await run_in_threadpool(store.open_append, file_id)
        try:
            async for chunk in request.stream():
                if not chunk:
                    continue
                if written + len(chunk) > length:
                    too_long = True
                    break
                await run_in_threadpool(f.write, chunk)
                written += len(chunk)
        except ClientDisconnect:
            # The connection dropped. What arrived stays; the client asks with
            # HEAD where to continue.
            return Response(status_code=204, headers=TUS_HEADERS)
        finally:
            await run_in_threadpool(f.close)

        if too_long:
            await run_in_threadpool(store.truncate, file_id, start)
            raise fail(413, "More bytes were sent than Upload-Length announced.")

        # The magic number, as soon as the first bytes are in: a wrong file is
        # refused after one chunk, not after 3 GB.
        if start < HEADER_BYTES <= written:
            try:
                tiff_layout(await run_in_threadpool(store.header, file_id))
            except UploadError as exc:
                await _reject_content(uploads, file_id, info, authorization, str(exc))
                raise fail(415, str(exc))

        headers = {**TUS_HEADERS, "Upload-Offset": str(written)}
        if written == length:
            try:
                await run_in_threadpool(store.finish, file_id)
            except UploadError as exc:
                # store.finish has already removed the upload.
                await _reject_content(uploads, file_id, info, authorization, str(exc))
                raise fail(422, str(exc))
            registered = await _records_quietly(
                uploads.records.set_status, file_id, authorization, "uploaded", processing_error=None)
            headers["Raster-Registered"] = "true" if registered else "false"
        return Response(status_code=204, headers=headers)


@router.delete("/{upload_id}", dependencies=[Depends(require_uploader), Depends(tus_request)])
async def abandon_upload(
    upload_id: str,
    authorization: str = Header(None),
    uploads: RasterUploads = Depends(get_uploads),
):
    file_id = _file_id(upload_id)
    info = uploads.store.info(file_id)
    if info is None:
        raise fail(404, "No upload in progress for this raster.")
    lock = uploads.lock(file_id)
    if lock.locked():
        raise fail(423, "This upload is receiving a chunk.")
    async with lock:
        uploads.store.abort(file_id)
        # Back to what the record was before this upload started.
        await _records_quietly(uploads.records.set_status, file_id, authorization,
                               info.get("previous_status"))
    return Response(status_code=204, headers=TUS_HEADERS)


@router.post("/{upload_id}/complete", dependencies=[Depends(require_uploader)])
async def complete_upload(
    upload_id: str,
    authorization: str = Header(None),
    uploads: RasterUploads = Depends(get_uploads),
):
    """Record a finished upload on its raster record. Safe to repeat.

    For when the last chunk was stored but the record could not be updated
    (`Raster-Registered: false`).
    """
    file_id = _file_id(upload_id)
    if uploads.store.info(file_id) is not None:
        raise fail(409, "The upload has not finished.")
    if not uploads.store.has_original(file_id):
        raise fail(404, "No uploaded file for this raster.")
    record = await _records(uploads.records.get, file_id, authorization)
    if record is None:
        raise fail(404, "No raster record with this uuid.")
    if record["status"] == "uploading":
        await _records(uploads.records.set_status, file_id, authorization, "uploaded",
                       processing_error=None)
        return {"status": "uploaded"}
    return {"status": record["status"]}
