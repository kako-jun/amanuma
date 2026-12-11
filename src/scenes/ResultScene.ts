/**
 * リザルト画面 (Issue #21)。
 *
 * - 「クリア!」「ゲームオーバー」「あなたの勝ち」「あなたの負け」と score を表示
 * - 「もう一度」「タイトルへ」のグラスボタン (DESIGN.md 準拠)
 * - キーボード R / Enter で「もう一度」、Escape で「タイトルへ」
 * - 表示開始から `RESULT_INPUT_GRACE_MS` の間は入力を一切受け付けない
 *   (Issue #83: ゲームオーバーと同瞬間に表示されるため、プレイ中の
 *   連続タップがボタンに当たって意図せず遷移するのを防ぐ)。
 *   自動遷移は無く、猶予が過ぎても入力が無ければ何も起きない。
 * - 縦長ウィンドウでは縦フレーム (420×740) の portrait 構図になる
 *   (Issue #97)。配置は `layout.ts` の `resultLayout` が決め、
 *   `applyLayout(mode)` が反映する。シングル / 対戦とも同じ
 *   本シーンを使うため、両方のリザルトが portrait 対象になる。
 */
import { Container, Graphics, Sprite, Text } from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import {
  UI_BG,
  UI_PRIMARY,
  UI_SECONDARY,
  UI_TEXT_PRIMARY,
} from '../constants/colors'
import { getEnvTexture } from '../assets/plates'
import type { SoundManager } from '../audio/SoundManager'
import {
  coverScaleForView,
  resultLayout,
  type LayoutMode,
  type ResultLayout,
} from './layout'

// Issue #83: スコア制への是正で現行ルールから 'cleared' 結果は発生しなくなったが、
// 将来のパズルモード用に kind としては残す (GameStatus の 'cleared' と同じ理由)。
export type ResultKind = 'cleared' | 'gameover' | 'win' | 'lose'

