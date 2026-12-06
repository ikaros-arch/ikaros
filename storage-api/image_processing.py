"""
Image processing helpers for the storage-api.

Responsibilities
----------------
* Decide whether an upload is a "photo" upload (one of the IIIF subtypes:
  field / find / bag / vessel) or a generic file upload.
* For photo uploads, normalise the input to a JPEG suitable for IIPImage:
    - decode HEIC/HEIF, PNG, TIFF, WEBP, JPEG transparently;
    - apply EXIF orientation and reset the orientation tag to 1;
    - convert to RGB (no ICC profile embedded → assumed sRGB by viewers);
    - re-encode as JPEG quality 90, keeping the EXIF block.
* Extract EXIF DateTimeOriginal as an ISO-8601 string for the frontend to
  pre-fill the photo's `recorded_at` field.

The conversion is intentionally lossy-once: we save the JPEG straight into
the IIIF tree at `/data/iiif/<subtype>/<uuid>.jpg` and discard the original.
"""

from __future__ import annotations

import io
import logging
import os
from datetime import datetime
from typing import Optional, Tuple

from PIL import Image, ImageOps, ExifTags

try:
    # Adds HEIC/HEIF support to Pillow.
    from pillow_heif import register_heif_opener

    register_heif_opener()
except ImportError:  # pragma: no cover
    logging.getLogger(__name__).warning(
        "pillow-heif not installed; HEIC/HEIF uploads will fail to decode."
    )

try:
    # pyexiv2 wraps the C++ exiv2 library. Used by `infuse_metadata` to
    # write EXIF / IPTC fields back into the converted JPEG so the
    # database context (uuid, identifier, trench, context, …) travels
    # with the file when shared outside the database.
    import pyexiv2  # type: ignore

    _PYEXIV2_OK = True
except ImportError:  # pragma: no cover
    pyexiv2 = None  # type: ignore
    _PYEXIV2_OK = False
    logging.getLogger(__name__).warning(
        "pyexiv2 not installed; uploaded photos will not get DB metadata "
        "written into their EXIF/IPTC headers."
    )

logger = logging.getLogger(__name__)

# Subtypes that map to an IIIF subdirectory served by IIPImage.
PHOTO_SUBTYPES = frozenset({"field", "find", "bag", "vessel"})

# Image input formats accepted for photo uploads. Anything else is rejected
# at the API layer with a 400.
ACCEPTED_PHOTO_EXTENSIONS = frozenset(
    {".jpg", ".jpeg", ".png", ".heic", ".heif", ".tif", ".tiff", ".webp"}
)

# Filesystem subtree served by IIPImage. Combined with STORAGE_PATH at the
# call site, e.g. /files/iiif/bag/<uuid>.jpg.
IIIF_SUBDIR = "iiif"

# JPEG encoding settings.
JPEG_QUALITY = 90

# EXIF tag numbers we care about by name.
_EXIF_TAGS = {name: num for num, name in ExifTags.TAGS.items()}
_DATETIME_ORIGINAL_TAG = _EXIF_TAGS.get("DateTimeOriginal", 36867)
_ORIENTATION_TAG = _EXIF_TAGS.get("Orientation", 274)


def is_photo_subtype(subtype: Optional[str]) -> bool:
    """True if the upload should land in the IIIF tree as a JPEG."""
    return bool(subtype) and subtype.lower() in PHOTO_SUBTYPES


def iiif_relative_path(subtype: str, file_id: str) -> str:
    """Path of the converted JPEG relative to STORAGE_PATH."""
    return f"{IIIF_SUBDIR}/{subtype.lower()}/{file_id}.jpg"


def _parse_exif_datetime(raw: str) -> Optional[str]:
    """Convert an EXIF DateTimeOriginal string to ISO-8601, or return None."""
    if not raw:
        return None
    # EXIF format is "YYYY:MM:DD HH:MM:SS".
    try:
        dt = datetime.strptime(raw.strip(), "%Y:%m:%d %H:%M:%S")
    except ValueError:
        logger.warning("Could not parse EXIF DateTimeOriginal %r", raw)
        return None
    return dt.isoformat()


