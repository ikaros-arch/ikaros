"""
Tests for photo_license.py: the default copyright line for uploaded photos.

Pure function only (no FastAPI, S3 or exiv2).
"""
from photo_license import effective_license


def test_uploader_license_wins():
    assert effective_license("CC BY 4.0 A. Person", "The Project", 2026) == "CC BY 4.0 A. Person"


def test_holder_and_year_when_no_license():
    assert effective_license(None, "The Project", 2026) == "The Project 2026"
    assert effective_license("", "The Project", 2026) == "The Project 2026"


def test_blank_license_counts_as_none():
    assert effective_license("   ", "The Project", 2026) == "The Project 2026"


def test_no_license_and_no_holder_writes_none():
    assert effective_license(None, "", 2026) is None
    assert effective_license(None, None, 2026) is None
    assert effective_license("", "   ", 2026) is None
