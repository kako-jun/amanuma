/**
 * 水中物理の上端クランプ境界テスト (Issue #68 / #75)。
 *
 * Issue #68 で上端クランプの基準が水面 (row=0) からスポーン位置に移り、
 * Issue #75 でスポーン位置が SPAWN_ROW = -2 に再定義されたことを固定する:
 * - スポーン直後のブロックは row=-2 から負値のまま滑らかに落ち、
 *   水面 (row=0) では止まらない・跳ね返らない。
 * - step 後に row < -2 になる場合だけ row=-2 にクランプし、
 *   上向き速度を -v * 0.5 に反転する。row=-2 ちょうどでは何も起きない。
 * - 空中区間 (中心が水面より上, Issue #75) は浮力・抵抗なしの自由落下
 *   (a = 18)。水中では従来式 a = 12 - 1.6 * v。v は ±12 にクランプ、
 *   dt は最大 50ms。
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
    // 空中区間 (row < -0.5) は自由落下 a = 18 (Issue #75):
    // v = 18 * 0.016 = 0.288、row = -1 + 0.288 * 0.016 ≈ -0.9954。
    expect(f.row).toBeGreaterThan(-1)
    expect(f.row).toBeLessThan(0)
    expect(f.row).toBeCloseTo(-0.995392)
    expect(f.velocity).toBeGreaterThan(0)
  })

  it('D1b: 水面 (row=0) を通過してもクランプ・反発せず落ち続ける', () => {
    const state = makeState({ value: 1, col: 2, row: -0.1, velocity: 3 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBeGreaterThan(0)
    expect(f.velocity).toBeGreaterThan(0)
  })

  it('D2: step 後に row < -2 になると row=-2 にクランプされ、速度が -v*0.5 に反転する', () => {
    // 空中区間 a = 18: v=-5, dt=0.05: v' = -5 + 18 * 0.05 = -4.1、
    // row' = -1.99 - 4.1 * 0.05 = -2.195 < -2 (SPAWN_ROW, Issue #75)。
    const state = makeState({ value: 1, col: 2, row: -1.99, velocity: -5 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBe(-2)
    expect(f.velocity).toBeCloseTo(2.05) // -(-4.1) * 0.5
  })

  it('D3: row=-2 ちょうど (SPAWN_ROW) からはクランプされず落ち始める', () => {
    // 空中区間 a = 18: v = 18 * 0.016 = 0.288、row = -2 + 0.288 * 0.016。
    const state = makeState({ value: 1, col: 2, row: -2, velocity: 0 })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.row).toBeGreaterThan(-2)
    expect(f.row).toBeCloseTo(-1.995392)
    expect(f.velocity).toBeCloseTo(0.288)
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
