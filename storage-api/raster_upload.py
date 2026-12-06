"""
Large raster uploads (#66): the parts that touch neither HTTP nor the database.

A raster original (GeoTIFF, 50 MB to 3 GB) arrives in chunks over the tus
protocol (raster_routes.py). This module holds what the routes build on:

- UploadStore: the partial file and its bookkeeping on disk. A partial upload
  lives in ``<originals>/.incoming/<uuid>.part`` beside ``<uuid>.json``; when
  the last byte is in, the file is checked and moved to ``<originals>/<uuid>.tif``
  in one rename (same filesystem, so a reader never sees half a file).
- TIFF checks by content: the magic number as soon as the first bytes are in,
  georeferencing tags once the file is complete (the tag directory of a plain
  TIFF may sit at the very end of the file).
- start_refusal: when a new upload to a record is refused.
- originals_problem: why a configured originals folder can't be used.

The file name is always the raster record's uuid, validated by the caller, so
nothing the client sends ends up in a path.
"""

import json
import os
import struct
import time

RASTER_EXTENSIONS = frozenset({".tif", ".tiff"})
INCOMING_DIR = ".incoming"
ORIGINAL_EXT = ".tif"

# Tags that make a TIFF a GeoTIFF: GeoKeyDirectory, ModelPixelScale,
# ModelTiepoint, ModelTransformation.
GEO_TAGS = frozenset({34735, 33550, 33922, 34264})
# A tag directory longer than this is not a raster we want to parse.
MAX_IFD_ENTRIES = 4096
# Bytes needed to recognise TIFF (4) or BigTIFF (8, with its offset size).
HEADER_BYTES = 8


class UploadError(Exception):
    """A problem with an upload that the client should be told about."""


class NotATiff(UploadError):
    pass


class NotGeoreferenced(UploadError):
    pass


def tiff_layout(header):
    """(byte order, is BigTIFF) for the first 8 bytes of a file; raises NotATiff."""
    if len(header) < HEADER_BYTES:
        raise NotATiff("This is not a TIFF file.")
    if header[:2] == b"II":
        order = "<"
    elif header[:2] == b"MM":
        order = ">"
    else:
        raise NotATiff("This is not a TIFF file.")
    (version,) = struct.unpack(order + "H", header[2:4])
    if version == 42:
        return order, False
    if version == 43:
        offset_size, zero = struct.unpack(order + "HH", header[4:8])
        if offset_size == 8 and zero == 0:
            return order, True
    raise NotATiff("This is not a TIFF file.")


def first_ifd_tags(path):
    """The tag numbers in a TIFF's first image directory; raises NotATiff."""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        header = f.read(16)
        order, big = tiff_layout(header[:HEADER_BYTES])
        if big:
            if len(header) < 16:
                raise NotATiff("This TIFF file is cut short.")
            (ifd_offset,) = struct.unpack(order + "Q", header[8:16])
            count_format, entry_size, tag_at = order + "Q", 20, 8
        else:
            (ifd_offset,) = struct.unpack(order + "I", header[4:8])
            count_format, entry_size, tag_at = order + "H", 12, 2
        if ifd_offset < HEADER_BYTES or ifd_offset >= size:
            raise NotATiff("This TIFF file is cut short.")
        f.seek(ifd_offset)
        raw_count = f.read(tag_at)
        if len(raw_count) < tag_at:
            raise NotATiff("This TIFF file is cut short.")
        (count,) = struct.unpack(count_format, raw_count)
        if count == 0 or count > MAX_IFD_ENTRIES:
            raise NotATiff("This TIFF file has no readable image directory.")
        entries = f.read(count * entry_size)
        if len(entries) < count * entry_size:
            raise NotATiff("This TIFF file is cut short.")
    return {
        struct.unpack(order + "H", entries[i * entry_size:i * entry_size + 2])[0]
        for i in range(count)
    }


def check_geotiff(path):
    """Raise unless the file is a TIFF carrying georeferencing tags."""
    if not GEO_TAGS.intersection(first_ifd_tags(path)):
        raise NotGeoreferenced(
            "This TIFF has no georeferencing (no GeoTIFF tags). Export it as a GeoTIFF."
        )


