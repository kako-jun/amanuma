/**
 * お邪魔由来マークのユニットテスト (Issue #159)。
 *
 * - マークは値と一緒に重力 (一括 / ステップ / ロック後 settle) で動き、
 *   消去で一緒に消える。
 * - プレイヤー自身のピースの固定ではマークは付かない。
 * - セーブ codec はマークを往復保持し、マークの無い旧形式は
 *   「マーク無し」として復元される。
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  applyGravity,
  applyGravityStep,
  applyLockedCellsGravityStep,
  clearCells,
  isGarbageBoardCell,
  lockFallingBlock,
  markGarbageBoardCell,
  type LockedCell,
} from './board'
import { singleCellPiece } from './piece'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'

/** 文字列ボードから GameState を作る。 `.` = null、`1`〜`7` = ブロック。 */
function makeState(rows: string[]): GameState {
  const cols = rows[0]?.length ?? 0
  const board: BoardCell[][] = rows.map(line => {
    const row: BoardCell[] = []
    for (let i = 0; i < cols; i++) {
      const ch = line[i]
      if (ch === '.') row.push(null)
      else row.push(parseInt(ch, 10) as BlockValue)
    }
    return row
  })
  return {
    cols,
    rows: rows.length,
    board,
    fallingBlock: null,
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

/** マークのある盤面セルを [row, col] のリストで返す。 */
function markedCells(state: GameState): [number, number][] {
  const out: [number, number][] = []
  for (let r = 0; r < state.rows; r++) {
    for (let c = 0; c < state.cols; c++) {
      if (isGarbageBoardCell(state, r, c)) out.push([r, c])
    }
  }
  return out
}

describe('お邪魔由来マーク (Issue #159)', () => {
  it('applyGravity: マークは値と一緒に下詰めされる', () => {
    const state = makeState(['3..', '...', '4..'])
    markGarbageBoardCell(state, 0, 0) // 値 3 のセルをお邪魔由来に
    expect(applyGravity(state)).toBe(true)
    expect(state.board[1][0]).toBe(3)
    expect(state.board[2][0]).toBe(4)
    expect(markedCells(state)).toEqual([[1, 0]])
  })

  it('applyGravity: 盤面からはみ出したお邪魔は OverflowCell.garbage になる', () => {
    const state = makeState(['3', '4'])
    state.overflowCells = [{ value: 5, col: 0, row: -1, garbage: true }]
    markGarbageBoardCell(state, 0, 0)
    applyGravity(state)
    // 列は [5(お邪魔), 3(お邪魔), 4] の 3 個で盤面は 2 行: 先頭がはみ出す。
    expect(state.board[0][0]).toBe(3)
    expect(state.board[1][0]).toBe(4)
    expect(markedCells(state)).toEqual([[0, 0]])
    expect(state.overflowCells).toEqual([
      { value: 5, col: 0, row: -1, garbage: true },
    ])
  })

  it('applyGravityStep: マークは 1 セルずつ値と一緒に沈む', () => {
    const state = makeState(['3..', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[1][0]).toBe(3)
    expect(markedCells(state)).toEqual([[1, 0]])
    expect(applyGravityStep(state)).toBe(true)
    expect(markedCells(state)).toEqual([[2, 0]])
    expect(applyGravityStep(state)).toBe(false)
    expect(markedCells(state)).toEqual([[2, 0]])
  })

  it('applyLockedCellsGravityStep: 支持側のお邪魔マークは動かず、対象セルには付かない', () => {
    const state = makeState(['...', '...', '...', '5..'])
    markGarbageBoardCell(state, 3, 0) // 床のお邪魔が支持になる
    const locked: LockedCell[] = [{ value: 2, col: 0, row: 1 }]
    state.board[1][0] = 2
    while (applyLockedCellsGravityStep(state, locked)) {
      // 収束まで進める
    }
    expect(state.board[2][0]).toBe(2)
    expect(markedCells(state)).toEqual([[3, 0]])
  })

  it('clearCells: 消えたセルのマークも消える', () => {
    const state = makeState(['34.', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    markGarbageBoardCell(state, 0, 1)
    const cleared = clearCells(state, new Set([0]))
    expect(cleared).toBe(1)
    expect(markedCells(state)).toEqual([[0, 1]])
  })

  it('lockFallingBlock: プレイヤーのピースにはマークが付かない', () => {
    const state = makeState(['...', '...', '...'])
    state.fallingBlock = {
      value: 3,
      col: 1,
      row: 2,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    expect(lockFallingBlock(state)).not.toBeNull()
    expect(state.board[2][1]).toBe(3)
    expect(state.garbageCells).toBeUndefined()
    expect(markedCells(state)).toEqual([])
  })

  it('マークの無い局面では重力をかけてもグリッドは作られない', () => {
    const state = makeState(['3..', '...', '4..'])
    applyGravity(state)
    expect(state.garbageCells).toBeUndefined()
  })
})

describe('お邪魔由来マークの codec (Issue #159)', () => {
  it('盤面マークとはみ出しマークが往復保持される', () => {
    const state = makeState(['...', '...', '34.'])
    markGarbageBoardCell(state, 2, 0)
    state.overflowCells = [{ value: 6, col: 2, row: -1, garbage: true }]
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toEqual(state.garbageCells)
    expect(restored!.overflowCells).toEqual([
      { value: 6, col: 2, row: -1, garbage: true },
    ])
  })

  it('マークの無い局面 (旧形式) はマーク無しで復元される', () => {
    const state = makeState(['...', '...', '34.'])
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toBeUndefined()
    expect(restored!.overflowCells).toBeUndefined()
  })

  it('寸法の合わない garbageCells は棄却される', () => {
    const state = makeState(['...', '...', '34.'])
    const raw = JSON.parse(
      decodeURIComponent(serializeGameState(state))
    ) as { v: number; state: Record<string, unknown> }
    raw.state.garbageCells = [[true]]
    expect(
      deserializeGameState(encodeURIComponent(JSON.stringify(raw)))
    ).toBeNull()
  })

  it('非 boolean の garbageCells は棄却される', () => {
    const state = makeState(['...', '...', '34.'])
    const raw = JSON.parse(
      decodeURIComponent(serializeGameState(state))
    ) as { v: number; state: Record<string, unknown> }
    raw.state.garbageCells = [
      [false, false, false],
      [false, false, false],
      [1, false, false],
    ]
    expect(
      deserializeGameState(encodeURIComponent(JSON.stringify(raw)))
    ).toBeNull()
  })
})
