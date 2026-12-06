/**
 * タイトル画面 (Issue #21 / v2 ビジュアルで全面再構成)。
 *
 * v2 の方針 (kako 指示): 「すごく凝った、かつシンプル」。
 * - 背景は生成写真プレートを全面 (full-bleed) に敷く。説明文は最小限
 *   (旧版の副題は廃止し、ワードマークに統合した)。
 * - ロゴは二段組: 小さな「アマヌマ」(字間を広く取ったキャップ的扱い) +
 *   大きな `amanuma` ワードマーク。その下端に水面ラインを引き、
 *   右端に泡の輪を 2 つだけ置く (ロゴに統合したモチーフ。装飾の足し算はしない)。
 * - 中央のモチーフはビーカー写真 1 点だけ。周囲は余白。
 * - メニューはボタン枠を持たない素のテキスト。タップ可能であることは
 *   サイズ・字間・行間で伝え、hover 時だけ穏やかなグローと
 *   下線で応答する (フォーカス連動の応答は実装していない)。
 * - 静かな環境モーション: ビーカー内の泡がゆっくり昇り、水面ラインが
 *   微かに明滅する (p5 的な静けさ)。`update(deltaMS)` を main の
 *   Ticker から呼ぶ。
 *
 * キーボード操作 (1 / 2 / 3 / Esc / Enter) は従来通り。
 * 3 は Issue #85 で追加した「設定」(OptionsScene へ)。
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
import {
  getBeakerTexture,
  getEnvTexture,
  getFeatherTexture,
} from '../assets/plates'
import type { SoundManager } from '../audio/SoundManager'
import { VIEW_H, VIEW_W } from './layout'

export type TitleAction = 'single' | 'versus' | 'options' | 'exit'

/** ロゴ組のレイアウト (TitleScene ローカル座標、中心 = 画面中心)。 */
const JP_LABEL_Y = -252
const LOGO_Y = -192
const WATERLINE_Y = -146
const WATERLINE_HALF_W = 168
/** ヒーロービーカー (写真) の表示高さと中心。 */
const HERO_HEIGHT = 292
const HERO_CENTER_Y = 30
/**
 * メニュー (テキストのみ) の開始 y と行間。
 * Issue #85 で 4 項目 (シングル / 対戦 / 設定 / 終了) になったため、
 * 画面下端 (中心原点で +325) に収まるよう開始位置と行間を詰めた。
 */
const MENU_START_Y = 186
const MENU_LINE_HEIGHT = 42

interface MenuEntry {
  action: TitleAction
  label: string
  text: Text
  centerY: number
  hovered: boolean
}

interface AmbientBubble {
  g: Graphics
  baseX: number
  y: number
  radius: number
  speed: number
  phase: number
}

/** 泡が昇る範囲 (ヒーロービーカーの水域に合わせる)。 */
const BUBBLE_TOP_Y = HERO_CENTER_Y - HERO_HEIGHT / 2 + 52
const BUBBLE_BOTTOM_Y = HERO_CENTER_Y + HERO_HEIGHT / 2 - 14
const BUBBLE_COUNT = 10

