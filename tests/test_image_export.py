import base64
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from markdown_editor import image_export as ie  # noqa: E402

SVG = b'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#3584e4"/><text x="10" y="40">Hi</text></svg>'
VIEWBOX_ONLY = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><circle cx="50" cy="50" r="40"/></svg>'


def _png(w: int, h: int) -> bytes:
    from gi.repository import GdkPixbuf

    pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, w, h)
    pb.fill(0x3584E4FF)
    return bytes(pb.save_to_bufferv("png", [], [])[1])


PNG = _png(2, 1)


class ImageExportTests(unittest.TestCase):
    def test_sniff(self):
        self.assertTrue(ie.is_svg(SVG))
        self.assertTrue(ie.is_svg(b'\xef\xbb\xbf<?xml version="1.0"?>\n<!-- c -->\n<svg/>'))
        self.assertFalse(ie.is_svg(PNG))

    def test_svg_as_svg_gets_xml_header(self):
        self.assertTrue(ie.convert(SVG, "svg").startswith(b"<?xml"))
        out = ie.convert(b"\xef\xbb\xbf" + SVG, "svg")
        self.assertEqual(out.count(b"<?xml"), 1)
        self.assertNotIn(b"\xef\xbb\xbf", out)

    def test_compressed_and_long_prolog_svg(self):
        import gzip

        self.assertEqual(ie.convert(gzip.compress(SVG), "svg").split(b"\n", 1)[1], SVG)
        long = b"<!-- " + b"x" * 10000 + b" -->\n" + SVG
        self.assertTrue(ie.is_svg(long))

    @unittest.skipIf(ie.Rsvg is None, "librsvg not available")
    def test_svg_to_png_is_twice_the_size(self):
        from gi.repository import GdkPixbuf

        out = ie.convert(SVG, "png")
        self.assertTrue(out.startswith(b"\x89PNG"))
        loader = GdkPixbuf.PixbufLoader()
        loader.write(out)
        loader.close()
        pb = loader.get_pixbuf()
        self.assertEqual((pb.get_width(), pb.get_height()), (240, 120))

    @unittest.skipIf(ie.Rsvg is None, "librsvg not available")
    def test_svg_to_pdf_is_vector_and_sized(self):
        out = ie.convert(SVG, "pdf")
        self.assertTrue(out.startswith(b"%PDF"))
        self.assertIn(b"/MediaBox [ 0 0 90 45 ]", out)  # 120x60 px at 96 dpi

    @unittest.skipIf(ie.Rsvg is None, "librsvg not available")
    def test_viewbox_only_svg(self):
        self.assertIn(b"/MediaBox [ 0 0 225 75 ]", ie.convert(VIEWBOX_ONLY, "pdf"))

    def test_raster(self):
        self.assertEqual(ie.convert(PNG, "png"), PNG)
        svg = ie.convert(PNG, "svg")
        self.assertIn(b'width="2" height="1"', svg)
        self.assertIn(b"data:image/png;base64,", svg)
        pdf = ie.convert(PNG, "pdf")
        self.assertTrue(pdf.startswith(b"%PDF"))
        self.assertIn(b"/MediaBox [ 0 0 1.5 0.75 ]", pdf)

    def test_errors(self):
        with self.assertRaises(ie.ExportError):
            ie.convert(b"not an image", "png")
        with self.assertRaises(ie.ExportError):
            ie.convert(SVG, "gif")
        with self.assertRaises(ie.ExportError):
            ie.fetch("javascript:alert(1)")
        with self.assertRaises(ie.ExportError):
            ie.fetch("file:///dev/zero")  # not a regular file: refused, not read
        with self.assertRaises(ie.ExportError):
            ie.fetch("file://otherhost/share/a.png")

    def test_fetch_data_and_file(self):
        url = "data:image/png;base64," + base64.b64encode(PNG).decode()
        self.assertEqual(ie.fetch(url), PNG)
        path = Path(__file__).resolve().parent / "fixtures" / "showcase.md"
        self.assertEqual(ie.fetch(path.as_uri()), path.read_bytes())


if __name__ == "__main__":
    unittest.main()
