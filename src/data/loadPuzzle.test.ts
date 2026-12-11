/**
 * お題 → GameState 変換の Next キューテスト (Issue #68)。
 *
 * お題の `nextBlocks` から GameState の Next キュー (長さ 2) が
 * どう作られるかを固定する (Issue #110 で各値は 1 セルピースになる):
 * - 2 要素あればそのまま「次に落ちるブロック」「その次のブロック」になる。
 * - 1 要素しかなければ 2 番目は `1` にフォールバックする。
 * - 省略時は [1, 1]。
 * - 3 要素以上あっても先頭 2 つだけが使われる。
 */
import { describe, expect, it } from 'vitest'
import { buildGameStateFromPuzzle } from './loadPuzzle'
import type { PuzzleDefinition } from '../types/Puzzle'
import { singleCellPiece } from '../game/piece'

/** 最小の妥当なお題 (空盤面 5x10)。 */
function makePuzzle(overrides: Partial<PuzzleDefinition> = {}): PuzzleDefinition {
  return {
    id: 'test-puzzle',
    title: 'テストお題',
    cols: 5,
    rows: 10,
    board: Array.from({ length: 10 }, () => '.....'),
    ...overrides,
  }
}

describe('buildGameStateFromPuzzle の Next キュー (Issue #68)', () => {
  it('I1: nextBlocks が 2 要素あればそのままキューになる', () => {
    const result = buildGameStateFromPuzzle(makePuzzle({ nextBlocks: [3, 5] }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([
        singleCellPiece(3),
        singleCellPiece(5),
      ])
  })

  it('I2: nextBlocks が 1 要素だけなら 2 番目は 1 にフォールバックする', () => {
    const result = buildGameStateFromPuzzle(makePuzzle({ nextBlocks: [4] }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([
        singleCellPiece(4),
        singleCellPiece(1),
      ])
  })

  it('I3: nextBlocks 省略時は [1, 1] になる', () => {
    const result = buildGameStateFromPuzzle(makePuzzle())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([
        singleCellPiece(1),
        singleCellPiece(1),
      ])
  })

  it('I4: nextBlocks が 3 要素あっても先頭 2 つだけが使われる', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({ nextBlocks: [2, 6, 7] })
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([
        singleCellPiece(2),
        singleCellPiece(6),
      ])
  })
})

describe('buildGameStateFromPuzzle の state 独立性 (Issue #87)', () => {
  it('I5: 同じお題への 2 回の呼び出しは盤面配列を共有しない独立した state を返す', () => {
    const puzzle = makePuzzle({
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '12345',
      ],
      nextBlocks: [3, 5],
    })
    const a = buildGameStateFromPuzzle(puzzle)
    const b = buildGameStateFromPuzzle(puzzle)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return

    expect(a.state).not.toBe(b.state)
    expect(a.state.board).not.toBe(b.state.board)
    expect(a.state.board[9]).not.toBe(b.state.board[9])
    expect(a.state.nextBlocks).not.toBe(b.state.nextBlocks)
    expect(a.state.board).toEqual(b.state.board)

    // 片方への書き換えがもう片方に見えないこと。
    a.state.board[9][0] = 7
    a.state.nextBlocks[0] = singleCellPiece(7)
    expect(b.state.board[9][0]).toBe(1)
    expect(b.state.nextBlocks).toEqual([
      singleCellPiece(3),
      singleCellPiece(5),
    ])
  })
})
