/**
 * 棋譜リプレイ再生画面 (Issue #168、Issue #199 で全面改修)。
 *
 * `simulateKifu` が再計算したスナップショット列を、ライブのゲームと
 * 同じ構成 (PlayerBoard: ビーカープレート / ビーカー枠 / 水面・泡の
 * 演出 / Next パネル) で 1 手ずつ表示する読み取り専用ビュー。
 * 旧実装は素の BoardRenderer だけを置いていたため、ビーカーも
 * Next 表示も描かれなかった (Issue #199)。
 *
 * 盤面の進行は一切させない: 各 PlayerBoard は初期化直後に
 * `freezeForResult` で凍結し、ステップ切り替えは
 * `PlayerBoard.showReplayState` で表示局面だけを差し替える。
 * 描画はスナップ表示 (コンストラクタの `snapRenderer`) で、バネ補間を
 * 使わないため、ステップを切り替えても盤面の位置・ブロックの描画位置
 * は 1px も動かない (旧実装は setState のたびに全セルの補間状態が
 * 作り直され、盤面全体が跳ねて見えた)。
 *
 * 操作はタッチ (スマートフォン) を標準とする: 右下の縦スタックに
 * 「前へ / 一時停止・再生 / 次へ / タイトルへ」のタップ可能な枠なし
 * テキスト行を上からこの順で並べる (Issue #226: タイトルメインメニュー
 * と同じ見た目・配置の流儀。横並び行は持たない)。キーボード
 * (←/→/Esc) も従来通り裏で効くが、キー名の注記は画面に出さない
 * (Issue #199)。
 *
 * 配置はシーン中心原点: 盤面配置は layout.ts の `singleLayout` /
 * `versusLayout` (ビュー左上原点) を中心原点へ変換して使い、
 * ライブのゲーム画面と同じ下端アンカーの構図にする。操作スタックは
 * layout.ts の `replayControlsStack` が決める (右下・右寄せ・縦積み、
 * 最下行 = タイトルへ)。ステップ表示は表示要素のため従来通り
 * 盤面上端より上の帯に置く。
 */
import { Container, Rectangle, Text, type Ticker } from 'pixi.js'
import type { GameState } from '../types/GameState'
import { CELL_SIZE, UI_TEXT_PRIMARY } from '../constants/colors'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { PlayerBoard } from './PlayerBoard'
import {
  replayControlsStack,
  singleLayout,
  versusLayout,
  VIEW_H,
  VIEW_W,
} from './layout'
import {
  clickableHoverTextStyle,
  clickableTextStyle,
} from './clickableStyle'
import { t } from '../lib/i18n'
import { onLanguageChange } from '../lib/language'

/** 自動送りの間隔 [ms] (Issue #168)。 */
export const REPLAY_STEP_INTERVAL_MS = 800

/** ステップ表示の中心 y (シーン中心原点)。 */
const STEP_LABEL_Y = -300
/** 操作ボタンのタップ判定の高さ [px] (最小タップターゲット 44px 以上)。 */
const CONTROL_HIT_HEIGHT_PX = 48
/** 操作ボタンのフォントサイズ [px] (共有スタイルへ渡す唯一の可変要素)。 */
const CONTROL_FONT_SIZE_PX = 20

export interface ReplaySceneOptions {
  /** 終了 (「タイトルへ」ボタン / Esc) の通知先。 */
  onExit: () => void
}

/**
 * 操作ボタンのスタイルは共有のクリック可能テキストスタイル
 * (Issue #198、clickableStyle.ts) を使う。サイズだけ 20px を指定し、
 * 書体・ウェイト・色・グローはタイトルメニュー画像の印象に統一する
 * (DESIGN.md §3: ローカルにスタイルを書かない)。
 */
const buttonBaseStyle = clickableTextStyle(CONTROL_FONT_SIZE_PX)
const buttonHoverStyle = clickableHoverTextStyle(CONTROL_FONT_SIZE_PX)

interface ControlButton {
  container: Container
  text: Text
  /** スタックのタップ判定の幅 [px] (右端から左へ張る)。 */
  slotWidthPx: number
}

export class ReplayScene extends Container {
  private readonly opts: ReplaySceneOptions
  private boards: PlayerBoard[] = []
  /** steps[0] = 初期局面、steps[i] = i 手目の直後。 */
  private steps: GameState[][] = []
  private stepIndex = 0
  private elapsedSinceStepMs = 0
  /** 自動送りの一時停止 (Issue #199)。入場時は false = 自動再生。 */
  private paused = false
  private readonly stepLabel: Text
  private readonly boardLayer = new Container()
  private readonly prevButton: ControlButton
  private readonly playPauseButton: ControlButton
  private readonly nextButton: ControlButton
  private readonly exitButton: ControlButton
  private readonly unsubLanguage: () => void

