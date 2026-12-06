"""
The GDAL command-line tools the ingest worker uses (#67), behind one small class.

Only the programs are needed (gdal-bin), not GDAL's Python bindings, so the
image stays a plain Python one. `run` is injected (subprocess.run by default)
so the callers can be tested without GDAL installed.
"""

import json
import os
import re
import subprocess
import tempfile

ERROR_CHARS = 500


class GdalError(Exception):
    """A GDAL program failed. The message is its own last words, shortened."""


MESSAGE_START = re.compile(r"^(ERROR|Warning|FAILURE)\b")
# A CRS that PROJ quotes in full as PROJJSON: from `{ ... }' (one message, many lines)
QUOTED_PROJJSON = re.compile(r"`(\{.*?\})'", re.DOTALL)


def _crs_name(match):
    """`{PROJJSON}' as `EngineeringCRS "Local Coordinates (m)"'."""
    try:
        crs = json.loads(match.group(1))
    except ValueError:
        return match.group(0)
    if not isinstance(crs, dict):
        return match.group(0)
    label = " ".join(part for part in (crs.get("type"), crs.get("name") and f'"{crs["name"]}"') if part)
    return f"`{label or 'CRS'}'"


def gdal_messages(stderr):
    """GDAL's error output as a list of one-line messages.

    A message starts with "ERROR n:" or "Warning n:" and runs until the next
    one; PROJ's spread over many lines when it quotes a CRS as PROJJSON, which
    is shortened to the CRS's type and name.
    """
    messages = []
    for line in (stderr or "").splitlines():
        if not line.strip():
            continue
        if MESSAGE_START.match(line) or not messages:
            messages.append(line)
        else:
            messages[-1] += "\n" + line
    return [" ".join(QUOTED_PROJJSON.sub(_crs_name, message).split()) for message in messages]


def last_words(stderr):
    """The end of a program's error output as one line: its last few messages.

    Earlier messages are dropped whole to stay within ERROR_CHARS; a single
    message longer than that keeps its beginning, which says what went wrong.
    """
    messages = gdal_messages(stderr)[-3:]
    while len(messages) > 1 and len(" ".join(messages)) > ERROR_CHARS:
        messages.pop(0)
    return " ".join(messages)[:ERROR_CHARS]


class Gdal:
    def __init__(self, run=subprocess.run, timeout_seconds=3600):
        self._run_program = run
        self.timeout_seconds = timeout_seconds

    def _run(self, args, stdin=None):
        # No .aux.xml sidecars: the originals are read-only, and a sidecar
        # beside a COG would be served stale after a re-ingest.
        env = {**os.environ, "GDAL_PAM_ENABLED": "NO"}
        try:
            done = self._run_program(args, input=stdin, capture_output=True, text=True,
                                     timeout=self.timeout_seconds, env=env)
        except subprocess.TimeoutExpired:
            raise GdalError(f"{args[0]} did not finish within {self.timeout_seconds} seconds.")
        except OSError as exc:
            raise GdalError(f"{args[0]} could not be started: {exc}")
        if done.returncode != 0:
            raise GdalError(last_words(done.stderr) or f"{args[0]} failed (exit {done.returncode}).")
        return done.stdout

    def info(self, path, stats=False):
        """gdalinfo's JSON description; with stats, exact min/max per band."""
        args = ["gdalinfo", "-json"] + (["-stats"] if stats else []) + [path]
        out = self._run(args)
        try:
            return json.loads(out)
        except ValueError:
            raise GdalError("gdalinfo did not return a description of the file.")

    def to_cog(self, source, target, creation_options):
        args = ["gdal_translate", "-q", "-of", "COG"]
        for option in creation_options:
            args += ["-co", option]
        self._run(args + [source, target])

    def to_clipped_cog(self, source, target, cutline, creation_options, fill=None):
        """A COG of what lies inside `cutline` (a GeoJSON file naming its own CRS).

        gdalwarp reprojects the cutline to the file's CRS, not the file, and
        with no change of CRS or pixel size it keeps the source's pixel grid,
        so the pixels kept are the original ones. `fill` says how the outside
        is marked where the file has no way of its own: "alpha" adds an alpha
        band, ("nodata", value) sets a no-data value, None leaves it to the
        file's existing alpha band or no-data value.
        """
        args = ["gdalwarp", "-q", "-of", "COG", "-cutline", cutline, "-crop_to_cutline"]
        if fill == "alpha":
            args += ["-dstalpha"]
        elif fill:
            args += ["-dstnodata", repr(fill[1])]
        for option in creation_options:
            args += ["-co", option]
        self._run(args + [source, target])

    def footprint(self, path, srid, overview=None, max_points=200):
        """GeoJSON of the outline of the valid pixels, in EPSG:<srid>."""
        with tempfile.TemporaryDirectory() as folder:
            out = os.path.join(folder, "footprint.geojson")
            args = ["gdal_footprint", "-q", "-t_srs", f"EPSG:{srid}", "-of", "GeoJSON",
                    "-max_points", str(max_points)]
            if overview is not None:
                args += ["-ovr", str(overview)]
            self._run(args + [path, out])
            try:
                with open(out, encoding="utf-8") as handle:
                    return json.load(handle)
            except (OSError, ValueError):
                raise GdalError("gdal_footprint did not write an outline.")

    def transform(self, points, source_srs, srid):
        """[(x, y), ...] from source_srs (WKT or EPSG:n) to EPSG:<srid>."""
        stdin = "".join(f"{x!r} {y!r}\n" for x, y in points)
        out = self._run(["gdaltransform", "-s_srs", source_srs, "-t_srs", f"EPSG:{srid}"], stdin=stdin)
        result = []
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 2:
                try:
                    result.append((float(parts[0]), float(parts[1])))
                except ValueError:
                    raise GdalError("gdaltransform could not reproject the corners.")
        if len(result) != len(points):
            raise GdalError("gdaltransform could not reproject the corners.")
        return result
