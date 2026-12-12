#!/usr/bin/env python3
"""タイトル画面再構成 (Issue #112 / #113) のアートワーク生成。

タイトル画面のロゴとメイン段メニュー行は、実行時 Text ではなく
生成済み PNG スプライトで表示する。本スクリプトがその PNG を
決定的に (乱数なし) 描き、`src/assets/` へ書き出す。

- ロゴ `title-logo.png`: "A-MA-NU-MA" を太字で大きく描き、縦に
  潰して「広く・低い」プロポーションにした上でドット格子へ
  サンプリングし、グリフに重なるセルを LED ドットとして点灯させる。
  色は淡いシアン白。ドットの下にぼかしたコピー (グロー) を敷き、
  背景は透明。強いドロップシャドウは付けない (承認済み合成図の
  見え方に合わせ、グローは柔らかいものだけにする)。
- メニュー `title-menu-{ja,en}-{continue,single,versus,options}.png`:
  太いゴシック体の白文字 + 柔らかいシアン白のグロー、背景は透明。
  言語ごとに 1 セット (日本語 4 点 / 英語 4 点)。
- リザルト見出し `result-heading-{ja,en}-{gameover,cleared,win,lose}.png`
  (Issue #208): 状態見出し (ゲームオーバー / クリア! / あなたの勝ち /
  あなたの負け、英語は GAME OVER / CLEAR! / YOU WIN / YOU LOSE) は
  ボタンと誤認されないよう実行時 Text ではなく画像アートで出す。
  ロゴと同じ LED ドットマトリクス方式 (グリフマスク → ドット格子
  サンプリング → 淡いシアン白ドット + シアングロー、背景は透明) を
  流用するが、見出しはワードマークではないため縦潰しはせず、
  表示サイズ (高さ約 64px) でも判読できるようロゴより細かい格子で
  描く。言語ごとに 1 セット (日本語 4 点 / 英語 4 点)。

フォント: このマシンに存在する
`/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc`
(Noto Sans CJK JP Bold、日本語 + ラテン文字をカバー) を使う。
フォントが無ければ黙って代替せず、大きな音で失敗する (SystemExit)。

使い方:
    python3 tools/make-title-assets.py [OUT_DIR]

- OUT_DIR 省略時は `src/assets/` (このスクリプトの位置から解決)。
- 出力は毎回同じバイト列になるよう、描画は決定的に行う。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

# フォント (Bold)。存在しない場合は load_font が SystemExit する。
FONT_PATH = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"

# ロゴ描画パラメータ。
LOGO_TEXT = "A-MA-NU-MA"
LOGO_FONT_SIZE = 480
# 縦潰し率: ワードマークを「広く・低く」するための縦スケール。
LOGO_SQUASH_Y = 0.52
# ドット格子のセル一辺 [描画 px] とドット半径 [描画 px]。
LOGO_CELL_PX = 24
LOGO_DOT_RADIUS_PX = 8
# セルの平均輝度がこの値 (0..255) を超えたらドットを点灯させる。
LOGO_LIT_THRESHOLD = 64
# ロゴ色: 淡いシアン白。
LOGO_DOT_COLOR = (224, 248, 255, 255)
LOGO_GLOW_COLOR = (150, 225, 245, 255)
LOGO_GLOW_BLUR_PX = 10

# メニュー描画パラメータ。
MENU_FONT_SIZE = 128
# グローを含めるための余白 [px]。
MENU_PADDING_PX = 48
MENU_FILL_COLOR = (255, 255, 255, 255)
MENU_GLOW_COLOR = (165, 232, 250, 255)
MENU_GLOW_BLUR_PX = 14

# メニュー項目: (ファイル名サフィックス, 日本語, 英語)。
MENU_ITEMS: list[tuple[str, str, str]] = [
    ("continue", "つづきから", "CONTINUE"),
    ("single", "シングル", "SINGLE"),
    ("versus", "バトル", "BATTLE"),
    ("options", "設定", "SETTINGS"),
]

# リザルト見出し描画パラメータ (Issue #208)。ロゴと同じ LED
# ドットマトリクス方式・同じ色 (LOGO_DOT_COLOR / LOGO_GLOW_COLOR) を
# 使うが、縦潰しなし・格子はロゴ (24px) より細かい 20px にして、
# 表示高さ約 64px へ縮小してもドットが判読できる密度にする。
HEADING_FONT_SIZE = 256
HEADING_CELL_PX = 20
HEADING_DOT_RADIUS_PX = 7

# リザルト見出し項目: (ファイル名サフィックス, 日本語, 英語)。
# 日本語の文言は ResultScene の headlineText と一致させること。
HEADING_ITEMS: list[tuple[str, str, str]] = [
    ("gameover", "ゲームオーバー", "GAME OVER"),
    ("cleared", "クリア!", "CLEAR!"),
    ("win", "あなたの勝ち", "YOU WIN"),
    ("lose", "あなたの負け", "YOU LOSE"),
]


def load_font(size: int) -> ImageFont.FreeTypeFont:
    """指定フォントを読み込む。無ければ黙って代替せず失敗する。"""
    if not Path(FONT_PATH).is_file():
        raise SystemExit(f"フォントが見つからない: {FONT_PATH}")
    return ImageFont.truetype(FONT_PATH, size)


def render_dot_matrix(
    text: str,
    font_size: int,
    squash_y: float,
    cell_px: int,
    dot_radius_px: int,
) -> Image.Image:
    """LED ドットマトリクス風文字 (透明背景) を描く共通処理。

    ロゴとリザルト見出しが共有する: グリフマスクを縦スケールし、
    ドット格子へサンプリングして、セル平均輝度がしきい値を超えた
    セルを淡いシアン白ドットとして点灯させ、下にシアンのグローを敷く。
    """
    font = load_font(font_size)
    # グリフを単色マスクとして描く。
    probe = Image.new("L", (8, 8), 0)
    draw = ImageDraw.Draw(probe)
    bbox = draw.textbbox((0, 0), text, font=font)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    glyph = Image.new("L", (text_w, text_h), 0)
    ImageDraw.Draw(glyph).text(
        (-bbox[0], -bbox[1]), text, font=font, fill=255
    )
    # 縦スケール (ロゴは「広く・低い」プロポーションのため潰す)。
    squashed_h = max(1, round(text_h * squash_y))
    glyph = glyph.resize((text_w, squashed_h), Image.LANCZOS)

    cols = glyph.size[0] // cell_px
    rows = glyph.size[1] // cell_px
    if cols <= 0 or rows <= 0:
        raise SystemExit("ドット格子が小さすぎる")
    out_w = cols * cell_px
    out_h = rows * cell_px

    # 点灯セルを決める: セル内の平均輝度がしきい値を超えたら点灯。
    small = glyph.resize((cols, rows), Image.BOX)
    px = small.load()

    dots = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dots)
    for row in range(rows):
        for col in range(cols):
            if px[col, row] > LOGO_LIT_THRESHOLD:
                cx = col * cell_px + cell_px // 2
                cy = row * cell_px + cell_px // 2
                r = dot_radius_px
                dd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=LOGO_DOT_COLOR)

    # 柔らかいグロー: ドット層をシアンで染めたぼかしを下に敷く。
    glow = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    glow.paste(Image.new("RGBA", (out_w, out_h), LOGO_GLOW_COLOR), (0, 0), dots)
    glow = glow.filter(ImageFilter.GaussianBlur(LOGO_GLOW_BLUR_PX))
    out = Image.alpha_composite(glow, dots)
    return out


def render_logo() -> Image.Image:
    """LED ドットマトリクス風ロゴ (透明背景) を描く。"""
    return render_dot_matrix(
        LOGO_TEXT, LOGO_FONT_SIZE, LOGO_SQUASH_Y, LOGO_CELL_PX, LOGO_DOT_RADIUS_PX
    )


def render_heading(text: str) -> Image.Image:
    """リザルト見出し (Issue #208): ロゴと同じ LED ドットマトリクス
    方式だが、縦潰しなし・細かい格子で判読性を優先する。"""
    return render_dot_matrix(
        text, HEADING_FONT_SIZE, 1.0, HEADING_CELL_PX, HEADING_DOT_RADIUS_PX
    )


def render_menu_text(text: str) -> Image.Image:
    """太ゴシック白文字 + 柔らかいグロー (透明背景) を描く。"""
    font = load_font(MENU_FONT_SIZE)
    probe = Image.new("L", (8, 8), 0)
    draw = ImageDraw.Draw(probe)
    bbox = draw.textbbox((0, 0), text, font=font)
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    pad = MENU_PADDING_PX
    size = (text_w + pad * 2, text_h + pad * 2)
    origin = (pad - bbox[0], pad - bbox[1])

    # グロー層: 文字型をシアン白で描いてぼかす (2 回重ねて柔らかく濃く)。
    glow = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(glow).text(origin, text, font=font, fill=MENU_GLOW_COLOR)
    glow = glow.filter(ImageFilter.GaussianBlur(MENU_GLOW_BLUR_PX))
    out = Image.alpha_composite(Image.new("RGBA", size, (0, 0, 0, 0)), glow)
    out = Image.alpha_composite(out, glow)

    # 本体: 白文字。
    body = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(body).text(origin, text, font=font, fill=MENU_FILL_COLOR)
    out = Image.alpha_composite(out, body)
    return out


def main(argv: list[str]) -> int:
    if len(argv) > 2:
        print(__doc__)
        return 2
    if len(argv) == 2:
        out_dir = Path(argv[1])
    else:
        out_dir = Path(__file__).resolve().parent.parent / "src" / "assets"
    out_dir.mkdir(parents=True, exist_ok=True)

    logo = render_logo()
    logo_path = out_dir / "title-logo.png"
    logo.save(logo_path)
    print(f"title-logo.png: {logo.size[0]}x{logo.size[1]}")

    for suffix, ja, en in MENU_ITEMS:
        for lang, text in (("ja", ja), ("en", en)):
            img = render_menu_text(text)
            name = f"title-menu-{lang}-{suffix}.png"
            img.save(out_dir / name)
            print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")

    for suffix, ja, en in HEADING_ITEMS:
        for lang, text in (("ja", ja), ("en", en)):
            img = render_heading(text)
            name = f"result-heading-{lang}-{suffix}.png"
            img.save(out_dir / name)
            print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
