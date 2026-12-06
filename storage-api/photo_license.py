"""
Copyright line written into uploaded photos (EXIF/IPTC).

The uploader's own copyright field wins. Without one, PHOTO_COPYRIGHT_HOLDER
(e.g. "The Keros Project") plus the upload year is used, so downloaded photos
still carry an attribution. With neither, no copyright line is written: the
holder is a deployment setting, never a name in the code (#118).
"""


def effective_license(license, holder, year):
    """The copyright line for a photo, or None to write none."""
    if license and license.strip():
        return license
    holder = (holder or "").strip()
    return f"{holder} {year}" if holder else None
