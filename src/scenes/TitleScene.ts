/**
 * タイトル画面 (Issue #21、Issue #112 / #113 で再構成)。
 *
 * Issue #112 の方針 (承認済み合成図):
 * - 背景はタイトル専用プレート (title-room.jpg、水彩の実験室と
 *   雨の窓) を全面 (full-bleed) に敷く。ゲーム盤面・設定画面の
 *   背景 (env-room.jpg) は変えない。Issue #111 で横長ビューでは
 *   横長プレート (title-room-wide.jpg) へ切り替える (縦長プレートの
 *   cover 切り出しで構図が欠けるため)。切り替えは applyLayout が
 *   レイアウトの向き (titleLayout の mode) で行う。
 * - ロゴは生成画像 1 点: LED ドットマトリクスの「A-MA-NU-MA」を
 *   左上に浮かせるオーバーレイ (看板は付けない)。言語によらず同一。
 *   旧来のテキストロゴ組 (「アマヌマ」キャップ + `amanuma`
 *   ワードマーク + 水面ラインと泡の輪) は廃止した。
 * - 中央のヒーロービーカーは廃止した (Issue #113)。盤面側の
 *   ビーカー演出には触れない。
 * - メイン段のメニューは生成画像の行 (大きな太字 + 柔らかい
 *   グロー) を右下に積み、右端で揃える。常設行は シングル /
 *   バトル / 問題 / 設定 の 4 行で、「終了」行は無い (ブラウザでは閉じる
 *   意味を持たないため Issue #112 で廃止)。
 * - hover / 選択フィードバック: 画像行は色味を淡いシアンへ
 *   寄せる tint 変化 + 下線グラフィックで応答する (旧テキスト行の
 *   グロー + 下線に相当する見え方として選んだ)。キーボードは
 *   従来通りカーソルを持たず、キーが直接アクションを発火する
 *   ため、このフィードバックはポインタ hover 専用である。
 * - 選択段 (モード / 難易度 / はじめる) は動的な値を
 *   含むため従来通りの素テキスト行のまま (Issue #108)。「もどる」は
 *   Issue #224 で行スタックから外れた左上の独立要素である
 *   (下記「配置」参照)。ただし
 *   Issue #201 で「はじめる」だけは行群から切り離す: 直前に追加
 *   間隔 (layout.ts の SETUP_START_GAP_PX) が入り、常時淡いシアン +
 *   グローの専用スタイル (menuStartStyle) を持つ。同 Issue で
 *   モード / 難易度行は中央寄せをやめた (当初は左端固定; Issue #272
 *   で右端固定へ改定した。詳細は下記のアンカー定数の注記参照)。
 * - 問題段 (Issue #187): メイン段の「問題」行は問題開始の入口で、
 *   問題 URL を開く外部経路のゲーム内版である。選ぶと問題段へ進み、
 *   問題パネル (DOM) が問題開始エディタ (指定フィールドと JSON は
 *   1 つの問題指定の 2 つのビューで、「はじめる」で開始する) を
 *   問題段の間だけ表示する。メイン段・選択段では
 *   問題フォームは出ない。問題開始は問題指定がセッションを完全に
 *   決めるため、選択段のモード / 難易度は問題開始には適用されない。
 *   シードだけの指定も、他を既定のままにした問題開始としてこの
 *   入口で賄う (シード開始という特別な機能は無い)。
 * - 問題の人数 (Issue #223): 問題はシングル専用ではない。問題段は
 *   サブフェーズを持ち、まず players フェーズで人数 (シングル /
 *   バトル) を通常プレイと同じ一級の選択として選ぶ (メイン段と
 *   同じ生成画像を右下に再利用)。人数が決まってから form フェーズ
 *   でフォーム (DOM パネル) を出す。フォームに人数の入力欄は無く、
 *   選択した人数は読み取り専用の行で表示されるだけである。
 * - 配置 (Issue #224): 選択段の行 (モード / 難易度 / はじめる) は
 *   右下へ移し、「もどる」は選択段・問題段とも行スタックから外して
 *   左上の独立要素にした (ロゴの下、BackButton と同じ扱い)。
 *
 * メニュー画像の言語: `src/lib/language.ts` の言語設定
 * (`amanuma:lang`、既定 'ja') で ja / en の画像セットを切り替える。
 * 選択段のテキスト行も Issue #203 で辞書 (`src/lib/i18n.ts`) 経由の
 * ローカライズ対象になった。言語は構築時に
 * 読むが、全シーンは起動時に 1 度だけ構築され再利用されるため、
 * 設定画面 (Issue #183) で変更した場合はタイトルへ戻る際に
 * main.ts が `refreshLanguage` を呼び、画像セットを差し替える
 * (リロードなしで同一セッション内に反映される)。
 *
 * キーボード操作: メイン段は 1 / 2 / 3 / 4 / C / Enter
 * (1 / 2 / Enter は Issue #108 で即開始ではなく選択段へ進む)。
 * 選択段では 1 = モード循環、2 = 難易度循環、Enter = はじめる、
 * Esc = メイン段へもどる。メイン段の番号は行順そのもの:
 * 1 = シングル、2 = バトル、3 = 問題 (Issue #187 で追加)、
 * 4 = 設定 (Issue #85 の「設定」は 3 から 4 へ移動)。問題段では
 * players フェーズで 1 = シングル、2 = バトル、Esc = メイン段へ
 * もどる。form フェーズでは Esc = 人数を選び直す players フェーズへ
 * もどる (フォーム入力中は KeyboardManager 側でゲームキー化しない)。
 *
 * 「つづきから」(Issue #133): 再開可能なセーブがあるときだけ、
 * メイン段の先頭 (「シングル」の 1 行上) に同じ画像行として
 * 現れる。起動時の自動復元は廃止され、再開はこの行の明示的な選択
 * (タップ / C キー) でのみ行う。セーブが無ければ行自体を出さない。
 *
 * 「あそびかた」(Issue #365): あそびかた画面への入口行。常設
 * スタックには積まず、スタック先頭行 (セーブがあるときは
 * 「つづきから」、無いときは「シングル」) の 1.5 ピッチ上に
 * 分離配置する独立した画像行で、メイン段でのみ出す。BEST 読み出し
 * のアンカー (先頭行のすぐ上) は従来通り変えない。
 */
