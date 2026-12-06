/**
 * ビーカー外側ガラスの結露 (Issue #82 第2期)。
 *
 * ゲームプレイとは無関係の「生活感」: 容器の外側のガラス面に小さな
 * 水滴が現れて少しずつ育ち、たまに 1 つがガラスを伝って流れ落ちる。
 * 滴はビーカー写真 (プレート) の上、水域 (= 盤面矩形) の外側だけに
 * 置く: 左右のガラス余白と水面より上のガラス帯が置き場所で、
 * ブロック・数字・水面ラインの可読性には一切触れない。
 *
 * 座標は盤面ローカル (盤面左上 = (0,0)、水面 = y=0)。プレートの
 * 外形矩形は `BeakerPlate` と同じ逆算 (プレート写真の水域
 * {@link BEAKER_INNER} が盤面矩形に一致) で比率だけから導くため、
 * テクスチャ実寸には依存しない。
 *
 * ライフサイクル (滴ごと):
 * - 出現: 小さくフェード/スケールインする。
 * - 成長: 数秒かけて 1.3〜1.6 倍までゆっくり育つ。
 * - 静止: そのまま留まる。一定間隔の抽選で「流れ」が始まることがある。
 * - 流れ: 重力で加速しながら下へ滑り、少し伸びて薄くなり、
 *   一定距離を流れるかプレート下部に達したら消える。
 * - 流れなかった滴は最大静止時間を過ぎるとフェードアウトして消える。
 *
 * スポーン間隔・位置はすべて乱数で、ループして見えないようにしている。
 * RNG は決定論的テストのため差し替え可能 (`Math.random` 互換)。
 */
import { Container, Sprite } from 'pixi.js'
import {
  getCondensationTextures,
  pickEffectTexture,
} from '../../assets/effects'
import { BEAKER_INNER } from '../../assets/plates'
import type { RandomSource } from './BubbleParticleSystem'

/** 同時に存在する結露滴の最大数。 */
export const CONDENSATION_MAX_ALIVE = 6
/** スポーン間隔 [ms] の範囲。 */
export const CONDENSATION_SPAWN_INTERVAL_MIN_MS = 1400
export const CONDENSATION_SPAWN_INTERVAL_MAX_MS = 3800
/** 滴の表示幅 [px] の範囲 (成長前の基準サイズ)。 */
export const CONDENSATION_SIZE_MIN_PX = 9
export const CONDENSATION_SIZE_MAX_PX = 16
/** 成長倍率の範囲 (基準サイズ × この倍率まで育つ)。 */
export const CONDENSATION_GROWTH_MIN = 1.3
export const CONDENSATION_GROWTH_MAX = 1.6
/** 成長にかかる時間 [ms] の範囲。 */
export const CONDENSATION_GROW_MS_MIN = 4000
export const CONDENSATION_GROW_MS_MAX = 9000
/** 出現時のフェードイン時間 [ms]。 */
export const CONDENSATION_FADE_IN_MS = 800
/** 「流れ」抽選の間隔 [ms] と、1 回あたりの開始確率。 */
export const CONDENSATION_RUN_CHECK_INTERVAL_MS = 1000
export const CONDENSATION_RUN_CHANCE_PER_CHECK = 0.16
/** 静止の最大時間 [ms]。過ぎたら (流れなくても) フェードアウトする。 */
export const CONDENSATION_SIT_MAX_MS = 14000
/** フェードアウト時間 [ms]。 */
export const CONDENSATION_FADE_OUT_MS = 900
/** 流れの加速度 [px/s^2] と初速 [px/s]。 */
export const CONDENSATION_RUN_ACCEL_PX_PER_S2 = 300
export const CONDENSATION_RUN_INITIAL_VY_PX_PER_S = 12
/** 流れの最大距離 [px]。これだけ流れたら消える。 */
export const CONDENSATION_RUN_MAX_DISTANCE_PX = 150
/** 滴の基本 alpha。 */
export const CONDENSATION_BASE_ALPHA = 0.85
/** プレート外周から滴を離す余白 [px]。 */
export const CONDENSATION_PLATE_MARGIN_PX = 6
/** 水面ライン (y=0) から上帯の滴を離す余白 [px]。 */
export const CONDENSATION_WATERLINE_MARGIN_PX = 6
/** 盤面矩形の左右端から滴を離す余白 [px] (ガラス余白の内側境界)。 */
export const CONDENSATION_BOARD_MARGIN_PX = 3

export interface PlateRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * プレート写真の外形矩形 (盤面ローカル、純粋関数)。
 * `BeakerPlate` がスプライトに適用するのと同じ逆算を比率だけで行う:
 * 写真の水域 (BEAKER_INNER) が盤面矩形 (boardWidth × boardHeight) に
 * 一致するので、外形は盤面を 1/(right-left) 倍・1/(bottom-top) 倍に
 * 広げ、左上を (-left, -top) 分ずらした矩形になる。
 */