const menuBaseStyle = new TextStyle({
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 20,
  fontWeight: '600',
  fill: UI_TEXT_PRIMARY,
  align: 'center',
  letterSpacing: 6,
})
const menuHoverStyle = new TextStyle({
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

export class TitleScene extends Container {
  private readonly entries: MenuEntry[] = []
  private readonly onSelect: (action: TitleAction) => void
  private readonly soundManager: SoundManager | null
  private readonly waterline: Graphics | null
  private readonly bubbles: AmbientBubble[] = []
  private readonly underline: Graphics
  private elapsedMs = 0

  constructor(
    onSelect: (action: TitleAction) => void,
    soundManager: SoundManager | null = null
  ) {
    super()
    this.onSelect = onSelect
    this.soundManager = soundManager

    // --- 全面写真 (full-bleed) ---
    const envTex = getEnvTexture()
    if (envTex) {
      const env = new Sprite(envTex)
      const scale = Math.max(VIEW_W / envTex.width, VIEW_H / envTex.height)
      env.scale.set(scale)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      this.addChild(env)
      // 文字の可読性のための薄い紺のグレード (全面 1 枚、図形の組み合わせではない)。
      const grade = new Graphics()
      grade
        .rect(-VIEW_W / 2, -VIEW_H / 2, VIEW_W, VIEW_H)
        .fill({ color: UI_BG, alpha: 0.28 })
      this.addChild(grade)
    }

    // --- ヒーロービーカー (モチーフはこれ 1 点) ---
    // 写真の矩形の縁が全面写真の上に浮かないよう、フェザーマスクで溶かす。
    const beakerTex = getBeakerTexture()
    if (beakerTex) {
      const hero = new Sprite(beakerTex)
      const scale = HERO_HEIGHT / beakerTex.height
      hero.scale.set(scale)
      hero.anchor.set(0.5)
      hero.x = 0
      hero.y = HERO_CENTER_Y
      const featherTex = getFeatherTexture()
      if (featherTex) {
        const mask = new Sprite(featherTex)
        mask.anchor.set(0.5)
        mask.x = 0
        mask.y = HERO_CENTER_Y
        mask.width = beakerTex.width * scale * 1.08
        mask.height = HERO_HEIGHT * 1.05
        this.addChild(mask)
        hero.mask = mask
      }
      this.addChild(hero)
    }

    // --- ロゴ組 ---
    const jpLabel = new Text({
      text: 'アマヌマ',
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 15,
        fontWeight: '600',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
        letterSpacing: 14,
      },
    })
    jpLabel.anchor.set(0.5)
    jpLabel.alpha = 0.78
    jpLabel.x = 7 // letterSpacing の右余りを相殺して光学中央へ
    jpLabel.y = JP_LABEL_Y
    this.addChild(jpLabel)

    const logo = new Text({
      text: 'amanuma',
      style: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 60,
        fontWeight: '700',
        fill: UI_TEXT_PRIMARY,
        align: 'center',
        letterSpacing: 8,
      },
    })
    logo.anchor.set(0.5)
    logo.x = 4
    logo.y = LOGO_Y
    this.addChild(logo)

    // 水面ライン + 泡の輪 (ロゴに統合したモチーフ)。
    // ラインは update() で微かに明滅させるため Graphics を保持する。
    this.waterline = new Graphics()
    this.drawWaterline(0.55)
    this.addChild(this.waterline)

    // --- 環境泡 (ビーカーの中を静かに昇る) ---
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      const g = new Graphics()
      const radius = 1.6 + ((i * 7919) % 10) / 4 // 決定的な疑似乱数で 1.6..4.1
      g.circle(0, 0, radius).stroke({
        color: 0xffffff,
        alpha: 0.5,
        width: 1,
      })
      const bubble: AmbientBubble = {
        g,
        baseX: ((i * 104729) % 120) - 60,
        y:
          BUBBLE_TOP_Y +
          (((i * 31) % 100) / 100) * (BUBBLE_BOTTOM_Y - BUBBLE_TOP_Y),
        radius,
        speed: 4 + ((i * 13) % 7), // 4..10 px/s
        phase: i * 1.93,
      }
      g.x = bubble.baseX
      g.y = bubble.y
      this.bubbles.push(bubble)
      this.addChild(g)
    }

    // --- メニュー (テキストのみ、ボタン枠なし) ---
    this.underline = new Graphics()
    this.underline.alpha = 0
    this.addChild(this.underline)

    const defs: { action: TitleAction; label: string }[] = [
      { action: 'single', label: 'シングル' },
      { action: 'versus', label: '対戦' },
      { action: 'options', label: '設定' },
      { action: 'exit', label: '終了' },
    ]
    for (let i = 0; i < defs.length; i++) {
      const cy = MENU_START_Y + i * MENU_LINE_HEIGHT
      this.addMenuItem(defs[i].action, defs[i].label, cy)
    }

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * 静かな環境モーション (main の Ticker から毎フレーム)。
   * 泡の上昇 + ゆらぎ、水面ラインの明滅、hover 下線の追随。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = Math.min(deltaMS, 50) / 1000
    this.elapsedMs += deltaMS
    const t = this.elapsedMs / 1000

    for (const b of this.bubbles) {
      b.y -= b.speed * dt
      if (b.y < BUBBLE_TOP_Y) b.y = BUBBLE_BOTTOM_Y
      b.g.y = b.y
      b.g.x = b.baseX + Math.sin(t * 0.7 + b.phase) * 4
      // 水面近くで薄れ、底で現れる (継ぎ目を消す)。
      const span = BUBBLE_BOTTOM_Y - BUBBLE_TOP_Y
      const p = (b.y - BUBBLE_TOP_Y) / span // 0 = 上端, 1 = 下端
      b.g.alpha = Math.min(1, Math.min(p, 1 - p) * 6 + 0.15) * 0.8
    }

    if (this.waterline) {
      this.waterline.alpha = 0.75 + Math.sin(t * 0.8) * 0.25
    }

    // hover 中の項目に下線を追随させる (フェード)。
    const hovered = this.entries.find(e => e.hovered)
    const target = hovered ? 0.85 : 0
    this.underline.alpha +=
      (target - this.underline.alpha) * Math.min(1, dt * 10)
    if (hovered) {
      const w = hovered.text.width
      this.underline.clear()
      this.underline
        .moveTo(-w / 2, hovered.centerY + 17)
        .lineTo(w / 2, hovered.centerY + 17)
        .stroke({ color: UI_SECONDARY, alpha: 0.9, width: 1 })
    }
  }

  /**
   * KeyboardManager のコマンドを subscribe する。
   * 戻り値は unsubscribe。
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      switch (cmd) {
        case 'select1':
          this.fireSelect('single')
          break
        case 'select2':
          this.fireSelect('versus')
          break
        case 'select3':
          this.fireSelect('options')
          break
        case 'cancel':
          this.fireSelect('exit')
          break
        case 'confirm':
          // Enter / Space はデフォルトで「シングル」開始。
          this.fireSelect('single')
          break
        default:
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

  /** 水面ライン + 右端の泡の輪 2 つ (ロゴのモチーフ)。 */
  private drawWaterline(alpha: number): void {
    const g = this.waterline
    if (!g) return
    g.clear()
    g.moveTo(-WATERLINE_HALF_W, WATERLINE_Y)
      .lineTo(WATERLINE_HALF_W, WATERLINE_Y)
      .stroke({ color: UI_SECONDARY, alpha, width: 1 })
    // 泡の輪: ラインの右端から生まれる 2 つの輪。
    g.circle(WATERLINE_HALF_W + 14, WATERLINE_Y - 3, 4.5).stroke({
      color: 0xffffff,
      alpha: alpha * 0.8,
      width: 1,
    })
    g.circle(WATERLINE_HALF_W + 26, WATERLINE_Y - 10, 2.4).stroke({
      color: 0xffffff,
      alpha: alpha * 0.55,
      width: 1,
    })
  }

  private addMenuItem(action: TitleAction, label: string, cy: number): void {
    const text = new Text({ text: label, style: menuBaseStyle })
    text.anchor.set(0.5)
    text.x = 3 // letterSpacing 分の光学補正
    text.y = cy
    text.eventMode = 'static'
    text.cursor = 'pointer'
    // タップ判定は文字より広く取る (行全体)。
    text.hitArea = new Rectangle(
      -110,
      -MENU_LINE_HEIGHT / 2,
      220,
      MENU_LINE_HEIGHT
    )

    const entry: MenuEntry = {
      action,
      label,
      text,
      centerY: cy,
      hovered: false,
    }
    this.entries.push(entry)
    this.addChild(text)

    text.on('pointerover', () => {
      entry.hovered = true
      text.style = menuHoverStyle
    })
    text.on('pointerout', () => {
      entry.hovered = false
      text.style = menuBaseStyle
    })
    text.on('pointertap', () => {
      this.fireSelect(entry.action)
    })
  }

  /** PIXI.Container.destroy をオーバーライドして children も解放。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
