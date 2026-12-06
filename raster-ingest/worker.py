"""
Raster ingest worker (#67): turns uploaded GeoTIFFs into COGs.

A loop, no queue. Every few seconds it asks PostgREST for raster records in
status Uploaded, takes the oldest, converts its original
(<originals>/<uuid>.tif, written by storage-api, #66) into
<cogs>/<uuid>.tif (served by TiTiler, #68) and writes what it learned to the
record:

    Uploaded -> Processing -> Ready    file_metadata, geom (footprint)
                           -> Failed   processing_error

It also puts records back on track that something left behind:
  * Processing for longer than RASTER_INGEST_STALE_SECONDS (the worker was
    stopped mid-conversion) goes back to Uploaded.
  * Uploading with no partial upload left: if the original is there, the
    upload did finish and only the last status write was lost (an expired
    token, #66), so it becomes Uploaded; if nothing is there, it becomes
    Failed with a request to upload again.

A record with a crop outline (`clip`, #84) is converted to a COG of what lies
inside it. Changing the outline puts the record back in Uploaded (a database
trigger, migration 075), so this loop needs no rule of its own for it.

State lives in the records, so the worker can be stopped and started freely.
Run one instance: two would not convert the same record twice (taking a job
is atomic), but the recovery of stale Processing records assumes one.
"""

import json
import logging
import os
import signal
import sys
import time
import urllib.parse
import urllib.request

from gdal_cli import Gdal
from ingest import IngestError, ingest, original_path
from records import RasterRecords, RecordsError, ServiceToken

log = logging.getLogger("raster-ingest")

INCOMING_DIR = ".incoming"  # storage-api's partial uploads (raster_upload.INCOMING_DIR)
HEARTBEAT = "/tmp/raster-ingest.heartbeat"
RECOVER_EVERY_SECONDS = 60
UNFINISHED = "The upload was never finished. Upload the file again."
UNEXPECTED = "The worker hit an unexpected error; see its log."


def number(name, default):
    value = (os.environ.get(name) or "").strip()
    return float(value) if value else default


def tile_zooms(titiler_url, cog_folder, opener=urllib.request.urlopen):
    """A lookup of (min_zoom, max_zoom) for a COG, read from TiTiler's TileJSON."""
    def lookup(file_id):
        query = urllib.parse.urlencode({"url": f"{cog_folder.rstrip('/')}/{file_id}.tif"})
        url = f"{titiler_url.rstrip('/')}/cog/WebMercatorQuad/tilejson.json?{query}"
        with opener(url, timeout=60) as response:
            tilejson = json.loads(response.read())
        return tilejson["minzoom"], tilejson["maxzoom"]
    return lookup


