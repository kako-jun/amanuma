/**
 * お題 → GameState 変換の Next キューテスト (Issue #68)。
 *
 * お題の `nextBlocks` から GameState の Next キュー (長さ 2) が
 * どう作られるかを固定する:
 * - 2 要素あればそのまま「次 (NEXT)」「その次 (ON DECK)」になる。
 * - 1 要素しかなければ 2 番目は `1` にフォールバックする。
 * - 省略時は [1, 1]。
 * - 3 要素以上あっても先頭 2 つだけが使われる。
 */
import { describe, expect, it } from 'vitest'
import { buildGameStateFromPuzzle } from './loadPuzzle'
import type { PuzzleDefinition } from '../types/Puzzle'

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
    if (result.ok) expect(result.state.nextBlocks).toEqual([3, 5])
  })

  it('I2: nextBlocks が 1 要素だけなら 2 番目は 1 にフォールバックする', () => {
    const result = buildGameStateFromPuzzle(makePuzzle({ nextBlocks: [4] }))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([4, 1])
  })

  it('I3: nextBlocks 省略時は [1, 1] になる', () => {
    const result = buildGameStateFromPuzzle(makePuzzle())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([1, 1])
  })

  it('I4: nextBlocks が 3 要素あっても先頭 2 つだけが使われる', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({ nextBlocks: [2, 6, 7] })
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.nextBlocks).toEqual([2, 6])
  })
})
