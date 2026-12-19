/**
 * あそびかた画面 (Issue #365)。
 *
 * タイトル画面の「あそびかた」入口行から開く操作説明ページ。
 * 説明は言葉に依存しない白線画の図 (11 コマ: タッチ 4 / キー 4 /
 * 合わせて 7・777・ゲームオーバー 3) だけで示し、画面内の可視文字列は
 * 左上の「もどる」(BackButton 級) だけである (no-plain-text rule)。
 *
 * 構成は OptionsScene の流儀に倣う:
 * - 背景はタイトルルームのプレート (向きで縦長 / 横長を切り替える)。
 * - 図の背後にはパネルを敷く: わずかに半透明の黒で、背面ぼかしは
 *   パネル範囲にだけ効かせる (背景プレートをぼかした重ね描きを
 *   パネル形に使う)。縁は広いフェザーで背景へ溶かし、図の四角い
 *   輪郭をはっきり見せない。
 * - 図 (howto-diagram.png) はパディング付きで中央に置き、四辺に
 *   フェザーのアルファマスクを掛けて、グリッド線の端がシート縁に
 *   届く前に溶けるようにする (シート自体のグリフ線は端まで届いて
 *   いるため、フェザーは実行時に掛ける)。
 * - 左上に BackButton (既定オプション、辞書キー `backButton`) を置き、
 *   タップ / Esc でタイトルへ戻る。
 * - 配置は layout.ts の `howtoLayout` (純粋関数) が決め、ここは
 *   表示オブジェクトへ反映するだけ。状態は持たない (図は言語共通で、
 *   戻りラベルは BackButton が自前で言語変更を購読する)。
 *
 * パネルと図フェザーのテクスチャは Canvas で実行時生成する装飾
 * レイヤーであり、生成できない環境 (jsdom 等) では素のパネル /
 * マスクなしの図へ倒す (画面自体は成立し続ける)。
 */
import { Container, Graphics, Sprite, Texture } from 'pixi.js'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import { getHowtoDiagramTexture, getTitleRoomTexture } from '../assets/plates'
import type { SoundManager } from '../audio/SoundManager'
import { BackButton } from './BackButton'
import {
  VIEW_H,
  VIEW_W,
  coverScaleForView,
  howtoLayout,
  type HowtoLayout,
} from './layout'

export interface HowToSceneOptions {
  /** タイトルへ戻る通知。 */
  onBack: () => void
  /**
   * 任意の SoundManager 注入 (戻る操作の ui-select 音用)。
   * null の場合は無音 (OptionsScene の null 許容の流儀)。
   */
  soundManager?: SoundManager | null
}

/**
 * パネルの背面ぼかし量 [px] (Issue #365)。
 * 背景プレートをこの量でぼかした重ね描きをパネル範囲にだけ敷く。
 * 図の線画の判読を妨げない範囲で、背後の棚・窓の輪郭が溶けて
 * 読める程度に留める。
 */
export const HOWTO_PANEL_BLUR_PX = 14

/**
 * パネルの黒の濃さ (alpha、Issue #365)。
 * 「わずかに半透明の黒」: ぼかした背景がほのかに透けつつ、
 * 白線画のコントラストが立つ濃さ。
 */
export const HOWTO_PANEL_FILL_ALPHA = 0.52

/**
 * パネル縁のフェザー幅の、各辺の長さに対する比 (Issue #365)。
 * 横方向のフェードはパネル幅の 12%、縦方向はパネル高さの 12%
 * (createEdgeFeatherCanvas が辺ごとにその辺の長さへ掛ける)。
 * plates.ts のプレート外周フェザー (各辺 12%) と同程度の広い
 * フェザーで、パネルの四角い輪郭を背景へ溶かす。
 */
export const HOWTO_PANEL_FEATHER_RATIO = 0.12

/**
 * 図の四辺フェザー幅の、図の各辺に対する比 (Issue #365)。
 * グリッド線の端がシート縁に届く前に溶ける幅として、コマ割り
 * 1 セル分 (幅方向は 3 列の 1/3、高さ方向は 4 行の 1/4) よりは
 * 狭く、線の端がはっきり切れて見えない幅に取る。
 */
