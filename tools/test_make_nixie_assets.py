#!/usr/bin/env python3
"""Unit tests for glyph_canvas in tools/make-nixie-assets.py (Issue #188).

This file is NOT part of `npm test` or CI: the vitest include glob
covers only `src/**/*.test.ts`, and no CI job runs this file. Run it
by hand after changing tools/make-nixie-assets.py:

    python3 tools/test_make_nixie_assets.py

Requires: Pillow (same as the generator script itself).

What is pinned here: glyph_canvas scales the cropped tube to fit the
shared 96x144 canvas preserving aspect ratio and centres it, so a
solid-white input's opaque content bbox is exactly the scaled size at
the centred offset (wide input letterboxed vertically, tall input
letterboxed horizontally).
"""

import importlib.util
import unittest
from pathlib import Path

from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent

_spec = importlib.util.spec_from_file_location(
    "make_nixie_assets", TOOLS_DIR / "make-nixie-assets.py"
)
gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gen)


def opaque_bbox(canvas: Image.Image) -> tuple[int, int, int, int]:
    """Bbox (left, upper, right, lower; right/lower exclusive) of the
    fully opaque (alpha == 255) region of a glyph canvas."""
    alpha = canvas.getchannel("A")
    mask = alpha.point(lambda v: 255 if v == 255 else 0)
    bbox = mask.getbbox()
    assert bbox is not None
    return bbox


class GlyphCanvasGeometry(unittest.TestCase):
    def test_wide_input_is_letterboxed_vertically(self):
        # 200x100 solid white: scale = min(96/200, 144/100) = 0.48, so
        # the content is 96x48, centred vertically (y offset 48).
        canvas = gen.glyph_canvas(
            Image.new("RGB", (200, 100), (255, 255, 255)), (0, 0, 200, 100)
        )
        self.assertEqual(canvas.size, (96, 144))
        self.assertEqual(opaque_bbox(canvas), (0, 48, 96, 96))

    def test_tall_input_is_letterboxed_horizontally(self):
        # 100x200 solid white: scale = min(96/100, 144/200) = 0.72, so
        # the content is 72x144, centred horizontally (x offset 12).
        canvas = gen.glyph_canvas(
            Image.new("RGB", (100, 200), (255, 255, 255)), (0, 0, 100, 200)
        )
        self.assertEqual(canvas.size, (96, 144))
        self.assertEqual(opaque_bbox(canvas), (12, 0, 84, 144))


if __name__ == "__main__":
    unittest.main(verbosity=2)
