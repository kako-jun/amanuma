/**
 * ビーカー写実プレート (v2 ビジュアル)。
 *
 * 写真スプライト (背面) と、コースティクスの薄い add 合成オーバーレイ
 * (前面) の 2 部品を生成するホルダ。`BeakerFrame` と同じく plain class で、
 * レイヤー配置は呼び出し側 (`PlayerBoard`) が決める。
 *
 * 位置合わせ: 盤面矩形 (boardWidth × boardHeight) が写真の「水の内側」
 * ({@link BEAKER_INNER}) に一致するよう、スプライトのスケールと
 * オフセットを逆算する。これで写真の水面ラインが盤面 y=0 に、
 * 水の左右内壁が盤面の左右端に重なる。
 *
 * コースティクスは写真由来のタイリングテクスチャを盤面領域にだけ敷き、
 * ゆっくり流す + 明滅させる。矩形のベタ塗りではなく写真の光の網目が
 * 動くため、平たく見えない。alpha はごく薄く、ブロックの視認性を
 * 妨げない範囲に抑える。
 *
 * プレート未読み込み (テスト環境など) では両部品とも null を返し、
 * 呼び出し側は従来レイヤーだけで成立する。
 */
import { Sprite, TilingSprite } from 'pixi.js'
import {
  BASE_GLASS_RISE_RATIO,
  BEAKER_INNER,
  getBaseGlassTexture,
  getBeakerTexture,
  getCausticsTexture,
  getContactShadowTexture,
  getFeatherTexture,
  getRefractedGameTexture,
  getWaterRegionMaskTexture,
} from '../../assets/plates'
import {
  contactShadowRect,
  layoutModeForWindow,
  refractionSpritePlacement,
  type BackdropContext,
} from '../layout'

/** 接地影スプライトの alpha (Issue #79、Issue #205 で 0.5 → 0.85 に強化)。 */
export const CONTACT_SHADOW_ALPHA = 0.85

/** コースティクスの基本 alpha。呼吸で ±CAUSTICS_ALPHA_SWING 揺れる。 */
const CAUSTICS_ALPHA = 0.11
const CAUSTICS_ALPHA_SWING = 0.03
/** コースティクスの流れ速度 [px/s]。p5 的にごくゆっくり。 */
const CAUSTICS_FLOW_X = 3.2
const CAUSTICS_FLOW_Y = -1.7
/** テクスチャ 768px を盤面上で何倍に敷くか (小さいほど網目が大きい)。 */
const CAUSTICS_TILE_SCALE = 0.55

export class BeakerPlate {
  private readonly back: Sprite | null
  private readonly backMask: Sprite | null
  private readonly overlay: TilingSprite | null
  private readonly boardWidth: number
  private readonly boardHeight: number
  /** プレート写真の変換 (底ガラス帯・屈折マスクの配置導出用)。 */
  private readonly plateTransform: {
    x: number
    y: number
    width: number
    height: number
  } | null
  private backdropContext: BackdropContext | null = null
  private refractionSprite: Sprite | null = null
  private refractionMask: Sprite | null = null
  private shadowSprite: Sprite | null = null
  private baseGlassSprite: Sprite | null = null
  private elapsedSec = 0

