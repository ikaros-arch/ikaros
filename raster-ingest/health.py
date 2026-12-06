"""Container healthcheck: has the worker's loop run recently?

The loop writes a heartbeat before every round. A round can be one long
conversion, so "recently" is the longest a GDAL step may take plus slack.
"""

import os
import sys
import time

from worker import HEARTBEAT, number


def healthy(path=HEARTBEAT, now=None, max_age=None):
    max_age = number("RASTER_INGEST_STEP_SECONDS", 1800) * 2 + 120 if max_age is None else max_age
    try:
        age = (time.time() if now is None else now) - os.path.getmtime(path)
    except OSError:
        return False
    return age <= max_age


if __name__ == "__main__":
    sys.exit(0 if healthy() else 1)
