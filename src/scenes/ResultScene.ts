/**
 * リザルト画面 (Issue #21)。
 *
 * - 「クリア!」「ゲームオーバー」「あなたの勝ち」「あなたの負け」と score を表示
 * - 操作要素はタイトルメインメニューと同じ見た目 (Issue #226):
 *   「もう一度」「タイトルへ」「棋譜 (YAML)」「リプレイ」は枠なしの
 *   文字行として 1 つの縦スタックに統一し、右下・右寄せで並べる
 *   (ボタン枠・センタリング・横並びは持たない)
 * - キーボード R / Enter で「もう一度」、Escape で「タイトルへ」
 * - 表示開始から `RESULT_INPUT_GRACE_MS` の間は入力を一切受け付けない
 *   (Issue #83: ゲームオーバーと同瞬間に表示されるため、プレイ中の
 *   連続タップがボタンに当たって意図せず遷移するのを防ぐ)。
 *   自動遷移は無く、猶予が過ぎても入力が無ければ何も起きない。
 * - 猶予期間中は操作行を薄くした無効表示にし、入力できる
 *   ようには見せない (Issue #197: 通常表示のままだと最初のタップが
 *   黙って捨てられ、反応しないように見えるため)。猶予が明けたら
 *   `update()` が通常表示へ 1 回だけ描き直す。
 * - 縦長ウィンドウでは縦フレーム (420×740) の portrait 構図になる
 *   (Issue #97)。配置は `layout.ts` の `resultLayout` が決め、
 *   `applyLayout(mode)` が反映する。シングル / 対戦とも同じ
 *   本シーンを使うため、両方のリザルトが portrait 対象になる。
 * - 操作行 (もう一度 / タイトルへ / 棋譜 / リプレイ) は Issue #224 で
 *   1 グループとして右下へ移し、Issue #226 で全行を枠なし文字行の
 *   縦スタックに統一した (グループ右端・最下行の下端はタイトル
 *   メニューと同じマージン基準、相対順序は不変)。
 *   見出し・スコア等の表示要素は動かさない。
 */
import { Container, Rectangle, Sprite, Text } from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { UI_TEXT_PRIMARY } from '../constants/colors'
import { clickableHoverTextStyle, clickableTextStyle } from './clickableStyle'
import type { SoundManager } from '../audio/SoundManager'
import {
  resultLayout,
  resultRowCenterY,
  type LayoutMode,
  type ResultLayout,
} from './layout'
import { formatElapsedMs } from '../game/mode'
import {
  getResultHeadingTexture,
  type ResultHeadingKind,
} from '../assets/plates'
import { getLanguage } from '../lib/language'
import { t } from '../lib/i18n'

// 'cleared' は汎用のクリア結果 (GameStatus の 'cleared' と対)。
// Issue #108 / #148: 'timeAttack' はタイムアタック (= お題ゲーム) の
// クリア結果で、結果として経過時間を表示する。
export type ResultKind = 'cleared' | 'gameover' | 'win' | 'lose' | 'timeAttack'

