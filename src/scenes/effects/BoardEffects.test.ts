/**
 * BoardEffects のユニットテスト (Issue #57)。
 *
 * 旧 PlayerBoard が直叩きしていた演出発火 (splash / emitBubbles / shake) を
 * 切り出した統括モジュール。意味のあるイベント API が、下位サブシステムを
 * **挙動不変の引数** で呼ぶことを縛る (= リファクタの安全網)。
 *
 * 下位 (WaterSurface / BubbleParticleSystem) は spy で差し替え、座標変換
 * (col → ピクセル) と固定パラメータ (intensity / count / kind) を検証する。
 * CELL_SIZE 依存はテスト内で再計算して期待値を作る (定数変更に追従)。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  AMBIENT_BUBBLE_INTERVAL_MIN_MS,
  BoardEffects,
  type ShakeTarget,
} from './BoardEffects'
import { BubbleParticleSystem, type EmitOptions } from './BubbleParticleSystem'
import {
  SplashDropletSystem,
  type EmitDropletOptions,
} from './SplashDropletSystem'
import { WaterSurface } from './WaterSurface'
import { CELL_SIZE } from '../../constants/colors'

/** col の中心ピクセル x。 */
function cx(col: number): number {
  return col * CELL_SIZE + CELL_SIZE / 2
}
/** row の中心ピクセル y。 */
function cy(row: number): number {
  return row * CELL_SIZE + CELL_SIZE / 2
}

interface Harness {
  effects: BoardEffects
  splash: ReturnType<typeof vi.fn>
  waterUpdate: ReturnType<typeof vi.fn>
  emitBubbles: ReturnType<typeof vi.fn>
  bubblesUpdate: ReturnType<typeof vi.fn>
  emitDroplets: ReturnType<typeof vi.fn>
  dropletsUpdate: ReturnType<typeof vi.fn>
  shake: ReturnType<typeof vi.fn>
}

function makeHarness(cols = 5): Harness {
  const splash = vi.fn()
  const waterUpdate = vi.fn()
  const emitBubbles = vi.fn()
  const bubblesUpdate = vi.fn()
  const emitDroplets = vi.fn()
  const dropletsUpdate = vi.fn()
  const shake = vi.fn()

  const water = {
    splash,
    update: waterUpdate,
  } as unknown as WaterSurface
  const bubbles = {
    emitBubbles,
    update: bubblesUpdate,
  } as unknown as BubbleParticleSystem
  const droplets = {
    emitDroplets,
    update: dropletsUpdate,
  } as unknown as SplashDropletSystem
  const shakeTarget: ShakeTarget = { shake }

  const effects = new BoardEffects(water, bubbles, droplets, shakeTarget, cols)
  return {
    effects,
    splash,
    waterUpdate,
    emitBubbles,
    bubblesUpdate,
    emitDroplets,
    dropletsUpdate,
    shake,
  }
}

describe('BoardEffects.onEnterWater', () => {
  it('控えめ波紋 (0.7) + 水滴 8 個を col 中心 y=0 で発火し、泡は出さない (Issue #82)', () => {
    const h = makeHarness()
    h.effects.onEnterWater(2)

    expect(h.splash).toHaveBeenCalledTimes(1)
    expect(h.splash).toHaveBeenCalledWith(cx(2), 0.7)

    // Issue #82: 着水は水面より上の現象なので泡ではなく水滴で表現する。
    expect(h.emitDroplets).toHaveBeenCalledTimes(1)
    expect(h.emitDroplets).toHaveBeenCalledWith({
      x: cx(2),
      y: 0,
      count: 8,
    } satisfies EmitDropletOptions)
    expect(h.emitBubbles).not.toHaveBeenCalled()

    // 着水ではシェイクしない。
    expect(h.shake).not.toHaveBeenCalled()
  })

  it('BE-01 (端ケース): col=0 では x = CELL_SIZE/2 で発火する (Issue #82)', () => {
    const h = makeHarness()
    h.effects.onEnterWater(0)

    expect(cx(0)).toBe(CELL_SIZE / 2)
    expect(h.splash).toHaveBeenCalledWith(CELL_SIZE / 2, 0.7)
    expect(h.emitDroplets).toHaveBeenCalledTimes(1)
    expect(h.emitDroplets).toHaveBeenCalledWith({
      x: CELL_SIZE / 2,
      y: 0,
      count: 8,
    } satisfies EmitDropletOptions)
    expect(h.emitBubbles).not.toHaveBeenCalled()
  })
})

