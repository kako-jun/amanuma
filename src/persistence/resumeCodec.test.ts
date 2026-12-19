/**
 * resumeCodec の単体テスト (Issue #372、基本分)。
 *
 * テスト設計書 (A: 往復 / B: 不正ペイロード棄却 / H: 早送り正確性 /
 * I: カーソル復元) の土台を固定する。網羅分の本格実装は別担当。
 */
import { describe, expect, it } from 'vitest'
import {
  RESUME_FORMAT_VERSION,
  RESUME_MAX_CURSOR,
  deserializeResumeSave,
  serializeResumeSave,
  type ResumeSave,
} from './resumeCodec'
import { serializeGameState } from './gameStateCodec'
import { createInitialGameState, type GameState } from '../types/GameState'
import { KifuRecorder } from '../kifu/recorder'
import type { ProblemDefinition } from '../types/Problem'
import { createGarbageRng, createPieceSource } from '../game/problem'
import { createBattleSharedStreams } from '../game/sharedSequence'

function makeState(overrides: Partial<GameState> = {}): GameState {
  return { ...createInitialGameState(), status: 'playing', ...overrides }
}

/** 記録途中の棋譜スナップショット (single)。 */
function makeKifu(battle = false) {
  const rec = new KifuRecorder()
  const rows = Array.from({ length: 10 }, () => '.....')
  rec.startGame({
    mode: 'scoreAttack',
    difficulty: 'easy',
    battle,
    cols: 5,
    rows: 10,
    initialBoards: battle ? [rows, rows] : [rows],
    playedAt: '2026-12-20T00:00:00.000Z',
  })
  rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
  rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
  return rec.snapshot()
}

const PROBLEM: ProblemDefinition = {
  version: 1,
  id: 'resume-test',
  cols: 5,
  rows: 10,
  seed: 'resume-seed',
  dealt: [
    { shape: 'single', values: [7] },
    { shape: 'domino', values: [1, 2] },
  ],
  goal: { type: 'make777' },
}