  constructor(boardWidth: number, boardHeight: number) {
    this.boardWidth = boardWidth
    this.boardHeight = boardHeight
    const beakerTex = getBeakerTexture()
    if (beakerTex) {
      const sprite = new Sprite(beakerTex)
      const innerW = beakerTex.width * (BEAKER_INNER.right - BEAKER_INNER.left)
      const innerH = beakerTex.height * (BEAKER_INNER.bottom - BEAKER_INNER.top)
      const scaleX = boardWidth / innerW
      const scaleY = boardHeight / innerH
      sprite.scale.set(scaleX, scaleY)
      sprite.x = -BEAKER_INNER.left * beakerTex.width * scaleX
      sprite.y = -BEAKER_INNER.top * beakerTex.height * scaleY
      this.back = sprite
      this.plateTransform = {
        x: sprite.x,
        y: sprite.y,
        width: beakerTex.width * scaleX,
        height: beakerTex.height * scaleY,
      }

      // 写真の矩形の縁が環境との境界に出ないよう、フェザーマスクで溶かす。
      const featherTex = getFeatherTexture()
      if (featherTex) {
        const mask = new Sprite(featherTex)
        mask.x = sprite.x
        mask.y = sprite.y
        mask.width = beakerTex.width * scaleX
        mask.height = beakerTex.height * scaleY
        this.backMask = mask
      } else {
        this.backMask = null
      }
    } else {
      this.back = null
      this.backMask = null
      this.plateTransform = null
    }

    const causticsTex = getCausticsTexture()
    if (causticsTex) {
      const tiling = new TilingSprite({
        texture: causticsTex,
        width: boardWidth,
        height: boardHeight,
      })
      tiling.tileScale.set(CAUSTICS_TILE_SCALE, CAUSTICS_TILE_SCALE)
      tiling.blendMode = 'add'
      tiling.alpha = CAUSTICS_ALPHA
      this.overlay = tiling
    } else {
      this.overlay = null
    }
  }

  /** 写真スプライト (盤面の最背面に置く)。未読み込み時は null。 */
  getBackSprite(): Sprite | null {
    return this.back
  }

  /**
   * 写真スプライト用のフェザーマスク。呼び出し側が写真と同じ
   * レイヤー階層に addChild し、`backSprite.mask` に設定する。
   */
  getBackMask(): Sprite | null {
    return this.backMask
  }

  /** コースティクス overlay (ブロックの上に薄く重ねる)。未読み込み時は null。 */
  getCausticsOverlay(): TilingSprite | null {
    return this.overlay
  }

  /**
   * 背景コンテキスト (盤面のビュー原点とビュー寸法) を設定する (Issue #79)。
   * 屈折スプライトの配置計算に使う。未設定なら屈折は出ない (従来動作)。
   */
  setBackdropContext(context: BackdropContext): void {
    this.backdropContext = context
    this.updateRefractionSprites()
  }

  private updateRefractionSprites(): void {
    const ctx = this.backdropContext
    // 屈折テクスチャは backdrop の向きに合うものを選ぶ (Issue #111):
    // ビューが縦長なら縦長プレート由来、それ以外は横長プレート由来
    // (layoutModeForWindow と同じ規則)。向きの屈折が生成できていない
    // 場合は getter 側でもう一方の向きへフォールバックする。
    const refractedTex = ctx
      ? getRefractedGameTexture(layoutModeForWindow(ctx.viewW, ctx.viewH))
      : null
    // 生成失敗時は既存 sprite を維持する (レビュー N3)。現行フローでは
    // loadPlates() の再実行後にここが失敗する経路は到達不能だが、参照を
    // null に落とすと装着済み sprite が孤児化し (PlayerBoard の
    // refractionAttached が true のまま再装着されず、destroy() からも
    // 漏れる) ため、失敗では何も変えない。
    if (!ctx || !refractedTex || !this.plateTransform) {
      return
    }
    const maskTex = getWaterRegionMaskTexture()
    if (!maskTex) {
      return
    }
    if (!this.refractionSprite) {
      this.refractionSprite = new Sprite(refractedTex)
    } else {
      // テクスチャも再設定する: loadPlates() 再実行で差し替わった
      // テクスチャ参照に追随する。
      this.refractionSprite.texture = refractedTex
    }
    const placement = refractionSpritePlacement({
      boardViewX: ctx.boardViewX,
      boardViewY: ctx.boardViewY,
      viewW: ctx.viewW,
      viewH: ctx.viewH,
      envWidth: refractedTex.width,
      envHeight: refractedTex.height,
    })
    this.refractionSprite.x = placement.x
    this.refractionSprite.y = placement.y
    this.refractionSprite.scale.set(placement.scale)
    if (!this.refractionMask) {
      this.refractionMask = new Sprite(maskTex)
    } else {
      this.refractionMask.texture = maskTex
    }
    // マスクの変換は back のフェザーマスクと同一 (プレート矩形に一致)。
    this.refractionMask.x = this.plateTransform.x
    this.refractionMask.y = this.plateTransform.y
    this.refractionMask.width = this.plateTransform.width
    this.refractionMask.height = this.plateTransform.height
    this.refractionSprite.mask = this.refractionMask
  }

