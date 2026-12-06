/**
 * 背景の月明かり (Issue #82 第2期、selona からの移植)。
 *
 * 環境プレートの上・ビーカーより下の背景レイヤーに、青い光条を
 * たまに (30〜120 秒に 1 回、2〜11 秒だけ) 差し込む常駐演出。
 * パラメータ系は {@link ./moonlightParams} (selona
 * `lib/shared/widgets/museum/moonlight/` の移植) に従い、
 * ゲームイベントとは一切同期しない独立した時計で動く。
 *
 * - スプライトは最大 2 枚 (出現あたりのレイヤー数) を使い回す。
 *   `blendMode: 'screen'`、tint = HSV(215°, 彩度, 1) の RGB 色、
 *   alpha = peak × 包絡 × gain。暗い環境プレートの上では
 *   screen 合成で青い光条として読める。
 * - 出現していない間、`update` はタイマーの減算だけ (スプライトは
 *   非表示、姿勢計算もしない)。割り当てもフレーム毎には行わない。
 * - ビュー寸法は `setViewSize` で受ける (レイアウト切替時に呼び直す)。
 *   姿勢は毎フレーム現在のビュー寸法で計算し直すため、出現中の
 *   リサイズでも破綻しない。
 * - テクスチャ未読み込み (全点 null) の間は出現を始めない
 *   (タイマーだけ進め、満了しても次の間隔を抽選し直す)。
 */
import { Container, Sprite, Texture } from 'pixi.js'
import { getRayTextures } from '../../assets/effects'
import type { RandomSource } from './BubbleParticleSystem'
import {
  MOONLIGHT_PIVOT_X,
  moonlightPoseAt,
  moonlightTintColor,
  nextMoonlightIntervalSec,
  randomMoonlightAppearance,
  type MoonlightAppearance,
} from './moonlightParams'

export interface MoonlightRaysOptions {
  /** rng (テスト・撮影用に注入可、selona 原典と同じ注入点)。既定は Math.random。 */
  rng?: RandomSource
  /** 最初の出現までの待ち [秒] を固定する (テスト・撮影用、selona 原典と同じ注入点)。 */
  firstDelaySec?: number
  /** 出現の内容を決める関数 (テスト・撮影用、selona 原典と同じ注入点)。 */
  appearanceFactory?: (rng: RandomSource) => MoonlightAppearance
  /** レイテクスチャの供給元 (テスト用)。既定は effects の getter。 */
  textures?: () => readonly (Texture | null)[]
}

export class MoonlightRays extends Container {
  private readonly rng: RandomSource
  private readonly appearanceFactory: (rng: RandomSource) => MoonlightAppearance
  private readonly texturesFn: () => readonly (Texture | null)[]
  /** レイヤー用スプライト (最大 2 枚、生成は一度だけ)。 */
  private readonly sprites: Sprite[] = []
  private viewWidth = 0
  private viewHeight = 0
  /** 現在の出現。null なら待機中。 */
  private appearance: MoonlightAppearance | null = null
  /** 出現開始からの経過 [秒]。 */
  private elapsedSec = 0
  /** 次の出現までの残り [秒]。 */
  private waitSec: number

  constructor(options: MoonlightRaysOptions = {}) {
    super()
    this.rng = options.rng ?? Math.random
    this.appearanceFactory =
      options.appearanceFactory ?? randomMoonlightAppearance
    this.texturesFn = options.textures ?? getRayTextures
    this.waitSec = options.firstDelaySec ?? nextMoonlightIntervalSec(this.rng)
    for (let i = 0; i < 2; i++) {
      const sprite = new Sprite()
      sprite.blendMode = 'screen'
      sprite.visible = false
      this.sprites.push(sprite)
      this.addChild(sprite)
    }
  }

  /** ビュー寸法 (論理 px) を設定する。レイアウト切替時に呼び直す。 */
  setViewSize(width: number, height: number): void {
    this.viewWidth = width
    this.viewHeight = height
  }

  /** 出現中か (テスト用)。 */
  get isActive(): boolean {
    return this.appearance !== null
  }

  /** 現在の出現 (テスト用)。 */
  get currentAppearance(): MoonlightAppearance | null {
    return this.appearance
  }

  /**
   * 1 フレーム進める。出現していない間はタイマー減算のみ。
   * 0 以下・非有限の deltaMS は no-op。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = deltaMS / 1000
    if (this.appearance === null) {
      this.waitSec -= dt
      if (this.waitSec <= 0) this.beginAppearance()
      return
    }
    this.elapsedSec += dt
    if (this.elapsedSec >= this.appearance.durationSec) {
      this.endAppearance()
      return
    }
    this.poseSprites()
  }

  /** 出現を開始する。テクスチャが 1 点も無ければ待機に戻る。 */
  private beginAppearance(): void {
    const textures = this.texturesFn()
    if (!textures.some(t => t !== null)) {
      this.waitSec = nextMoonlightIntervalSec(this.rng)
      return
    }
    this.appearance = this.appearanceFactory(this.rng)
    this.elapsedSec = 0
    this.poseSprites()
  }

  /** 出現を終え、次の間隔を抽選して待機に戻る。 */
  private endAppearance(): void {
    this.appearance = null
    this.elapsedSec = 0
    for (const sprite of this.sprites) sprite.visible = false
    this.waitSec = nextMoonlightIntervalSec(this.rng)
  }

  /** 現在の出現・経過・ビュー寸法から各スプライトの姿勢を設定する。 */
  private poseSprites(): void {
    const appearance = this.appearance
    if (!appearance || this.viewWidth <= 0 || this.viewHeight <= 0) return
    const textures = this.texturesFn()
    for (let i = 0; i < this.sprites.length; i++) {
      const sprite = this.sprites[i]
      const layer = appearance.layers[i]
      if (!layer) {
        sprite.visible = false
        continue
      }
      const tex = textures[layer.imageIndex] ?? null
      if (!tex || tex.width <= 0) {
        sprite.visible = false
        continue
      }
      const pose = moonlightPoseAt({
        appearance,
        layer,
        tSec: this.elapsedSec,
        view: { width: this.viewWidth, height: this.viewHeight },
      })
      sprite.texture = tex
      // 根元 (画像上端付近、pivotX 比) を anchor にして回転・反転の軸にする。
      sprite.anchor.set(MOONLIGHT_PIVOT_X[layer.imageIndex], 0)
      sprite.x = pose.pivot.x
      sprite.y = pose.pivot.y
      sprite.rotation = pose.angleRad
      sprite.scale.set(
        (pose.scaleX * pose.imageWidth) / tex.width,
        (pose.scaleY * pose.imageHeight) / tex.height
      )
      sprite.tint = moonlightTintColor(layer.saturation)
      sprite.alpha = pose.alpha
      sprite.visible = pose.alpha > 0
    }
  }

  destroy(
    options?:
      | boolean
      | { children?: boolean; texture?: boolean; textureSource?: boolean }
  ): void {
    this.appearance = null
    super.destroy(options)
  }
}