function makeProblemSingle(): ResumeSave {
  return {
    kind: 'problemSingle',
    state: makeState(),
    problem: PROBLEM,
    sources: { pieceCalls: 5, garbageDraws: 3 },
    kifu: makeKifu(),
    lockedMoves: [{ cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
    pendingSevenRunKeys: ['1,2,3', '4,5,6'],
  }
}

describe('resumeCodec 往復 (Issue #372)', () => {
  it('A-01: single が deep-equal で往復する', () => {
    const save: ResumeSave = {
      kind: 'single',
      state: makeState({ score: 120 }),
      kifu: makeKifu(),
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
  })

  it('A-02: problemSingle (sources / lockedMoves / pendingSevenRunKeys) が往復する', () => {
    const save = makeProblemSingle()
    expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
  })

  it('A-03: battle (p1/p2 取り違えなし・matchSeed・4 カーソル) が往復する', () => {
    const save: ResumeSave = {
      kind: 'battle',
      p1: makeState({ score: 10 }),
      p2: makeState({ score: 99, elapsedMs: 1234 }),
      matchSeed: 4294967295,
      cursors: { p1Piece: 100000, p2Piece: 0, p1Garbage: 7, p2Garbage: 8 },
      kifu: makeKifu(true),
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
  })

  it('A-04: problemBattle が garbageEnabled 両値とプレイヤーごと sources を保持する', () => {
    for (const garbageEnabled of [true, false]) {
      const save: ResumeSave = {
        kind: 'problemBattle',
        p1: makeState(),
        p2: makeState({ score: 5 }),
        problem: PROBLEM,
        sources: {
          p1: { pieceCalls: 2, garbageDraws: 0 },
          p2: { pieceCalls: 9, garbageDraws: 4 },
        },
        garbageEnabled,
        kifu: makeKifu(true),
        lockedMoves: { p1: [], p2: [] },
        pendingSevenRunKeys: { p1: [], p2: ['0,1,2'] },
      }
      expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
    }
  })

  it('A-05: エンベロープは { v: 1, save } で URL セーフ文字列', () => {
    const out = serializeResumeSave(makeProblemSingle())
    expect(out).not.toMatch(/[{}"\s]/)
    const parsed = JSON.parse(decodeURIComponent(out)) as {
      v: number
      save: { kind: string }
    }
    expect(parsed.v).toBe(RESUME_FORMAT_VERSION)
    expect(parsed.save.kind).toBe('problemSingle')
  })

  it('A-07: pendingSevenRunKeys の重複は集合として排除される', () => {
    const save = makeProblemSingle()
    if (save.kind !== 'problemSingle') throw new Error('unreachable')
    save.pendingSevenRunKeys = ['1,2,3', '1,2,3', '4,5,6']
    const restored = deserializeResumeSave(serializeResumeSave(save))
    if (restored?.kind !== 'problemSingle') throw new Error('expected save')
    expect(new Set(restored.pendingSevenRunKeys)).toEqual(
      new Set(['1,2,3', '4,5,6'])
    )
  })
})

describe('resumeCodec 不正ペイロードの棄却 (Issue #372)', () => {
  const roundtripRaw = (mutate: (env: Record<string, unknown>) => void) => {
    const env = JSON.parse(
      decodeURIComponent(serializeResumeSave(makeProblemSingle()))
    ) as Record<string, unknown>
    mutate(env)
    return encodeURIComponent(JSON.stringify(env))
  }

  it('B-01: 空文字列・非 JSON・非オブジェクトは null', () => {
    expect(deserializeResumeSave('')).toBeNull()
    expect(deserializeResumeSave('not-a-valid-payload')).toBeNull()
    expect(deserializeResumeSave(encodeURIComponent('42'))).toBeNull()
    expect(deserializeResumeSave(encodeURIComponent('[1,2]'))).toBeNull()
  })

  it('B-02: v が 1 以外 (欠落 / 2 / 文字列) は null', () => {
    expect(deserializeResumeSave(roundtripRaw(env => (env.v = 2)))).toBeNull()
    expect(deserializeResumeSave(roundtripRaw(env => (env.v = '1')))).toBeNull()
    expect(deserializeResumeSave(roundtripRaw(env => delete env.v))).toBeNull()
  })

  it('B-03: 未知の kind は null', () => {
    expect(
      deserializeResumeSave(
        roundtripRaw(env => {
          ;(env.save as Record<string, unknown>).kind = 'unknown'
        })
      )
    ).toBeNull()
  })

  it('B-06: 終端 state を含む save は null', () => {
    const save: ResumeSave = {
      kind: 'single',
      state: makeState({ status: 'gameover' }),
      kifu: makeKifu(),
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('旧形式 (GameState エンベロープ) は resume として受理されない', () => {
    expect(deserializeResumeSave(serializeGameState(makeState()))).toBeNull()
  })

  it('B-09/B-10: カーソルが負数・非整数・上限超過なら null、上限ちょうどは受理', () => {
    const battle = (p1Piece: number): ResumeSave => ({
      kind: 'battle',
      p1: makeState(),
      p2: makeState(),
      matchSeed: 1,
      cursors: { p1Piece, p2Piece: 0, p1Garbage: 0, p2Garbage: 0 },
      kifu: makeKifu(true),
    })
    expect(deserializeResumeSave(serializeResumeSave(battle(-1)))).toBeNull()
    expect(deserializeResumeSave(serializeResumeSave(battle(1.5)))).toBeNull()
    expect(
      deserializeResumeSave(serializeResumeSave(battle(RESUME_MAX_CURSOR + 1)))
    ).toBeNull()
    expect(
      deserializeResumeSave(serializeResumeSave(battle(RESUME_MAX_CURSOR)))
    ).not.toBeNull()
  })

  it('B-08: problem と state の寸法が食い違うと null', () => {
    const save = makeProblemSingle()
    if (save.kind !== 'problemSingle') throw new Error('unreachable')
    save.problem = { ...PROBLEM, cols: 6 }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('B-12: 棋譜スナップショットの battle フラグとプレイヤー数が食い違うと null', () => {
    const save: ResumeSave = {
      kind: 'single',
      state: makeState(),
      kifu: makeKifu(true),
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('B-13: lockedMoves の col が盤面外なら null', () => {
    const save = makeProblemSingle()
    if (save.kind !== 'problemSingle') throw new Error('unreachable')
    save.lockedMoves = [
      { cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 99, row: 9 },
    ]
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })
})

describe('問題ソースの早送り一致 (Issue #372)', () => {
  it('H-01/H-02: pieceCalls だけ早送りしたソースの以後列が未中断列と一致する', () => {
    const uninterrupted = createPieceSource(PROBLEM)
    const all = Array.from({ length: 20 }, () => uninterrupted())
    const restored = createPieceSource(PROBLEM)
    for (let i = 0; i < 5; i++) restored()
    const after = Array.from({ length: 15 }, () => restored())
    expect(after).toEqual(all.slice(5))
  })

  it('H-04: garbageDraws だけ進めた RNG の以後列が未中断 RNG と一致する', () => {
    const uninterrupted = createGarbageRng(PROBLEM.seed)
    const all = Array.from({ length: 20 }, () => uninterrupted())
    const restored = createGarbageRng(PROBLEM.seed)
    for (let i = 0; i < 7; i++) restored()
    const after = Array.from({ length: 13 }, () => restored())
    expect(after).toEqual(all.slice(7))
  })
})

describe('共有ストリームのカーソル復元 (Issue #372)', () => {
  it('I: reset + advance で未中断消費者の位置と一致し、cursor() が描画回数を返す', () => {
    const streams = createBattleSharedStreams(12345)
    const piece = streams.piece.createTrackedConsumer()
    const garbage = streams.garbage.createTrackedConsumer()
    const pieceAll = Array.from({ length: 14 }, () => piece.draw())
    // 13 個目まで引いた状態を「保存時点」とする。
    expect(piece.cursor()).toBe(14)
    for (let i = 0; i < 4; i++) garbage.draw()
    expect(garbage.cursor()).toBe(4)
    const garbageNext = garbage.draw()

    const restored = createBattleSharedStreams(12345)
    const rPiece = restored.piece.createTrackedConsumer()
    const rGarbage = restored.garbage.createTrackedConsumer()
    rPiece.advance(14)
    rGarbage.advance(4)
    expect(rPiece.cursor()).toBe(14)
    // 復元後の次 draw は未中断列の続きと一致する。
    const fresh = createBattleSharedStreams(12345)
    const fPiece = fresh.piece.createTrackedConsumer()
    const freshAll = Array.from({ length: 15 }, () => fPiece.draw())
    expect(pieceAll).toEqual(freshAll.slice(0, 14))
    expect(rPiece.draw()).toBe(freshAll[14])
    expect(rGarbage.draw()).toBe(garbageNext)
  })
})