def convert_to_jpeg(
    raw_bytes: bytes,
    source_filename: str,
) -> Tuple[bytes, Optional[str]]:
    """
    Decode `raw_bytes`, normalise orientation, and re-encode as JPEG.

    Returns
    -------
    (jpeg_bytes, recorded_at_iso)
        jpeg_bytes        : the encoded JPEG ready to write to disk / S3.
        recorded_at_iso   : ISO-8601 capture time from EXIF, or None.
    """
    extension = os.path.splitext(source_filename)[1].lower()
    if extension and extension not in ACCEPTED_PHOTO_EXTENSIONS:
        raise ValueError(
            f"Unsupported photo format {extension!r}; "
            f"expected one of {sorted(ACCEPTED_PHOTO_EXTENSIONS)}"
        )

    with Image.open(io.BytesIO(raw_bytes)) as image:
        # Apply EXIF orientation so the saved pixels are upright. After this
        # call the orientation tag in the returned EXIF (if any) is reset to
        # 1, which is what we want.
        image = ImageOps.exif_transpose(image)

        # Pull EXIF before mode conversion (some modes drop it).
        exif_bytes = image.info.get("exif")
        recorded_at = None
        try:
            exif = image.getexif()
            raw_dt = exif.get(_DATETIME_ORIGINAL_TAG)
            if raw_dt:
                recorded_at = _parse_exif_datetime(raw_dt)
        except Exception:  # noqa: BLE001
            logger.exception("Failed to read EXIF from %s", source_filename)

        # JPEG cannot store alpha; flatten on white if needed.
        if image.mode in ("RGBA", "LA"):
            background = Image.new("RGB", image.size, (255, 255, 255))
            background.paste(image, mask=image.split()[-1])
            image = background
        elif image.mode != "RGB":
            image = image.convert("RGB")

        out = io.BytesIO()
        save_kwargs = {
            "format": "JPEG",
            "quality": JPEG_QUALITY,
            "optimize": True,
            "progressive": True,
        }
        if exif_bytes:
            save_kwargs["exif"] = exif_bytes
        image.save(out, **save_kwargs)

    return out.getvalue(), recorded_at


# ---------------------------------------------------------------------------
# Metadata infusion
# ---------------------------------------------------------------------------

# Mapping of `metadata` dict keys produced by the frontend to a (label,
# value) used in the human-readable summary that we stuff into
# Exif.Image.ImageDescription / Iptc.Application2.Caption. Order matters:
# this is the order things appear in the joined string.
_SUMMARY_FIELDS = (
    ("uuid",              "Database Record"),
    ("identifier",        "Identifier"),
    ("parent_identifier", "Parent"),
    ("trench",            "Trench"),
    ("context",           "Context"),
    ("category",          "Category"),
    ("description",       "Description"),
)


def _build_summary(metadata: dict) -> str:
    """Compose the joined ' | ' summary written to ImageDescription."""
    parts = []
    for key, label in _SUMMARY_FIELDS:
        value = metadata.get(key)
        if value:
            parts.append(f"{label}: {value}")
    parts.append(
        f"Database matched: {datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S')}"
    )
    return " | ".join(parts)


def _build_headline(metadata: dict) -> Optional[str]:
    """A short, human-readable label for the photo (IPTC Headline)."""
    subtype = (metadata.get("subtype") or "").strip().lower()
    identifier = metadata.get("identifier")
    if not identifier:
        return None
    pretty = {
        "field":  "Field photo",
        "find":   "Special Find",
        "bag":    "Pottery Bag",
        "vessel": "Vessel",
    }.get(subtype, subtype.title() if subtype else "Photo")
    return f"{pretty} {identifier}".strip()