export interface ResultSceneOptions {
  kind: ResultKind
  score?: number
  onRestart: () => void
  onTitle: () => void
  /**
   * 任意の SoundManager 注入 (Issue #22)。
   * 注入があれば、表示時に kind に応じた SFX (`puzzle-cleared` / `game-over`) を
   * 鳴らし、ボタン操作時に `ui-select` を鳴らす。
   *
   * 注 (S8): シングル (`gameover`) では PlayerBoard 側で既に
   * `game-over` を鳴らしているため、ResultScene からは
   * 鳴らさない (二重発火を防ぐ)。対戦 (`win` / `lose`) は VersusScene →
   * ResultScene 遷移で初めて勝敗が確定するため、ResultScene 側でのみ鳴らす。
   * (`cleared` は Issue #83 以降は将来のパズルモード用に残置。)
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
 * 表示開始からこの時間が経つまでは、ボタンの pointertap と
 * キーボード入力 (attachInputs の全コマンド) を一切受け付けない。
 * hover の見た目だけは猶予中も妨げない。
 */
export const RESULT_INPUT_GRACE_MS = 1000

interface ButtonAction {
  key: 'restart' | 'title'
  label: string
  centerX: number
  centerY: number
  graphics: Graphics
  text: Text
  hovered: boolean
}

const BUTTON_WIDTH = 220
const BUTTON_HEIGHT = 56
const BUTTON_GAP = 24
const BUTTON_RADIUS = 8

function headlineText(kind: ResultKind): string {
  switch (kind) {
    case 'cleared':
      return 'クリア!'
    case 'gameover':
      return 'ゲームオーバー'
    case 'win':
      return 'あなたの勝ち'
    case 'lose':
      return 'あなたの負け'
  }
}

export class ResultScene extends Container {
  private readonly opts: ResultSceneOptions
  private readonly buttons: ButtonAction[] = []
  private readonly soundManager: SoundManager | null
  private readonly now: () => number
  /** 表示開始時刻 (`now()` 基準、Issue #83)。 */
  private readonly shownAt: number
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: ResultLayout = resultLayout('landscape')
  private envSprite: Sprite | null = null
  private grade: Graphics | null = null
  private readonly headline: Text
  private readonly scoreText: Text | null = null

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
          // PlayerBoard 側で発火済み。ここでは鳴らさない。
          break
      }
    }

    const layout = this.layout

    // --- 全面写真 (full-bleed、TitleScene / OptionsScene と同じ手法、Issue #97) ---
    // 背景レイヤーは 1 つの Container にまとめ、最背面に置く。
    // プレートが無い環境 (テスト等) ではレイヤー自体を作らない。
    const envTex = getEnvTexture()
    if (envTex) {
      const bgLayer = new Container()
      const env = new Sprite(envTex)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      bgLayer.addChild(env)
      this.envSprite = env
      // 文字の可読性のための薄い紺のグレード (タイトル / 設定と同じ α0.28)。
      this.grade = new Graphics()
      bgLayer.addChild(this.grade)
      this.addChild(bgLayer)
    }

    // 見出し。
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

    // スコア (任意)。
    if (opts.score !== undefined) {
      const score = new Text({
        text: `SCORE: ${opts.score}`,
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

    // ボタン定義。
    const defs: { key: 'restart' | 'title'; label: string }[] = [
      { key: 'restart', label: 'もう一度 (R)' },
      { key: 'title', label: 'タイトルへ (Esc)' },
    ]
    for (let i = 0; i < defs.length; i++) {
      const cy = layout.buttonsStartY + i * (BUTTON_HEIGHT + BUTTON_GAP)
      this.addButton(defs[i].key, defs[i].label, 0, cy)
    }

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout('landscape')

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * レイアウトモードに応じた配置を適用する (Issue #97)。
   *
   * 配置の数値は layout.ts の `resultLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。背景写真は自ビューの
   * 寸法で cover 計算し直すため、縦フレーム (420×740) でも
   * フレーム全体を覆い、見出し・スコア・ボタンは縦フレーム
   * 全体に広がって配置される。入力猶予期間やボタンの発火条件には
   * 一切触らない (再配置のみ)。
   */
  applyLayout(mode: LayoutMode): void {
    const layout = resultLayout(mode)
    this.layout = layout

    if (this.envSprite) {
      const tex = this.envSprite.texture
      this.envSprite.scale.set(
        coverScaleForView(layout.viewW, layout.viewH, tex.width, tex.height)
      )
    }
    if (this.grade) {
      this.grade.clear()
      this.grade
        .rect(-layout.viewW / 2, -layout.viewH / 2, layout.viewW, layout.viewH)
        .fill({ color: UI_BG, alpha: 0.28 })
    }
    this.headline.y = layout.headlineY
    if (this.scoreText) this.scoreText.y = layout.scoreY
    for (let i = 0; i < this.buttons.length; i++) {
      const entry = this.buttons[i]
      entry.centerY = layout.buttonsStartY + i * (BUTTON_HEIGHT + BUTTON_GAP)
      entry.text.y = entry.centerY
      this.drawButton(entry)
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
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  private addButton(
    key: 'restart' | 'title',
    label: string,
    cx: number,
    cy: number
  ): void {
    const g = new Graphics()
    g.eventMode = 'static'
    g.cursor = 'pointer'

    const text = new Text({
      text: label,
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 16,
        fontWeight: '600',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
      },
    })
    text.anchor.set(0.5)
    text.x = cx
    text.y = cy

    const entry: ButtonAction = {
      key,
      label,
      centerX: cx,
      centerY: cy,
      graphics: g,
      text,
      hovered: false,
    }
    this.buttons.push(entry)
    this.addChild(g)
    this.addChild(text)
    this.drawButton(entry)

    g.on('pointerover', () => {
      entry.hovered = true
      this.drawButton(entry)
    })
    g.on('pointerout', () => {
      entry.hovered = false
      this.drawButton(entry)
    })
    g.on('pointertap', () => {
      // 入力猶予期間中は発火しない (SFX も発火とセットで抑止、Issue #83)。
      // pointerover / pointerout の hover 描画は猶予中も妨げない。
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

  private drawButton(entry: ButtonAction): void {
    const { graphics: g, centerX, centerY, hovered } = entry
    const x = centerX - BUTTON_WIDTH / 2
    const y = centerY - BUTTON_HEIGHT / 2
    const fillAlpha = hovered ? 0.35 : 0.2
    const borderAlpha = hovered ? 0.9 : 0.5
    const borderColor = hovered ? UI_SECONDARY : UI_PRIMARY
    g.clear()
    g.roundRect(x, y, BUTTON_WIDTH, BUTTON_HEIGHT, BUTTON_RADIUS)
      .fill({ color: UI_PRIMARY, alpha: fillAlpha })
      .stroke({ color: borderColor, width: 1, alpha: borderAlpha })
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
