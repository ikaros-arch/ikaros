"""
Turning one uploaded GeoTIFF into a COG and describing it (#67).

Everything here is plain logic over gdalinfo's JSON, plus `ingest`, which
runs the steps for one file with its collaborators passed in (the Gdal
wrapper, the zoom lookup). Nothing here talks to the database: `ingest`
returns the columns to write, or raises IngestError with a message a person
can act on. worker.py owns the loop and the record's status.

Decisions this follows (spike #73, design #65):
  * COG options: DEFLATE, 512 px blocks, all CPUs, PREDICTOR=3 for float.
  * No reprojection: the COG keeps the file's own CRS, TiTiler reprojects.
  * The footprint (inherited `geom`) is the outline of the valid pixels in
    EPSG:32635, falling back to the image rectangle.
  * A file that contradicts the record's raster type is still converted;
    the contradiction goes into file_metadata.warnings.
  * A record with a crop outline (`clip`, #84) gets a COG of only what lies
    inside it, cut from the original every time; the original is never
    changed, so removing the outline brings the whole raster back.
"""

import json
import math
import os
import re

from gdal_cli import GdalError

SRID = 32635
ORIGINAL_EXT = ".tif"   # as storage-api stores it (raster_upload.ORIGINAL_EXT)
TMP_DIR = ".tmp"
FOOTPRINT_MAX_PX = 2048  # trace the outline on the first overview this small

FLOAT_TYPES = {"Float32", "Float64", "Float16"}
CLIP_NODATA = -9999.0   # for an elevation model that names no no-data value of its own
NO_OVERLAP = "The crop outline does not cover any part of the raster. Redraw the outline or remove it."
BAD_OUTLINE = "The crop outline is not a usable polygon. Redraw the outline or remove it."
LOCAL_CRS = ("The file is in a local coordinate system ({name}), not tied to any place on Earth, "
             f"so it cannot be placed on the site grid (EPSG:{SRID}). "
             f"Export it georeferenced, preferably in EPSG:{SRID}, and upload it again.")
NO_CRS_PATH = ("The file's coordinate system cannot be converted to the site grid (EPSG:{srid}), "
               "so it cannot be placed on the map. Export it in EPSG:{srid} and upload it again. ({detail})")
# PROJ's words when there is no transformation between two CRSs
NO_OPERATION = "Cannot find coordinate operations"
LOCAL_WKT = re.compile(r'^\s*(ENGCRS|ENGINEERINGCRS|LOCAL_CS)\s*\[\s*"([^"]*)"')


class IngestError(Exception):
    """The file cannot be ingested. The message goes into processing_error."""


def cog_creation_options(info):
    """gdal_translate -co options for this file (decided in the spike, #73)."""
    options = ["COMPRESS=DEFLATE", "BLOCKSIZE=512", "NUM_THREADS=ALL_CPUS", "BIGTIFF=IF_SAFER"]
    types = {band.get("type") for band in info.get("bands", [])}
    if types and types <= FLOAT_TYPES:
        options.append("PREDICTOR=3")
    return options


def is_georeferenced(info):
    return bool(info.get("geoTransform")) and bool((info.get("coordinateSystem") or {}).get("wkt"))


def local_crs_name(info):
    """The name of the file's CRS if it is a local (engineering) one, else None.

    Photogrammetry software writes one ("Local Coordinates (m)") for a model
    that was never georeferenced; PROJ has no way from it to any map CRS.
    """
    match = LOCAL_WKT.match((info.get("coordinateSystem") or {}).get("wkt") or "")
    return (match.group(2) or "unnamed") if match else None


def data_type(gdal_type):
    """GDAL's type name as file_metadata spells it: lower case, Byte = uint8."""
    if not gdal_type:
        return None
    return "uint8" if gdal_type == "Byte" else gdal_type.lower()


def clean_number(value):
    """A JSON-safe number: NaN and infinities become their names (JSON has neither)."""
    if isinstance(value, float) and not math.isfinite(value):
        return "nan" if math.isnan(value) else ("inf" if value > 0 else "-inf")
    return value


def source_crs(info):
    epsg = (info.get("stac") or {}).get("proj:epsg")
    return f"EPSG:{epsg}" if epsg else None


def colour_and_alpha(info):
    """(number of data bands, number of alpha bands)."""
    bands = info.get("bands", [])
    alpha = sum(1 for band in bands if band.get("colorInterpretation") == "Alpha")
    return len(bands) - alpha, alpha


def type_warnings(raster_type, info):
    """Warnings where the file contradicts the record's raster type.

    raster_type is the vocabulary text_value (dem, orthophoto) or None. An
    orthophoto is three colour bands, with or without alpha; a DEM is one band.
    """
    colour, alpha = colour_and_alpha(info)
    bands = info.get("bands", [])
    kind = data_type(bands[0].get("type")) if bands else None
    found = f"{colour} band{'s' if colour != 1 else ''} of type {kind}" + (" plus alpha" if alpha else "")
    message = None
    if raster_type == "dem" and colour != 1:
        message = f"The record is marked DEM, but the file has {found}. A DEM has one band."
    elif raster_type == "orthophoto" and colour != 3:
        message = f"The record is marked Orthophoto, but the file has {found}. An orthophoto has three colour bands."
    return [{"code": "type_mismatch", "message": message}] if message else []


