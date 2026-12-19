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
  6. Determinism, split in two: (a) two generator runs are
     byte-identical to each other — this always runs; (b) the generated
     files are byte-identical to the committed src/assets/ files.
     Half (b) depends on the exact Noto CJK / FreeType / Pillow builds,
     so a distro update could change the bytes without any real
     regression; it is therefore skippable by setting the environment
     variable TITLE_ASSETS_SKIP_COMMITTED_EQUALITY=1 (CI sets it and
     pins the Pillow/numpy versions instead — see the
     `title-assets-gate` job in .github/workflows/ci.yml). Run (b)
     locally without the variable when intentionally regenerating the
     committed assets.
  7. Loose file-size sanity for the new logo (< 400 KB).

Issue #193 pins (merged in from the #193 branch's version of this
file):
  8. MENU_ITEMS content: exactly one ("battle", "バトル", "BATTLE")
     entry (the Issue #193 rename of the battle menu label) and the
     suffix set {continue, single, battle, problem, options}
     (problem added by Issue #187).
  9. Regeneration guard for the battle and problem menu PNGs:
     running the generator reproduces the committed
     src/assets/title-menu-{ja,en}-{battle,problem}.png
     byte-identically (also covered for all outputs by item 6b above).

Issue #208 pins:
  10. HEADING_ITEMS content: the four result-heading entries
      (gameover / cleared / win / lose) with their EN labels only
      (Issue #262), and OUTPUT_NAMES covering all generator outputs
      for the determinism pins in item 6.

Issue #235 pins:
  11. RESULT_ITEMS no longer contains the "title" entry (「タイトルへ」
      moved to the top-left BackButton as runtime text), so the
      generator outputs 27 files (logo 1 / menus 10 / headings 8 /
      setup start 2 / result rows 6) and OUTPUT_NAMES matches.

Issue #257 pins:
  12. SETTINGS_HEADING_ITEMS content: the single settings-heading
      entry (en "SETTINGS"), rendered with render_heading like the
      result headings.
  13. Issue #262: headings are English-only (JA result headings 4
      and the JA settings heading 1 are removed), so the generator
      outputs 24 files (29 − 5) and no JA heading files.

Issue #43 pins:
  14. PAUSE_HEADING_ITEMS content: the single pause-heading entry
      (en "PAUSE"), rendered with render_heading like the result
      headings, so the generator outputs 25 files (24 + 1) and
      OUTPUT_NAMES matches.

Issue #343 pins:
  15. RESULT_ITEMS no longer contains the "kifu" entry (the result
      screen's kifu row was removed; kifu download lives only on the
      replay screen), so the generator outputs 23 files (25 − 2) and
      OUTPUT_NAMES matches, with no menu-result-{ja,en}-kifu.png.

Issue #365 pins:
  16. MENU_ITEMS gains the "howto" entry (あそびかた / HOW TO PLAY),
      appended last, so the generator outputs 25 files (23 + 2) and
      OUTPUT_NAMES matches, including title-menu-{ja,en}-howto.png.
"""

import hashlib
import importlib.util
import os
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

_spec = importlib.util.spec_from_file_location(
    "make_title_assets", TOOLS_DIR / "make-title-assets.py"
)
gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gen)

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
    "title-menu-ja-battle.png",
    "title-menu-ja-problem.png",
    "title-menu-ja-options.png",
    "title-menu-en-continue.png",
    "title-menu-en-single.png",
    "title-menu-en-battle.png",
    "title-menu-en-problem.png",
    "title-menu-en-options.png",
    "title-menu-ja-howto.png",
    "title-menu-en-howto.png",
    "result-heading-en-gameover.png",
    "result-heading-en-cleared.png",
    "result-heading-en-win.png",
    "result-heading-en-lose.png",
    "settings-heading-en.png",
    "pause-heading-en.png",
    "menu-setup-ja-start.png",
    "menu-setup-en-start.png",
    "menu-result-ja-retry.png",
    "menu-result-ja-replay.png",
    "menu-result-en-retry.png",
    "menu-result-en-replay.png",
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

    def test_shadow_band_right_is_darker_than_mirror_band_left(self):
        x0, y0, x1, y1 = self.bbox
        # Horizontal counterpart of the vertical band test above:
        # band 10-40px right of the dot-core bbox vs the mirror band
        # left of it, over the bbox's row range. The x-offset is only
        # +4 with blur 10, so the band-mean difference is too small to
        # assert robustly (measured on the final asset: right mean
        # 251.49, left mean 252.60, difference only 1.11 luminance
        # units). A shadow-mass centroid fares no better: the centroid
        # of ALL shadow-only pixels vs the dot-core centroid is
        # confounded by the glyph's inter-dot gap distribution
        # (measured dx -5.45, i.e. negative despite the +4 offset).
        # What does discriminate the direction cleanly is the count of
        # shadow-only pixels (lum < 200 on the white composite, the
        # same selection as the neutrality test: the bright cyan glow
        # never gets that dark) inside the mirror bands. Measured on
        # the final asset: right 54, left 0. Validated against
        # regenerated variants of the asset: with the offset flipped
        # to (-4, +10) the counts become right 0 / left 39, and with
        # a zero x-offset right 16 / left 6 — so the thresholds below
        # (about half the measured count) fail for both a flipped and
        # a missing horizontal offset.
        right_band = self.comp_lum[y0 : y1 + 1, x1 + 10 : x1 + 40]
        left_band = self.comp_lum[y0 : y1 + 1, x0 - 40 : x0 - 10]
        right_dark = int((right_band < 200).sum())
        left_dark = int((left_band < 200).sum())
        self.assertGreaterEqual(right_dark, 30)
        self.assertGreaterEqual(right_dark - left_dark, 30)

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

    def test_two_runs_byte_identical(self):
        # Run-vs-run determinism: always runs, independent of the
        # local font / library builds.
        with tempfile.TemporaryDirectory() as tmp:
            run1 = Path(tmp) / "run1"
            run2 = Path(tmp) / "run2"
            self._run_generator(run1)
            self._run_generator(run2)
            for name in OUTPUT_NAMES:
                self.assertEqual(
                    sha256(run1 / name), sha256(run2 / name), msg=name
                )

    @unittest.skipIf(
        os.environ.get("TITLE_ASSETS_SKIP_COMMITTED_EQUALITY") == "1",
        "committed-assets byte-equality skipped via "
        "TITLE_ASSETS_SKIP_COMMITTED_EQUALITY=1 (byte-equality depends "
        "on the exact Noto CJK / FreeType / Pillow builds; CI sets this "
        "and pins the library versions instead)",
    )
    def test_generated_assets_match_committed_assets(self):
        # Byte-equality with the committed files: verified to hold in
        # the development environment (Noto CJK Bold present at the
        # generator's FONT_PATH). See the module docstring (item 6)
        # for why this half is skippable.
        with tempfile.TemporaryDirectory() as tmp:
            run1 = Path(tmp) / "run1"
            self._run_generator(run1)
            for name in OUTPUT_NAMES:
                self.assertEqual(
                    sha256(run1 / name), sha256(ASSETS_DIR / name), msg=name
                )


class MenuItems(unittest.TestCase):
    def test_menu_items_content_is_pinned(self):
        self.assertEqual(
            gen.MENU_ITEMS,
            [
                ("continue", "つづきから", "CONTINUE"),
                ("single", "シングル", "SINGLE"),
                ("battle", "バトル", "BATTLE"),
                ("problem", "問題", "CHALLENGE"),
                ("options", "設定", "SETTINGS"),
                ("howto", "あそびかた", "HOW TO PLAY"),
            ],
        )

    def test_howto_is_last_and_existing_five_order_unchanged(self):
        # Issue #365 regression: the howto entry is appended at the
        # end only; the pre-existing five items keep their order.
        suffixes = [item[0] for item in gen.MENU_ITEMS]
        self.assertEqual(
            suffixes[:5],
            ["continue", "single", "battle", "problem", "options"],
        )
        self.assertEqual(suffixes[-1], "howto")
        self.assertEqual(len(suffixes), 6)

    def test_exactly_one_battle_entry_with_renamed_labels(self):
        battle = [item for item in gen.MENU_ITEMS if item[0] == "battle"]
        self.assertEqual(battle, [("battle", "バトル", "BATTLE")])

    def test_suffix_set_is_unchanged(self):
        self.assertEqual(
            {item[0] for item in gen.MENU_ITEMS},
            {"continue", "single", "battle", "problem", "options", "howto"},
        )


class HeadingItems(unittest.TestCase):
    def test_heading_items_content_is_pinned(self):
        self.assertEqual(
            gen.HEADING_ITEMS,
            [
                ("gameover", "GAME OVER"),
                ("cleared", "CLEAR"),
                ("win", "YOU WIN"),
                ("lose", "YOU LOSE"),
            ],
        )


class SettingsHeadingItems(unittest.TestCase):
    """Issue #257 / #262: the settings screen heading is its own
    English-only heading-system asset (settings-heading-en.png),
    rendered with render_heading, distinct from result-heading-*."""

    def test_settings_heading_items_content_is_pinned(self):
        self.assertEqual(
            gen.SETTINGS_HEADING_ITEMS,
            [
                ("en", "SETTINGS"),
            ],
        )

    def test_regenerated_settings_heading_pngs_match_committed_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            for name in (
                "settings-heading-en.png",
            ):
                regenerated = (out_dir / name).read_bytes()
                committed = (ASSETS_DIR / name).read_bytes()
                self.assertEqual(regenerated, committed, msg=name)


class PauseHeadingItems(unittest.TestCase):
    """Issue #43: the pause overlay heading is its own English-only
    heading-system asset (pause-heading-en.png), rendered with
    render_heading, distinct from result-heading-*."""

    def test_pause_heading_items_content_is_pinned(self):
        self.assertEqual(
            gen.PAUSE_HEADING_ITEMS,
            [
                ("en", "PAUSE"),
            ],
        )

    def test_regenerated_pause_heading_png_matches_committed_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            regenerated = (out_dir / "pause-heading-en.png").read_bytes()
            committed = (ASSETS_DIR / "pause-heading-en.png").read_bytes()
            self.assertEqual(regenerated, committed)


class BattleRegeneration(unittest.TestCase):
    def test_regenerated_battle_pngs_match_committed_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            for name in (
                "title-menu-ja-battle.png",
                "title-menu-en-battle.png",
                "title-menu-ja-problem.png",
                "title-menu-en-problem.png",
            ):
                regenerated = (out_dir / name).read_bytes()
                committed = (ASSETS_DIR / name).read_bytes()
                self.assertEqual(regenerated, committed, msg=name)


class SetupAndResultItems(unittest.TestCase):
    """Issue #228: the setup start row and the result rows are MENU
    artwork too, generated by the same script."""

    def test_setup_items_content_is_pinned(self):
        self.assertEqual(gen.SETUP_ITEMS, [("start", "はじめる", "START")])

    def test_result_items_content_is_pinned(self):
        # Issue #235: "title" （タイトルへ) は左上の BackButton
        # (実行時テキスト) へ移ったため RESULT_ITEMS には含めない。
        # Issue #343: "kifu" （棋譜） 行は結果画面から撤去された
        # (棋譜ダウンロードはリプレイ画面に一本化) ため含めない。
        self.assertEqual(
            gen.RESULT_ITEMS,
            [
                ("retry", "もう一度", "RETRY"),
                ("replay", "リプレイ再生", "REPLAY PLAYBACK"),
            ],
        )

    def test_output_names_cover_all_25_generator_outputs(self):
        self.assertEqual(len(OUTPUT_NAMES), 25)
        for name in (
            "title-menu-ja-howto.png",
            "title-menu-en-howto.png",
            "settings-heading-en.png",
            "pause-heading-en.png",
            "menu-setup-ja-start.png",
            "menu-setup-en-start.png",
            "menu-result-ja-retry.png",
            "menu-result-ja-replay.png",
            "menu-result-en-retry.png",
            "menu-result-en-replay.png",
        ):
            self.assertIn(name, OUTPUT_NAMES)
        for name in (
            "menu-result-ja-title.png",
            "menu-result-en-title.png",
            "menu-result-ja-kifu.png",
            "menu-result-en-kifu.png",
            "result-heading-ja-gameover.png",
            "result-heading-ja-cleared.png",
            "result-heading-ja-win.png",
            "result-heading-ja-lose.png",
            "settings-heading-ja.png",
        ):
            self.assertNotIn(name, OUTPUT_NAMES)

    def test_generated_output_file_set_is_exactly_the_25_names(self):
        # Issue #262 audit: the assertNotIn checks above only pin this
        # module's own OUTPUT_NAMES constant, not what the generator
        # actually writes. Enumerate a real run's output directory so
        # that re-adding a JA heading output (or any extra file) to
        # the generator fails here, even if the shared files' bytes
        # stay identical.
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            produced = sorted(p.name for p in out_dir.iterdir())
            self.assertEqual(produced, sorted(OUTPUT_NAMES))
            for name in (
                "result-heading-ja-gameover.png",
                "result-heading-ja-cleared.png",
                "result-heading-ja-win.png",
                "result-heading-ja-lose.png",
                "settings-heading-ja.png",
                "menu-result-ja-kifu.png",
                "menu-result-en-kifu.png",
            ):
                self.assertNotIn(name, produced)

    def test_regenerated_setup_and_result_pngs_match_committed_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            for name in (
                "menu-setup-ja-start.png",
                "menu-result-en-replay.png",
            ):
                regenerated = (out_dir / name).read_bytes()
                committed = (ASSETS_DIR / name).read_bytes()
                self.assertEqual(regenerated, committed, msg=name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