describe('BoardEffects.onLand', () => {
  it('強め波紋 (1.0) + land 泡 4 個 + 着水セルのシェイクを発火する', () => {
    const h = makeHarness()
    h.effects.onLand(7, 3)

    expect(h.splash).toHaveBeenCalledTimes(1)
    expect(h.splash).toHaveBeenCalledWith(cx(3), 1.0)

    expect(h.emitBubbles).toHaveBeenCalledTimes(1)
    expect(h.emitBubbles).toHaveBeenCalledWith({
      x: cx(3),
      y: cy(7),
      kind: 'land',
      count: 4,
    } satisfies EmitOptions)

    expect(h.shake).toHaveBeenCalledTimes(1)
    expect(h.shake).toHaveBeenCalledWith(7, 3)

    // RG-02 (Issue #82): 着地は水中イベントなので水滴は出さない。
    expect(h.emitDroplets).not.toHaveBeenCalled()
  })
})

describe('BoardEffects.onClear', () => {
  it('消去セル (key=row*cols+col) ごとに clear 泡 4 個を中心座標で発火する', () => {
    const cols = 5
    const h = makeHarness(cols)
    // (row=1, col=2) → key=7、(row=0, col=4) → key=4。
    const positions = new Set<number>([1 * cols + 2, 0 * cols + 4])
    h.effects.onClear(positions)

    expect(h.emitBubbles).toHaveBeenCalledTimes(2)
    expect(h.emitBubbles).toHaveBeenCalledWith({
      x: cx(2),
      y: cy(1),
      kind: 'clear',
      count: 4,
    } satisfies EmitOptions)
    expect(h.emitBubbles).toHaveBeenCalledWith({
      x: cx(4),
      y: cy(0),
      kind: 'clear',
      count: 4,
    } satisfies EmitOptions)

    // clear では波紋・シェイクは出さない (泡のみ)。
    expect(h.splash).not.toHaveBeenCalled()
    expect(h.shake).not.toHaveBeenCalled()

    // RG-03 (Issue #82): 消去も水中イベントなので水滴は出さない。
    expect(h.emitDroplets).not.toHaveBeenCalled()
  })

  it('空 positions では何も発火しない', () => {
    const h = makeHarness()
    h.effects.onClear(new Set())
    expect(h.emitBubbles).not.toHaveBeenCalled()
  })
})

describe('BoardEffects.update', () => {
  it('毎フレーム water.update() と bubbles.update(deltaMS) と droplets.update(deltaMS) を呼ぶ', () => {
    const h = makeHarness()
    h.effects.update(16.6)
    expect(h.waterUpdate).toHaveBeenCalledTimes(1)
    expect(h.bubblesUpdate).toHaveBeenCalledTimes(1)
    expect(h.bubblesUpdate).toHaveBeenCalledWith(16.6)
    expect(h.dropletsUpdate).toHaveBeenCalledTimes(1)
    expect(h.dropletsUpdate).toHaveBeenCalledWith(16.6)
  })
})

describe('BoardEffects.destroy', () => {
  it('所有する water / bubbles / droplets を破棄し、shakeTarget は破棄しない', () => {
    const waterDestroy = vi.fn()
    const bubblesDestroy = vi.fn()
    const dropletsDestroy = vi.fn()
    const water = {
      update: vi.fn(),
      splash: vi.fn(),
      destroy: waterDestroy,
    } as unknown as WaterSurface
    const bubbles = {
      update: vi.fn(),
      emitBubbles: vi.fn(),
      destroy: bubblesDestroy,
    } as unknown as BubbleParticleSystem
    const droplets = {
      update: vi.fn(),
      emitDroplets: vi.fn(),
      destroy: dropletsDestroy,
    } as unknown as SplashDropletSystem
    const shake = vi.fn()
    // shakeTarget は destroy を持たない (= 所有しない) ことを型レベルで示す。
    const effects = new BoardEffects(water, bubbles, droplets, { shake }, 5)

    effects.destroy({ children: true })
    expect(waterDestroy).toHaveBeenCalledTimes(1)
    expect(waterDestroy).toHaveBeenCalledWith({ children: true })
    expect(bubblesDestroy).toHaveBeenCalledTimes(1)
    expect(bubblesDestroy).toHaveBeenCalledWith({ children: true })
    expect(dropletsDestroy).toHaveBeenCalledTimes(1)
    expect(dropletsDestroy).toHaveBeenCalledWith({ children: true })
  })
})