export const HOWTO_DIAGRAM_FEATHER_RATIO = 0.07

/** 図フェザーマスクの生成寸法 [px] (表示サイズへ拡縮して使う)。 */
const DIAGRAM_MASK_WIDTH = 384
const DIAGRAM_MASK_HEIGHT = 512

/**
 * 四辺フェザーのアルファマスク用 Canvas を作る (装飾レイヤー)。
 *
 * plates.ts のフェザーマスクと同じ流儀: 全面不透明から始め、
 * 四辺だけを destination-out の線形グラデーションで削る
 * (separable なフェード)。生成できない環境では null。
 */
function createEdgeFeatherCanvas(
  width: number,
  height: number,
  fadeRatio: number
): HTMLCanvasElement | null {
  try {
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width))
    canvas.height = Math.max(1, Math.round(height))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.fillStyle = 'rgba(255,255,255,1)'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.globalCompositeOperation = 'destination-out'
    const fadeX = canvas.width * fadeRatio
    const fadeY = canvas.height * fadeRatio
    const edges: [number, number, number, number][] = [
      [0, 0, fadeX, 0], // 左
      [canvas.width, 0, canvas.width - fadeX, 0], // 右
      [0, 0, 0, fadeY], // 上
      [0, canvas.height, 0, canvas.height - fadeY], // 下
    ]
    for (const [x0, y0, x1, y1] of edges) {
      const grad = ctx.createLinearGradient(x0, y0, x1, y1)
      grad.addColorStop(0, 'rgba(0,0,0,1)')
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    return canvas
  } catch {
    return null
  }
}

export class HowToScene extends Container {
  private readonly opts: HowToSceneOptions
  private readonly soundManager: SoundManager | null
  private readonly backButton: BackButton
  /** 現在適用中のレイアウト (配置は layout.ts の純粋関数で決まる)。 */
  private layout: HowtoLayout = howtoLayout(VIEW_W, VIEW_H)
  private bgSprite: Sprite | null = null
  /** パネル (ぼかし背景 + 半透明の黒 + 縁フェザーを焼いた 1 枚)。 */
  private panelSprite: Sprite | null = null
  /** パネルテクスチャ生成が使えない環境向けの素パネル (フォールバック)。 */
  private panelFallback: Graphics | null = null
  /** パネルテクスチャの生成キー (再生成の要否判定: サイズと背景テクスチャ)。 */
  private panelKey: string | null = null
  private diagramSprite: Sprite | null = null
  private diagramMask: Sprite | null = null

  constructor(opts: HowToSceneOptions) {
    super()
    this.opts = opts
    this.soundManager = opts.soundManager ?? null

    // --- 背景: タイトルルームのプレート (TitleScene と同じ手法) ---
    const bgTex = getTitleRoomTexture(this.layout.mode)
    if (bgTex) {
      const bg = new Sprite(bgTex)
      bg.anchor.set(0.5)
      bg.x = 0
      bg.y = 0
      this.addChild(bg)
      this.bgSprite = bg
    }

    // --- パネル (ぼかし + 半透明の黒 + 縁フェザー) ---
    // テクスチャは applyLayout が現在のビュー寸法で生成する。
    // 生成できない環境では素の矩形パネルへ倒す。
    this.panelFallback = new Graphics()
    this.addChild(this.panelFallback)

    // --- 図 (白線画 11 コマ、四辺フェザーのマスク付き) ---
    const diagramTex = getHowtoDiagramTexture()
    if (diagramTex) {
      const maskCanvas = createEdgeFeatherCanvas(
        DIAGRAM_MASK_WIDTH,
        DIAGRAM_MASK_HEIGHT,
        HOWTO_DIAGRAM_FEATHER_RATIO
      )
      if (maskCanvas) {
        const mask = new Sprite(Texture.from(maskCanvas))
        mask.anchor.set(0)
        mask.eventMode = 'none'
        this.addChild(mask)
        this.diagramMask = mask
      }
      const diagram = new Sprite(diagramTex)
      diagram.anchor.set(0)
      diagram.eventMode = 'none'
      if (this.diagramMask) diagram.mask = this.diagramMask
      this.addChild(diagram)
      this.diagramSprite = diagram
    }

    // --- もどる (左上、BackButton 級) ---
    this.backButton = new BackButton(() => this.back())
    this.addChild(this.backButton)

    // 初期配置 (横長) を一括で適用する。以後のリサイズ追随は
    // main.ts が applyLayout() を呼ぶ。
    this.applyLayout(this.layout.viewW, this.layout.viewH)

    this.eventMode = 'static'
    this.cursor = 'default'
  }

