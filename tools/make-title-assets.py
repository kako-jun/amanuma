#!/usr/bin/env python3
"""タイトル画面再構成 (Issue #112 / #113) のアートワーク生成。

タイトル画面のロゴとメイン段メニュー行は、実行時 Text ではなく
生成済み PNG スプライトで表示する。本スクリプトがその PNG を
決定的に (乱数なし) 描き、`src/assets/` へ書き出す。

- ロゴ `title-logo.png`: "A-MA-NU-MA" を太字で大きく描き、縦に
  潰して「広く・低い」プロポーションにした上でドット格子へ
  サンプリングし、グリフに重なるセルを LED ドットとして点灯させる。
  色はほぼ純白に寄せたシアン白で、ドットの下にぼかしたコピー
  (グロー) を 2 回重ねて敷き、発光感を強める。さらにその下には
  ドット層のシルエットを黒くぼかして少し下へずらした
  ドロップシャドウを敷き、背景から文字を浮き立たせる (Issue #194
  のユーザー指示による。#112 の「強いドロップシャドウは付けない」
  という方針は本 Issue で置き換えられた)。シャドウ・グローが
  切れないよう、キャンバスには四周に余白 (LOGO_PADDING_PX) を取り、
  ドットフィールドはその内側に置く。背景は透明。
- メニュー `title-menu-{ja,en}-{continue,single,battle,problem,options,howto}.png`:
  太いゴシック体の白文字 + 柔らかいシアン白のグロー、背景は透明。
  言語ごとに 1 セット (日本語 6 点 / 英語 6 点)。`problem` は
  Issue #187 の問題開始行 (日本語「問題」/ 英語 "CHALLENGE"、#319 で
  PROBLEM から変更)。`howto` は Issue #365 のあそびかた入口行
  (日本語「あそびかた」/ 英語 "HOW TO PLAY")。
- 選択段「はじめる」`menu-setup-{ja,en}-start.png` (Issue #228):
  選択段の静的行もメイン段とそっくりにするため、同じ MENU スタイルで
  生成する (日本語「はじめる」/ 英語 "START")。
- リザルト操作行 `menu-result-{ja,en}-{retry,replay}.png`
  (Issue #228): リザルトの操作行もメイン段と同じ MENU スタイルで
  生成する (見出しのドットマトリクス方式とは別系統)。「タイトルへ」
  は Issue #235 で戻りナビゲーション級 (左上・BackButton の実行時
  テキスト) へ移ったため、リザルト行のアートワークには含めない。
- リザルト見出し `result-heading-en-{gameover,cleared,win,lose}.png`
  (Issue #208、英語のみは Issue #262): 状態見出し
  (GAME OVER / CLEAR / YOU WIN / YOU LOSE) は
  ボタンと誤認されないよう実行時 Text ではなく画像アートで出す。
  ロゴと同じ LED ドットマトリクス方式と #194 の仕上げ (黒い
  ドロップシャドウ + 強いグロー + 四周の余白) をそのまま流用するが、
  見出しはワードマークではないため縦潰しはせず、表示サイズ
  (高さ約 64px) でも判読できるようロゴより細かい格子で描く。
  Issue #262 以降、見出しは両 UI 言語とも英語のみ (英語 4 点)。
- 画面見出し `settings-heading-en.png` (Issue #257、英語のみは
  Issue #262): 設定画面のタイトル "SETTINGS" も、リザルト見出しと
  同じ見出し系統の画像アートで出すための専用アセット。
  リザルト見出し (`result-heading-*`) とは別系統の画面見出しで
  あることが分かるよう、ファイル名を分ける。描画は
  `render_heading` をそのまま使う (英語 1 点)。
- ポーズ見出し `pause-heading-en.png` (Issue #43、英語のみ):
  一時停止オーバーレイの "PAUSE" も、リザルト見出しと同じ見出し
  系統の画像アートで出すための専用アセット。状態見出しである
  ことが分かるよう、リザルト見出し (`result-heading-*`) や
  設定画面見出し (`settings-heading-*`) とはファイル名を分ける。
  描画は `render_heading` をそのまま使う (英語 1 点)。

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
# ロゴ色: 発光感を強めるため、ほぼ純白に寄せたシアン白 (Issue #194)。
LOGO_DOT_COLOR = (248, 253, 255, 255)
LOGO_GLOW_COLOR = (150, 225, 245, 255)
LOGO_GLOW_BLUR_PX = 16
# ドロップシャドウ (Issue #194): ドット層のシルエットを
# 黒で描き、ぼかして少し下 (+ 右へ僅か) へずらし、2 回重ねて
# 明るい背景の上でも芯が黒く残る濃さにする。
LOGO_SHADOW_COLOR = (0, 0, 0, 255)
LOGO_SHADOW_BLUR_PX = 10
LOGO_SHADOW_OFFSET_PX = (4, 10)
# キャンバス四周の余白 [px]。シャドウのずらし + ぼかしとグローの
# ハローが切れない幅に取る。ドットフィールドはキャンバスの
# (LOGO_PADDING_PX, LOGO_PADDING_PX) の位置に置かれる。
LOGO_PADDING_PX = 64

# メニュー描画パラメータ。
MENU_FONT_SIZE = 128
# グローを含めるための余白 [px]。
MENU_PADDING_PX = 48
MENU_FILL_COLOR = (255, 255, 255, 255)
MENU_GLOW_COLOR = (165, 232, 250, 255)
MENU_GLOW_BLUR_PX = 14

# メニュー項目: (ファイル名サフィックス, 日本語, 英語)。
# `howto` は Issue #365 のあそびかた入口行 (日本語「あそびかた」/
# 英語 "HOW TO PLAY")。メイン段の常設スタックには積まず、タイトル
# 画面でスタック先頭行の上に分離配置する独立行である。
MENU_ITEMS: list[tuple[str, str, str]] = [
    ("continue", "つづきから", "CONTINUE"),
    ("single", "シングル", "SINGLE"),
    ("battle", "バトル", "BATTLE"),
    ("problem", "問題", "CHALLENGE"),
    ("options", "設定", "SETTINGS"),
    ("howto", "あそびかた", "HOW TO PLAY"),
]

# 選択段の「はじめる」項目 (Issue #228)。選択段の行もタイトルメイン
# メニューとそっくりにするため、静的な「はじめる」は動的テキストでは
# なくメイン段と同じ MENU スタイルの画像で出す。ファイル名は
# `menu-setup-{ja,en}-start.png`。
SETUP_ITEMS: list[tuple[str, str, str]] = [
    ("start", "はじめる", "START"),
]

# リザルト操作行の項目 (Issue #228)。リザルトの操作行 (もう一度 /
# リプレイ再生) は状態見出しのドットマトリクス
# 方式ではなく、タイトルメインメニューと同じ MENU スタイルの画像で
# 出す (操作要素はメニュー文字の流儀、という Issue #228 の規則)。
# ファイル名は `menu-result-{ja,en}-{suffix}.png`。「タイトルへ」は
# Issue #235 で左上の BackButton (実行時テキスト) へ移ったため含めない。
# 棋譜行は Issue #343 で結果画面から撤去した (棋譜ダウンロードは
# リプレイ画面のテキスト行に一本化) ため含めない。
RESULT_ITEMS: list[tuple[str, str, str]] = [
    ("retry", "もう一度", "RETRY"),
    ("replay", "リプレイ再生", "REPLAY PLAYBACK"),
]

# リザルト見出し描画パラメータ (Issue #208)。ロゴと同じ LED
# ドットマトリクス方式・同じ色 / グロー / シャドウ (LOGO_* 定数) を
# 使うが、縦潰しなし・格子はロゴ (24px) より細かい 20px にして、
# 表示高さ約 64px へ縮小してもドットが判読できる密度にする。
# 余白はロゴと同じ幅を取り、シャドウ / ハローの逃げ場を揃える。
HEADING_FONT_SIZE = 256
HEADING_CELL_PX = 20
HEADING_DOT_RADIUS_PX = 7
HEADING_PADDING_PX = LOGO_PADDING_PX

# リザルト見出し項目: (ファイル名サフィックス, 英語文言)。
# Issue #262: 見出しは両 UI 言語とも英語のみ。
HEADING_ITEMS: list[tuple[str, str]] = [
    ("gameover", "GAME OVER"),
    ("cleared", "CLEAR"),
    ("win", "YOU WIN"),
    ("lose", "YOU LOSE"),
]

# 設定画面見出し項目 (Issue #257、英語のみは Issue #262):
# (言語サフィックス, 表示文言)。画面タイトルもリザルト見出しと
# 同じ見出し系統の画像アートで出すための専用アセットで、
# ファイル名は `settings-heading-en.png`
# (リザルト見出しの `result-heading-*` とは別系統)。
SETTINGS_HEADING_ITEMS: list[tuple[str, str]] = [
    ("en", "SETTINGS"),
]

# ポーズ見出し項目 (Issue #43、英語のみ): (言語サフィックス, 表示文言)。
# 一時停止オーバーレイの状態見出しもリザルト見出しと同じ見出し系統の
# 画像アートで出すための専用アセットで、ファイル名は
# `pause-heading-en.png` (リザルト見出しの `result-heading-*` や
# 設定画面見出しの `settings-heading-*` とは別系統)。
PAUSE_HEADING_ITEMS: list[tuple[str, str]] = [
    ("en", "PAUSE"),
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
    """LED ドットマトリクス風文字のドット層だけを描く共通処理。

    ロゴとリザルト見出しが共有する: グリフマスクを縦スケールし、
    ドット格子へサンプリングして、セル平均輝度がしきい値を超えた
    セルをドットとして点灯させる。仕上げ (シャドウ / グロー / 余白
    付きキャンバスへの合成) は composite_dot_lettering が担う。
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
    return dots


