"""The worker's loop and the records' state transitions (#67), without GDAL or a network."""

import os

import pytest

import health
import worker as worker_module
from ingest import IngestError
from records import RecordsError
from worker import UNEXPECTED, UNFINISHED, Worker, build_worker, tile_zooms

A, B, C = "aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002", \
    "cccccccc-0000-4000-8000-000000000003"
NOW = 1_800_000_000.0


class Clock:
    def __init__(self):
        self.now = NOW

    def __call__(self):
        return self.now


class FakeRecords:
    """Records in memory, with the same conditional `move` as the real client."""

    def __init__(self, clock):
        self.rows, self._clock = {}, clock
        self.lost = set()  # uuids whose next move is lost to someone else

    def add(self, file_id, status, age=0, raster_type=None, clip=None):
        self.rows[file_id] = {"uuid": file_id, "status": status, "raster_type": raster_type,
                              "updated_at": self._clock() - age, "clip": clip}

    def raster_type(self, term):
        return {"term-dem": "dem", "term-ortho": "orthophoto"}.get(term)

    def with_status(self, status, older_than=None, limit=20):
        rows = [r for r in self.rows.values() if r["status"] == status
                and (older_than is None or r["updated_at"] < older_than)]
        return [dict(r) for r in sorted(rows, key=lambda r: r["updated_at"])][:limit]

    def move(self, file_id, from_status, to_status, **fields):
        row = self.rows[file_id]
        if file_id in self.lost:
            self.lost.discard(file_id)
            return False
        if row["status"] != from_status:
            return False
        row.update(fields, status=to_status, updated_at=self._clock())
        return True


@pytest.fixture
def setup(tmp_path, monkeypatch):
    clock = Clock()
    originals, cogs = tmp_path / "originals", tmp_path / "cogs"
    (originals / ".incoming").mkdir(parents=True)
    cogs.mkdir()
    records = FakeRecords(clock)
    calls = []

    def fake_ingest(file_id, raster_type, originals_, cogs_, gdal, zoom_lookup=None, clip=None):
        calls.append((file_id, raster_type) + ((clip,) if clip else ()))
        outcome = fake_ingest.outcome.get(file_id)
        if isinstance(outcome, Exception):
            raise outcome
        return {"geom": "SRID=32635;MULTIPOLYGON(((0 0,1 0,1 1,0 0)))", "file_metadata": {"band_count": 3}}

    fake_ingest.outcome = {}
    monkeypatch.setattr(worker_module, "ingest", fake_ingest)
    worker = Worker(records, gdal=None, originals=str(originals), cogs=str(cogs),
                    stale_seconds=3600, settle_seconds=600, clock=clock)
    return worker, records, originals, calls, fake_ingest


def test_uploaded_record_becomes_ready_with_what_was_learned(setup):
    worker, records, _, calls, _ = setup
    records.add(A, "uploaded", raster_type="term-dem")
    records.rows[A]["processing_error"] = "an earlier failure"
    assert worker.tick() is True
    row = records.rows[A]
    assert row["status"] == "ready"
    assert row["file_metadata"] == {"band_count": 3}
    assert row["geom"].startswith("SRID=32635;")
    assert row["processing_error"] is None
    assert calls == [(A, "dem")]


def test_the_records_crop_outline_goes_to_the_conversion(setup):
    worker, records, _, calls, _ = setup
    outline = {"type": "MultiPolygon", "coordinates": [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]}
    records.add(A, "uploaded", clip=outline)
    assert worker.tick() is True
    assert calls == [(A, None, outline)]


def test_ready_clears_an_error_written_while_it_was_processing(setup):
    worker, records, _, _, _ = setup
    records.add(A, "uploaded")
    original = worker_module.ingest

    def meddle(file_id, *args, **kwargs):
        records.rows[file_id]["processing_error"] = "written meanwhile"
        return original(file_id, *args, **kwargs)

    worker_module.ingest = meddle
    worker.tick()
    assert records.rows[A]["status"] == "ready"
    assert records.rows[A]["processing_error"] is None