export interface ResultSceneOptions {
  kind: ResultKind
  score?: number
  /**
   * 経過時間 [ms] (Issue #108)。渡された場合はスコア行の位置に
   * `TIME: M:SS.mmm` を表示する。score と両方渡された場合は
   * 経過時間を優先する (タイムアタックの結果は時間)。
   */
  elapsedMs?: number
  /**
   * 使用手数 (Issue #176)。渡された場合は詳細行へ `N 手` として含める。
   * detailText が指定されている場合はそちらが優先する (問題結果の
   * `N 手 / SCORE: M` 形式は #169 で確定済みのため二重に足さない)。
   */
  moves?: number
  /**
   * 詳細行の文言を直接指定する (Issue #169: 問題挑戦では手数が
   * 第一の指標になるため、`N 手 / SCORE: M` の形で渡す)。
   * 指定時は elapsedMs / score より優先する。
   */
  detailText?: string
  onRestart: () => void
  onTitle: () => void
  /**
   * 棋譜 (Issue #168) の任意アクション。いずれかが渡された場合だけ、
   * アクション行の下に素のテキスト行として表示する (棋譜が無い結果では
   * 行自体を出さない)。キーボードは 1 = YAML / 2 = リプレイ。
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
   * 鳴らさない (二重発火を防ぐ)。対戦 (`win` / `lose`) は VersusScene →
   * ResultScene 遷移で初めて勝敗が確定するため、ResultScene 側でのみ鳴らす。
   * (シングルの `cleared` / `timeAttack` は PlayerBoard 側で発火済み。)
   */
  soundManager?: SoundManager | null
  /**
   * 任意の時刻ソース注入 (Issue #83)。
   * 表示開始時刻の記録と入力猶予期間の判定に使う。
   * 既定は `performance.now()` (BoardRenderer / WaterSurface と同じ流儀)。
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
 * 猶予期間中の無効表示のテキスト alpha (Issue #197)。
 * 全行のテキストを通常時より大きく下げ、「まだ押せない」ことが
 * 見た目で分かるようにする。猶予明けの通常表示は従来値
 * (アクション行 1.0、棋譜行 `KIFU_ROW_ALPHA`) に戻る。
 */
export const RESULT_DISABLED_TEXT_ALPHA = 0.35

/** 棋譜行テキストの通常時 alpha (Issue #168)。猶予中は `RESULT_DISABLED_TEXT_ALPHA`。 */
export const KIFU_ROW_ALPHA = 0.85

/**
 * 操作行テキストの alpha の選択 (Issue #226、Issue #197 の
 * `resultButtonVisual` の後継)。
 *
 * 入力が有効かどうかと行の種別から、静止時のテキスト alpha だけを
 * 決める純粋関数。枠・塗りは Issue #226 で廃止したため、返すのは
 * alpha のみ。猶予中 (`inputActive` が false) は全行が無効表示
 * ({@link RESULT_DISABLED_TEXT_ALPHA})。有効時はアクション行
 * (もう一度 / タイトルへ) が 1.0、棋譜行が {@link KIFU_ROW_ALPHA}。
 * hover 時は行側のハンドラが alpha を 1 へ上げる (この関数は
 * 静止時の値だけを担う)。Graphics を介さずに固定できるよう、
 * 選択ロジックだけを切り出してある。
 */
export function resultRowTextAlpha(
  inputActive: boolean,
  isKifuRow: boolean
): number {
  if (!inputActive) return RESULT_DISABLED_TEXT_ALPHA
  return isKifuRow ? KIFU_ROW_ALPHA : 1
}

interface ActionRow {
  key: 'restart' | 'title'
  text: Text
  /**
   * ポインタが行の上にあるか (Issue #226 レビューで復元)。
   * 入力状態によらず pointerover / pointerout で追跡する。猶予中は
   * 見た目 (スタイル・alpha) を一切変えないが、反転時にこの状態を
   * 見て hover 表示を即座に反映する (猶予前 #226 以前の挙動との parity)。
   */
  hovered: boolean
}

/**
 * 操作行のタップ判定の幅 [px] (Issue #226)。
 * 判定矩形は行の右端 (anchor (1, 0.5) の原点) から左へこの幅だけ
 * 張る。高さは layout.ts の行ピッチ (= タップ判定の高さ)。
 */
const RESULT_ROW_HIT_WIDTH_PX = 240

/** 操作行の共有クリック可能スタイル (Issue #198、16px)。 */
const resultClickableStyle = clickableTextStyle(16)
const resultClickableHoverStyle = clickableHoverTextStyle(16)

interface KifuRow {
  action: 'yaml' | 'replay'
  text: Text
  /** ポインタが行の上にあるか ({@link ActionRow.hovered} と同じ規律)。 */
  hovered: boolean
}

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
  private readonly actionRows: ActionRow[] = []
  private readonly soundManager: SoundManager | null
  private readonly now: () => number
  /** 表示開始時刻 (`now()` 基準、Issue #83)。 */
  private readonly shownAt: number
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
  /**
   * 見出し (Issue #208): 原則は生成画像の Sprite。テクスチャが
   * 未読み込み / 読み込み失敗 / テスト環境の場合は従来の Text に
   * フォールバックし、見出しが消えることはない。
   */
  private readonly headline: Sprite | Text
  private readonly scoreText: Text | null = null
  /** 棋譜アクション行 (Issue #168)。コールバックが無い場合は空。 */
  private readonly kifuRows: KifuRow[] = []