def infuse_metadata(jpeg_bytes: bytes, metadata: dict) -> bytes:
    """
    Write database context into the JPEG's EXIF and IPTC headers.

    The mapping mirrors the legacy K25 import_photos script so that files
    exported from the system carry self-describing provenance:

        Exif.Photo.ImageUniqueID     <- uuid
        Exif.Photo.UserComment       <- "<Subtype>: <identifier>"
        Exif.Image.ImageDescription  <- joined summary
        Exif.Image.Artist            <- creator
        Exif.Image.Copyright         <- license
        Iptc.Application2.ObjectName <- uuid
        Iptc.Application2.Headline   <- "<Subtype> <identifier>"
        Iptc.Application2.Caption    <- joined summary
        Iptc.Application2.Byline     <- creator
        Iptc.Application2.Copyright  <- license
        Iptc.Application2.Category   <- trench
        Iptc.Application2.SuppCategory <- [context]
        Iptc.Application2.Keywords   <- [category, trench, identifier, subtype]

    On any failure (pyexiv2 missing, exiv2 rejects the buffer, …) the
    original bytes are returned unchanged and a warning is logged. We never
    fail an upload because metadata infusion didn't work.
    """
    if not _PYEXIV2_OK or not metadata:
        return jpeg_bytes

    try:
        with pyexiv2.ImageData(jpeg_bytes) as img:
            exif_patch: dict = {}
            iptc_patch: dict = {}

            uuid_v       = metadata.get("uuid")
            identifier   = metadata.get("identifier")
            subtype      = (metadata.get("subtype") or "").strip().lower()
            creator      = metadata.get("creator")
            license_v    = metadata.get("license")
            trench       = metadata.get("trench")
            context_v    = metadata.get("context")
            category     = metadata.get("category")

            if uuid_v:
                exif_patch["Exif.Photo.ImageUniqueID"] = str(uuid_v)
                iptc_patch["Iptc.Application2.ObjectName"] = str(uuid_v)

            if identifier:
                label = {
                    "field":  "Field",
                    "find":   "Find",
                    "bag":    "Bag",
                    "vessel": "Vessel",
                }.get(subtype, subtype.title() or "Photo")
                exif_patch["Exif.Photo.UserComment"] = f"{label}: {identifier}"

            headline = _build_headline(metadata)
            if headline:
                iptc_patch["Iptc.Application2.Headline"] = headline

            summary = _build_summary(metadata)
            if summary:
                exif_patch["Exif.Image.ImageDescription"] = summary
                iptc_patch["Iptc.Application2.Caption"] = summary

            if creator:
                exif_patch["Exif.Image.Artist"] = str(creator)
                iptc_patch["Iptc.Application2.Byline"] = str(creator)

            if license_v:
                exif_patch["Exif.Image.Copyright"] = str(license_v)
                # exiv2's name for IPTC 2:116 "Copyright Notice". The earlier
                # "CopyrightNotice" is not a valid key: exiv2 rejected the whole
                # IPTC write and, as main.py then always set a license, no upload got
                # any metadata from 2026-05-01 until this fix (2026-10-25).
                iptc_patch["Iptc.Application2.Copyright"] = str(license_v)

            if trench:
                iptc_patch["Iptc.Application2.Category"] = str(trench)[:3] or str(trench)

            if context_v:
                iptc_patch["Iptc.Application2.SuppCategory"] = [str(context_v)]

            # Keywords: union of category, trench, identifier, subtype, plus
            # anything already present in the file.
            existing = []
            try:
                existing_iptc = img.read_iptc() or {}
                kw = existing_iptc.get("Iptc.Application2.Keywords")
                if isinstance(kw, list):
                    existing = [str(k) for k in kw]
                elif isinstance(kw, str) and kw:
                    existing = [kw]
            except Exception:  # noqa: BLE001
                existing = []

            extra_keywords = [v for v in (category, trench, identifier, subtype) if v]
            existing_lower = {k.lower() for k in existing}
            for kw in extra_keywords:
                if str(kw).lower() not in existing_lower:
                    existing.append(str(kw))
                    existing_lower.add(str(kw).lower())
            if existing:
                iptc_patch["Iptc.Application2.Keywords"] = existing

            if exif_patch:
                img.modify_exif(exif_patch)
            if iptc_patch:
                img.modify_iptc(iptc_patch)

            return img.get_bytes()
    except Exception:  # noqa: BLE001
        logger.exception("Failed to infuse metadata into JPEG; keeping original bytes.")
        return jpeg_bytes
