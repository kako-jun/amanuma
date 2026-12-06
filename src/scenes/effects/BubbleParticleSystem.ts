/**
 * 泡パーティクル (Issue #17、スプライト化は Issue #82)。
 *
 * 着地時 (`'land'`) / 消去時 (`'clear'`) の水中イベントから、小さな泡が
 * 上方へゆっくり立ち上がる。旧 `'spawn'` (着水) 種別は Issue #82 で廃止:
 * 着水は水面より上の現象なので泡ではなく水滴 (`SplashDropletSystem`) で
 * 表現し、泡は水中専用にした。
 *
 * - パーティクルは泡アートワーク (`assets/effects.ts`、写実生成 →
 *   輝度 alpha 化) の `Sprite`。バリアント選択・回転・スケールは
 *   注入 rng でパーティクルごとに散らす (スタンプ感の回避)。
 *   テクスチャが null (テスト/読み込み失敗) でも Sprite 自体は作り、
 *   個数・位置のライフサイクルは同一に保つ (見た目だけが無い)。
 * - `update(deltaMS)` を `Application.ticker` から毎フレーム呼ぶ。
 * - `emitBubbles({ x, y, kind, count })` で n 個のパーティクルを一気に発生させる。
 * - ライフサイクル末期 (`ageMs >= lifeMs`) に `sprite.destroy()` してリストから外す。
 * - **水中専用ルール (Issue #82)**: 泡の上端 (y - radius) が水面 (y=0) に
 *   達した泡は、水面で弾けるものとしてその場で消す。全 kind 共通。
 *
 * 座標は **本 Container ローカル座標 (= 盤面ピクセル座標)**。
 * `GameScene` が `BoardRenderer` と同じ position に重ねて配置する想定。
 */

import { Container, Sprite } from 'pixi.js'
import { getBubbleTextures, pickEffectTexture } from '../../assets/effects'

/** パーティクルの発生種別。視覚パラメータは同じだが、呼び出し元の意図を明示する。 */
export type BubbleKind = 'land' | 'clear' | 'ambient'

interface Bubble {
  sprite: Sprite
  /** ローカル x [px]、横揺れで毎フレーム書き換える基準値 */
  baseX: number
  /** ローカル y [px] */
  y: number
  /** 上昇速度 [px/s] (負値で上へ) */
  vy: number
  radius: number
  ageMs: number
  /** 生存時間 [ms]、`ageMs >= lifeMs` で消滅 */
  lifeMs: number
  kind: BubbleKind
  /** 横揺れ振幅 [px] (バリアント由来、update 時に毎フレーム参照する)。 */
  swayAmplitudePx: number
  /** 基本 alpha (バリアント由来)。update で寿命フェードと乗算する。 */
  baseAlpha: number
}

export interface EmitOptions {
  /** 発生中心の x [px] (Container ローカル) */
  x: number
  /** 発生中心の y [px] (Container ローカル) */
  y: number
  kind: BubbleKind
  /** 発生個数。既定 3 */
  count?: number
}

/** RNG は決定論的テストのため差し替え可能にする (`Math.random` 互換)。 */
export type RandomSource = () => number

const DEFAULT_COUNT = 3

/** 1 種類の発生バリアントの視覚パラメータ。 */
interface BubbleVariantParams {
  /** 寿命の下限 [ms]。 */
  lifeMsMin: number
  /** 寿命のレンジ [ms]、`lifeMsMin + rng() * lifeMsRange` で抽選。 */
  lifeMsRange: number
  /** 半径の下限 [px]。 */
  radiusMin: number
  /** 半径のレンジ [px]、`radiusMin + rng() * radiusRange` で抽選。 */
  radiusRange: number
  /** 上昇速度の下限 [px/s] (負値が上方向)。 */
  vyMin: number
  /** 上昇速度のレンジ [px/s] (負値が上方向に強くなる方向)。 */
  vyRange: number
  /** 発生位置のジッタ幅 [px] (中心 ± SPREAD/2)。 */
  spawnSpreadPx: number
  /** 横揺れの振幅 [px]。 */
  swayAmplitudePx: number
  /** Sprite の基本 alpha (0..1)。 */
  alpha: number
}

/**
 * バリアントごとのパラメータ。
 *
 * - `'land'` (#17): 着地セルから立ち上がる泡。
 * - `'clear'` (#19): 消去セルから「水中で気泡になってほどける」演出。
 *   寿命長め・半径少しバラつき・ゆっくり上昇。
 */