class Worker:
    def __init__(self, records, gdal, originals, cogs, zoom_lookup=None,
                 stale_seconds=3600, settle_seconds=600, clock=time.time):
        self.records, self.gdal = records, gdal
        self.originals, self.cogs = originals, cogs
        self.zoom_lookup = zoom_lookup
        self.stale_seconds, self.settle_seconds = stale_seconds, settle_seconds
        self._clock = clock
        self._recovered_at = None

    def has_partial_upload(self, file_id):
        return os.path.exists(os.path.join(self.originals, INCOMING_DIR, f"{file_id}.part"))

    def recover(self):
        """Put records back on track that a stopped worker or a lost status write left behind."""
        now = self._clock()
        for row in self.records.with_status("processing", older_than=now - self.stale_seconds):
            if self.records.move(row["uuid"], "processing", "uploaded"):
                log.warning("%s: stuck in Processing, queued again", row["uuid"])
        for row in self.records.with_status("uploading", older_than=now - self.settle_seconds):
            file_id = row["uuid"]
            if self.has_partial_upload(file_id):
                continue  # still arriving, or waiting to be resumed
            if os.path.isfile(original_path(self.originals, file_id)):
                if self.records.move(file_id, "uploading", "uploaded", processing_error=None):
                    log.warning("%s: upload was complete but not registered, queued", file_id)
            elif self.records.move(file_id, "uploading", "failed", processing_error=UNFINISHED):
                log.warning("%s: upload never finished, marked Failed", file_id)

    def process(self, row):
        """Convert one record this worker has taken (status Processing)."""
        file_id = row["uuid"]
        started = self._clock()
        try:
            raster_type = self.records.raster_type(row.get("raster_type"))
            fields = ingest(file_id, raster_type, self.originals, self.cogs, self.gdal, self.zoom_lookup,
                            clip=row.get("clip"))
        except IngestError as exc:
            log.warning("%s: failed: %s", file_id, exc)
            self.records.move(file_id, "processing", "failed", processing_error=str(exc))
            return
        except RecordsError:
            raise
        except Exception:
            log.exception("%s: unexpected error", file_id)
            self.records.move(file_id, "processing", "failed", processing_error=UNEXPECTED)
            return
        if self.records.move(file_id, "processing", "ready", processing_error=None, **fields):
            log.info("%s: ready in %.1f s", file_id, self._clock() - started)
        else:
            log.warning("%s: converted, but the record was no longer Processing; left as it is", file_id)

    def tick(self):
        """One round. True if a record was processed (so the caller should look again at once)."""
        now = self._clock()
        if self._recovered_at is None or now - self._recovered_at >= RECOVER_EVERY_SECONDS:
            self._recovered_at = now
            self.recover()
        for row in self.records.with_status("uploaded", limit=5):
            if self.records.move(row["uuid"], "uploaded", "processing", processing_error=None):
                self.process(row)
                return True
        return False


def beat(path=HEARTBEAT):
    with open(path, "w") as handle:
        handle.write(str(time.time()))


def build_worker(env=os.environ):
    required = ["RASTER_INGEST_TOKEN_URL", "RASTER_INGEST_CLIENT_SECRET"]
    missing = [name for name in required if not (env.get(name) or "").strip()]
    if missing:
        raise SystemExit("raster-ingest: not configured, set " + ", ".join(missing))
    token = ServiceToken(env["RASTER_INGEST_TOKEN_URL"].strip(),
                         (env.get("RASTER_INGEST_CLIENT_ID") or "ikaros-raster-ingest").strip(),
                         env["RASTER_INGEST_CLIENT_SECRET"].strip())
    records = RasterRecords((env.get("RASTER_POSTGREST_URL") or "http://postgrest:3000").strip(), token)
    titiler = (env.get("RASTER_TITILER_URL") or "").strip()
    return Worker(
        records,
        Gdal(timeout_seconds=number("RASTER_INGEST_STEP_SECONDS", 1800)),
        (env.get("RASTER_INGEST_ORIGINALS") or "/originals").strip(),
        (env.get("RASTER_INGEST_COGS") or "/cogs").strip(),
        zoom_lookup=tile_zooms(titiler, (env.get("RASTER_TITILER_COG_DIR") or "/cogs").strip()) if titiler else None,
        stale_seconds=number("RASTER_INGEST_STALE_SECONDS", 3600),
        settle_seconds=number("RASTER_INGEST_SETTLE_SECONDS", 600),
    )


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", stream=sys.stdout)
    worker = build_worker()
    poll = number("RASTER_INGEST_POLL_SECONDS", 15)
    stopping = []
    signal.signal(signal.SIGTERM, lambda *_: stopping.append(True))
    log.info("watching %s, writing %s, every %g s", worker.originals, worker.cogs, poll)
    while not stopping:
        beat()
        try:
            busy = worker.tick()
        except RecordsError as exc:
            log.error("%s", exc)
            busy = False
        except Exception:
            log.exception("round failed")
            busy = False
        if not busy:
            for _ in range(int(poll)):
                if stopping:
                    break
                time.sleep(1)
    log.info("stopped")


if __name__ == "__main__":
    main()