def test_nothing_to_do(setup):
    worker, records, _, calls, _ = setup
    records.add(A, "ready")
    records.add(B, "uploading")
    assert worker.tick() is False
    assert calls == []


def test_one_record_per_round_oldest_first(setup):
    worker, records, _, calls, _ = setup
    records.add(A, "uploaded", age=10)
    records.add(B, "uploaded", age=500)
    worker.tick()
    assert calls == [(B, None)]
    assert records.rows[A]["status"] == "uploaded"
    worker.tick()
    assert [c[0] for c in calls] == [B, A]


def test_ingest_error_marks_the_record_failed_with_the_reason(setup):
    worker, records, _, _, fake = setup
    records.add(A, "uploaded")
    fake.outcome[A] = IngestError("The file has no coordinate system.")
    assert worker.tick() is True
    assert records.rows[A]["status"] == "failed"
    assert records.rows[A]["processing_error"] == "The file has no coordinate system."
    assert "file_metadata" not in records.rows[A]


def test_unexpected_error_marks_failed_without_leaking_details(setup):
    worker, records, _, _, fake = setup
    records.add(A, "uploaded")
    fake.outcome[A] = ZeroDivisionError("secret internals")
    worker.tick()
    assert records.rows[A]["status"] == "failed"
    assert records.rows[A]["processing_error"] == UNEXPECTED


def test_database_trouble_is_not_recorded_as_a_bad_file(setup):
    worker, records, _, _, fake = setup
    records.add(A, "uploaded")
    fake.outcome[A] = RecordsError("The database API could not be reached")
    with pytest.raises(RecordsError):
        worker.tick()
    assert records.rows[A]["status"] == "processing"  # recovered later as stale


def test_record_taken_by_someone_else_is_skipped(setup):
    worker, records, _, calls, _ = setup
    records.add(A, "uploaded", age=50)
    records.add(B, "uploaded", age=10)
    records.lost.add(A)
    assert worker.tick() is True
    assert calls == [(B, None)]


def test_processing_is_claimed_before_the_conversion_starts(setup):
    worker, records, _, _, fake = setup
    records.add(A, "uploaded")
    seen = []
    original = worker_module.ingest

    def spy(file_id, *args, **kwargs):
        seen.append(records.rows[file_id]["status"])
        return original(file_id, *args, **kwargs)

    worker_module.ingest = spy
    worker.tick()
    assert seen == ["processing"]


def test_status_changed_during_conversion_is_left_alone(setup):
    worker, records, _, _, _ = setup
    records.add(A, "uploaded")
    original = worker_module.ingest

    def meddle(file_id, *args, **kwargs):
        result = original(file_id, *args, **kwargs)
        records.rows[file_id]["status"] = "uploading"  # a person reset it meanwhile
        return result

    worker_module.ingest = meddle
    worker.tick()
    assert records.rows[A]["status"] == "uploading"
    assert "file_metadata" not in records.rows[A]


def test_stale_processing_is_queued_again_fresh_is_not(setup):
    worker, records, _, calls, _ = setup
    records.add(A, "processing", age=3601)
    records.add(B, "processing", age=3599)
    worker.recover()
    assert records.rows[A]["status"] == "uploaded"
    assert records.rows[B]["status"] == "processing"
    assert calls == []


def test_uploading_with_a_partial_file_is_left_alone(setup):
    worker, records, originals, _, _ = setup
    records.add(A, "uploading", age=86400)
    (originals / ".incoming" / f"{A}.part").write_bytes(b"x")
    (originals / f"{A}.tif").write_bytes(b"the previous original")  # a replacement under way
    worker.recover()
    assert records.rows[A]["status"] == "uploading"


def test_uploading_with_a_complete_original_is_queued(setup):
    worker, records, originals, _, _ = setup
    records.add(A, "uploading", age=601)
    records.rows[A]["processing_error"] = "old"
    (originals / f"{A}.tif").write_bytes(b"x")
    worker.recover()
    assert records.rows[A]["status"] == "uploaded"
    assert records.rows[A]["processing_error"] is None


