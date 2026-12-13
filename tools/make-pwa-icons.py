#!/usr/bin/env python3
"""PWA アイコン生成 (Issue #196、原画は Issue #229 で作り替え)。

原画 `tools/pwa-icon-source.png` (ゲーム内ビーカー
`src/assets/beaker.jpg` を参照して画像生成した正方形アート: 暗い紺
背景に、深い青い水の入った背の高い細い円筒ガラス、底部の
コースティクス (水の光模様)、水中に沈む半透明な補色ガラス
キューブ 3 個 — コーラルレッド / オレンジ / 金) から、PWA 用の
2 サイズと apple-touch-icon を `public/` へ決定的に書き出す。

maskable の円形セーフゾーン対策: 生成時に被写体を実測し、その
最大半径が Ø80% の円 (半径 = 辺の 40%) の内側 (半幅比 0.78、
AA 用の余白込み) に収まるよう原画全体を縮小して、原画の端画素
からサンプリングした背景色で塗ったキャンバス中央に合成する。
縮小率は実測から決まる (現行原画では被写体の最大半径は半幅比
1.009、縮小率は ≈0.773 倍)。合成の境界は被写体が無い背景同士の
継ぎ目になるため、貼り付けマスクの縁をぼかして継ぎ目を
見えなくする。

使い方:
    python3 tools/make-pwa-icons.py

- 出力先はこのスクリプトの位置から解決する (`public/`)。
- リサイズは LANCZOS で行い、毎回同じ入力からは同じ出力になる。
"""

from __future__ import annotations

from pathlib import Path
from statistics import median

from PIL import Image, ImageDraw, ImageFilter

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE = REPO_ROOT / "tools" / "pwa-icon-source.png"
OUT_DIR = REPO_ROOT / "public"

SIZES = (192, 512)
APPLE_TOUCH_ICON_SIZE = 180

# 被写体とみなす色差 (背景色との RGB 各チャンネルの最大差) の閾値。
SUBJECT_DIFF_THRESHOLD = 30
# maskable の Ø80% 円 (半幅比 0.8) の内側に置く被写体の最大半径 (半幅比)。
TARGET_MAX_RADIAL = 0.78


def sample_background(src: Image.Image) -> tuple[int, int, int]:
    """原画の四辺の画素の中央値から背景色をサンプリングする。"""
    w, h = src.size
    strip = max(1, min(w, h) // 100)
    pixels: list[tuple[int, int, int]] = []
    px = src.load()
    for x in range(0, w, 7):
        for y in list(range(strip)) + list(range(h - strip, h)):
            pixels.append(px[x, y])
    for y in range(0, h, 7):
        for x in list(range(strip)) + list(range(w - strip, w)):
            pixels.append(px[x, y])
    return tuple(int(median([p[c] for p in pixels])) for c in range(3))  # type: ignore[return-value]


def subject_max_radial(src: Image.Image, bg: tuple[int, int, int]) -> float:
    """背景と色差のある画素 (被写体) の、中心からの最大半径 (半幅比)。"""
    small = src.resize((256, 256), Image.LANCZOS)
    px = small.load()
    centre = (small.width - 1) / 2
    half = small.width / 2
    max_r = 0.0
    for y in range(small.height):
        for x in range(small.width):
            r, g, b = px[x, y]
            if max(abs(r - bg[0]), abs(g - bg[1]), abs(b - bg[2])) > SUBJECT_DIFF_THRESHOLD:
                radial = (((x - centre) / half) ** 2 + ((y - centre) / half) ** 2) ** 0.5
                max_r = max(max_r, radial)
    return max_r


def compose(src: Image.Image) -> Image.Image:
    """被写体が Ø80% 円に収まるよう縮小し、背景色キャンバス中央へ合成する。"""
    bg = sample_background(src)
    max_r = subject_max_radial(src, bg)
    scale = min(1.0, TARGET_MAX_RADIAL / max_r) if max_r > 0 else 1.0
    print(f"background={bg} subject max radial={max_r:.3f} scale={scale:.3f}")

    canvas = Image.new("RGB", src.size, bg)
    if scale < 1.0:
        inner_size = round(src.width * scale)
        inner = src.resize((inner_size, inner_size), Image.LANCZOS)
        offset = (src.width - inner_size) // 2
        # 貼り付けマスク: 内側は 255、縁では 0 へ落ちる形にぼかす。
        # 遷移帯は被写体の無い背景同士の境界にしかかからないため、
        # 継ぎ目 (原画の背景テクスチャとサンプリング色の差) が見えなくなる。
        feather = max(2, inner_size // 50)
        mask = Image.new("L", inner.size, 0)
        draw = ImageDraw.Draw(mask)
        draw.rectangle([feather, feather, inner_size - feather, inner_size - feather], fill=255)
        mask = mask.filter(ImageFilter.GaussianBlur(feather))
        canvas.paste(inner, (offset, offset), mask)
    return canvas


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"source not found: {SOURCE}")
    src = Image.open(SOURCE).convert("RGB")
    if src.width != src.height:
        raise SystemExit(f"source must be square, got {src.size}")
    composed = compose(src)
    for size in SIZES:
        out = composed.resize((size, size), Image.LANCZOS)
        path = OUT_DIR / f"pwa-icon-{size}.png"
        out.save(path)
        print(f"wrote {path} ({size}x{size})")
    apple = composed.resize(
        (APPLE_TOUCH_ICON_SIZE, APPLE_TOUCH_ICON_SIZE), Image.LANCZOS
    )
    apple_path = OUT_DIR / "apple-touch-icon.png"
    apple.save(apple_path)
    print(f"wrote {apple_path} ({APPLE_TOUCH_ICON_SIZE}x{APPLE_TOUCH_ICON_SIZE})")


if __name__ == "__main__":
    main()
