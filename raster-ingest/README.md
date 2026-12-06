# raster-ingest

The worker that turns an uploaded GeoTIFF into a Cloud Optimized GeoTIFF (COG)
and records what it learned (#67, part of the raster pipeline).

```
storage-api (#66)            raster-ingest (this)             titiler (#68)
<originals>/<uuid>.tif  -->  gdal_translate -of COG      -->  <cogs>/<uuid>.tif
status: Uploaded             status: Processing               status: Ready
```

It is a loop with no queue: every `RASTER_INGEST_POLL_SECONDS` it asks PostgREST
for raster records in status Uploaded and converts the oldest. All state is in
the records, so it can be stopped and started at any time. Run one instance.

## What it writes to the record

| Column | Value |
|---|---|
| `status` | `processing` while converting, then `ready` or `failed` (vocabulary `media_status`) |
| `file_metadata` | size, bands, data type, nodata, min/max (single-band files), CRS of the upload, zoom range, file sizes, `warnings` (keys as in migration 074) |
| `geom` | the footprint: the outline of the pixels that hold data, in EPSG:32635; the image rectangle if the outline cannot be traced |
| `processing_error` | why it failed, in words a person can act on; empty otherwise |
| `updated_at` | bumped on every status change |

A file that contradicts the record's raster type (three colour bands on a
record marked DEM, one band on an Orthophoto) is still converted and becomes
Ready; the contradiction is listed in `file_metadata.warnings` as
`{"code": "type_mismatch", "message": ...}`. Other codes: `footprint_rectangle`,
`zoom_unknown`.

## Conversion

`gdal_translate -of COG -co COMPRESS=DEFLATE -co BLOCKSIZE=512 -co NUM_THREADS=ALL_CPUS
-co BIGTIFF=IF_SAFER`, plus `PREDICTOR=3` for float data (the spike's choices,
`scripts/raster-spike/REPORT.md`). No reprojection: the COG keeps the file's own
CRS and TiTiler reprojects.

The COG is written to `<cogs>/.tmp/` and renamed into place when it is complete,
so TiTiler never reads a half-written file and a failed re-ingest leaves the
previous COG alone. The original is never changed (it is mounted read-only).
Converting the same file again gives the same result.

## Cropping to an outline

A record can carry a crop outline (`clip`, a MultiPolygon in EPSG:32635, drawn
on the raster's map in the web app; migration 075, #84). The COG is then cut
to it:

`gdalwarp -of COG -cutline <outline> -crop_to_cutline` with the same creation
options. The outline is reprojected to the file's CRS, not the file, and the
pixels kept stay on the original's grid. Outside the outline: the file's own
alpha band or no-data value where it has one; otherwise an alpha band is
added, except for a float elevation model, which gets the no-data value -9999
(an alpha band would make it two bands, and it would stop being drawn as
elevation).

The crop is always cut from the original, never from an earlier COG, so
changing the outline can widen the raster again and removing it brings the
whole raster back. `geom`, the sizes and the value range describe the crop;
`file_metadata.clipped` says whether the served file is one. An outline that
covers no part of the raster makes the record Failed with a message saying so.

The worker has no rule of its own for a changed outline: a database trigger
sets the record back to Uploaded, and the loop converts every Uploaded record.

## Records left behind

- **Processing** for longer than `RASTER_INGEST_STALE_SECONDS` (the worker was
  stopped mid-conversion): queued again.
- **Uploading** for longer than `RASTER_INGEST_SETTLE_SECONDS` with no partial
  upload in `<originals>/.incoming/`: if the original is there, the upload
  finished and only its last status write was lost (an expired token), so it is
  queued; if nothing is there, it becomes Failed with a request to upload again.
- **Failed**: upload the file again, or set the status back to Uploaded.

## Access

The worker has no database login. It gets a token for the Keycloak service
account `ikaros-raster-ingest` (client credentials) and calls PostgREST as role
`raster_ingest`, which may read `api.edit_raster` and `api.list_terms` and update
only `status`, `geom`, `filename`, `updated_at`, `file_metadata` and
`processing_error` (migration 074).

## Configuration

In the `rasters` compose profile. See the root `.env.template` for the
variables; `RASTER_INGEST_TOKEN_URL` and `RASTER_INGEST_CLIENT_SECRET` are
required, and the worker exits at start with a message if they are missing.

## Files

| File | |
|---|---|
| `worker.py` | the loop, recovery of records left behind, configuration |
| `ingest.py` | one file: conversion steps, metadata, footprint, warnings |
| `gdal_cli.py` | the GDAL programs (`gdalinfo`, `gdal_translate`, `gdalwarp`, `gdal_footprint`, `gdaltransform`) |
| `records.py` | Keycloak token and PostgREST calls |
| `health.py` | container healthcheck (heartbeat age) |

Standard library only, so there is no `requirements.txt`.

## Tests

```bash
cd raster-ingest && python -m pytest
```

Needs `pytest`. The tests that convert real files build small GeoTIFFs with
GDAL's own tools and are skipped where `gdal-bin` is not installed.