describe('BoardEffects の実サブシステム統合 (Issue #82)', () => {
  it('BE-02: 実 BubbleParticleSystem / SplashDropletSystem でも着水は水滴 8 個だけで、泡は 0 のまま', () => {
    const water = new WaterSurface(5 * CELL_SIZE)
    const bubbles = new BubbleParticleSystem(() => 0.5)
    const droplets = new SplashDropletSystem(() => 0.5)
    const effects = new BoardEffects(
      water,
      bubbles,
      droplets,
      { shake: vi.fn() },
      5
    )

    effects.onEnterWater(2)
    expect(bubbles.activeCount).toBe(0)
    expect(droplets.activeCount).toBe(8)

    // 水滴は水面より上 (y <= 0) だけを飛び、泡は最後まで 0。
    for (let i = 0; i < 10; i++) {
      effects.update(50)
      for (const child of droplets.children) {
        expect((child as { y: number }).y).toBeLessThanOrEqual(0)
      }
      expect(bubbles.activeCount).toBe(0)
    }

    effects.destroy({ children: true })
  })

  it('BE-03: update / destroy は水滴モックにも同じ引数で届く (泡モックと区別して検証)', () => {
    const waterDestroy = vi.fn()
    const bubblesDestroy = vi.fn()
    const dropletsDestroy = vi.fn()
    const waterUpdate = vi.fn()
    const bubblesUpdate = vi.fn()
    const dropletsUpdate = vi.fn()
    const water = {
      update: waterUpdate,
      splash: vi.fn(),
      destroy: waterDestroy,
    } as unknown as WaterSurface
    const bubbles = {
      update: bubblesUpdate,
      emitBubbles: vi.fn(),
      destroy: bubblesDestroy,
    } as unknown as BubbleParticleSystem
    const droplets = {
      update: dropletsUpdate,
      emitDroplets: vi.fn(),
      destroy: dropletsDestroy,
    } as unknown as SplashDropletSystem
    const effects = new BoardEffects(
      water,
      bubbles,
      droplets,
      { shake: vi.fn() },
      5
    )

    effects.update(33.3)
    // 泡と水滴は別モックだが、同じ deltaMS がそれぞれに届く。
    expect(bubblesUpdate).toHaveBeenCalledTimes(1)
    expect(bubblesUpdate).toHaveBeenCalledWith(33.3)
    expect(dropletsUpdate).toHaveBeenCalledTimes(1)
    expect(dropletsUpdate).toHaveBeenCalledWith(33.3)

    effects.destroy({ children: true })
    expect(dropletsDestroy).toHaveBeenCalledTimes(1)
    expect(dropletsDestroy).toHaveBeenCalledWith({ children: true })
  })
})

describe('BoardEffects.onClear (Issue #71 はみ出しキー)', () => {
  it('RND-08: onClear({-1}) では泡は 0 個で、例外も出ない', () => {
    const h = makeHarness()
    expect(() => h.effects.onClear(new Set([-1]))).not.toThrow()
    expect(h.emitBubbles).not.toHaveBeenCalled()
    expect(h.splash).not.toHaveBeenCalled()
    expect(h.shake).not.toHaveBeenCalled()
  })

  it('RND-09: onClear({-1, 有効セル}) では有効セル分だけ泡が出る', () => {
    const cols = 5
    const h = makeHarness(cols)
    // (row=2, col=3) → key=13 が有効セル。-1 は、はみ出しキーで泡なし。
    h.effects.onClear(new Set([-1, 2 * cols + 3]))
    expect(h.emitBubbles).toHaveBeenCalledTimes(1)
    expect(h.emitBubbles).toHaveBeenCalledWith({
      x: cx(3),
      y: cy(2),
      kind: 'clear',
      count: 4,
    } satisfies EmitOptions)
  })
})

