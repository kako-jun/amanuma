/**
 * リザルト画面 (Issue #21)。
 *
 * - 「クリア」「ゲームオーバー」「あなたの勝ち」「あなたの負け」の見出し画像と
 *   情報ブロック (TIME / SCORE / MOVES) を表示
 * - 情報ブロック (Issue #228 追加指示): 全種別で統一レイアウト・英語
 *   ラベル固定・スラッシュ複合行の廃止・ニキシー管表示
 *   (`ResultInfoDisplay`)。詳細は同ファイルのヘッダ参照。
 * - 操作要素はタイトルメインメニューとそっくり (Issue #226 / #228):
 *   「もう一度」「棋譜」「リプレイ再生」はメイン段と
 *   同じ生成画像 (MENU スタイル) の行として 1 つの縦スタックに統一し、
 *   右下・右寄せ・メイン段と同じ表示高さ・行ピッチで並べる
 *   (枠・センタリング・横並びは持たない)。唯一の例外はリプレイ行の
 *   EN × 縦のみ (Issue #280): 縦ビューからはみ出すため表示幅上限で
 *   スケールをキャップする (`resultRowImageScale` 参照)。画像が
 *   読めない環境では共有スタイルのテキスト
 *   (OPERABLE_FONT_SIZE_PX) へフォールバックする。
 * - 「タイトルへ」は戻りナビゲーション級 (Issue #235、ユーザーの
 *   指示「タイトルへ はもどると同じ扱いで左上でいいのでは」):
 *   右下スタックには含めず、左上に BackButton 扱い (20px 例外サイズ、
 *   BackButton コンポーネントそのもの) で置く。入力猶予 (#197) の
 *   間は操作行と同じく減光した無効表示にし、発火もしない。
 * - キーボード R / Enter で「もう一度」、Escape で「タイトルへ」
 * - 表示開始から `RESULT_INPUT_GRACE_MS` の間は入力を一切受け付けない
 *   (Issue #83: ゲームオーバーと同瞬間に表示されるため、プレイ中の
 *   連続タップがボタンに当たって意図せず遷移するのを防ぐ)。
 *   自動遷移は無く、猶予が過ぎても入力が無ければ何も起きない。
 * - 猶予期間中は操作行を薄くした無効表示にし、入力できる
 *   ようには見せない (Issue #197)。猶予が明けたら `update()` が
 *   通常表示へ 1 回だけ描き直す (画像行では sprite の alpha で行う)。
 * - 縦長ウィンドウでは縦フレーム (420×740) の portrait 構図になる
 *   (Issue #97)。配置は `layout.ts` の `resultLayout` が決め、
 *   `applyLayout(mode)` が反映する。シングル / 対戦とも同じ
 *   本シーンを使うため、両方のリザルトが portrait 対象になる。
 * - 操作行グループは Issue #224 で右下へ移り、Issue #226 で見た目を
 *   統一し、Issue #228 で画像化とサイズ統一 (メイン段と同一) をした
 *   (グループ右端・最下行の下端はタイトルメニューと同じマージン
 *   基準、相対順序は不変)。見出しは表示要素のため動かさない。
 *   情報ブロックは従来のスコア行位置 (scoreY) を上端として置く。
 */
