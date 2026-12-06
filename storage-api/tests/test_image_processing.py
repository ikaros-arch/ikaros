"""
EXIF/IPTC infusion. Runs without S3 or the rest of main.py:

    pytest --noconftest tests/test_image_processing.py

infuse_metadata() returns the input unchanged on any exiv2 error, so a bad
key fails silently in production. These tests read the result back.
"""

import io

import pyexiv2
from PIL import Image

from image_processing import convert_to_jpeg, infuse_metadata

METADATA = {
    "uuid": "0b1c2d3e-0000-4000-8000-000000000001",
    "identifier": "KX-1",
    "subtype": "find",
    "creator": "Test Photographer",
    # main.py sets a license from the form or PHOTO_COPYRIGHT_HOLDER + year.
    "license": "The Example Project 2026",
    "trench": "XYZ",
    "context": "12",
    "category": "Pottery",
}


def _jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 50, 50)).save(buf, "PNG")
    jpeg, _ = convert_to_jpeg(buf.getvalue(), "x.png")
    return jpeg


def _read(jpeg: bytes):
    with pyexiv2.ImageData(jpeg) as img:
        return img.read_exif(), img.read_iptc()


def test_infuses_exif_and_iptc_including_the_license():
    jpeg = _jpeg()
    out = infuse_metadata(jpeg, METADATA)
    assert out != jpeg, "nothing was written (exiv2 rejected the patch)"

    exif, iptc = _read(out)
    assert exif["Exif.Photo.ImageUniqueID"] == METADATA["uuid"]
    assert exif["Exif.Image.Artist"] == METADATA["creator"]
    assert exif["Exif.Image.Copyright"] == METADATA["license"]
    assert iptc["Iptc.Application2.ObjectName"] == METADATA["uuid"]
    assert iptc["Iptc.Application2.Byline"] == [METADATA["creator"]]
    assert iptc["Iptc.Application2.Copyright"] == METADATA["license"]
    assert set(iptc["Iptc.Application2.Keywords"]) >= {"Pottery", "XYZ", "KX-1", "find"}


def test_bad_input_returns_the_original_bytes():
    assert infuse_metadata(b"not a jpeg", METADATA) == b"not a jpeg"
