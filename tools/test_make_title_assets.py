#!/usr/bin/env python3
"""Regression tests for tools/make-title-assets.py (Issue #194).

This gate runs in CI (the `title-assets-gate` job in
.github/workflows/ci.yml) and can also be run by hand before merging
changes to the title logo asset or to the generator script:

    python3 tools/test_make_title_assets.py

Requires: Pillow, numpy (same as the generator script itself).

Issue #194 changed the title logo only: a black drop shadow (dot-layer
silhouette, Gaussian blur 10, offset (+4, +10), composited twice) under
a stronger glow, brighter dot cores, and a 64px transparent padding
around the dot field so neither shadow nor halo is clipped. The glyph
(dot field) itself must not move or reflow.

Pre-change baselines below were measured from the origin/main asset
(2976x168, no padding) and are pinned as literals:

  - dot colour / peak pixel: (224, 248, 255)
  - dot-core (alpha == 255) bbox: x 4..2972, y 4..164
  - file size: 87201 bytes

What is pinned here:
  1. Shadow presence / direction / neutrality (white composite).
  2. Brighter cores than the (224, 248, 255) baseline.
  3. Edge fade: alpha == 0 on all four canvas borders.
  4. Glyph not reflowed: dot-core bbox is the old bbox translated by
     exactly the (64, 64) padding.
  5. Dot distinctness (valley between adjacent dots) and the lit-cell
     count sampled at grid centres.
  6. Determinism: two generator runs are byte-identical to each other
     and to the committed src/assets/ files. NOTE: byte-equality with
     the committed files depends on the local Noto CJK Bold font build;
     it was verified to hold in the development environment (and CI
     installs fonts-noto-cjk for this gate). If a future font build
     changes the bytes, keep the run-vs-run half and demote the
     committed-equality half to a skip with the reason recorded here.
  7. Loose file-size sanity for the new logo (< 400 KB).
"""

import hashlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
REPO_ROOT = TOOLS_DIR.parent
SCRIPT = TOOLS_DIR / "make-title-assets.py"
ASSETS_DIR = REPO_ROOT / "src" / "assets"
LOGO = ASSETS_DIR / "title-logo.png"

# Generator parameters (tools/make-title-assets.py, Issue #194).
PADDING_PX = 64
CELL_PX = 24
GRID_COLS = 124
GRID_ROWS = 7

# Pre-change baselines (origin/main title-logo.png, 2976x168).
OLD_DOT_COLOR = (224, 248, 255)
OLD_CORE_BBOX = (4, 4, 2972, 164)  # (x_min, y_min, x_max, y_max), alpha == 255

OUTPUT_NAMES = [
    "title-logo.png",
    "title-menu-ja-continue.png",
    "title-menu-ja-single.png",
    "title-menu-ja-versus.png",
    "title-menu-ja-options.png",
    "title-menu-en-continue.png",
    "title-menu-en-single.png",
    "title-menu-en-versus.png",
    "title-menu-en-options.png",
]


def rec601(rgb: np.ndarray) -> np.ndarray:
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def load_logo() -> tuple[np.ndarray, np.ndarray]:
    img = Image.open(LOGO).convert("RGBA")
    arr = np.asarray(img, dtype=np.float64)
    return arr[..., :3], arr[..., 3]