def clean_filename(name, limit=255):
    """The client's file name as plain text for the record: no folders, no control characters."""
    name = (name or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(ch for ch in name if ch.isprintable()).strip()
    return name[:limit]


def raster_extension(filename):
    """The lower-cased extension if it is a raster's; raises UploadError."""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in RASTER_EXTENSIONS:
        raise UploadError("Only GeoTIFF files (.tif, .tiff) can be uploaded as rasters.")
    return ext


def start_refusal(status, last_activity, now, idle_seconds):
    """Why a new upload to a record may not start, or None if it may.

    `status` is the record's media_status text_value (None: no file yet).
    `last_activity` is when the record's partial upload last received data
    (None: there is no partial upload).

    Refused while the worker is converting the file, and while another upload
    is still receiving data. An upload that has been silent for `idle_seconds`
    counts as abandoned, so a record is never locked for good by a closed
    browser tab.
    """
    if status == "processing":
        return "This raster is being processed. Try again when it has finished."
    if status == "uploading" and last_activity is not None and now - last_activity < idle_seconds:
        return "Another upload to this raster is in progress."
    return None


def originals_problem(originals_path, storage_path, media_dirs):
    """Why originals_path can't hold raster originals, or None if it can.

    Originals must not be reachable through mediaserver, which serves the
    top-level folders of the storage root named in MEDIA_DIRS without checking
    the raster token.
    """
    if not originals_path:
        return "RASTER_ORIGINALS_PATH is not set."
    if not os.path.isabs(originals_path):
        return "RASTER_ORIGINALS_PATH must be an absolute path."
    root = os.path.realpath(storage_path)
    target = os.path.realpath(originals_path)
    if target == root:
        return "RASTER_ORIGINALS_PATH must be a folder inside the storage root, not the root itself."
    if os.path.commonpath([root, target]) == root:
        top = os.path.relpath(target, root).split(os.sep)[0]
        if top in media_dirs:
            return (f"RASTER_ORIGINALS_PATH is inside '{top}', which MEDIA_DIRS makes public "
                    "through mediaserver.")
    return None


class UploadStore:
    """Partial and finished raster originals on disk."""

    def __init__(self, originals_path):
        self.originals = originals_path
        self.incoming = os.path.join(originals_path, INCOMING_DIR)

    def _part(self, file_id):
        return os.path.join(self.incoming, f"{file_id}.part")

    def _info(self, file_id):
        return os.path.join(self.incoming, f"{file_id}.json")

    def original_path(self, file_id):
        return os.path.join(self.originals, f"{file_id}{ORIGINAL_EXT}")

    def has_original(self, file_id):
        return os.path.isfile(self.original_path(file_id))

    def create(self, file_id, length, filename, previous_status):
        """Start (or restart) the upload for a record: an empty partial file."""
        os.makedirs(self.incoming, exist_ok=True)
        info = {"length": length, "filename": filename, "previous_status": previous_status}
        with open(self._part(file_id), "wb"):
            pass
        with open(self._info(file_id), "w", encoding="utf-8") as f:
            json.dump(info, f)
        return info

    def info(self, file_id):
        """The upload's bookkeeping, or None if no upload is under way."""
        try:
            with open(self._info(file_id), encoding="utf-8") as f:
                info = json.load(f)
        except (FileNotFoundError, ValueError):
            return None
        if not os.path.isfile(self._part(file_id)):
            return None
        return info

    def offset(self, file_id):
        return os.path.getsize(self._part(file_id))

    def last_activity(self, file_id):
        """When the partial upload last received data (epoch seconds), or None."""
        try:
            return os.path.getmtime(self._part(file_id))
        except FileNotFoundError:
            return None

    def open_append(self, file_id):
        return open(self._part(file_id), "ab")

    def truncate(self, file_id, size):
        with open(self._part(file_id), "r+b") as f:
            f.truncate(size)

    def header(self, file_id):
        with open(self._part(file_id), "rb") as f:
            return f.read(HEADER_BYTES)

    def abort(self, file_id):
        for path in (self._part(file_id), self._info(file_id)):
            try:
                os.remove(path)
            except FileNotFoundError:
                pass

    def finish(self, file_id):
        """Check the complete file and move it into place; returns its size.

        Raises NotATiff / NotGeoreferenced, having removed the upload, if the
        file is not a GeoTIFF.
        """
        part = self._part(file_id)
        try:
            check_geotiff(part)
        except UploadError:
            self.abort(file_id)
            raise
        size = os.path.getsize(part)
        with open(part, "rb") as f:
            os.fsync(f.fileno())
        os.replace(part, self.original_path(file_id))
        try:
            os.remove(self._info(file_id))
        except FileNotFoundError:
            pass
        return size

    def purge_stale(self, max_age_seconds, now=None):
        """Remove partial uploads untouched for max_age_seconds; returns their ids."""
        now = time.time() if now is None else now
        removed = []
        try:
            names = os.listdir(self.incoming)
        except FileNotFoundError:
            return removed
        for name in names:
            if not name.endswith(".part"):
                continue
            file_id = name[:-len(".part")]
            last = self.last_activity(file_id)
            if last is not None and now - last > max_age_seconds:
                self.abort(file_id)
                removed.append(file_id)
        return removed