  constructor(opts: ReplaySceneOptions) {
    super()
    this.opts = opts

    const label = new Text({
      text: '',
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 20,
        fontWeight: '700',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
      },
    })
    label.anchor.set(0.5)
    label.y = STEP_LABEL_Y
    this.stepLabel = label
    this.addChild(this.boardLayer)
    this.addChild(label)

    // 操作行 (Issue #199): 前へ / 一時停止・再生 / 次へ / タイトルへ。
    // 全て pointertap だけで操作でき、キーボードは不要。
    const back = this.makeButton(t('replayPrev'), 96, () => this.stepBack())
    this.prevButton = back
    const playPause = this.makeButton(t('replayPause'), 128, () =>
      this.togglePlayPause()
    )
    this.playPauseButton = playPause
    const forward = this.makeButton(t('replayNext'), 96, () =>
      this.stepForward()
    )
    this.nextButton = forward
    // 終了ボタンのスロットは広めに取る: 英語の 'BACK TO TITLE' は
    // 20px では 128px に収まらず、判定外へ字形がはみ出すため (レビュー nit)。
    const exit = this.makeButton(t('replayToTitle'), 160, () =>
      this.opts.onExit()
    )
    this.exitButton = exit
    const buttons = [back, playPause, forward, exit]
    // 操作要素は右下の縦スタック (Issue #226): スタックの右端・
    // 各行の中心 y は layout.ts の純粋ヘルパーが決め、ボタンは
    // 上→下の順序 (前へ / 一時停止・再生 / 次へ / タイトルへ、
    // 最下行がタイトルへ) で右端に揃えて並べる。各コンテナは
    // (右端, 行中心) に置き、テキストは右端アンカーで左へ伸びる。
    const stack = replayControlsStack(
      VIEW_W,
      VIEW_H,
      CONTROL_HIT_HEIGHT_PX,
      buttons.length
    )
    for (let i = 0; i < buttons.length; i++) {
      buttons[i].container.x = stack.rightX
      buttons[i].container.y = stack.rowCenterYs[i]
      this.addChild(buttons[i].container)
    }

