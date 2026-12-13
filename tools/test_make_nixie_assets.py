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
letterboxed horizontally). Legacy mode is also pinned (Issue #241):
it takes 3 positional args and never writes nixie-base.png.
"""

import importlib.util
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
ASSETS_DIR = TOOLS_DIR.parent / "src" / "assets"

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


class DeriveDot(unittest.TestCase):
    """derive_dot (Issue #228): nixie-dot.png is derived from the
    committed nixie-colon.png by erasing the top dot only."""

    def _derive(self, out_dir: Path) -> Path:
        out_dir.mkdir(parents=True, exist_ok=True)
        gen.derive_dot(ASSETS_DIR / "nixie-colon.png", out_dir)
        return out_dir / "nixie-dot.png"

    def test_two_runs_are_byte_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = self._derive(Path(tmp) / "a")
            b = self._derive(Path(tmp) / "b")
            self.assertEqual(a.read_bytes(), b.read_bytes())

    def test_derived_output_matches_committed_dot(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = self._derive(Path(tmp))
            self.assertEqual(
                out.read_bytes(), (ASSETS_DIR / "nixie-dot.png").read_bytes()
            )

    def test_output_geometry_keeps_only_the_bottom_dot(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = self._derive(Path(tmp))
            im = Image.open(out).convert("RGBA")
            self.assertEqual(im.size, (96, 144))
            lum = gen.luminance(im.convert("RGB"))
            dots = gen.bright_components(lum, gen.DOT_LUM_THRESHOLD, 20)
            self.assertEqual(len(dots), 1)
            # The surviving component is the bottom dot (lower half).
            _, top, _, bottom = dots[0]
            self.assertGreaterEqual(top, 72)
            self.assertLessEqual(bottom, 144)

    def test_input_without_two_dots_raises_system_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "not-a-colon.png"
            Image.new("RGBA", (96, 144), (0, 0, 0, 255)).save(bad)
            with self.assertRaises(SystemExit):
                gen.derive_dot(bad, Path(tmp) / "out")


def _sheet(tube_count: int) -> Image.Image:
    """Black sheet with `tube_count` solid-white tubes in a row."""
    tube_w, gap, height = 100, 40, 200
    width = tube_count * tube_w + (tube_count - 1) * gap
    im = Image.new("RGB", (width, height), (0, 0, 0))
    draw = ImageDraw.Draw(im)
    for i in range(tube_count):
        x0 = i * (tube_w + gap)
        draw.rectangle([x0, 20, x0 + tube_w - 1, 179], fill=(255, 255, 255))
    return im


class LegacyMode(unittest.TestCase):
    """Legacy mode (Issue #241): takes exactly 3 positional args
    (DIGITS_RAW SYMBOLS_RAW OUT_DIR) and writes glyphs only — the
    base image (BASE_RAW / nixie-base.png) was removed."""

    def _run_legacy(self, tmp: str) -> Path:
        digits = Path(tmp) / "digits.png"
        symbols = Path(tmp) / "symbols.png"
        _sheet(10).save(digits)
        _sheet(2).save(symbols)
        out_dir = Path(tmp) / "out"
        rc = gen.main(
            ["make-nixie-assets.py", str(digits), str(symbols), str(out_dir)]
        )
        self.assertEqual(rc, 0)
        return out_dir

    def test_legacy_mode_writes_glyphs_only_and_no_base(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = self._run_legacy(tmp)
            names = sorted(p.name for p in out_dir.iterdir())
            expected = sorted(
                [f"nixie-digit-{d}.png" for d in range(10)]
                + ["nixie-plus.png", "nixie-colon.png"]
            )
            self.assertEqual(names, expected)
            self.assertFalse((out_dir / "nixie-base.png").exists())

    def test_legacy_mode_rejects_the_old_four_arg_form(self):
        # The pre-#241 form (DIGITS_RAW SYMBOLS_RAW BASE_RAW OUT_DIR)
        # is no longer accepted: main returns 2 and writes nothing.
        with tempfile.TemporaryDirectory() as tmp:
            digits = Path(tmp) / "digits.png"
            symbols = Path(tmp) / "symbols.png"
            base = Path(tmp) / "base.png"
            _sheet(10).save(digits)
            _sheet(2).save(symbols)
            _sheet(1).save(base)
            out_dir = Path(tmp) / "out"
            rc = gen.main(
                [
                    "make-nixie-assets.py",
                    str(digits),
                    str(symbols),
                    str(base),
                    str(out_dir),
                ]
            )
            self.assertEqual(rc, 2)
            self.assertFalse(out_dir.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
