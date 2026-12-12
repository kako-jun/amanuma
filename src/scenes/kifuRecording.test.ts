/**
 * 棋譜記録の統合テスト (Issue #168)。
 *
 * 実物の PlayerBoard のロック経路 (ハードドロップ → settle → 連鎖) を
 * 通して観測コールバックが KifuRecorder に集まり、その棋譜が
 * リプレイ検証を通ることを確認する。
 */
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'
import { PlayerBoard } from './PlayerBoard'
import { KifuRecorder, queuedPieceToKifu } from '../kifu/recorder'
import { encodeBoardRows } from '../kifu/boardCodec'
import { verifyKifu } from '../kifu/replay'
import { parseKifuYaml, serializeKifuYaml } from '../kifu/yaml'
import { gameDifficultyOf, gameModeOf } from '../game/mode'

function wait(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

describe('棋譜記録 (PlayerBoard 観測フック経由)', () => {
  it('ハードドロップの消去が記録され、リプレイ検証を通る', async () => {
    const recorder = new KifuRecorder()
    const board = new PlayerBoard(
      {
        onChain: (cleared, level) =>
          recorder.recordChainStep(0, cleared, level),
        onPieceLocked: (cells, col) =>
          recorder.recordLock(0, col, cells, board.getState()?.score ?? 0),
        onPieceSpawned: piece => {
          recorder.closePending(0, board.getState()?.score ?? 0)
          recorder.recordSpawn(0, queuedPieceToKifu(piece))
        },
        onGarbageDropped: values => recorder.recordGarbageDropped(0, values),
      },
      null,
      { chainStepDelayMs: 0 }
    )

    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: {
        value: 4,
        col: 1,
        row: -2,
        velocity: 0,
        cells: [{ value: 4, dCol: 0, dRow: 0 }],
      },
      nextBlocks: [
        { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
        { shape: 'single', cells: [{ value: 2, dCol: 0, dRow: 0 }] },
      ],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[9][0] = 3

    recorder.startGame({
      mode: gameModeOf(state),
      difficulty: gameDifficultyOf(state),
      versus: false,
      cols: state.cols,
      rows: state.rows,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-12T01:30:00.000Z',
    })
    board.initWithState(state)

    // 4 を 1 列目へハードドロップ: 最下段で 3+4=7 となり 2 個消える。
    board.tryHardDrop()
    await wait(100)

    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 100,
      },
      [encodeBoardRows(finalState)]
    )

    expect(record.moves).toHaveLength(1)
    expect(record.moves[0].col).toBe(1)
    expect(record.moves[0].cleared).toBe(2)
    expect(record.moves[0].chains).toBe(1)
    expect(record.moves[0].score).toBe(finalState.score)
    expect(record.pieces[0].length).toBeGreaterThanOrEqual(2)

    // YAML 往復とリプレイ検証の両方を通る。
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)

    board.destroy()
  })
})
