/**
 * randomBlocks.ts のテスト (Issue #18)。
 *
 * RNG を差し替えて分布・境界条件を検証する。
 */
import { describe, expect, it } from 'vitest'
import {
  SEVEN_DROUGHT_STEPS,
  SEVEN_PROBABILITY,
  generateBlockValue,
  sevenProbabilityForClears,
} from './randomBlocks'

describe('generateBlockValue', () => {
  it('rng = 0 は 7 を返す (7 帯の左端)', () => {
    expect(generateBlockValue(() => 0)).toBe(7)
  })

  it('rng < SEVEN_PROBABILITY は 7 を返す', () => {
    expect(generateBlockValue(() => SEVEN_PROBABILITY - 1e-9)).toBe(7)
  })

  it('rng = SEVEN_PROBABILITY は 1 を返す (7 帯の右端 = 1 帯の左端)', () => {
    expect(generateBlockValue(() => SEVEN_PROBABILITY)).toBe(1)
  })

  it('rng → 1 の極限で 6 を返す', () => {
    expect(generateBlockValue(() => 1 - 1e-12)).toBe(6)
  })

  it('rng = 0.5 は 1〜6 のいずれか (= 7 ではない)', () => {
    const v = generateBlockValue(() => 0.5)
    expect(v).toBeGreaterThanOrEqual(1)
    expect(v).toBeLessThanOrEqual(6)
  })

  it('分布: 100000 試行で 7 の割合が 2% に近い', () => {
    let count = 0
    let sevens = 0
    // mulberry32 ベースの簡易 PRNG (再現性確保)。
    let seed = 0x12345678
    const rng = (): number => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = seed
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    for (let i = 0; i < 100000; i++) {
      const v = generateBlockValue(rng)
      count++
      if (v === 7) sevens++
    }
    const ratio = sevens / count
    // 標準偏差 sqrt(0.02 * 0.98 / 100000) ≈ 0.00044、5σ ≈ 0.0022 の余裕を取る。
    expect(Math.abs(ratio - 0.02)).toBeLessThan(0.003)
  })

  it('分布: 1〜6 がほぼ均等に出る', () => {
    const counts: Record<number, number> = {
      1: 0,
      2: 0,
      3: 0,
      4: 0,
      5: 0,
      6: 0,
    }
    let seed = 0xa5a5a5a5
    const rng = (): number => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = seed
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    let total = 0
    for (let i = 0; i < 60000; i++) {
      const v = generateBlockValue(rng)
      if (v !== 7) {
        counts[v]++
        total++
      }
    }
    const expected = total / 6
    for (const k of [1, 2, 3, 4, 5, 6]) {
      expect(Math.abs(counts[k] - expected) / expected).toBeLessThan(0.05)
    }
  })
})

/** 呼び出し回数を数える RNG スタブ (常に value を返す)。 */
function countingRng(value: number): {
  rng: () => number
  calls: () => number
} {
  let n = 0
  return {
    rng: () => {
      n++
      return value
    },
    calls: () => n,
  }
}

