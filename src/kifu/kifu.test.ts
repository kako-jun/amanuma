/**
 * 棋譜モジュールのテスト (Issue #168)。
 *
 * - YAML 往復 (record → YAML → parse → deep-equal)
 * - 不正 YAML の拒否 (KifuParseError)
 * - Markdown レンダリングの要点
 * - リプレイ: 手構築した対戦を再シミュレーションし、記録した結果と
 *   一致すること (決定性の検証)
 */
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'
import { findLandingRow, lockFallingBlock } from '../game/board'
import { runChain, settleAfterLock } from '../game/ChainRunner'
import { encodeBoardRows } from './boardCodec'
import { KifuRecorder } from './recorder'
import { renderKifuMarkdown } from './markdown'
import { simulateKifu, verifyKifu } from './replay'
import { KifuParseError, parseKifuYaml, serializeKifuYaml } from './yaml'
import type { KifuRecord } from './types'

function sampleRecord(): KifuRecord {
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt: '2026-12-12T01:30:00.000Z',
    mode: 'scoreAttack',
    difficulty: 'normal',
    versus: true,
    cols: 5,
    rows: 10,
    initialBoards: [
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '34...',
      ],
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '...56',
      ],
    ],
    pieces: [
      [
        { shape: 'single', cells: [[3, 0, 0]] },
        {
          shape: 'domino',
          cells: [
            [6, 0, 0],
            [1, 1, 0],
          ],
        },
      ],
      [{ shape: 'single', cells: [[2, 0, 0]] }],
    ],
    moves: [
      {
        player: 0,
        piece: 0,
        col: 2,
        cells: [[3, 0, 0]],
        cleared: 2,
        chains: 1,
        score: 70,
        garbageSent: 0,
        garbageDropped: [],
      },
      {
        player: 1,
        piece: 0,
        col: 0,
        cells: [[2, 0, 0]],
        cleared: 0,
        chains: 0,
        score: 0,
        garbageSent: 0,
        garbageDropped: [4],
      },
    ],
    result: { kind: 'win', winner: 0, scores: [70, 0], elapsedMs: 45230 },
    finalBoards: [
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
      ],
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '4..56',
      ],
    ],
  }
}

describe('棋譜 YAML', () => {
  it('往復で deep-equal になる', () => {
    const record = sampleRecord()
    const parsed = parseKifuYaml(serializeKifuYaml(record))
    expect(parsed).toEqual(record)
  })

  it('空の着手・空のピースリストでも往復できる', () => {
    const record = sampleRecord()
    record.moves = []
    record.pieces = [[], []]
    const parsed = parseKifuYaml(serializeKifuYaml(record))
    expect(parsed).toEqual(record)
  })

  it('バージョン違いを拒否する', () => {
    const yaml = serializeKifuYaml(sampleRecord()).replace(
      'version: 1',
      'version: 2'
    )
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  })

  it('壊れた入力を拒否する', () => {
    expect(() => parseKifuYaml('')).toThrow(KifuParseError)
    expect(() => parseKifuYaml('format: amanuma-kifu\n')).toThrow(
      KifuParseError
    )
    expect(() =>
      parseKifuYaml(serializeKifuYaml(sampleRecord()).replace('34...', '34..'))
    ).toThrow(KifuParseError)
    expect(() =>
      parseKifuYaml(
        serializeKifuYaml(sampleRecord()).replace('cleared: 2', 'cleared: x')
      )
    ).toThrow(KifuParseError)
  })
})

describe('棋譜 Markdown', () => {
  it('見出し・着手・最終盤面を含む', () => {
    const md = renderKifuMarkdown(sampleRecord())
    expect(md).toContain('# アマヌマ棋譜')
    expect(md).toContain('スコアアタック')
    expect(md).toContain('P1 の勝ち')
    expect(md).toContain('初期盤面 (P1)')
    expect(md).toContain('最終盤面 (P2)')
    expect(md).toContain('2個消去 / 1連鎖 / +70点')
  })
})

describe('棋譜リプレイ', () => {
  it('実プレイと同じ純粋関数の列で作った対戦を正確に再現する', async () => {
    // 実プレイ相当の手順で局面を進め、その観測から棋譜を組み立てる。
    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: null,
      nextBlocks: [],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[9][0] = 3

    const recorder = new KifuRecorder()
    recorder.startGame({
      mode: 'scoreAttack',
      difficulty: 'easy',
      versus: false,
      cols: 5,
      rows: 10,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-12T01:30:00.000Z',
    })
    recorder.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })

    // 1 手目: 3 を 2 列目に置く (3+4 は消えず、3 は残る)。
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    const landing = findLandingRow(state)!
    state.fallingBlock.row = landing
    recorder.recordLock(0, 2, [{ value: 3, dCol: 0, dRow: 0 }], state.score)
    const locked = lockFallingBlock(state)!
    await settleAfterLock(state, locked, { gravityStepDelayMs: 0 })
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) =>
        recorder.recordChainStep(0, positions.size, level),
    })
    recorder.recordSpawn(0, { shape: 'single', cells: [[4, 0, 0]] })

    // 2 手目: 4 を 2 列目に置くと 3+4=7 で消える。
    state.fallingBlock = {
      value: 4,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    const landing2 = findLandingRow(state)!
    state.fallingBlock.row = landing2
    recorder.recordLock(0, 2, [{ value: 4, dCol: 0, dRow: 0 }], state.score)
    const locked2 = lockFallingBlock(state)!
    await settleAfterLock(state, locked2, { gravityStepDelayMs: 0 })
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) =>
        recorder.recordChainStep(0, positions.size, level),
    })

    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [state.score],
        elapsedMs: 1000,
      },
      [encodeBoardRows(state)]
    )

    expect(record.moves).toHaveLength(2)
    expect(record.moves[1].cleared).toBe(2)
    expect(record.moves[1].score).toBeGreaterThan(0)

    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)

    const sim = await simulateKifu(record)
    expect(sim.snapshots).toHaveLength(2)
    expect(encodeBoardRows(sim.finalStates[0])).toEqual(record.finalBoards[0])
  })

  it('記録を改竄すると検証で不一致になる', async () => {
    const record = sampleRecord()
    record.moves[0].score = 9999
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(false)
    expect(verification.mismatches.some(m => m.field === 'score')).toBe(true)
  })
})
