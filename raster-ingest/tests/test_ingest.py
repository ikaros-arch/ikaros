"""
Ingest of one file (#67). The fixtures are small GeoTIFFs built with GDAL's
own tools, so these tests need gdal-bin and are skipped without it; the pure
functions at the bottom run anywhere.
"""

import json
import os
import re
import shutil
import subprocess

import pytest

import ingest as ingest_module
from gdal_cli import Gdal, GdalError, last_words
from ingest import (BAD_OUTLINE, NO_OVERLAP, IngestError, clean_number, clip_fill, cog_creation_options,
                    cutline_collection, data_type, describe, footprint_overview, geojson_to_ewkt, ingest,
                    local_crs_name, rectangle_ewkt, type_warnings)

needs_gdal = pytest.mark.skipif(
    not all(shutil.which(tool) for tool in ("gdalinfo", "gdal_translate", "gdal_footprint",
                                            "gdaltransform", "gdalbuildvrt", "gdalwarp")),
    reason="GDAL command-line tools not installed")

W, H = 64, 48
# 1 m pixels, upper left at (500000, 4100048) in UTM 35N
ULLR = ["500000", "4100048", "500064", "4100000"]
FILE_ID = "2dcc387a-8869-4c8c-bcbf-e83e4dbf7b3e"


def run(*args):
    subprocess.run(args, check=True, capture_output=True)


def pgm(path, value_at):
    with open(path, "wb") as handle:
        handle.write(b"P5 %d %d 255\n" % (W, H))
        handle.write(bytes(value_at(x, y) for y in range(H) for x in range(W)))


@pytest.fixture
def folders(tmp_path):
    originals, cogs, work = tmp_path / "originals", tmp_path / "cogs", tmp_path / "work"
    for folder in (originals, cogs, work):
        folder.mkdir()
    return originals, cogs, work


def make_rgb(folders, alpha=None, srs="EPSG:32635"):
    """8-bit RGB (optionally + alpha from alpha(x, y)) as the uploaded original."""
    originals, _, work = folders
    bands = []
    for index, name in enumerate(["r", "g", "b"] + (["a"] if alpha else [])):
        path = str(work / f"{name}.pgm")
        pgm(path, alpha if name == "a" else (lambda x, y, i=index: (x * 3 + y + i * 40) % 256))
        bands.append(path)
    vrt = str(work / "rgb.vrt")
    run("gdalbuildvrt", "-q", "-separate", vrt, *bands)
    args = ["gdal_translate", "-q", "-colorinterp", "red,green,blue" + (",alpha" if alpha else "")]
    if srs:
        args += ["-a_srs", srs, "-a_ullr", *ULLR]
    run(*args, vrt, str(originals / f"{FILE_ID}.tif"))


def make_dem(folders):
    """Float32 DEM in UTM 30N: values 100.5 .. 147.5 by row, the first 8 columns nodata."""
    originals, _, work = folders
    rows = "\n".join(" ".join("-32767" if x < 8 else str(100.5 + y) for x in range(W)) for y in range(H))
    asc = work / "dem.asc"
    asc.write_text(f"ncols {W}\nnrows {H}\nxllcorner 250000\nyllcorner 3300000\ncellsize 1\n"
                   f"NODATA_value -32767\n{rows}\n")
    run("gdal_translate", "-q", "-ot", "Float32", "-a_srs", "EPSG:32630", str(asc),
        str(originals / f"{FILE_ID}.tif"))


def go(folders, raster_type=None, gdal=None, zoom_lookup=None, clip=None):
    originals, cogs, _ = folders
    return ingest(FILE_ID, raster_type, str(originals), str(cogs), gdal or Gdal(), zoom_lookup, clip=clip)


