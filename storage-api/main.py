"""
File Storage API

This module provides a FastAPI application for handling file data storage.
It includes an endpoint for uploading files.
Files are stored in an S3 bucket, and metadata is managed using RO-Crate.

Endpoints:
- POST /upload: Upload a file to the S3 bucket and update the RO-Crate metadata.
- GET /auth/raster: Token check for nginx auth_request in front of the raster
  routes (#68). 204 for a valid Keycloak bearer token, 401/403/503 otherwise.
- /rasters/uploads: Resumable upload of raster originals over tus (#66), see
  raster_routes.py.

The former GET /download/{type}/{file_id} and GET /metadata/{type} routes were
removed (#49): unused by the frontend, unauthenticated, and they read straight
from STORAGE_PATH (the host's /data, which also holds backups).
"""

import os
import logging
from uuid import uuid4
from datetime import datetime, timezone
from fastapi import Depends, FastAPI, UploadFile, File, HTTPException, Form, Response
from rocrate.rocrate import ROCrate

# Import the create_ro_crate and get_ro_crate functions from the utils module
from utils import create_ro_crate, get_ro_crate
# Import the S3 client and bucket name
from config.aws_config import s3, BUCKET_NAME
# Image normalisation helpers (HEIC/PNG/TIFF/WEBP -> JPEG, EXIF parsing).
from image_processing import (
    IIIF_SUBDIR,
    PHOTO_SUBTYPES,
    convert_to_jpeg,
    iiif_relative_path,
    infuse_metadata,
    is_photo_subtype,
)
# Checks on the fields that decide where an upload is written (#49).
from photo_license import effective_license
from upload_paths import (
    UploadPathError,
    parse_media_dirs,
    resolve_inside,
    validate_extension,
    validate_file_id,
    validate_media_folder,
)
# Keycloak token check for uploads (#49, step 2).
from auth import require_raster_reader, require_uploader
# Cross-origin access for the native (Capacitor) app.
from cors import DEFAULT_CORS_ORIGINS, add_cors, parse_flag, parse_origins
# Large raster uploads over tus (#66).
from raster_routes import router as raster_upload_router


app = FastAPI()
app.include_router(raster_upload_router)
add_cors(
    app,
    parse_origins(os.getenv("CORS_ALLOW_ORIGINS", DEFAULT_CORS_ORIGINS)),
    origin_from_proxy=parse_flag(os.getenv("CORS_ORIGIN_FROM_PROXY")),
)

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Environment variables
STORAGE_TYPE = os.getenv("STORAGE_TYPE", "S3")
STORAGE_PATH = os.getenv("STORAGE_PATH", "/files")

logger.info(f"Storage type is set to {STORAGE_TYPE}, with path {STORAGE_PATH}.")

# Top-level folders that non-photo uploads may go into: the same MEDIA_DIRS list
# mediaserver serves, minus the photo tree. Empty = photo uploads only. See #49.
UPLOAD_MEDIA_DIRS = [d for d in parse_media_dirs(os.getenv("MEDIA_DIRS", "")) if d != IIIF_SUBDIR]
logger.info(f"Non-photo uploads allowed into: {UPLOAD_MEDIA_DIRS or 'none (photo uploads only)'}.")

# Default copyright holder for photos uploaded without one (photo_license.py).
PHOTO_COPYRIGHT_HOLDER = os.getenv("PHOTO_COPYRIGHT_HOLDER", "")