  constructor(opts: ResultSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null
    this.now = opts.now ?? (() => performance.now())
    this.shownAt = this.now()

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
    // スプライトは非インタラクティブ: Pixi の既定の振る舞いである
    // 'passive' (自身はイベントを出さず、自身へのヒットテストも
    // 行われない) を明示して固定し、リスナーも付けない。子を持たない
    // leaf なので、結果として一切のポインタ対象にならない。
    // テクスチャが無い場合だけ従来の Text 見出しに倒す。
    const headingTexture = getResultHeadingTexture(
      getLanguage(),
      headlineKind(opts.kind)
    )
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

    // スコア / 経過時間 (任意)。表示文はモードで決まる: タイムアタックは
    // 経過時間、それ以外はスコア (Issue #108、elapsedMs 優先の従来規則を
    // 維持する)。位置・スタイルは共通。
    // Issue #176: 手数が渡された場合は、その主表示の後ろへ ` / N 手` を
    // 付け足す (主表示が無い場合は手数だけの行にする)。これでリザルトの
    // スクリーンショットに手数が必ず残る。detailText 指定時
    // (問題結果、Issue #169) はそちらをそのまま使う (手数は既に含まれる)。
    const primaryText =
      opts.elapsedMs !== undefined
        ? `TIME: ${formatElapsedMs(opts.elapsedMs)}`
        : opts.score !== undefined
          ? `SCORE: ${opts.score}`
          : null
    const movesText =
      opts.moves !== undefined
        ? t('resultMoves', {
            moves:
              Number.isFinite(opts.moves) && opts.moves > 0
                ? Math.floor(opts.moves)
                : 0,
          })
        : null
    const detailText =
      opts.detailText !== undefined
        ? opts.detailText
        : primaryText !== null && movesText !== null
          ? `${primaryText} / ${movesText}`
          : (primaryText ?? movesText)
    if (detailText !== null) {
      const score = new Text({
        text: detailText,
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 24,
          fontWeight: '700',
          fill: UI_TEXT_PRIMARY,
          align: 'center',
        },
      })
      score.anchor.set(0.5)
      score.alpha = 0.85
      score.x = 0
      score.y = layout.scoreY
      this.scoreText = score
      this.addChild(score)
    }

    // アクション行定義 (もう一度 / タイトルへ)。位置は applyLayout が
    // 棋譜行と合わせた 1 スタックとして決める。
    const defs: { key: 'restart' | 'title'; label: string }[] = [
      { key: 'restart', label: t('resultRetry') },
      { key: 'title', label: t('resultToTitle') },
    ]
    for (const def of defs) {
      this.addActionRow(def.key, def.label)
    }

    // 棋譜行 (Issue #168): アクション行と同じ枠なし文字行として、
    // スタックの続きに置く (Issue #226)。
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
   * 都度読むため、差し替えだけで有効になる。
   */
  setKifuActions(actions: {
    onKifuYaml?: () => void
    onReplay?: () => void
  }): void {
    this.opts.onKifuYaml = actions.onKifuYaml
    this.opts.onReplay = actions.onReplay
    if (this.kifuRows.length === 0) {
      this.addKifuRows()
      this.applyLayout(this.layoutMode)
    }
  }