def square(x0, y0, x1, y1):
    """A crop outline as PostgREST returns the column: GeoJSON in EPSG:32635."""
    return {"type": "MultiPolygon", "coordinates": [[[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]]}


def ys(ewkt):
    return [float(pair.split()[1]) for pair in re.findall(r"-?\d+\.\d+ -?\d+\.\d+", ewkt)]


def pixel(path, x, y):
    """The band values at a ground position, as gdallocationinfo prints them."""
    out = subprocess.run(["gdallocationinfo", "-valonly", "-geoloc", str(path), str(x), str(y)],
                         check=True, capture_output=True, text=True).stdout.split()
    return [float(value) for value in out]


def structure(path):
    return Gdal().info(str(path))["metadata"]["IMAGE_STRUCTURE"]


def xs(ewkt):
    return [float(pair.split()[0]) for pair in re.findall(r"-?\d+\.\d+ -?\d+\.\d+", ewkt)]


def leftovers(cogs):
    return sorted(os.listdir(cogs / ".tmp")) if (cogs / ".tmp").exists() else []


@needs_gdal
def test_rgb_becomes_a_cog_with_its_description(folders):
    make_rgb(folders)
    result = go(folders, "orthophoto")
    cog = folders[1] / f"{FILE_ID}.tif"
    assert structure(cog)["LAYOUT"] == "COG"
    assert structure(cog)["COMPRESSION"] == "DEFLATE"
    assert "PREDICTOR" not in structure(cog)
    meta = result["file_metadata"]
    assert (meta["width_px"], meta["height_px"], meta["band_count"]) == (W, H, 3)
    assert meta["data_type"] == "uint8"
    assert meta["source_crs"] == "EPSG:32635"
    assert meta["pixel_size"] == pytest.approx(1.0)
    assert meta["value_min"] is None and meta["value_max"] is None
    assert meta["source_size_bytes"] == os.path.getsize(folders[0] / f"{FILE_ID}.tif")
    assert meta["cog_size_bytes"] == os.path.getsize(cog)
    assert meta["warnings"] == []
    json.dumps(result, allow_nan=False)


@needs_gdal
def test_footprint_of_a_full_image_is_its_rectangle_in_utm35(folders):
    make_rgb(folders)
    geom = go(folders)["geom"]
    assert geom.startswith("SRID=32635;MULTIPOLYGON(((")
    assert min(xs(geom)) == pytest.approx(500000, abs=0.01)
    assert max(xs(geom)) == pytest.approx(500064, abs=0.01)


@needs_gdal
def test_footprint_follows_the_valid_pixels_not_the_image(folders):
    make_rgb(folders, alpha=lambda x, y: 255 if x < 20 else 0)
    result = go(folders, "orthophoto")
    assert max(xs(result["geom"])) == pytest.approx(500020, abs=0.01)
    assert result["file_metadata"]["band_count"] == 4
    assert result["file_metadata"]["warnings"] == []  # 3 colour bands + alpha is an orthophoto


@needs_gdal
def test_dem_keeps_values_gets_predictor_and_a_reprojected_footprint(folders):
    make_dem(folders)
    result = go(folders, "dem")
    meta = result["file_metadata"]
    assert structure(folders[1] / f"{FILE_ID}.tif")["PREDICTOR"] == "3"
    assert meta["data_type"] == "float32"
    assert meta["nodata"] == -32767
    assert meta["value_min"] == pytest.approx(100.5)
    assert meta["value_max"] == pytest.approx(147.5)
    assert meta["source_crs"] == "EPSG:32630"
    assert meta["warnings"] == []
    # UTM 30N easting 250000 is far west of zone 35: reprojected, not copied.
    assert max(xs(result["geom"])) < 0


@needs_gdal
def test_dem_footprint_leaves_out_the_nodata_columns(folders, monkeypatch):
    make_dem(folders)
    outline = go(folders)["geom"]
    monkeypatch.setattr(Gdal, "footprint", lambda *a, **k: (_ for _ in ()).throw(GdalError("no")))
    rectangle = go(folders)["geom"]
    assert max(xs(rectangle)) - min(xs(rectangle)) > max(xs(outline)) - min(xs(outline)) + 5


@needs_gdal
def test_file_contradicting_the_raster_type_is_converted_with_a_warning(folders):
    make_rgb(folders)
    result = go(folders, "dem")
    assert (folders[1] / f"{FILE_ID}.tif").exists()
    warnings = result["file_metadata"]["warnings"]
    assert [w["code"] for w in warnings] == ["type_mismatch"]
    assert "marked DEM" in warnings[0]["message"] and "3 bands of type uint8" in warnings[0]["message"]


@needs_gdal
def test_single_band_marked_orthophoto_warns(folders):
    make_dem(folders)
    warnings = go(folders, "orthophoto")["file_metadata"]["warnings"]
    assert [w["code"] for w in warnings] == ["type_mismatch"]


@needs_gdal
def test_footprint_falls_back_to_the_rectangle_with_a_warning(folders, monkeypatch):
    make_rgb(folders, alpha=lambda x, y: 255 if x < 20 else 0)
    monkeypatch.setattr(Gdal, "footprint", lambda *a, **k: (_ for _ in ()).throw(GdalError("boom")))
    result = go(folders)
    assert max(xs(result["geom"])) == pytest.approx(500064, abs=0.01)
    assert min(xs(result["geom"])) == pytest.approx(500000, abs=0.01)
    assert [w["code"] for w in result["file_metadata"]["warnings"]] == ["footprint_rectangle"]
    assert "boom" in result["file_metadata"]["warnings"][0]["message"]


@needs_gdal
def test_crs_with_no_way_to_the_site_grid_says_what_to_do(folders, monkeypatch):
    make_rgb(folders)
    monkeypatch.setattr(Gdal, "footprint", lambda *a, **k: (_ for _ in ()).throw(GdalError("no")))
    monkeypatch.setattr(Gdal, "transform",
                        lambda *a, **k: (_ for _ in ()).throw(GdalError(last_words(NO_OPERATION_STDERR))))
    with pytest.raises(IngestError, match=r"cannot be converted to the site grid \(EPSG:32635\)") as caught:
        go(folders)
    assert "Local Coordinates (m)" in str(caught.value)
    assert not (folders[1] / f"{FILE_ID}.tif").exists()


@needs_gdal
def test_other_failures_to_reproject_the_corners_are_conversion_failures(folders, monkeypatch):
    make_rgb(folders)
    monkeypatch.setattr(Gdal, "footprint", lambda *a, **k: (_ for _ in ()).throw(GdalError("no")))
    monkeypatch.setattr(Gdal, "transform", lambda *a, **k: (_ for _ in ()).throw(GdalError("disk full")))
    with pytest.raises(IngestError, match="The conversion failed: disk full"):
        go(folders)


LOCAL_SRS = ('LOCAL_CS["Local Coordinates (m)",LOCAL_DATUM["Local Datum",0],UNIT["metre",1],'
             'AXIS["X",EAST],AXIS["Y",NORTH]]')


@needs_gdal
def test_file_in_a_local_crs_is_refused_before_converting(folders, monkeypatch):
    make_rgb(folders, srs=LOCAL_SRS)
    monkeypatch.setattr(Gdal, "to_cog", lambda *a, **k: pytest.fail("converted a file it cannot place"))
    with pytest.raises(IngestError, match=r"local coordinate system \(Local Coordinates \(m\)\)"):
        go(folders)
    assert not (folders[1] / f"{FILE_ID}.tif").exists()


def test_local_crs_name():
    assert local_crs_name({"coordinateSystem": {"wkt": 'ENGCRS["Local Coordinates (m)",\n EDATUM[""]]'}}) \
        == "Local Coordinates (m)"
    assert local_crs_name({"coordinateSystem": {"wkt": 'LOCAL_CS["",LOCAL_DATUM["x",0]]'}}) == "unnamed"
    assert local_crs_name({"coordinateSystem": {"wkt": 'PROJCRS["WGS 84 / UTM zone 35N",BASEGEOGCRS[]]'}}) is None
    # UTM with a local vertical part can still be placed: only a local CRS as a whole is refused
    compound = 'COMPOUNDCRS["UTM 35N + local height",PROJCRS["WGS 84 / UTM zone 35N"],ENGCRS["height"]]'
    assert local_crs_name({"coordinateSystem": {"wkt": compound}}) is None
    assert local_crs_name({}) is None


@needs_gdal
def test_running_twice_gives_the_same_result(folders):
    make_dem(folders)
    first = go(folders, "dem")
    data = (folders[1] / f"{FILE_ID}.tif").read_bytes()
    assert go(folders, "dem") == first
    assert (folders[1] / f"{FILE_ID}.tif").read_bytes() == data
    assert leftovers(folders[1]) == []


@needs_gdal
def test_corrupt_file_fails_and_leaves_the_earlier_cog_alone(folders):
    originals, cogs, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"II*\x00" + b"\x08\x00\x00\x00" + b"\xff" * 300)
    (cogs / f"{FILE_ID}.tif").write_bytes(b"the previous cog")
    with pytest.raises(IngestError, match="could not be read"):
        go(folders)
    assert (cogs / f"{FILE_ID}.tif").read_bytes() == b"the previous cog"
    assert leftovers(cogs) == []


