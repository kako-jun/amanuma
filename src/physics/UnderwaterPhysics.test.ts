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
  MAX_VELOCITY,
  WATER_BUOYANCY,
  WATER_DRAG,
  WATER_GRAVITY,
  freeFallVelocityAtRow,
  stepUnderwaterPhysics,
  waterDragForDifficulty,
} from './UnderwaterPhysics'
import {
  SPAWN_ROW,
  WATER_ENTRY_ROW,
  enteredWater,
  spawnNextBlock,
} from '../game/spawn'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'
import { CELL_SIZE } from '../constants/colors'
import {
  createEmptyBoard,
  type FallingBlock,
  type GameDifficulty,
  type GameState,
  type QueuedPiece,
} from '../types/GameState'
import {
  SHAPE_CELL_OFFSETS,
  pieceMaxDRow,
  rotateFallingBlock,
  singleCellPiece,
} from '../game/piece'

/** 形状定義から QueuedPiece を作る (値はセル順に 1, 2, 3...)。 */
function queuedPiece(shape: QueuedPiece['shape']): QueuedPiece {
  return {
    shape,
    cells: SHAPE_CELL_OFFSETS[shape].map((offset, i) => ({
      value: (i + 1) as QueuedPiece['cells'][number]['value'],
      dCol: offset.dCol,
      dRow: offset.dRow,
    })),
  }
}

function makeState(falling: FallingBlock | null): GameState {
  return {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(10, 5),
    fallingBlock: falling,
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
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

describe('stepUnderwaterPhysics のピース依存の上端クランプ (Issue #110 レビュー round2 / round3)', () => {
  it('P110-C1: spawnNextBlock で出した L ピース (アンカー row=-3) は 1 ステップで -2 へ瞬間移動しない', () => {
    const state = makeState(null)
    state.nextBlocks = [queuedPiece('l'), singleCellPiece(2)]
    expect(spawnNextBlock(state, () => 0)).toBe(true)
    const spawned = state.fallingBlock!
    expect(spawned.row).toBe(SPAWN_ROW - 1) // -3: 底面が 1 セルピースと同じ高さ
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    // 空中自由落下のみ: v = 18 * 0.016 = 0.288、row = -3 + 0.288 * 0.016。
    // クランプによる 1 セルジャンプがあれば row は -2 ちょうどになる。
    expect(f.velocity).toBeCloseTo(0.288)
    expect(f.row).toBeGreaterThan(-3 - Number.EPSILON)
    expect(f.row).toBeLessThan(-2)
    expect(f.row).toBeCloseTo(-2.995392)
  })

  it('P110-C2: spawnNextBlock で出した J ピース (アンカー row=-3) は 1 ステップで -2 へ瞬間移動しない', () => {
    const state = makeState(null)
    state.nextBlocks = [queuedPiece('j'), singleCellPiece(2)]
    expect(spawnNextBlock(state, () => 0)).toBe(true)
    const spawned = state.fallingBlock!
    expect(spawned.row).toBe(SPAWN_ROW - 1) // -3
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.velocity).toBeCloseTo(0.288)
    expect(f.row).toBeGreaterThan(-3 - Number.EPSILON)
    expect(f.row).toBeLessThan(-2)
    expect(f.row).toBeCloseTo(-2.995392)
  })

  it('P110-C3: 1 セルブロックが天井より上 (row=-3) に手構築された場合は従来通り -2 にクランプされる', () => {
    const state = makeState({ value: 1, col: 2, row: -3, velocity: 0 })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.row).toBe(SPAWN_ROW) // -2
    // 下向き速度は反発対象ではないためそのまま残る。
    expect(f.velocity).toBeCloseTo(0.288)
  })

  it('P110-C4: L ピースが自ピースの天井より上 (row=-4) に手構築された場合は天井 -3 までだけ引き下げられる', () => {
    const l = queuedPiece('l')
    const state = makeState({
      value: 1,
      col: 2,
      row: -4,
      velocity: 0,
      cells: l.cells.map(cell => ({ ...cell })),
    })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.row).toBe(SPAWN_ROW - 1) // -3 (= L の天井。-2 まで押し込まれない)
    expect(f.velocity).toBeCloseTo(0.288)
  })

  it('P110-C5: アンカー -3 の L を CCW 回転で平たく (maxDRow 1→0) しても、最初の物理ステップで -2 へクランプ瞬間移動しない (Issue #110 レビュー round3)', () => {
    const l = queuedPiece('l')
    const state = makeState({
      value: 1,
      col: 2,
      row: SPAWN_ROW - 1, // -3 (L のスポーンアンカー)
      velocity: 0,
      cells: l.cells.map(cell => ({ ...cell })),
    })
    // 空中フェーズ相当: 物理を進めずに回転だけ行う。平たくなり
    // 現在の maxDRow は 0 になるが、天井は回転不変 (サイクル最大 1)
    // なので -3 のまま変わらない。
    expect(rotateFallingBlock(state, 'left')).toBe(true)
    expect(pieceMaxDRow(state.fallingBlock!.cells!)).toBe(0)
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    // 物理のみの移動: v = 18 * 0.016 = 0.288、row = -3 + 0.288 * 0.016。
    // 現在の maxDRow から天井を導出する旧実装では -2 へ引き上げられた。
    expect(f.velocity).toBeCloseTo(0.288)
    expect(f.row).toBeCloseTo(-2.995392)
    expect(f.row).not.toBe(SPAWN_ROW)
  })

  it('P110-C6: アンカー -3 の J を CW 回転で平たく (maxDRow 1→0) しても、最初の物理ステップで -2 へクランプ瞬間移動しない (Issue #110 レビュー round3)', () => {
    const j = queuedPiece('j')
    const state = makeState({
      value: 1,
      col: 2,
      row: SPAWN_ROW - 1, // -3 (J のスポーンアンカー)
      velocity: 0,
      cells: j.cells.map(cell => ({ ...cell })),
    })
    // C5 の鏡像: J は CW 回転で平たくなる。
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(pieceMaxDRow(state.fallingBlock!.cells!)).toBe(0)
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.velocity).toBeCloseTo(0.288)
    expect(f.row).toBeCloseTo(-2.995392)
    expect(f.row).not.toBe(SPAWN_ROW)
  })

  it('P110-C7: 手構築の縦 straight をアンカー -3 に置いても -2 へクランプされない (回転不変の天井 -4 の内側。手構築状態の挙動が round2 以前と変わるのは回転不変化による設計通り)', () => {
    // 縦向き straight (現在の maxDRow = 2)。回転サイクル最大も 2 で
    // 天井は -4。アンカー -3 はその内側なので、旧来の一律 SPAWN_ROW
    // (-2) クランプのような引き下げは起きず、物理のみで落ちる。
    const state = makeState({
      value: 1,
      col: 2,
      row: -3,
      velocity: 0,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 0, dRow: 2 },
      ],
    })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.velocity).toBeCloseTo(0.288)
    expect(f.row).toBeCloseTo(-2.995392)
    expect(f.row).not.toBe(SPAWN_ROW)
  })
})

