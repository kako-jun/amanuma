/**
 * 設定 (オプション) 画面 (Issue #85)。
 *
 * タイトル画面右上の MuteButton の「ON」が何の切替か分かりにくいという
 * 指摘を受け、タイトルから開ける設定画面として新設した。
 * プレイヤーが変更できる設定は現状サウンドのミュートのみ
 * (SoundManager が保持し、`amanuma_muted` に永続化する)。
 * 他の設定項目は存在しないので、ここにも足さない。
 *
 * デザインは TitleScene と同じ言語 (DESIGN.md「凝っているがシンプル」):
 * - 全面に環境写真プレート + 紺グレード (α0.28) で可読性確保。
 * - 見出しは小さな「設定」のみ。説明文は足さない。
 * - 設定行・「もどる」行は素のテキスト (20px、letter-spacing 6、枠なし)。
 *   hover でグロー + 下線、タップ判定は行全体。
 *
 * 状態は持たない: 表示は SoundManager の現在値だけから描き、
 * 変化は `SoundManager.onMuteChange` で受けて即再描画する
 * (MuteButton と同じ同期方式。設定画面で切り替えると MuteButton の
 * 表示も同じ通知で追随する)。
 *
 * キーボード: `cancel` (Esc) → もどる、`confirm` (Enter) → サウンド切替。
 */
import {
  Container,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  TextStyle,
} from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { UI_BG, UI_SECONDARY, UI_TEXT_PRIMARY } from '../constants/colors'
import { getEnvTexture } from '../assets/plates'
import type { SoundManager } from '../audio/SoundManager'
import { VIEW_H, VIEW_W } from './layout'

export interface OptionsSceneOptions {
  /** タイトルへ戻る通知。 */
  onBack: () => void
  /**
   * 任意の SoundManager 注入。
   * null の場合はサウンド行を ON 表示のままにし、切替は no-op
   * (既存シーンの null 許容の流儀に合わせる)。
   */
  soundManager?: SoundManager | null
}

/** 見出し・設定行・もどる行の y (OptionsScene ローカル座標、中心 = 画面中心)。 */
const HEADING_Y = -110
const SOUND_ROW_Y = 0
const BACK_ROW_Y = 64
const ROW_HEIGHT = 46

const rowBaseStyle = new TextStyle({
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 20,
  fontWeight: '600',
  fill: UI_TEXT_PRIMARY,
  align: 'center',
  letterSpacing: 6,
})
const rowHoverStyle = new TextStyle({
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 20,
  fontWeight: '600',
  fill: 0xd9fbff,
  align: 'center',
  letterSpacing: 6,
  dropShadow: {
    color: UI_SECONDARY,
    alpha: 0.85,
    blur: 8,
    angle: 0,
    distance: 0,
  },
})

export class OptionsScene extends Container {
  private readonly opts: OptionsSceneOptions
  private readonly soundManager: SoundManager | null
  private readonly soundText: Text
  private readonly underline: Graphics
  private readonly unsubMute: (() => void) | null

  constructor(opts: OptionsSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null

    // --- 全面写真 (full-bleed、TitleScene と同じ手法) ---
    const envTex = getEnvTexture()
    if (envTex) {
      const env = new Sprite(envTex)
      const scale = Math.max(VIEW_W / envTex.width, VIEW_H / envTex.height)
      env.scale.set(scale)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      this.addChild(env)
      const grade = new Graphics()
      grade
        .rect(-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H)
        .fill({ color: UI_BG, alpha: 0.28 })
      this.addChild(grade)
    }

    // --- 見出し (最小限) ---
    const heading = new Text({
      text: '設定',
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 15,
        fontWeight: '600',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
        letterSpacing: 14,
      },
    })
    heading.anchor.set(0.5)
    heading.alpha = 0.78
    heading.x = 7 // letterSpacing の右余りを相殺して光学中央へ (TitleScene と同じ)
    heading.y = HEADING_Y
    this.addChild(heading)

    // --- hover 下線 (TitleScene と同じ応答) ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    // --- サウンド行 ---
    this.soundText = this.addRow(SOUND_ROW_Y, () => this.toggleSound())
    this.refreshSoundLabel()

    // --- もどる行 ---
    this.addRow(BACK_ROW_Y, () => this.back(), 'もどる')

    // MuteButton 等の外部からの切替にも表示を追随させる。
    this.unsubMute = this.soundManager
      ? this.soundManager.onMuteChange(() => this.refreshSoundLabel())
      : null

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * KeyboardManager のコマンドを subscribe する。
   * 戻り値は unsubscribe。
   * - cancel (Esc) → もどる
   * - confirm (Enter) → サウンド切替
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      switch (cmd) {
        case 'cancel':
          this.back()
          break
        case 'confirm':
          this.toggleSound()
          break
        default:
          break
      }
    }
    return keyboard.onCommand(handler)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  /** サウンド行の表示を SoundManager の現在値で描き直す。 */
  private refreshSoundLabel(): void {
    const muted = this.soundManager?.isMuted() ?? false
    this.soundText.text = muted ? 'サウンド OFF' : 'サウンド ON'
  }

  private toggleSound(): void {
    // 切替音は鳴らさない (MuteButton のタップと同じ扱い。
    // ミュートへ切り替えた直後に鳴らしても聞こえないため)。
    this.soundManager?.toggleMute()
  }

  private back(): void {
    this.soundManager?.playSfx('ui-select')
    this.opts.onBack()
  }

  /**
   * 素のテキスト行を追加する。hover でグロー + 下線、タップ判定は行全体。
   * `label` 省略時は表示テキストを呼び出し側が管理する (サウンド行)。
   */
  private addRow(cy: number, onTap: () => void, label?: string): Text {
    const text = new Text({ text: label ?? '', style: rowBaseStyle })
    text.anchor.set(0.5)
    text.x = 3 // letterSpacing 分の光学補正 (TitleScene と同じ)
    text.y = cy
    text.eventMode = 'static'
    text.cursor = 'pointer'
    text.hitArea = new Rectangle(-110, -ROW_HEIGHT / 2, 220, ROW_HEIGHT)
    this.addChild(text)

    text.on('pointerover', () => {
      text.style = rowHoverStyle
      const w = text.width
      this.underline.clear()
      this.underline
        .moveTo(-w / 2, cy + 17)
        .lineTo(w / 2, cy + 17)
        .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
      this.underline.alpha = 0.85
    })
    text.on('pointerout', () => {
      text.style = rowBaseStyle
      this.underline.alpha = 0
    })
    text.on('pointertap', onTap)
    return text
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.unsubMute?.()
    super.destroy(options ?? { children: true })
  }
}