describe('BoardEffects 環境泡 (Issue #82 第2期)', () => {
  function makeAmbientHarness(rng: () => number = () => 0) {
    const emitBubbles = vi.fn()
    const water = {
      splash: vi.fn(),
      update: vi.fn(),
      destroy: vi.fn(),
    } as unknown as WaterSurface
    const bubbles = {
      emitBubbles,
      update: vi.fn(),
      destroy: vi.fn(),
    } as unknown as BubbleParticleSystem
    const droplets = {
      emitDroplets: vi.fn(),
      update: vi.fn(),
      destroy: vi.fn(),
    } as unknown as SplashDropletSystem
    const effects = new BoardEffects(
      water,
      bubbles,
      droplets,
      { shake: vi.fn() },
      5,
      { rows: 10, ambientRng: rng }
    )
    return { effects, emitBubbles }
  }

  it('AM-04: 既定 (未有効化) では時間が過ぎても環境泡は出ない', () => {
    const { effects, emitBubbles } = makeAmbientHarness()
    effects.update(60000)
    expect(emitBubbles).not.toHaveBeenCalled()
  })

  it('AM-05: 有効化すると最小間隔 (rng 0 → 2500ms) で水底近くから ambient 泡が出る', () => {
    const { effects, emitBubbles } = makeAmbientHarness(() => 0)
    effects.setAmbientActive(true)
    effects.update(AMBIENT_BUBBLE_INTERVAL_MIN_MS - 1)
    expect(emitBubbles).not.toHaveBeenCalled()
    effects.update(1)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
    // rng 0: col=0、count=1、y = 最下行の中心。
    expect(emitBubbles).toHaveBeenCalledWith({
      x: cx(0),
      y: 10 * CELL_SIZE - CELL_SIZE / 2,
      kind: 'ambient',
      count: 1,
    } satisfies EmitOptions)
  })

  it('AM-06: 無効化するとタイマーが止まり、再有効化で再開する', () => {
    const { effects, emitBubbles } = makeAmbientHarness(() => 0)
    effects.setAmbientActive(true)
    effects.update(2000)
    effects.setAmbientActive(false)
    effects.update(60000)
    expect(emitBubbles).not.toHaveBeenCalled()
    effects.setAmbientActive(true)
    effects.update(500)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
  })

  it('AM-08: rng が 1.0 を返しても個数は最大値にクランプされ、スケジューラは動き続ける', () => {
    const { effects, emitBubbles } = makeAmbientHarness(() => 1.0)
    effects.setAmbientActive(true)
    // 間隔は最大値 6000ms、列は最終列、個数は生抽選では 4 になるが
    // 最大 3 にクランプされる。
    effects.update(6000)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
    expect(emitBubbles).toHaveBeenCalledWith({
      x: cx(4),
      y: 10 * CELL_SIZE - CELL_SIZE / 2,
      kind: 'ambient',
      count: 3,
    } satisfies EmitOptions)
    effects.update(6000)
    expect(emitBubbles).toHaveBeenCalledTimes(2)
  })

  it('AM-09: rng が NaN を返してもタイマーが毒されず、範囲内の個数で出し続ける', () => {
    const { effects, emitBubbles } = makeAmbientHarness(() => Number.NaN)
    effects.setAmbientActive(true)
    // 非有限値は中央値 0.5 に落ちる: 間隔 4250ms、列 2、個数 2。
    effects.update(4250)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
    expect(emitBubbles).toHaveBeenCalledWith({
      x: cx(2),
      y: 10 * CELL_SIZE - CELL_SIZE / 2,
      kind: 'ambient',
      count: 2,
    } satisfies EmitOptions)
    effects.update(4250)
    expect(emitBubbles).toHaveBeenCalledTimes(2)
  })

  it('AM-07: 実 BubbleParticleSystem でも環境泡が水中を昇る', () => {
    const water = new WaterSurface(5 * CELL_SIZE)
    const bubbles = new BubbleParticleSystem(() => 0.5)
    const droplets = new SplashDropletSystem(() => 0.5)
    const effects = new BoardEffects(
      water,
      bubbles,
      droplets,
      { shake: vi.fn() },
      5,
      { rows: 10, ambientRng: () => 0 }
    )
    effects.setAmbientActive(true)
    effects.update(AMBIENT_BUBBLE_INTERVAL_MIN_MS)
    expect(bubbles.activeCount).toBe(1)
    const y0 = (bubbles.children[0] as { y: number }).y
    effects.update(500)
    expect((bubbles.children[0] as { y: number }).y).toBeLessThan(y0)
    effects.destroy({ children: true })
  })
})