const VARIANT_PARAMS: Record<BubbleKind, BubbleVariantParams> = {
  land: {
    lifeMsMin: 1500,
    lifeMsRange: 1000,
    radiusMin: 2,
    radiusRange: 4,
    vyMin: -30,
    vyRange: -40,
    spawnSpreadPx: 12,
    swayAmplitudePx: 8,
    alpha: 0.6,
  },
  clear: {
    // 消去演出は「ほどけて昇る」イメージで寿命を長め (1500..2500ms)。
    lifeMsMin: 1500,
    lifeMsRange: 1000,
    // 半径は 2..5 px (元ブロック 48px 矩形より十分小さい)。
    radiusMin: 2,
    radiusRange: 3,
    // 仕様: -25 〜 -45 px/s (= -1.5 〜 -3 row/s 程度、ゆっくり上昇)。
    vyMin: -25,
    vyRange: -20,
    // 元ブロックのサイズを意識して内側に散らす (±10 px)。
    spawnSpreadPx: 20,
    // 横揺れ振幅 ±10 px。
    swayAmplitudePx: 10,
    // 水中の気泡感 (半透明)。
    alpha: 0.55,
  },
  ambient: {
    // 環境泡 (Issue #82 第2期): ゲームイベントに紐付かない常駐の気配。
    // land/clear より小さく・薄く・ゆっくり。寿命は長め (9..15 s):
    // 速い泡 (34 px/s 級 × 長寿命) は水底近くから水面まで昇り切って
    // 弾けるが、遅い組み合わせ (20 px/s × 9 s = 180 px) は水面まで
    // 届かず水中でフェードアウトする。どちらも意図したアンビエンス。
    // alpha は寿命で線形にフェードするため、中盤でも基本値の
    // 半分程度にしかならない。
    lifeMsMin: 9000,
    lifeMsRange: 6000,
    // 半径 1.5..3.5 px (land/clear の下限より小さい)。
    radiusMin: 1.5,
    radiusRange: 2,
    // 上昇速度 -20..-34 px/s (land/clear より遅い)。
    vyMin: -20,
    vyRange: -14,
    spawnSpreadPx: 12,
    swayAmplitudePx: 6,
    alpha: 0.35,
  },
}

/** 横揺れの周期係数 (ageMs を割る値が大きいほどゆっくり)。 */
const SWAY_PERIOD_DIV = 200

export class BubbleParticleSystem extends Container {
  private readonly bubbles: Bubble[] = []
  private readonly rng: RandomSource

  constructor(rng: RandomSource = Math.random) {
    super()
    this.rng = rng
  }

  /**
   * n 個のパーティクルを発生させる。`count` を 0 以下にすると no-op。
   * `kind` は視覚的には同じ挙動だが、呼び出し元の意図を明示する目的で保持する。
   *
   * 注: PIXI の `Container` は `EventEmitter.emit` を継承するため、
   * 衝突を避けて `emitBubbles` という名前にしている。
   */
  emitBubbles(opts: EmitOptions): void {
    const count = opts.count ?? DEFAULT_COUNT
    for (let i = 0; i < count; i++) {
      this.spawnBubble(opts.x, opts.y, opts.kind)
    }
  }

  /**
   * 全パーティクルを 1 フレーム進める。
   *
   * - `deltaMS` は PIXI の `Ticker.deltaMS` (前フレームからの経過 ms) を想定。
   * - 0 以下・NaN は no-op。
   * - 寿命到達、または泡の上端が水面 (y=0) に達したパーティクルは
   *   `destroy()` してリストから外す (水中専用ルール、Issue #82)。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = deltaMS / 1000

    // 後方から走査して `splice` でも index がずれないようにする。
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i]
      b.ageMs += deltaMS
      b.y += b.vy * dt

      // 横揺れ (基準 x からの sin オフセット)、振幅はバリアント依存。
      const sway = Math.sin(b.ageMs / SWAY_PERIOD_DIV) * b.swayAmplitudePx
      b.sprite.x = b.baseX + sway
      b.sprite.y = b.y

      // ライフサイクル末期にフェードアウト (線形)。
      const t = b.ageMs / b.lifeMs
      b.sprite.alpha = b.baseAlpha * Math.max(0, 1 - t)

      // 水中専用: 上端が水面に達した泡は水面で弾けて消える。
      const reachedSurface = b.y - b.radius <= 0
      if (b.ageMs >= b.lifeMs || reachedSurface) {
        b.sprite.destroy()
        this.bubbles.splice(i, 1)
      }
    }
  }

  /** 現在生存中のパーティクル数 (テスト用)。 */
  get activeCount(): number {
    return this.bubbles.length
  }

  /**
   * Container 破棄。生存中の Sprite も明示的に destroy する。
   * Pixi の destroy({ children: true }) でも回収されるが、bubbles 配列を
   * 整合した状態に戻すために自前でクリアする。
   */
  destroy(
    options?:
      | boolean
      | { children?: boolean; texture?: boolean; textureSource?: boolean }
  ): void {
    for (const b of this.bubbles) {
      b.sprite.destroy()
    }
    this.bubbles.length = 0
    super.destroy(options)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  private spawnBubble(x: number, y: number, kind: BubbleKind): void {
    const params = VARIANT_PARAMS[kind]
    const radius = params.radiusMin + this.rng() * params.radiusRange
    // 泡アートワークのバリアントを rng で選び、回転も散らす。
    // テクスチャが無い環境 (テスト等) では無地 Sprite になり見た目だけ消える。
    const tex = pickEffectTexture(getBubbleTextures(), this.rng())
    const sprite = new Sprite(tex ?? undefined)
    sprite.anchor.set(0.5)
    if (tex && tex.width > 0) {
      // radius はスプライトの半径に写す (直径 = テクスチャ長辺 × scale)。
      sprite.scale.set((radius * 2) / Math.max(tex.width, tex.height))
    }
    sprite.rotation = this.rng() * Math.PI * 2
    sprite.alpha = params.alpha

    // 発生位置のジッタ (中心 ± spawnSpreadPx/2)。
    const baseX = x + (this.rng() - 0.5) * params.spawnSpreadPx
    sprite.x = baseX
    sprite.y = y
    this.addChild(sprite)

    const vy = params.vyMin + this.rng() * params.vyRange
    const lifeMs = params.lifeMsMin + this.rng() * params.lifeMsRange

    this.bubbles.push({
      sprite,
      baseX,
      y,
      vy,
      radius,
      ageMs: 0,
      lifeMs,
      kind,
      swayAmplitudePx: params.swayAmplitudePx,
      baseAlpha: params.alpha,
    })
  }
}