  /** 棋譜行を opts のコールバックから作る (ある分だけ)。 */
  private addKifuRows(): void {
    const kifuDefs: {
      action: KifuRow['action']
      label: string
      cb?: () => void
    }[] = [
      { action: 'yaml', label: t('kifuYamlRow'), cb: this.opts.onKifuYaml },
      { action: 'replay', label: t('replayRow'), cb: this.opts.onReplay },
    ]
    for (const def of kifuDefs) {
      if (!def.cb) continue
      const action = def.action
      // 棋譜行のスタイルは clickableStyle.ts の共有スタイル (Issue #198、
      // サイズのみ 16px)。hover でグローを強める応答を今回から付ける。
      const rowText = new Text({
        text: def.label,
        style: resultClickableStyle,
      })
      // Issue #224: 棋譜行はグループ右端揃え (anchor (1, 0.5))。
      rowText.anchor.set(1, 0.5)
      rowText.x = 0
      // タップ判定はアクション行と均一に、右端から左へ張る矩形
      // (高さ = 行ピッチ、Issue #226)。
      rowText.hitArea = new Rectangle(
        -RESULT_ROW_HIT_WIDTH_PX,
        -this.layout.rowPitchPx / 2,
        RESULT_ROW_HIT_WIDTH_PX,
        this.layout.rowPitchPx
      )
      // 猶予中は無効表示、猶予明けに作られた行は通常表示 (Issue #197)。
      rowText.alpha = resultRowTextAlpha(this.inputActive, true)
      rowText.eventMode = 'static'
      // カーソルも入力状態に合わせる (Issue #197): 猶予中は 'default'、
      // 有効化後は 'pointer' (`update()` の反転でも切り替える)。
      rowText.cursor = this.inputActive ? 'pointer' : 'default'
      // hover のグロー強化 (Issue #198) は入力が有効なときだけ見た目に
      // 効かせる (Issue #197: 猶予中は hover してもハイライトしない、
      // アクション行と同じ規律)。ただし hover 状態そのものは入力状態に
      // よらず追跡し、反転時にポインタが残っていれば hover 表示を即座に
      // 反映する (Issue #226 レビュー)。alpha の戻し先も入力状態に
      // 合わせる (有効時 `KIFU_ROW_ALPHA`、猶予中は無効表示)。
      const entry: KifuRow = {
        action: def.action,
        text: rowText,
        hovered: false,
      }
      rowText.on('pointerover', () => {
        entry.hovered = true
        if (!this.inputActive) return
        rowText.style = resultClickableHoverStyle
        rowText.alpha = 1
      })
      rowText.on('pointerout', () => {
        entry.hovered = false
        rowText.style = resultClickableStyle
        rowText.alpha = resultRowTextAlpha(this.inputActive, true)
      })
      rowText.on('pointertap', () => {
        if (this.isInInputGracePeriod()) return
        // コールバックは発火時点で opts から引く (setKifuActions の
        // 後付け・差し替えに追随するため、キーボード経路と同じ)。
        const cb = action === 'yaml' ? this.opts.onKifuYaml : this.opts.onReplay
        if (!cb) return
        this.soundManager?.playSfx('ui-select')
        cb()
      })
      this.kifuRows.push(entry)
      this.addChild(rowText)
    }
  }