export function plateOuterRect(
  boardWidth: number,
  boardHeight: number
): PlateRect {
  const width = boardWidth / (BEAKER_INNER.right - BEAKER_INNER.left)
  const height = boardHeight / (BEAKER_INNER.bottom - BEAKER_INNER.top)
  return {
    x: -BEAKER_INNER.left * width,
    y: -BEAKER_INNER.top * height,
    width,
    height,
  }
}

/** 滴を置ける帯 (盤面ローカル矩形)。 */
export interface CondensationRegion {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 滴を置ける 3 つの帯 (純粋関数): プレート内側かつ盤面矩形の外側。
 * - left / right: 盤面の左右のガラス余白 (縦は水面下も含む全域)。
 * - top: 水面より上のガラス帯 (横はプレート全幅)。
 */
export function condensationRegions(
  boardWidth: number,
  boardHeight: number
): CondensationRegion[] {
  const plate = plateOuterRect(boardWidth, boardHeight)
  const m = CONDENSATION_PLATE_MARGIN_PX
  const innerLeft = plate.x + m
  const innerRight = plate.x + plate.width - m
  const innerTop = plate.y + m
  const innerBottom = plate.y + plate.height - m
  const regions: CondensationRegion[] = [
    {
      x: innerLeft,
      y: innerTop,
      width: Math.max(0, -CONDENSATION_BOARD_MARGIN_PX - innerLeft),
      height: Math.max(0, innerBottom - innerTop),
    },
    {
      x: boardWidth + CONDENSATION_BOARD_MARGIN_PX,
      y: innerTop,
      width: Math.max(
        0,
        innerRight - (boardWidth + CONDENSATION_BOARD_MARGIN_PX)
      ),
      height: Math.max(0, innerBottom - innerTop),
    },
    {
      x: innerLeft,
      y: innerTop,
      width: Math.max(0, innerRight - innerLeft),
      height: Math.max(
        0,
        -CONDENSATION_WATERLINE_MARGIN_PX - innerTop
      ),
    },
  ]
  return regions.filter(r => r.width > 4 && r.height > 4)
}

type DropletPhase = 'growing' | 'sitting' | 'running' | 'fading'

interface CondensationDroplet {
  sprite: Sprite
  x: number
  y: number
  /** 基準表示幅 [px] (成長倍率を掛ける前の幅)。 */
  baseSizePx: number
  /** 成長倍率の目標 (1.3〜1.6)。 */
  growthTarget: number
  growMs: number
  ageMs: number
  phase: DropletPhase
  /** 次の「流れ」抽選までの残り [ms]。 */
  runCheckMs: number
  /** 流れの現在速度 [px/s]。 */
  vy: number
  /** 流れた距離 [px]。 */
  runDistancePx: number
  /** フェードアウト経過 [ms]。 */
  fadeMs: number
}

export class CondensationSystem extends Container {
  private readonly droplets: CondensationDroplet[] = []
  private readonly rng: RandomSource
  private readonly regions: CondensationRegion[]
  private readonly plateBottomY: number
  private spawnTimerMs: number

  constructor(
    boardWidth: number,
    boardHeight: number,
    rng: RandomSource = Math.random
  ) {
    super()
    this.rng = rng
    this.regions = condensationRegions(boardWidth, boardHeight)
    const plate = plateOuterRect(boardWidth, boardHeight)
    this.plateBottomY = plate.y + plate.height - CONDENSATION_PLATE_MARGIN_PX
    this.spawnTimerMs = this.nextSpawnIntervalMs()
  }

  /** 現在生存中の滴数 (テスト用)。 */
  get activeCount(): number {
    return this.droplets.length
  }

  /** 滴の現在位置のスナップショット (テスト用)。 */
  dropletPositions(): { x: number; y: number }[] {
    return this.droplets.map(d => ({ x: d.x, y: d.y }))
  }

  /** 滴の現在のフェーズ列 (テスト用)。 */
  dropletPhases(): DropletPhase[] {
    return this.droplets.map(d => d.phase)
  }

  /**
   * 全滴を 1 フレーム進め、スポーンも管理する。
   * 0 以下・非有限の deltaMS は no-op。
   */
  update(deltaMS: number): void {
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    const dt = deltaMS / 1000

    this.spawnTimerMs -= deltaMS
    if (this.spawnTimerMs <= 0) {
      this.spawnTimerMs = this.nextSpawnIntervalMs()
      if (this.droplets.length < CONDENSATION_MAX_ALIVE) {
        this.spawnDroplet()
      }
    }

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i]
      d.ageMs += deltaMS
      let remove = false

