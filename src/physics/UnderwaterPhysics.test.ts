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
 *   (a = 18)。水中では従来式 a = 12 - 1.6 * v。ただし入水ゾーン
 *   (水面から ENTRY_DRAG_DEPTH_ROWS の深さ, Issue #81) では追加抵抗
 *   ENTRY_DRAG * fade (fade は深さの smoothstep、水面で 1 → 下端で 0) が
 *   抵抗係数に上乗せされる。v は ±12 にクランプ、dt は最大 50ms。
 */
import { describe, expect, it } from 'vitest'
import {
  ENTRY_DRAG,
  ENTRY_DRAG_DEPTH_ROWS,
  WATER_BUOYANCY,
  WATER_DRAG,
  WATER_GRAVITY,
  stepUnderwaterPhysics,
} from './UnderwaterPhysics'
import { SPAWN_ROW, WATER_ENTRY_ROW, enteredWater } from '../game/spawn'
import { CELL_SIZE } from '../constants/colors'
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

  it('D3b: step 後に row がちょうど SPAWN_ROW に一致した場合はクランプも反発も起きない (厳密な < 比較)', () => {
    // 空中区間 a = 18: v=-2.9, dt=0.05: v' = -2.9 + 18 * 0.05 = -2、
    // row' = -1.9 + (-2) * 0.05 = -2.0 = SPAWN_ROW ちょうど。
    // クランプ条件が <= なら row は同じ -2 でも速度が -(-2) * 0.5 = +1 に
    // 反転してしまうため、速度が負のままであることで厳密な < を固定する。
    const state = makeState({ value: 1, col: 2, row: -1.9, velocity: -2.9 })
    stepUnderwaterPhysics(state, 50)
    const f = state.fallingBlock!
    expect(f.row).toBe(SPAWN_ROW)
    expect(f.velocity).toBeCloseTo(-2)
    expect(f.velocity).toBeLessThan(0)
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

describe('stepUnderwaterPhysics の空中フェーズ間隔と着水 (Issue #75 方針3)', () => {
  it('E1: SPAWN_ROW のブロック底面と水面の間隔はちょうど 1 セル (1 row = CELL_SIZE 48px)', () => {
    // ブロックは row=SPAWN_ROW の 1 セルを占めるため底面は SPAWN_ROW+1。
    // 水面は board y=0。間隔 = 0 - (SPAWN_ROW + 1) = 1 row。
    const gapRows = 0 - (SPAWN_ROW + 1)
    expect(gapRows).toBe(1)
    expect(gapRows * CELL_SIZE).toBe(CELL_SIZE)
    expect(CELL_SIZE).toBe(48)
  })

  it('E2: row=-2 静止から落下すると enteredWater はちょうど 1 回だけ発火し、着水速度は約 7.3 row/s', () => {
    const state = makeState({ value: 1, col: 2, row: SPAWN_ROW, velocity: 0 })
    let entries = 0
    let entryVelocity: number | null = null
    // 50ms ステップで十分に水中へ進むまで進める (bottom row=9 には届かない範囲)。
    for (let i = 0; i < 40; i++) {
      const prev = state.fallingBlock!.row
      stepUnderwaterPhysics(state, 50)
      const next = state.fallingBlock!.row
      if (enteredWater(prev, next)) {
        entries++
        entryVelocity = state.fallingBlock!.velocity
      }
    }
    expect(entries).toBe(1)
    expect(entryVelocity).not.toBeNull()
    // 自由落下 1.5 セルの理論値 sqrt(2 * 18 * 1.5) ≈ 7.35 row/s。
    // 離散ステップ誤差を見込んで ±0.6 の幅で固定する。
    expect(entryVelocity!).toBeGreaterThan(7.3 - 0.6)
    expect(entryVelocity!).toBeLessThan(7.3 + 0.6)
    expect(state.fallingBlock!.row).toBeGreaterThan(WATER_ENTRY_ROW)
  })

  it('E3a: WATER_ENTRY_ROW の直上 (row=-0.51) では加速度は自由落下 g のみ (浮力・抵抗なし)', () => {
    const state = makeState({
      value: 1,
      col: 2,
      row: WATER_ENTRY_ROW - 0.01,
      velocity: 5,
    })
    stepUnderwaterPhysics(state, 16)
    // a = WATER_GRAVITY = 18 → v = 5 + 18 * 0.016。
    expect(state.fallingBlock!.velocity).toBeCloseTo(5 + WATER_GRAVITY * 0.016)
  })

  it('E3b: WATER_ENTRY_ROW ちょうど (row=-0.5) では水中式に切り替わり、入水抵抗が最大 (fade=1) で効く', () => {
    const state = makeState({
      value: 1,
      col: 2,
      row: WATER_ENTRY_ROW,
      velocity: 5,
    })
    stepUnderwaterPhysics(state, 16)
    // Issue #81: 水面では fade=1 のため抵抗係数は WATER_DRAG + ENTRY_DRAG。
    const a = WATER_GRAVITY - WATER_BUOYANCY - (WATER_DRAG + ENTRY_DRAG) * 5
    expect(state.fallingBlock!.velocity).toBeCloseTo(5 + a * 0.016)
    // 自由落下だった場合の速度より小さい (切り替わったことの裏付け)。
    expect(state.fallingBlock!.velocity).toBeLessThan(5 + WATER_GRAVITY * 0.016)
  })

  it('E3c: WATER_ENTRY_ROW の直下 (row=-0.49) でも水中式 + 入水抵抗 (fade≈1) が維持される', () => {
    const state = makeState({
      value: 1,
      col: 2,
      row: WATER_ENTRY_ROW + 0.01,
      velocity: 5,
    })
    stepUnderwaterPhysics(state, 16)
    // Issue #81: 深さ 0.01 では fade = 1 - smoothstep(0.01 / DEPTH) ≈ 1。
    const t = 0.01 / ENTRY_DRAG_DEPTH_ROWS
    const fade = 1 - t * t * (3 - 2 * t)
    const a =
      WATER_GRAVITY - WATER_BUOYANCY - (WATER_DRAG + ENTRY_DRAG * fade) * 5
    expect(state.fallingBlock!.velocity).toBeCloseTo(5 + a * 0.016)
  })
})
