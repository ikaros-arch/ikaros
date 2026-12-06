# File Storage API

## Endpoints

### Upload File
- **URL:** `/upload`
- **Method:** `POST`
- **Form Data:**
  - `file`: File to upload
  - `group_id`: (Optional) Group ID
  - `file_description`: File description
  - `file_author`: File author

### Download File
- **URL:** `/download/{group_id}/{file_id}`
- **Method:** `GET`

### Get Metadata
- **URL:** `/metadata/{group_id}`
- **Method:** `GET`

## Raster uploads (tus)

Raster originals (GeoTIFF, up to `RASTER_MAX_BYTES`, default 4 GiB) are uploaded
in chunks over the [tus](https://tus.io) 1.0.0 protocol, so memory use does not
depend on the file size and an interrupted upload resumes where it stopped. See
`raster_routes.py` (routes), `raster_upload.py` (files and the GeoTIFF check) and
`raster_records.py` (the record's status, through PostgREST).

| Method | Path | |
|---|---|---|
| `OPTIONS` | `/rasters/uploads` | protocol version, extensions, size limit |
| `POST` | `/rasters/uploads` | start; `Upload-Length`, `Upload-Metadata: uuid <b64>,filename <b64>` |
| `HEAD` | `/rasters/uploads/<uuid>` | bytes stored so far |
| `PATCH` | `/rasters/uploads/<uuid>` | append a chunk at `Upload-Offset` |
| `DELETE` | `/rasters/uploads/<uuid>` | abandon the upload |
| `POST` | `/rasters/uploads/<uuid>/complete` | record a finished upload (repeatable) |

- `<uuid>` is the raster record's uuid; the record must exist first.
- Same bearer token and roles as the other upload route, on every request. The
  token is forwarded to PostgREST to set the record's status (`uploading`, then
  `uploaded`), so storage-api holds no database credentials.
- The file must be a TIFF (checked on the first chunk) with GeoTIFF tags (checked
  when complete). It is stored as `RASTER_ORIGINALS_PATH/<uuid>.tif`; conversion to
  a COG is the ingest worker's job.
- If the last chunk is stored but the record could not be updated, the reply has
  `Raster-Registered: false`: call `/complete` with a fresh token.
- Off (503) until `RASTER_ORIGINALS_PATH` is set. See `.env.template`.

Tests: `pytest --noconftest tests/test_raster_upload.py`.
