#!/usr/bin/env python3
"""ニキシー管スコア表示 (Issue #109) のアートワーク後処理。

生成画像 (純黒背景) からゲーム内アセットを作る。手順は DESIGN.md §4 の
エフェクトアートワークと同じパイプライン:

- 数字 0-9 / 記号 (+ / :) : 輝度を alpha に変換し (黒 → 透明、明部 →
  不透明、RGB はそのまま)、管ごとの bounding box で切り分け、全グリフを
  同一キャンバス (96×144, アスペクト 2:3) に中央配置して PNG 化する。
  キャンバス寸法を全グリフで統一するのは、配置計算
  (`src/game/scoreDisplay.ts` の `NIXIE_GLYPH_ASPECT`) がテクスチャ寸法に
  依存せず純粋関数で完結するようにするため。
台座は無い (Issue #241 で撤去): アセットはグリフだけであり、台座写真
は生成しない。

使い方 (従来モード):
    python3 tools/make-nixie-assets.py DIGITS_RAW SYMBOLS_RAW OUT_DIR

- DIGITS_RAW: 管が 10 本横一列に並び、左から 0..9 を表示した生成画像。
- SYMBOLS_RAW: 管が 2 本並び、左が '+'、右が ':' を表示した生成画像。
- 出力: nixie-digit-{0..9}.png / nixie-plus.png / nixie-colon.png を
  OUT_DIR へ書く。

使い方 (refine モード、Issue #250):
    python3 tools/make-nixie-assets.py refine IN_DIR OUT_DIR

IN_DIR の nixie-*.png 全点に最終段 (`refine_glyph`: フィラメント
抽出 + 影の焼き込み) だけを通して OUT_DIR へ書く。入力は必ず
**refine 前** のグリフであること。refine 済みグリフ (現在の
`src/assets/` のコミット済みグリフ) を入力にすると影が二重に
焼き込まれ、抽出も二度かかるため、再生成には使えない。
refine 前グリフ 13 点の fixture は `tools/nixie-fixture/` に置く
(中身は origin/main の現行グリフ = PR #249 マージ時点のもの。
`git show origin/main:src/assets/nixie-*.png` で取得し、sha256 が
一致することを確認済み)。再生成の正規手順は:

    python3 tools/make-nixie-assets.py refine tools/nixie-fixture src/assets

注意: Issue #244 の一様ズームと細グリフ拡幅は fixture のグリフに
既に含まれているため、refine では再適用しない (二重適用の防止)。
ドットもコロンから派生した fixture のファイルに同じ最終段を通す
だけでよい。

使い方 (letters モード、Issue #330):
    python3 tools/make-nixie-assets.py letters LETTERS_RAW OUT_DIR

連鎖ポップアップのラベル「CHAIN」用の文字グリフ 5 点を作るモード。
数字と同じニキシー管フィラメント様式の字形を、数字と同じ後処理
(`process_glyphs` → `glyph_canvas`: 輝度→alpha、96×144 統一
キャンバス、一様ズーム、Issue #250 最終段) で切り分ける。

- LETTERS_RAW: 管が 5 本横一列に並び、左から C / H / A / I / N を
  表示した生成画像 (純黒背景)。
- 出力: nixie-letter-{c,h,a,i,n}.png の 5 点を OUT_DIR へ書く。

文字 I の芯は細グリフ拡幅 (Issue #244) の対象に含める。根拠は
実測: 原画で I の明るい芯は幅 31px (管幅 267px に対して)、
キャンバスへフィットした時点では約 8.5px しかなく、数字「1」が
拡幅対象になった時点の芯幅 (約 11px) より細い。拡幅なしの最終
グリフでは芯 (主成分、alpha > 100 かつ R > 120) が 13px 幅に
留まり、ラベル表示高さ (44px) では約 4.0px 幅にしかならない
ため、`THIN_GLYPH_NAMES` に `nixie-letter-i.png` を加えた
(拡幅後の芯は 16px、表示約 4.9px)。

使い方 (v2 モード、Issue #188):
    python3 tools/make-nixie-assets.py v2 DIGITS_RAW SYMBOLS_RAW OUT_DIR

読みやすさ優先で再生成した新原画 (太く明るいフィラメント数字、管内の
メッシュは極薄) から、グリフ 12 点だけを作り直すモード。

- DIGITS_RAW: 管が 10 本横一列に並び、左から 0..9 を表示した生成画像
  (従来モードと同じレイアウト)。
- SYMBOLS_RAW: 管が 11 本横一列に並んだ生成画像。左から 0..8 の数字管が
  並び、最後から 2 本目が「3 点ドット」の管、最後が '+' の管、という
  レイアウトを前提とする。'+' は最後の管から取る。':' は 3 点ドットの
  管から作る: 中央のドットを純粋な黒 (0, 0, 0) で塗り潰して消し
  (輝度→alpha 変換では黒 = 透明になるため、表示サイズでは見えなく
  なる)、2 点のコロンにする。
- 出力: nixie-digit-{0..9}.png / nixie-plus.png / nixie-colon.png の
  12 点だけを OUT_DIR へ書く。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

# 全グリフ共通のキャンバス寸法 [px]。表示時の実寸 (主表示で高さ 40px) の
# 約 2 倍で、src/game/scoreDisplay.ts の NIXIE_GLYPH_ASPECT (= 96 / 144)
# と一致させること。
GLYPH_CANVAS_W = 96
GLYPH_CANVAS_H = 144

# 全グリフ共通の一様ズーム倍率 (Issue #244)。#188 の読みやすさ優先の
# 原画でも、管をキャンバスに収める従来のフィットでは明るいフィラメント
# 数字が枠の高さの約 50% しかなく、小さい表示行 (高さ 22px / 18px) では
# 特に細いグリフが潰れて読めなかった。そこで管をフィットした後に全グリフ
# を同じ倍率でキャンバス中心まわりに拡大し、あふれた分は切り捨てる
# (ガラス管はもともと枠の高さいっぱいなので上下のキャップが切れ、側壁は
# 残る。これは想定どおりで問題ない)。倍率は実測で決めた: 1.4 倍で
# フィラメントの高さ占有率は約 50% → 約 70% になる。
GLYPH_ZOOM_FACTOR = 1.4
# 細いグリフ (数字の「1」とコロン) だけにズーム前に適用する横方向の
# 拡幅量 [px] (Issue #244)。「1」の明るい芯は幅 11px しかなく、ズーム
# だけでは小さい表示行で約 2px にしかならず消えてしまうため、芯そのもの
# を太らせる。方法は決定的な max 合成: キャンバスを左右へこの量だけ
# ずらした複製とチャンネルごとの最大値で合成すると、明るい芯が両側へ
# 広がり、ハローも自然に広がる。他のグリフは原画の比率を保つ (細い
# グリフの可読性を原画再現より優先するのは #188 の方針どおり)。
# コロンから派生させるドット (dot モード) はコロンの拡幅をそのまま
# 引き継ぐ。
THIN_GLYPH_WIDEN_SHIFT_PX = 1
# 拡幅の対象になるグリフのファイル名。数字の「1」とコロン、それに
# 文字 I (Issue #330、根拠はモジュール docstring の letters モードの節)。
THIN_GLYPH_NAMES = frozenset(
    {"nixie-digit-1.png", "nixie-colon.png", "nixie-letter-i.png"}
)

# --- 最終段 (Issue #250): フィラメント抽出 + 影の焼き込み ------------
# ユーザーの指摘: 「数字部分の四角い枠がみえている。本当は数字が背景
# からはっきりうかぶように影をつけたい」。四角い枠の正体は管ガラス
# 由来の薄い alpha (実測: 側壁は alpha ≤63、上下キャップの反射も
# ≤74 程度で、キャンバスの約 30% を占める)。フィラメント芯とその
# グローは alpha ≥64 にある。そこで alpha を整形する: 下限以下は 0、
# 上限以上は無変更、その間は smoothstep の倍率で滑らかに落とす。
# 倍率は 1 以下なので「alpha > 100 かつ R > 120」のような芯の述語が
# 選ぶ画素集合は変わらない (上限以上は恒等、下限未満は元々述語を
# 満たさない)。RGB は一切触らない。
FILAMENT_ALPHA_FLOOR = 48
FILAMENT_ALPHA_FULL = 96
# ガラスの色ベース除去 (Issue #250 レビュー修正): alpha 整形だけでは
# 管ガラスの灰色成分が残った (実測: コロンの x=27–31 列など、灰色・
# alpha ≤59 の縦線が全グリフに残存)。refine 前グリフ 13 点の実測では、
# 低彩度画素 (RGB の最大−最小 ≤ GLASS_CHROMA_MAX) は alpha ≤95 の
# ガラス群と alpha ≥240 の白熱した芯 (44 px のみ) にきれいに分かれ、
# その中間は存在しない。フィラメントのグローは橙色で彩度が高い。
# そこで低彩度かつ alpha ≤ GLASS_ALPHA_MAX の画素はガラスとみなして
# alpha を 0 にする。GLASS_ALPHA_MAX はガラス群の上限 (95) と白熱芯の
# 下限 (240) の間で、どちらにも十分な余裕を持つ値。白熱芯とグローは
# この除去にかからない。
GLASS_CHROMA_MAX = 32
GLASS_ALPHA_MAX = 128
# 影はタイトルロゴの黒影と同じ流儀で焼き込む: 整形後のフィラメント
# alpha を黒でぼかし、少しずらしてフィラメントの下に合成する。影は
# フィラメントの形に沿い、矩形のパネルにはならない。パラメータは
# 最も背景が煩い領域の実寸 crop で目視調整した最終値 (DESIGN.md に
# 記録)。単位はアセット px (96×144 キャンバス基準)。
SHADOW_OFFSET_PX = (3, 4)
# Issue #253: ユーザーの指摘「もうちょっと周りにぼやけた影があった
# ほうがいい」を受け、ぼかし半径を #250 の 3 から 6 (約 2 倍) へ
# 広げた。ぼかしを広げると影のピーク alpha が下がる: 倍率 0.55 の
# ままだと実測で数字 64–84 (従来 97–110)、コロン/ドット 48、
# プラス 36 まで薄くなり、小さいグリフの影が背景に埋もれるため、
# 倍率を最小限だけ上げた。0.70 で数字 80–111 と従来の帯域にほぼ
# 重なり、コロン/ドット 60、プラス 45 になる (いずれも #253 の
# 実測)。offset は (3, 4) のまま据え置く。
SHADOW_BLUR_RADIUS_PX = 6
SHADOW_ALPHA_SCALE = 0.70


def shape_filament_alpha(canvas: Image.Image) -> Image.Image:
    """管ガラスを落とし、フィラメント芯とグローを残す。

    2 段構え: alpha を smoothstep の LUT で整形したうえで、低彩度
    かつ alpha ≤ GLASS_ALPHA_MAX の画素は管ガラスの灰色成分として
    alpha を 0 にする (色ベース除去。GLASS_* 定数のコメントの
    実測根拠を参照。LUT は単調で RGB を変えないため、整形の前後で
    除去対象の集合は変わらない)。
    """
    lut: list[int] = []
    for a in range(256):
        if a <= FILAMENT_ALPHA_FLOOR:
            lut.append(0)
        elif a >= FILAMENT_ALPHA_FULL:
            lut.append(a)
        else:
            t = (a - FILAMENT_ALPHA_FLOOR) / (FILAMENT_ALPHA_FULL - FILAMENT_ALPHA_FLOOR)
            s = t * t * (3 - 2 * t)
            lut.append(round(a * s))
    alpha = canvas.getchannel("A").point(lut)
    px = canvas.load()
    apx = alpha.load()
    w, h = canvas.size
    for y in range(h):
        for x in range(w):
            a = apx[x, y]
            if 0 < a <= GLASS_ALPHA_MAX:
                r, g, b, _ = px[x, y]
                if max(r, g, b) - min(r, g, b) <= GLASS_CHROMA_MAX:
                    apx[x, y] = 0
    out = canvas.copy()
    out.putalpha(alpha)
    return out


def bake_filament_shadow(canvas: Image.Image) -> Image.Image:
    """フィラメントの形に沿った黒い影をグリフの下に焼き込む。"""
    blurred = canvas.getchannel("A").filter(
        ImageFilter.GaussianBlur(SHADOW_BLUR_RADIUS_PX)
    )
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    shadow.putalpha(blurred.point(lambda v: round(v * SHADOW_ALPHA_SCALE)))
    base = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    base.alpha_composite(shadow, SHADOW_OFFSET_PX)
    base.alpha_composite(canvas, (0, 0))
    return base


def refine_glyph(canvas: Image.Image) -> Image.Image:
    """グリフ最終段 (Issue #250): フィラメント抽出 → 影の焼き込み。

    シート生成パイプラインの最終段として `glyph_canvas` から呼ばれ、
    refine モードでは refine 前グリフにこの段だけを通す。入力が
    refine 済みグリフだと影が二重に焼き込まれるため、refine モードの
    入力は必ず refine 前グリフ (fixture は `tools/nixie-fixture/`、
    モジュール docstring の refine モードの節を参照) であること。
    #244 のズーム・拡幅はここには含まれない (パイプライン側と
    fixture のグリフに適用済みで、refine で再適用すると二重になる)。
    """
    return bake_filament_shadow(shape_filament_alpha(canvas))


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


def _shifted_rgba(im: Image.Image, dx: int) -> Image.Image:
    """RGBA 画像を横へ dx px ずらした複製を返す (はみ出しは切り捨て)。"""
    out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    out.alpha_composite(im, (dx, 0))
    return out


def widen_thin_glyph(canvas: Image.Image) -> Image.Image:
    """細いグリフの明るい芯を横方向へ決定的に太らせる (Issue #244)。

    元画像と左右へ {@link THIN_GLYPH_WIDEN_SHIFT_PX} ずらした複製を
    チャンネルごとの最大値 (PIL の lighter) で合成する。最大値合成なので
    明るい画素が両隣へ広がり、芯の幅は最大で左右合計 2px 増える。暗い
    ガラス部分も同じだけ広がるが、ズームで側壁が切り捨てられる範囲では
    影響は小さく、可読性優先の方針で許容する。
    """
    from PIL import ImageChops

    shift = THIN_GLYPH_WIDEN_SHIFT_PX
    widened = ImageChops.lighter(canvas, _shifted_rgba(canvas, -shift))
    widened = ImageChops.lighter(widened, _shifted_rgba(canvas, shift))
    return widened


def zoom_glyph_canvas(canvas: Image.Image) -> Image.Image:
    """キャンバス中心を中心に一様ズームし、中央の 96×144 を切り出す。"""
    if GLYPH_ZOOM_FACTOR == 1.0:
        return canvas
    new_size = (
        max(1, round(GLYPH_CANVAS_W * GLYPH_ZOOM_FACTOR)),
        max(1, round(GLYPH_CANVAS_H * GLYPH_ZOOM_FACTOR)),
    )
    resized = canvas.resize(new_size, Image.LANCZOS)
    left = (new_size[0] - GLYPH_CANVAS_W) // 2
    top = (new_size[1] - GLYPH_CANVAS_H) // 2
    return resized.crop((left, top, left + GLYPH_CANVAS_W, top + GLYPH_CANVAS_H))


def glyph_canvas(
    im: Image.Image, bbox: tuple[int, int, int, int], *, thin: bool = False
) -> Image.Image:
    """bbox を切り取り、輝度→alpha 化して共通キャンバスへ中央配置する。

    配置の後に Issue #244 の後処理を全モード共通で適用する: 細いグリフ
    (thin=True) は先に拡幅し、全グリフを一様ズームし、最後に
    Issue #250 の最終段 (`refine_glyph`) を通す。
    """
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
    if thin:
        canvas = widen_thin_glyph(canvas)
    return refine_glyph(zoom_glyph_canvas(canvas))


def process_glyphs(raw_path: Path, names: list[str], out_dir: Path) -> None:
    im = Image.open(raw_path).convert("RGB")
    lum = luminance(im)
    clusters = column_clusters(lum, len(names))
    for name, (x0, x1) in zip(names, clusters):
        bbox = tube_bbox(lum, x0, x1)
        glyph_canvas(im, bbox, thin=name in THIN_GLYPH_NAMES).save(out_dir / name)
        print(f"{name}: bbox={bbox}")


# --- v2 モード (Issue #188) -------------------------------------------
# コロンの元になる 3 点ドット管のドット検出に使う輝度しきい値。ドットの
# 芯は明るい (輝度 200+) 一方、管のガラス縁・メッシュはこの値より暗い
# ため、この値で連結成分を取るとドット 3 個だけが大きく残る (新原画で
# 実測: しきい値 120 で 3 成分、各 ~1000 px。その他の成分はノイズ級)。
DOT_LUM_THRESHOLD = 120
# ドットとみなす連結成分の最小面積 [px]。これ未満はノイズとして捨てる。
DOT_MIN_AREA_PX = 200
# 中央ドットを消すとき、その bbox を全方向へ広げる量 [px]。ドットの
# ハロー (しきい値 50 付近まで広がる淡い光) まで覆うための余裕。
# 上下は隣ドットとの中点でクリップするので、隣のドットには届かない。
DOT_COVER_MARGIN_PX = 28


def bright_components(
    lum_crop: Image.Image, threshold: int, min_area: int
) -> list[tuple[int, int, int, int]]:
    """輝度が threshold 超の連結成分の bbox 一覧を返す (面積 min_area 以上)。"""
    w, h = lum_crop.size
    px = lum_crop.load()
    seen = bytearray(w * h)
    boxes: list[tuple[int, int, int, int]] = []
    for y in range(h):
        for x in range(w):
            i = y * w + x
            if seen[i] or px[x, y] <= threshold:
                continue
            stack = [(x, y)]
            seen[i] = 1
            area = 0
            x0 = x1 = x
            y0 = y1 = y
            while stack:
                cx, cy = stack.pop()
                area += 1
                x0 = min(x0, cx)
                x1 = max(x1, cx)
                y0 = min(y0, cy)
                y1 = max(y1, cy)
                for nx, ny in (
                    (cx + 1, cy),
                    (cx - 1, cy),
                    (cx, cy + 1),
                    (cx, cy - 1),
                ):
                    if 0 <= nx < w and 0 <= ny < h:
                        j = ny * w + nx
                        if not seen[j] and px[nx, ny] > threshold:
                            seen[j] = 1
                            stack.append((nx, ny))
            if area >= min_area:
                boxes.append((x0, y0, x1 + 1, y1 + 1))
    return boxes


def erase_middle_dot(im: Image.Image, bbox: tuple[int, int, int, int]) -> Image.Image:
    """3 点ドット管 (bbox) の中央ドットを純粋な黒 (0, 0, 0) で塗り潰した画像を返す。

    ドット 3 個を輝度連結成分で検出し (ちょうど 3 個でなければ失敗)、
    y 順の中央のものの bbox を {@link DOT_COVER_MARGIN_PX} だけ広げて
    (上下は隣ドットとの中点でクリップ) 黒で塗る。輝度→alpha 変換後の
    グリフでは塗った部分は透明になり、2 点のコロンとして読める。
    """
    x0, y0, x1, y1 = bbox
    lum_crop = luminance(im).crop(bbox)
    dots = bright_components(lum_crop, DOT_LUM_THRESHOLD, DOT_MIN_AREA_PX)
    dots.sort(key=lambda b: (b[1] + b[3]) / 2)
    if len(dots) != 3:
        raise SystemExit(
            f"ドット数が想定と違う: expected=3, got={len(dots)} {dots}"
        )
    top, mid, bottom = dots
    m = DOT_COVER_MARGIN_PX
    cover = (
        x0 + max(0, mid[0] - m),
        y0 + max(mid[1] - m, (top[3] + mid[1]) // 2),
        x0 + min(lum_crop.size[0], mid[2] + m),
        y0 + min(mid[3] + m, (mid[3] + bottom[1]) // 2),
    )
    out = im.copy()
    ImageDraw.Draw(out).rectangle(cover, fill=(0, 0, 0))
    print(f"colon: dots={dots}, covered middle={cover}")
    return out


def process_symbols_v2(raw_path: Path, out_dir: Path) -> None:
    """v2 記号シート (11 管) から '+' と ':' を作る。"""
    im = Image.open(raw_path).convert("RGB")
    lum = luminance(im)
    clusters = column_clusters(lum, 11)
    # '+' は最後の管。
    plus_bbox = tube_bbox(lum, *clusters[-1])
    glyph_canvas(im, plus_bbox).save(out_dir / "nixie-plus.png")
    print(f"nixie-plus.png: bbox={plus_bbox}")
    # ':' は最後から 2 本目の 3 点ドット管から、中央ドットを消して作る。
    # コロンは細いグリフとして拡幅の対象 (Issue #244)。
    dotted_bbox = tube_bbox(lum, *clusters[-2])
    erased = erase_middle_dot(im, dotted_bbox)
    glyph_canvas(erased, dotted_bbox, thin=True).save(out_dir / "nixie-colon.png")
    print(f"nixie-colon.png: bbox={dotted_bbox}")


def derive_dot(colon_path: Path, out_dir: Path) -> None:
    """既存の ':' グリフから '.' グリフを派生させる (Issue #228)。

    リザルト情報の TIME 表示 (M:SS.mmm) には小数点が要るが、記号シートに
    小数点の管は無い。コロンの 2 点は小数点と同じフィラメントドット
    そのものであるため、生成済み `nixie-colon.png` (96×144) の下ドット
    だけを残し、上ドットを消したものを '.' グリフとする (同じアート
    系統のまま、新しい原画生成はしない)。消去境界は 2 つのドット塊の
    alpha 行プロファイルの最大ギャップ中央で決定的に決める。
    """
    im = Image.open(colon_path).convert("RGBA")
    w, h = im.size
    # 管ガラスは alpha が全面に薄く乗るため、ドットの検出は alpha では
    # なく輝度 (フィラメントの芯は明るい) で行う。v2 の
    # erase_middle_dot と同じ流儀: 明るい連結成分 = ドットとし、
    # 上ドットの bbox を余白付きで (上下は隣ドットとの中点でクリップ)
    # 透明に抜く。管の輪郭はドット bbox の外側に残る。
    lum = luminance(im.convert("RGB"))
    dots = bright_components(lum, DOT_LUM_THRESHOLD, 20)
    dots.sort(key=lambda b: (b[1] + b[3]) / 2)
    if len(dots) != 2:
        raise SystemExit(
            f"コロンのドット数が想定と違う: expected=2, got={len(dots)} {dots}"
        )
    top, bottom = dots
    m = DOT_COVER_MARGIN_PX
    cover = (
        max(0, top[0] - m),
        max(0, top[1] - m),
        min(w, top[2] + m),
        min(h, top[3] + m, (top[3] + bottom[1]) // 2),
    )
    draw = ImageDraw.Draw(im)
    draw.rectangle([cover[0], cover[1], cover[2] - 1, cover[3] - 1], fill=(0, 0, 0, 0))
    im.save(out_dir / "nixie-dot.png")
    print(f"nixie-dot.png: dots={dots}, covered top={cover}")


def refine_assets(in_dir: Path, out_dir: Path) -> None:
    """IN_DIR の nixie-*.png 全点に最終段だけを通して OUT_DIR へ書く。

    IN_DIR は refine 前グリフの置き場所 (正規の fixture は
    `tools/nixie-fixture/`)。refine 済みグリフを入れると二重適用に
    なる。Issue #244 のズーム・拡幅は fixture のグリフに適用済み
    なのでここでは再適用しない (`refine_glyph` の docstring 参照)。
    """
    sources = sorted(in_dir.glob("nixie-*.png"))
    if not sources:
        raise SystemExit(f"refine 対象が無い: {in_dir}/nixie-*.png")
    for src in sources:
        im = Image.open(src).convert("RGBA")
        refine_glyph(im).save(out_dir / src.name)
        print(f"{src.name}: refined")


def main(argv: list[str]) -> int:
    # refine モード (Issue #250): refine 前グリフ (fixture) に最終段
    # だけを通す。使い方: make-nixie-assets.py refine IN_DIR OUT_DIR
    if len(argv) >= 2 and argv[1] == "refine":
        if len(argv) != 4:
            print(__doc__)
            return 2
        out_dir = Path(argv[3])
        out_dir.mkdir(parents=True, exist_ok=True)
        refine_assets(Path(argv[2]), out_dir)
        return 0
    # dot モード (Issue #228): 既存の nixie-colon.png から nixie-dot.png
    # を派生させる。使い方: make-nixie-assets.py dot COLON_PNG OUT_DIR
    if len(argv) >= 2 and argv[1] == "dot":
        if len(argv) != 4:
            print(__doc__)
            return 2
        out_dir = Path(argv[3])
        out_dir.mkdir(parents=True, exist_ok=True)
        derive_dot(Path(argv[2]), out_dir)
        return 0
    # letters モード (Issue #330): 文字グリフ 5 点 (C/H/A/I/N) を作る。
    # 使い方: make-nixie-assets.py letters LETTERS_RAW OUT_DIR
    if len(argv) >= 2 and argv[1] == "letters":
        if len(argv) != 4:
            print(__doc__)
            return 2
        out_dir = Path(argv[3])
        out_dir.mkdir(parents=True, exist_ok=True)
        process_glyphs(
            Path(argv[2]),
            [f"nixie-letter-{c}.png" for c in "chain"],
            out_dir,
        )
        return 0
    # v2 モード (Issue #188): グリフ 12 点だけを再生成する。
    if len(argv) >= 2 and argv[1] == "v2":
        if len(argv) != 5:
            print(__doc__)
            return 2
        digits_raw, symbols_raw = (Path(p) for p in argv[2:4])
        out_dir = Path(argv[4])
        out_dir.mkdir(parents=True, exist_ok=True)
        process_glyphs(
            digits_raw, [f"nixie-digit-{d}.png" for d in range(10)], out_dir
        )
        process_symbols_v2(symbols_raw, out_dir)
        return 0
    if len(argv) != 4:
        print(__doc__)
        return 2
    digits_raw, symbols_raw = (Path(p) for p in argv[1:3])
    out_dir = Path(argv[3])
    out_dir.mkdir(parents=True, exist_ok=True)
    process_glyphs(
        digits_raw, [f"nixie-digit-{d}.png" for d in range(10)], out_dir
    )
    process_glyphs(symbols_raw, ["nixie-plus.png", "nixie-colon.png"], out_dir)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
