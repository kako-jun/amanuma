/**
 * クリック可能なテキストの共有スタイル (Issue #198)。
 *
 * 基準はタイトル画面メイン段のメニュー画像アセット
 * (`tools/make-title-assets.py` が生成する `title-menu-*.png`):
 * - フォント: Noto Sans CJK Bold (生成スクリプトの
 *   `NotoSansCJK-Bold.ttc`)。実行時テキストでは同じ太ゴシックの
 *   印象になるよう、'Noto Sans CJK JP' を先頭に和文太ゴシックの
 *   フォールバックを連ね、weight 700 で描く。
 * - 塗り: 純白 (255, 255, 255) = `UI_TEXT_PRIMARY`。
 * - グロー: 淡いシアン白 (165, 232, 250) = 0xa5e8fa。アセットは
 *   128px フォントに blur 14px のグローを敷くので、比率は
 *   14 / 128 ≒ 0.11。実行時テキストでも blur = fontSize × 0.11
 *   とし、サイズが変わっても印象が比例して保たれるようにする。
 *   通常時もグローは常駐し (アセットは常時光っている)、hover で
 *   alpha と blur を強める。
 * - letterSpacing: 0 (自然な字間)。アセットは PIL の既定字間
 *   (追加のトラッキングなし) で描かれており、従来の行が使っていた
 *   6px は 20px フォントでは 0.3em にもなる広さで、アセットの
 *   印象とは別物だった。メニュー画像の印象に揃えることが目的なので、
 *   字間は足さない (旧 letterSpacing 分の光学補正 x オフセットも
 *   各利用側で廃止した)。
 *
 * サイズについて (Issue #228 で改定): かつては「サイズだけは利用側
 * ごとに変えてよい唯一の可変要素」としていたが、ユーザーの指示
 * (「文字が全然タイトルメニューのサイズと違うままだ」「押したあとの
 * メニューもタイトルメニューとそっくりでいい」) により、操作要素の
 * 文字サイズもタイトルメインメニューと同一に固定する。サイズの正本は
 * {@link OPERABLE_FONT_SIZE_PX} であり、「場所が無いから小さくする」
 * ことはしない (収まらない面は縮小せず、その旨を報告する)。
 * それ以外 (書体・ウェイト・色・グロー) も全てここで固定する。
 *
 * Issue #252 で、この原則に対するスコープ例外が 4 面だけ認められた:
 * 実測で実際に邪魔になる (画面外へ切れる / 盤面セルへ被る) ことが
 * 確認された面に限り、ユーザーの新ルール (「邪魔なくらいはみ出さ
 * なかったらそのままでもいいし、その時だけ文字ちっちゃくして
 * 重ならんくすればそれでいい」) に基づき、その面・その向きだけを
 * 必要最小限に縮小する (タイトル選択段 portrait 36px / 設定の言語行
 * portrait 34px / 対戦リプレイの操作行 (一時停止・再生 26px /
 * 棋譜 45px / 前へ・次へ 41px、Issue #317 の波及修正で全行化、
 * 動画 20px は Issue #345 で 35px として追加し Issue #352 で再導出) /
 * ゲームモードの問題パネルボタン 35px・12px)。例外の正本は DESIGN.md §3 の表と
 * 各利用側の定数コメントであり、本定数自体は変えない。
 * 新しいクリック可能テキストを足すときは、ローカルにスタイルを
 * 書かず必ず本モジュールの factory を使うこと (DESIGN.md §3)。
 *
 * 唯一の例外は戻りナビゲーション級 (「もどる」「タイトルへ」、
 * BackButton 系): 全画面共通の例外として左上に置く要素であり、
 * サイズも BackButton の 20px のまま据え置く (ユーザーの
 * 「もどる以外すべて」指示の内側。Issue #235 で「タイトルへ」も
 * 同じ級として左上・BackButton 扱いになった)。
 */
import { TextStyle, type TextStyleOptions } from 'pixi.js'
import { UI_TEXT_PRIMARY } from '../constants/colors'