def cutline_collection(clip, srid=SRID):
    """The record's crop outline as a GeoJSON file's content for gdalwarp, or None.

    `clip` is the column as PostgREST returns it: a GeoJSON Polygon or
    MultiPolygon (or its text) in EPSG:<srid>. The collection names that CRS
    itself, because GeoJSON without one is read as longitude/latitude.
    """
    if isinstance(clip, str):
        try:
            clip = json.loads(clip)
        except ValueError:
            return None
    if not isinstance(clip, dict):
        return None
    if clip.get("type") == "Polygon":
        polygons = [clip.get("coordinates")]
    elif clip.get("type") == "MultiPolygon":
        polygons = clip.get("coordinates") or []
    else:
        return None
    try:
        polygons = [[[[float(point[0]), float(point[1])] for point in ring] for ring in polygon]
                    for polygon in polygons if polygon and len(polygon[0]) >= 4]
    except (TypeError, ValueError, IndexError):
        return None
    if not polygons:
        return None
    return {
        "type": "FeatureCollection",
        "crs": {"type": "name", "properties": {"name": f"urn:ogc:def:crs:EPSG::{srid}"}},
        "features": [{"type": "Feature", "properties": {},
                      "geometry": {"type": "MultiPolygon", "coordinates": polygons}}],
    }


def clip_fill(info):
    """How the outside of a crop is marked in this file (see Gdal.to_clipped_cog).

    A file with an alpha band or a no-data value already has a way. Colour
    without alpha gets an alpha band. A float elevation model without a
    no-data value gets one: an alpha band would make it two bands, and it
    would no longer be drawn as elevation.
    """
    bands = info.get("bands", [])
    colour, alpha = colour_and_alpha(info)
    if alpha or any(band.get("noDataValue") is not None for band in bands):
        return None
    if colour == 1 and bands[0].get("type") in FLOAT_TYPES:
        return ("nodata", CLIP_NODATA)
    return "alpha"


def footprint_overview(info, max_px=FOOTPRINT_MAX_PX):
    """Index of the first overview no larger than max_px, or None for full size."""
    width, height = info.get("size", [0, 0])
    if max(width, height) <= max_px:
        return None
    bands = info.get("bands", [])
    overviews = bands[0].get("overviews", []) if bands else []
    for index, overview in enumerate(overviews):
        if max(overview.get("size", [max_px + 1])) <= max_px:
            return index
    return len(overviews) - 1 if overviews else None


def _ring(ring):
    return "(" + ",".join(f"{point[0]:.3f} {point[1]:.3f}" for point in ring) + ")"


def geojson_to_ewkt(geojson, srid=SRID):
    """EWKT MULTIPOLYGON of every polygon in a GeoJSON feature collection, or None."""
    polygons = []
    for feature in (geojson or {}).get("features", []):
        geometry = feature.get("geometry") or {}
        if geometry.get("type") == "Polygon":
            polygons.append(geometry["coordinates"])
        elif geometry.get("type") == "MultiPolygon":
            polygons.extend(geometry["coordinates"])
    polygons = [p for p in polygons if p and len(p[0]) >= 4]
    if not polygons:
        return None
    body = ",".join("(" + ",".join(_ring(ring) for ring in polygon) + ")" for polygon in polygons)
    return f"SRID={srid};MULTIPOLYGON({body})"


def rectangle_ewkt(corners, srid=SRID):
    """EWKT MULTIPOLYGON through four corners (closed here)."""
    ring = list(corners) + [corners[0]]
    return f"SRID={srid};MULTIPOLYGON(({_ring(ring)}))"


def footprint(path, info, gdal, srid=SRID, clipped=False):
    """(EWKT, warnings): the valid-data outline, or the image rectangle if that fails.

    A cropped file with no valid pixels left is an outline drawn beside the
    raster: that is refused, not given a rectangle.
    """
    try:
        ewkt = geojson_to_ewkt(gdal.footprint(path, srid, overview=footprint_overview(info)), srid)
        if ewkt:
            return ewkt, []
        if clipped:
            raise IngestError(NO_OVERLAP)
        reason = "the file has no valid pixels"
    except GdalError as exc:
        reason = str(exc)
    corners = info.get("cornerCoordinates") or {}
    points = [corners[name] for name in ("upperLeft", "upperRight", "lowerRight", "lowerLeft")]
    wkt = info["coordinateSystem"]["wkt"]
    try:
        ewkt = rectangle_ewkt(gdal.transform(points, wkt, srid), srid)
    except GdalError as exc:
        if NO_OPERATION in str(exc):
            raise IngestError(NO_CRS_PATH.format(srid=srid, detail=exc))
        raise
    return ewkt, [{"code": "footprint_rectangle",
                   "message": f"The footprint is the image rectangle, not the data outline ({reason})."}]


