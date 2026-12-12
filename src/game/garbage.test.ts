/**
 * お邪魔配置の純粋関数 dropGarbageValues の直接テスト
 * (Issue #168、観点 #74〜#76)。
 */
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard, createInitialGameState } from '../types/GameState'
import { dropGarbageValues, placeGarbageValueAtColumn } from './garbage'
import { PlayerBoard } from '../scenes/PlayerBoard'

function emptyState(): GameState {
  const s = createInitialGameState()
  s.board = createEmptyBoard()
  s.overflowCells = []
  s.fallingBlock = null
  s.nextBlocks = []
  return s
}

describe('dropGarbageValues の列巡回と着地 (#74)', () => {
  it('空盤面では列 0,1,2,... の最下段へ順に落ち、placedValues の順序が保たれる', () => {
    const s = emptyState()
    const res = dropGarbageValues(s, [4, 2, 6, 1, 3])
    expect(res.placedValues).toEqual([4, 2, 6, 1, 3])
    expect(res.placements).toEqual([
      { value: 4, col: 0 },
      { value: 2, col: 1 },
      { value: 6, col: 2 },
      { value: 1, col: 3 },
      { value: 3, col: 4 },
    ])
    expect(res.unplaced).toEqual([])
    expect(s.board[9]).toEqual([4, 2, 6, 1, 3])
  })

  it('列数を超えると巡回が折り返す (index % cols)', () => {
    const s = emptyState()
    const res = dropGarbageValues(s, [1, 1, 1, 1, 1, 2])
    expect(res.placedValues).toEqual([1, 1, 1, 1, 1, 2])
    // 6 個目 (index 5) は列 0 のスタック上 (row 8) へ。
    expect(s.board[8][0]).toBe(2)
    expect(s.board[9][0]).toBe(1)
  })

  it('既存スタックの最上部の 1 つ上へ着地する', () => {
    const s = emptyState()
    s.board[9][2] = 5
    s.board[8][2] = 5
    const res = dropGarbageValues(s, [1, 1, 3])
    expect(res.placedValues).toEqual([1, 1, 3])
    expect(s.board[7][2]).toBe(3)
    expect(s.board[9][0]).toBe(1)
  })
})

describe('dropGarbageValues の配置不能 (#75)', () => {
  it('満杯列 (row 0 占有) の値は unplaced へ順序を保って残り、盤面は変わらない', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][1] = 2
    const before = structuredClone(s.board)
    const res = dropGarbageValues(s, [4, 5, 6])
    // index 1 (値 5) は満杯の列 1 担当のため配置できない。
    expect(res.placedValues).toEqual([4, 6])
    // 配置できなかった値は placements に現れず、後続の列も巡回通り。
    expect(res.placements).toEqual([
      { value: 4, col: 0 },
      { value: 6, col: 2 },
    ])
    expect(res.unplaced).toEqual([5])
    expect(s.board[9][0]).toBe(4)
    expect(s.board[9][2]).toBe(6)
    for (let r = 0; r < 10; r++) expect(s.board[r][1]).toBe(before[r][1])
  })

  it('自列にはみ出しセルがある列は満杯扱いで配置しない', () => {
    const s = emptyState()
    s.overflowCells = [{ value: 3, col: 0, row: -1 }]
    const res = dropGarbageValues(s, [4, 2])
    expect(res.unplaced).toEqual([4])
    expect(res.placedValues).toEqual([2])
    expect(res.placements).toEqual([{ value: 2, col: 1 }])
    expect(s.board[9][0]).toBeNull()
    expect(s.board[9][1]).toBe(2)
  })

  it('レビュー round 3 のシナリオ: 列 0 満杯で [6,3,4] は 3@列1 / 4@列2 と配置され 6 が残る', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][0] = 2
    const res = dropGarbageValues(s, [6, 3, 4])
    expect(res.placements).toEqual([
      { value: 3, col: 1 },
      { value: 4, col: 2 },
    ])
    expect(res.unplaced).toEqual([6])
    expect(s.board[9][1]).toBe(3)
    expect(s.board[9][2]).toBe(4)
  })
})

describe('placeGarbageValueAtColumn (列指定の単体配置)', () => {
  it('指定列のスタック最上部の 1 つ上へ着地し、巡回でない列にも置ける', () => {
    const s = emptyState()
    s.board[9][3] = 5
    expect(placeGarbageValueAtColumn(s, 2, 3)).toBe(true)
    expect(s.board[8][3]).toBe(2)
    // 空列は最下段。
    expect(placeGarbageValueAtColumn(s, 6, 0)).toBe(true)
    expect(s.board[9][0]).toBe(6)
  })

  it('満杯列・はみ出し列には配置せず false を返し盤面不変', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][1] = 2
    s.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const before = structuredClone(s.board)
    expect(placeGarbageValueAtColumn(s, 4, 1)).toBe(false)
    expect(placeGarbageValueAtColumn(s, 4, 2)).toBe(false)
    expect(s.board).toEqual(before)
  })

  it('全列が満杯なら全て unplaced で盤面不変', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) for (let c = 0; c < 5; c++) s.board[r][c] = 1
    const before = structuredClone(s.board)
    const res = dropGarbageValues(s, [3, 4])
    expect(res.placedValues).toEqual([])
    expect(res.unplaced).toEqual([3, 4])
    expect(s.board).toEqual(before)
  })
})

describe('PlayerBoard の保留お邪魔 settle との等価性 (#76)', () => {
  it('実プレイの settle 結果は dropGarbageValues を clone に適用した結果と一致する', async () => {
    // 期待値側: ロック後の盤面 clone へ純粋関数で落とす。
    const expected = emptyState()
    expected.board[9][4] = 6 // ロックされるピース (col 4、最下段)
    const dropped = dropGarbageValues(expected, [2, 4])
    expect(dropped.placedValues).toEqual([2, 4])

    // 実プレイ側: 保留お邪魔 2 個 (rng 固定で値 [2, 4]) を受けてから
    // col 4 へハードドロップすると、ターン境界で settle が走る。
    const values = [2, 4]
    let rngCalls = 0
    const board = new PlayerBoard({}, null, {
      rng: () => {
        const v = values[rngCalls]
        rngCalls++
        return (v - 1) / 6 + 0.01
      },
      chainStepDelayMs: 0,
    })
    const state = emptyState()
    state.fallingBlock = {
      value: 6,
      col: 4,
      row: -2,
      velocity: 0,
      cells: [{ value: 6, dCol: 0, dRow: 0 }],
    }
    state.nextBlocks = [
      { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
    ]
    board.initWithState(state)
    board.garbageReceived(2)
    board.tryHardDrop()
    await new Promise(r => setTimeout(r, 100))

    expect(state.board).toEqual(expected.board)
    board.destroy()
  })
})
