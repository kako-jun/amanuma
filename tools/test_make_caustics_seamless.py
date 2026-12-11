#!/usr/bin/env python3
"""Regression tests for tools/make-caustics-seamless.py (Issue #104).

This gate runs in CI (the `caustics-gate` job in
.github/workflows/ci.yml) and can also be run by hand before merging
changes to the caustics asset or to the generator script:

    python3 tools/test_make_caustics_seamless.py

Requires: Pillow, numpy (same as the generator script itself).

What is pinned here:
  1. The committed asset src/assets/caustics.jpg stays seamless
     (wrap discontinuity within 1.5x the interior neighbour difference,
     absolute backstop 8) and keeps its tone (mean / std).
  2. seam_metrics unit behaviour on constructed arrays.
  3. best_shift contract (lands the wrap on pair i -> returns i + 1,
     result stays inside [band, N - band]).
  4. make_seamless end-to-end on a synthetic non-tiling image: the seam
     disappears, tone is preserved, and pixels outside the blend band
     are exactly the affine-mapped originals.
  5. Idempotence: re-processing the already-seamless asset keeps it
     within the same bounds (in memory only; the file is not touched).
  6. Regeneration guard: the generator CLI refuses an already-seamless
     input without --force (file left byte-identical, non-zero exit)
     and processes a copy normally with --force.
"""

import importlib.util
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

TOOLS_DIR = Path(__file__).resolve().parent
SCRIPT = TOOLS_DIR / "make-caustics-seamless.py"
ASSET = TOOLS_DIR.parent / "src" / "assets" / "caustics.jpg"
BAND_PX = 128

_spec = importlib.util.spec_from_file_location(
    "make_caustics_seamless", TOOLS_DIR / "make-caustics-seamless.py"
)
gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gen)


def load_asset():
    img = Image.open(ASSET).convert("RGB")
    rgb = np.asarray(img, dtype=np.float64)
    gray = np.asarray(img.convert("L"), dtype=np.float64)
    return rgb, gray


def gray_of(rgb_float: np.ndarray) -> np.ndarray:
    """Grayscale of a float RGB result, via the same uint8 round-trip
    the generator uses when it re-reads the saved JPEG."""
    u8 = np.clip(np.rint(rgb_float), 0, 255).astype(np.uint8)
    return np.asarray(Image.fromarray(u8, mode="RGB").convert("L"), dtype=np.float64)


def assert_seamless(testcase: unittest.TestCase, m: dict) -> None:
    testcase.assertLessEqual(m["wrapX"], 1.5 * m["interiorX"])
    testcase.assertLessEqual(m["wrapY"], 1.5 * m["interiorY"])
    testcase.assertLessEqual(m["wrapX"], 8.0)
    testcase.assertLessEqual(m["wrapY"], 8.0)


class RealAssetRegression(unittest.TestCase):
    def test_committed_asset_is_seamless_and_keeps_tone(self):
        _, gray = load_asset()
        self.assertEqual(gray.shape, (768, 768))
        m = gen.seam_metrics(gray)
        assert_seamless(self, m)
        # Tone of the original photo (before: mean 42.64, std 33.04).
        self.assertGreaterEqual(m["mean"], 40.0)
        self.assertLessEqual(m["mean"], 45.0)
        self.assertGreaterEqual(m["std"], 30.0)
        self.assertLessEqual(m["std"], 36.0)

    def test_idempotence_reprocessing_keeps_asset_seamless(self):
        rgb, gray = load_asset()
        out = gen.make_seamless(rgb, gray)
        m = gen.seam_metrics(gray_of(out))
        assert_seamless(self, m)


class SeamMetricsUnit(unittest.TestCase):
    def test_constant_array_is_all_zero(self):
        m = gen.seam_metrics(np.full((64, 64), 128.0))
        self.assertEqual(m["wrapX"], 0.0)
        self.assertEqual(m["wrapY"], 0.0)
        self.assertEqual(m["interiorX"], 0.0)
        self.assertEqual(m["interiorY"], 0.0)
        self.assertEqual(m["mean"], 128.0)
        self.assertEqual(m["std"], 0.0)

    def test_last_column_step_is_seen_by_wrap_x_only(self):
        # Uniform 0 interior, last column 255: the wrap pair (last, first)
        # differs by 255 while rows are vertically constant.
        gray = np.zeros((768, 768))
        gray[:, -1] = 255.0
        m = gen.seam_metrics(gray)
        self.assertEqual(m["wrapX"], 255.0)
        self.assertEqual(m["wrapY"], 0.0)
        self.assertEqual(m["interiorY"], 0.0)
        # interiorX averages ALL adjacent column pairs, so the single
        # step pair contributes exactly 255 / (W - 1); every other pair
        # is 0. (Not exactly 0: the step itself is an interior pair.)
        self.assertAlmostEqual(m["interiorX"], 255.0 / 767.0)

    def test_last_row_step_is_seen_by_wrap_y_only(self):
        gray = np.zeros((768, 768))
        gray[-1, :] = 255.0
        m = gen.seam_metrics(gray)
        self.assertEqual(m["wrapY"], 255.0)
        self.assertEqual(m["wrapX"], 0.0)
        self.assertEqual(m["interiorX"], 0.0)
        self.assertAlmostEqual(m["interiorY"], 255.0 / 767.0)