def composite_dot_lettering(dots: Image.Image, pad: int) -> Image.Image:
    """ドット層を、黒いドロップシャドウ + 強いグローの上に合成する。

    Issue #194 のロゴの仕上げそのもの: ドットフィールド + 四周の
    余白 (シャドウ / ハローの逃げ場) のキャンバスに、最下層へ
    ドット層のシルエットを黒くぼかして少し下へずらしたシャドウを
    2 回、次にドット層をシアンで染めたぼかしのグローを 2 回重ね、
    最後にドット層本体をフィールド原点 (pad, pad) へ重ねる。
    """
    out_w, out_h = dots.size
    canvas_size = (out_w + pad * 2, out_h + pad * 2)
    out = Image.new("RGBA", canvas_size, (0, 0, 0, 0))

    # ドロップシャドウ (最下層): ドット層のシルエットを黒で描き、
    # ぼかして少し下へずらす。2 回重ねて芯の濃さを保つ。
    shadow = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    shadow.paste(
        Image.new("RGBA", (out_w, out_h), LOGO_SHADOW_COLOR),
        (pad + LOGO_SHADOW_OFFSET_PX[0], pad + LOGO_SHADOW_OFFSET_PX[1]),
        dots,
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(LOGO_SHADOW_BLUR_PX))
    out = Image.alpha_composite(out, shadow)
    out = Image.alpha_composite(out, shadow)

    # 強いグロー: ドット層をシアンで染めたぼかしを 2 回重ねて敷く
    # (メニューと同じ流儀)。ドット同士が溶けて面にならないよう、
    # ぼかしはドット半径・セルピッチに対して控えめに保つ。
    glow = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    glow.paste(Image.new("RGBA", (out_w, out_h), LOGO_GLOW_COLOR), (pad, pad), dots)
    glow = glow.filter(ImageFilter.GaussianBlur(LOGO_GLOW_BLUR_PX))
    out = Image.alpha_composite(out, glow)
    out = Image.alpha_composite(out, glow)

    # 本体: ドット層をフィールド原点へ重ねる。
    out.alpha_composite(dots, (pad, pad))
    return out