def core_bbox(alpha: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(alpha == 255)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class ShadowAndTone(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rgb, cls.alpha = load_logo()
        cls.bbox = core_bbox(cls.alpha)
        # Composite over white: out = rgb * a + 255 * (1 - a).
        a = (cls.alpha / 255.0)[..., None]
        cls.comp = cls.rgb * a + 255.0 * (1.0 - a)
        cls.comp_lum = rec601(cls.comp)

    def test_shadow_band_below_is_darker_than_mirror_band_above(self):
        x0, y0, x1, y1 = self.bbox
        # Band 10-40px below the dot-core bbox vs the mirror band above,
        # over the bbox's column range. Measured on the final asset:
        # below mean 232.83, above mean 247.41 (difference 14.57).
        below = self.comp_lum[y1 + 10 : y1 + 40, x0 : x1 + 1].mean()
        above = self.comp_lum[y0 - 40 : y0 - 10, x0 : x1 + 1].mean()
        self.assertGreaterEqual(above - below, 5.0)

    def test_shadow_darkening_is_neutral(self):
        x0, _, x1, y1 = self.bbox
        band = self.comp[y1 + 10 : y1 + 40, x0 : x1 + 1]
        band_lum = self.comp_lum[y1 + 10 : y1 + 40, x0 : x1 + 1]
        # Shadow-only pixels: dark on the white composite. The glow is
        # bright cyan (lum > 200) and the dots are not in this band, so
        # lum < 200 selects shadow. Measured
        # on the final asset: 14600 such pixels, band mean RGB
        # (156.99, 158.02, 158.28) — |R-G| = 1.03, |G-B| = 0.26.
        shadow_only = band[band_lum < 200]
        self.assertGreater(len(shadow_only), 1000)
        mean_r, mean_g, mean_b = shadow_only.mean(axis=0)
        self.assertLessEqual(abs(mean_r - mean_g), 15.0)
        self.assertLessEqual(abs(mean_g - mean_b), 15.0)

    def test_brighter_cores_than_baseline(self):
        core = self.alpha == 255
        core_lum = np.where(core, rec601(self.rgb), -1.0)
        y, x = np.unravel_index(int(np.argmax(core_lum)), core_lum.shape)
        peak = self.rgb[y, x]
        baseline_lum = rec601(np.array(OLD_DOT_COLOR, dtype=np.float64))
        # Measured peak on the final asset: (248, 253, 255),
        # Rec.601 luminance 251.73 vs baseline 241.62 (+10.11).
        self.assertGreaterEqual(float(core_lum[y, x]), baseline_lum + 3.0)
        for channel, baseline in zip(peak, OLD_DOT_COLOR):
            self.assertGreaterEqual(float(channel), float(baseline))
        # Peak stays cyan-white: B >= G >= R.
        self.assertGreaterEqual(peak[2], peak[1])
        self.assertGreaterEqual(peak[1], peak[0])

    def test_edge_fade_alpha_zero_on_all_borders(self):
        self.assertTrue(np.all(self.alpha[0, :] == 0))
        self.assertTrue(np.all(self.alpha[-1, :] == 0))
        self.assertTrue(np.all(self.alpha[:, 0] == 0))
        self.assertTrue(np.all(self.alpha[:, -1] == 0))

    def test_glyph_not_reflowed_core_bbox_is_old_bbox_plus_padding(self):
        # Old bbox x 4..2972, y 4..164 translated by exactly (64, 64).
        self.assertEqual(self.bbox, (68, 68, 3036, 228))

    def test_file_size_loose_sanity(self):
        # Old logo was 87201 bytes; the padded canvas with shadow and
        # stronger glow is larger (measured 217383) but must stay
        # well under 400 KB.
        self.assertLess(LOGO.stat().st_size, 400 * 1024)


class DotDistinctness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, cls.alpha = load_logo()

    def _lit_cols(self, row: int) -> list[int]:
        cy = PADDING_PX + row * CELL_PX + CELL_PX // 2
        return [
            col
            for col in range(GRID_COLS)
            if self.alpha[cy, PADDING_PX + col * CELL_PX + CELL_PX // 2] == 255
        ]

    def test_lit_cell_count_at_grid_centres(self):
        # Measured on the final asset: 422 lit cells. The glyph grid is
        # unchanged from the old geometry (124 x 7 cells, pitch 24), so
        # sampling the old asset at its unpadded centres gives the same
        # count; 422 is that count, pinned here.
        total = sum(len(self._lit_cols(row)) for row in range(GRID_ROWS))
        self.assertEqual(total, 422)

    def test_valley_between_adjacent_dots_in_first_dot_row(self):
        first_row = next(
            row for row in range(GRID_ROWS) if self._lit_cols(row)
        )
        cols = self._lit_cols(first_row)
        cy = PADDING_PX + first_row * CELL_PX + CELL_PX // 2
        # Measured on the final asset: midpoint alpha 175..179 between
        # consecutive lit columns (ratio 0.69..0.70 of the 255 core
        # peak); wider gaps dip to 0. The 85% bound holds with margin.
        for left, right in zip(cols, cols[1:]):
            mid_x = (
                PADDING_PX
                + (left + right) * CELL_PX // 2
                + CELL_PX // 2
            )
            self.assertLessEqual(
                float(self.alpha[cy, mid_x]),
                0.85 * 255.0,
                msg=f"midpoint between cols {left} and {right}",
            )


class Determinism(unittest.TestCase):
    def _run_generator(self, out_dir: Path) -> None:
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), str(out_dir)],
            capture_output=True,
            text=True,
            timeout=600,
        )
        self.assertEqual(proc.returncode, 0, msg=proc.stderr)

    def test_two_runs_byte_identical_and_match_committed_assets(self):
        with tempfile.TemporaryDirectory() as tmp:
            run1 = Path(tmp) / "run1"
            run2 = Path(tmp) / "run2"
            self._run_generator(run1)
            self._run_generator(run2)
            for name in OUTPUT_NAMES:
                hash1 = sha256(run1 / name)
                self.assertEqual(hash1, sha256(run2 / name), msg=name)
                # Byte-equality with the committed files: verified to
                # hold in this environment (Noto CJK Bold present at
                # the generator's FONT_PATH). See the module docstring
                # for the font-build caveat.
                self.assertEqual(hash1, sha256(ASSETS_DIR / name), msg=name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
