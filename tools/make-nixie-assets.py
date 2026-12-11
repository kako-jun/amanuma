#!/usr/bin/env python3
"""ニキシー管スコア表示 (Issue #109) のアートワーク後処理。

生成画像 (純黒背景) からゲーム内アセットを作る。手順は DESIGN.md §4 の
エフェクトアートワークと同じパイプライン:

- 数字 0-9 / 記号 (+ / :) : 輝度を alpha に変換し (黒 → 透明、明部 →
  不透明、RGB はそのまま)、管ごとの bounding box で切り分け、全グリフを
  同一キャンバス (128×192, アスペクト 2:3) に中央配置して PNG 化する。
  キャンバス寸法を全グリフで統一するのは、配置計算
  (`src/game/scoreDisplay.ts` の `NIXIE_GLYPH_ASPECT`) がテクスチャ寸法に
  依存せず純粋関数で完結するようにするため。
- 台座 (真鍮天板 + ウォールナット): 不透明な家具なので輝度→alpha は
  使わず、内容の bounding box で切り取り、矩形フェザーマスク
  (ビーカー写真と同じ考え方) で縁を溶かして PNG 化する。

使い方:
    python3 tools/make-nixie-assets.py DIGITS_RAW SYMBOLS_RAW BASE_RAW OUT_DIR

- DIGITS_RAW: 管が 10 本横一列に並び、左から 0..9 を表示した生成画像。
- SYMBOLS_RAW: 管が 2 本並び、左が '+'、右が ':' を表示した生成画像。
- BASE_RAW: 台座だけを正面から写した生成画像。
- 出力: nixie-digit-{0..9}.png / nixie-plus.png / nixie-colon.png /
  nixie-base.png を OUT_DIR へ書く。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageFilter

# 全グリフ共通のキャンバス寸法 [px]。表示時の実寸 (主表示で高さ 46px) の
# 約 2 倍で、src/game/scoreDisplay.ts の NIXIE_GLYPH_ASPECT (= 96 / 144)
# と一致させること。
GLYPH_CANVAS_W = 96
GLYPH_CANVAS_H = 144

# 台座の出力幅 [px]。表示時の実寸 (約 212px) の約 2.4 倍。
BASE_OUT_W = 512

# 管の検出に使う輝度しきい値。ガラス管の縁は暗い (輝度 ~30-80) が
# 純黒背景 (0-10) とは分離できる。
TUBE_LUM_THRESHOLD = 28
# 列クラスタ間のこの幅未満の隙間は同一の管とみなす [px]。
CLUSTER_GAP_PX = 24


def luminance(im: Image.Image) -> Image.Image:
    return im.convert("L")


def column_clusters(lum: Image.Image, expected: int) -> list[tuple[int, int]]:
    """輝度列投影から管の x 区間クラスタを検出する。"""
    w, h = lum.size
    small = lum.resize((w, max(1, h // 8)))
    px = small.load()
    sh = small.size[1]
    col_max = [max(px[x, y] for y in range(sh)) for x in range(w)]
    runs: list[tuple[int, int]] = []
    start: int | None = None
    last_on = -1
    for x, v in enumerate(col_max):
        if v > TUBE_LUM_THRESHOLD:
            if start is None:
                start = x
            last_on = x
        elif start is not None and x - last_on > CLUSTER_GAP_PX:
            runs.append((start, last_on + 1))
            start = None
    if start is not None:
        runs.append((start, last_on + 1))
    if len(runs) != expected:
        raise SystemExit(
            f"管クラスタ数が想定と違う: expected={expected}, got={len(runs)} {runs}"
        )
    return runs


def tube_bbox(
    lum: Image.Image, x0: int, x1: int
) -> tuple[int, int, int, int]:
    """x 区間内の行投影から管の y 区間を求め、bbox を返す。"""
    w, h = lum.size
    strip = lum.crop((x0, 0, x1, h)).resize((max(1, (x1 - x0) // 8), h))
    px = strip.load()
    sw = strip.size[0]
    rows = [y for y in range(h) if max(px[x, y] for x in range(sw)) > TUBE_LUM_THRESHOLD]
    if not rows:
        raise SystemExit("管の y 区間が検出できない")
    return (x0, rows[0], x1, rows[-1] + 1)


def glyph_canvas(im: Image.Image, bbox: tuple[int, int, int, int]) -> Image.Image:
    """bbox を切り取り、輝度→alpha 化して共通キャンバスへ中央配置する。"""
    crop = im.crop(bbox).convert("RGB")
    alpha = luminance(crop)
    rgba = crop.convert("RGBA")
    rgba.putalpha(alpha)
    # キャンバスに収まるよう等倍率で縮小し、中央に置く。
    scale = min(GLYPH_CANVAS_W / rgba.size[0], GLYPH_CANVAS_H / rgba.size[1])
    new_size = (
        max(1, round(rgba.size[0] * scale)),
        max(1, round(rgba.size[1] * scale)),
    )
    resized = rgba.resize(new_size, Image.LANCZOS)
    canvas = Image.new("RGBA", (GLYPH_CANVAS_W, GLYPH_CANVAS_H), (0, 0, 0, 0))
    canvas.alpha_composite(
        resized,
        ((GLYPH_CANVAS_W - new_size[0]) // 2, (GLYPH_CANVAS_H - new_size[1]) // 2),
    )
    return canvas


def process_glyphs(raw_path: Path, names: list[str], out_dir: Path) -> None:
    im = Image.open(raw_path).convert("RGB")
    lum = luminance(im)
    clusters = column_clusters(lum, len(names))
    for name, (x0, x1) in zip(names, clusters):
        bbox = tube_bbox(lum, x0, x1)
        glyph_canvas(im, bbox).save(out_dir / name)
        print(f"{name}: bbox={bbox}")


def process_base(raw_path: Path, out_dir: Path) -> None:
    im = Image.open(raw_path).convert("RGB")
    lum = luminance(im)
    bbox = lum.point(lambda v: 255 if v > 15 else 0).getbbox()
    if bbox is None:
        raise SystemExit("台座の bbox が検出できない")
    crop = im.crop(bbox)
    scale = BASE_OUT_W / crop.size[0]
    size = (BASE_OUT_W, max(1, round(crop.size[1] * scale)))
    crop = crop.resize(size, Image.LANCZOS)
    # 矩形フェザーマスク: 白矩形をぼかして縁だけ alpha を落とす
    # (ビーカー写真の矩形フェザーと同じ考え方)。
    mask = Image.new("L", size, 0)
    inset = max(2, round(min(size) * 0.06))
    from PIL import ImageDraw

    draw = ImageDraw.Draw(mask)
    draw.rectangle(
        [inset, inset, size[0] - inset - 1, size[1] - inset - 1], fill=255
    )
    mask = mask.filter(ImageFilter.GaussianBlur(radius=inset))
    out = crop.convert("RGBA")
    out.putalpha(mask)
    out.save(out_dir / "nixie-base.png")
    print(f"nixie-base.png: bbox={bbox} -> {size}")


def main(argv: list[str]) -> int:
    if len(argv) != 5:
        print(__doc__)
        return 2
    digits_raw, symbols_raw, base_raw = (Path(p) for p in argv[1:4])
    out_dir = Path(argv[4])
    out_dir.mkdir(parents=True, exist_ok=True)
    process_glyphs(
        digits_raw, [f"nixie-digit-{d}.png" for d in range(10)], out_dir
    )
    process_glyphs(symbols_raw, ["nixie-plus.png", "nixie-colon.png"], out_dir)
    process_base(base_raw, out_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