def render_logo() -> Image.Image:
    """LED ドットマトリクス風ロゴ (透明背景) を描く。"""
    dots = render_dot_matrix(
        LOGO_TEXT, LOGO_FONT_SIZE, LOGO_SQUASH_Y, LOGO_CELL_PX, LOGO_DOT_RADIUS_PX
    )
    return composite_dot_lettering(dots, LOGO_PADDING_PX)


def render_heading(text: str) -> Image.Image:
    """見出し (Issue #208、設定画面見出しは Issue #257): ロゴと同じ
    LED ドットマトリクス方式と #194 の仕上げ (シャドウ + 強いグロー)
    だが、縦潰しなし・細かい格子で判読性を優先する。"""
    dots = render_dot_matrix(
        text, HEADING_FONT_SIZE, 1.0, HEADING_CELL_PX, HEADING_DOT_RADIUS_PX
    )
    return composite_dot_lettering(dots, HEADING_PADDING_PX)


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

    for suffix, text in HEADING_ITEMS:
        img = render_heading(text)
        name = f"result-heading-en-{suffix}.png"
        img.save(out_dir / name)
        print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")

    for lang, text in SETTINGS_HEADING_ITEMS:
        img = render_heading(text)
        name = f"settings-heading-{lang}.png"
        img.save(out_dir / name)
        print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")

    for lang, text in PAUSE_HEADING_ITEMS:
        img = render_heading(text)
        name = f"pause-heading-{lang}.png"
        img.save(out_dir / name)
        print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")

    for suffix, ja, en in SETUP_ITEMS:
        for lang, text in (("ja", ja), ("en", en)):
            img = render_menu_text(text)
            name = f"menu-setup-{lang}-{suffix}.png"
            img.save(out_dir / name)
            print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")

    for suffix, ja, en in RESULT_ITEMS:
        for lang, text in (("ja", ja), ("en", en)):
            img = render_menu_text(text)
            name = f"menu-result-{lang}-{suffix}.png"
            img.save(out_dir / name)
            print(f"{name}: {img.size[0]}x{img.size[1]} text={text}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
