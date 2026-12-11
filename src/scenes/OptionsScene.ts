/**
 * 設定 (オプション) 画面 (Issue #85)。
 *
 * ゲーム画面右上の MuteButton の「ON」が何の切替か分かりにくいという
 * 指摘を受け、タイトルから開ける設定画面として新設した。
 * Issue #134 で右上の MuteButton オーバーレイ自体が撤去され、サウンドの
 * ON/OFF を切り替える見える UI は本画面のサウンド行が唯一になった
 * (他に M キーのショートカットが同じ状態を切り替える)。
 * プレイヤーが変更できる設定は現状サウンドのミュートのみ
 * (SoundManager が保持し、`amanuma:muted` に永続化する)。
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
 * (M キー等、本画面の外からの切替にも同じ通知で追随する)。
 *
 * キーボード: `cancel` (Esc) → もどる、`confirm` (Enter / Space) → サウンド切替。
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
import {
  VIEW_H,
  VIEW_W,
  coverScaleForView,
  optionsLayout,
  type OptionsLayout,
} from './layout'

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

interface RowEntry {
  text: Text
  hitArea: Rectangle
  centerY: number
}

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
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: OptionsLayout = optionsLayout(VIEW_W, VIEW_H)
  private envSprite: Sprite | null = null
  private grade: Graphics | null = null
  private readonly heading: Text
  private soundRow: RowEntry | null = null
  private backRow: RowEntry | null = null
  /** 現在 hover 中の行 (下線の追随先)。hover が無ければ null。 */
  private hoveredRow: RowEntry | null = null

  constructor(opts: OptionsSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null
    const layout = this.layout

    // --- 全面写真 (full-bleed、TitleScene と同じ手法) ---
    const envTex = getEnvTexture()
    if (envTex) {
      const env = new Sprite(envTex)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      this.addChild(env)
      this.envSprite = env
      this.grade = new Graphics()
      this.addChild(this.grade)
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
    this.heading = heading
    this.addChild(heading)

    // --- hover 下線 (TitleScene と同じ応答) ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    // --- サウンド行 ---
    const soundRow = this.addRow(layout.soundRowY, () => this.toggleSound())
    this.soundRow = soundRow
    this.soundText = soundRow.text
    this.refreshSoundLabel()

    // --- もどる行 ---
    this.backRow = this.addRow(layout.backRowY, () => this.back(), 'もどる')

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout(layout.viewW, layout.viewH)

    // M キー等の外部からの切替にも表示を追随させる。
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
   * - confirm (Enter / Space) → サウンド切替
   *
   * 長押しのオートリピートについて (現行仕様): KeyboardManager は
   * confirm / cancel 等については keydown のリピートを素通しする
   * 既存設計のため (drop / hardDrop のリピートは Issue #129 で抑止)、
   * Enter / Space を長押しすると confirm がリピート回数分発火し、
   * ミュートもその回数分反転する。これは現行仕様として固定する。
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
    // hover 中にラベルが変わると幅も変わるため、下線を現在の
    // ラベル幅で描き直す (旧ラベル幅の下線が残らないように)。
    if (this.soundRow && this.hoveredRow === this.soundRow) {
      this.drawUnderline(this.soundRow)
    }
  }

  private toggleSound(): void {
    // 切替音は鳴らさない (ミュートへ切り替えた直後に鳴らしても
    // 聞こえないため)。
    this.soundManager?.toggleMute()
  }

  private back(): void {
    this.soundManager?.playSfx('ui-select')
    this.opts.onBack()
  }

  /**
   * ビュー寸法に応じた配置を適用する (Issue #85、Issue #99 で
   * モード渡しから寸法渡しへ移行)。
   *
   * 配置の数値は layout.ts の `optionsLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。状態は持たない。
   */
  applyLayout(viewW: number, viewH: number): void {
    const layout = optionsLayout(viewW, viewH)
    this.layout = layout

    if (this.envSprite) {
      const tex = this.envSprite.texture
      const scale = coverScaleForView(
        layout.viewW,
        layout.viewH,
        tex.width,
        tex.height
      )
      this.envSprite.scale.set(scale)
    }
    if (this.grade) {
      this.grade.clear()
      this.grade
        .rect(-layout.viewW / 2, -layout.viewH / 2, layout.viewW, layout.viewH)
        .fill({ color: UI_BG, alpha: 0.28 })
    }
    this.heading.y = layout.headingY
    if (this.soundRow) this.placeRow(this.soundRow, layout.soundRowY, layout)
    if (this.backRow) this.placeRow(this.backRow, layout.backRowY, layout)
    // hover 中の行があれば、下線をその行の新しい位置へ描き直す
    // (再配置前の位置に残留させない)。
    if (this.hoveredRow) this.drawUnderline(this.hoveredRow)
  }

  /** hover 下線を指定行の現在位置に描く。 */
  private drawUnderline(entry: RowEntry): void {
    const w = entry.text.width
    this.underline.clear()
    this.underline
      .moveTo(-w / 2, entry.centerY + 17)
      .lineTo(w / 2, entry.centerY + 17)
      .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
    this.underline.alpha = 0.85
  }

  private placeRow(row: RowEntry, cy: number, layout: OptionsLayout): void {
    row.centerY = cy
    row.text.y = cy
    row.hitArea.y = -layout.rowHeight / 2
    row.hitArea.height = layout.rowHeight
  }

  /**
   * 素のテキスト行を追加する。hover でグロー + 下線、タップ判定は行全体。
   * `label` 省略時は表示テキストを呼び出し側が管理する (サウンド行)。
   */
  private addRow(cy: number, onTap: () => void, label?: string): RowEntry {
    const text = new Text({ text: label ?? '', style: rowBaseStyle })
    text.anchor.set(0.5)
    text.x = 3 // letterSpacing 分の光学補正 (TitleScene と同じ)
    text.y = cy
    text.eventMode = 'static'
    text.cursor = 'pointer'
    const hitArea = new Rectangle(
      -110,
      -this.layout.rowHeight / 2,
      220,
      this.layout.rowHeight
    )
    text.hitArea = hitArea
    this.addChild(text)

    const entry: RowEntry = { text, hitArea, centerY: cy }

    text.on('pointerover', () => {
      text.style = rowHoverStyle
      this.hoveredRow = entry
      this.drawUnderline(entry)
    })
    text.on('pointerout', () => {
      text.style = rowBaseStyle
      if (this.hoveredRow === entry) this.hoveredRow = null
      this.underline.alpha = 0
    })
    text.on('pointertap', onTap)
    return entry
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.unsubMute?.()
    super.destroy(options ?? { children: true })
  }
}
