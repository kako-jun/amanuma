/**
 * 水中物理の上端クランプ境界テスト (Issue #68)。
 *
 * Issue #68 で上端クランプの基準が水面 (row=0) からスポーン位置
 * (SPAWN_ROW = -1) に移ったことを固定する:
 * - スポーン直後のブロックは row=-1 から負値のまま滑らかに落ち、
 *   水面 (row=0) では止まらない・跳ね返らない。
 * - step 後に row < -1 になる場合だけ row=-1 にクランプし、
 *   上向き速度を -v * 0.5 に反転する。row=-1 ちょうどでは何も起きない。
 *
 * 物理式: a = 12 - 1.6 * v、v は ±12 にクランプ、dt は最大 50ms。
 */
import { describe, expect, it } from 'vitest'
import { stepUnderwaterPhysics } from './UnderwaterPhysics'
import {
  createEmptyBoard,
  type FallingBlock,
  type GameState,
} from '../types/GameState'

function makeState(falling: FallingBlock | null): GameState {
  return {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(10, 5),
    fallingBlock: falling,
    nextBlocks: [1, 2],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

describe('stepUnderwaterPhysics の上端 (スポーン位置)', () => {
  it('D1: row=-1 開始では 0 にクランプされず、負値のまま水面へ向かう', () => {
    const state = makeState({ value: 1, col: 2, row: -1, velocity: 0 })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    // v = 12 * 0.016 = 0.192、row = -1 + 0.192 * 0.016 ≈ -0.9969。
    expect(f.row).toBeGreaterThan(-1)
    expect(f.row).toBeLessThan(0)
    expect(f.row).toBeCloseTo(-0.996928)
    expect(f.velocity).toBeGreaterThan(0)
  })

  it('D1b: 水面 (row=0) を通過してもクランプ・反発せず落ち続ける', () => {
    const state = makeState({ value: 1, col: 2, row: -0.1, velocity: 3 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBeGreaterThan(0)
    expect(f.velocity).toBeGreaterThan(0)
  })

  it('D2: step 後に row < -1 になると row=-1 にクランプされ、速度が -v*0.5 に反転する', () => {
    // v=-5, dt=0.05: v' = -5 + (12 + 8) * 0.05 = -4、row' = -0.99 - 0.2 = -1.19 < -1。
    const state = makeState({ value: 1, col: 2, row: -0.99, velocity: -5 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBe(-1)
    expect(f.velocity).toBeCloseTo(2) // -(-4) * 0.5
  })

  it('D3: step 後に row=-1 ちょうどではクランプも反発も起きない', () => {
    // v=-20 は ±12 にクランプされ、row' = -0.4 + (-12) * 0.05 = -1 ちょうど。
    // 条件は row < -1 の厳密比較なので、速度 -12 は反転しない。
    const state = makeState({ value: 1, col: 2, row: -0.4, velocity: -20 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBe(-1)
    expect(f.velocity).toBe(-12)
  })
})

describe('stepUnderwaterPhysics の異常系と下端 (回帰)', () => {
  it('D4: fallingBlock=null は no-op で throw しない', () => {
    const state = makeState(null)
    expect(() => stepUnderwaterPhysics(state, 16)).not.toThrow()
    expect(state.fallingBlock).toBeNull()
  })

  it('D5a: deltaMS=NaN は no-op', () => {
    const state = makeState({ value: 1, col: 2, row: 3, velocity: 1.5 })
    stepUnderwaterPhysics(state, NaN)
    expect(state.fallingBlock).toEqual({
      value: 1,
      col: 2,
      row: 3,
      velocity: 1.5,
    })
  })

  it('D5b: deltaMS が負値は no-op', () => {
    const state = makeState({ value: 1, col: 2, row: 3, velocity: 1.5 })
    stepUnderwaterPhysics(state, -16)
    expect(state.fallingBlock).toEqual({
      value: 1,
      col: 2,
      row: 3,
      velocity: 1.5,
    })
  })

  it('D5c: deltaMS=0 は no-op に等価', () => {
    const state = makeState({ value: 1, col: 2, row: 3, velocity: 1.5 })
    stepUnderwaterPhysics(state, 0)
    expect(state.fallingBlock).toEqual({
      value: 1,
      col: 2,
      row: 3,
      velocity: 1.5,
    })
  })

  it('D5d: 巨大な deltaMS は 50ms クランプと等価', () => {
    const a = makeState({ value: 1, col: 2, row: 3, velocity: 1.5 })
    const b = makeState({ value: 1, col: 2, row: 3, velocity: 1.5 })
    stepUnderwaterPhysics(a, 100000)
    stepUnderwaterPhysics(b, 50)
    expect(a.fallingBlock).toEqual(b.fallingBlock)
  })

  it('D6: 下端では row=rows-1 にクランプされ速度が 0 になる (不変の回帰)', () => {
    const state = makeState({ value: 1, col: 2, row: 8.99, velocity: 12 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBe(9)
    expect(f.velocity).toBe(0)
  })
})
