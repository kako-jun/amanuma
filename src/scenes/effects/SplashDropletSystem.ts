/**
 * 着水時の水滴しぶき (Issue #82)。
 *
 * 着水 (ブロックが水面 y=0 を通過) の瞬間、水面から小さな水滴が
 * 空中へ跳ね上がり、重力で落ちて水面に戻って消える演出。
 * 旧実装は着水点で泡を出し、それが水面より上へ昇って見える
 * 物理的におかしい絵になっていたため、泡は水中専用にし、
 * 水面より上は「水滴」で表現するよう分離した (Issue #82)。
 *
 * - パーティクルは水滴アートワーク (`assets/effects.ts`) の Sprite。
 *   テクスチャが null (テスト/読み込み失敗) でも Sprite 自体は作り、
 *   個数・位置のライフサイクルは同一に保つ (見た目だけが無い)。
 * - 座標は盤面ローカル (水面が y=0、水面より上は y<0)。
 *   水滴の中心 (軌跡) は水面より上 (y<=0) だけを飛ぶ: 上向き初速 +
 *   重力で放物線を描き、水面 (y>=0) へ戻った瞬間に消える。
 *   ただしスポーン直後 (中心 y=0) はスプライトの下半分が水面を
 *   跨ぐことがある — 実際のしぶきが半分水に浸かって見えるのと
 *   同じ自然な絵であり、保証はあくまで中心・軌跡についてである。
 * - RNG は決定論的テストのため差し替え可能 (`Math.random` 互換)。
 */

import { Container, Sprite } from 'pixi.js'
import { getDropletTextures, pickEffectTexture } from '../../assets/effects'
import type { RandomSource } from './BubbleParticleSystem'

interface Droplet {
  sprite: Sprite
  x: number
  y: number
  /** 横速度 [px/s] */
  vx: number
  /** 縦速度 [px/s] (負値で上へ) */
  vy: number
  ageMs: number
}

export interface EmitDropletOptions {
  /** 発生中心の x [px] (Container ローカル) */
  x: number
  /** 発生位置の y [px]。着水は水面 y=0 固定を想定。 */
  y: number
  /** 発生個数。既定 {@link DEFAULT_DROPLET_COUNT} */
  count?: number
}

/** 着水 1 回あたりの水滴数。旧着水泡 3 個より多めの小粒で「しぶき」らしくする。 */
export const DEFAULT_DROPLET_COUNT = 8
/** 重力加速度 [px/s^2] (下向き正)。 */
const GRAVITY_PX_PER_S2 = 380
/** 初速 (上向き) の下限・レンジ [px/s]。到達高さは約 8〜38px。 */
const VY_MIN = -80
const VY_RANGE = -90
/** 横速度の広がり [px/s] (中心 ± この値/2)。 */
const VX_SPREAD = 70
/** 発生位置のジッタ幅 [px] (中心 ± この値/2)。 */
const SPAWN_SPREAD_PX = 14
/** 水滴スプライトの幅の下限・レンジ [px]。 */
const SIZE_MIN = 7
const SIZE_RANGE = 8
/** 安全上限の寿命 [ms]。通常は水面復帰で先に消える。 */
const MAX_LIFE_MS = 1500
/** 基本 alpha。末期に少しだけ落とす。 */
const BASE_ALPHA = 0.95

export class SplashDropletSystem extends Container {
  private readonly droplets: Droplet[] = []
  private readonly rng: RandomSource

  constructor(rng: RandomSource = Math.random) {
    super()
    this.rng = rng
  }

  /**
   * n 個の水滴を発生させる。`count` を 0 以下にすると no-op。
   * 注: PIXI の `Container` は `EventEmitter.emit` を継承するため、
   * 衝突を避けて `emitDroplets` という名前にしている (泡と同方針)。
   */
  emitDroplets(opts: EmitDropletOptions): void {
    const count = opts.count ?? DEFAULT_DROPLET_COUNT
    for (let i = 0; i < count; i++) {
      this.spawnDroplet(opts.x, opts.y)
    }
  }

  /**
   * 全パーティクルを 1 フレーム進める。
   * - `deltaMS` は PIXI の `Ticker.deltaMS` を想定。0 以下・NaN は no-op。
   * - 水面 (y>=0) へ戻った水滴と寿命到達した水滴は destroy して外す。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = deltaMS / 1000

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i]
      d.ageMs += deltaMS
      d.vy += GRAVITY_PX_PER_S2 * dt
      d.x += d.vx * dt
      d.y += d.vy * dt
      d.sprite.x = d.x
      d.sprite.y = d.y
      // 落下局面で水面に近づいたら少しずつ薄くする
      // (水面でパッと消える段差を目立たせないため)。
      const nearSurface = d.vy > 0 ? Math.min(1, Math.max(0.3, -d.y / 12)) : 1
      d.sprite.alpha = BASE_ALPHA * nearSurface

      if ((d.vy > 0 && d.y >= 0) || d.ageMs >= MAX_LIFE_MS) {
        d.sprite.destroy()
        this.droplets.splice(i, 1)
      }
    }
  }

  /** 現在生存中の水滴数 (テスト用)。 */
  get activeCount(): number {
    return this.droplets.length
  }

  /** Container 破棄。生存中の Sprite も明示的に destroy する (泡と同方針)。 */
  destroy(
    options?:
      | boolean
      | { children?: boolean; texture?: boolean; textureSource?: boolean }
  ): void {
    for (const d of this.droplets) {
      d.sprite.destroy()
    }
    this.droplets.length = 0
    super.destroy(options)
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  private spawnDroplet(x: number, y: number): void {
    const tex = pickEffectTexture(getDropletTextures(), this.rng())
    const sprite = new Sprite(tex ?? undefined)
    sprite.anchor.set(0.5)
    const size = SIZE_MIN + this.rng() * SIZE_RANGE
    if (tex && tex.width > 0) {
      sprite.scale.set(size / tex.width)
    }
    sprite.rotation = (this.rng() - 0.5) * 0.9
    sprite.alpha = BASE_ALPHA

    const baseX = x + (this.rng() - 0.5) * SPAWN_SPREAD_PX
    sprite.x = baseX
    sprite.y = y
    this.addChild(sprite)

    this.droplets.push({
      sprite,
      x: baseX,
      y,
      vx: (this.rng() - 0.5) * VX_SPREAD,
      vy: VY_MIN + this.rng() * VY_RANGE,
      ageMs: 0,
    })
  }
}
