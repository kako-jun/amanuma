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
 * キーボード操作: メイン段は 1 / 2 / 3 / Esc / Enter
 * (1 / 2 / Enter は Issue #108 で即開始ではなく選択段へ進む)。
 * 選択段では 1 = モード循環、2 = 難易度循環、Enter = はじめる、
 * Esc = メイン段へもどる。3 は Issue #85 で追加した「設定」。
 *
 * 「つづきから」(Issue #133): 再開可能なセーブがあるときだけ、
 * メイン段の先頭 (「シングル」の 1 行上) に同じ素テキスト行として
 * 現れる。起動時の自動復元は廃止され、再開はこの行の明示的な選択
 * (タップ / C キー) でのみ行う。セーブが無ければ行自体を出さない。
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
import type { GameDifficulty, GameMode } from '../types/GameState'
import {
  VIEW_H,
  VIEW_W,
  coverScaleForView,
  titleLayout,
  type TitleLayout,
} from './layout'

export type TitleAction = 'single' | 'versus' | 'options' | 'exit' | 'continue'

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
  kind: 'single' | 'versus',
  selection: RunSelection
) => void

/** 「つづきから」選択通知 (Issue #133)。再開する state 自体は保持側 (main) が持つ。 */
export type TitleContinueHandler = () => void

/** モードの表示名 (Issue #108、Issue #148 で 2 択に整理)。 */
export const GAME_MODE_LABELS: Record<GameMode, string> = {
  timeAttack: 'タイムアタック',
  scoreAttack: 'スコアアタック',
}

/** 難易度の表示名 (Issue #53 の分類表示と同じ語)。 */
export const GAME_DIFFICULTY_LABELS: Record<GameDifficulty, string> = {
  easy: 'やさしい',
  normal: 'ふつう',
  hard: 'むずかしい',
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
  text: Text
  hitArea: Rectangle
  centerY: number
  hovered: boolean
  /** 選択段の行の役割 (Issue #108)。メイン段の行では undefined。 */
  setupRole?: 'mode' | 'difficulty' | 'start' | 'back'
  /** タップ時の個別ハンドラ (選択段の行用)。あれば action より優先。 */
  onTap?: () => void
}

interface AmbientBubble {
  g: Graphics
  baseX: number
  y: number
  radius: number
  speed: number
  phase: number
}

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
  /** モード/難易度選択段の行 (Issue #108)。メイン段と表示を切り替える。 */
  private readonly setupEntries: MenuEntry[] = []
  private readonly onSelect: (action: TitleAction) => void
  private readonly onStartGame: TitleStartHandler | null
  private readonly onContinue: TitleContinueHandler | null
  private readonly soundManager: SoundManager | null
  /**
   * 「つづきから」行 (Issue #133)。メイン段・選択段とは独立に持ち、
   * 再開可能なセーブがあるときだけメイン段に表示する。
   * 行の有無は `setContinueAvailable` で切り替える (state 自体は持たない)。
   */
  private continueEntry: MenuEntry | null = null
  private continueAvailable = false
  /**
   * 現在の段 (Issue #108): 'main' = シングル/対戦/設定/終了、
   * 'setup' = モード/難易度選択。シングル/対戦を選ぶと即開始せず
   * 選択段へ進み、「はじめる」で初めて開始する (タイトル画面の
   * 項目数を 4 行のまま保ち、レイアウト寸法を変えないための判断)。
   */
  private stage: 'main' | 'setup' = 'main'
  /** 選択段で開始待ちの種別 (シングル / 対戦)。 */
  private pendingKind: 'single' | 'versus' = 'single'
  /** 現在のラン設定 (Issue #108)。既定は タイムアタック / やさしい (Issue #148)。 */
  private selection: RunSelection = { mode: 'timeAttack', difficulty: 'easy' }
  private readonly waterline: Graphics | null
  private readonly bubbles: AmbientBubble[] = []
  private readonly underline: Graphics
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: TitleLayout = titleLayout(VIEW_W, VIEW_H)
  private envSprite: Sprite | null = null
  private grade: Graphics | null = null
  private hero: Sprite | null = null
  private heroMask: Sprite | null = null
  private readonly jpLabel: Text
  private readonly logo: Text
  private elapsedMs = 0

  constructor(
    onSelect: (action: TitleAction) => void,
    soundManager: SoundManager | null = null,
    onStartGame: TitleStartHandler | null = null,
    onContinue: TitleContinueHandler | null = null
  ) {
    super()
    this.onSelect = onSelect
    this.onStartGame = onStartGame
    this.onContinue = onContinue
    this.soundManager = soundManager
    const layout = this.layout

    // --- 全面写真 (full-bleed) ---
    const envTex = getEnvTexture()
    if (envTex) {
      const env = new Sprite(envTex)
      env.anchor.set(0.5)
      env.x = 0
      env.y = 0
      this.addChild(env)
      this.envSprite = env
      // 文字の可読性のための薄い紺のグレード (全面 1 枚、図形の組み合わせではない)。
      this.grade = new Graphics()
      this.addChild(this.grade)
    }

    // --- ヒーロービーカー (モチーフはこれ 1 点) ---
    // 写真の矩形の縁が全面写真の上に浮かないよう、フェザーマスクで溶かす。
    const beakerTex = getBeakerTexture()
    if (beakerTex) {
      const hero = new Sprite(beakerTex)
      hero.anchor.set(0.5)
      hero.x = 0
      this.hero = hero
      const featherTex = getFeatherTexture()
      if (featherTex) {
        const mask = new Sprite(featherTex)
        mask.anchor.set(0.5)
        mask.x = 0
        this.heroMask = mask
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
    this.jpLabel = jpLabel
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
    this.logo = logo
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
          layout.bubbleTopY +
          (((i * 31) % 100) / 100) * (layout.bubbleBottomY - layout.bubbleTopY),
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
      const cy = layout.menuStartY + i * layout.menuLineHeight
      this.addMenuItem(defs[i].action, defs[i].label, cy)
    }

    // --- 選択段 (Issue #108): モード / 難易度 / はじめる / もどる ---
    // メイン段と同じ 4 行の寸法に収め、素のテキスト + タップで循環する
    // 形式にする (ボタン枠は付けない、DESIGN.md のタイトル規則)。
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
      { role: 'start', label: 'はじめる', onTap: () => this.startGame() },
      { role: 'back', label: 'もどる', onTap: () => this.showMain() },
    ]
    for (let i = 0; i < setupDefs.length; i++) {
      const cy = layout.menuStartY + i * layout.menuLineHeight
      const entry = this.addMenuItem(
        'single',
        setupDefs[i].label,
        cy,
        this.setupEntries,
        360
      )
      entry.setupRole = setupDefs[i].role
      entry.onTap = setupDefs[i].onTap
      entry.text.visible = false
    }
    this.refreshSetupLabels()

    // --- 「つづきから」行 (Issue #133) ---
    // メイン段と同じ素テキスト行の寸法・ mechanics (hover グロー + 行全体の
    // タップ判定) をそのまま使う。配置はメイン段の先頭行の 1 行上
    // (同じ行ピッチで連続する位置) に置き、メイン段の 4 行の配置は
    // 変えない。再開可能なセーブが無い間は非表示 (setContinueAvailable)。
    {
      const cy = layout.menuStartY - layout.menuLineHeight
      // 専用 action 'continue' で構築する: タップ経路は onTap ではなく
      // action で明示的に振り分ける (addMenuItem の pointertap 参照) ため、
      // この行が 'single' (新規開始) へ誤って流れることはない。
      const entry = this.addMenuItem('continue', 'つづきから', cy, [])
      entry.text.visible = false
      this.continueEntry = entry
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
   * ここは表示オブジェクトへ反映するだけ。状態は持たない:
   * 泡は旧範囲に対する相対位置を保って新範囲へ写し直す。
   */
  applyLayout(viewW: number, viewH: number): void {
    const prev = this.layout
    const layout = titleLayout(viewW, viewH)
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
    if (this.hero) {
      const scale = layout.heroHeight / this.hero.texture.height
      this.hero.scale.set(scale)
      this.hero.y = layout.heroCenterY
      if (this.heroMask) {
        this.heroMask.y = layout.heroCenterY
        this.heroMask.width = this.hero.texture.width * scale * 1.08
        this.heroMask.height = layout.heroHeight * 1.05
      }
    }
    this.jpLabel.y = layout.jpLabelY
    this.logo.y = layout.logoY
    this.drawWaterline(0.55)

    const prevSpan = prev.bubbleBottomY - prev.bubbleTopY
    for (const b of this.bubbles) {
      const p = prevSpan > 0 ? (b.y - prev.bubbleTopY) / prevSpan : 0
      b.y = layout.bubbleTopY + p * (layout.bubbleBottomY - layout.bubbleTopY)
      b.g.y = b.y
    }

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i]
      entry.centerY = layout.menuStartY + i * layout.menuLineHeight
      entry.text.y = entry.centerY
      entry.hitArea.y = -layout.menuLineHeight / 2
      entry.hitArea.height = layout.menuLineHeight
    }
    // 選択段の行もメイン段と同じ行配置に追随する (Issue #108)。
    for (let i = 0; i < this.setupEntries.length; i++) {
      const entry = this.setupEntries[i]
      entry.centerY = layout.menuStartY + i * layout.menuLineHeight
      entry.text.y = entry.centerY
      entry.hitArea.y = -layout.menuLineHeight / 2
      entry.hitArea.height = layout.menuLineHeight
    }
    // 「つづきから」行も同じ行ピッチでメイン段先頭の 1 行上に追随する
    // (Issue #133)。
    if (this.continueEntry) {
      const entry = this.continueEntry
      entry.centerY = layout.menuStartY - layout.menuLineHeight
      entry.text.y = entry.centerY
      entry.hitArea.y = -layout.menuLineHeight / 2
      entry.hitArea.height = layout.menuLineHeight
    }
  }

  /** 現在の段 (Issue #108)。テスト・観測用。 */
  getStage(): 'main' | 'setup' {
    return this.stage
  }

  /** 現在のラン設定のコピー (Issue #108)。 */
  getSelection(): RunSelection {
    return { ...this.selection }
  }

  /** 選択段で開始待ちの種別 (Issue #108)。 */
  getPendingKind(): 'single' | 'versus' {
    return this.pendingKind
  }

  /** シングル / 対戦の選択段へ進む (Issue #108)。即開始はしない。 */
  private openSetup(kind: 'single' | 'versus'): void {
    this.soundManager?.playSfx('ui-select')
    this.pendingKind = kind
    this.stage = 'setup'
    this.applyStageVisibility()
  }

  /** 選択段からメイン段へ戻る (Issue #108)。 */
  private showMain(): void {
    this.stage = 'main'
    this.applyStageVisibility()
  }

  private applyStageVisibility(): void {
    const setup = this.stage === 'setup'
    for (const e of this.entries) e.text.visible = !setup
    for (const e of this.setupEntries) e.text.visible = setup
    // 「つづきから」はメイン段でのみ、かつ再開可能なセーブがあるとき
    // だけ出す (Issue #133)。
    if (this.continueEntry) {
      this.continueEntry.text.visible = !setup && this.continueAvailable
    }
  }

  /**
   * 「つづきから」行の表示可否を切り替える (Issue #133)。
   * 再開する state 自体は保持側 (main) が持ち、ここでは行の有無だけを
   * 制御する。選択段表示中に切り替えても、行が出るのはメイン段に戻って
   * から (applyStageVisibility の規則通り)。
   */
  setContinueAvailable(available: boolean): void {
    this.continueAvailable = available
    this.applyStageVisibility()
  }

  /** 「つづきから」行が現在有効か (Issue #133)。テスト・観測用。 */
  getContinueAvailable(): boolean {
    return this.continueAvailable
  }

  /**
   * 「つづきから」の発火 (Issue #133)。行が有効なときだけ通知する。
   * 再開先の state は保持側 (main) が onContinue の中で解決する。
   * 音は呼び出し側 (タップ経路は addMenuItem、キー経路は attachInputs)
   * が既存行と同じく ui-select を鳴らすため、ここでは鳴らさない。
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

  /** 選択段の動的ラベル (モード / 難易度の現在値) を反映する。 */
  private refreshSetupLabels(): void {
    for (const e of this.setupEntries) {
      if (e.setupRole === 'mode') {
        e.label = `モード：${GAME_MODE_LABELS[this.selection.mode]}`
        e.text.text = e.label
      } else if (e.setupRole === 'difficulty') {
        e.label = `難易度：${GAME_DIFFICULTY_LABELS[this.selection.difficulty]}`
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
   * 静かな環境モーション (main の Ticker から毎フレーム)。
   * 泡の上昇 + ゆらぎ、水面ラインの明滅、hover 下線の追随。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = Math.min(deltaMS, 50) / 1000
    this.elapsedMs += deltaMS
    const t = this.elapsedMs / 1000

    const { bubbleTopY, bubbleBottomY } = this.layout
    for (const b of this.bubbles) {
      b.y -= b.speed * dt
      if (b.y < bubbleTopY) b.y = bubbleBottomY
      b.g.y = b.y
      b.g.x = b.baseX + Math.sin(t * 0.7 + b.phase) * 4
      // 水面近くで薄れ、底で現れる (継ぎ目を消す)。
      const span = bubbleBottomY - bubbleTopY
      const p = (b.y - bubbleTopY) / span // 0 = 上端, 1 = 下端
      b.g.alpha = Math.min(1, Math.min(p, 1 - p) * 6 + 0.15) * 0.8
    }

    if (this.waterline) {
      this.waterline.alpha = 0.75 + Math.sin(t * 0.8) * 0.25
    }

    // hover 中の項目に下線を追随させる (フェード)。
    const hovered =
      this.entries.find(e => e.hovered) ??
      this.setupEntries.find(e => e.hovered) ??
      (this.continueEntry?.hovered ? this.continueEntry : undefined)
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
      switch (cmd) {
        case 'select1':
          this.openSetup('single')
          break
        case 'select2':
          this.openSetup('versus')
          break
        case 'select3':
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
        case 'cancel':
          this.fireSelect('exit')
          break
        case 'confirm':
          // Enter / Space はデフォルトで「シングル」の選択段へ。
          this.openSetup('single')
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
    const { waterlineY, waterlineHalfW } = this.layout
    g.clear()
    g.moveTo(-waterlineHalfW, waterlineY)
      .lineTo(waterlineHalfW, waterlineY)
      .stroke({ color: UI_SECONDARY, alpha, width: 1 })
    // 泡の輪: ラインの右端から生まれる 2 つの輪。
    g.circle(waterlineHalfW + 14, waterlineY - 3, 4.5).stroke({
      color: 0xffffff,
      alpha: alpha * 0.8,
      width: 1,
    })
    g.circle(waterlineHalfW + 26, waterlineY - 10, 2.4).stroke({
      color: 0xffffff,
      alpha: alpha * 0.55,
      width: 1,
    })
  }

  private addMenuItem(
    action: TitleAction,
    label: string,
    cy: number,
    target: MenuEntry[] = this.entries,
    hitWidth = 220
  ): MenuEntry {
    const text = new Text({ text: label, style: menuBaseStyle })
    text.anchor.set(0.5)
    text.x = 3 // letterSpacing 分の光学補正
    text.y = cy
    text.eventMode = 'static'
    text.cursor = 'pointer'
    // タップ判定は文字より広く取る (行全体)。
    const hitArea = new Rectangle(
      -hitWidth / 2,
      -this.layout.menuLineHeight / 2,
      hitWidth,
      this.layout.menuLineHeight
    )
    text.hitArea = hitArea

    const entry: MenuEntry = {
      action,
      label,
      text,
      hitArea,
      centerY: cy,
      hovered: false,
    }
    target.push(entry)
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
      // 「つづきから」は専用 action で最優先に振り分ける (Issue #133)。
      // onTap の有無に依存しないため、この行が fireSelect('single')
      // (新規開始) へ流れることは構造的にない。
      if (entry.action === 'continue') {
        this.soundManager?.playSfx('ui-select')
        this.fireContinue()
        return
      }
      // メイン段の行は従来通り onSelect へ。ただし シングル / 対戦 は
      // Issue #108 で選択段へ進むだけ (開始は「はじめる」)。
      if (entry.onTap) {
        this.soundManager?.playSfx('ui-select')
        entry.onTap()
        return
      }
      if (target === this.entries && entry.action === 'single') {
        this.openSetup('single')
        return
      }
      if (target === this.entries && entry.action === 'versus') {
        this.openSetup('versus')
        return
      }
      this.fireSelect(entry.action)
    })
    return entry
  }

  /** PIXI.Container.destroy をオーバーライドして children も解放。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    super.destroy(options ?? { children: true })
  }
}