/** メニュー画像アセットと同じ太ゴシックのフォントスタック。 */
export const CLICKABLE_FONT_FAMILY =
  "'Noto Sans CJK JP', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Yu Gothic', sans-serif"

/** メニュー画像アセットのウェイト (Bold)。 */
export const CLICKABLE_FONT_WEIGHT = '700'

/** メニュー画像アセットの塗り (純白)。 */
export const CLICKABLE_FILL = UI_TEXT_PRIMARY

/** メニュー画像アセットのグロー色 (淡いシアン白, 165/232/250)。 */
export const CLICKABLE_GLOW_COLOR = 0xa5e8fa

/** グロー blur の対フォントサイズ比 (アセット: 14px / 128px)。 */
export const CLICKABLE_GLOW_BLUR_RATIO = 14 / 128

/** 通常時グローの alpha (アセットの常駐グローに相当)。 */
export const CLICKABLE_GLOW_ALPHA = 0.6

/** hover 時グローの alpha (通常時より強める)。 */
export const CLICKABLE_HOVER_GLOW_ALPHA = 0.95

/** hover 時は blur も通常時の倍に強める。 */
export const CLICKABLE_HOVER_GLOW_BLUR_RATIO = CLICKABLE_GLOW_BLUR_RATIO * 2

/** 字間はアセットと同じ自然な字間 (追加トラッキングなし)。 */
export const CLICKABLE_LETTER_SPACING = 0

/**
 * 操作要素の文字サイズ [px] (Issue #228)。
 *
 * 導出: 本番ビルドのタイトル画面スクリーンショット (viewport
 * 820×700、canvas 表示 820 CSS px = 論理 800px の 1.025 倍) で
 * メインメニュー画像行のグリフ芯 (白 >200 の帯) を実測すると
 * 48–50 screenshot px = 論理 47–49px。アセット側の実測
 * (title-menu-ja-single.png: グリフ芯 122px / キャンバス高 220px を
 * 表示高 88px へ縮小 → 48.8px) とも一致する。Noto Sans CJK Bold の
 * グリフ芯高はフォントサイズの約 0.95 倍であるため、動的テキストで
 * 同じ字面になるフォントサイズは 50px とする。以後、操作要素の
 * 動的テキストはすべてこのサイズで描く (面ごとに変えない)。
 */
export const OPERABLE_FONT_SIZE_PX = 50

type ClickableStyleOptions = Pick<TextStyleOptions, 'align'>

/** 通常時の共有スタイルを fontSize ごとに作る。 */
export function clickableTextStyle(
  fontSize: number,
  opts: ClickableStyleOptions = {}
): TextStyle {
  return new TextStyle({
    fontFamily: CLICKABLE_FONT_FAMILY,
    fontSize,
    fontWeight: CLICKABLE_FONT_WEIGHT,
    fill: CLICKABLE_FILL,
    align: opts.align ?? 'center',
    letterSpacing: CLICKABLE_LETTER_SPACING,
    dropShadow: {
      color: CLICKABLE_GLOW_COLOR,
      alpha: CLICKABLE_GLOW_ALPHA,
      blur: fontSize * CLICKABLE_GLOW_BLUR_RATIO,
      angle: 0,
      distance: 0,
    },
  })
}

/** hover 時の共有スタイル (グロー強化版)。塗りは通常時と同じ純白。 */
export function clickableHoverTextStyle(
  fontSize: number,
  opts: ClickableStyleOptions = {}
): TextStyle {
  return new TextStyle({
    fontFamily: CLICKABLE_FONT_FAMILY,
    fontSize,
    fontWeight: CLICKABLE_FONT_WEIGHT,
    fill: CLICKABLE_FILL,
    align: opts.align ?? 'center',
    letterSpacing: CLICKABLE_LETTER_SPACING,
    dropShadow: {
      color: CLICKABLE_GLOW_COLOR,
      alpha: CLICKABLE_HOVER_GLOW_ALPHA,
      blur: fontSize * CLICKABLE_HOVER_GLOW_BLUR_RATIO,
      angle: 0,
      distance: 0,
    },
  })
}
