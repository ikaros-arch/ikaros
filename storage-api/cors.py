"""
CORS for the native Ikaros app.

The web app posts to /upload/ on its own origin and needs no CORS. The bundled
Capacitor app runs at capacitor://localhost (iOS) and so is cross-origin to
every server — without Access-Control-Allow-Origin on the response the upload
still lands, but the app cannot read the reply and reports a failure.

Origins come from CORS_ALLOW_ORIGINS (comma-separated). The default covers the
iOS app; add https://localhost for the Android build (Phase H). An empty value
disables the middleware.

CORS_ORIGIN_FROM_PROXY=true is for a deployment whose reverse proxy adds
Access-Control-Allow-Origin itself (Keros: the BSA proxy, with `always`, so the
app can also read the proxy's own 413/502 replies). storage-api then leaves that
one header out, since browsers reject it when it appears twice, preflights
included, but still answers preflights with the allowed methods and headers.
Note that the proxy's header carries a single fixed origin, so a new app origin
(e.g. Android) must be added there as well.
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

DEFAULT_CORS_ORIGINS = "capacitor://localhost"

# Response headers of the tus raster upload (raster_routes.py). A browser hides
# all but a few headers from a cross-origin caller unless they are listed.
TUS_EXPOSE_HEADERS = [
    "Location", "Upload-Offset", "Upload-Length", "Tus-Resumable", "Tus-Version",
    "Tus-Extension", "Tus-Max-Size", "Raster-Registered",
]


def parse_origins(value):
    """Split a comma-separated origin list, dropping blanks and trailing slashes."""
    return [o.strip().rstrip("/") for o in (value or "").split(",") if o.strip()]


def parse_flag(value):
    """Truthy environment value: 1/true/yes/on (any case)."""
    return (value or "").strip().lower() in ("1", "true", "yes", "on")


class OmitAllowOrigin:
    """ASGI middleware removing Access-Control-Allow-Origin from responses,
    for when the reverse proxy in front adds it (see CORS_ORIGIN_FROM_PROXY)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_without_allow_origin(message):
            if message["type"] == "http.response.start":
                message = {
                    **message,
                    "headers": [
                        (name, value)
                        for name, value in message.get("headers", [])
                        if name.lower() != b"access-control-allow-origin"
                    ],
                }
            await send(message)

        await self.app(scope, receive, send_without_allow_origin)


def add_cors(app: FastAPI, origins, origin_from_proxy=False):
    """Allow the given origins to call this API; no-op for an empty list.

    With origin_from_proxy, the proxy in front supplies Access-Control-Allow-Origin
    and this app sends everything else (preflight methods and headers).
    """
    if not origins:
        return
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        # HEAD, PATCH and DELETE are the tus raster upload (raster_routes.py).
        allow_methods=["GET", "POST", "OPTIONS", "HEAD", "PATCH", "DELETE"],
        allow_headers=["*"],
        # What the tus client must be able to read from a cross-origin reply.
        expose_headers=TUS_EXPOSE_HEADERS,
        # Bearer tokens, not cookies: credentials mode stays off.
        allow_credentials=False,
    )
    if origin_from_proxy:
        # Added after CORSMiddleware, so it wraps it and sees its replies.
        app.add_middleware(OmitAllowOrigin)
