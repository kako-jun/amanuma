#!/usr/bin/env python3
"""PWA アイコン生成 (Issue #196、原画は Issue #229 で作り替え、Issue #232 で 2 原画体制)。

2 原画体制 (Issue #232):
- 大サイズ表示 (512 の `any`) は詳細原画 `tools/pwa-icon-source.png`
  を使う。ゲーム内ビーカー `src/assets/beaker.jpg` を参照して画像
  生成した正方形アート: 暗い紺背景に、深い青い水の入った背の高い
  細い円筒ガラス、底部のコースティクス (水の光模様)、水中に沈む
  半透明な補色ガラスキューブ 3 個 — コーラルレッド / オレンジ / 金。
- 小原画 `tools/pwa-icon-source-small.png` を使うのは、小サイズ表示
  (192 の `any`・apple-touch-icon) と 512 の `maskable`。
  maskable は表示サイズの区分ではなく用途 (マスク適用) の区分だが、
  ホーム画面等でマスク付き・小さく表示されるため、小原画の規則に
  従う。小原画は、背の高い円筒ガラスのクローズアップに、太く大きい
  暖色ガラスキューブ 3 個、均一な深青の水、明るいリムを持つ、
  太く簡略化したアート。
- 理由: 詳細原画は 512 では正しいが、低解像度ではぼやけて暗い染みに
  潰れる (ユーザーの言葉: 「低解像度でぼやけすぎ」)。そのため
  48px / 32px 等の小サイズで表示される出力は、太く簡略化した
  小原画から作る。

出力と原画の対応:
- `public/pwa-icon-512.png` (512x512, purpose any) ← 詳細原画を
  compose() して 512 にリサイズ。
- `public/pwa-icon-maskable-512.png` (512x512, purpose maskable)
  ← 小原画を compose() (Ø80% セーフゾーン処理) して 512 にリサイズ。
- `public/pwa-icon-192.png` (192x192, purpose any) ← 小原画を
  そのまま (compose を通さず) 192 にリサイズ。
- `public/apple-touch-icon.png` (180x180) ← 小原画をそのまま
  180 にリサイズ。

maskable の円形セーフゾーン対策: compose() は生成時に被写体を
実測し、その最大半径が Ø80% の円 (半径 = 辺の 40%) の内側
(半幅比 0.78、AA 用の余白込み) に収まるよう原画全体を縮小して、
原画の端画素からサンプリングした背景色で塗ったキャンバス中央に
合成する。縮小率は実測から決まる (詳細原画では被写体の最大半径は
半幅比 1.009、縮小率は ≈0.773 倍)。合成の境界は被写体が無い背景
同士の継ぎ目になるため、貼り付けマスクの縁をぼかして継ぎ目を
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
SOURCE_SMALL = REPO_ROOT / "tools" / "pwa-icon-source-small.png"
OUT_DIR = REPO_ROOT / "public"

SIZES = (192, 512)
SIZE_SMALL, SIZE_LARGE = SIZES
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


def load_source(path: Path) -> Image.Image:
    if not path.exists():
        raise SystemExit(f"source not found: {path}")
    src = Image.open(path).convert("RGB")
    if src.width != src.height:
        raise SystemExit(f"source must be square, got {src.size}")
    return src


def save_resized(image: Image.Image, size: int, path: Path) -> None:
    out = image.resize((size, size), Image.LANCZOS)
    out.save(path)
    print(f"wrote {path} ({size}x{size})")


def main() -> None:
    src = load_source(SOURCE)
    src_small = load_source(SOURCE_SMALL)

    # 512 any: 詳細原画を compose() してからリサイズする
    # (従来どおりの処理で、出力は従来と同一になる)。
    composed = compose(src)
    size = SIZE_LARGE
    save_resized(composed, size, OUT_DIR / f"pwa-icon-{size}.png")

    # 512 maskable: 小原画を compose() (Ø80% セーフゾーン処理)
    # してからリサイズする。
    composed_small = compose(src_small)
    maskable_path = OUT_DIR / "pwa-icon-maskable-512.png"
    save_resized(composed_small, size, maskable_path)

    # 192 any / apple-touch-icon: 小原画をそのままリサイズする。
    save_resized(src_small, SIZE_SMALL, OUT_DIR / f"pwa-icon-{SIZE_SMALL}.png")
    save_resized(
        src_small, APPLE_TOUCH_ICON_SIZE, OUT_DIR / "apple-touch-icon.png"
    )


if __name__ == "__main__":
    main()