class BestShiftContract(unittest.TestCase):
    def test_unique_minimum_at_i_returns_i_plus_1(self):
        diffs = np.full(767, 10.0)  # pair diffs of a 768-line image
        diffs[300] = 1.0
        self.assertEqual(gen.best_shift(diffs, BAND_PX), 301)

    def test_minimum_outside_the_band_window_is_ignored(self):
        diffs = np.full(767, 10.0)
        diffs[0] = 0.0  # global minimum, but shift 1 < band is not allowed
        diffs[300] = 1.0
        self.assertEqual(gen.best_shift(diffs, BAND_PX), 301)

    def test_result_stays_within_band_bounds(self):
        # Minima at the window edges land exactly on the bounds.
        for idx, expected in ((BAND_PX - 1, BAND_PX), (639, 768 - BAND_PX)):
            diffs = np.full(767, 10.0)
            diffs[idx] = 1.0
            self.assertEqual(gen.best_shift(diffs, BAND_PX), expected)
        # Arbitrary deterministic pattern: always inside [band, N - band].
        rng = np.random.default_rng(104)
        for _ in range(20):
            diffs = rng.random(767) * 20.0
            result = gen.best_shift(diffs, BAND_PX)
            self.assertGreaterEqual(result, BAND_PX)
            self.assertLessEqual(result, 768 - BAND_PX)


class MakeSeamlessEndToEnd(unittest.TestCase):
    def test_synthetic_non_tiling_image(self):
        n = 512
        y, x = np.mgrid[0:n, 0:n]
        # Smooth vertically (wrapY ~ 0) but a 0.15/px ramp horizontally,
        # so the left/right wrap jumps by ~0.15 * (n - 1) = 76.7.
        gray = 120.0 + 40.0 * np.sin(2.0 * np.pi * y / n) + 0.15 * x
        rgb = np.stack([gray, gray, gray], axis=-1)
        before = gen.seam_metrics(gray)
        self.assertGreater(before["wrapX"], 50.0)  # fixture really is seamed

        out = gen.make_seamless(rgb.copy(), gray.copy())
        after = gen.seam_metrics(gray_of(out))

        # The seam is gone: wrap is interior-like and at most a third of
        # the input wrap on the discontinuous axis.
        self.assertLessEqual(after["wrapX"], 1.5 * after["interiorX"])
        self.assertLessEqual(after["wrapY"], 1.5 * after["interiorY"])
        self.assertLessEqual(after["wrapX"], before["wrapX"] / 3.0)
        # Tone is restored by the global affine map.
        self.assertAlmostEqual(after["mean"], before["mean"], delta=2.0)
        self.assertAlmostEqual(after["std"], before["std"], delta=2.0)

        # Centre pixels (outside the 128px blend band on every side) are
        # the affine-mapped originals: fit out = s * in + t over the
        # centre and require the residuals to stay within rounding.
        centre_in = gray[BAND_PX : n - BAND_PX, BAND_PX : n - BAND_PX].ravel()
        centre_out = gray_of(out)[
            BAND_PX : n - BAND_PX, BAND_PX : n - BAND_PX
        ].ravel()
        scale, offset = np.polyfit(centre_in, centre_out, 1)
        self.assertGreater(scale, 0.0)
        residuals = np.abs(centre_out - (scale * centre_in + offset))
        self.assertLess(float(residuals.max()), 1.0)


class AlreadySeamlessGuard(unittest.TestCase):
    """The generator must not silently re-process its own output: the
    committed asset is already seamless, so the CLI has to refuse it
    without --force and leave the file byte-identical."""

    def _run_cli(self, *argv: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(SCRIPT), *argv],
            capture_output=True,
            text=True,
            timeout=600,
        )

    def test_cli_refuses_already_seamless_input_without_force(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "caustics.jpg"
            shutil.copyfile(ASSET, copy)
            before_bytes = copy.read_bytes()
            proc = self._run_cli(str(copy))
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("already looks seamless", proc.stderr)
            self.assertEqual(copy.read_bytes(), before_bytes)

    def test_cli_force_processes_a_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "caustics.jpg"
            shutil.copyfile(ASSET, copy)
            before_bytes = copy.read_bytes()
            proc = self._run_cli(str(copy), "--force")
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            self.assertNotEqual(copy.read_bytes(), before_bytes)
            gray = np.asarray(
                Image.open(copy).convert("L"), dtype=np.float64
            )
            assert_seamless(self, gen.seam_metrics(gray))


if __name__ == "__main__":
    unittest.main(verbosity=2)