/** mulberry32 ベースの簡易 PRNG (既存テストと同流儀、再現性確保)。 */
function seededRng(seed: number): () => number {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('sevenProbabilityForClears (Issue #360 DSP)', () => {
  it('DSP-01: clears=0 は基本確率 0.02 (= SEVEN_PROBABILITY)', () => {
    expect(sevenProbabilityForClears(0)).toBe(0.02)
    expect(sevenProbabilityForClears(0)).toBe(SEVEN_PROBABILITY)
  })

  it('DSP-02: 第 1 境界 14 → 0.02、15 → 0.035', () => {
    expect(sevenProbabilityForClears(14)).toBe(0.02)
    expect(sevenProbabilityForClears(15)).toBe(0.035)
  })

  it('DSP-03: 第 2 境界 29 → 0.035、30 → 0.05', () => {
    expect(sevenProbabilityForClears(29)).toBe(0.035)
    expect(sevenProbabilityForClears(30)).toBe(0.05)
  })

  it('DSP-04: 第 3 境界 44 → 0.05、45 → 0.065', () => {
    expect(sevenProbabilityForClears(44)).toBe(0.05)
    expect(sevenProbabilityForClears(45)).toBe(0.065)
  })

  it('DSP-05: 第 4 境界 59 → 0.065、60 → 0.08', () => {
    expect(sevenProbabilityForClears(59)).toBe(0.065)
    expect(sevenProbabilityForClears(60)).toBe(0.08)
  })

  it('DSP-06: 61 / 100 / 10000 / MAX_SAFE_INTEGER はすべて上限 0.08 で頭打ち', () => {
    for (const clears of [61, 100, 10_000, Number.MAX_SAFE_INTEGER]) {
      expect(sevenProbabilityForClears(clears)).toBe(0.08)
    }
  })

  it('DSP-07: 各帯の内部代表値 7 / 22 / 37 / 52 は帯の確率そのまま (帯内一様)', () => {
    expect(sevenProbabilityForClears(7)).toBe(0.02)
    expect(sevenProbabilityForClears(22)).toBe(0.035)
    expect(sevenProbabilityForClears(37)).toBe(0.05)
    expect(sevenProbabilityForClears(52)).toBe(0.065)
  })

  it('DSP-08: 負数 -1 / -100 は例外なく最下帯 0.02 に倒れる', () => {
    expect(sevenProbabilityForClears(-1)).toBe(0.02)
    expect(sevenProbabilityForClears(-100)).toBe(0.02)
  })

  it('DSP-09: カウンタ未設定 (?? 0) は基本確率 0.02 になる', () => {
    const stateLike: { clearsSinceSeven?: number } = {}
    expect(sevenProbabilityForClears(stateLike.clearsSinceSeven ?? 0)).toBe(
      0.02
    )
  })

  it('REG-06: 定数 SEVEN_PROBABILITY は 0.02 のまま (引き上げはステップ側でのみ)', () => {
    expect(SEVEN_PROBABILITY).toBe(0.02)
    // ステップ表の先頭段も基本確率を指す。
    expect(SEVEN_DROUGHT_STEPS[0]).toEqual({
      minClears: 0,
      probability: SEVEN_PROBABILITY,
    })
  })
})

describe('generateBlockValue (Issue #360 GBV: 確率引数)', () => {
  it('GBV-01: p=0.08 でも 7 帯は r < p の厳密不等号 (r=0 → 7、r=p-1e-9 → 7、r=p → 1)', () => {
    const p = 0.08
    expect(generateBlockValue(() => 0, p)).toBe(7)
    expect(generateBlockValue(() => p - 1e-9, p)).toBe(7)
    expect(generateBlockValue(() => p, p)).toBe(1)
  })

  it('GBV-02: 中間ステップ p=0.035 でも境界規則は同じ (r=p-1e-9 → 7、r=p → 1)', () => {
    const p = 0.035
    expect(generateBlockValue(() => p - 1e-9, p)).toBe(7)
    expect(generateBlockValue(() => p, p)).toBe(1)
  })

  it('GBV-03: p=0.08 で 1〜6 各帯の境界は残り区間の 6 等分 (境界ちょうど → 次の値、-1e-9 → 前の帯)', () => {
    const p = 0.08
    const span = (1 - p) / 6
    // k=0 の境界は p そのもの (GBV-01 で固定済み)。ここでは k=1..5 の
    // 帯境界と、k=0 境界の内側 (p-1e-9 → 7) を併せて固定する。
    // 境界の内側確認は既存流儀の ±1e-9 を使う: 特に k=1 では
    // p + span が二進浮動小数で数学的な境界より 1 ulp 下に来る
    // ((r-p)/span = 0.9999999999999998) ため、境界ちょうどの等号は
    // 表現限界で固定できない (確率質量にして 1 ulp 分の差でしかない)。
    expect(generateBlockValue(() => p - 1e-9, p)).toBe(7)
    for (let k = 1; k <= 5; k++) {
      const boundary = p + k * span
      expect(generateBlockValue(() => boundary + 1e-9, p)).toBe(k + 1)
      expect(generateBlockValue(() => boundary - 1e-9, p)).toBe(k)
    }
    // 二進表現がちょうど一致する k=2..5 では境界ちょうども固定する。
    for (let k = 2; k <= 5; k++) {
      expect(generateBlockValue(() => p + k * span, p)).toBe(k + 1)
    }
  })

  it('GBV-04: p=0.08 の代表 r は帯内部の写像通り 1〜6 へ平行移動・伸縮する', () => {
    const p = 0.08
    const cases: [number, number][] = [
      [0.1, 1],
      [0.3, 2],
      [0.45, 3],
      [0.6, 4],
      [0.78, 5],
      [0.9, 6],
    ]
    for (const [r, expected] of cases) {
      expect(generateBlockValue(() => r, p)).toBe(expected)
    }
  })

  it('GBV-05: p=0.08 でも r → 1 の極限は 6 (範囲外の値にならない)', () => {
    expect(generateBlockValue(() => 1 - 1e-12, 0.08)).toBe(6)
  })

  it('GBV-06: どの確率ステップでも RNG 消費はちょうど 1 回', () => {
    for (const p of [0.02, 0.035, 0.05, 0.065, 0.08]) {
      const { rng, calls } = countingRng(0.5)
      generateBlockValue(rng, p)
      expect(calls()).toBe(1)
    }
  })

  it('GBV-07: 分布 — p=0.08 で 100000 試行の 7 の割合が 8% 近傍、1〜6 も等分近傍', () => {
    const rng = seededRng(0x360)
    const counts: Record<number, number> = {}
    const N = 100000
    for (let i = 0; i < N; i++) {
      const v = generateBlockValue(rng, 0.08)
      counts[v] = (counts[v] ?? 0) + 1
    }
    // σ = sqrt(0.08*0.92/100000) ≈ 0.00086。±0.004 は約 4.6σ。
    expect(Math.abs((counts[7] ?? 0) / N - 0.08)).toBeLessThan(0.004)
    const expectedEach = 0.92 / 6
    for (let v = 1; v <= 6; v++) {
      const ratio = (counts[v] ?? 0) / N
      expect(Math.abs(ratio - expectedEach) / expectedEach).toBeLessThan(0.05)
    }
  })

  it('GBV-08: 判別表 — ステップを跨ぐ r は確率側でのみ 7 になる', () => {
    expect(generateBlockValue(() => 0.03, 0.02)).toBe(1)
    expect(generateBlockValue(() => 0.03, 0.035)).toBe(7)
    expect(generateBlockValue(() => 0.06, 0.05)).toBe(1)
    expect(generateBlockValue(() => 0.06, 0.065)).toBe(7)
  })
})