describe('freeFallVelocityAtRow (Issue #105 レビュー S1)', () => {
  it('FF105-P1: スポーン位置では 0、それより上でも 0 (負にならない)', () => {
    expect(freeFallVelocityAtRow(SPAWN_ROW)).toBe(0)
    expect(freeFallVelocityAtRow(SPAWN_ROW - 1)).toBe(0)
  })

  it('FF105-P2: 水面到達時は sqrt(2 * 18 * 1.5) = 約 7.35 で、通常ブロックの着水速度と一致する', () => {
    expect(freeFallVelocityAtRow(WATER_ENTRY_ROW)).toBeCloseTo(
      Math.sqrt(2 * WATER_GRAVITY * 1.5),
      10
    )
    expect(freeFallVelocityAtRow(WATER_ENTRY_ROW)).toBeCloseTo(7.348, 3)
  })

  it('FF105-P3: row が深いほど単調に増える', () => {
    expect(freeFallVelocityAtRow(0)).toBeGreaterThan(
      freeFallVelocityAtRow(WATER_ENTRY_ROW)
    )
    expect(freeFallVelocityAtRow(0)).toBeCloseTo(Math.sqrt(72), 10)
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

  it('D5e: スポーン状態 (SPAWN_ROW・静止) でも巨大な deltaMS は 50ms クランプと等価で、絶対値も自由落下の理論通り', () => {
    // Issue #129 の dt スパイク観点: スポーン直後の静止ブロックがタブ復帰
    // などの巨大 deltaMS で跳ねないことを、D5d (落下中ブロック) とは別に
    // スポーン状態で固定する。空中区間は自由落下 a=18 のため、50ms では
    // v = 18 * 0.05 = 0.9、row = -2 + 0.9 * 0.05 = -1.955 (semi-implicit)。
    const a = makeState({ value: 1, col: 2, row: SPAWN_ROW, velocity: 0 })
    const b = makeState({ value: 1, col: 2, row: SPAWN_ROW, velocity: 0 })
    stepUnderwaterPhysics(a, 100000)
    stepUnderwaterPhysics(b, 50)
    expect(a.fallingBlock).toEqual(b.fallingBlock)
    expect(a.fallingBlock!.velocity).toBeCloseTo(0.9, 10)
    expect(a.fallingBlock!.row).toBeCloseTo(-1.955, 10)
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

  it('E2: row=-2 静止から落下すると enteredWater はちょうど 1 回だけ発火し、着水速度は理論値 約 7.3 row/s', () => {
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

describe('stepUnderwaterPhysics の入水ゾーン減速 (Issue #81)', () => {
  /** ゾーン下端の row (深さ = ENTRY_DRAG_DEPTH_ROWS)。 */
  const ZONE_END_ROW = WATER_ENTRY_ROW + ENTRY_DRAG_DEPTH_ROWS

  /** 実装と同じ smoothstep で fade を再現する (期待値の式書き用)。 */
  function fadeAt(row: number): number {
    const depth = row - WATER_ENTRY_ROW
    if (depth <= 0) return 1
    if (depth >= ENTRY_DRAG_DEPTH_ROWS) return 0
    const t = depth / ENTRY_DRAG_DEPTH_ROWS
    return 1 - t * t * (3 - 2 * t)
  }

  /** (row, velocity) から 1 ステップ後の velocity を返す。 */
  function velocityAfter(row: number, velocity: number, deltaMS = 16): number {
    const state = makeState({ value: 1, col: 2, row, velocity })
    stepUnderwaterPhysics(state, deltaMS)
    return state.fallingBlock!.velocity
  }

  /** (row, velocity) から 1 ステップの加速度 [row/s^2] を返す。 */
  function accelAfter(row: number, velocity: number, deltaMS = 16): number {
    const dt = deltaMS / 1000
    return (velocityAfter(row, velocity, deltaMS) - velocity) / dt
  }

  /** 期待加速度: a = G - B - (WATER_DRAG + ENTRY_DRAG * fade) * v。 */
  function expectedAccel(row: number, velocity: number): number {
    return (
      WATER_GRAVITY -
      WATER_BUOYANCY -
      (WATER_DRAG + ENTRY_DRAG * fadeAt(row)) * velocity
    )
  }

  /** 従来式 (入水抵抗なし) の期待加速度: a = G - B - WATER_DRAG * v。 */
  function conventionalAccel(velocity: number): number {
    return WATER_GRAVITY - WATER_BUOYANCY - WATER_DRAG * velocity
  }

  type Sample = { t: number; row: number; velocity: number }

  /**
   * row=SPAWN_ROW・静止から底 (row=rows-1) に届くまで進めた軌跡と、
   * 着水 (enteredWater) したサンプルの index を返す。
   */
  function simulate(deltaMS: number): {
    samples: Sample[]
    entryIndex: number
  } {
    const state = makeState({ value: 1, col: 2, row: SPAWN_ROW, velocity: 0 })
    const dt = deltaMS / 1000
    const samples: Sample[] = []
    let entryIndex = -1
    for (let i = 0; i < 1000; i++) {
      const prevRow = state.fallingBlock!.row
      stepUnderwaterPhysics(state, deltaMS)
      const f = state.fallingBlock!
      samples.push({ t: (i + 1) * dt, row: f.row, velocity: f.velocity })
      if (entryIndex === -1 && enteredWater(prevRow, f.row)) {
        entryIndex = samples.length - 1
      }
      if (f.row >= state.rows - 1) break
    }
    return { samples, entryIndex }
  }

  /** 着水からゾーン退出までの区間で最小速度 (谷) のサンプルを返す。 */
  function valleyOf(samples: Sample[], entryIndex: number): Sample {
    const exitIndex = samples.findIndex(
      (s, i) => i >= entryIndex && s.row >= ZONE_END_ROW
    )
    const zoneSamples = samples.slice(entryIndex, exitIndex + 1)
    return zoneSamples.reduce((min, s) => (s.velocity < min.velocity ? s : min))
  }

  it('N-P1: 谷の存在と深さ: 着水後の最小速度は着水速度の85%以下まで下がる', () => {
    const { samples, entryIndex } = simulate(16)
    const entry = samples[entryIndex]
    const valley = valleyOf(samples, entryIndex)
    // 実測: 着水 約7.49 row/s → 谷 約5.19 row/s (比 約70%)。
    expect(valley.velocity).toBeLessThan(entry.velocity)
    expect(valley.velocity).toBeLessThanOrEqual(entry.velocity * 0.85)
  })

  it('N-P2: 谷の下限: 最小速度は 2.5 row/s を下回らない (減速しすぎて止まらない)', () => {
    const { samples, entryIndex } = simulate(16)
    const valley = valleyOf(samples, entryIndex)
    // 実測の谷は 約5.19 row/s。2.5 はそれを大きく下回る安全側の下限。
    expect(valley.velocity).toBeGreaterThanOrEqual(2.5)
  })

  it('N-P3: 谷のタイミング: 谷到達は着水後 0.10〜0.30 秒の許容帯内', () => {
    const { samples, entryIndex } = simulate(16)
    const entry = samples[entryIndex]
    const valley = valleyOf(samples, entryIndex)
    // 実測 約0.176 秒。
    expect(valley.t - entry.t).toBeGreaterThanOrEqual(0.1)
    expect(valley.t - entry.t).toBeLessThanOrEqual(0.3)
  })

  it('N-P4: ゾーン通過時間: 着水からゾーン下端 (row=1.0) 到達まで 0.15〜0.40 秒の許容帯内', () => {
    const { samples, entryIndex } = simulate(16)
    const entry = samples[entryIndex]
    const exit = samples.find(
      (s, i) => i >= entryIndex && s.row >= ZONE_END_ROW
    )!
    // 実測 約0.256 秒。
    expect(exit.t - entry.t).toBeGreaterThanOrEqual(0.15)
    expect(exit.t - entry.t).toBeLessThanOrEqual(0.4)
  })

  it('N-P5: ゾーン通過後の再加速: 速度は単調増加し終端速度を超えず下から近づく', () => {
    const { samples, entryIndex } = simulate(16)
    const exitIndex = samples.findIndex(
      (s, i) => i >= entryIndex && s.row >= ZONE_END_ROW
    )
    // 底クランプで velocity=0 になる最終サンプルは除く。
    const afterExit = samples.slice(exitIndex + 1).filter(s => s.row < 9)
    const terminal = (WATER_GRAVITY - WATER_BUOYANCY) / WATER_DRAG // 7.5 row/s
    expect(afterExit.length).toBeGreaterThan(0)
    for (let i = 1; i < afterExit.length; i++) {
      expect(afterExit[i].velocity).toBeGreaterThan(afterExit[i - 1].velocity)
    }
    for (const s of afterExit) {
      expect(s.velocity).toBeLessThanOrEqual(terminal)
    }
    // 下から近づく: 最後のサンプルは終端速度の近くまで上がっている。
    const last = afterExit[afterExit.length - 1]
    expect(last.velocity).toBeGreaterThan(afterExit[0].velocity)
    expect(last.velocity).toBeGreaterThan(7.0)
    expect(last.velocity).toBeLessThan(terminal)
  })

  it('N-P6: 総沈降時間の上限: row=-2 静止から底到達まで 1.7〜2.1 秒の許容帯内', () => {
    const { samples } = simulate(16)
    const bottom = samples[samples.length - 1]
    expect(bottom.row).toBe(9)
    // 実測 約1.888 秒。
    expect(bottom.t).toBeGreaterThanOrEqual(1.7)
    expect(bottom.t).toBeLessThanOrEqual(2.1)
  })

  it('N-P7: ストールしない: 着水後〜底到達まで velocity > 0 で row が毎ステップ厳密に増加する', () => {
    const { samples, entryIndex } = simulate(16)
    const afterEntry = samples.slice(entryIndex)
    // 底クランプの最終サンプルだけ velocity=0 になるため、速度の正は
    // それより前のサンプルで固定する。row の増加は最終サンプルも含む。
    for (const s of afterEntry.slice(0, -1)) {
      expect(s.velocity).toBeGreaterThan(0)
    }
    for (let i = 1; i < afterEntry.length; i++) {
      expect(afterEntry[i].row).toBeGreaterThan(afterEntry[i - 1].row)
    }
  })

  it('N-P8: 着水速度 (16ms版): 約7.49 row/s の許容帯内', () => {
    const { samples, entryIndex } = simulate(16)
    // 実測 約7.49 row/s。E2 (50ms版) と同じ ±0.6 の幅で固定する。
    expect(samples[entryIndex].velocity).toBeGreaterThan(7.49 - 0.6)
    expect(samples[entryIndex].velocity).toBeLessThan(7.49 + 0.6)
  })

  it('N-B1: ゾーン下端 境界-1 (row=0.99) では fade>0 側の式と一致し抵抗係数が WATER_DRAG より僅かに大きい', () => {
    const a = accelAfter(0.99, 5)
    expect(a).toBeCloseTo(expectedAccel(0.99, 5))
    // fade>0 のため従来式より加速度が小さい (抵抗が強い) 側にずれる。
    expect(a).toBeLessThan(conventionalAccel(5))
  })

  it('N-B2: ゾーン下端 境界 (row=1.00) では従来式と完全一致する', () => {
    expect(accelAfter(ZONE_END_ROW, 5)).toBeCloseTo(conventionalAccel(5))
    expect(velocityAfter(ZONE_END_ROW, 5)).toBeCloseTo(
      5 + conventionalAccel(5) * 0.016
    )
  })

  it('N-B3: ゾーン下端 境界+1 (row=1.01) でも従来式と完全一致する', () => {
    expect(accelAfter(ZONE_END_ROW + 0.01, 5)).toBeCloseTo(conventionalAccel(5))
  })

  it('N-B4: ゾーン中点 (row=0.25, 深さ0.75) では fade=0.5 で抵抗係数が WATER_DRAG + ENTRY_DRAG*0.5 になる', () => {
    const midRow = WATER_ENTRY_ROW + ENTRY_DRAG_DEPTH_ROWS / 2
    const a =
      WATER_GRAVITY - WATER_BUOYANCY - (WATER_DRAG + ENTRY_DRAG * 0.5) * 5
    expect(accelAfter(midRow, 5)).toBeCloseTo(a)
  })

  it('N-B5: fade の単調減少: 深いほど (同一速度で) 減速が弱まる単調関係になる', () => {
    const depths = [0, 0.375, 0.75, 1.125, 1.5]
    const accels = depths.map(d => accelAfter(WATER_ENTRY_ROW + d, 5))
    for (let i = 1; i < accels.length; i++) {
      expect(accels[i]).toBeGreaterThan(accels[i - 1])
    }
  })

  it('N-B6: ゾーン退出の連続性: row=0.99 と row=1.00 の加速度差は微小で跳ねない', () => {
    const diff = Math.abs(accelAfter(0.99, 5) - accelAfter(ZONE_END_ROW, 5))
    expect(diff).toBeLessThan(0.1)
  })

  it('N-O1: 深水 (row=3) では従来式と完全一致する', () => {
    expect(accelAfter(3, 5)).toBeCloseTo(conventionalAccel(5))
    expect(velocityAfter(3, 5)).toBeCloseTo(5 + conventionalAccel(5) * 0.016)
  })

  it('N-C1: ゾーン内・上向き (row=-0.5, v=-3) では入水抵抗で上向き速度が符号反転せず減速される', () => {
    const v = velocityAfter(WATER_ENTRY_ROW, -3)
    expect(v).toBeCloseTo(-3 + expectedAccel(WATER_ENTRY_ROW, -3) * 0.016)
    // 上向き速度の絶対値は小さくなり、1ステップでは符号反転しない。
    expect(v).toBeGreaterThan(-3)
    expect(v).toBeLessThan(0)
    expect(Math.abs(v)).toBeLessThan(3)
  })

  it('N-C2: ゾーン内・静止 (row=0, v=0) では a = G - B で沈み始める', () => {
    const state = makeState({ value: 1, col: 2, row: 0, velocity: 0 })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    // v=0 では抵抗項が消えるため fade の値によらず a = G - B = 12。
    expect(f.velocity).toBeCloseTo((WATER_GRAVITY - WATER_BUOYANCY) * 0.016)
    expect(f.row).toBeGreaterThan(0)
  })

  it('N-C3: 深水・上向き (row=3, v=-3) では従来式と一致する', () => {
    expect(velocityAfter(3, -3)).toBeCloseTo(-3 + conventionalAccel(-3) * 0.016)
  })

  it('N-C4: ステップ跨ぎ (i): 開始 row が空中のステップは終了 row がゾーン内でも自由落下 (a=G) で計算される', () => {
    const state = makeState({
      value: 1,
      col: 2,
      row: WATER_ENTRY_ROW - 0.01,
      velocity: 5,
    })
    stepUnderwaterPhysics(state, 16)
    const f = state.fallingBlock!
    expect(f.velocity).toBeCloseTo(5 + WATER_GRAVITY * 0.016)
    // 終了 row はゾーン内 (水面以上・ゾーン下端未満) に入っている。
    expect(f.row).toBeGreaterThanOrEqual(WATER_ENTRY_ROW)
    expect(f.row).toBeLessThan(ZONE_END_ROW)
  })

  it('N-C5: ステップ跨ぎ (ii): 開始 row がゾーン内で終了 row が深水のステップは開始時点の fade で計算される', () => {
    const startRow = 0.5
    const v = velocityAfter(startRow, MAX_VELOCITY, 50)
    expect(v).toBeCloseTo(
      MAX_VELOCITY + expectedAccel(startRow, MAX_VELOCITY) * 0.05
    )
    // 終了 row はゾーン下端を超えて深水側にあり、深水式で計算した場合
    // (fade=0) とは速度が異なる = 開始時点の fade が使われた裏付け。
    const state = makeState({
      value: 1,
      col: 2,
      row: startRow,
      velocity: MAX_VELOCITY,
    })
    stepUnderwaterPhysics(state, 50)
    expect(state.fallingBlock!.row).toBeGreaterThanOrEqual(ZONE_END_ROW)
    expect(v).not.toBeCloseTo(
      MAX_VELOCITY + conventionalAccel(MAX_VELOCITY) * 0.05,
      2
    )
  })

  it('N-S1: 復元整合: ゾーン中途の状態を gameStateCodec の serialize→deserialize 往復で復元して続けると連続シミュレーションと軌跡が完全一致する', () => {
    const continuous = makeState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    // ゾーン中途 (row が最初に 0.25 以上になる時点) まで進める。
    for (let i = 0; i < 1000; i++) {
      stepUnderwaterPhysics(continuous, 16)
      if (continuous.fallingBlock!.row >= 0.25) break
    }
    // 中途状態を codec 往復で復元する (row / velocity が往復で保存される
    // こと自体は gameStateCodec.test.ts でも固定されている)。
    const restored = deserializeGameState(serializeGameState(continuous))
    expect(restored).not.toBeNull()
    const restoredState = restored!
    const trajContinuous: Array<[number, number]> = []
    const trajRestored: Array<[number, number]> = []
    for (let i = 0; i < 80; i++) {
      stepUnderwaterPhysics(continuous, 16)
      stepUnderwaterPhysics(restoredState, 16)
      trajContinuous.push([
        continuous.fallingBlock!.row,
        continuous.fallingBlock!.velocity,
      ])
      trajRestored.push([
        restoredState.fallingBlock!.row,
        restoredState.fallingBlock!.velocity,
      ])
    }
    expect(trajRestored).toEqual(trajContinuous)
  })

  it('N-S2: 決定的再実行: 同一初期状態で2回独立に回すと全ステップの (row, velocity) 列が完全一致する', () => {
    const run = (): Array<[number, number]> => {
      const state = makeState({
        value: 1,
        col: 2,
        row: SPAWN_ROW,
        velocity: 0,
      })
      const traj: Array<[number, number]> = []
      for (let i = 0; i < 200; i++) {
        stepUnderwaterPhysics(state, 16)
        traj.push([state.fallingBlock!.row, state.fallingBlock!.velocity])
      }
      return traj
    }
    expect(run()).toEqual(run())
  })

  it('N-D1: 33msステップでも谷が存在しストールせず総沈降時間が大きく外れない', () => {
    const { samples, entryIndex } = simulate(33)
    const entry = samples[entryIndex]
    const valley = valleyOf(samples, entryIndex)
    expect(valley.velocity).toBeLessThan(entry.velocity)
    const afterEntry = samples.slice(entryIndex)
    for (const s of afterEntry.slice(0, -1)) {
      expect(s.velocity).toBeGreaterThan(0)
    }
    for (let i = 1; i < afterEntry.length; i++) {
      expect(afterEntry[i].row).toBeGreaterThan(afterEntry[i - 1].row)
    }
    // 実測 約1.98 秒 (16ms版の 約1.888 秒から大きく外れない)。
    const bottom = samples[samples.length - 1]
    expect(bottom.row).toBe(9)
    expect(bottom.t).toBeGreaterThanOrEqual(1.7)
    expect(bottom.t).toBeLessThanOrEqual(2.2)
  })

  it('N-D2: ゾーン飛び越し不能: 最悪条件でも1ステップ移動量がゾーン幅未満でゾーン内を始点とするステップが最低1回存在する', () => {
    // 理論上限: 最大速度 × 最大ステップ = 12 * 0.05 = 0.6 row < ゾーン幅 1.5 row。
    expect(MAX_VELOCITY * (50 / 1000)).toBeLessThan(ENTRY_DRAG_DEPTH_ROWS)
    // 実測でも、50msステップの通しシミュレーションでゾーン内を始点と
    // するステップが存在する (飛び越して素通りしない)。
    const state = makeState({ value: 1, col: 2, row: SPAWN_ROW, velocity: 0 })
    let zoneStartSteps = 0
    for (let i = 0; i < 1000; i++) {
      const startRow = state.fallingBlock!.row
      if (startRow >= WATER_ENTRY_ROW && startRow < ZONE_END_ROW) {
        zoneStartSteps++
      }
      stepUnderwaterPhysics(state, 50)
      if (state.fallingBlock!.row >= state.rows - 1) break
    }
    expect(zoneStartSteps).toBeGreaterThanOrEqual(1)
  })
})

describe('waterDragForDifficulty (Issue #362 難易度別の水中抵抗)', () => {
  it('DF362-D1: やさしい (easy) は 1.85 で、ふつうより抵抗が大きい', () => {
    expect(waterDragForDifficulty('easy')).toBe(1.85)
    expect(waterDragForDifficulty('easy')).toBeGreaterThan(WATER_DRAG)
  })

  it('DF362-D2: ふつう (normal) は従来値 WATER_DRAG (1.6) そのもの', () => {
    expect(waterDragForDifficulty('normal')).toBe(WATER_DRAG)
    expect(WATER_DRAG).toBe(1.6)
  })

  it('DF362-D3: むずかしい (hard) は 1.40 で、ふつうより抵抗が小さい', () => {
    expect(waterDragForDifficulty('hard')).toBe(1.4)
    expect(waterDragForDifficulty('hard')).toBeLessThan(WATER_DRAG)
  })

  it('DF362-D4: 未指定 (undefined) は ふつう として扱われ WATER_DRAG になる', () => {
    // Issue #362 の計画: 未指定・旧 state は normal (airPhaseMsForDifficulty
    // と同じ規則。gameDifficultyOf の既定 やさしい とは異なる)。
    expect(waterDragForDifficulty(undefined)).toBe(WATER_DRAG)
    expect(waterDragForDifficulty(undefined)).toBe(
      waterDragForDifficulty('normal')
    )
  })
})

describe('stepUnderwaterPhysics の難易度別終端速度 (Issue #362)', () => {
  /** 終端速度の理論値: (重力 − 浮力) / 抵抗。 */
  function terminalFor(difficulty: GameDifficulty | undefined): number {
    return (
      (WATER_GRAVITY - WATER_BUOYANCY) / waterDragForDifficulty(difficulty)
    )
  }

  /**
   * 深い盤面 (rows=400) の入水ゾーンより下 (row=2、ゾーン下端は row=1.0)
   * に静止ブロックを置き、16ms × 1000 ステップ (16 秒) 進めた最終速度。
   * 離散イテレーションの固定点はちょうど理論終端速度であり、16 秒では
   * 収束誤差は無視できる水準まで減衰する。底 (row=399) には届かない。
   */
  function convergedVelocity(difficulty: GameDifficulty | undefined): number {
    const state: GameState = {
      cols: 5,
      rows: 400,
      board: createEmptyBoard(400, 5),
      fallingBlock: { value: 1, col: 2, row: 2, velocity: 0 },
      nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
      score: 0,
      chainCount: 0,
      status: 'playing',
      difficulty,
    }
    for (let i = 0; i < 1000; i++) {
      stepUnderwaterPhysics(state, 16)
    }
    const f = state.fallingBlock!
    expect(f.row).toBeLessThan(state.rows - 1) // 底クランプに届いていない。
    return f.velocity
  }

  it('DF362-T1: やさしいは終端速度 (18−6)/1.85 ≈ 6.486 row/s に収束する', () => {
    const v = convergedVelocity('easy')
    expect(v).toBeCloseTo(terminalFor('easy'), 4)
    expect(v).toBeCloseTo(6.486, 3)
    expect(v).toBeLessThan(terminalFor('easy') + 0.001) // 下から近づく。
  })

  it('DF362-T2: ふつうは終端速度 (18−6)/1.6 = 7.5 row/s に収束する', () => {
    const v = convergedVelocity('normal')
    expect(v).toBeCloseTo(terminalFor('normal'), 4)
    expect(v).toBeCloseTo(7.5, 4)
    expect(v).toBeLessThan(terminalFor('normal') + 0.001)
  })

  it('DF362-T3: むずかしいは終端速度 (18−6)/1.40 ≈ 8.571 row/s に収束する', () => {
    const v = convergedVelocity('hard')
    expect(v).toBeCloseTo(terminalFor('hard'), 4)
    expect(v).toBeCloseTo(8.571, 3)
    expect(v).toBeLessThan(terminalFor('hard') + 0.001)
  })

  it('DF362-T4: 未指定は ふつう と同じ終端速度 7.5 row/s に収束する', () => {
    expect(convergedVelocity(undefined)).toBeCloseTo(
      convergedVelocity('normal'),
      10
    )
    expect(convergedVelocity(undefined)).toBeCloseTo(7.5, 4)
  })

  it('DF362-T5: 終端速度の順序は easy < normal < hard', () => {
    expect(convergedVelocity('easy')).toBeLessThan(convergedVelocity('normal'))
    expect(convergedVelocity('normal')).toBeLessThan(convergedVelocity('hard'))
  })
})

describe('stepUnderwaterPhysics の入水ゾーンと難易度抵抗 (Issue #362)', () => {
  function makeZonedState(
    difficulty: GameDifficulty | undefined,
    row: number,
    velocity: number
  ): GameState {
    return {
      ...makeState({ value: 1, col: 2, row, velocity }),
      difficulty,
    }
  }

  it('DF362-Z1: 水面 (fade=1) では難易度抵抗 + ENTRY_DRAG の式で減速し、速度は easy < normal < hard の順になる', () => {
    const velocities = (['easy', 'normal', 'hard'] as const).map(difficulty => {
      const state = makeZonedState(difficulty, WATER_ENTRY_ROW, 5)
      stepUnderwaterPhysics(state, 16)
      const v = state.fallingBlock!.velocity
      // 期待値: a = G − B − (難易度抵抗 + ENTRY_DRAG * 1) * v。
      const a =
        WATER_GRAVITY -
        WATER_BUOYANCY -
        (waterDragForDifficulty(difficulty) + ENTRY_DRAG) * 5
      expect(v).toBeCloseTo(5 + a * 0.016)
      return v
    })
    // 抵抗が大きい難易度ほどゾーン内で強く減速する。
    expect(velocities[0]).toBeLessThan(velocities[1])
    expect(velocities[1]).toBeLessThan(velocities[2])
  })

  it('DF362-Z2: ゾーン中点 (深さ 0.75, fade=0.5) でも加速度が難易度で変わる', () => {
    const midRow = WATER_ENTRY_ROW + ENTRY_DRAG_DEPTH_ROWS / 2
    const velocityAfterFor = (difficulty: GameDifficulty): number => {
      const state = makeZonedState(difficulty, midRow, 5)
      stepUnderwaterPhysics(state, 16)
      return state.fallingBlock!.velocity
    }
    for (const difficulty of ['easy', 'hard'] as const) {
      const a =
        WATER_GRAVITY -
        WATER_BUOYANCY -
        (waterDragForDifficulty(difficulty) + ENTRY_DRAG * 0.5) * 5
      expect(velocityAfterFor(difficulty)).toBeCloseTo(5 + a * 0.016)
    }
    expect(velocityAfterFor('easy')).toBeLessThan(velocityAfterFor('hard'))
  })
})

describe('難易度で変わらない不変条件 (Issue #362)', () => {
  it('DF362-I1: 重力・浮力・ENTRY_DRAG・ゾーン深さ・MAX_VELOCITY の定数値は従来通り', () => {
    expect(WATER_GRAVITY).toBe(18.0)
    expect(WATER_BUOYANCY).toBe(6.0)
    expect(ENTRY_DRAG).toBe(4.0)
    expect(ENTRY_DRAG_DEPTH_ROWS).toBe(1.5)
    expect(MAX_VELOCITY).toBe(12.0)
  })

  it('DF362-I2: 静止 (v=0) では抵抗項が消え、全難易度で加速度は G − B = 12 のまま', () => {
    for (const difficulty of ['easy', 'normal', 'hard', undefined] as const) {
      const state: GameState = {
        ...makeState({ value: 1, col: 2, row: 3, velocity: 0 }),
        difficulty,
      }
      stepUnderwaterPhysics(state, 16)
      expect(state.fallingBlock!.velocity).toBeCloseTo(
        (WATER_GRAVITY - WATER_BUOYANCY) * 0.016
      )
    }
  })

  it('DF362-I3: むずかしいでも高速落下の速度上限は MAX_VELOCITY (12 row/s) を超えない', () => {
    // 手構築の過大な初速 (30 row/s) は 1 ステップで上限へクランプされる。
    const state: GameState = {
      ...makeState({ value: 1, col: 2, row: 3, velocity: 30 }),
      difficulty: 'hard',
    }
    stepUnderwaterPhysics(state, 16)
    expect(state.fallingBlock!.velocity).toBe(MAX_VELOCITY)

    // 上限ちょうどの初速から続けても、上限を超えることは一度もない
    // (深い盤面で底に届かせず、抵抗で終端速度 8.571 へ減衰していく)。
    const sustained: GameState = {
      cols: 5,
      rows: 400,
      board: createEmptyBoard(400, 5),
      fallingBlock: { value: 1, col: 2, row: 3, velocity: MAX_VELOCITY },
      nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
      score: 0,
      chainCount: 0,
      status: 'playing',
      difficulty: 'hard',
    }
    for (let i = 0; i < 100; i++) {
      stepUnderwaterPhysics(sustained, 16)
      expect(sustained.fallingBlock!.velocity).toBeLessThanOrEqual(
        MAX_VELOCITY
      )
    }
    expect(sustained.fallingBlock!.velocity).toBeLessThan(MAX_VELOCITY)
  })

  it('DF362-I4: やさしいでも速度上限は同じ MAX_VELOCITY でクランプされる', () => {
    const state: GameState = {
      ...makeState({ value: 1, col: 2, row: 3, velocity: 30 }),
      difficulty: 'easy',
    }
    stepUnderwaterPhysics(state, 16)
    expect(state.fallingBlock!.velocity).toBe(MAX_VELOCITY)
  })
})
