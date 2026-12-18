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
letterboxed horizontally) — as modified by the Issue #244 uniform
zoom and thin-glyph widening, which are pinned directly as well.
Legacy mode is also pinned (Issue #241):
it takes 3 positional args and never writes nixie-base.png.
"""

import importlib.util
import io
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

TOOLS_DIR = Path(__file__).resolve().parent
ASSETS_DIR = TOOLS_DIR.parent / "src" / "assets"
FIXTURE_DIR = TOOLS_DIR / "nixie-fixture"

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
        # the content is 96x48, centred vertically (y offset 48) — then
        # the Issue #244 uniform zoom (GLYPH_ZOOM_FACTOR = 1.4 about
        # the canvas centre) scales that 96x48 block to about 134x67
        # and centre-crops it back to 96x144, so the fully opaque
        # region measures (0, 39, 96, 105): full width, 66 px tall,
        # still vertically centred (centre y = 72).
        canvas = gen.glyph_canvas(
            Image.new("RGB", (200, 100), (255, 255, 255)), (0, 0, 200, 100)
        )
        self.assertEqual(canvas.size, (96, 144))
        self.assertEqual(opaque_bbox(canvas), (0, 39, 96, 105))

    def test_tall_input_is_letterboxed_horizontally(self):
        # 100x200 solid white: scale = min(96/100, 144/200) = 0.72, so
        # the content is 72x144, centred horizontally (x offset 12) —
        # then the Issue #244 zoom scales it to about 101x202 and
        # centre-crops, so the fully opaque region measures
        # (1, 0, 95, 144): 94 px wide, still horizontally centred
        # (centre x = 48), full height.
        canvas = gen.glyph_canvas(
            Image.new("RGB", (100, 200), (255, 255, 255)), (0, 0, 100, 200)
        )
        self.assertEqual(canvas.size, (96, 144))
        self.assertEqual(opaque_bbox(canvas), (1, 0, 95, 144))


class GlyphZoomAndWidening(unittest.TestCase):
    """Issue #244 post-processing in glyph_canvas: the uniform zoom
    and the thin-glyph widening must not silently disappear — if
    either is dropped, small-size legibility (digit 1 above all)
    regresses without any asset test noticing on the Python side."""

    def test_zoom_glyph_canvas_enlarges_about_the_centre(self):
        # A 16x24 opaque block centred on the canvas (bbox
        # (40, 60, 56, 84), centre (48, 72)) grows by roughly the
        # 1.4 factor — fully opaque bbox (37, 56, 59, 88), i.e.
        # 22x32 — while its centre stays at (48, 72).
        canvas = Image.new("RGBA", (96, 144), (0, 0, 0, 0))
        ImageDraw.Draw(canvas).rectangle(
            [40, 60, 55, 83], fill=(255, 255, 255, 255)
        )
        self.assertEqual(opaque_bbox(canvas), (40, 60, 56, 84))
        zoomed = gen.zoom_glyph_canvas(canvas)
        self.assertEqual(zoomed.size, (96, 144))
        self.assertEqual(opaque_bbox(zoomed), (37, 56, 59, 88))

    def test_widen_thin_glyph_grows_a_thin_stroke_by_one_px_each_side(self):
        # A 2 px wide vertical stroke (x = 47..48) widened by the
        # ±1 px max-composite becomes 4 px wide (x = 46..49); its
        # vertical extent is unchanged.
        canvas = Image.new("RGBA", (96, 144), (0, 0, 0, 0))
        ImageDraw.Draw(canvas).rectangle(
            [47, 20, 48, 120], fill=(255, 200, 100, 255)
        )
        self.assertEqual(opaque_bbox(canvas), (47, 20, 49, 121))
        widened = gen.widen_thin_glyph(canvas)
        self.assertEqual(opaque_bbox(widened), (46, 20, 50, 121))

    def test_glyph_canvas_thin_stroke_is_wider_with_thin_flag(self):
        # End-to-end through glyph_canvas: the same synthetic thin
        # vertical stroke (a stand-in for digit 1's filament) comes
        # out wider with thin=True than with thin=False. Measured
        # alpha bbox widths: 37 px vs 34 px (the ±1 px pre-zoom
        # widening, magnified by the 1.4 zoom). Both values include
        # the baked shadow (Issue #250; blur radius widened 3 → 6
        # in Issue #253, which grew both widths from 20/23 px to
        # 34/37 px), whose blurred alpha extends the alpha>0 bbox
        # equally on both — the widening difference (3 px) is what
        # this pin protects.
        def bar_canvas(thin: bool) -> Image.Image:
            im = Image.new("RGB", (20, 100), (0, 0, 0))
            ImageDraw.Draw(im).rectangle(
                [9, 0, 10, 99], fill=(255, 255, 255)
            )
            return gen.glyph_canvas(im, (0, 0, 20, 100), thin=thin)

        plain = bar_canvas(False).getchannel("A").getbbox()
        widened = bar_canvas(True).getchannel("A").getbbox()
        assert plain is not None and widened is not None
        self.assertEqual(plain[2] - plain[0], 34)
        self.assertEqual(widened[2] - widened[0], 37)
        self.assertGreater(widened[2] - widened[0], plain[2] - plain[0])


class RefineGlyph(unittest.TestCase):
    """refine_glyph (Issue #250): the final stage removes the tube
    glass's thin alpha, keeps the filament core untouched, and bakes
    a filament-shaped black shadow under the glyph. It must NOT
    re-apply the Issue #244 zoom/widening (already baked into the
    committed glyphs refine mode consumes)."""

    def _glyph(self) -> Image.Image:
        # A bright core block (alpha 255) surrounded by a thin-alpha
        # frame (alpha 40, standing in for the tube glass walls).
        canvas = Image.new("RGBA", (96, 144), (0, 0, 0, 0))
        draw = ImageDraw.Draw(canvas)
        draw.rectangle([20, 20, 75, 123], fill=(120, 60, 20, 40))
        draw.rectangle([40, 50, 55, 93], fill=(255, 180, 90, 255))
        return canvas

    def test_thin_alpha_is_removed_and_core_is_untouched(self):
        refined = gen.refine_glyph(self._glyph())
        # Tube-glass pixel (thin alpha, away from the core and its
        # shadow): fully transparent after shaping.
        self.assertEqual(refined.getpixel((24, 24))[3], 0)
        # Core pixel: RGB and alpha unchanged (the shadow lies under
        # the opaque core, so the composite is the core itself).
        self.assertEqual(refined.getpixel((48, 72)), (255, 180, 90, 255))

    def test_shadow_parameters_are_the_pinned_values(self):
        # 影パラメータの定数ピン (Issue #250 レビュー修正、値の
        # 更新は Issue #253)。実測側のピン (芯 bbox に対する
        # 下右への偏り) は vitest 側の NXA-14 にある。ここでは
        # 生成器の定数そのものが目視調整の最終値から silently
        # 変わらないことを固定する。Issue #253 でぼかし半径を
        # 3 → 6 に広げ、ピーク alpha 維持のため倍率を
        # 0.55 → 0.70 に上げた (offset は不変)。
        self.assertEqual(gen.SHADOW_OFFSET_PX, (3, 4))
        self.assertEqual(gen.SHADOW_BLUR_RADIUS_PX, 6)
        self.assertEqual(gen.SHADOW_ALPHA_SCALE, 0.70)
        # alpha 整形とガラス除去の境界も最終段の前提として固定。
        self.assertEqual(gen.FILAMENT_ALPHA_FLOOR, 48)
        self.assertEqual(gen.FILAMENT_ALPHA_FULL, 96)
        self.assertEqual(gen.GLASS_CHROMA_MAX, 32)
        self.assertEqual(gen.GLASS_ALPHA_MAX, 128)

    def test_shadow_is_black_offset_and_shaped_like_the_filament(self):
        refined = gen.refine_glyph(self._glyph())
        dx, dy = gen.SHADOW_OFFSET_PX
        # Just outside the core's lower-right, shifted by the offset:
        # a dark shadow pixel (black RGB, partial alpha).
        r, g, b, a = refined.getpixel((55 + dx + 1, 93 + dy - 1))
        self.assertEqual((r, g, b), (0, 0, 0))
        self.assertGreater(a, 0)
        self.assertLess(a, 255)
        # Far from the filament there is no shadow rectangle/panel.
        self.assertEqual(refined.getpixel((4, 140))[3], 0)

    def test_refine_mode_is_byte_deterministic(self):
        # Issue #330: refine は入力ディレクトリの nixie-*.png を全点
        # 通すため、文字 5 点が加わった現在は出力が 18 点になる。
        # 決定性の期待は fixture の 13 点に閉じる (文字には refine 前
        # fixture が存在せず、文字の決定性は LettersMode の
        # N330-PY-05 が letters モード側で担う)。
        fixture_names = sorted(p.name for p in FIXTURE_DIR.glob("nixie-*.png"))
        self.assertEqual(len(fixture_names), 13)
        with tempfile.TemporaryDirectory() as tmp:
            outs = []
            for tag in ("a", "b"):
                out_dir = Path(tmp) / tag
                rc = gen.main(
                    ["make-nixie-assets.py", "refine", str(ASSETS_DIR), str(out_dir)]
                )
                self.assertEqual(rc, 0)
                outs.append(out_dir)
            for name in fixture_names:
                self.assertEqual(
                    (outs[0] / name).read_bytes(), (outs[1] / name).read_bytes()
                )

    def test_refine_of_fixture_reproduces_committed_glyphs_byte_for_byte(self):
        # S2 (Issue #250 レビュー修正): 正規の再生成手順
        # `make-nixie-assets.py refine tools/nixie-fixture src/assets`
        # の出力が、fixture の 13 点についてコミット済みグリフと
        # バイト一致することを固定する。置き場所は Python テスト側: 生成器も
        # fixture も Python / tools 側の資産であり、vitest 側の
        # 再生成テスト (nixie-regen.test.ts) は原画シート前提の
        # v2 モード専用で環境変数ゲート付きのため、refine の
        # バイト一致はここで常時実行できる形が正直である。
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "out"
            rc = gen.main(
                [
                    "make-nixie-assets.py",
                    "refine",
                    str(FIXTURE_DIR),
                    str(out_dir),
                ]
            )
            self.assertEqual(rc, 0)
            names = sorted(p.name for p in out_dir.iterdir())
            # Issue #330: コミット済みは文字 5 点を含む 18 点だが、
            # fixture は従来の 13 点のみ。期待は fixture の 13 名に
            # 閉じ、その 13 点についてコミット済みとバイト一致を
            # 見る (文字のバイト一致は N330-PY-05 が担う)。
            fixture_names = sorted(
                p.name for p in FIXTURE_DIR.glob("nixie-*.png")
            )
            self.assertEqual(len(fixture_names), 13)
            self.assertEqual(names, fixture_names)
            for name in fixture_names:
                self.assertEqual(
                    (out_dir / name).read_bytes(),
                    (ASSETS_DIR / name).read_bytes(),
                    name,
                )

    def test_refine_of_committed_glyphs_differs_from_committed(self):
        # 二重適用のピン: refine 済みグリフ (コミット済みアセット)
        # を入力にすると影が二重に焼き込まれ抽出も二度かかるため、
        # 出力は全点でコミット済みと異なるはず。fixture を使わず
        # 誤って src/assets を入力に再生成する事故は、バイト一致
        # しないことで検出できる (上の S2 と対になる)。
        # Issue #330: glob 走査のため文字 5 点も自動で対象になる。
        # 二重適用で文字も変わることは実測済み (本テストが文字を
        # 含む 18 点で緑であることがその記録)。
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "out"
            rc = gen.main(
                ["make-nixie-assets.py", "refine", str(ASSETS_DIR), str(out_dir)]
            )
            self.assertEqual(rc, 0)
            for name in sorted(p.name for p in ASSETS_DIR.glob("nixie-*.png")):
                self.assertNotEqual(
                    (out_dir / name).read_bytes(),
                    (ASSETS_DIR / name).read_bytes(),
                    name,
                )

    def test_committed_glyphs_keep_the_shared_canvas_size(self):
        # refine はキャンバス寸法を変えない (配置計算がテクスチャ
        # 寸法に依存しない前提、冒頭のモジュール docstring 参照)。
        for name in sorted(p.name for p in ASSETS_DIR.glob("nixie-*.png")):
            im = Image.open(ASSETS_DIR / name).convert("RGBA")
            self.assertEqual(im.size, (96, 144), name)


class DeriveDot(unittest.TestCase):
    """derive_dot (Issue #228): nixie-dot.png is derived from the
    committed nixie-colon.png by erasing the top dot only."""

    def _derive(self, out_dir: Path, colon: Path | None = None) -> Path:
        out_dir.mkdir(parents=True, exist_ok=True)
        gen.derive_dot(colon or ASSETS_DIR / "nixie-colon.png", out_dir)
        return out_dir / "nixie-dot.png"

    def test_two_runs_are_byte_identical(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = self._derive(Path(tmp) / "a")
            b = self._derive(Path(tmp) / "b")
            self.assertEqual(a.read_bytes(), b.read_bytes())

    def test_derived_output_matches_committed_dot(self):
        # 派生関係そのものの強いピン (Issue #250 レビュー修正で
        # assertNotEqual への格下げから復元)。派生と最終段は
        # 可換でない (refined colon から派生すると上ドットの影の
        # 尾が残る) ため、正しい鎖は refine 前のコロンから始まる:
        #   derive_dot(fixture colon) == fixture dot (バイト一致)
        #   refine(derive_dot(fixture colon)) == committed dot
        # 後段は「コロンから派生したファイルに最終段を通したもの
        # が committed dot である」という派生関係そのものである。
        with tempfile.TemporaryDirectory() as tmp:
            derived = self._derive(
                Path(tmp) / "derived", FIXTURE_DIR / "nixie-colon.png"
            )
            self.assertEqual(
                derived.read_bytes(),
                (FIXTURE_DIR / "nixie-dot.png").read_bytes(),
            )
            refined_path = Path(tmp) / "refined-dot.png"
            gen.refine_glyph(
                Image.open(derived).convert("RGBA")
            ).save(refined_path)
            self.assertEqual(
                refined_path.read_bytes(),
                (ASSETS_DIR / "nixie-dot.png").read_bytes(),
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


LETTER_NAMES = [f"nixie-letter-{c}.png" for c in "chain"]
LETTERS_RAW = TOOLS_DIR / "nixie-letters-raw.png"


def _letters_sheet(i_thin: bool = False) -> Image.Image:
    """5 tubes in a row for letters mode. With `i_thin`, the I tube
    (4th) holds only a thin vertical line instead of a solid block,
    standing in for the real I filament's thin core."""
    tube_w, gap, height = 100, 40, 200
    width = 5 * tube_w + 4 * gap
    im = Image.new("RGB", (width, height), (0, 0, 0))
    draw = ImageDraw.Draw(im)
    for i in range(5):
        x0 = i * (tube_w + gap)
        if i_thin and i == 3:
            cx = x0 + tube_w // 2
            draw.rectangle([cx - 2, 20, cx + 1, 179], fill=(255, 255, 255))
        else:
            draw.rectangle([x0, 20, x0 + tube_w - 1, 179], fill=(255, 255, 255))
    return im


def _png_bytes(im: Image.Image) -> bytes:
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


class LettersMode(unittest.TestCase):
    """letters mode (Issue #330): cuts the 5 letter glyphs
    (C / H / A / I / N) for the chain popup's CHAIN label out of a
    committed raw sheet, through the same pipeline as the digits."""

    def test_letters_mode_writes_exactly_the_five_letter_glyphs(self):
        # N330-PY-01: a 5-tube sheet yields exactly the 5 letter
        # files (sorted list equality — no extra files, no base).
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "letters-raw.png"
            _sheet(5).save(raw)
            out_dir = Path(tmp) / "out"
            rc = gen.main(
                ["make-nixie-assets.py", "letters", str(raw), str(out_dir)]
            )
            self.assertEqual(rc, 0)
            names = sorted(p.name for p in out_dir.iterdir())
            self.assertEqual(names, sorted(LETTER_NAMES))

    def test_wrong_tube_count_raises_system_exit(self):
        # N330-PY-02: 4 or 6 tubes mismatch the expected cluster
        # count, so column_clusters raises SystemExit (same shape as
        # DeriveDot's bad-input pin).
        for count in (4, 6):
            with tempfile.TemporaryDirectory() as tmp:
                raw = Path(tmp) / "letters-raw.png"
                _sheet(count).save(raw)
                with self.assertRaises(SystemExit):
                    gen.main(
                        [
                            "make-nixie-assets.py",
                            "letters",
                            str(raw),
                            str(Path(tmp) / "out"),
                        ]
                    )

    def test_letters_mode_rejects_wrong_argument_counts(self):
        # N330-PY-03: too few / too many args after "letters" return
        # rc=2 and write nothing (same shape as the legacy mode's
        # old-form rejection).
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "letters-raw.png"
            _sheet(5).save(raw)
            out_dir = Path(tmp) / "out"
            rc = gen.main(["make-nixie-assets.py", "letters", str(raw)])
            self.assertEqual(rc, 2)
            self.assertFalse(out_dir.exists())
            rc = gen.main(
                [
                    "make-nixie-assets.py",
                    "letters",
                    str(raw),
                    str(out_dir),
                    "extra",
                ]
            )
            self.assertEqual(rc, 2)
            self.assertFalse(out_dir.exists())

    def test_thin_glyph_names_pin(self):
        # N330-PY-04 (constant pin): the widening set is exactly
        # digit 1, colon, and — since Issue #330 — letter I.
        self.assertEqual(
            gen.THIN_GLYPH_NAMES,
            frozenset(
                {"nixie-digit-1.png", "nixie-colon.png", "nixie-letter-i.png"}
            ),
        )

    def test_letter_i_is_widened_and_letter_c_is_not(self):
        # N330-PY-04 (behaviour pin): on a sheet whose I tube holds
        # only a thin line, the letters-mode output for I equals a
        # direct glyph_canvas(..., thin=True) application on the I
        # tube's bbox and differs from thin=False; C equals the
        # direct thin=False application. This pins the name → thin
        # mapping itself, not just the constant.
        sheet = _letters_sheet(i_thin=True)
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "letters-raw.png"
            sheet.save(raw)
            out_dir = Path(tmp) / "out"
            rc = gen.main(
                ["make-nixie-assets.py", "letters", str(raw), str(out_dir)]
            )
            self.assertEqual(rc, 0)
            lum = gen.luminance(sheet)
            clusters = gen.column_clusters(lum, 5)

            i_bbox = gen.tube_bbox(lum, *clusters[3])
            widened = _png_bytes(gen.glyph_canvas(sheet, i_bbox, thin=True))
            plain = _png_bytes(gen.glyph_canvas(sheet, i_bbox, thin=False))
            actual_i = (out_dir / "nixie-letter-i.png").read_bytes()
            self.assertEqual(actual_i, widened)
            self.assertNotEqual(actual_i, plain)

            c_bbox = gen.tube_bbox(lum, *clusters[0])
            plain_c = _png_bytes(gen.glyph_canvas(sheet, c_bbox, thin=False))
            self.assertEqual(
                (out_dir / "nixie-letter-c.png").read_bytes(), plain_c
            )

    def test_committed_raw_reproduces_committed_letters_byte_for_byte(self):
        # N330-PY-05 (determinism, design §1.4): the raw sheet is
        # committed in the repo, so — unlike the env-gated vitest
        # regen test — this runs unconditionally: two runs agree
        # with each other and with the committed letter glyphs.
        with tempfile.TemporaryDirectory() as tmp:
            outs = []
            for tag in ("a", "b"):
                out_dir = Path(tmp) / tag
                rc = gen.main(
                    [
                        "make-nixie-assets.py",
                        "letters",
                        str(LETTERS_RAW),
                        str(out_dir),
                    ]
                )
                self.assertEqual(rc, 0)
                outs.append(out_dir)
            for name in LETTER_NAMES:
                self.assertEqual(
                    (outs[0] / name).read_bytes(),
                    (outs[1] / name).read_bytes(),
                    name,
                )
                self.assertEqual(
                    (outs[0] / name).read_bytes(),
                    (ASSETS_DIR / name).read_bytes(),
                    name,
                )

    def test_committed_raw_detects_as_five_tubes(self):
        # N330-PY-06: the committed raw sheet's premise, isolated so
        # a failure here points at the raw sheet rather than at the
        # byte comparison in N330-PY-05.
        raw = Image.open(LETTERS_RAW).convert("RGB")
        clusters = gen.column_clusters(gen.luminance(raw), 5)
        self.assertEqual(len(clusters), 5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
