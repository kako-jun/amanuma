/**
 * 合成 SFX パラメータのユニットテスト (Issue #106)。
 *
 * `glassLandParams` / `glassCrackParams` は rand 注入可能な純粋関数なので、
 * 決定的な rand で正確な値を、シード付き LCG で範囲とバリエーションを検証する。
 */
import { describe, expect, it } from 'vitest'
import { glassCrackParams, glassLandParams, type RandFn } from './sfxSynth'

/** 決定的な LCG (テスト専用)。 */
function lcg(seed: number): RandFn {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

describe('glassLandParams (着地: 硬いガラスのカラカラ)', () => {
  it('rand = 0 で下限値になる', () => {
    const p = glassLandParams(() => 0)
    expect(p.baseFreq).toBe(2400)
    expect(p.echoBaseFreq).toBeCloseTo(2400 * 1.08)
    expect(p.echoDelaySec).toBeCloseTo(0.03)
    expect(p.gain).toBeCloseTo(0.85)
  })

  it('rand = 0.5 で中間値になる', () => {
    const p = glassLandParams(() => 0.5)
    expect(p.baseFreq).toBeCloseTo(2850)
    expect(p.echoDelaySec).toBeCloseTo(0.05)
  })

  it('同じ rand 列では決定的に同じパラメータになる', () => {
    expect(glassLandParams(lcg(42))).toEqual(glassLandParams(lcg(42)))
  })

  it('パーシャルは非調和比 (1 / 2.76 / 5.40) で減衰が速い順に並ぶ', () => {
    const p = glassLandParams(lcg(7))
    expect(p.partials.map(x => x.ratio)).toEqual([1, 2.76, 5.4])
    expect(p.partials[0].decaySec).toBeGreaterThan(p.partials[1].decaySec)
    expect(p.partials[1].decaySec).toBeGreaterThan(p.partials[2].decaySec)
    for (const partial of p.partials) {
      expect(partial.gain).toBeGreaterThan(0)
      expect(partial.gain).toBeLessThanOrEqual(1)
      expect(partial.decaySec).toBeGreaterThan(0)
    }
  })

  it('乱数を振ると基本周波数にバリエーションが出て、常に想定帯域内にある', () => {
    const freqs = new Set<number>()
    for (let seed = 1; seed <= 50; seed++) {
      const p = glassLandParams(lcg(seed))
      expect(p.baseFreq).toBeGreaterThanOrEqual(2400)
      expect(p.baseFreq).toBeLessThan(3300)
      expect(p.echoDelaySec).toBeGreaterThanOrEqual(0.03)
      expect(p.echoDelaySec).toBeLessThan(0.07)
      expect(p.echoBaseFreq).toBeGreaterThan(p.baseFreq)
      expect(p.gain).toBeGreaterThanOrEqual(0.85)
      expect(p.gain).toBeLessThanOrEqual(1)
      freqs.add(p.baseFreq)
    }
    // 50 回すべて同じ音にはならない。
    expect(freqs.size).toBeGreaterThan(40)
  })

  it('異常な rand (NaN / 負値 / 1 以上) でも有限な帯域内の値になる', () => {
    for (const bad of [() => NaN, () => -1, () => 1, () => 2]) {
      const p = glassLandParams(bad)
      expect(Number.isFinite(p.baseFreq)).toBe(true)
      expect(p.baseFreq).toBeGreaterThanOrEqual(2400)
      expect(p.baseFreq).toBeLessThan(3300)
    }
  })
})

describe('glassCrackParams (消去: ヒビのパリッ)', () => {
  it('rand = 0 で下限値になる', () => {
    const p = glassCrackParams(() => 0)
    expect(p.durationSec).toBeCloseTo(0.05)
    expect(p.filterFreq).toBe(2500)
    expect(p.followDelaySec).toBeCloseTo(0.02)
    expect(p.snapFreq).toBe(1600)
  })

  it('同じ rand 列では決定的に同じパラメータになる', () => {
    expect(glassCrackParams(lcg(3))).toEqual(glassCrackParams(lcg(3)))
  })

  it('バーストは極短 (50〜80ms) で、帯域・追随バーストが想定範囲内にある', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const p = glassCrackParams(lcg(seed))
      expect(p.durationSec).toBeGreaterThanOrEqual(0.05)
      expect(p.durationSec).toBeLessThan(0.08)
      expect(p.filterFreq).toBeGreaterThanOrEqual(2500)
      expect(p.filterFreq).toBeLessThan(4500)
      expect(p.followDelaySec).toBeGreaterThanOrEqual(0.02)
      expect(p.followDelaySec).toBeLessThan(0.05)
      expect(p.followGainScale).toBeGreaterThan(0)
      expect(p.followGainScale).toBeLessThan(1)
      expect(p.snapDecaySec).toBeLessThan(p.durationSec)
    }
  })

  it('着地音とは性質が違う: 主成分はノイズバーストで余韻が短い', () => {
    const crack = glassCrackParams(lcg(9))
    const land = glassLandParams(lcg(9))
    // ヒビ音の主バーストは最長の着地パーシャル減衰より短い。
    expect(crack.durationSec).toBeLessThan(land.partials[0].decaySec)
  })
})
