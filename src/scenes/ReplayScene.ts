/**
 * 棋譜リプレイ再生画面 (Issue #168)。
 *
 * `simulateKifu` が再計算したスナップショット列を `BoardRenderer`
 * (読み取り専用表示) で 1 手ずつ表示する。自動送り (既定で
 * {@link REPLAY_STEP_INTERVAL_MS} ごと) と手動ステップ (前 / 次)、
 * 終了 (タイトルへ) だけを持つ読み取り専用ビューで、ライブのゲーム
 * へ入力を転送することは一切ない。
 *
 * 配置はシーン中心原点: シングルは盤面 1 つを中央に、対戦は 2 盤面を
 * 横並びにする。ステップ表示と操作ヒントは素のテキスト。
 */
import { Container, Text } from 'pixi.js'
import type { GameState } from '../types/GameState'
import { CELL_SIZE, UI_TEXT_PRIMARY } from '../constants/colors'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { BoardRenderer } from './BoardRenderer'
import { clickableHoverTextStyle, clickableTextStyle } from './clickableStyle'
import { t } from '../lib/i18n'
import { onLanguageChange } from '../lib/language'

/** 自動送りの間隔 [ms] (Issue #168)。 */
export const REPLAY_STEP_INTERVAL_MS = 800

/** 対戦再生時の 2 盤面の間隔 [px] (VersusScene のレイアウトと同値)。 */
const REPLAY_VERSUS_GAP_PX = 96

export interface ReplaySceneOptions {
  /** 終了 (Esc / 「タイトルへ」行) の通知先。 */
  onExit: () => void
}

export class ReplayScene extends Container {
  private readonly opts: ReplaySceneOptions
  private renderers: BoardRenderer[] = []
  /** steps[0] = 初期局面、steps[i] = i 手目の直後。 */
  private steps: GameState[][] = []
  private stepIndex = 0
  private elapsedSinceStepMs = 0
  private readonly stepLabel: Text
  private readonly hintText: Text
  private readonly exitText: Text
  /** 言語変更の購読解除 (Issue #203)。 */
  private readonly unsubLanguage: () => void
  private boardLayer = new Container()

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
    label.y = -290
    this.stepLabel = label
    this.addChild(this.boardLayer)
    this.addChild(label)

    const hint = new Text({
      text: t('replayHint'),
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 14,
        fontWeight: '600',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
      },
    })
    hint.anchor.set(0.5)
    hint.y = 290
    hint.alpha = 0.7
    this.hintText = hint
    this.addChild(hint)

    // 終了行のスタイルは clickableStyle.ts の共有スタイル (Issue #198、
    // サイズのみ 16px)。hover でグローを強める応答を今回から付ける。
    const exitBaseStyle = clickableTextStyle(16)
    const exitHoverStyle = clickableHoverTextStyle(16)
    const exitText = new Text({
      text: t('replayToTitle'),
      style: exitBaseStyle,
    })
    exitText.anchor.set(0.5)
    exitText.y = 258
    exitText.eventMode = 'static'
    exitText.cursor = 'pointer'
    exitText.on('pointerover', () => {
      exitText.style = exitHoverStyle
    })
    exitText.on('pointerout', () => {
      exitText.style = exitBaseStyle
    })
    exitText.on('pointertap', () => this.opts.onExit())
    this.exitText = exitText
    this.addChild(exitText)

    // 本シーンは main.ts が 1 度だけ生成して使い回すため、言語変更を
    // 購読して静的テキストと表示中のステップ表示をその場で差し替える
    // (Issue #203、OptionsScene / BackButton の購読と同じ流儀)。
    this.unsubLanguage = onLanguageChange(() => {
      this.hintText.text = t('replayHint')
      this.exitText.text = t('replayToTitle')
      // ステップが読み込まれていれば表示中のラベルも更新する
      // (showStep はデータが無いとき内部で何もしない)。
      this.showStep()
    })
  }

  /**
   * 再生データをセットする。`initialStates` がステップ 0、
   * `snapshots` (着手ごとの全プレイヤー局面) がそれに続く。
   */
  setReplay(initialStates: GameState[], snapshots: GameState[][]): void {
    this.steps = [initialStates, ...snapshots]
    this.stepIndex = 0
    this.elapsedSinceStepMs = 0
    for (const r of this.renderers) r.destroy({ children: true })
    this.renderers = []
    this.boardLayer.removeChildren()

    const playerCount = initialStates.length
    const boardW = (initialStates[0]?.cols ?? 0) * CELL_SIZE
    const boardH = (initialStates[0]?.rows ?? 0) * CELL_SIZE
    const totalW =
      playerCount === 2 ? boardW * 2 + REPLAY_VERSUS_GAP_PX : boardW
    for (let p = 0; p < playerCount; p++) {
      const renderer = new BoardRenderer(initialStates[p], {
        cellSize: CELL_SIZE,
      })
      renderer.x = -totalW / 2 + p * (boardW + REPLAY_VERSUS_GAP_PX)
      renderer.y = -boardH / 2
      this.renderers.push(renderer)
      this.boardLayer.addChild(renderer)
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
   * 自動送りの駆動 (main の Ticker から、リプレイ画面がアクティブな
   * 間だけ呼ばれる)。末尾に着いたら自動送りは止まる (巻き戻さない)。
   */
  update(deltaMS: number): void {
    if (this.steps.length === 0) return
    if (this.stepIndex >= this.steps.length - 1) return
    this.elapsedSinceStepMs += deltaMS
    if (this.elapsedSinceStepMs >= REPLAY_STEP_INTERVAL_MS) {
      this.stepForward()
    }
    for (const r of this.renderers) r.update()
  }

  /** KeyboardManager の購読: ←/→ でステップ、Esc で終了。 */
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
    for (let p = 0; p < this.renderers.length; p++) {
      this.renderers[p].setState(states[p])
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
