"""Export a picture from the preview as SVG, PNG or PDF.

The preview's lightbox hands over either SVG markup (a Mermaid diagram) or
the address of an image. Vector sources are rendered with librsvg, so PDF
exports stay vector; raster images are converted with GdkPixbuf and cairo.
No GTK widgets are needed, so this module is unit-tested on its own.
"""

from __future__ import annotations

import base64
import io
import math
import urllib.request
from urllib.parse import urlsplit

import gi

gi.require_version("GdkPixbuf", "2.0")
from gi.repository import GdkPixbuf, GLib  # noqa: E402

try:
    gi.require_version("Rsvg", "2.0")
    from gi.repository import Rsvg  # noqa: E402
    import cairo  # noqa: E402
except (ImportError, ValueError):  # pragma: no cover - depends on the system
    Rsvg = None
    cairo = None

FORMATS = ("svg", "png", "pdf")
FETCH_SCHEMES = ("file", "data", "http", "https")
MAX_BYTES = 64 * 1024 * 1024
MAX_PIXELS = 8192  # longest side of a PNG rendered from SVG
PNG_SCALE = 2.0  # SVG to PNG: twice the CSS size, sharp on HiDPI screens
PT_PER_PX = 0.75  # CSS pixels (96 dpi) to PDF points (72 dpi)


class ExportError(Exception):
    """A picture that cannot be read or converted; the message is for the user."""


def fetch(url: str) -> bytes:
    """Read an image the document refers to (local file, data: or web address)."""
    scheme = urlsplit(url).scheme.lower()
    if scheme not in FETCH_SCHEMES:
        raise ExportError(f"Unsupported address: {url[:80]}")
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            data = r.read(MAX_BYTES + 1)
    except (OSError, ValueError) as exc:
        raise ExportError(f"Could not read the image: {exc}") from exc
    if len(data) > MAX_BYTES:
        raise ExportError("The image is larger than 64 MB")
    return data


def is_svg(data: bytes) -> bool:
    head = data[:4096].lstrip(b"\xef\xbb\xbf \t\r\n").lower()
    return head.startswith(b"<") and b"<svg" in head


def convert(data: bytes, fmt: str) -> bytes:
    """``data`` (SVG markup or a raster image) as ``fmt`` (svg, png or pdf)."""
    if fmt not in FORMATS:
        raise ExportError(f"Unknown format: {fmt}")
    if is_svg(data):
        if fmt == "svg":
            return data if data.lstrip().startswith(b"<?xml") else b'<?xml version="1.0" encoding="UTF-8"?>\n' + data
        return _svg_to_png(data) if fmt == "png" else _svg_to_pdf(data)
    pixbuf, mime = _load_raster(data)
    if fmt == "png":
        return data if mime == "image/png" else _pixbuf_png(pixbuf)
    if fmt == "pdf":
        return _raster_to_pdf(pixbuf)
    return _raster_to_svg(data, mime, pixbuf.get_width(), pixbuf.get_height())


# ---------------------------------------------------------------------------
# Vector


def _require_rsvg() -> None:
    if Rsvg is None or cairo is None:
        raise ExportError("PNG and PDF export of vector images needs librsvg and pycairo")


def _svg_handle(data: bytes):
    _require_rsvg()
    try:
        handle = Rsvg.Handle.new_from_data(data)
    except GLib.Error as exc:
        raise ExportError(f"The SVG could not be read: {exc.message}") from exc
    handle.set_dpi(96)
    ok, w, h = handle.get_intrinsic_size_in_pixels()
    if not ok or w <= 0 or h <= 0:
        # Only a viewBox: use its size, as browsers do for a standalone file.
        dims = handle.get_intrinsic_dimensions()
        vb = dims[5] if len(dims) > 5 else None
        if dims[4] and vb is not None and vb.width > 0 and vb.height > 0:
            w, h = vb.width, vb.height
        else:
            w, h = 800.0, 600.0
    return handle, float(w), float(h)


def _viewport(w: float, h: float):
    rect = Rsvg.Rectangle()
    rect.x, rect.y, rect.width, rect.height = 0.0, 0.0, w, h
    return rect


def _svg_to_png(data: bytes) -> bytes:
    handle, w, h = _svg_handle(data)
    scale = min(PNG_SCALE, MAX_PIXELS / max(w, h))
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, max(1, math.ceil(w * scale)), max(1, math.ceil(h * scale)))
    cr = cairo.Context(surface)
    cr.scale(scale, scale)
    _render(handle, cr, w, h)
    out = io.BytesIO()
    surface.write_to_png(out)
    return out.getvalue()


def _pdf_surface(out, w: float, h: float):
    surface = cairo.PDFSurface(out, w * PT_PER_PX, h * PT_PER_PX)
    # PDF 1.4: readable by every viewer, and no compressed object streams.
    surface.restrict_to_version(cairo.PDF_VERSION_1_4)
    return surface


def _svg_to_pdf(data: bytes) -> bytes:
    handle, w, h = _svg_handle(data)
    out = io.BytesIO()
    surface = _pdf_surface(out, w, h)
    cr = cairo.Context(surface)
    cr.scale(PT_PER_PX, PT_PER_PX)
    _render(handle, cr, w, h)
    surface.finish()
    return out.getvalue()


def _render(handle, cr, w: float, h: float) -> None:
    try:
        handle.render_document(cr, _viewport(w, h))
    except GLib.Error as exc:
        raise ExportError(f"The SVG could not be rendered: {exc.message}") from exc


# ---------------------------------------------------------------------------
# Raster


def _load_raster(data: bytes):
    loader = GdkPixbuf.PixbufLoader()
    try:
        loader.write(data)
        loader.close()
    except GLib.Error as exc:
        raise ExportError(f"The image could not be read: {exc.message}") from exc
    pixbuf = loader.get_pixbuf()
    if pixbuf is None:
        raise ExportError("The image could not be read")
    fmt = loader.get_format()
    mimes = fmt.get_mime_types() if fmt is not None else []
    return pixbuf, (mimes[0] if mimes else "image/png")


def _pixbuf_png(pixbuf) -> bytes:
    ok, buf = pixbuf.save_to_bufferv("png", [], [])
    if not ok:
        raise ExportError("The image could not be converted to PNG")
    return bytes(buf)


def _raster_to_pdf(pixbuf) -> bytes:
    if cairo is None:
        raise ExportError("PDF export needs pycairo")
    image = cairo.ImageSurface.create_from_png(io.BytesIO(_pixbuf_png(pixbuf)))
    w, h = image.get_width(), image.get_height()
    out = io.BytesIO()
    surface = _pdf_surface(out, w, h)
    cr = cairo.Context(surface)
    cr.scale(PT_PER_PX, PT_PER_PX)
    cr.set_source_surface(image, 0, 0)
    cr.paint()
    surface.finish()
    return out.getvalue()


def _raster_to_svg(data: bytes, mime: str, w: int, h: int) -> bytes:
    encoded = base64.b64encode(data).decode("ascii")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'width="{w}" height="{h}" viewBox="0 0 {w} {h}">\n'
        f'<image width="{w}" height="{h}" xlink:href="data:{mime};base64,{encoded}"/>\n'
        "</svg>\n"
    ).encode("utf-8")
