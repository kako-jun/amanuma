#!/usr/bin/env python3
"""Regression tests for tools/make-title-assets.py (Issue #193).

Standalone, in the style of tools/test_make_caustics_seamless.py;
run by hand (or in CI) with:

    python3 tools/test_make_title_assets.py

Requires: Pillow and the Noto Sans CJK Bold font at the path the
generator itself requires (the generator fails loudly without it).

What is pinned here:
  1. MENU_ITEMS content: exactly one ("versus", "バトル", "BATTLE")
     entry (the Issue #193 rename of the versus menu label) and the
     suffix set {continue, single, versus, problem, options}
     (problem added by Issue #187).
  2. Regeneration guard: running the generator into a temp dir
     reproduces the committed versus and problem menu PNGs
     (src/assets/title-menu-{ja,en}-{versus,problem}.png)
     byte-identically, so the committed assets really are the current
     generator output for the renamed / added labels.
"""

import importlib.util
import tempfile
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent
ASSETS_DIR = TOOLS_DIR.parent / "src" / "assets"

_spec = importlib.util.spec_from_file_location(
    "make_title_assets", TOOLS_DIR / "make-title-assets.py"
)
gen = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gen)


class MenuItems(unittest.TestCase):
    def test_menu_items_content_is_pinned(self):
        self.assertEqual(
            gen.MENU_ITEMS,
            [
                ("continue", "つづきから", "CONTINUE"),
                ("single", "シングル", "SINGLE"),
                ("versus", "バトル", "BATTLE"),
                ("problem", "問題", "PROBLEM"),
                ("options", "設定", "SETTINGS"),
            ],
        )

    def test_exactly_one_versus_entry_with_renamed_labels(self):
        versus = [item for item in gen.MENU_ITEMS if item[0] == "versus"]
        self.assertEqual(versus, [("versus", "バトル", "BATTLE")])

    def test_suffix_set_is_unchanged(self):
        self.assertEqual(
            {item[0] for item in gen.MENU_ITEMS},
            {"continue", "single", "versus", "problem", "options"},
        )


class VersusRegeneration(unittest.TestCase):
    def test_regenerated_versus_pngs_match_committed_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            self.assertEqual(
                gen.main(["make-title-assets.py", str(out_dir)]), 0
            )
            for name in (
                "title-menu-ja-versus.png",
                "title-menu-en-versus.png",
                "title-menu-ja-problem.png",
                "title-menu-en-problem.png",
            ):
                regenerated = (out_dir / name).read_bytes()
                committed = (ASSETS_DIR / name).read_bytes()
                self.assertEqual(regenerated, committed, msg=name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
