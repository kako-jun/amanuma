#!/usr/bin/env python3
"""PWA アイコン生成 (Issue #196)。

原画 `tools/pwa-icon-source.png` (AI 生成の正方形アート: 暗い紺背景に
水の入った台形ビーカーと暖色ブロック) から、PWA 用の 2 サイズを
`public/` へ決定的に書き出す。原画は被写体が中央 ~80% のセーフ
ゾーンに収まる構図で生成してあり、512 はそのまま maskable としても
使う (esuna と同じ流儀)。

使い方:
    python3 tools/make-pwa-icons.py

- 出力先はこのスクリプトの位置から解決する (`public/`)。
- リサイズは LANCZOS で行い、毎回同じ入力からは同じ出力になる。
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE = REPO_ROOT / "tools" / "pwa-icon-source.png"
OUT_DIR = REPO_ROOT / "public"

SIZES = (192, 512)


def main() -> None:
    if not SOURCE.exists():
        raise SystemExit(f"source not found: {SOURCE}")
    src = Image.open(SOURCE).convert("RGB")
    if src.width != src.height:
        raise SystemExit(f"source must be square, got {src.size}")
    for size in SIZES:
        out = src.resize((size, size), Image.LANCZOS)
        path = OUT_DIR / f"pwa-icon-{size}.png"
        out.save(path)
        print(f"wrote {path} ({size}x{size})")


if __name__ == "__main__":
    main()