  /**
   * KeyboardManager のコマンドを subscribe する。
   * 戻り値は unsubscribe。cancel (Esc) → もどる (OptionsScene と同じ流儀)。
   */
  attachInputs(keyboard: KeyboardManager): () => void {
    const handler = (cmd: KeyboardCommand): void => {
      if (cmd === 'cancel') this.back()
    }
    return keyboard.onCommand(handler)
  }

  /**
   * ビュー寸法に応じた配置を適用する。
   *
   * 配置の数値は layout.ts の `howtoLayout` (純粋関数) が決め、
   * ここは表示オブジェクトへ反映するだけ。状態は持たない。
   */
  applyLayout(viewW: number, viewH: number): void {
    const layout = howtoLayout(viewW, viewH)
    this.layout = layout

    if (this.bgSprite) {
      // 背景プレートはビューの向きで切り替える (TitleScene と同じ)。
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
    this.placePanel(layout)
    if (this.diagramSprite) {
      this.diagramSprite.x = layout.diagramX
      this.diagramSprite.y = layout.diagramY
      this.diagramSprite.width = layout.diagramWidth
      this.diagramSprite.height = layout.diagramHeight
    }
    if (this.diagramMask) {
      this.diagramMask.x = layout.diagramX
      this.diagramMask.y = layout.diagramY
      this.diagramMask.width = layout.diagramWidth
      this.diagramMask.height = layout.diagramHeight
    }
    this.backButton.x = layout.backX
    this.backButton.y = layout.backY
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    // 本シーンが Canvas で生成したテクスチャ (焼き込みパネルと
    // 図フェザーマスク) は共有アセットではないので、ここで解放
    // する。背景プレートと図のテクスチャは plates.ts の共有
    // アセットなので触らない。BackButton の言語購読は
    // BackButton.destroy が解除するため、children ごと destroy
    // する (OptionsScene 等の流儀)。
    const panelTex = this.panelSprite?.texture
    if (panelTex && panelTex !== Texture.EMPTY) panelTex.destroy(true)
    this.panelSprite = null
    const maskTex = this.diagramMask?.texture
    if (maskTex && maskTex !== Texture.EMPTY) maskTex.destroy(true)
    this.diagramMask = null
    super.destroy(options ?? { children: true })
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  private back(): void {
    this.soundManager?.playSfx('ui-select')
    this.opts.onBack()
  }

  /**
   * パネルを現在のレイアウトへ反映する。
   *
   * パネルテクスチャ (ぼかした背景プレートの重ね描き + 半透明の黒 +
   * 縁フェザー) はビュー寸法と背景テクスチャが変わったときだけ
   * 再生成する (毎フレームの処理は使わない、plates.ts の屈折テクスチャ
   * と同じ事前生成の流儀)。生成できない環境では素の矩形パネル
   * (フォールバック) を出し、テクスチャが作れたらそちらへ切り替える。
   */
  private placePanel(layout: HowtoLayout): void {
    const key = `${layout.panelWidth}x${layout.panelHeight}:${
      this.bgSprite?.texture.uid ?? 0
    }`
    if (key !== this.panelKey) {
      this.panelKey = key
      const tex = this.createPanelTexture(layout)
      if (tex) {
        if (!this.panelSprite) {
          this.panelSprite = new Sprite()
          this.panelSprite.anchor.set(0)
          this.panelSprite.eventMode = 'none'
          // フォールバック矩形より手前、図より奥に置く。図が無い
          // 場合も通常経路と同じく、パネルは BackButton より後ろ
          // (下) に来るよう BackButton の位置へ差し込む。
          const diagramIndex = this.diagramSprite
            ? this.getChildIndex(this.diagramSprite)
            : this.getChildIndex(this.backButton)
          this.addChildAt(this.panelSprite, diagramIndex)
        }
        const old = this.panelSprite.texture
        this.panelSprite.texture = tex
        if (old && old !== Texture.EMPTY) old.destroy(true)
        this.panelSprite.visible = true
        if (this.panelFallback) this.panelFallback.visible = false
      } else if (this.panelSprite) {
        this.panelSprite.visible = false
        if (this.panelFallback) this.panelFallback.visible = true
      }
    }
    if (this.panelSprite && this.panelSprite.visible) {
      this.panelSprite.x = layout.panelX
      this.panelSprite.y = layout.panelY
      this.panelSprite.width = layout.panelWidth
      this.panelSprite.height = layout.panelHeight
    }
    if (this.panelFallback && this.panelFallback.visible) {
      this.panelFallback.clear()
      this.panelFallback
        .rect(
          layout.panelX,
          layout.panelY,
          layout.panelWidth,
          layout.panelHeight
        )
        .fill({ color: 0x000000, alpha: HOWTO_PANEL_FILL_ALPHA })
    }
  }

  /**
   * パネルテクスチャを生成する (装飾レイヤー、Issue #365)。
   *
   * 手順: 背景プレートを「ビュー全体へ cover で敷いたときの位置」の
   * ままパネル範囲だけ切り出してぼかし (背面ぼかしがパネル範囲に
   * だけ効き、背後の構図とずれない)、その上へ半透明の黒を
   * source-atop で重ね、最後に縁フェザーを destination-out で
   * 掛ける。生成できない環境 (Canvas なし・画像ソースなし) では
   * null を返し、呼び出し側が素パネルへ倒す。
   * blur 非対応環境 (ctx.filter が無い) ではぼかしなしの切り出しを
   * 重ねると鮮明な二重像になるため、黒 + フェザーだけのパネルにする。
   */
  private createPanelTexture(layout: HowtoLayout): Texture | null {
    try {
      if (typeof document === 'undefined') return null
      const width = Math.max(1, Math.round(layout.panelWidth))
      const height = Math.max(1, Math.round(layout.panelHeight))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null

      const bgTex = this.bgSprite?.texture ?? null
      const resource = (
        bgTex?.source as unknown as {
          resource?: CanvasImageSource & { width: number; height: number }
        } | null
      )?.resource
      let drewBg = false
      if (resource && resource.width > 0 && resource.height > 0) {
        // ビュー全体への cover 配置 (中心原点 → ビュー左上原点へ変換)。
        const scale = coverScaleForView(
          layout.viewW,
          layout.viewH,
          resource.width,
          resource.height
        )
        const drawnW = resource.width * scale
        const drawnH = resource.height * scale
        const viewLeft = (layout.viewW - drawnW) / 2
        const viewTop = (layout.viewH - drawnH) / 2
        // パネル左上 (ビュー左上原点) からの相対位置へ直す。
        const panelLeft = layout.panelX + layout.viewW / 2
        const panelTop = layout.panelY + layout.viewH / 2
        if (typeof ctx.filter === 'string') {
          ctx.filter = `blur(${HOWTO_PANEL_BLUR_PX}px)`
          ctx.drawImage(
            resource,
            viewLeft - panelLeft,
            viewTop - panelTop,
            drawnW,
            drawnH
          )
          ctx.filter = 'none'
          drewBg = true
        }
      }
      // 半透明の黒: ぼかし背景を描けた場合はその範囲の上だけに重ね
      // (source-atop)、描けなかった場合は全面に敷く (フェザーは
      // 後段で掛かる)。
      ctx.globalCompositeOperation = drewBg ? 'source-atop' : 'source-over'
      ctx.fillStyle = `rgba(3, 4, 12, ${HOWTO_PANEL_FILL_ALPHA})`
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'source-over'
      // 縁フェザー: フェザー Canvas の alpha (残す量) で
      // destination-in し、四辺を背景へ溶かす。
      const feather = createEdgeFeatherCanvas(
        width,
        height,
        HOWTO_PANEL_FEATHER_RATIO
      )
      if (feather) {
        ctx.globalCompositeOperation = 'destination-in'
        ctx.drawImage(feather, 0, 0)
        ctx.globalCompositeOperation = 'source-over'
      }
      return Texture.from(canvas)
    } catch {
      return null
    }
  }
}