def test_uploading_with_nothing_on_disk_fails_with_instructions(setup):
    worker, records, _, _, _ = setup
    records.add(A, "uploading", age=601)
    worker.recover()
    assert records.rows[A]["status"] == "failed"
    assert records.rows[A]["processing_error"] == UNFINISHED


def test_recent_uploading_is_left_alone_whatever_is_on_disk(setup):
    worker, records, originals, _, _ = setup
    records.add(A, "uploading", age=599)
    records.add(B, "uploading", age=599)
    (originals / f"{A}.tif").write_bytes(b"x")
    worker.recover()
    assert records.rows[A]["status"] == "uploading"
    assert records.rows[B]["status"] == "uploading"


def test_recovery_runs_at_most_once_a_minute(setup, monkeypatch):
    worker, records, _, _, _ = setup
    runs = []
    clock = worker._clock
    monkeypatch.setattr(worker, "recover", lambda: runs.append(clock.now))
    worker.tick()
    clock.now += 59
    worker.tick()
    assert len(runs) == 1
    clock.now += 1
    worker.tick()
    assert len(runs) == 2


def test_recovered_record_is_processed_in_the_same_round(setup):
    worker, records, originals, calls, _ = setup
    records.add(A, "uploading", age=700)
    (originals / f"{A}.tif").write_bytes(b"x")
    assert worker.tick() is True
    assert records.rows[A]["status"] == "ready"


def test_tile_zooms_asks_titiler_for_the_cog(setup):
    asked = []

    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def read(self):
            return b'{"minzoom": 18, "maxzoom": 24, "tiles": []}'

    def opener(url, timeout):
        asked.append(url)
        return Reply()

    assert tile_zooms("http://titiler/", "/cogs/", opener)(A) == (18, 24)
    assert tile_zooms("http://titiler", "/cogs", opener)(A) == (18, 24)
    assert asked == [f"http://titiler/cog/WebMercatorQuad/tilejson.json?url=%2Fcogs%2F{A}.tif"] * 2


def test_build_worker_needs_the_keycloak_settings():
    with pytest.raises(SystemExit, match="RASTER_INGEST_TOKEN_URL, RASTER_INGEST_CLIENT_SECRET"):
        build_worker({})
    with pytest.raises(SystemExit, match="set RASTER_INGEST_CLIENT_SECRET$"):
        build_worker({"RASTER_INGEST_TOKEN_URL": "https://kc/token", "RASTER_INGEST_CLIENT_SECRET": " "})


def test_build_worker_defaults_and_overrides():
    base = {"RASTER_INGEST_TOKEN_URL": "https://kc/token", "RASTER_INGEST_CLIENT_SECRET": "s3"}
    worker = build_worker(base)
    assert (worker.originals, worker.cogs) == ("/originals", "/cogs")
    assert worker.records.base_url == "http://postgrest:3000"
    assert worker.zoom_lookup is None
    assert (worker.stale_seconds, worker.settle_seconds) == (3600, 600)
    assert worker.gdal.timeout_seconds == 1800
    worker = build_worker({**base, "RASTER_TITILER_URL": "http://titiler", "RASTER_POSTGREST_URL": "http://p:3000/",
                           "RASTER_INGEST_ORIGINALS": "/o", "RASTER_INGEST_COGS": "/c"})
    assert (worker.originals, worker.cogs) == ("/o", "/c")
    assert worker.records.base_url == "http://p:3000"
    assert worker.zoom_lookup is not None


def test_healthcheck_follows_the_heartbeat(tmp_path):
    beat = tmp_path / "beat"
    assert health.healthy(str(beat), now=NOW, max_age=100) is False
    worker_module.beat(str(beat))
    os.utime(beat, (NOW, NOW))
    assert health.healthy(str(beat), now=NOW + 100, max_age=100) is True
    assert health.healthy(str(beat), now=NOW + 101, max_age=100) is False
