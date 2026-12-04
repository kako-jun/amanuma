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
  BEAKER_INNER,
  getBeakerTexture,
  getCausticsTexture,
  getFeatherTexture,
} from '../../assets/plates'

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
  private elapsedSec = 0

  constructor(boardWidth: number, boardHeight: number) {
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
  }
}
