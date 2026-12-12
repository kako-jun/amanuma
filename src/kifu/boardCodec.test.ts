/**
 * 盤面コーデック (boardCodec) の直接テスト (Issue #168、観点 #57〜#61)。
 */
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard, createInitialGameState } from '../types/GameState'
import {
  createStateFromBoardRows,
  decodeBoardRows,
  encodeBoardRows,
} from './boardCodec'

function stateWith(
  fill: (s: GameState) => void,
  rows = 10,
  cols = 5
): GameState {
  const s = createInitialGameState()
  s.rows = rows
  s.cols = cols
  s.board = createEmptyBoard(rows, cols)
  fill(s)
  return s
}

describe('boardCodec 往復 (#57)', () => {
  it('空盤面が往復する', () => {
    const s = stateWith(() => {})
    const lines = encodeBoardRows(s)
    expect(lines).toHaveLength(10)
    const { board, overflowCells } = decodeBoardRows(lines, 5, 10)
    expect(board).toEqual(s.board)
    expect(overflowCells).toEqual([])
  })

  it('全セルが埋まった盤面が往復する', () => {
    const s = stateWith(st => {
      for (let r = 0; r < 10; r++)
        for (let c = 0; c < 5; c++)
          st.board[r][c] = (((r * 5 + c) % 7) + 1) as never
    })
    const { board, overflowCells } = decodeBoardRows(encodeBoardRows(s), 5, 10)
    expect(board).toEqual(s.board)
    expect(overflowCells).toEqual([])
  })

  it('1〜7 の全値を含む盤面が往復する', () => {
    const s = stateWith(st => {
      st.board[9] = [1, 2, 3, 4, 5]
      st.board[8] = [6, 7, 1, null, null]
    })
    const lines = encodeBoardRows(s)
    expect(lines[9]).toBe('12345')
    expect(lines[8]).toBe('671..')
    const { board } = decodeBoardRows(lines, 5, 10)
    expect(board).toEqual(s.board)
  })

  it('はみ出しを含む盤面が往復する', () => {
    const s = stateWith(st => {
      st.board[0][0] = 3
      st.overflowCells = [{ value: 5, col: 2, row: -1 }]
    })
    const { board, overflowCells } = decodeBoardRows(encodeBoardRows(s), 5, 10)
    expect(board).toEqual(s.board)
    expect(overflowCells).toEqual([{ value: 5, col: 2, row: -1 }])
  })
})

describe('boardCodec はみ出しエンコード (#58)', () => {
  it('row -1 のみのはみ出しは 1 行前置される', () => {
    const s = stateWith(st => {
      st.overflowCells = [{ value: 4, col: 1, row: -1 }]
    })
    const lines = encodeBoardRows(s)
    expect(lines).toHaveLength(11)
    expect(lines[0]).toBe('.4...')
    expect(lines[1]).toBe('.....')
  })

  it('row -2..-1 のはみ出しは 2 行前置され、最上段が先頭', () => {
    const s = stateWith(st => {
      st.overflowCells = [
        { value: 1, col: 0, row: -1 },
        { value: 2, col: 4, row: -2 },
      ]
    })
    const lines = encodeBoardRows(s)
    expect(lines).toHaveLength(12)
    expect(lines[0]).toBe('....2')
    expect(lines[1]).toBe('1....')
  })

  it('同じはみ出し行に複数セルが並ぶ', () => {
    const s = stateWith(st => {
      st.overflowCells = [
        { value: 3, col: 0, row: -1 },
        { value: 6, col: 3, row: -1 },
      ]
    })
    expect(encodeBoardRows(s)[0]).toBe('3..6.')
  })

  it('疎なはみ出し行 (1 セルだけ) でも行が作られる', () => {
    const s = stateWith(st => {
      st.overflowCells = [{ value: 7, col: 4, row: -2 }]
    })
    const lines = encodeBoardRows(s)
    expect(lines[0]).toBe('....7')
    expect(lines[1]).toBe('.....')
  })

  it('エンコードは state を mutate しない', () => {
    const s = stateWith(st => {
      st.board[9][0] = 2
      st.overflowCells = [{ value: 5, col: 2, row: -1 }]
    })
    const before = structuredClone(s)
    encodeBoardRows(s)
    expect(s).toEqual(before)
  })
})

describe('boardCodec はみ出しデコード順序 (#59)', () => {
  it('先頭の余分な行が rows -extra..-1 に対応する', () => {
    const lines = [
      '....2',
      '1....',
      ...Array.from({ length: 10 }, () => '.....'),
    ]
    const { overflowCells } = decodeBoardRows(lines, 5, 10)
    expect(overflowCells).toContainEqual({ value: 2, col: 4, row: -2 })
    expect(overflowCells).toContainEqual({ value: 1, col: 0, row: -1 })
    expect(overflowCells).toHaveLength(2)
  })

  it('余分が 1 行なら row -1 になる', () => {
    const lines = ['..5..', ...Array.from({ length: 10 }, () => '.....')]
    const { overflowCells } = decodeBoardRows(lines, 5, 10)
    expect(overflowCells).toEqual([{ value: 5, col: 2, row: -1 }])
  })
})

describe('boardCodec デコードエラー (#60)', () => {
  // 実装は汎用の Error を throw する (KifuParseError ではない) ことを固定する。
  it('行数不足は throw する', () => {
    expect(() =>
      decodeBoardRows(
        Array.from({ length: 9 }, () => '.....'),
        5,
        10
      )
    ).toThrow(Error)
  })

  it('行の長さ違いは throw する', () => {
    const lines = Array.from({ length: 10 }, () => '.....')
    lines[3] = '....'
    expect(() => decodeBoardRows(lines, 5, 10)).toThrow(Error)
  })

  it.each(['0', '8', 'x'])('不正文字 %s は throw する', ch => {
    const lines = Array.from({ length: 10 }, () => '.....')
    lines[9] = `..${ch}..`
    expect(() => decodeBoardRows(lines, 5, 10)).toThrow(Error)
  })
})

describe('createStateFromBoardRows (#61)', () => {
  it('クリーンな初期 state を作る (はみ出しは overflowCells へ)', () => {
    const lines = ['..5..', ...Array.from({ length: 10 }, () => '.....')]
    lines[10] = '34...'
    const s = createStateFromBoardRows(lines, 5, 10, 'scoreAttack', 'hard')
    expect(s.score).toBe(0)
    expect(s.status).toBe('playing')
    expect(s.fallingBlock).toBeNull()
    expect(s.nextBlocks).toEqual([])
    expect(s.mode).toBe('scoreAttack')
    expect(s.difficulty).toBe('hard')
    expect(s.overflowCells).toEqual([{ value: 5, col: 2, row: -1 }])
    expect(s.board[9][0]).toBe(3)
    expect(s.board[9][1]).toBe(4)
    expect(s.chainCount).toBe(0)
    expect(s.elapsedMs).toBe(0)
  })
})