    // 本シーンは main.ts が 1 度だけ生成して使い回すため、言語変更を
    // 購読して操作ボタンと表示中のステップ表示をその場で差し替える
    // (Issue #203 の購読と同じ流儀、Issue #199 でボタン化に追随)。
    this.unsubLanguage = onLanguageChange(() => {
      this.prevButton.text.text = t('replayPrev')
      this.playPauseButton.text.text = this.paused
        ? t('replayResume')
        : t('replayPause')
      this.nextButton.text.text = t('replayNext')
      this.exitButton.text.text = t('replayToTitle')
      // ステップが読み込まれていれば表示中のラベルも更新する
      // (showStep はデータが無いとき内部で何もしない)。
      this.showStep()
    })
  }

  /**
   * タップ可能な枠なしテキスト行を作る (Issue #226)。
   * テキストは右端アンカー (1, 0.5) でコンテナ原点 (= スタックの
   * 右端) から左へ伸び、判定はスロット幅ぶん左へ張る矩形
   * (高さ 48px = 行ピッチ)。
   */
  private makeButton(
    label: string,
    slotWidthPx: number,
    onTap: () => void
  ): ControlButton {
    const container = new Container()
    const text = new Text({ text: label, style: buttonBaseStyle })
    text.anchor.set(1, 0.5)
    text.eventMode = 'static'
    text.cursor = 'pointer'
    text.hitArea = new Rectangle(
      -slotWidthPx,
      -CONTROL_HIT_HEIGHT_PX / 2,
      slotWidthPx,
      CONTROL_HIT_HEIGHT_PX
    )
    text.on('pointerover', () => {
      text.style = buttonHoverStyle
    })
    text.on('pointerout', () => {
      text.style = buttonBaseStyle
    })
    text.on('pointertap', onTap)
    container.addChild(text)
    return { container, text, slotWidthPx }
  }

  /**
   * 再生データをセットする。`initialStates` がステップ 0、
   * `snapshots` (着手ごとの全プレイヤー局面) がそれに続く。
   * 入場時は自動再生 (一時停止しない) 状態に戻る。
   */
  setReplay(initialStates: GameState[], snapshots: GameState[][]): void {
    this.steps = [initialStates, ...snapshots]
    this.stepIndex = 0
    this.elapsedSinceStepMs = 0
    this.setPaused(false)
    for (const b of this.boards) b.destroy({ children: true })
    this.boards = []
    this.boardLayer.removeChildren()

    const playerCount = initialStates.length
    const boardW = (initialStates[0]?.cols ?? 0) * CELL_SIZE
    const boardH = (initialStates[0]?.rows ?? 0) * CELL_SIZE
    // ライブのゲーム画面と同じレイアウト関数で盤面左上 (ビュー座標) を
    // 決め、シーン中心原点へ変換する。Next パネルは PlayerBoard が
    // 盤面右外へ自前で置く (対戦では P1 のパネルが 2 盤面の間に収まる)。
    const positions =
      playerCount === 2
        ? (() => {
            const v = versusLayout(boardW, boardH)
            return [
              { x: v.p1BoardX, y: v.boardY },
              { x: v.p2BoardX, y: v.boardY },
            ]
          })()
        : [singleLayout('landscape', boardW, boardH)].map(l => ({
            x: l.boardX,
            y: l.boardY,
          }))
    for (let p = 0; p < playerCount; p++) {
      const board = new PlayerBoard({}, null, { snapRenderer: true })
      board.initWithState(initialStates[p])
      // 凍結して以後は描画のみ (落下・連鎖・スポーンは進めない)。
      board.freezeForResult()
      board.x = positions[p].x - VIEW_W / 2
      board.y = positions[p].y - VIEW_H / 2
      this.boards.push(board)
      this.boardLayer.addChild(board)
    }
    this.showStep()
  }

  /** 現在のステップ番号 (0 = 初期局面)。 */
  get currentStep(): number {
    return this.stepIndex
  }

  /** 総ステップ数 (初期局面を含む)。 */
  get stepCount(): number {
    return this.steps.length
  }

  /** 自動送りが一時停止中か (Issue #199)。 */
  get isPaused(): boolean {
    return this.paused
  }

  /** 自動送りの一時停止 / 再開を切り替える。 */
  togglePlayPause(): void {
    this.setPaused(!this.paused)
  }

  private setPaused(paused: boolean): void {
    this.paused = paused
    this.elapsedSinceStepMs = 0
    this.playPauseButton.text.text = paused
      ? t('replayResume')
      : t('replayPause')
  }

  /** 1 手進める (末尾では止まる)。 */
  stepForward(): void {
    if (this.stepIndex < this.steps.length - 1) {
      this.stepIndex++
      this.elapsedSinceStepMs = 0
      this.showStep()
    }
  }

  /** 1 手戻す (先頭では止まる)。 */
  stepBack(): void {
    if (this.stepIndex > 0) {
      this.stepIndex--
      this.elapsedSinceStepMs = 0
      this.showStep()
    }
  }

  /**
   * 駆動 (main の Ticker から、リプレイ画面がアクティブな間だけ
   * 呼ばれる)。自動送りは一時停止中・末尾では進まない (巻き戻さない)。
   * 盤面の描画更新 (水面・泡などの演出) は一時停止中も続ける。
   */
  update(deltaMS: number): void {
    if (this.steps.length > 0 && !this.paused) {
      if (this.stepIndex < this.steps.length - 1) {
        this.elapsedSinceStepMs += deltaMS
        if (this.elapsedSinceStepMs >= REPLAY_STEP_INTERVAL_MS) {
          this.stepForward()
        }
      }
    }
    const ticker = { deltaMS } as Ticker
    for (const b of this.boards) b.update(ticker)
  }

  /** KeyboardManager の購読: ←/→ でステップ、Esc で終了 (画面に注記は出さない)。 */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      switch (cmd) {
        case 'right':
        case 'confirm':
          this.stepForward()
          break
        // select4 は数字キー 4 (Issue #187)。再生中は従来通り左 (Issue #84)。
        case 'left':
        case 'select4':
          this.stepBack()
          break
        case 'cancel':
          this.opts.onExit()
          break
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  private showStep(): void {
    const states = this.steps[this.stepIndex]
    if (!states) return
    for (let p = 0; p < this.boards.length; p++) {
      this.boards[p].showReplayState(states[p])
    }
    const total = this.steps.length - 1
    this.stepLabel.text =
      this.stepIndex === 0
        ? t('replayInitialStep', { total })
        : t('replayStep', { step: this.stepIndex, total })
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.unsubLanguage()
    super.destroy(options ?? { children: true })
  }
}