import {
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  Texture,
  type TextStyle,
} from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { UI_BG, UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'
import {
  CLICKABLE_FONT_FAMILY,
  CLICKABLE_GLOW_COLOR,
  clickableHoverTextStyle,
  clickableTextStyle,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import {
  getSetupStartTexture,
  getTitleLogoTexture,
  getTitleMenuTexture,
  getTitleRoomTexture,
  setupStartInkShiftPx,
  titleMenuInkShiftPx,
  type TitleMenuKind,
} from '../assets/plates'
import { getLanguage, type Language } from '../lib/language'
import { STRINGS, t, type StringKey } from '../lib/i18n'
import type { SoundManager } from '../audio/SoundManager'
import type { GameDifficulty, GameMode } from '../types/GameState'
import {
  BACK_BUTTON_HIT_WIDTH_PX,
  BACK_BUTTON_ROW_HEIGHT_PX,
  TITLE_BEST_GLYPH_HEIGHT_PX,
  TITLE_BEST_LABEL_GAP_PX,
  VIEW_H,
  VIEW_W,
  coverScaleForView,
  setupRowCenterY,
  titleBackPosition,
  titleBestReadoutPosition,
  titleHowtoRowCenterY,
  titleLayout,
  titleLogoSpritePlacement,
  titleMenuImageScale,
  type TitleLayout,
} from './layout'
import { NixieGlyphRow, type NixieTextureSet } from './NixieScoreDisplay'
import {
  SCORE_DIGIT_COUNT,
  formatScoreDigits,
  nixieFlickerAt,
  nixieRowWidthPx,
} from '../game/scoreDisplay'
import { getHighScore } from '../persistence/highScore'
import {
  getNixieColonTexture,
  getNixieDigitTextures,
  getNixieDotTexture,
  getNixiePlusTexture,
} from '../assets/nixie'

export type TitleAction =
  | 'single'
  | 'battle'
  | 'problem'
  | 'options'
  | 'continue'
  | 'howto'

/** タイトル画面の段 (Issue #108 / #187)。 */
export type TitleStage = 'main' | 'setup' | 'problem'

/**
 * 問題段のサブフェーズ (Issue #223)。
 * 'players' = 人数 (シングル / バトル) を一級の選択として選ぶ段、
 * 'form' = 人数が確定した後の問題開始フォーム (DOM パネル) の段。
 */
export type ProblemPhase = 'players' | 'form'

/** 問題の人数選択 (Issue #223)。 */
export type ProblemPlayers = 'single' | 'battle'

/**
 * ラン設定 (Issue #108)。モードと難易度は直交する 2 軸で、
 * タイトル画面の選択段で別々に選ぶ。
 */
export interface RunSelection {
  mode: GameMode
  difficulty: GameDifficulty
}

/** ゲーム開始通知 (モード/難易度選択つき、Issue #108)。 */
export type TitleStartHandler = (
  kind: 'single' | 'battle',
  selection: RunSelection
) => void

/** 「つづきから」選択通知 (Issue #133)。再開する state 自体は保持側 (main) が持つ。 */
export type TitleContinueHandler = () => void

/**
 * モードの表示名 (Issue #108、Issue #148 で 2 択に整理)。
 * 正本は辞書 (`src/lib/i18n.ts`、Issue #203) の ja 値であり、
 * ここは互換のためにその値を再輸出するだけである。
 */
export const GAME_MODE_LABELS: Record<GameMode, string> = {
  timeAttack: STRINGS.ja.modeTimeAttack,
  scoreAttack: STRINGS.ja.modeScoreAttack,
}

/** 難易度の表示名 (Issue #53 の分類表示と同じ語)。正本は辞書の ja 値。 */
export const GAME_DIFFICULTY_LABELS: Record<GameDifficulty, string> = {
  easy: STRINGS.ja.difficultyEasy,
  normal: STRINGS.ja.difficultyNormal,
  hard: STRINGS.ja.difficultyHard,
}

/** 難易度 → 辞書キーの対応 (Issue #203)。 */
const DIFFICULTY_STRING_KEYS: Record<GameDifficulty, StringKey> = {
  easy: 'difficultyEasy',
  normal: 'difficultyNormal',
  hard: 'difficultyHard',
}

/**
 * メイン段メニュー画像のラベル (Issue #112)。表示そのものは
 * 言語別 PNG が担い、このラベルは項目の同定 (テスト・観測用) に使う。
 * テクスチャ欠落時はスプライトを隠すだけで、テキストによる
 * フォールバック表示はしない (DESIGN.md)。
 */
export const TITLE_MENU_LABELS: Record<
  Language,
  Record<TitleMenuKind, string>
> = {
  ja: {
    continue: 'つづきから',
    single: 'シングル',
    battle: 'バトル',
    problem: '問題',
    options: '設定',
    howto: 'あそびかた',
  },
  en: {
    continue: 'CONTINUE',
    single: 'SINGLE',
    battle: 'BATTLE',
    problem: 'CHALLENGE',
    options: 'SETTINGS',
    howto: 'HOW TO PLAY',
  },
}

const GAME_MODE_ORDER: readonly GameMode[] = ['timeAttack', 'scoreAttack']
const GAME_DIFFICULTY_ORDER: readonly GameDifficulty[] = [
  'easy',
  'normal',
  'hard',
]

interface MenuEntry {
  action: TitleAction
  label: string
  /** 行のルート (配置・タップ判定・表示切替はこのノードが担う)。 */
  node: Container
  /** 選択段のテキスト行 (メイン段の画像行では null)。 */
  text: Text | null
  /** メイン段の画像行 (選択段では null)。 */
  sprite: Sprite | null
  hitArea: Rectangle
  centerY: number
  hovered: boolean
  /** 下線の幅計算に使う表示幅 [px] (画像行は表示幅、テキスト行は未使用)。 */
  displayWidth: number
  /**
   * 下線の縦位置計算に使う表示高さ [px] (画像行は scale 適用後の
   * 実表示高さ、テキスト行は未使用)。fit cap 非発動の行では
   * layout.menuImageHeight と等しく、cap で縮小した行ではそれより
   * 小さい (Issue #319 レビュー追随: 下線の y も幅と対で実表示へ追随)。
   */
  displayHeight: number
  /** 選択段の行の役割 (Issue #108)。メイン段の行では undefined。 */
  setupRole?: 'mode' | 'difficulty' | 'start' | 'back'
  /**
   * 画像行の右端がノード原点からどれだけ右にあるか [px] (Issue #228)。
   * メイン段の画像行はノード原点 = 右端のため 0。「はじめる」画像行は
   * ノード原点が行バンド中心のため、バンド半幅ぶん右が右端になる。
   */
  spriteRightOffsetPx?: number
  /** タップ時の個別ハンドラ (選択段の行用)。あれば action より優先。 */
  onTap?: () => void
}

// 選択段の行スタイルは clickableStyle.ts の共有スタイル (Issue #198:
// メイン段メニュー画像と同じ書体・白・シアングロー。サイズは
// Issue #228 でメイン段と同一の OPERABLE_FONT_SIZE_PX に統一した)。
const menuBaseStyle = clickableTextStyle(OPERABLE_FONT_SIZE_PX)
const menuHoverStyle = clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX)
/**
 * 「はじめる」行専用の常時スタイル (Issue #201)。
 *
 * 共有スタイルをそのまま使い、塗りだけを共有グローの色
 * (淡いシアン `CLICKABLE_GLOW_COLOR`) に変えたもの。書体・
 * ウェイト・字間・グローは他の行と同一である。
 */
const menuStartStyle = clickableTextStyle(OPERABLE_FONT_SIZE_PX)
menuStartStyle.fill = CLICKABLE_GLOW_COLOR

/**
 * 「もどる」行専用のスタイル対 (Issue #228 修正)。
 *
 * 「もどる」はユーザーの例外指定で BackButton 扱い (20px、左上) の
 * まま据え置くため、選択段・問題段の back 行は 50px の共有対では
 * なく本対を使う (OptionsScene の backRowBaseStyle /
 * backRowHoverStyle と同じ流儀)。
 */
const menuBackBaseStyle = clickableTextStyle(20)
const menuBackHoverStyle = clickableHoverTextStyle(20)

/**
 * モード / 難易度行のアンカー (Issue #272 で Issue #201 を改定)。
 *
 * Issue #201 以来、モード / 難易度行は「値の語が変わっても左端が
 * 動かない」よう左端固定 (anchor.x = 0、バンド左端 + 40px) だった。
 * 和文では値の語の幅がほぼ均一 (モード行 549.0 / 550.0px) なため
 * 左端固定でも右端はほぼ揃って見えたが、英語では値の語の幅が
 * 大きく違う (MODE: TIME ATTACK 494.7px / SCORE ATTACK 538.9px、
 * DIFFICULTY: EASY 425.7px / NORMAL 517.3px / HARD 443.3px) ため、
 * 右端が最大 154px もマージンから引っ込み「右下メニューが右寄せに
 * なっていない」と読めた (Issue #272 のユーザー指摘)。そのため
 * 本 Issue で右端固定 (anchor (1, 0.5)、x = +バンド半幅 =
 * 「はじめる」行と同じ配置) へ改定する: 値の語が変わると左端
 * (接頭辞の位置) は動くが、右端は setupRightX の線で常に揃う。
 * Issue #201 の「接頭辞・値の左端は動かない」不変条件は本改定で
 * 廃止する (DESIGN.md §3 に記録)。
 */

/**
 * portrait 選択段のモード / 難易度行の文字サイズ [px] (Issue #252)。
 *
 * Issue #228 の報告事項だった portrait (幅 420px) での左端はみ出しは、
 * 実測で画面外へ切れる (接頭辞が読めない) ことが確認されたため、
 * ユーザーの新ルール (「邪魔なくらいはみ出さなかったらそのままでも
 * いいし、その時だけ文字ちっちゃくして重ならんくすればそれでいい」)
 * に基づき、portrait のこの 2 行だけをスコープ例外として縮小する
 * (DESIGN.md §3)。landscape は 50px のまま変えない。
 *
 * 導出 (Noto Sans CJK Bold の実測幅、フォントメトリクス基準):
 * 最長ラベルは ja「モード：スコアアタック」= 11 字で 50px 時
 * 550.0px (1 字 = 1em)、en「MODE: SCORE ATTACK」は 50px 時
 * 538.9px。portrait で使える幅は、右端 setupRightX = 202 (中心原点)
 * から左マージン 8px (左端 −202) までの 404px であり、550.0 ×
 * (36/50) = 396.0px ≤ 404px、37px では 407.0px > 404px となるため、
 * 収まる最大の整数サイズは 36px (en でも 388.0px で収まる)。
 * 難易度行の最長は ja「難易度：むずかしい」(450.0px @50px → 324.0px)
 * / en「DIFFICULTY: NORMAL」(517.3px → 372.4px) で、同じ 36px で
 * 収まるため 2 行とも同サイズに揃える。Issue #272 で右端固定に
 * 改定した後も、収まる条件 (ラベル幅 ≤ 404px) と本サイズは
 * そのまま成り立つ (右端固定では左端 = 202 − ラベル幅 であり、
 * 最長でも −194 で画面内マージン −202 の内側に収まる)。
 */
const SETUP_LABEL_PORTRAIT_FONT_SIZE_PX = 36

/** portrait 選択段のモード / 難易度行専用のスタイル対 (Issue #252)。 */
const menuPortraitBaseStyle = clickableTextStyle(
  SETUP_LABEL_PORTRAIT_FONT_SIZE_PX
)
const menuPortraitHoverStyle = clickableHoverTextStyle(
  SETUP_LABEL_PORTRAIT_FONT_SIZE_PX
)

/**
 * 選択段の行バンド幅 [px] (タップ判定の幅)。
 *
 * 行バンドの右端は `layout.setupRightX` に揃い、ノード原点はバンド
 * 中心に置く。「はじめる」の右寄せオフセット・判定矩形の左端・
 * `applyLayout` のノード x はすべてこの幅 (とその半幅) から導く
 * ことで、3 箇所の暗黙の連動を 1 定数に集約する (Issue #226 レビュー)。
 * Issue #228 で文字サイズが 50px になったため、最長ラベル
 * (≈550px) + 余白が収まる 620px へ広げた。
 */
const SETUP_ROW_BAND_WIDTH_PX = 620
/** 行バンドの半幅 [px] (ノード原点 = バンド中心からのオフセット)。 */
const SETUP_ROW_BAND_HALF_WIDTH_PX = SETUP_ROW_BAND_WIDTH_PX / 2

/** 画像行の通常時 tint (等倍 = 画像そのまま)。 */
const MENU_TINT_NORMAL = 0xffffff
/** 画像行の hover 時 tint: 淡いシアンへ寄せる (ヘッダコメント参照)。 */
const MENU_TINT_HOVER = 0x9fe6ff

export class TitleScene extends Container {
  private readonly entries: MenuEntry[] = []
  /** モード/難易度選択段の行 (Issue #108)。メイン段と表示を切り替える。 */
  private readonly setupEntries: MenuEntry[] = []
  /** 問題段の行 (Issue #187): 「もどる」だけを持つ (フォーム本体は DOM パネル)。 */
  private readonly problemEntries: MenuEntry[] = []
  /**
   * 問題段 players フェーズの人数行 (Issue #223)。
   * メイン段と同じ生成画像アセット (single / battle) を同じ寸法・
   * アンカーで再利用する画像行。
   */
  private readonly problemPlayerEntries: MenuEntry[] = []
  /** 問題段のサブフェーズ (Issue #223)。問題段を開くたび 'players' から始める。 */
  private problemPhase: ProblemPhase = 'players'
  /** 問題段で選択した人数 (Issue #223)。フォーム開始はこの値で決まる。 */
  private problemPlayers: ProblemPlayers = 'single'
  private readonly onSelect: (action: TitleAction) => void
  private readonly onStartGame: TitleStartHandler | null
  private readonly onContinue: TitleContinueHandler | null
  private readonly onStageChange: (() => void) | null
  private readonly soundManager: SoundManager | null
  /**
   * メニュー画像の言語 (構築時に言語設定から決める、Issue #112)。
   * 設定画面での変更は `refreshLanguage` が差し替える (Issue #183)。
   */
  private language: Language = getLanguage()
  /**
   * 「つづきから」行 (Issue #133)。メイン段・選択段とは独立に持ち、
   * 再開可能なセーブがあるときだけメイン段に表示する。
   * 行の有無は `setContinueAvailable` で切り替える (state 自体は持たない)。
   */
  private continueEntry: MenuEntry | null = null
  private continueAvailable = false
  /**
   * 「あそびかた」入口行 (Issue #365)。メイン段の常設スタックとは
   * 独立した画像行で、スタック先頭行 (セーブがあるときは
   * 「つづきから」、無いときは「シングル」) の 1.5 ピッチ上に
   * 分離配置する (配置は layout.ts の `titleHowtoRowCenterY`)。
   * メイン段でのみ表示する。
   */
  private howtoEntry: MenuEntry | null = null
  /**
   * 現在の段 (Issue #108 / #187): 'main' = シングル/バトル/問題/設定、
   * 'setup' = モード/難易度選択、'problem' = 問題開始 (フォームは
   * DOM パネル)。シングル/バトルを選ぶと即開始せず選択段へ進み、
   * 「はじめる」で初めて開始する。
   */
  private stage: TitleStage = 'main'
  /** 選択段で開始待ちの種別 (シングル / バトル)。 */
  private pendingKind: 'single' | 'battle' = 'single'
  /** 現在のラン設定 (Issue #108)。既定は タイムアタック / やさしい (Issue #148)。 */
  private selection: RunSelection = { mode: 'timeAttack', difficulty: 'easy' }
  private readonly underline: Graphics
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: TitleLayout = titleLayout(VIEW_W, VIEW_H)
  /**
   * 現在のレイアウトが portrait か (Issue #252)。
   * 選択段のモード / 難易度行のスコープ例外 (縮小スタイル) の
   * 適用判定に使う。`applyLayout` がレイアウトのたびに更新する。
   */
  private setupPortrait = false
  private bgSprite: Sprite | null = null
  private grade: Graphics | null = null
  private logoSprite: Sprite | null = null
  /**
   * BEST 読み出し (Issue #45、Issue #307 で移設): メイン段でのみ、
   * 右下メニュースタックの先頭行のすぐ上に出すハイスコアの
   * 読み出し (ラベル `BEST` + ニキシー管 6 桁)。記録はシングルの
   * スコアアタックだけのものであるため、ユーザーの指示
   * 「ならスコアはシングルのすぐ上に出すべき」により「シングル」
   * 行に付けて置く (セーブがあるときは先頭行の「つづきから」の
   * すぐ上)。記録が無い (0) ときとメイン段以外では出さない。
   * 値の再読込は {@link refreshBestReadout} が担う。
   */
  private readonly bestContainer = new Container()
  private readonly bestLabel: Text
  /** ニキシー管の数字列。アートワークが揃わない環境では null (フォールバック側を使う)。 */
  private readonly bestRow: NixieGlyphRow | null
  /** アートワーク欠落時の数字フォールバック (装飾レイヤーの契約)。 */
  private readonly bestFallback: Text | null
  /** 最後に読み直したハイスコア (観測用)。 */
  private bestScore = 0
  /** 現在表示している数字文字列 (観測用)。 */
  private bestDigits = ''
  /** BEST 数字列の明滅の評価に使う蓄積時計 [ms] (`update` で進める)。 */
  private bestNowMs = 0
  /**
   * BEST ラベルの実幅 [px]。ラベルは英語固定で不変のため生成時に
   * 1 度だけ計測して保持する (applyLayout のたびに Text を計測
   * し直すと Canvas 計測の副作用がレイアウト適用へ漏れるため)。
   * 計測できない環境では、ラベルのスタイル定数から導いた概算幅
   * (約 45.8px、導出はコンストラクタ側のコメント参照) を使う。
   */
  private readonly bestLabelWidth: number
  /**
   * BEST 数字列の幅 [px] の保持値。数字列は formatScoreDigits の
   * 6 桁固定で幅が不変のため、ラベル幅と同じく最初の配置で
   * 1 度だけ計測 (または概算) して保持し、applyLayout のたびに
   * Text を計測し直さない (Canvas 計測の副作用 — jsdom での
   * console.error 等 — がレイアウト適用へ漏れるのを防ぐ)。
   * 未計測の間は null。
   */
  private bestDigitsWidth: number | null = null

  constructor(
    onSelect: (action: TitleAction) => void,
    soundManager: SoundManager | null = null,
    onStartGame: TitleStartHandler | null = null,
    onContinue: TitleContinueHandler | null = null,
    onStageChange: (() => void) | null = null
  ) {
    super()
    this.onSelect = onSelect
    this.onStartGame = onStartGame
    this.onContinue = onContinue
    this.onStageChange = onStageChange
    this.soundManager = soundManager
    const layout = this.layout

    // --- 全面写真 (full-bleed): タイトル専用プレート (Issue #112) ---
    // 初期レイアウト (横長) の向きに合うプレートから始める (Issue #111)。
    // 以後の向き切り替えは applyLayout が担う。
    const bgTex = getTitleRoomTexture(layout.mode)
    if (bgTex) {
      const bg = new Sprite(bgTex)
      bg.anchor.set(0.5)
      bg.x = 0
      bg.y = 0
      this.addChild(bg)
      this.bgSprite = bg
      // 文字の可読性のための薄い紺のグレード (全面 1 枚、図形の組み合わせではない)。
      this.grade = new Graphics()
      this.addChild(this.grade)
    }

    // --- ロゴ: LED ドットマトリクス画像 1 点を左上に浮かせる (Issue #112) ---
    const logoTex = getTitleLogoTexture()
    if (logoTex) {
      const logo = new Sprite(logoTex)
      logo.anchor.set(0, 0)
      this.logoSprite = logo
      this.addChild(logo)
    }

    // --- BEST 読み出し (Issue #45、Issue #307): メイン段のみ、メニュースタック先頭行のすぐ上 ---
    // ラベルはリザルト情報ブロックのラベルと同じ流儀 (共有ゴシック
    // 13px・alpha 0.72 の静かな英語固定の識別ラベル)。数字は
    // ニキシー管グリフ (NixieGlyphRow) で、書式は正典の
    // formatScoreDigits (6 桁 0 埋め)。配置は applyLayout が
    // titleBestReadoutPosition で決める。
    // ラベルのスタイル定数はフォールバック幅の導出 (下記) と共有する。
    const bestLabelFontSizePx = 13
    const bestLabelLetterSpacingPx = 3
    const bestLabelText = 'BEST'
    this.bestLabel = new Text({
      text: bestLabelText,
      style: {
        fontFamily: CLICKABLE_FONT_FAMILY,
        fontSize: bestLabelFontSizePx,
        fontWeight: '600',
        fill: UI_TEXT_PRIMARY,
        letterSpacing: bestLabelLetterSpacingPx,
      },
    })
    this.bestLabel.anchor.set(0, 0.5)
    this.bestLabel.alpha = 0.72
    this.bestLabel.y = TITLE_BEST_GLYPH_HEIGHT_PX / 2
    this.bestContainer.addChild(this.bestLabel)
    // ラベル幅はここで 1 度だけ計測する (placeBestReadout 参照)。
    // 計測できない環境での概算幅は、ラベル自身のスタイル定数から
    // 導く: 大文字ゴシック 1 字の送り幅を fontSize の約 0.65 倍
    // (13 × 0.65 ≈ 8.45px) と見積もり、letterSpacing は Pixi が
    // 1 字ごとに送りへ加えるため字数分をそのまま足す。
    //   4 字 × (8.45 + 3) ≈ 45.8px
    // これは実測 (約 45px) とほぼ一致する正直な概算であり、字間を
    // 無視した裸の固定値 (旧 34px) では数字列が約 11px 左へずれる。
    let measuredLabelWidth =
      bestLabelText.length *
      (bestLabelFontSizePx * 0.65 + bestLabelLetterSpacingPx)
    try {
      if (this.bestLabel.width > 0) measuredLabelWidth = this.bestLabel.width
    } catch {
      // 計測できない環境 (jsdom 等) では概算幅のままにする。
    }
    this.bestLabelWidth = measuredLabelWidth
    // BEST の数字列は数字グリフだけを使うため、テクスチャは数字
    // 一式を明示的に注入する (NixieGlyphRow の既定テクスチャ取得は
    // `/` グリフの Canvas 生成を含むが、BEST 行に記号は出ない —
    // 生成経路自体を踏まないことで、Canvas が無い環境でも余分な
    // 副作用 (jsdom の未実装警告等) を出さない)。
    const bestTextures: NixieTextureSet = {
      digits: getNixieDigitTextures(),
      plus: getNixiePlusTexture(),
      colon: getNixieColonTexture(),
      dot: getNixieDotTexture(),
      slash: null,
    }
    if (bestTextures.digits.every(t => t !== null)) {
      this.bestRow = new NixieGlyphRow(bestTextures)
      this.bestRow.setText(formatScoreDigits(0), TITLE_BEST_GLYPH_HEIGHT_PX)
      this.bestContainer.addChild(this.bestRow.container)
      this.bestFallback = null
    } else {
      this.bestRow = null
      this.bestFallback = new Text({
        text: formatScoreDigits(0),
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 22,
          fontWeight: '700',
          fill: UI_TEXT_PRIMARY,
        },
      })
      this.bestFallback.anchor.set(0, 0.5)
      this.bestFallback.y = TITLE_BEST_GLYPH_HEIGHT_PX / 2
      this.bestContainer.addChild(this.bestFallback)
    }
    this.bestContainer.visible = false
    this.addChild(this.bestContainer)
    this.refreshBestReadout()

    // --- メニュー行の hover 下線 ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    // --- メイン段メニュー (画像行、右下に右寄せで積む、Issue #112) ---
    const defs: { action: TitleMenuKind & TitleAction }[] = [
      { action: 'single' },
      { action: 'battle' },
      { action: 'problem' },
      { action: 'options' },
    ]
    for (let i = 0; i < defs.length; i++) {
      const cy = layout.menuStartY + i * layout.menuLineHeight
      this.addMenuImageItem(defs[i].action, cy)
    }

    // --- 選択段 (Issue #108): モード / 難易度 / はじめる + 左上の「もどる」 ---
    // 動的な値を含むため従来通りの素テキスト行 (ボタン枠は付けない)。
    // モード行・難易度行はタップするたびに次の値へ循環する。
    const setupDefs: {
      role: NonNullable<MenuEntry['setupRole']>
      label: string
      onTap: () => void
    }[] = [
      {
        role: 'mode',
        label: '',
        onTap: () => this.cycleMode(),
      },
      {
        role: 'difficulty',
        label: '',
        onTap: () => this.cycleDifficulty(),
      },
      {
        role: 'start',
        label: t('setupStart', undefined, this.language),
        onTap: () => this.startGame(),
      },
      {
        role: 'back',
        label: t('back', undefined, this.language),
        onTap: () => this.showMain(),
      },
    ]
    for (let i = 0; i < setupDefs.length; i++) {
      const cy = setupRowCenterY(layout, i)
      const entry = this.addSetupItem(setupDefs[i].label, cy, setupDefs[i].role)
      entry.setupRole = setupDefs[i].role
      entry.onTap = setupDefs[i].onTap
      entry.node.visible = false
    }
    this.refreshSetupLabels()

    // --- 問題段 (Issue #187 / #223): 人数選択 + 「もどる」行 ---
    // players フェーズではメイン段と同じ生成画像 (シングル / バトル)
    // を右下に並べ、人数を一級の選択として選ぶ (Issue #223)。
    // form フェーズのフォーム本体は DOM の問題パネルが担い (main.ts が
    // 段・フェーズの変化に同期して表示する)、canvas 側は戻る導線だけを持つ。
    {
      const playerDefs: { kind: ProblemPlayers; rowOffset: number }[] = [
        { kind: 'single', rowOffset: 2 },
        { kind: 'battle', rowOffset: 3 },
      ]
      for (const def of playerDefs) {
        const cy = layout.menuStartY + def.rowOffset * layout.menuLineHeight
        const entry = this.addMenuImageItem(
          def.kind,
          cy,
          this.problemPlayerEntries
        )
        entry.onTap = () => this.chooseProblemPlayers(def.kind)
        entry.node.visible = false
      }
    }
    {
      const entry = this.addSetupItem(
        t('back', undefined, this.language),
        layout.setupStartY,
        'back',
        this.problemEntries
      )
      entry.setupRole = 'back'
      entry.onTap = () => this.backFromProblem()
      entry.node.visible = false
    }

    // --- 「つづきから」行 (Issue #133) ---
    // メイン段と同じ画像行の寸法・mechanics をそのまま使う。配置は
    // メイン段の先頭行の 1 行上 (同じ行ピッチで連続する位置) に置き、
    // メイン段の常設行の配置は変えない。再開可能なセーブが無い間は
    // 非表示 (setContinueAvailable)。
    {
      const cy = layout.menuStartY - layout.menuLineHeight
      // 専用 action 'continue' で構築する: タップ経路は onTap ではなく
      // action で明示的に振り分けるため、この行が 'single' (新規開始)
      // へ誤って流れることはない。
      const entry = this.addMenuImageItem('continue', cy, [])
      entry.node.visible = false
      this.continueEntry = entry
    }

    // --- 「あそびかた」入口行 (Issue #365) ---
    // メイン段と同じ画像行の寸法・mechanics をそのまま使うが、
    // 常設スタックには積まず独立に持つ。配置はスタック先頭行
    // (セーブがあるときは「つづきから」、無いときは「シングル」) の
    // 1.5 ピッチ上 (layout.ts の titleHowtoRowCenterY) で、
    // applyLayout が追随させる。タップは action 'howto' として
    // fireSelect へ流れる (handleTap の分岐参照)。
    {
      const cy = titleHowtoRowCenterY(layout, this.continueAvailable)
      const entry = this.addMenuImageItem('howto', cy, [])
      this.howtoEntry = entry
    }

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout(layout.viewW, layout.viewH)

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * ビュー寸法に応じた配置を適用する (Issue #85、Issue #99 で
   * モード渡しから寸法渡しへ移行)。
   *
   * 配置の数値は layout.ts の `titleLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。状態は持たない。
   */
  applyLayout(viewW: number, viewH: number): void {
    const layout = titleLayout(viewW, viewH)
    this.layout = layout
    this.setupPortrait = layout.mode === 'portrait'

    if (this.bgSprite) {
      // 背景プレートはビューの向きで切り替える (Issue #111): 横長では
      // 横長プレート (title-room-wide.jpg)、縦長では縦長プレート
      // (title-room.jpg)。横長プレートが無い場合は getter 側の
      // フォールバックで縦長プレートが返る (従来通りの cover 切り出し)。
      const wanted = getTitleRoomTexture(layout.mode)
      if (wanted && wanted !== this.bgSprite.texture) {
        this.bgSprite.texture = wanted
      }
      const tex = this.bgSprite.texture
      const scale = coverScaleForView(
        layout.viewW,
        layout.viewH,
        tex.width,
        tex.height
      )
      this.bgSprite.scale.set(scale)
    }
    if (this.grade) {
      this.grade.clear()
      this.grade
        .rect(-layout.viewW / 2, -layout.viewH / 2, layout.viewW, layout.viewH)
        .fill({ color: UI_BG, alpha: 0.28 })
    }
    if (this.logoSprite) {
      // ロゴ画像はキャンバス四周に余白を持つ (Issue #194) ため、
      // グリフ部が layout の位置・大きさに来る配置へ変換して置く。
      const placement = titleLogoSpritePlacement(layout)
      this.logoSprite.scale.set(placement.scale)
      this.logoSprite.x = placement.x
      this.logoSprite.y = placement.y
    }
    this.placeBestReadout(layout)

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]
      entry.centerY = layout.menuStartY + i * layout.menuLineHeight
      this.placeMenuImageEntry(entry, layout)
    }
    // 選択段の行は Issue #224 で右下へ移った: 行バンド (ヒット幅
    // SETUP_ROW_BAND_WIDTH_PX) の右端を setupRightX に揃え、ノード
    // 原点はバンド中心に置く (ラベルは Issue #272 で全行右端固定、
    // バンド右端に右端が一致する)。
    // 「はじめる」直前の追加間隔 (Issue #201) を含む行位置は構築時と
    // 同じ setupRowCenterY で引く。「もどる」行だけは行スタックから
    // 外し、左上の独立要素として titleBackPosition に置く。
    for (let i = 0; i < this.setupEntries.length; i++) {
      const entry = this.setupEntries[i]
      if (entry.setupRole === 'back') {
        this.placeBackEntry(entry, layout)
        continue
      }
      entry.centerY = setupRowCenterY(layout, i)
      entry.node.x = layout.setupRightX - SETUP_ROW_BAND_HALF_WIDTH_PX
      entry.node.y = entry.centerY
      // Issue #252: portrait ではモード / 難易度行だけスコープ例外
      // (36px) を適用し、landscape では従来の 50px へ戻す。
      // Issue #272: 両向きとも右端固定 (anchor (1, 0.5)、
      // x = +バンド半幅) で text.x は向きに依らないため、ここでは
      // スタイルだけを hover 状態に合わせて選び直す。
      if (
        entry.text &&
        (entry.setupRole === 'mode' || entry.setupRole === 'difficulty')
      ) {
        entry.text.style = this.setupRowStyle(entry.setupRole, entry.hovered)
      }
      // 「はじめる」画像行 (Issue #228) はメイン段の画像行と同寸に
      // 揃えるため、placeMenuImageEntry と同じ計算で現在の向きの
      // menuImageHeight へ再スケールする (スプライトの右端オフセット
      // spriteRightOffsetPx はバンド半幅 + インク補正ずらしで、
      // 再スケールに合わせて下で引き直す。
      // hover 下線は displayWidth と displayHeight から
      // 引かれるので、この追随で位置も揃う)。
      if (entry.sprite) {
        const tex = entry.sprite.texture
        if (tex && tex.width > 0 && tex.height > 0) {
          const scale = layout.menuImageHeight / tex.height
          entry.sprite.scale.set(scale)
          entry.displayWidth = tex.width * scale
          entry.displayHeight = tex.height * scale
          // Issue #272: インク補正ずらしは表示高さで変わるため、
          // 再スケールに合わせて引き直す (下線の右端も追随)。
          const shift = setupStartInkShiftPx(
            this.language,
            layout.menuImageHeight
          )
          entry.sprite.x = SETUP_ROW_BAND_HALF_WIDTH_PX + shift
          entry.spriteRightOffsetPx = SETUP_ROW_BAND_HALF_WIDTH_PX + shift
        }
      }
      entry.hitArea.x = -SETUP_ROW_BAND_HALF_WIDTH_PX
      entry.hitArea.width = SETUP_ROW_BAND_WIDTH_PX
      entry.hitArea.y = -layout.setupLineHeight / 2
      entry.hitArea.height = layout.setupLineHeight
    }
    // 問題段の「もどる」行も左上の独立要素に置く (Issue #224)。
    for (const entry of this.problemEntries) {
      this.placeBackEntry(entry, layout)
    }
    // 問題段 players フェーズの人数行はメイン段の画像行と同じ
    // 配置規則 (右下・右端アンカー) で、下 2 行の位置に追随する
    // (Issue #223)。
    for (let i = 0; i < this.problemPlayerEntries.length; i++) {
      const entry = this.problemPlayerEntries[i]
      entry.centerY = layout.menuStartY + (2 + i) * layout.menuLineHeight
      this.placeMenuImageEntry(entry, layout)
    }
    // 「つづきから」行も同じ行ピッチでメイン段先頭の 1 行上に追随する
    // (Issue #133)。
    if (this.continueEntry) {
      const entry = this.continueEntry
      entry.centerY = layout.menuStartY - layout.menuLineHeight
      this.placeMenuImageEntry(entry, layout)
    }
    // 「あそびかた」入口行はスタック先頭行の 1.5 ピッチ上に追随する
    // (Issue #365)。先頭行は「つづきから」の有無で変わるため、
    // ここでも同じ continueAvailable で引き直す。
    if (this.howtoEntry) {
      const entry = this.howtoEntry
      entry.centerY = titleHowtoRowCenterY(layout, this.continueAvailable)
      this.placeMenuImageEntry(entry, layout)
    }
  }

  /**
   * BEST 読み出し (Issue #45、Issue #307) をレイアウトへ反映する。
   * アンカーは `titleBestReadoutPosition` が決める: 右下メニュー
   * スタックの先頭行 (「シングル」、セーブがあるときは
   * 「つづきから」) のすぐ上で、右端はメニューの右端
   * (menuRightX) に揃う。コンテナはその右端から読み出し全体の幅
   * (ラベル + 間隔 + 現在の数字列幅) だけ左へ置き、縦は中心 y から
   * グリフ高さの半分だけ上に置く (コンテナ内ではラベル・数字列が
   * グリフ高さの中心にアンカーされるため)。数字列はラベルの実幅の
   * 右へ {@link TITLE_BEST_LABEL_GAP_PX} だけ空けて置く。ラベル幅は
   * 生成時に 1 度だけ計測した保持値 ({@link bestLabelWidth}) を使い、
   * 計測できない環境では概算幅へ倒す (装飾レイヤーは表示計測の
   * 失敗で壊れない、という契約)。
   */
  private placeBestReadout(layout: TitleLayout): void {
    const anchor = titleBestReadoutPosition(layout, this.continueAvailable)
    // 数字列幅の計測は Canvas 計測に依存する経路 (フォールバックの
    // Text.width) を含むため、コンストラクタのラベル幅計測と同じく
    // try/catch で守る: 計測できない・正の値が得られない環境では
    // 下記の概算幅へ倒す (装飾レイヤーは表示計測の失敗で壊れない)。
    // ラベル幅の計測が `width > 0` のときだけ実測を採用するのと
    // 対称に、例外で 0 になった場合だけでなく、例外なく 0 等の
    // 正でない値が返る場合も概算へ倒す (0 を保持すると読み出しが
    // 恒常的にずれ続けるため)。数字列の源が無いときは描くものが
    // 無いため、概算も立てず幅 0 のままにする。
    // 概算幅の導出:
    // - ニキシー行 (bestRow): スプライト幾何であり Canvas 計測では
    //   ないため本来は例外にならないが、読み取り全体を同じガードに
    //   入れて一様にする。概算は行幾何から導く: 6 桁
    //   (SCORE_DIGIT_COUNT、書式は formatScoreDigits) を
    //   TITLE_BEST_GLYPH_HEIGHT_PX (22px) で並べた幅は
    //   6 × 22 × (96/144) + 5 × 22 × 0.08 ≈ 96.8px であり、
    //   これは layout.ts の TITLE_BEST_GLYPH_HEIGHT_PX に記録した
    //   導出そのもので、純粋関数 nixieRowWidthPx が同じ式で返す。
    // - フォールバック Text (bestFallback): 構築時に fontSize 22 /
    //   weight 700 で作り、文字列は常に formatScoreDigits の 6 桁。
    //   ラベル幅の概算と同じく 1 字の送り幅を fontSize の約 0.65 倍
    //   と見積もると 6 × 22 × 0.65 ≈ 85.8px になる。
    // 正の実測幅が得られる環境では従来通り実測幅をそのまま使う。
    // 幅は 6 桁固定で不変のため、最初の配置で 1 度だけ求めて
    // 保持し (bestDigitsWidth)、以後は計測し直さない: ラベル幅と
    // 同じく、Canvas 計測の副作用を applyLayout へ漏らさないため。
    if (this.bestDigitsWidth === null) {
      let measured = 0
      try {
        measured = this.bestRow
          ? this.bestRow.width
          : this.bestFallback
            ? this.bestFallback.width
            : 0
      } catch {
        measured = 0
      }
      let estimate = 0
      if (this.bestRow || this.bestFallback) {
        const digitCount =
          this.bestDigits.length > 0
            ? this.bestDigits.length
            : SCORE_DIGIT_COUNT
        estimate = this.bestRow
          ? nixieRowWidthPx(digitCount, TITLE_BEST_GLYPH_HEIGHT_PX)
          : digitCount * 22 * 0.65
      }
      this.bestDigitsWidth = measured > 0 ? measured : estimate
    }
    const digitsWidth = this.bestDigitsWidth
    const totalWidth =
      this.bestLabelWidth + TITLE_BEST_LABEL_GAP_PX + digitsWidth
    this.bestContainer.x = anchor.rightX - totalWidth
    this.bestContainer.y = anchor.centerY - TITLE_BEST_GLYPH_HEIGHT_PX / 2
    const digitsX = this.bestLabelWidth + TITLE_BEST_LABEL_GAP_PX
    if (this.bestRow) this.bestRow.container.x = digitsX
    if (this.bestFallback) this.bestFallback.x = digitsX
  }

  /**
   * BEST 読み出しの値を読み直し、表示可否を適用する (Issue #45)。
   *
   * 保存値はメイン段がアクティブになるたびに読み直す: 段遷移
   * (applyStageVisibility) と、タイトルへの復帰で main.ts が呼ぶ
   * refreshLanguage の両方から呼ばれるため、直前のランで更新した
   * 記録がタイトルへ戻った時点でそのまま出る。表示は
   * 「メイン段かつ記録あり (0 超)」のときだけ (読み出しはメイン段の
   * メニュースタックに属するため、他の段では出さない)。
   *
   * `setText` は数字列の幅を変えうるため、値の更新の最後に現在の
   * レイアウトで置き直す (書式は 6 桁固定で幅は安定しているが、
   * 幅の正本は常に現在の数字列である、という順序を保つ)。
   * コンストラクタではこの呼び出しの後に applyLayout が再度置く。
   */
  refreshBestReadout(): void {
    this.bestScore = getHighScore()
    const nextDigits = formatScoreDigits(this.bestScore)
    // 桁数が変わったときだけ数字列幅を計測し直す (通常は 6 桁固定)。
    if (nextDigits.length !== this.bestDigits.length) {
      this.bestDigitsWidth = null
    }
    this.bestDigits = nextDigits
    this.bestRow?.setText(this.bestDigits, TITLE_BEST_GLYPH_HEIGHT_PX)
    if (this.bestFallback) {
      this.bestFallback.text = this.bestDigits
      // 再描画の時点でもフレーム経路 (update) と同じ明滅を合成する
      // (最初の update 前の 1 フレーム目から揃える)。
      this.bestFallback.alpha = Math.min(1, nixieFlickerAt(this.bestNowMs, 0))
    }
    this.placeBestReadout(this.layout)
    this.bestContainer.visible = this.stage === 'main' && this.bestScore > 0
  }

  /** BEST 読み出しが現在表示中か (テスト・観測用、Issue #45)。 */
  get isBestReadoutVisible(): boolean {
    return this.bestContainer.visible
  }

  /** BEST 読み出しの数字文字列 (テスト・観測用、Issue #45)。 */
  getBestScoreDigits(): string {
    return this.bestDigits
  }

  /** BEST 読み出しのコンテナ (テスト・観測用、Issue #45)。 */
  get bestReadout(): Container {
    return this.bestContainer
  }

  /**
   * 「もどる」行 1 件を左上の独立位置へ反映する (Issue #224)。
   * ゲーム画面の BackButton と同じ扱い: 左マージン基準で、
   * ロゴの下に重ならない位置 (layout.ts の titleBackPosition)。
   *
   * タップ判定は BackButton と同じ寸法に揃える: 幅は
   * BACK_BUTTON_HIT_WIDTH_PX (110)、高さは
   * BACK_BUTTON_ROW_HEIGHT_PX (46)。中心 y は titleBackPosition が
   * 行高 46 を前提に (TITLE_BACK_GAP_PX 12 + 46/2 で) 計算する
   * ため、判定帯も 46 に揃えて初めて中心と帯が一致する (Issue #228
   * 初版では高さだけ選択段の行間 setupLineHeight 60 / 62 を流用
   * しており、帯の上端が意図より 7〜8px 上へはみ出していた)。
   */
  private placeBackEntry(entry: MenuEntry, layout: TitleLayout): void {
    const pos = titleBackPosition(layout)
    entry.centerY = pos.y
    entry.node.x = pos.x
    entry.node.y = pos.y
    entry.hitArea.x = 0
    entry.hitArea.width = BACK_BUTTON_HIT_WIDTH_PX
    entry.hitArea.y = -BACK_BUTTON_ROW_HEIGHT_PX / 2
    entry.hitArea.height = BACK_BUTTON_ROW_HEIGHT_PX
  }

  /** 画像行 1 件をレイアウトへ反映する (右寄せ・右端アンカー)。 */
  private placeMenuImageEntry(entry: MenuEntry, layout: TitleLayout): void {
    entry.node.x = layout.menuRightX
    entry.node.y = entry.centerY
    // この呼び出しで有効テクスチャから算出した実効表示幅
    // (テクスチャ無効時は 0)。タップ判定幅は下で
    // entry.displayWidth ではなくこちらから決め、stale な
    // displayWidth (前回レイアウト等の残り) に依存しないようにする。
    let effectiveDisplayWidth = 0
    if (entry.sprite) {
      const tex = entry.sprite.texture
      if (tex && tex.width > 0 && tex.height > 0) {
        // Issue #319: 表示スケールは layout.ts の純粋関数が決める。
        // 原則は表示高さ基準で、表示幅がビュー幅由来の上限を超える
        // 行だけ fit cap で均一に縮小する (標準ビューでは全行とも
        // 従来と等価)。行の位置・ピッチは変えない (タップ判定は
        // 全行で表示幅へ追随させる。下記参照)。
        const scale = titleMenuImageScale(
          tex.width,
          tex.height,
          layout.menuImageHeight,
          layout.viewW
        )
        entry.sprite.scale.set(scale)
        entry.displayWidth = tex.width * scale
        effectiveDisplayWidth = entry.displayWidth
        entry.displayHeight = tex.height * scale
        // Issue #272: キャンバス右端ではなくインク (文字の芯) の右端が
        // 両言語で同じ線に来るよう、言語別アセットのインク余白の
        // 差分だけスプライトをずらす (和文は基準で 0、従来通り)。
        // hover 下線の右端 (spriteRightOffsetPx) もキャンバス右端に
        // 合わせて同じ量だけ追随させる。
        // Issue #319: インク補正は実際の表示高さ (fit cap で縮小した
        // 場合はその高さ) で引く。cap が効かない行では
        // tex.height × scale = menuImageHeight で従来と等価。
        const shift = titleMenuInkShiftPx(
          this.language,
          entry.action as TitleMenuKind,
          tex.height * scale
        )
        entry.sprite.x = shift
        entry.spriteRightOffsetPx = shift
      }
    }
    // Issue #337: タップ判定幅は全行共通で
    // max(menuHitWidth = 320, 実効表示幅) とする (Issue #335 で
    // 「問題」行だけに入れた例外を全行の一般ルールへ格上げした)。
    // EN では CONTINUE (表示幅 ≈344px) / SETTINGS (≈327px) /
    // CHALLENGE (横長 ≈384.49px / 縦長 ≈367.02px) が 320 を超え、
    // 判定の左端より左へはみ出した部分がタップできなかったためで
    // ある。幅は max で取る: 表示幅が 320 未満の JA 行は現行幅へ
    // 据え置かれ (縮小しない)、テクスチャ欠落時 (実効表示幅 0) も
    // 従来幅 320 になる。また実効表示幅は Issue #319 の fit cap
    // 適用後の実表示幅なので、ビュー幅 360 で cap が効くときは
    // 表示幅 344 に自動で追随する (狭幅ビューにも追随する)。
    // 判定は表示幅の算出 (上のスプライト拡縮) の後に決める必要がある
    // ため、hitArea の反映はここで行う。
    const hitWidth = Math.max(layout.menuHitWidth, effectiveDisplayWidth)
    entry.hitArea.x = -hitWidth
    entry.hitArea.y = -layout.menuLineHeight / 2
    entry.hitArea.width = hitWidth
    entry.hitArea.height = layout.menuLineHeight
  }

  /**
   * 言語設定を読み直し、メイン段メニュー画像セットを差し替える
   * (Issue #183)。
   *
   * 本シーンは起動時に 1 度だけ構築され再利用されるため、構築時の
   * 読み取りだけでは設定画面で変更した言語が同一セッション内に
   * 反映されない。そこで main.ts がタイトルへ戻る遷移
   * (setActiveScene('title')) のたびに本メソッドを呼ぶ。言語が
   * 変わっていなければ何もしない。差し替え対象はメイン段の画像行と
   * 「つづきから」行で、テクスチャ・ラベル・表示幅 (下線幅の元) を
   * 新しい言語のもので置き換える。選択段のテキスト行も Issue #203 で
   * ローカライズ対象になったため、静的な「はじめる」「もどる」行の
   * ラベルと、動的なモード / 難易度行 (`refreshSetupLabels`) も
   * 新しい言語で描き直す。問題段の「もどる」行も同じ辞書キーで
   * 差し替える (Issue #223)。
   */
  refreshLanguage(): void {
    // BEST 読み出し (Issue #45) は言語と無関係に、タイトルへの
    // 復帰のたびに読み直す (直前のランで更新した記録を出すため)。
    // 言語が変わっていない場合の早期 return より前に行う。
    this.refreshBestReadout()
    const next = getLanguage()
    if (next === this.language) return
    this.language = next
    const imageEntries = [...this.entries, ...this.problemPlayerEntries]
    if (this.continueEntry) imageEntries.push(this.continueEntry)
    if (this.howtoEntry) imageEntries.push(this.howtoEntry)
    for (const entry of imageEntries) {
      // 画像行の action はそのまま画像種別 (TitleMenuKind) である。
      const kind = entry.action as TitleMenuKind
      const tex = getTitleMenuTexture(next, kind)
      if (entry.sprite) {
        entry.sprite.texture = tex ?? Texture.EMPTY
        entry.sprite.visible = tex !== null
      }
      entry.label = TITLE_MENU_LABELS[next][kind]
      // 表示幅・スケールを新しいテクスチャで引き直す。
      this.placeMenuImageEntry(entry, this.layout)
      if (!tex) {
        // テクスチャが無い行は構築時の初期値と同じ表示幅 0 に戻す
        // (placeMenuImageEntry は Texture.EMPTY からは実幅を引けない
        // ため、前の言語の幅が残ると見えない行に hover 下線幅だけが
        // 残ってしまう。Issue #183)。
        entry.displayWidth = 0
        entry.displayHeight = 0
      }
    }
    // 選択段の静的な行 (はじめる / もどる) も新しい言語へ差し替える
    // (Issue #203)。動的なモード / 難易度行は refreshSetupLabels が担う。
    // 「はじめる」は Issue #228 で画像行になったため、テクスチャを
    // 差し替えて表示幅・スケールを引き直す (テキストフォールバック
    // の場合は従来通り文言を差し替える)。
    for (const entry of this.setupEntries) {
      if (entry.setupRole === 'start') {
        entry.label = t('setupStart', undefined, this.language)
        if (entry.sprite) {
          const tex = getSetupStartTexture(next)
          entry.sprite.texture = tex ?? Texture.EMPTY
          entry.sprite.visible = tex !== null
          if (tex) {
            const scale = this.layout.menuImageHeight / tex.height
            entry.sprite.scale.set(scale)
            entry.displayWidth = tex.width * scale
            entry.displayHeight = tex.height * scale
            // Issue #272: 言語差し替え時はインク補正も新しい言語で
            // 引き直す (下線の右端も追随)。
            const shift = setupStartInkShiftPx(
              next,
              this.layout.menuImageHeight
            )
            entry.sprite.x = SETUP_ROW_BAND_HALF_WIDTH_PX + shift
            entry.spriteRightOffsetPx = SETUP_ROW_BAND_HALF_WIDTH_PX + shift
          } else {
            entry.displayWidth = 0
            entry.displayHeight = 0
          }
        } else if (entry.text) {
          entry.text.text = entry.label
        }
      } else if (entry.setupRole === 'back') {
        if (!entry.text) continue
        entry.label = t('back', undefined, this.language)
        entry.text.text = entry.label
      }
    }
    // 問題段の「もどる」も同じ辞書キー (back) で差し替える
    // (Issue #223: 構築・差し替えとも選択段と経路を揃える)。
    for (const entry of this.problemEntries) {
      if (!entry.text) continue
      if (entry.setupRole === 'back') {
        entry.label = t('back', undefined, this.language)
        entry.text.text = entry.label
      }
    }
    this.refreshSetupLabels()
  }

  /** 現在の段 (Issue #108 / #187)。テスト・観測用。 */
  getStage(): TitleStage {
    return this.stage
  }

  /** 現在のラン設定のコピー (Issue #108)。 */
  getSelection(): RunSelection {
    return { ...this.selection }
  }

  /** 選択段で開始待ちの種別 (Issue #108)。 */
  getPendingKind(): 'single' | 'battle' {
    return this.pendingKind
  }

  /** シングル / バトルの選択段へ進む (Issue #108)。即開始はしない。 */
  private openSetup(kind: 'single' | 'battle'): void {
    this.soundManager?.playSfx('ui-select')
    this.pendingKind = kind
    this.stage = 'setup'
    this.applyStageVisibility()
    this.onStageChange?.()
  }

  /** 問題段へ進む (Issue #187)。問題パネルは onStageChange 経由で main が出す。 */
  private openProblem(): void {
    this.soundManager?.playSfx('ui-select')
    this.stage = 'problem'
    // 問題段は常に人数選択 (players フェーズ) から始める (Issue #223)。
    this.problemPhase = 'players'
    this.applyStageVisibility()
    this.onStageChange?.()
  }

  /** 現在の問題段サブフェーズ (Issue #223)。テスト・観測用。 */
  getProblemPhase(): ProblemPhase {
    return this.problemPhase
  }

  /**
   * タイトルシーンへの (再) 入場時の正規化 (Issue #223)。
   *
   * 段そのものは保持する (問題ラン終了後の結果画面やプレイ中の
   * BackButton からタイトルへ戻っても、段は Issue #187 以来の既存
   * 挙動として残る)。ただし段が 'problem' のまま form フェーズに
   * 直接着地すると、人数の再選択を必ず経るという Issue #223 の
   * 趣旨が崩れるため、入場時はフェーズだけを 'players' へ戻す。
   * 選択済みの人数 ({@link getProblemPlayers}) は最後の選択の保持が
   * 仕様であり、ここでは変更しない。main.ts が
   * `setActiveScene('title')` のたびに本メソッドを呼び、フェーズが
   * 変わった場合は onStageChange 経由で問題パネルの表示同期
   * (syncProblemPanelMode) が追随する。
   */
  resetProblemPhaseOnEnter(): void {
    if (this.stage !== 'problem' || this.problemPhase === 'players') return
    this.problemPhase = 'players'
    this.applyStageVisibility()
    this.onStageChange?.()
  }

  /** 問題段で選択した人数 (Issue #223)。フォーム開始の正本。 */
  getProblemPlayers(): ProblemPlayers {
    return this.problemPlayers
  }

  /**
   * 人数行の選択 (Issue #223): 人数を記録して form フェーズへ進む。
   * DOM フォームは onStageChange 経由で main が出す。
   */
  private chooseProblemPlayers(kind: ProblemPlayers): void {
    this.problemPlayers = kind
    this.problemPhase = 'form'
    this.applyStageVisibility()
    this.onStageChange?.()
  }

  /**
   * 問題段の「もどる」(Issue #223): form フェーズでは人数を
   * 選び直せるよう players フェーズへ戻り、players フェーズでは
   * メイン段へ戻る。
   */
  private backFromProblem(): void {
    if (this.problemPhase === 'form') {
      this.problemPhase = 'players'
      this.applyStageVisibility()
      this.onStageChange?.()
      return
    }
    this.showMain()
  }

  /** 選択段 / 問題段からメイン段へ戻る (Issue #108 / #187)。 */
  private showMain(): void {
    this.stage = 'main'
    this.applyStageVisibility()
    // 段が変わると問題パネルのフォームも隠れる (Issue #187)。
    this.onStageChange?.()
  }

  private applyStageVisibility(): void {
    const main = this.stage === 'main'
    for (const e of this.entries) e.node.visible = main
    for (const e of this.setupEntries) e.node.visible = this.stage === 'setup'
    for (const e of this.problemEntries)
      e.node.visible = this.stage === 'problem'
    // 人数行は問題段の players フェーズでのみ出す (Issue #223)。
    for (const e of this.problemPlayerEntries)
      e.node.visible =
        this.stage === 'problem' && this.problemPhase === 'players'
    // 「つづきから」はメイン段でのみ、かつ再開可能なセーブがあるとき
    // だけ出す (Issue #133)。
    if (this.continueEntry) {
      this.continueEntry.node.visible = main && this.continueAvailable
    }
    // 「あそびかた」入口行はメイン段でのみ出す (Issue #365)。
    if (this.howtoEntry) {
      this.howtoEntry.node.visible = main
    }
    // BEST 読み出し (Issue #45) は段が変わるたびに読み直し、
    // メイン段でのみ出す (読み出しはメイン段のメニュースタックに属する)。
    this.refreshBestReadout()
  }

  /**
   * 「つづきから」行の表示可否を切り替える (Issue #133)。
   * 再開する state 自体は保持側 (main) が持ち、ここでは行の有無だけを
   * 制御する。選択段表示中に切り替えても、行が出るのはメイン段に戻って
   * から (applyStageVisibility の規則通り)。
   */
  setContinueAvailable(available: boolean): void {
    this.continueAvailable = available
    // BEST 読み出し (Issue #307) はスタック先頭行のすぐ上に付くため、
    // 「つづきから」の有無が変わったら直ちに現在のレイアウトで
    // 置き直す (続く applyStageVisibility の refreshBestReadout も
    // 同じフラグで置き直すため、最終位置は新しい有無を反映する)。
    this.placeBestReadout(this.layout)
    // 「あそびかた」入口行 (Issue #365) もスタック先頭行基準のため、
    // 同じく直ちに置き直す。
    if (this.howtoEntry) {
      this.howtoEntry.centerY = titleHowtoRowCenterY(
        this.layout,
        this.continueAvailable
      )
      this.placeMenuImageEntry(this.howtoEntry, this.layout)
    }
    this.applyStageVisibility()
  }

  /** 「つづきから」行が現在有効か (Issue #133)。テスト・観測用。 */
  getContinueAvailable(): boolean {
    return this.continueAvailable
  }

  /**
   * 「つづきから」の発火 (Issue #133)。行が有効なときだけ通知する。
   * 再開先の state は保持側 (main) が onContinue の中で解決する。
   * 音は呼び出し側 (タップ経路は addMenuImageItem、キー経路は
   * attachInputs) が既存行と同じく ui-select を鳴らすため、
   * ここでは鳴らさない。
   */
  private fireContinue(): void {
    if (!this.continueAvailable) return
    this.onContinue?.()
  }

  /** モードを次の値へ循環させる (Issue #108)。 */
  private cycleMode(): void {
    const i = GAME_MODE_ORDER.indexOf(this.selection.mode)
    this.selection = {
      ...this.selection,
      mode: GAME_MODE_ORDER[(i + 1) % GAME_MODE_ORDER.length],
    }
    this.refreshSetupLabels()
  }

  /** 難易度を次の値へ循環させる (Issue #108)。モードには影響しない。 */
  private cycleDifficulty(): void {
    const i = GAME_DIFFICULTY_ORDER.indexOf(this.selection.difficulty)
    this.selection = {
      ...this.selection,
      difficulty: GAME_DIFFICULTY_ORDER[(i + 1) % GAME_DIFFICULTY_ORDER.length],
    }
    this.refreshSetupLabels()
  }

  /** 選択段の動的ラベル (モード / 難易度の現在値) を反映する (Issue #203)。 */
  private refreshSetupLabels(): void {
    for (const e of this.setupEntries) {
      if (!e.text) continue
      if (e.setupRole === 'mode') {
        const modeLabel = t(
          this.selection.mode === 'timeAttack'
            ? 'modeTimeAttack'
            : 'modeScoreAttack',
          undefined,
          this.language
        )
        e.label = t('setupMode', { value: modeLabel }, this.language)
        e.text.text = e.label
      } else if (e.setupRole === 'difficulty') {
        const difficultyLabel = t(
          DIFFICULTY_STRING_KEYS[this.selection.difficulty],
          undefined,
          this.language
        )
        e.label = t(
          'setupDifficulty',
          { value: difficultyLabel },
          this.language
        )
        e.text.text = e.label
      }
    }
  }

  /**
   * 「はじめる」: 現在のラン設定で開始する (Issue #108)。
   * onStartGame 未注入の場合は従来の onSelect (種別のみ) にフォールバック。
   */
  private startGame(): void {
    if (this.onStartGame) {
      this.onStartGame(this.pendingKind, { ...this.selection })
    } else {
      // フォールバック (互換) モード: onSelect は種別しか受け取れないため、
      // 選択段で選んだモード / 難易度はここでは意図的に破棄され、
      // 受け側 (コンシューマ) の既定値が適用される。
      this.onSelect(this.pendingKind)
    }
    // 次回タイトル表示時はメイン段から始める。
    this.showMain()
  }

  /**
   * hover 下線の追随 (main の Ticker から毎フレーム)。
   * 旧来の環境モーション (泡・水面ライン) はヒーロービーカーと
   * テキストロゴの廃止に伴い無くなり、残るのはこの下線だけである。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = Math.min(deltaMS, 50) / 1000

    // BEST 読み出し (Issue #45) の明滅: 本シーンには毎フレームの
    // update 経路 (main の Ticker) があるため、リザルト情報ブロック
    // (ResultInfoDisplay.update) と同じく蓄積時計でグリフ行の明滅を
    // 駆動する。時計の進行も評価も表示中だけに限る (不可視の間に
    // 位相が進むと、再表示した瞬間の明滅が隠れていた時間に依存して
    // しまうため、進めること自体を表示でゲートする)。
    if (this.bestContainer.visible) {
      this.bestNowMs += deltaMS
      this.bestRow?.applyFlicker(this.bestNowMs)
      // アートワーク欠落時のフォールバックテキストも、表示器
      // (NixieScoreDisplay) のフォールバックと同じく同じ明滅を
      // 受ける (行 = 1 グリフ扱い、添字 0)。DESIGN.md §4 の
      // 「読み出しは他のニキシー読み出しと同じく明滅する」は
      // フォールバック経路でも変わらない。
      if (this.bestFallback) {
        this.bestFallback.alpha = Math.min(1, nixieFlickerAt(this.bestNowMs, 0))
      }
    }

    // hover 中の項目に下線を追随させる (フェード)。
    const hovered =
      this.entries.find(e => e.hovered) ??
      this.setupEntries.find(e => e.hovered) ??
      this.problemEntries.find(e => e.hovered) ??
      this.problemPlayerEntries.find(e => e.hovered) ??
      (this.continueEntry?.hovered ? this.continueEntry : undefined) ??
      (this.howtoEntry?.hovered ? this.howtoEntry : undefined)
    const target = hovered ? 0.85 : 0
    this.underline.alpha +=
      (target - this.underline.alpha) * Math.min(1, dt * 10)
    if (hovered) {
      this.underline.clear()
      if (hovered.sprite) {
        // 画像行: 右端揃えのまま、グリフ幅ぶんだけ下線を引く。
        // 「はじめる」行はノード原点が行バンド中心のため、右端は
        // spriteRightOffsetPx ぶん右 (Issue #228)。
        const right = hovered.node.x + (hovered.spriteRightOffsetPx ?? 0)
        // 下線の y も幅と対で実表示高さから引く: fit cap で縮小した
        // 行では menuImageHeight ではなく displayHeight (scale 適用後)
        // を使う。cap 非発動の行では displayHeight = menuImageHeight
        // で従来と等価 (Issue #319 レビュー追随)。
        const y = hovered.centerY + hovered.displayHeight * 0.34
        this.underline
          .moveTo(right - hovered.displayWidth, y)
          .lineTo(right, y)
          .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
      } else if (hovered.text) {
        const w = hovered.text.width
        // 下線はテキストの実左端から引く: 右寄せ行 (モード /
        // 難易度 / はじめる、anchor.x = 1、Issue #272) でも左上の
        // 「もどる」(anchor.x = 0) でも、左端 = node.x + text.x −
        // anchor.x × w で共通に求まる。
        const left = hovered.node.x + hovered.text.x - hovered.text.anchor.x * w
        // 下線の縦位置は文字サイズに比例させる: 50px 行 (Issue #228)
        // は +34、「もどる」(20px、例外サイズ) は従来の +17。
        // portrait のモード / 難易度行 (Issue #252 の 36px 例外) は
        // 同じ比率 (34/50) で +24 になる。
        const underlineDy =
          hovered.setupRole === 'back'
            ? 17
            : Math.round(
                34 *
                  ((hovered.text.style.fontSize as number) /
                    OPERABLE_FONT_SIZE_PX)
              )
        this.underline
          .moveTo(left, hovered.centerY + underlineDy)
          .lineTo(left + w, hovered.centerY + underlineDy)
          .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
      }
    }
  }

  /**
   * KeyboardManager のコマンドを subscribe する。
   * 戻り値は unsubscribe。
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      // 選択段 (Issue #108): 1 = モード循環、2 = 難易度循環、
      // Enter/Space = はじめる、Esc = メイン段へもどる。
      if (this.stage === 'setup') {
        switch (cmd) {
          case 'select1':
            this.soundManager?.playSfx('ui-select')
            this.cycleMode()
            break
          case 'select2':
            this.soundManager?.playSfx('ui-select')
            this.cycleDifficulty()
            break
          case 'confirm':
            this.soundManager?.playSfx('ui-select')
            this.startGame()
            break
          case 'cancel':
            this.soundManager?.playSfx('ui-select')
            this.showMain()
            break
          default:
            break
        }
        return
      }
      // 問題段 (Issue #187 / #223): players フェーズでは
      // 1 = シングル、2 = バトル (メイン段の行順と同じ流儀)、
      // Esc = メイン段へもどる。form フェーズでは Esc = 人数を
      // 選び直す players フェーズへ戻る。それ以外は DOM フォーム側の
      // 操作に委ねる (フォーム入力中のキーは KeyboardManager が
      // ゲームキー化しない)。
      if (this.stage === 'problem') {
        if (this.problemPhase === 'players') {
          if (cmd === 'select1') {
            this.soundManager?.playSfx('ui-select')
            this.chooseProblemPlayers('single')
          } else if (cmd === 'select2') {
            this.soundManager?.playSfx('ui-select')
            this.chooseProblemPlayers('battle')
          } else if (cmd === 'cancel') {
            this.soundManager?.playSfx('ui-select')
            this.showMain()
          }
        } else if (cmd === 'cancel') {
          this.soundManager?.playSfx('ui-select')
          this.backFromProblem()
        }
        return
      }
      switch (cmd) {
        case 'select1':
          this.openSetup('single')
          break
        case 'select2':
          this.openSetup('battle')
          break
        case 'select3':
          this.openProblem()
          break
        case 'select4':
          this.fireSelect('options')
          break
        case 'selectContinue':
          // 「つづきから」(Issue #133): セーブがあるときだけ発火する。
          // 無いときは何もしない (行自体が出ていないのと同じ扱い)。
          if (this.continueAvailable) {
            this.soundManager?.playSfx('ui-select')
            this.fireContinue()
          }
          break
        case 'confirm':
          // Enter / Space はデフォルトで「シングル」の選択段へ。
          this.openSetup('single')
          break
        default:
          // Esc (cancel) は何もしない: 「終了」行は Issue #112 で
          // 廃止し、ブラウザでは閉じる操作も無いため割り当てを持たない。
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  /** 共通: ui-select 音 + 上位通知。 */
  private fireSelect(action: TitleAction): void {
    this.soundManager?.playSfx('ui-select')
    this.onSelect(action)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  /** タップ経路の共通振り分け (画像行・テキスト行で共用)。 */
  private handleTap(entry: MenuEntry, target: MenuEntry[]): void {
    // 「つづきから」は専用 action で最優先に振り分ける (Issue #133)。
    // onTap の有無に依存しないため、この行が fireSelect('single')
    // (新規開始) へ流れることは構造的にない。
    if (entry.action === 'continue') {
      this.soundManager?.playSfx('ui-select')
      this.fireContinue()
      return
    }
    if (entry.onTap) {
      this.soundManager?.playSfx('ui-select')
      entry.onTap()
      return
    }
    // メイン段の シングル / バトル は Issue #108 で選択段へ進むだけ
    // (開始は「はじめる」)。
    if (target === this.entries && entry.action === 'single') {
      this.openSetup('single')
      return
    }
    if (target === this.entries && entry.action === 'battle') {
      this.openSetup('battle')
      return
    }
    // メイン段の「問題」は問題段へ進むだけ (開始はパネルのフォーム)。
    if (target === this.entries && entry.action === 'problem') {
      this.openProblem()
      return
    }
    this.fireSelect(entry.action)
  }

  /**
   * メイン段の画像行を 1 件作る (Issue #112)。
   * テクスチャが無い環境 (jsdom / 読み込み失敗) では空スプライトに
   * なり見えないが、ノードとタップ判定は成立し続ける。
   */
  private addMenuImageItem(
    kind: TitleMenuKind,
    cy: number,
    target: MenuEntry[] = this.entries
  ): MenuEntry {
    const tex = getTitleMenuTexture(this.language, kind)
    const sprite = new Sprite(tex ?? Texture.EMPTY)
    sprite.anchor.set(1, 0.5)
    if (!tex) sprite.visible = false

    const node = new Container()
    node.y = cy
    node.addChild(sprite)
    node.eventMode = 'static'
    node.cursor = 'pointer'
    // タップ判定の初期値は右端アンカーの既定幅 menuHitWidth (320px、
    // 高さは行ピッチ全体) で、レイアウト時に placeMenuImageEntry が
    // 全行で max(320, 実効表示幅) へ引き直す (Issue #337)。
    // en の CONTINUE (表示幅 ≈344px) / SETTINGS (≈327px) /
    // CHALLENGE (≈384px) など 320 を超える行は表示幅まで広がる。
    const hitArea = new Rectangle(
      -this.layout.menuHitWidth,
      -this.layout.menuLineHeight / 2,
      this.layout.menuHitWidth,
      this.layout.menuLineHeight
    )
    node.hitArea = hitArea

    const entry: MenuEntry = {
      action: kind,
      label: TITLE_MENU_LABELS[this.language][kind],
      node,
      text: null,
      sprite,
      hitArea,
      centerY: cy,
      hovered: false,
      displayWidth: 0,
      displayHeight: 0,
    }
    target.push(entry)
    this.addChild(node)

    node.on('pointerover', () => {
      entry.hovered = true
      // hover フィードバック (画像行): tint を淡いシアンへ寄せる。
      // 下線は update() が hovered を見て追随させる。
      sprite.tint = MENU_TINT_HOVER
    })
    node.on('pointerout', () => {
      entry.hovered = false
      sprite.tint = MENU_TINT_NORMAL
    })
    node.on('pointertap', () => {
      this.handleTap(entry, target)
    })
    return entry
  }

  /**
   * 選択段のモード / 難易度行のスタイルを選ぶ (Issue #252)。
   * portrait ではスコープ例外の 36px 対、それ以外は共有の 50px 対。
   * それ以外の行 (はじめる / もどる) は呼び出し側が従来通り扱う。
   */
  private setupRowStyle(
    role: MenuEntry['setupRole'],
    hovered: boolean
  ): TextStyle {
    if (this.setupPortrait && (role === 'mode' || role === 'difficulty')) {
      return hovered ? menuPortraitHoverStyle : menuPortraitBaseStyle
    }
    return hovered ? menuHoverStyle : menuBaseStyle
  }

  /**
   * 選択段のテキスト行を 1 件作る (Issue #108、従来通りの素テキスト)。
   * 「はじめる」行だけは常時アクセントの専用スタイル
   * (Issue #201、{@link menuStartStyle}) を使い、hover の有無で
   * スタイルが変わらない。
   *
   * モード / 難易度行は Issue #272 で「はじめる」と同じ右寄せにした
   * (anchor (1, 0.5)、x = +SETUP_ROW_BAND_HALF_WIDTH_PX で右端が
   * バンド右端 = setupRightX に一致する)。Issue #201 の左端固定は
   * 英語で右端が大きく引っ込むため廃止した (定数コメント参照)。
   * portrait では Issue #252 の例外 (36px) を `applyLayout` が
   * スタイルだけ差し替える (構築時は landscape 既定で作り、向きの
   * 確定後に差し替える)。
   * 「はじめる」は値を持たない固定語のため、Issue #226 でタイトル
   * メインメニューと同じ右寄せにした (anchor (1, 0.5)、
   * x = +SETUP_ROW_BAND_HALF_WIDTH_PX で行バンドの右端 = setupRightX
   * に右端が一致する)。「もどる」は
   * 左上の独立要素で左端固定 (下記)。
   */
  private addSetupItem(
    label: string,
    cy: number,
    role?: MenuEntry['setupRole'],
    target: MenuEntry[] = this.setupEntries
  ): MenuEntry {
    const isStart = role === 'start'
    const isBack = role === 'back'
    // 「はじめる」は静的ラベルのため、メイン段と同じ生成画像
    // (MENU スタイル) で出す (Issue #228)。テクスチャが無い環境
    // (テスト等) ではテキスト (メイン段と同サイズ + アクセント色)
    // にフォールバックする。
    const startTexture = isStart ? getSetupStartTexture(getLanguage()) : null
    const text = startTexture
      ? null
      : new Text({
          text: label,
          style: isStart
            ? menuStartStyle
            : isBack
              ? menuBackBaseStyle
              : menuBaseStyle,
        })
    if (text) {
      if (role === 'mode' || role === 'difficulty') {
        // Issue #272: 右寄せ (「はじめる」と同じ配置)。右端が
        // バンド右端 (= setupRightX) に一致する。
        text.anchor.set(1, 0.5)
        text.x = SETUP_ROW_BAND_HALF_WIDTH_PX
      } else if (role === 'back') {
        // 「もどる」は Issue #224 で行スタックから外れた左上の独立要素:
        // ノード原点 (= 行の左端) から左端固定アンカーで右へ伸びる。
        text.anchor.set(0, 0.5)
        text.x = 0
      } else if (isStart) {
        // 「はじめる」は右寄せ (Issue #226): ノード原点は行バンドの
        // 中心 (applyLayout が setupRightX − 半幅 に置く) なので、
        // anchor (1, 0.5) + x = +半幅 でテキストの右端がバンド右端
        // (= setupRightX) に一致し、メイン段の画像行と面が揃う。
        text.anchor.set(1, 0.5)
        text.x = SETUP_ROW_BAND_HALF_WIDTH_PX
      } else {
        text.anchor.set(0.5)
        text.x = 0
      }
      text.y = 0
    }
    let sprite: Sprite | null = null
    if (startTexture) {
      sprite = new Sprite(startTexture)
      sprite.anchor.set(1, 0.5)
      // 右端 = バンド右端 (テキストフォールバックと同じ配置)。
      // Issue #272: メイン段と同じインク補正もここで効かせる
      // (キャンバス右端ではなくインク右端を両言語で揃える)。
      sprite.x =
        SETUP_ROW_BAND_HALF_WIDTH_PX +
        setupStartInkShiftPx(this.language, this.layout.menuImageHeight)
      sprite.y = 0
      const scale = this.layout.menuImageHeight / startTexture.height
      sprite.scale.set(scale)
    }

    const node = new Container()
    node.y = cy
    if (sprite) node.addChild(sprite)
    if (text) node.addChild(text)
    node.eventMode = 'static'
    node.cursor = 'pointer'
    // タップ判定は文字より広く取る (行全体、幅は行バンド幅)。
    const hitArea = new Rectangle(
      -SETUP_ROW_BAND_HALF_WIDTH_PX,
      -this.layout.setupLineHeight / 2,
      SETUP_ROW_BAND_WIDTH_PX,
      this.layout.setupLineHeight
    )
    node.hitArea = hitArea

    const entry: MenuEntry = {
      action: 'single',
      label,
      node,
      text,
      sprite,
      hitArea,
      centerY: cy,
      hovered: false,
      displayWidth: sprite
        ? startTexture!.width *
          (this.layout.menuImageHeight / startTexture!.height)
        : 0,
      // 「はじめる」画像行は高さ基準スケールのみ (fit cap 対象外)
      // のため、表示高さは menuImageHeight そのもの。
      displayHeight: sprite ? this.layout.menuImageHeight : 0,
      setupRole: role,
      spriteRightOffsetPx: sprite
        ? SETUP_ROW_BAND_HALF_WIDTH_PX +
          setupStartInkShiftPx(this.language, this.layout.menuImageHeight)
        : 0,
    }
    target.push(entry)
    this.addChild(node)

    node.on('pointerover', () => {
      entry.hovered = true
      // 画像行はメイン段と同じく tint で応答する。
      if (entry.sprite) entry.sprite.tint = MENU_TINT_HOVER
      // 「はじめる」は既にアクセント済みのため hover でも同じスタイル。
      if (text)
        text.style = isStart
          ? menuStartStyle
          : isBack
            ? menuBackHoverStyle
            : this.setupRowStyle(role, true)
    })
    node.on('pointerout', () => {
      entry.hovered = false
      if (entry.sprite) entry.sprite.tint = MENU_TINT_NORMAL
      // 「はじめる」は menuBaseStyle ではなく専用スタイルへ戻す (Issue #201)。
      if (text)
        text.style = isStart
          ? menuStartStyle
          : isBack
            ? menuBackBaseStyle
            : this.setupRowStyle(role, false)
    })
    node.on('pointertap', () => {
      this.handleTap(entry, target)
    })
    return entry
  }

  /** PIXI.Container.destroy をオーバーライドして children も解放。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
