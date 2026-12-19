/**
 * シード付き PRNG のユニットテスト (Issue #169)。
 *
 * 対象: `src/game/seededRng.ts` (FNV-1a ハッシュ + mulberry32)。
 * 同じシードからは再起動・別マシンでも同じ列が得られることが問題形式
 * (詰将棋型のお題) の前提であるため、決定性・範囲・既知ベクトルを固定する。
 */
import { describe, expect, it } from 'vitest'
import { createSeededRng, generateGarbageValue, hashSeed } from './seededRng'

describe('seededRng (Issue #169)', () => {
  it('P169-RNG-01: 同じシードで作った 2 つの生成器は 100 回の抽選が完全一致する', () => {
    const a = createSeededRng('seed-abc')
    const b = createSeededRng('seed-abc')
    const seqA = Array.from({ length: 100 }, () => a())
    const seqB = Array.from({ length: 100 }, () => b())
    expect(seqB).toEqual(seqA)
  })

  it('P169-RNG-02: 異なるシード (abc / abd) では最初の 20 回のどこかが異なる', () => {
    const a = createSeededRng('abc')
    const b = createSeededRng('abd')
    const seqA = Array.from({ length: 20 }, () => a())
    const seqB = Array.from({ length: 20 }, () => b())
    expect(seqB).not.toEqual(seqA)
    expect(seqA.some((v, i) => v !== seqB[i])).toBe(true)
  })

  it('P169-RNG-03: hashSeed は決定的で、空文字列・日本語シードでも安定し、既知ベクトルと一致する', () => {
    // FNV-1a の既知ベクトル: 空文字列はオフセット基底そのもの、
    // "a" は 0xe40c292c。
    expect(hashSeed('')).toBe(0x811c9dc5)
    expect(hashSeed('a')).toBe(0xe40c292c)
    expect(hashSeed('abc')).toBe(hashSeed('abc'))
    expect(hashSeed('問題シード')).toBe(hashSeed('問題シード'))
    expect(hashSeed('問題シード')).not.toBe(hashSeed(''))
    expect(hashSeed('abc')).not.toBe(hashSeed('abd'))
    // 戻り値は常に符号なし 32bit 整数。
    for (const s of ['', 'a', '問題シード', 'x'.repeat(100)]) {
      const h = hashSeed(s)
      expect(Number.isInteger(h)).toBe(true)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThanOrEqual(0xffffffff)
    }
  })

  it('P169-RNG-04: 生成値は 1000 回すべて 0 <= v < 1 の範囲内', () => {
    const rng = createSeededRng('range-check')
    for (let i = 0; i < 1000; i++) {
      const v = rng()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('P169-RNG-05: シード RNG から作るお邪魔値は 1..6 の整数のみ (7 は出ない) で、再生成と一致する', () => {
    const draw = (): number[] => {
      const rng = createSeededRng('garbage-seed')
      return Array.from({ length: 100 }, () => generateGarbageValue(rng))
    }
    const first = draw()
    for (const v of first) {
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(1)
      expect(v).toBeLessThanOrEqual(6)
    }
    expect(draw()).toEqual(first)
  })
})

describe('お邪魔値と干ばつ防止の分離 (Issue #360 REG)', () => {
  it('REG-04(a): generateGarbageValue は r=0 / 0.5 / 0.999 で 1 / 4 / 6 (干ばつ確率の対象外で 7 にならない)', () => {
    expect(generateGarbageValue(() => 0)).toBe(1)
    expect(generateGarbageValue(() => 0.5)).toBe(4)
    expect(generateGarbageValue(() => 0.999)).toBe(6)
  })
})
