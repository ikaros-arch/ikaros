"""
Tests for upload_paths.py (#49): the checks on where an upload may be written.

Pure functions only (no FastAPI or S3), written as plain assert-style tests.
"""
import os
import tempfile

from upload_paths import (
    ALLOWED_EXTENSIONS,
    UploadPathError,
    parse_media_dirs,
    resolve_inside,
    validate_extension,
    validate_file_id,
    validate_media_folder,
)

GOOD_UUID = "3f1c2b6e-8d4a-4c1e-9b7a-2e5d6f708192"


def _rejected(fn, *args):
    try:
        fn(*args)
    except UploadPathError:
        return True
    return False


def test_parse_media_dirs():
    assert parse_media_dirs(" iiif, Document ,,3D Model ") == ["iiif", "Document", "3D Model"]
    assert parse_media_dirs("a/b,a\\b,.,..,.hidden,ok") == ["ok"]
    assert parse_media_dirs("") == []
    assert parse_media_dirs(None) == []


def test_file_id_accepts_canonical_uuids():
    assert validate_file_id(GOOD_UUID) == GOOD_UUID
    assert validate_file_id(GOOD_UUID.upper()) == GOOD_UUID.upper()


def test_file_id_rejects_everything_else():
    for bad in (
        "", None, "abc", "../../etc/passwd", f"{GOOD_UUID}/x", f"../{GOOD_UUID}",
        f"{{{GOOD_UUID}}}", f"urn:uuid:{GOOD_UUID}", GOOD_UUID.replace("-", ""),
        f"{GOOD_UUID}\n",
    ):
        assert _rejected(validate_file_id, bad), bad


def test_media_folder_must_be_allow_listed():
    allowed = ["Document", "3D Model"]
    assert validate_media_folder("Document", allowed) == "Document"
    assert validate_media_folder("3D Model", allowed) == "3D Model"
    for bad in (None, "", "backups", "postgres", "../Document", "Document/..", "document"):
        assert _rejected(validate_media_folder, bad, allowed), bad
    assert _rejected(validate_media_folder, "Document", [])  # empty list: photo uploads only


def test_extension_allow_list():
    assert validate_extension("report.pdf") == ".pdf"
    assert validate_extension("REPORT.PDF") == ".pdf"
    assert validate_extension("scan.final.tiff") == ".tiff"
    for bad in (None, "", "noextension", "page.html", "image.svg", "x.js", "x.pdf.html", "../../x.sh"):
        assert _rejected(validate_extension, bad), bad


def test_markup_and_script_types_are_not_allowed():
    for ext in (".html", ".htm", ".xhtml", ".svg", ".xml", ".js", ".mjs", ".php", ".sh"):
        assert ext not in ALLOWED_EXTENSIONS, ext


def test_resolve_inside_keeps_paths_in_the_root():
    with tempfile.TemporaryDirectory() as root:
        root_real = os.path.realpath(root)
        target = resolve_inside(root, "Document/x.pdf")
        assert target == os.path.join(root_real, "Document", "x.pdf")
        for bad in ("../x", "Document/../../x", "/etc/passwd", "", "."):
            assert _rejected(resolve_inside, root, bad), bad


def test_resolve_inside_refuses_symlink_escapes():
    with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as outside:
        os.symlink(outside, os.path.join(root, "link"))
        assert _rejected(resolve_inside, root, "link/x.pdf")