# Authenticated first (401/403/503), before any field is validated or anything is
# stored. FastAPI has already parsed (spooled) the multipart body by then.
@app.post("/", dependencies=[Depends(require_uploader)])
async def upload_file(
    file: UploadFile = File(...),
    uuid: str = Form(None),
    media_type: str = Form(None),
    media_type_uuid: str = Form(None),
    creator: str = Form(None),
    captured_at: str = Form(None),
    license: str = Form(None),
    description: str = Form(None),
    parent_type: str = Form(None),
    parent: str = Form(None),
    subtype: str = Form(None),
    # Optional contextual metadata used to enrich the JPEG's EXIF / IPTC
    # headers so the file is meaningful when shared outside the database.
    # All are free-text strings supplied by the frontend; the storage-api
    # does not look anything up in the database itself.
    identifier: str = Form(None),
    parent_identifier: str = Form(None),
    trench: str = Form(None),
    context: str = Form(None),
    category: str = Form(None),
):
    """
    Upload a file to the S3 bucket or local storage and update the RO-Crate metadata.

    When ``subtype`` is one of the IIIF photo subtypes
    (``field``/``find``/``bag``/``vessel``) the upload is decoded, oriented,
    and re-encoded as a JPEG that lands at
    ``{STORAGE_PATH}/iiif/<subtype>/<uuid>.jpg`` so IIPImage can serve it
    immediately. For all other uploads the legacy behaviour is preserved
    (file kept verbatim under ``{STORAGE_PATH}/<media_type>/<uuid><ext>``).

    Args:
        uuid (str, optional): The UUID of the file. If not provided, a new UUID will be generated.
        file (UploadFile): The file to upload.
        media_type (str, optional): The vocabulary label for the media type.
        subtype (str, optional): IIIF subtype routing photo uploads into
            ``iiif/<subtype>/`` and forcing JPEG conversion. One of
            ``field``, ``find``, ``bag``, ``vessel``.
        description (str, optional): A description of the file.
        creator (str, optional): The author of the file.

    Returns:
        dict: A message indicating the file was uploaded successfully and the file ID.
    """
    logger.info(
        "Received file upload request for file %s (subtype=%s, media_type=%s).",
        file.filename, subtype, media_type,
    )
    # Validate everything that becomes part of the storage path before the file
    # is read into memory or stored (#49).
    is_photo = is_photo_subtype(subtype)
    try:
        file_id = validate_file_id(uuid) if uuid else str(uuid4())
        if not is_photo:
            media_folder = validate_media_folder(media_type, UPLOAD_MEDIA_DIRS)
            file_extension = validate_extension(file.filename)
    except UploadPathError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    file_version = 1

    raw_bytes = await file.read()
    recorded_at_exif = None

    if is_photo:
        # Photo pipeline: convert to JPEG, write to the IIIF tree.
        try:
            jpeg_bytes, recorded_at_exif = convert_to_jpeg(raw_bytes, file.filename)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:  # noqa: BLE001
            logger.exception("Image conversion failed for %s", file.filename)
            raise HTTPException(status_code=500, detail=f"Image conversion failed: {exc}")

        # Without a copyright from the form, PHOTO_COPYRIGHT_HOLDER + year, so
        # downloaded photos still carry an attribution (photo_license.py).
        photo_copyright = effective_license(
            license, PHOTO_COPYRIGHT_HOLDER, datetime.now(timezone.utc).year
        )

        # Stamp the JPEG with database context (uuid, identifier, trench,
        # context, category, …). Failure here is non-fatal — infuse_metadata
        # logs and returns the original bytes if exiv2 rejects them.
        jpeg_bytes = infuse_metadata(
            jpeg_bytes,
            {
                "uuid":              file_id,
                "identifier":        identifier,
                "parent_identifier": parent_identifier,
                "subtype":           subtype,
                "trench":            trench,
                "context":           context,
                "category":          category,
                "creator":           creator,
                "license":           photo_copyright,
                "description":       description,
            },
        )

        upload_bytes = jpeg_bytes
        upload_content_type = "image/jpeg"
        relative_path = iiif_relative_path(subtype, file_id)
        out_filename = f"{file_id}.jpg"
    else:
        # Legacy path: keep the bytes as-is under <media_type>/<uuid><ext>
        # (folder, id and extension validated above).
        upload_bytes = raw_bytes
        upload_content_type = file.content_type
        relative_path = f"{media_folder}/{file_id}{file_extension}"
        out_filename = f"{file_id}{file_extension}"

    file_metadata = {
        "media_type": media_type,
        "media_type_uuid": media_type_uuid,
        "file_id": file_id,
        "file_name": file.filename,
        "file_encoding": upload_content_type,
        "media_description": description,
        "media_author": {"author_id": creator, "author_name": creator},
        "file_version": file_version,
        "media_license": license,
        "media_parent_type": parent_type,
        "media_parent": parent,
        "media_subtype": subtype,
        "media_captured_at": captured_at,
        "media_recorded_at_exif": recorded_at_exif,
        "file_upload_date": str(datetime.now(timezone.utc)),
    }
    logger.info(f"File metadata: {file_metadata}")

    try:
        if STORAGE_TYPE == "local":
            local_file_path = resolve_inside(STORAGE_PATH, relative_path)
            os.makedirs(os.path.dirname(local_file_path), exist_ok=True)
            with open(local_file_path, "wb") as f:
                f.write(upload_bytes)
            logger.info(f"File saved to local storage at {local_file_path}.")
            file_path = relative_path
        elif STORAGE_TYPE == "S3":
            s3.put_object(
                Bucket=BUCKET_NAME,
                Key=relative_path,
                Body=upload_bytes,
                ContentType=upload_content_type,
            )
            logger.info(
                f"File uploaded to S3 bucket {BUCKET_NAME} with key {relative_path}."
            )
            file_path = f"s3://{BUCKET_NAME}/{relative_path}"
        else:
            raise HTTPException(status_code=500, detail="Invalid STORAGE_TYPE")

    except HTTPException:
        raise
    except UploadPathError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    return {
        "message": "File uploaded successfully",
        "file_id": file_id,
        "file_path": file_path,
        "file_originalname": file.filename,
        "file_filename": out_filename,
        "filename": out_filename,
        "mime_type": upload_content_type,
        "subtype": subtype,
        "iiif_path": (
            f"/iiif/{subtype.lower()}/{out_filename}"
            if is_photo_subtype(subtype)
            else None
        ),
        "recorded_at_exif": recorded_at_exif,
        "file_metadata": file_metadata,
    }

@app.get("/auth/raster", status_code=204, dependencies=[Depends(require_raster_reader)])
def raster_auth():
    """nginx `auth_request` target for raster tiles and files (#68).

    204 when the request carries a valid Keycloak bearer token with a role in
    the upload/read ladder; 401, 403 or 503 otherwise (see auth.py). nginx
    only looks at the status: the tile and file responses come from TiTiler
    and the raster file server, never from here.
    """
    return Response(status_code=204)


@app.get("/health")
def health():
    return {"status": "ok"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=80)
