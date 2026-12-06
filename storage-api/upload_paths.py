"""
Where storage-api may write an upload (#49).

The storage path is built from upload form fields (``uuid``, ``media_type``)
and the client's file name, so each is checked before a path is built:

- ``uuid`` must be a canonical UUID; it becomes the file name.
- ``media_type`` (non-photo uploads) must be one of the folders in MEDIA_DIRS,
  the same list mediaserver serves. Empty means photo uploads only.
- The extension must be on ALLOWED_EXTENSIONS. Markup and script types (.html,
  .svg, .js, ...) are left out on purpose: mediaserver serves uploads from the
  app's own origin, where they could run.
- The final path must resolve inside the storage root (backstop).

Photo uploads are already restricted: their subtype must be in PHOTO_SUBTYPES
and the file is re-encoded as JPEG.
"""

import os
import re

# Used with fullmatch: `$` would also match before a trailing newline.
UUID_RE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)

# Non-photo uploads: documents, images, audio/video, 3D, GIS, archives.
ALLOWED_EXTENSIONS = frozenset({
    ".pdf", ".txt", ".csv", ".rtf",
    ".doc", ".docx", ".odt", ".xls", ".xlsx", ".ods", ".ppt", ".pptx", ".odp",
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".tif", ".tiff", ".heic", ".heif",
    ".mp3", ".wav", ".ogg", ".m4a", ".mp4", ".webm", ".mov",
    ".ply", ".nxs", ".nxz", ".obj", ".stl", ".glb",
    ".geojson", ".gpkg", ".kml", ".kmz",
    ".zip",
})


class UploadPathError(ValueError):
    """An upload field that can't safely become part of a storage path."""


def parse_media_dirs(value):
    """Comma-separated MEDIA_DIRS -> top-level folder names (same rules as mediaserver)."""
    dirs = []
    for part in (value or "").split(","):
        name = part.strip()
        if name and "/" not in name and "\\" not in name and not name.startswith("."):
            dirs.append(name)
    return dirs


def validate_file_id(value):
    """A client-supplied file id must be a canonical UUID (it becomes the file name)."""
    if not value or not UUID_RE.fullmatch(value):
        raise UploadPathError("uuid must be a UUID.")
    return value


def validate_media_folder(media_type, allowed):
    """Non-photo uploads may only go into an allow-listed top-level folder."""
    if not media_type or media_type not in allowed:
        raise UploadPathError("This media type can't be uploaded here.")
    return media_type


def validate_extension(filename):
    """Return the lower-cased extension if it is allowed."""
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise UploadPathError("This file type can't be uploaded.")
    return ext


def resolve_inside(root, relative_path):
    """Absolute path for relative_path, refusing anything that resolves outside root."""
    root_real = os.path.realpath(root)
    target = os.path.realpath(os.path.join(root_real, relative_path))
    if target == root_real or os.path.commonpath([root_real, target]) != root_real:
        raise UploadPathError("Invalid storage path.")
    return target
