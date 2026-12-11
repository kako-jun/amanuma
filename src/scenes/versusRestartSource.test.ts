/**
 * createVersusRestartSource のユニットテスト (Issue #87 レビュー S3)。
 *
 * main.ts の startVersus に閉じていた対戦リスタート供給源の build を
 * ファクトリに切り出したため、その契約をここで固定する:
 * - build は buildOne を 2 回呼ぶ
 * - 返る 2 つの state は buildOne が返した別々の参照である
 * - 片方でも失敗したら null を返し、失敗分だけエラーをログする
 * - 両方失敗したら null を返し、エラーを 2 回ログする
 */
import { describe, expect, it, vi } from 'vitest'
import { createVersusRestartSource } from './versusRestartSource'
import { createInitialGameState, type GameState } from '../types/GameState'

function okState(): { ok: true; state: GameState } {
  return { ok: true, state: createInitialGameState() }
}

describe('createVersusRestartSource (Issue #87 S3)', () => {
  it('build は buildOne を 2 回呼び、2 つの独立した state を返す', () => {
    const buildOne = vi.fn(() => okState())
    const source = createVersusRestartSource(buildOne, vi.fn())

    const result = source.build()

    expect(buildOne).toHaveBeenCalledTimes(2)
    expect(result).not.toBeNull()
    expect(result!.p1State).not.toBe(result!.p2State)
    expect(result!.p1State.board).not.toBe(result!.p2State.board)
    // buildOne が返した state がそのまま (複製・加工なしで) 渡る。
    expect(result!.p1State).toBe(buildOne.mock.results[0].value.state)
    expect(result!.p2State).toBe(buildOne.mock.results[1].value.state)
  })

  it('2 回目の build が失敗したら null を返し、エラーを 1 回ログする', () => {
    const buildOne = vi
      .fn()
      .mockReturnValueOnce(okState())
      .mockReturnValueOnce({ ok: false, error: 'second failed' })
    const logError = vi.fn()
    const source = createVersusRestartSource(buildOne, logError)

    expect(source.build()).toBeNull()
    expect(buildOne).toHaveBeenCalledTimes(2)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('second failed')
  })

  it('1 回目の build が失敗しても 2 回目まで呼び、null を返してエラーを 1 回ログする', () => {
    const buildOne = vi
      .fn()
      .mockReturnValueOnce({ ok: false, error: 'first failed' })
      .mockReturnValueOnce(okState())
    const logError = vi.fn()
    const source = createVersusRestartSource(buildOne, logError)

    expect(source.build()).toBeNull()
    expect(buildOne).toHaveBeenCalledTimes(2)
    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('first failed')
  })

  it('両方の build が失敗したら null を返し、エラーを 2 回ログする', () => {
    const buildOne = vi
      .fn()
      .mockReturnValueOnce({ ok: false, error: 'first failed' })
      .mockReturnValueOnce({ ok: false, error: 'second failed' })
    const logError = vi.fn()
    const source = createVersusRestartSource(buildOne, logError)

    expect(source.build()).toBeNull()
    expect(buildOne).toHaveBeenCalledTimes(2)
    expect(logError).toHaveBeenCalledTimes(2)
    expect(logError).toHaveBeenNthCalledWith(1, 'first failed')
    expect(logError).toHaveBeenNthCalledWith(2, 'second failed')
  })
})

describe('createVersusRestartSource のラン設定 (TD108-SER-08, Issue #108)', () => {
  it('TD108-SER-08 (対戦版): 両盤面ともラン設定を持ち、参照を共有しない', () => {
    const buildOne = (): { ok: true; state: GameState } => {
      const state = createInitialGameState()
      state.mode = 'timeAttack'
      state.difficulty = 'hard'
      state.elapsedMs = 0
      state.score = 0
      return { ok: true, state }
    }
    const source = createVersusRestartSource(buildOne, vi.fn())
    const result = source.build()
    expect(result).not.toBeNull()
    if (!result) return
    for (const s of [result.p1State, result.p2State]) {
      expect(s.mode).toBe('timeAttack')
      expect(s.difficulty).toBe('hard')
      expect(s.elapsedMs).toBe(0)
      expect(s.score).toBe(0)
    }
    expect(result.p1State).not.toBe(result.p2State)
    expect(result.p1State.board).not.toBe(result.p2State.board)
    result.p1State.board[0][0] = 7
    expect(result.p2State.board[0][0]).toBeNull()
  })
})