import { Container, Graphics, Rectangle, Sprite, Text } from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'
import {
  clickableHoverTextStyle,
  clickableTextStyle,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import type { SoundManager } from '../audio/SoundManager'
import {
  backNavPosition,
  resultLayout,
  resultRowCenterY,
  rowHitWidthPx,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  RESULT_INFO_ROW_PITCH_PX,
  TITLE_MENU_RIGHT_MARGIN_PX,
  type LayoutMode,
  type ResultLayout,
} from './layout'
import { CLICKABLE_FONT_FAMILY } from './clickableStyle'
import { BackButton, TITLE_BACK_BUTTON_OPTIONS } from './BackButton'
import {
  getResultHeadingTexture,
  getResultRowTexture,
  resultRowInkShiftPx,
  type ResultHeadingKind,
  type ResultRowKind,
} from '../assets/plates'
import { getLanguage, type Language } from '../lib/language'
import { t } from '../lib/i18n'
import { ResultInfoDisplay, type ResultInfoEntry } from './ResultInfoDisplay'

// 'cleared' は汎用のクリア結果 (GameStatus の 'cleared' と対)。
// Issue #108 / #148: 'timeAttack' はタイムアタック (= お題ゲーム) の
// クリア結果で、結果として経過時間を表示する。
export type ResultKind = 'cleared' | 'gameover' | 'win' | 'lose' | 'timeAttack'

export interface ResultSceneOptions {
  kind: ResultKind
  score?: number
  /**
   * 経過時間 [ms] (Issue #108)。情報ブロックの TIME 項目になる。
   * `info` が渡された場合はそちらが優先する。
   */
  elapsedMs?: number
  /**
   * 使用手数 (Issue #176)。情報ブロックの MOVES 項目になる。
   * `info` が渡された場合はそちらが優先する。
   */
  moves?: number
  /**
   * 情報ブロックの構造化データ (Issue #228)。プレイヤーごとの
   * TIME / SCORE / MOVES を渡す (シングルは 1 件、対戦は 2 件で
   * 左右対称ブロックになる)。未指定時は score / elapsedMs / moves
   * から 1 プレイヤー分を組み立てる (互換経路)。
   */
  info?: { players: ResultInfoEntry[] }
  /**
   * ハイスコアを更新した結果か (Issue #45)。シングルのスコア
   * アタックで記録を更新したときにだけ main.ts が true を渡し、
   * その場合だけ小さな `BEST UPDATED!` マーカーを出す。
   */
  bestUpdated?: boolean
  onRestart: () => void
  onTitle: () => void
  /**
   * 棋譜 (Issue #168) の任意アクション。いずれかが渡された場合だけ、
   * アクション行の下に画像行として表示する (棋譜が無い結果では
   * 行自体を出さない)。キーボードは 1 = YAML / 2 = リプレイ再生。
   */
  onKifuYaml?: () => void
  onReplay?: () => void
  /**
   * 任意の SoundManager 注入 (Issue #22)。
   * 注入があれば、表示時に kind に応じた SFX (`puzzle-cleared` / `game-over`) を
   * 鳴らし、ボタン操作時に `ui-select` を鳴らす。
   *
   * 注 (S8): シングル (`gameover`) では PlayerBoard 側で既に
   * `game-over` を鳴らしているため、ResultScene からは
   * 鳴らさない (二重発火を防ぐ)。対戦 (`win` / `lose`) は BattleScene →
   * ResultScene 遷移で初めて勝敗が確定するため、ResultScene 側でのみ鳴らす。
   * (シングルの `cleared` / `timeAttack` は PlayerBoard 側で発火済み。)
   */
  soundManager?: SoundManager | null
  /**
   * 任意の時刻ソース注入 (Issue #83)。
   * 表示開始時刻の記録と入力猶予期間の判定、情報ブロックの明滅の
   * フレーム時間の導出に使う。既定は `performance.now()`。
   * テストでは実時間を使わず、この関数が返す値を進めて猶予を再現する。
   */
  now?: () => number
}

/**
 * リザルト画面の入力猶予期間 [ms] (Issue #83)。
 * 表示開始からこの時間が経つまでは、操作行の pointertap と
 * キーボード入力 (attachInputs の全コマンド) を一切受け付けない。
 * 猶予中は操作行を無効表示にし、hover ハイライトも出さない
 * (Issue #197)。
 */
export const RESULT_INPUT_GRACE_MS = 1000

/**
 * 猶予期間中の無効表示の alpha (Issue #197)。
 * 全行を通常時より大きく下げ、「まだ押せない」ことが見た目で
 * 分かるようにする。Issue #228 で行が画像化されたため、テキスト・
 * スプライトの両方に同じ alpha を適用する。猶予明けの通常表示は
 * 従来値 (アクション行 1.0、棋譜行 `KIFU_ROW_ALPHA`) に戻る。
 */
export const RESULT_DISABLED_TEXT_ALPHA = 0.35

/** 棋譜行の通常時 alpha (Issue #168)。猶予中は `RESULT_DISABLED_TEXT_ALPHA`。 */
export const KIFU_ROW_ALPHA = 0.85

/**
 * `BEST UPDATED!` マーカー (Issue #45) と情報ブロック最下行
 * (MOVES 行) の下端の間の間隔 [px]。
 *
 * マーカーの置き場所の根拠: 情報ブロックの統一レイアウト
 * (layout.ts の `resultInfoLayout`) は一切動かさないため、マーカーは
 * ブロックの外側の空きに置く。最下行の下端より下・画面中央は、
 * 右下の操作行スタック (最上段の行でもインクは x ≈ +173 から、
 * layout.ts の `RESULT_ROW_TOP_INK_START_X_PX` 導出) にも左上の
 * 「タイトルへ」にも届かない空きであり、中央アンカーの小さな
 * ラベル (幅 ≈170px、半幅 ≈85px) はそのどちらにも重ならない。
 */
export const BEST_UPDATED_GAP_PX = 10

/**
 * `BEST UPDATED!` マーカーのフォントサイズ [px] (Issue #45)。
 * 情報ブロックのラベル (ResultInfoDisplay の LABEL_STYLE) と同じ
 * 13px。applyLayout の配置計算はマーカーの実測高さを使うが、
 * Canvas 計測ができない環境ではこのフォントサイズを名目高さとして
 * 使う (applyLayout のマーカー配置のコメント参照)。
 */
export const BEST_UPDATED_FONT_SIZE_PX = 13

/**
 * 操作行 alpha の選択 (Issue #226、Issue #197 の `resultButtonVisual`
 * の後継、Issue #228 で画像行にも同じ規則を適用)。
 *
 * 入力が有効かどうかと行の種別から、静止時の行 alpha だけを決める
 * 純粋関数。猶予中 (`inputActive` が false) は全行が無効表示
 * ({@link RESULT_DISABLED_TEXT_ALPHA})。有効時はアクション行
 * (もう一度) が 1.0、棋譜行が {@link KIFU_ROW_ALPHA}。左上の
 * 「タイトルへ」 (BackButton、Issue #235) の減光にも同じ関数を
 * アクション行として使う。
 * hover 時は行側のハンドラが alpha を 1 へ上げる (この関数は
 * 静止時の値だけを担う)。
 */
export function resultRowTextAlpha(
  inputActive: boolean,
  isKifuRow: boolean
): number {
  if (!inputActive) return RESULT_DISABLED_TEXT_ALPHA
  return isKifuRow ? KIFU_ROW_ALPHA : 1
}

/**
 * リプレイ行 (EN × portrait) の表示幅上限 [px] (Issue #280)。
 *
 * 行は右端が `rowsRightX` (= ビュー右端 − {@link TITLE_MENU_RIGHT_MARGIN_PX})
 * にアンカーされるため、左端に同じマージンぶんのクリアランスを残すには
 * 表示幅は `viewW − 右マージン − 左クリアランス` 以下でなければならない。
 * 左クリアランスも右マージンと同じ {@link TITLE_MENU_RIGHT_MARGIN_PX} (8px)
 * とするので、portrait (viewW 420) では 420 − 8 − 8 = 404px になる。
 * 404 を直接書かず、レイアウト値 (viewW とマージン定数) から導出する。
 */
export function resultReplayEnPortraitMaxDisplayWidthPx(viewW: number): number {
  return viewW - TITLE_MENU_RIGHT_MARGIN_PX * 2
}

/**
 * 操作行画像の表示スケール (Issue #228、Issue #280 で例外追加)。
 *
 * 原則は全行一律に表示高さ基準: `menuImageHeight / texHeight`
 * (landscape 88 / portrait 84)。唯一の例外がリプレイ行の EN × portrait
 * (Issue #280、Issue #252 の「はみ出して邪魔な面だけ、その場合に限り
 * 必要最小限に縮める」ルール): EN リプレイテクスチャ
 * (menu-result-en-replay.png、1257×195) は高さ基準では表示幅
 * 1257 × 84/195 ≈ 541.5px になり、420px の portrait ビューの左端から
 * ≈129.5px はみ出してラベルが切れる。その場合だけ表示幅が
 * {@link resultReplayEnPortraitMaxDisplayWidthPx} (portrait では 404px)
 * を超えないようスケールをキャップする (現テクスチャでは
 * 404/1257 ≈ 0.3214、表示高さ ≈62.7px)。それ以外の行・言語・向きは
 * 従来式のまま (計算結果も従来と等価)。
 * テキストフォールバック経路は対象外 (画像行だけの計測に基づく例外)。
 */
export function resultRowImageScale(
  kind: ResultRowKind,
  language: Language,
  mode: LayoutMode,
  texWidth: number,
  texHeight: number,
  menuImageHeight: number,
  viewW: number
): number {
  const heightScale = menuImageHeight / texHeight
  if (kind !== 'replay' || language !== 'en' || mode !== 'portrait') {
    return heightScale
  }
  return Math.min(
    heightScale,
    resultReplayEnPortraitMaxDisplayWidthPx(viewW) / texWidth
  )
}

interface RowEntry {
  kind: ResultRowKind
  /** 行のルート (配置・タップ判定はこのノードが担う)。 */
  node: Container
  /** MENU スタイル画像行 (テクスチャが無い環境では null)。 */
  sprite: Sprite | null
  /** テキストフォールバック (画像がある環境では null)。 */
  text: Text | null
  /** 画像行の表示幅 [px] (hover 下線の幅計算用)。 */
  displayWidth: number
  isKifu: boolean
  /**
   * ポインタが行の上にあるか。入力状態によらず pointerover /
   * pointerout で追跡する。猶予中は見た目を一切変えないが、反転時に
   * この状態を見て hover 表示を即座に反映する (Issue #197 / #226)。
   */
  hovered: boolean
}

/**
 * 操作行のタップ判定幅の下限 [px] (Issue #226、Issue #228 で拡大、
 * Issue #340 で下限化)。
 * 判定矩形は行の右端 (原点) から左へ張る。高さは layout.ts の
 * 行ピッチ (= タップ判定の高さ)。実際の判定幅は本値を下限として
 * `rowHitWidthPx(下限, 実効表示幅)` で決める (Issue #340: #337 の
 * 原則の全画面適用)。従来は本値 520 の固定だったが、EN × landscape
 * のリプレイ再生行は表示幅が 1257 × 88/195 ≈ 567.26px と 520 を
 * 超えており (Issue #280 の幅キャップは EN × portrait のみ)、
 * はみ出した左端部分がタップできなかった。画像行の実効表示幅は
 * `resultRowImageScale` 適用後の `entry.displayWidth` を使うが、
 * テクスチャ欠落・退化時 (寸法 0) は実効表示幅 0 として下限へ
 * 戻す (判定計算に渡す値だけの話で、`entry.displayWidth` の
 * 表示側の保持値は変えない)。
 * テキストフォールバック行は実効表示幅を持たない (0) ため下限の
 * ままになる (EN 'REPLAY PLAYBACK' の実測幅は 453.0px で下限を
 * 下回ることを Issue #340 で確認済み)。
 */
const RESULT_ROW_HIT_WIDTH_PX = 520

/** テキストフォールバック行の共有スタイル (Issue #228: メイン段と同サイズ)。 */
const resultClickableStyle = clickableTextStyle(OPERABLE_FONT_SIZE_PX)
const resultClickableHoverStyle = clickableHoverTextStyle(OPERABLE_FONT_SIZE_PX)

/** 画像行の通常時 tint (等倍 = 画像そのまま)。TitleScene と同じ。 */
const ROW_TINT_NORMAL = 0xffffff
/** 画像行の hover 時 tint (淡いシアン)。TitleScene の画像行と同じ。 */
const ROW_TINT_HOVER = 0x9fe6ff

function headlineText(kind: ResultKind): string {
  // 表示文は辞書 (Issue #203) から引く。本シーンは結果ごとに作り直される
  // ため、構築時の言語で確定してよい。
  switch (kind) {
    case 'cleared':
      return t('resultClear')
    case 'gameover':
      return t('resultGameOver')
    case 'win':
      return t('resultWin')
    case 'lose':
      return t('resultLose')
    case 'timeAttack':
      return t('resultClear')
  }
}

/** ResultKind → 見出し画像の種別 (Issue #208)。'timeAttack' は汎用クリアと
 * 同じ 'cleared' の画像を使う。 */
function headlineKind(kind: ResultKind): ResultHeadingKind {
  return kind === 'timeAttack' ? 'cleared' : kind
}

/**
 * 見出し画像の表示高さ [px] (Issue #208)。
 * 従来の Text 見出し (fontSize 48) と同等の存在感になるよう、画像全体
 * (ドット文字 + グロー) の高さを 64 にする。実際のグリフ高は画像内で
 * その約 8 割強を占めるため、字面は旧 48px 級に収まる。
 */
export const HEADLINE_DISPLAY_HEIGHT_PX = 64

/**
 * 見出し画像の表示幅の上限 [px] (Issue #208)。長い見出し
 * (ゲームオーバー等) がフレーム幅を超えないよう、モード別の
 * ビュー幅から内側マージンを引いた値を上限とし、高さ基準の
 * スケールと小さい方を採る。
 */
const HEADLINE_MAX_WIDTH_PX: Record<LayoutMode, number> = {
  landscape: 720,
  portrait: 380,
}

export class ResultScene extends Container {
  private readonly opts: ResultSceneOptions
  private readonly rows: RowEntry[] = []
  private readonly soundManager: SoundManager | null
  private readonly now: () => number
  /** 表示開始時刻 (`now()` 基準、Issue #83)。 */
  private readonly shownAt: number
  /** 前回 `update()` を呼んだ時刻 (情報ブロックの明滅の差分導出用)。 */
  private lastUpdateAt: number
  /**
   * 入力が有効な表示状態かどうか (Issue #197)。
   * 構築時は猶予期間中なので false (無効表示)。`update()` が猶予明けを
   * 検知して true へ 1 回だけ反転させ、そのときに通常表示へ描き直す。
   * テストからは getter `isInputActive` で観測できる。
   */
  private inputActive = false
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: ResultLayout = resultLayout('landscape')
  /** 現在適用中のレイアウトモード (棋譜行の後付け再配置で使う)。 */
  private layoutMode: LayoutMode = 'landscape'
  /** 構築時の言語 (画像セットの選択用、Issue #228)。 */
  private readonly language: Language = getLanguage()
  /**
   * 見出し (Issue #208): 原則は生成画像の Sprite。テクスチャが
   * 未読み込み / 読み込み失敗 / テスト環境の場合は従来の Text に
   * フォールバックし、見出しが消えることはない。
   */
  private readonly headline: Sprite | Text
  /** 情報ブロック (Issue #228): TIME / SCORE / MOVES のニキシー表示。 */
  private readonly infoDisplay: ResultInfoDisplay
  /**
   * `BEST UPDATED!` マーカー (Issue #45)。`bestUpdated` の結果での
   * み生成し、それ以外は null。情報ブロックのラベルと同じ流儀の
   * 小さな英語固定の識別ラベルであり、見出しでも操作要素でもない。
   */
  private readonly bestMarker: Text | null = null
  /** hover 下線 (TitleScene の画像行と同じ応答、Issue #228)。 */
  private readonly underline: Graphics
  /**
   * 左上の「タイトルへ」(Issue #235)。戻りナビゲーション級として
   * BackButton コンポーネントをそのまま使い、「もどる」と同じ
   * 20px・左上・下線の扱いにする。配置は applyLayout が
   * `backNavPosition` で決める。
   */
  private readonly titleButton: BackButton

  constructor(opts: ResultSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null
    this.now = opts.now ?? (() => performance.now())
    this.shownAt = this.now()
    this.lastUpdateAt = this.shownAt

    // 表示と同時に kind 別 SFX。
    // S8: シングル (gameover) は PlayerBoard で既に発火しているため、
    // ResultScene からは対戦結果 (win / lose) のみ鳴らす (二重発火回避)。
    if (this.soundManager) {
      switch (opts.kind) {
        case 'win':
          this.soundManager.playSfx('puzzle-cleared')
          break
        case 'lose':
          this.soundManager.playSfx('game-over')
          break
        case 'cleared':
        case 'gameover':
        case 'timeAttack':
          // PlayerBoard 側で発火済み。ここでは鳴らさない。
          break
      }
    }

    const layout = this.layout

    // 背景はシーン自身では持たない。ステージの backdrop (環境プレート +
    // 月明かり) がそのまま見える (シングルプレイと同じ共有背景経路)。
    // backdrop は main.ts の refreshLayout() がビュー寸法へ cover し直す
    // ため、縦フレーム (420×740) でもフレーム全体を覆う。

    // 見出し (Issue #208): 状態見出しはボタンと誤認されないよう、
    // タイトル文字と同じ系統の生成画像 (LED ドットマトリクス) で出す。
    // スプライトは非インタラクティブを明示し、リスナーも付けない。
    // テクスチャが無い場合だけ従来の Text 見出しに倒す。
    const headingTexture = getResultHeadingTexture(headlineKind(opts.kind))
    if (headingTexture) {
      const sprite = new Sprite(headingTexture)
      sprite.eventMode = 'passive'
      sprite.anchor.set(0.5)
      sprite.x = 0
      sprite.y = layout.headlineY
      this.headline = sprite
      this.addChild(sprite)
    } else {
      const headline = new Text({
        text: headlineText(opts.kind),
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 48,
          fontWeight: '700',
          fill: UI_TEXT_PRIMARY,
          align: 'center',
        },
      })
      headline.anchor.set(0.5)
      headline.x = 0
      headline.y = layout.headlineY
      this.headline = headline
      this.addChild(headline)
    }

    // 情報ブロック (Issue #228): TIME / SCORE / MOVES を統一レイアウト・
    // 英語ラベル・ニキシー管表示で出す。配置は layout.ts の
    // resultInfoLayout が決め、上端は従来のスコア行位置 (scoreY)。
    // 旧来のスラッシュ複合行 (detailText) は表示しない。
    const players: ResultInfoEntry[] = opts.info?.players ?? [
      {
        elapsedMs: opts.elapsedMs,
        score: opts.score,
        moves: opts.moves,
      },
    ]
    this.infoDisplay = new ResultInfoDisplay(players, layout)
    this.addChild(this.infoDisplay)

    // BEST UPDATED! マーカー (Issue #45): ハイスコアを更新した
    // 結果でのみ出す。スタイルは情報ブロックのラベル
    // (ResultInfoDisplay の LABEL_STYLE) と同じ流儀 (共有ゴシック
    // 13px・alpha 0.72 の静かな英語固定ラベル)。配置は applyLayout
    // が情報ブロックの外側 (最下行の下) へ決める。
    if (opts.bestUpdated) {
      const marker = new Text({
        text: 'BEST UPDATED!',
        style: {
          fontFamily: CLICKABLE_FONT_FAMILY,
          fontSize: BEST_UPDATED_FONT_SIZE_PX,
          fontWeight: '600',
          fill: UI_TEXT_PRIMARY,
          letterSpacing: 3,
        },
      })
      marker.anchor.set(0.5)
      marker.alpha = 0.72
      this.bestMarker = marker
      this.addChild(marker)
    }

    // --- hover 下線 (画像行) ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    // 左上の「タイトルへ」(Issue #235): 戻りナビゲーション級として
    // BackButton をそのまま置く。入力猶予 (#197) の間は操作行と同じ
    // 減光・無効表示にし、タップも発火させない (猶予の判定と減光は
    // 操作行と同じ inputActive の機械を共有する)。
    this.titleButton = new BackButton(
      () => {
        if (this.isInInputGracePeriod()) return
        this.soundManager?.playSfx('ui-select')
        this.opts.onTitle()
      },
      { ...TITLE_BACK_BUTTON_OPTIONS, labelKey: 'resultToTitle' }
    )
    this.titleButton.setEnabled(false)
    this.titleButton.alpha = resultRowTextAlpha(false, false)
    this.addChild(this.titleButton)

    // 操作行 (もう一度 + 棋譜行)。位置は applyLayout が
    // 全行を 1 スタックとして決める。
    this.addRow('retry', false, () => {
      this.soundManager?.playSfx('ui-select')
      this.opts.onRestart()
    })
    this.addKifuRows()

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout('landscape')

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * 棋譜アクションを後から差し込む (Issue #168 レビュー #3)。
   *
   * 対戦の棋譜は両盤面の連鎖シーケンス静定後に遅延確定する場合が
   * あり、その場合はリザルト表示時点ではコールバックが無い。
   * 確定した時点で本メソッドで渡すと、行が無ければ作り、あれば
   * コールバックだけ差し替える。キーボード 1/2 は `this.opts` を
   * 都度読むため、差し替えだけで有効になる (行の発火も opts を引く)。
   */
  setKifuActions(actions: {
    onKifuYaml?: () => void
    onReplay?: () => void
  }): void {
    this.opts.onKifuYaml = actions.onKifuYaml
    this.opts.onReplay = actions.onReplay
    if (!this.rows.some(r => r.isKifu)) {
      this.addKifuRows()
      this.applyLayout(this.layoutMode)
    }
  }

  /** 棋譜行を opts のコールバックから作る (ある分だけ)。 */
  private addKifuRows(): void {
    if (this.opts.onKifuYaml) {
      this.addRow('yaml', true, () => {
        const cb = this.opts.onKifuYaml
        if (!cb) return
        this.soundManager?.playSfx('ui-select')
        cb()
      })
    }
    if (this.opts.onReplay) {
      this.addRow('replay', true, () => {
        const cb = this.opts.onReplay
        if (!cb) return
        this.soundManager?.playSfx('ui-select')
        cb()
      })
    }
  }

  /** 操作行 1 件を作る (画像行、無ければテキストフォールバック)。 */
  private addRow(
    kind: ResultRowKind,
    isKifu: boolean,
    onFire: () => void
  ): void {
    const node = new Container()
    node.eventMode = 'static'
    node.cursor = this.inputActive ? 'pointer' : 'default'
    const tex = getResultRowTexture(this.language, kind)
    let sprite: Sprite | null = null
    let text: Text | null = null
    const displayWidth = 0
    if (tex) {
      sprite = new Sprite(tex)
      sprite.anchor.set(1, 0.5)
      node.addChild(sprite)
    } else {
      const label =
        kind === 'retry'
          ? t('resultRetry')
          : kind === 'yaml'
            ? t('kifuRow')
            : t('replayRow')
      text = new Text({ text: label, style: resultClickableStyle })
      text.anchor.set(1, 0.5)
      node.addChild(text)
    }
    // Issue #340: 構築時点では実効表示幅が未確定 (displayWidth = 0)
    // のため下限幅で置き、実幅は applyLayout が確定させる。
    const initialHitWidth = rowHitWidthPx(RESULT_ROW_HIT_WIDTH_PX, displayWidth)
    node.hitArea = new Rectangle(
      -initialHitWidth,
      -this.layout.rowPitchPx / 2,
      initialHitWidth,
      this.layout.rowPitchPx
    )
    const entry: RowEntry = {
      kind,
      node,
      sprite,
      text,
      displayWidth,
      isKifu,
      hovered: false,
    }
    node.alpha = resultRowTextAlpha(this.inputActive, isKifu)
    node.on('pointerover', () => {
      entry.hovered = true
      if (!this.inputActive) return
      this.applyHoverVisual(entry)
    })
    node.on('pointerout', () => {
      entry.hovered = false
      this.applyRestVisual(entry)
    })
    node.on('pointertap', () => {
      // 入力猶予期間中は発火しない (SFX も発火とセットで抑止、Issue #83)。
      if (this.isInInputGracePeriod()) return
      onFire()
    })
    this.rows.push(entry)
    this.addChild(node)
  }

  /** hover 表示 (画像行は tint、テキスト行はグロー強化 + alpha 1)。 */
  private applyHoverVisual(entry: RowEntry): void {
    if (entry.sprite) entry.sprite.tint = ROW_TINT_HOVER
    if (entry.text) entry.text.style = resultClickableHoverStyle
    entry.node.alpha = 1
  }

  /** 静止表示 (入力状態に応じた alpha へ戻す)。 */
  private applyRestVisual(entry: RowEntry): void {
    if (entry.sprite) entry.sprite.tint = ROW_TINT_NORMAL
    if (entry.text) entry.text.style = resultClickableStyle
    entry.node.alpha = resultRowTextAlpha(this.inputActive, entry.isKifu)
  }

  /**
   * レイアウトモードに応じた配置を適用する (Issue #97)。
   *
   * 配置の数値は layout.ts の `resultLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。見出し・情報ブロック・
   * 操作行は縦フレーム (420×740) 全体に広がって配置される。
   * 入力猶予期間や操作行の発火条件には一切触らない (再配置のみ)。
   */
  applyLayout(mode: LayoutMode): void {
    this.layoutMode = mode
    const layout = resultLayout(mode)
    this.layout = layout

    this.headline.y = layout.headlineY
    if (this.headline instanceof Sprite) {
      // 見出し画像 (Issue #208): 表示高さを HEADLINE_DISPLAY_HEIGHT_PX に
      // 揃えつつ、モード別の幅上限を超えないスケールにする。
      const tex = this.headline.texture
      if (tex.width > 0 && tex.height > 0) {
        const scale = Math.min(
          HEADLINE_DISPLAY_HEIGHT_PX / tex.height,
          HEADLINE_MAX_WIDTH_PX[mode] / tex.width
        )
        this.headline.scale.set(scale)
      }
    }
    // 情報ブロックは自身の applyLayout で再配置する (内部配置は
    // resultInfoLayout がモードごとに決める)。
    this.infoDisplay.applyLayout(layout)
    // BEST UPDATED! マーカー (Issue #45): 情報ブロックの統一
    // レイアウトは動かさず、最下行 (MOVES 行、中心 =
    // scoreY + 行ピッチ × 2.5) の下端のさらに下の空きへ置く
    // (根拠は BEST_UPDATED_GAP_PX のコメント参照)。横位置は
    // 見出し・情報ブロック (シングル) と同じ中央軸 (x = 0) に
    // 揃え、ブロック全体へのキャプションとして読ませる。
    if (this.bestMarker) {
      this.bestMarker.x = 0
      // マーカーの高さはここで 1 度だけ計測する。Canvas 計測が
      // できない環境 (jsdom 等) では例外でシーン構築自体が壊れない
      // よう、フォントサイズを名目高さとして使う (TitleScene の
      // BEST ラベル幅計測と同じ防御: 装飾要素の表示計測の失敗で
      // シーンは壊れない)。
      let markerHeight = BEST_UPDATED_FONT_SIZE_PX
      try {
        if (this.bestMarker.height > 0) markerHeight = this.bestMarker.height
      } catch {
        // 計測できない環境では名目高さのままにする。
      }
      this.bestMarker.y =
        layout.scoreY +
        RESULT_INFO_ROW_PITCH_PX * 2.5 +
        RESULT_INFO_GLYPH_HEIGHT_PX / 2 +
        BEST_UPDATED_GAP_PX +
        markerHeight / 2
    }
    // 左上の「タイトルへ」(Issue #235): ビュー左上から BackButton と
    // 同じマージンに置く (中心原点への変換は backNavPosition)。
    const navPos = backNavPosition(layout.viewW, layout.viewH)
    this.titleButton.x = navPos.x
    this.titleButton.y = navPos.y
    // 操作行は全行 (もう一度 → 棋譜 → リプレイ再生) が
    // 1 つの縦スタック (Issue #226 / #228): 右端 = rowsRightX、
    // 最下行の下端 = rowsBottomY (行数によらず固定、Issue #224 の
    // 不変条件)。各行の中心は resultRowCenterY が最下行から逆算する。
    // 画像はメイン段と同じ表示高さ (menuImageHeight 相当: landscape
    // 88 / portrait 84) へスケールする。例外はリプレイ行の EN ×
    // portrait のみ (Issue #280): 表示幅上限でキャップする
    // (`resultRowImageScale` 参照)。行の x / y / ピッチは例外でも
    // 変えない (hitArea は Issue #340 で表示幅へ追随させるが、
    // キャップ後の表示幅 404px は下限 520 未満のため結果は不変)。
    const menuImageHeight = mode === 'portrait' ? 84 : 88
    for (let i = 0; i < this.rows.length; i++) {
      const entry = this.rows[i]
      entry.node.x = layout.rowsRightX
      entry.node.y = resultRowCenterY(layout, i, this.rows.length)
      // Issue #340: 判定計算に使う実効表示幅。tex が有効
      // (width > 0 && height > 0) なときだけ entry.displayWidth を
      // 採用し、テクスチャ欠落・退化時は 0 とする (判定は下限へ
      // 戻る、DESIGN §3 の #337 以来の記述どおり)。entry.displayWidth
      // 自体は表示側 (スプライトのスケール・hover 下線) の保持値で、
      // tex 退化時も前回値を保持する仕様 (T280-S10) のため、ここでは
      // 書き換えず、判定へ渡す値だけを切り替える。
      let effectiveDisplayWidth = 0
      if (entry.sprite) {
        const tex = entry.sprite.texture
        if (tex.width > 0 && tex.height > 0) {
          const scale = resultRowImageScale(
            entry.kind,
            this.language,
            mode,
            tex.width,
            tex.height,
            menuImageHeight,
            layout.viewW
          )
          entry.sprite.scale.set(scale)
          entry.displayWidth = tex.width * scale
          effectiveDisplayWidth = entry.displayWidth
          // Issue #272: タイトルメイン段と同じインク補正 (キャンバス
          // 右端ではなくインク右端を両言語で揃える、和文は 0)。
          entry.sprite.x = resultRowInkShiftPx(
            this.language,
            entry.kind,
            menuImageHeight
          )
        }
      }
      // Issue #340: 判定幅は表示幅の確定後に決める (TitleScene の
      // #337 と同じ順序)。max(下限 520, 実効表示幅) とし、EN ×
      // landscape のリプレイ再生行 (表示幅 ≈567.26px) では判定も
      // ≈567.26px へ広がる。テキストフォールバック行は
      // 実効表示幅 = 0 のため下限のまま。
      const hitWidth = rowHitWidthPx(
        RESULT_ROW_HIT_WIDTH_PX,
        effectiveDisplayWidth
      )
      entry.node.hitArea = new Rectangle(
        -hitWidth,
        -layout.rowPitchPx / 2,
        hitWidth,
        layout.rowPitchPx
      )
    }
  }

  /**
   * 入力が有効な表示状態かどうか (Issue #197)。
   * 猶予期間中 (無効表示) は false、猶予明けに `update()` が反転させて
   * 以後は true。入力可否そのものは従来通り `isInInputGracePeriod()`
   * が決める (こちらは描画状態のキャッシュ)。
   */
  get isInputActive(): boolean {
    return this.inputActive
  }

  /** 情報ブロック (テスト・観測用、Issue #228)。 */
  get info(): ResultInfoDisplay {
    return this.infoDisplay
  }

  /** `BEST UPDATED!` マーカー (テスト・観測用、Issue #45)。無い結果では null。 */
  get bestUpdatedMarker(): Text | null {
    return this.bestMarker
  }

  /** 左上の「タイトルへ」(テスト・観測用、Issue #235)。 */
  get titleBackButton(): BackButton {
    return this.titleButton
  }

  /**
   * 入力猶予期間の終了を監視し、情報ブロックの明滅を進める
   * (Issue #197 / #228、main の Ticker から毎フレーム)。
   *
   * 猶予が明けた最初の呼び出しでだけ状態を反転させ、操作行を通常
   * 表示へ描き直す。明滅のフレーム時間は注入時計 `now()` の差分から
   * 導く (壁時計の絶対値には依存しない)。
   */
  update(): void {
    const now = this.now()
    const delta = Math.max(0, now - this.lastUpdateAt)
    this.lastUpdateAt = now
    this.infoDisplay.update(delta)
    this.updateUnderline()
    if (this.inputActive) return
    if (this.isInInputGracePeriod()) return
    this.inputActive = true
    // 左上の「タイトルへ」も同じ反転で有効化する (Issue #235):
    // 減光を通常表示へ戻し、BackButton 側の入力も有効にする。
    this.titleButton.alpha = resultRowTextAlpha(true, false)
    this.titleButton.setEnabled(true)
    // 反転の反映: 猶予中にポインタが乗ったままの行は hover 表示で、
    // それ以外は通常表示で描き直す (全行均一)。
    for (const entry of this.rows) {
      entry.node.cursor = 'pointer'
      if (entry.hovered) this.applyHoverVisual(entry)
      else this.applyRestVisual(entry)
    }
  }

  /** hover 中の画像行へ下線を追随させる (TitleScene と同じ応答)。 */
  private updateUnderline(): void {
    const hovered = this.inputActive
      ? this.rows.find(r => r.hovered)
      : undefined
    if (!hovered || !hovered.sprite) {
      this.underline.alpha = 0
      return
    }
    const menuImageHeight = this.layoutMode === 'portrait' ? 84 : 88
    // Issue #272: 下線の右端はインク補正でずれたキャンバス右端
    // (node.x + sprite.x) に合わせる。
    const right = hovered.node.x + (hovered.sprite?.x ?? 0)
    const y = hovered.node.y + menuImageHeight * 0.34
    this.underline.clear()
    this.underline
      .moveTo(right - hovered.displayWidth, y)
      .lineTo(right, y)
      .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
    this.underline.alpha = 0.85
  }

  /**
   * KeyboardManager の購読。
   * - confirm (Enter / Space) / restart (R) → onRestart
   * - cancel (Escape) → onTitle
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      // 入力猶予期間中は全コマンドを無視する (Issue #83)。
      if (this.isInInputGracePeriod()) return
      switch (cmd) {
        case 'restart':
        case 'confirm':
          this.soundManager?.playSfx('ui-select')
          this.opts.onRestart()
          break
        case 'cancel':
          this.soundManager?.playSfx('ui-select')
          this.opts.onTitle()
          break
        // 棋譜 (Issue #168): 1 / 2 は行がある場合だけ発火する。
        case 'select1':
          if (this.opts.onKifuYaml) {
            this.soundManager?.playSfx('ui-select')
            this.opts.onKifuYaml()
          }
          break
        case 'select2':
          if (this.opts.onReplay) {
            this.soundManager?.playSfx('ui-select')
            this.opts.onReplay()
          }
          break
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  /** 表示開始から `RESULT_INPUT_GRACE_MS` 未経過なら true (Issue #83)。 */
  private isInInputGracePeriod(): boolean {
    return this.now() - this.shownAt < RESULT_INPUT_GRACE_MS
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