      if (d.phase === 'growing' && d.ageMs >= d.growMs) {
        d.phase = 'sitting'
        d.runCheckMs = CONDENSATION_RUN_CHECK_INTERVAL_MS
      }
      if (d.phase === 'sitting') {
        d.runCheckMs -= deltaMS
        if (d.runCheckMs <= 0) {
          d.runCheckMs = CONDENSATION_RUN_CHECK_INTERVAL_MS
          if (this.rng() < CONDENSATION_RUN_CHANCE_PER_CHECK) {
            d.phase = 'running'
            d.vy = CONDENSATION_RUN_INITIAL_VY_PX_PER_S
          }
        }
        if (
          d.phase === 'sitting' &&
          d.ageMs - d.growMs >= CONDENSATION_SIT_MAX_MS
        ) {
          d.phase = 'fading'
          d.fadeMs = 0
        }
      }

      let growth = 1
      if (d.phase === 'growing') {
        const t = Math.min(1, d.ageMs / d.growMs)
        growth = 1 + (d.growthTarget - 1) * t
      } else {
        growth = d.growthTarget
      }

      let elongate = 1
      if (d.phase === 'running') {
        d.vy += CONDENSATION_RUN_ACCEL_PX_PER_S2 * dt
        const dy = d.vy * dt
        d.y += dy
        d.runDistancePx += dy
        // 速くなるほど少し縦に伸びる (上限 1.6 倍)。
        elongate = Math.min(1.6, 1 + d.vy / 400)
        if (
          d.runDistancePx >= CONDENSATION_RUN_MAX_DISTANCE_PX ||
          d.y >= this.plateBottomY
        ) {
          remove = true
        }
      }
      if (d.phase === 'fading') {
        d.fadeMs += deltaMS
        if (d.fadeMs >= CONDENSATION_FADE_OUT_MS) remove = true
      }

      const widthPx = d.baseSizePx * growth
      d.sprite.x = d.x
      d.sprite.y = d.y
      // 表示幅が widthPx になる一様スケールを基準に、流れ中は縦に
      // 伸ばし (elongate)、横はその平方根で少し細くする。
      const texW = d.sprite.texture?.width || 96
      const baseScale = widthPx / texW
      d.sprite.scale.set(baseScale / Math.sqrt(elongate), baseScale * elongate)

      let alpha = CONDENSATION_BASE_ALPHA
      if (d.ageMs < CONDENSATION_FADE_IN_MS) {
        alpha *= d.ageMs / CONDENSATION_FADE_IN_MS
      }
      if (d.phase === 'running') {
        alpha *= Math.max(
          0,
          1 - d.runDistancePx / CONDENSATION_RUN_MAX_DISTANCE_PX
        )
      }
      if (d.phase === 'fading') {
        alpha *= Math.max(0, 1 - d.fadeMs / CONDENSATION_FADE_OUT_MS)
      }
      d.sprite.alpha = alpha

      if (remove) {
        d.sprite.destroy()
        this.droplets.splice(i, 1)
      }
    }
  }

  /** Container 破棄。生存中の Sprite も明示的に destroy する。 */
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

  private nextSpawnIntervalMs(): number {
    return (
      CONDENSATION_SPAWN_INTERVAL_MIN_MS +
      this.rng() *
        (CONDENSATION_SPAWN_INTERVAL_MAX_MS -
          CONDENSATION_SPAWN_INTERVAL_MIN_MS)
    )
  }

  private spawnDroplet(): void {
    if (this.regions.length === 0) return
    const region =
      this.regions[
        Math.min(
          this.regions.length - 1,
          Math.floor(this.rng() * this.regions.length)
        )
      ]
    const x = region.x + this.rng() * region.width
    const y = region.y + this.rng() * region.height
    const tex = pickEffectTexture(getCondensationTextures(), this.rng())
    const sprite = new Sprite(tex ?? undefined)
    sprite.anchor.set(0.5)
    sprite.x = x
    sprite.y = y
    sprite.alpha = 0
    this.addChild(sprite)
    this.droplets.push({
      sprite,
      x,
      y,
      baseSizePx:
        CONDENSATION_SIZE_MIN_PX +
        this.rng() * (CONDENSATION_SIZE_MAX_PX - CONDENSATION_SIZE_MIN_PX),
      growthTarget:
        CONDENSATION_GROWTH_MIN +
        this.rng() * (CONDENSATION_GROWTH_MAX - CONDENSATION_GROWTH_MIN),
      growMs:
        CONDENSATION_GROW_MS_MIN +
        this.rng() * (CONDENSATION_GROW_MS_MAX - CONDENSATION_GROW_MS_MIN),
      ageMs: 0,
      phase: 'growing',
      runCheckMs: CONDENSATION_RUN_CHECK_INTERVAL_MS,
      vy: 0,
      runDistancePx: 0,
      fadeMs: 0,
    })
  }
}