  /** 屈折スプライト (back より前に置く)。コンテキスト未設定時は null。 */
  getRefractionSprite(): Sprite | null {
    return this.refractionSprite
  }

  /** 屈折スプライト用の水域マスク。スプライトと同じ階層に置く。 */
  getRefractionMask(): Sprite | null {
    return this.refractionMask
  }

  /** 接地影スプライト (Issue #79、最背面に置く)。未生成時は null。 */
  getShadowSprite(): Sprite | null {
    if (this.shadowSprite) return this.shadowSprite
    // プレート写真が無い環境 (テスト等) では影も出さない (装飾レイヤー)。
    if (!this.plateTransform) return null
    const tex = getContactShadowTexture()
    if (!tex) return null
    const sprite = new Sprite(tex)
    const rect = contactShadowRect(this.boardWidth, this.boardHeight)
    sprite.x = rect.x
    sprite.y = rect.y
    sprite.width = rect.width
    sprite.height = rect.height
    sprite.alpha = CONTACT_SHADOW_ALPHA
    this.shadowSprite = sprite
    return sprite
  }

  /**
   * 厚い底ガラス帯スプライト (Issue #79)。プレート矩形のうち
   * v ∈ [バンド開始, 1] の帯に底ガラステクスチャを引き伸ばして重ねる。
   */
  getBaseGlassSprite(): Sprite | null {
    if (this.baseGlassSprite) return this.baseGlassSprite
    if (!this.plateTransform) return null
    const tex = getBaseGlassTexture()
    if (!tex) return null
    const v0 = BEAKER_INNER.bottom - BASE_GLASS_RISE_RATIO
    const sprite = new Sprite(tex)
    sprite.x = this.plateTransform.x
    sprite.y = this.plateTransform.y + v0 * this.plateTransform.height
    sprite.width = this.plateTransform.width
    sprite.height = (1 - v0) * this.plateTransform.height
    this.baseGlassSprite = sprite
    return sprite
  }

  /** 毎フレーム: コースティクスをゆっくり流し、alpha を呼吸させる。 */
  update(deltaMS: number): void {
    if (!this.overlay) return
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = Math.min(deltaMS, 50) / 1000
    this.elapsedSec += dt
    this.overlay.tilePosition.x += CAUSTICS_FLOW_X * dt
    this.overlay.tilePosition.y += CAUSTICS_FLOW_Y * dt
    this.overlay.alpha =
      CAUSTICS_ALPHA + Math.sin(this.elapsedSec * 0.45) * CAUSTICS_ALPHA_SWING
  }

  destroy(): void {
    if (this.back && !this.back.destroyed) this.back.destroy()
    if (this.backMask && !this.backMask.destroyed) this.backMask.destroy()
    if (this.overlay && !this.overlay.destroyed) this.overlay.destroy()
    if (this.refractionSprite && !this.refractionSprite.destroyed) {
      this.refractionSprite.destroy()
    }
    if (this.refractionMask && !this.refractionMask.destroyed) {
      this.refractionMask.destroy()
    }
    if (this.shadowSprite && !this.shadowSprite.destroyed) {
      this.shadowSprite.destroy()
    }
    if (this.baseGlassSprite && !this.baseGlassSprite.destroyed) {
      this.baseGlassSprite.destroy()
    }
  }
}