def describe(source_info, cog_info, source_bytes, cog_bytes, zooms=(None, None), warnings=(), clipped=False):
    """file_metadata for a raster (keys as documented in migration 074, plus warnings)."""
    bands = cog_info.get("bands", [])
    first = bands[0] if bands else {}
    width, height = cog_info.get("size", [None, None])
    transform = cog_info.get("geoTransform") or []
    single = len(bands) == 1
    return {
        "source_crs": source_crs(source_info),
        "width_px": width,
        "height_px": height,
        "pixel_size": abs(transform[1]) if len(transform) > 1 else None,
        "band_count": len(bands),
        "data_type": data_type(first.get("type")),
        "nodata": clean_number(first.get("noDataValue")),
        "value_min": clean_number(first.get("minimum")) if single else None,
        "value_max": clean_number(first.get("maximum")) if single else None,
        "min_zoom": zooms[0],
        "max_zoom": zooms[1],
        "source_size_bytes": source_bytes,
        "cog_size_bytes": cog_bytes,
        "warnings": list(warnings),
        "clipped": bool(clipped),   # the served file is a crop of the upload (#84)
    }


def original_path(originals, file_id):
    return os.path.join(originals, f"{file_id}{ORIGINAL_EXT}")


def cog_path(cogs, file_id):
    return os.path.join(cogs, f"{file_id}.tif")


def remove_partial(cogs, file_id):
    """Delete whatever a conversion of this file left in the temporary folder."""
    folder = os.path.join(cogs, TMP_DIR)
    try:
        names = os.listdir(folder)
    except OSError:
        return
    for name in names:
        if name.startswith(file_id):
            try:
                os.remove(os.path.join(folder, name))
            except OSError:
                pass


def ingest(file_id, raster_type, originals, cogs, gdal, zoom_lookup=None, clip=None):
    """Convert <originals>/<uuid>.tif to <cogs>/<uuid>.tif; return the columns to write.

    With `clip` (the record's crop outline), the COG holds only what lies
    inside it; the description and the footprint are then those of the crop.

    The COG is written to <cogs>/.tmp and renamed into place only when it and
    its description are complete, so TiTiler never sees a half-written file
    and a failure leaves any earlier COG untouched. Running it again for the
    same file gives the same result.
    """
    source = original_path(originals, file_id)
    if not os.path.isfile(source):
        raise IngestError("The uploaded file is missing from the originals folder. Upload it again.")
    cutline = cutline_collection(clip) if clip else None
    if clip and not cutline:
        raise IngestError(BAD_OUTLINE)
    temporary = os.path.join(cogs, TMP_DIR, f"{file_id}.tif")
    target = cog_path(cogs, file_id)
    os.makedirs(os.path.dirname(temporary), exist_ok=True)
    remove_partial(cogs, file_id)
    try:
        try:
            source_info = gdal.info(source)
        except GdalError as exc:
            raise IngestError(f"The file could not be read as a GeoTIFF: {exc}")
        if not source_info.get("bands"):
            raise IngestError("The file has no raster bands.")
        if not is_georeferenced(source_info):
            raise IngestError("The file has no coordinate system or position, so it cannot be placed on a map.")
        local = local_crs_name(source_info)
        if local:
            raise IngestError(LOCAL_CRS.format(name=local))
        try:
            if cutline:
                outline = os.path.join(cogs, TMP_DIR, f"{file_id}.cutline.geojson")
                with open(outline, "w", encoding="utf-8") as handle:
                    json.dump(cutline, handle)
                gdal.to_clipped_cog(source, temporary, outline, cog_creation_options(source_info),
                                    clip_fill(source_info))
            else:
                gdal.to_cog(source, temporary, cog_creation_options(source_info))
            cog_info = gdal.info(temporary, stats=len(source_info["bands"]) == 1)
            geom, warnings = footprint(temporary, cog_info, gdal, clipped=bool(cutline))
        except GdalError as exc:
            raise IngestError(f"The conversion failed: {exc}")
        warnings = type_warnings(raster_type, cog_info) + warnings
        sizes = os.path.getsize(source), os.path.getsize(temporary)
        os.replace(temporary, target)
    finally:
        remove_partial(cogs, file_id)
    zooms = (None, None)
    if zoom_lookup is not None:
        try:
            zooms = zoom_lookup(file_id)
        except Exception as exc:  # the tile server being down must not fail an ingest
            warnings.append({"code": "zoom_unknown",
                             "message": f"The zoom range could not be read from the tile server ({exc})."})
    return {
        "geom": geom,
        "file_metadata": describe(source_info, cog_info, sizes[0], sizes[1], zooms, warnings, clipped=bool(cutline)),
    }