@needs_gdal
def test_truncated_file_fails_in_conversion_and_cleans_up(folders):
    make_rgb(folders)
    original = folders[0] / f"{FILE_ID}.tif"
    data = original.read_bytes()
    original.write_bytes(data[: len(data) // 2])
    with pytest.raises(IngestError):
        go(folders)
    assert not (folders[1] / f"{FILE_ID}.tif").exists()
    assert leftovers(folders[1]) == []


@needs_gdal
def test_file_without_coordinates_is_refused(folders):
    make_rgb(folders, srs=None)
    with pytest.raises(IngestError, match="no coordinate system"):
        go(folders)
    assert not (folders[1] / f"{FILE_ID}.tif").exists()


def test_missing_original_is_reported(folders):
    with pytest.raises(IngestError, match="missing"):
        go(folders, gdal=object())


@needs_gdal
def test_zoom_range_comes_from_the_lookup(folders):
    make_rgb(folders)
    seen = []
    meta = go(folders, zoom_lookup=lambda file_id: seen.append(file_id) or (17, 23))["file_metadata"]
    assert (meta["min_zoom"], meta["max_zoom"]) == (17, 23)
    assert seen == [FILE_ID]


@needs_gdal
def test_tile_server_being_down_does_not_fail_the_ingest(folders):
    make_rgb(folders)

    def down(file_id):
        raise OSError("connection refused")

    meta = go(folders, zoom_lookup=down)["file_metadata"]
    assert (meta["min_zoom"], meta["max_zoom"]) == (None, None)
    assert [w["code"] for w in meta["warnings"]] == ["zoom_unknown"]
    assert (folders[1] / f"{FILE_ID}.tif").exists()


def test_zoom_lookup_runs_after_the_cog_is_in_place(folders):
    """TiTiler reads <cogs>/<uuid>.tif, so the file must be there when it is asked."""
    originals, cogs, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"x")
    present = []
    go(folders, gdal=FakeGdal(), zoom_lookup=lambda f: present.append((cogs / f"{f}.tif").exists()) or (1, 2))
    assert present == [True]


# -- without GDAL -------------------------------------------------------------

INFO = {
    "size": [W, H],
    "geoTransform": [500000, 1, 0, 4100048, 0, -1],
    "coordinateSystem": {"wkt": "PROJCRS[...]"},
    "cornerCoordinates": {"upperLeft": [0, 10], "upperRight": [10, 10],
                          "lowerRight": [10, 0], "lowerLeft": [0, 0]},
    "stac": {"proj:epsg": 32635},
    "bands": [{"type": "Byte", "colorInterpretation": "Gray"}],
}


class FakeGdal:
    """Stands in for the GDAL tools: writes a file for the COG, records the calls."""

    def __init__(self, fail_conversion=False, info=INFO):
        self.calls, self.fail_conversion, self._info = [], fail_conversion, info

    def info(self, path, stats=False):
        self.calls.append(("info", os.path.basename(os.path.dirname(path)), stats))
        return self._info

    def to_clipped_cog(self, source, target, cutline, options, fill=None):
        with open(cutline, encoding="utf-8") as handle:
            self.calls.append(("to_clipped_cog", json.load(handle), options, fill))
        with open(target, "wb") as handle:
            handle.write(b"a cropped cog")

    def to_cog(self, source, target, options):
        self.calls.append(("to_cog", options))
        with open(target, "wb") as handle:
            handle.write(b"half a cog")
        with open(target + ".ovr.tmp", "wb") as handle:
            handle.write(b"scratch")
        if self.fail_conversion:
            raise GdalError("disk full")

    def footprint(self, path, srid, overview=None, max_points=200):
        return {"features": [{"geometry": {"type": "Polygon",
                                           "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 0]]]}}]}

    def transform(self, points, source_srs, srid):
        return [(x + 100, y + 100) for x, y in points]


def test_failed_conversion_removes_the_partial_output(folders):
    originals, cogs, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"x")
    with pytest.raises(IngestError, match="conversion failed: disk full"):
        go(folders, gdal=FakeGdal(fail_conversion=True))
    assert leftovers(cogs) == []
    assert not (cogs / f"{FILE_ID}.tif").exists()


def test_cog_is_written_to_tmp_then_moved_into_place(folders):
    originals, cogs, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"x")
    gdal = FakeGdal()
    go(folders, gdal=gdal)
    assert (cogs / f"{FILE_ID}.tif").read_bytes() == b"half a cog"
    assert leftovers(cogs) == []
    # described from the temporary file, with statistics because it has one band
    assert ("info", ".tmp", True) in gdal.calls


def test_statistics_are_not_computed_for_colour_images(folders):
    originals, _, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"x")
    gdal = FakeGdal(info={**INFO, "bands": [{"type": "Byte"}] * 3})
    go(folders, gdal=gdal)
    assert ("info", ".tmp", False) in gdal.calls


def test_file_without_bands_is_refused(folders):
    originals, _, _ = folders
    (originals / f"{FILE_ID}.tif").write_bytes(b"x")
    with pytest.raises(IngestError, match="no raster bands"):
        go(folders, gdal=FakeGdal(info={**INFO, "bands": []}))


def test_creation_options_follow_the_spike():
    options = cog_creation_options({"bands": [{"type": "Byte"}] * 3})
    assert options == ["COMPRESS=DEFLATE", "BLOCKSIZE=512", "NUM_THREADS=ALL_CPUS", "BIGTIFF=IF_SAFER"]
    assert "PREDICTOR=3" in cog_creation_options({"bands": [{"type": "Float32"}]})
    assert "PREDICTOR=3" not in cog_creation_options({"bands": [{"type": "Int16"}]})
    assert "PREDICTOR=3" not in cog_creation_options({"bands": [{"type": "Float32"}, {"type": "Byte"}]})


def test_type_warnings():
    def bands(*interps, kind="Byte"):
        return {"bands": [{"type": kind, "colorInterpretation": i} for i in interps]}

    rgb, rgba = bands("Red", "Green", "Blue"), bands("Red", "Green", "Blue", "Alpha")
    grey = bands("Gray", kind="Float32")
    assert type_warnings("orthophoto", rgb) == []
    assert type_warnings("orthophoto", rgba) == []
    assert type_warnings("dem", grey) == []
    assert type_warnings(None, rgb) == [] and type_warnings(None, grey) == []
    assert type_warnings("something-new", rgb) == []
    assert "plus alpha" in type_warnings("dem", rgba)[0]["message"]
    assert "1 band of type float32" in type_warnings("orthophoto", grey)[0]["message"]
    assert type_warnings("dem", bands("Gray", "Alpha")) == []


def test_footprint_overview_picks_the_first_small_enough():
    def info(size, overviews):
        return {"size": size, "bands": [{"overviews": [{"size": s} for s in overviews]}]}

    assert footprint_overview(info([1000, 900], [[500, 450]])) is None
    assert footprint_overview(info([8000, 6000], [[4000, 3000], [2000, 1500], [1000, 750]])) == 1
    assert footprint_overview(info([8000, 3000], [[4000, 1500]])) == 0
    assert footprint_overview(info([8000, 3000], [])) is None
    assert footprint_overview({"size": [8000, 3000], "bands": []}) is None


def test_geojson_to_ewkt():
    square = [[0, 0, 5], [2, 0, 5], [2, 2.00049, 5], [0, 0, 5]]
    hole = [[0.5, 0.5], [1, 0.5], [1, 1], [0.5, 0.5]]
    collection = {"features": [
        {"geometry": {"type": "Polygon", "coordinates": [square, hole]}},
        {"geometry": {"type": "MultiPolygon", "coordinates": [[square]]}},
        {"geometry": None},
    ]}
    assert geojson_to_ewkt(collection) == (
        "SRID=32635;MULTIPOLYGON("
        "((0.000 0.000,2.000 0.000,2.000 2.000,0.000 0.000),(0.500 0.500,1.000 0.500,1.000 1.000,0.500 0.500)),"
        "((0.000 0.000,2.000 0.000,2.000 2.000,0.000 0.000)))")
    assert geojson_to_ewkt({"features": []}) is None
    assert geojson_to_ewkt({"features": [{"geometry": {"type": "Polygon", "coordinates": []}}]}) is None
    assert geojson_to_ewkt(None) is None


def test_rectangle_is_closed():
    assert rectangle_ewkt([(0, 1), (1, 1), (1, 0), (0, 0)]) == (
        "SRID=32635;MULTIPOLYGON(((0.000 1.000,1.000 1.000,1.000 0.000,0.000 0.000,0.000 1.000)))")


def test_numbers_are_json_safe():
    assert clean_number(float("nan")) == "nan"
    assert clean_number(float("inf")) == "inf" and clean_number(float("-inf")) == "-inf"
    assert clean_number(-32767.0) == -32767.0 and clean_number(None) is None
    meta = describe({}, {"size": [1, 1], "bands": [{"type": "Float32", "noDataValue": float("nan"),
                                                    "minimum": 1.0, "maximum": float("inf")}]}, 1, 1)
    json.dumps(meta, allow_nan=False)
    assert meta["nodata"] == "nan" and meta["value_max"] == "inf" and meta["source_crs"] is None


def test_data_type_names():
    assert data_type("Byte") == "uint8" and data_type("UInt16") == "uint16"
    assert data_type("Float32") == "float32" and data_type(None) is None


def test_last_words_keeps_the_end_of_the_error_output():
    assert last_words("Warning 1: a\n\nERROR 4: b\nERROR 1: c\nERROR 1: d\n") == "ERROR 4: b ERROR 1: c ERROR 1: d"
    assert len(last_words("x" * 2000)) == 500
    assert last_words("") == "" and last_words(None) == ""


# What gdaltransform (GDAL 3.13) prints for a file in a local CRS: one message,
# with PROJ quoting the CRS as PROJJSON over many lines.
NO_OPERATION_STDERR = """ERROR 6: Cannot find coordinate operations from `{
  "$schema": "https://proj.org/schemas/v0.7/projjson.schema.json",
  "type": "EngineeringCRS",
  "name": "Local Coordinates (m)",
  "datum": {
    "name": "Unknown engineering datum"
  },
  "coordinate_system": {
    "subtype": "Cartesian",
    "axis": [
      {
        "name": "Easting",
        "abbreviation": "E",
        "direction": "east",
        "unit": "metre"
      }
    ]
  }
}' to `EPSG:32635'
"""


def test_last_words_keeps_a_many_line_proj_message_whole_with_the_crs_named():
    assert last_words(NO_OPERATION_STDERR) == (
        "ERROR 6: Cannot find coordinate operations from "
        "`EngineeringCRS \"Local Coordinates (m)\"' to `EPSG:32635'")


def test_last_words_keeps_the_start_of_a_message_too_long_to_keep_whole():
    words = last_words("Warning 1: earlier\nERROR 1: the cause " + "x" * 2000)
    assert words.startswith("ERROR 1: the cause") and len(words) == 500


def test_last_words_leaves_quoted_text_that_is_not_a_crs_alone():
    assert last_words("ERROR 1: odd `{not json}' here") == "ERROR 1: odd `{not json}' here"


def test_gdal_wrapper_reports_failures_readably():
    class Done:
        def __init__(self, code, out="", err=""):
            self.returncode, self.stdout, self.stderr = code, out, err

    calls = []

    def runner(args, **kwargs):
        calls.append((args, kwargs))
        return runner.reply

    gdal = Gdal(run=runner, timeout_seconds=7)
    runner.reply = Done(1, err="ERROR 4: not recognized as being in a supported file format.\n")
    with pytest.raises(GdalError, match="not recognized"):
        gdal.info("/x.tif")
    assert calls[-1][0] == ["gdalinfo", "-json", "/x.tif"]
    assert calls[-1][1]["timeout"] == 7 and calls[-1][1]["env"]["GDAL_PAM_ENABLED"] == "NO"
    runner.reply = Done(0, out="not json")
    with pytest.raises(GdalError, match="did not return"):
        gdal.info("/x.tif", stats=True)
    assert calls[-1][0] == ["gdalinfo", "-json", "-stats", "/x.tif"]
    runner.reply = Done(0)
    gdal.to_cog("/a.tif", "/b.tif", ["COMPRESS=DEFLATE", "PREDICTOR=3"])
    assert calls[-1][0] == ["gdal_translate", "-q", "-of", "COG", "-co", "COMPRESS=DEFLATE",
                            "-co", "PREDICTOR=3", "/a.tif", "/b.tif"]
    runner.reply = Done(0, out="1.5 2.5 0\n")
    with pytest.raises(GdalError, match="could not reproject"):
        gdal.transform([(1, 2), (3, 4)], "EPSG:4326", 32635)
    assert calls[-1][0] == ["gdaltransform", "-s_srs", "EPSG:4326", "-t_srs", "EPSG:32635"]
    assert calls[-1][1]["input"] == "1 2\n3 4\n"

    def slow(args, **kwargs):
        raise subprocess.TimeoutExpired(args, 7)

    with pytest.raises(GdalError, match="did not finish within 7 seconds"):
        Gdal(run=slow, timeout_seconds=7).info("/x.tif")

    def absent(args, **kwargs):
        raise FileNotFoundError("gdalinfo")

    with pytest.raises(GdalError, match="could not be started"):
        Gdal(run=absent).info("/x.tif")


def test_module_constants_match_storage_api():
    """The worker reads what storage-api writes: <originals>/<uuid>.tif."""
    assert ingest_module.ORIGINAL_EXT == ".tif"
    assert ingest_module.original_path("/o", "abc") == "/o/abc.tif"
    assert ingest_module.cog_path("/c", "abc") == "/c/abc.tif"


# -- cropping to an outline (#84) -------------------------------------------

@needs_gdal
def test_crop_keeps_only_the_inside_on_the_original_pixel_grid(folders):
    make_rgb(folders)
    original = folders[0] / f"{FILE_ID}.tif"
    before = original.read_bytes()
    # Not on pixel edges, so a shifted grid would show.
    result = go(folders, "orthophoto", clip=square(500010.4, 4100010.3, 500030.6, 4100030.2))
    cog = folders[1] / f"{FILE_ID}.tif"
    info = Gdal().info(str(cog))
    assert structure(cog)["LAYOUT"] == "COG"
    # The crop's corner lies a whole number of pixels from the original's.
    origin_x, origin_y = info["geoTransform"][0], info["geoTransform"][3]
    assert (origin_x - 500000) == pytest.approx(round(origin_x - 500000), abs=1e-6)
    assert (4100048 - origin_y) == pytest.approx(round(4100048 - origin_y), abs=1e-6)
    assert info["size"][0] < W and info["size"][1] < H
    # A pixel inside is the original's, unchanged; the alpha band says it is there.
    assert pixel(cog, 500020.5, 4100020.5)[:3] == pixel(original, 500020.5, 4100020.5)
    assert pixel(cog, 500020.5, 4100020.5)[3] == 255
    meta = result["file_metadata"]
    assert meta["clipped"] is True
    assert meta["band_count"] == 4 and meta["warnings"] == []     # alpha added; still an orthophoto
    assert (meta["width_px"], meta["height_px"]) == tuple(info["size"])
    assert meta["source_size_bytes"] == len(before)
    # The footprint is the crop's, and the upload is untouched.
    assert min(xs(result["geom"])) == pytest.approx(500010, abs=1.01)
    assert max(xs(result["geom"])) == pytest.approx(500031, abs=1.01)
    assert min(ys(result["geom"])) == pytest.approx(4100010, abs=1.01)
    assert original.read_bytes() == before
    assert leftovers(folders[1]) == []


@needs_gdal
def test_crop_of_a_shape_makes_the_outside_transparent(folders):
    make_rgb(folders)
    triangle = {"type": "Polygon", "coordinates": [[[500010, 4100010], [500050, 4100010], [500010, 4100040],
                                                    [500010, 4100010]]]}
    go(folders, clip=triangle)
    cog = folders[1] / f"{FILE_ID}.tif"
    assert pixel(cog, 500015.5, 4100015.5)[3] == 255     # inside the triangle
    assert pixel(cog, 500045.5, 4100035.5)[3] == 0       # inside its bounding box, outside the triangle


@needs_gdal
def test_crop_outline_is_reprojected_to_the_files_crs_not_the_file(folders):
    make_dem(folders)                                    # UTM 30N; the outline is in UTM 35N
    whole = go(folders, "dem")
    x0, x1 = min(xs(whole["geom"])), max(xs(whole["geom"]))
    y0, y1 = min(ys(whole["geom"])), max(ys(whole["geom"]))
    mid_x, mid_y = (x0 + x1) / 2, (y0 + y1) / 2
    result = go(folders, "dem", clip=square(mid_x - 6, mid_y - 6, mid_x + 6, mid_y + 6))
    meta = result["file_metadata"]
    assert meta["source_crs"] == "EPSG:32630" and meta["clipped"] is True
    assert meta["band_count"] == 1 and meta["warnings"] == []     # still one band: still an elevation model
    assert meta["width_px"] < W and meta["height_px"] < H
    assert meta["nodata"] == -32767                               # the file's own no-data value marks the outside
    assert 100.5 <= meta["value_min"] <= meta["value_max"] <= 147.5
    assert max(xs(result["geom"])) - min(xs(result["geom"])) < x1 - x0


@needs_gdal
def test_float_elevation_without_a_nodata_value_gets_one_not_an_alpha_band(folders):
    originals, _, work = folders
    rows = "\n".join(" ".join(str(100.5 + y) for _ in range(W)) for y in range(H))
    asc = work / "plain.asc"
    asc.write_text(f"ncols {W}\nnrows {H}\nxllcorner 500000\nyllcorner 4100000\ncellsize 1\n{rows}\n")
    run("gdal_translate", "-q", "-ot", "Float32", "-a_srs", "EPSG:32635", "-a_nodata", "none", str(asc),
        str(originals / f"{FILE_ID}.tif"))
    triangle = {"type": "Polygon", "coordinates": [[[500010, 4100010], [500050, 4100010], [500010, 4100040],
                                                    [500010, 4100010]]]}
    meta = go(folders, "dem", clip=triangle)["file_metadata"]
    assert meta["band_count"] == 1
    assert meta["nodata"] == -9999
    assert meta["value_min"] >= 100.5                             # the fill is not counted as a height


@needs_gdal
def test_outline_beside_the_raster_fails_and_leaves_the_earlier_cog_alone(folders):
    make_rgb(folders)
    go(folders)
    cog = folders[1] / f"{FILE_ID}.tif"
    before = cog.read_bytes()
    with pytest.raises(IngestError) as caught:
        go(folders, clip=square(600000, 4200000, 600010, 4200010))
    assert str(caught.value) == NO_OVERLAP
    assert cog.read_bytes() == before
    assert leftovers(folders[1]) == []


@needs_gdal
def test_removing_the_outline_brings_the_whole_raster_back(folders):
    make_rgb(folders)
    go(folders, clip=square(500010, 4100010, 500030, 4100030))
    meta = go(folders)["file_metadata"]
    assert (meta["width_px"], meta["height_px"], meta["band_count"]) == (W, H, 3)
    assert meta["clipped"] is False


def test_crop_goes_through_the_cutline_route_and_uncropped_does_not(folders):
    (folders[0] / f"{FILE_ID}.tif").write_bytes(b"original")
    gdal = FakeGdal()
    result = go(folders, gdal=gdal, clip=json.dumps(square(1, 2, 3, 4)))    # also accepted as text
    call = next(c for c in gdal.calls if c[0] == "to_clipped_cog")
    assert call[1]["crs"]["properties"]["name"] == "urn:ogc:def:crs:EPSG::32635"
    assert call[1]["features"][0]["geometry"] == square(1.0, 2.0, 3.0, 4.0)
    assert call[3] == "alpha"                                               # INFO is one Byte band, no no-data
    assert not any(c[0] == "to_cog" for c in gdal.calls)
    assert result["file_metadata"]["clipped"] is True
    assert leftovers(folders[1]) == []                                      # the cutline file is cleaned up too

    plain = FakeGdal()
    assert go(folders, gdal=plain)["file_metadata"]["clipped"] is False
    assert [c[0] for c in plain.calls if c[0].startswith("to_")] == ["to_cog"]


def test_unusable_outline_is_refused_before_anything_is_converted(folders):
    (folders[0] / f"{FILE_ID}.tif").write_bytes(b"original")
    for clip in ({"type": "Point", "coordinates": [1, 2]}, "not json", {"type": "Polygon", "coordinates": [[[0, 0], [1, 1]]]},
                 {"type": "MultiPolygon", "coordinates": []}, {"type": "Polygon", "coordinates": [[["a", 0]] * 4]}):
        gdal = FakeGdal()
        with pytest.raises(IngestError) as caught:
            go(folders, gdal=gdal, clip=clip)
        assert str(caught.value) == BAD_OUTLINE
        assert gdal.calls == []


def test_cutline_collection_keeps_two_dimensions_and_every_part():
    clip = {"type": "MultiPolygon", "coordinates": [
        [[[0, 0, 9], [4, 0, 9], [4, 4, 9], [0, 0, 9]]],
        [[[10, 10], [14, 10], [14, 14], [10, 10]], [[11, 11], [12, 11], [12, 12], [11, 11]]],
    ]}
    geometry = cutline_collection(clip)["features"][0]["geometry"]
    assert geometry["type"] == "MultiPolygon"
    assert geometry["coordinates"][0] == [[[0.0, 0.0], [4.0, 0.0], [4.0, 4.0], [0.0, 0.0]]]
    assert len(geometry["coordinates"][1]) == 2                             # the hole is kept
    assert cutline_collection(None) is None and cutline_collection(42) is None


def test_clip_fill_uses_what_the_file_already_has():
    def info(*bands):
        return {"bands": [dict(zip(("type", "colorInterpretation", "noDataValue"), band)) for band in bands]}
    rgb = [("Byte", "Red", None), ("Byte", "Green", None), ("Byte", "Blue", None)]
    assert clip_fill(info(*rgb)) == "alpha"
    assert clip_fill(info(*rgb, ("Byte", "Alpha", None))) is None
    assert clip_fill(info(("Float32", "Gray", -32767.0))) is None
    assert clip_fill(info(("Float32", "Gray", None))) == ("nodata", -9999.0)
    assert clip_fill(info(("Byte", "Gray", None))) == "alpha"               # no safe no-data value for a byte band
    assert clip_fill(info(("Int16", "Gray", 0))) is None


def test_gdal_wrapper_builds_the_cutline_command():
    seen = []

    def runner(args, **kwargs):
        seen.append(args)
        return subprocess.CompletedProcess(args, 0, "", "")

    gdal = Gdal(run=runner)
    gdal.to_clipped_cog("in.tif", "out.tif", "cut.geojson", ["COMPRESS=DEFLATE"], "alpha")
    gdal.to_clipped_cog("in.tif", "out.tif", "cut.geojson", [], ("nodata", -9999.0))
    gdal.to_clipped_cog("in.tif", "out.tif", "cut.geojson", [])
    assert seen[0] == ["gdalwarp", "-q", "-of", "COG", "-cutline", "cut.geojson", "-crop_to_cutline",
                       "-dstalpha", "-co", "COMPRESS=DEFLATE", "in.tif", "out.tif"]
    assert seen[1][7:9] == ["-dstnodata", "-9999.0"]
    assert "-dstalpha" not in seen[2] and "-dstnodata" not in seen[2]