  /**
   * レイアウトモードに応じた配置を適用する (Issue #97)。
   *
   * 配置の数値は layout.ts の `resultLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。見出し・スコア・操作行は
   * 縦フレーム (420×740) 全体に広がって配置される。背景はシーン
   * 自身では持たず、ステージの backdrop がビュー寸法へ cover される
   * (main.ts の `refreshLayout()`)。入力猶予期間や操作行の発火条件
   * には一切触らない (再配置のみ)。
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
    if (this.scoreText) this.scoreText.y = layout.scoreY
    // 操作行は全行 (もう一度 → タイトルへ → 棋譜 → リプレイ) が
    // 1 つの枠なし縦スタック (Issue #226): 右端 = rowsRightX、
    // 最下行の下端 = rowsBottomY (行数によらず固定、Issue #224 の
    // 不変条件)。各行の中心は resultRowCenterY が最下行から逆算する。
    const rows: Text[] = [
      ...this.actionRows.map(r => r.text),
      ...this.kifuRows.map(r => r.text),
    ]
    for (let i = 0; i < rows.length; i++) {
      rows[i].x = layout.rowsRightX
      rows[i].y = resultRowCenterY(layout, i, rows.length)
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

  /**
   * 入力猶予期間の終了を監視する (Issue #197、main の Ticker から毎フレーム)。
   *
   * 猶予中は何もしない。猶予が明けた最初の呼び出しでだけ状態を反転させ、
   * 操作行を通常表示へ描き直す。以後は反転済みなので描き直しは
   * 二度と起きない。
   */
  update(): void {
    if (this.inputActive) return
    if (this.isInInputGracePeriod()) return
    this.inputActive = true
    // 反転の反映 (Issue #226 レビュー): 猶予中にポインタが乗ったままの
    // 行は hover 表示 (hover スタイル + alpha 1) で、それ以外は通常表示
    // (base スタイル + 静止時 alpha) で描き直す。アクション行・棋譜行で
    // 均一に扱う。
    for (const row of this.actionRows) {
      row.text.cursor = 'pointer'
      if (row.hovered) {
        row.text.style = resultClickableHoverStyle
        row.text.alpha = 1
      } else {
        row.text.style = resultClickableStyle
        row.text.alpha = resultRowTextAlpha(true, false)
      }
    }
    for (const row of this.kifuRows) {
      row.text.cursor = 'pointer'
      if (row.hovered) {
        row.text.style = resultClickableHoverStyle
        row.text.alpha = 1
      } else {
        row.text.style = resultClickableStyle
        row.text.alpha = resultRowTextAlpha(true, true)
      }
    }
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

  private addActionRow(key: 'restart' | 'title', label: string): void {
    // アクション行は棋譜行と同じ枠なし文字行 (Issue #226): 共有
    // クリック可能スタイル (Issue #198、16px)、右端揃え
    // anchor (1, 0.5)、判定は右端から左へ張る矩形。
    const text = new Text({
      text: label,
      style: resultClickableStyle,
    })
    text.anchor.set(1, 0.5)
    text.hitArea = new Rectangle(
      -RESULT_ROW_HIT_WIDTH_PX,
      -this.layout.rowPitchPx / 2,
      RESULT_ROW_HIT_WIDTH_PX,
      this.layout.rowPitchPx
    )
    text.alpha = resultRowTextAlpha(this.inputActive, false)
    text.eventMode = 'static'
    // カーソルも入力状態に合わせる (Issue #197): 猶予中は 'default'、
    // 有効化後は 'pointer' (`update()` の反転でも切り替える)。
    text.cursor = this.inputActive ? 'pointer' : 'default'

    const entry: ActionRow = { key, text, hovered: false }
    this.actionRows.push(entry)
    this.addChild(text)

    // hover のグロー強化は入力が有効なときだけ見た目に効かせる
    // (Issue #197 の規律、棋譜行と同じ)。hover 状態そのものは入力状態に
    // よらず追跡し、反転時にポインタが残っていれば hover 表示を即座に
    // 反映する (Issue #226 レビュー)。alpha の戻し先は入力状態に従う。
    text.on('pointerover', () => {
      entry.hovered = true
      if (!this.inputActive) return
      text.style = resultClickableHoverStyle
      text.alpha = 1
    })
    text.on('pointerout', () => {
      entry.hovered = false
      text.style = resultClickableStyle
      text.alpha = resultRowTextAlpha(this.inputActive, false)
    })
    text.on('pointertap', () => {
      // 入力猶予期間中は発火しない (SFX も発火とセットで抑止、Issue #83)。
      if (this.isInInputGracePeriod()) return
      this.soundManager?.playSfx('ui-select')
      if (entry.key === 'restart') this.opts.onRestart()
      else this.opts.onTitle()
    })
  }

  /** 表示開始から `RESULT_INPUT_GRACE_MS` 未経過なら true (Issue #83)。 */
  private isInInputGracePeriod(): boolean {
    return this.now() - this.shownAt < RESULT_INPUT_GRACE_MS
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
