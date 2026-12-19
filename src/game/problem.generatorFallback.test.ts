/**
 * 生成器の例外に対する安全網のテスト (Issue #361 レビュー should-2)。
 *
 * `generateStartBoard` を常に throw するモックへ差し替えた状態で、
 * `generateSeededBoard` が例外を伝播させず `buildFallbackSeededBoard`
 * の決定的盤面を返すこと、および `buildGameStateFromProblem` が
 * その盤面で { ok: true } を返すことを固定する。モックの影響範囲を
 * 本ファイルに閉じるため、専用ファイルに分ける。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('./startBoard', async importOriginal => {
  const actual = await importOriginal<typeof import('./startBoard')>()
  return {
    ...actual,
    generateStartBoard: () => {
      throw new Error('mocked generator failure')
    },
  }
})

import {
  buildFallbackSeededBoard,
  buildGameStateFromProblem,
  generateSeededBoard,
} from './problem'
import { findClearGroups } from './board'

describe('生成器が例外を投げた場合のフォールバック (Issue #361 should-2)', () => {
  it('P361-PRB-01 [REG]: generateSeededBoard は throw せずフォールバック盤面を決定的に返す', () => {
    const expected = buildFallbackSeededBoard(5, 10).map(r => r.join(''))
    const board = generateSeededBoard('any-seed')
    expect(board).toEqual(expected)
    // 決定的: 同じシードでも、別のシードでも (生成器が常に失敗する
    // 本モック下では) フォールバック盤面は同一。
    expect(generateSeededBoard('any-seed')).toEqual(expected)
    expect(generateSeededBoard('another-seed')).toEqual(expected)
    // 非標準サイズでもサイズに合ったフォールバックを返す。
    expect(generateSeededBoard('any-seed', 4, 8)).toEqual(
      buildFallbackSeededBoard(4, 8).map(r => r.join(''))
    )
  })

  it('P361-PRB-02 [REG]: buildGameStateFromProblem は生成器の例外でも ok を返し、盤面に既成グループが無い', () => {
    const built = buildGameStateFromProblem({
      version: 1,
      id: 'fallback-problem',
      cols: 5,
      rows: 10,
      seed: 'any-seed',
      goal: { type: 'make777' },
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(findClearGroups(built.value.state)).toEqual([])
  })
})
