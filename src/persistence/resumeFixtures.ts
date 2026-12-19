/**
 * レジューム保存テスト専用のフィクスチャ (Issue #372)。
 *
 * テスト設計書 §2 の共通フィクスチャ: 各 variant の最小の妥当な
 * `ResumeSave` を返すファクトリ。codec 単体テストとアダプタテストで
 * 共有する。本番コードからは import しない (テスト専用)。
 */
import { createInitialGameState, type GameState } from '../types/GameState'
import { KifuRecorder, type KifuRecorderSnapshot } from '../kifu/recorder'
import type { ProblemDefinition } from '../types/Problem'
import type { ResumeSave } from './resumeCodec'

/** 再開可能な通常局面 (status は resumable に固定)。 */
export function makeResumeState(overrides: Partial<GameState> = {}): GameState {
  return { ...createInitialGameState(), status: 'playing', ...overrides }
}

/** 記録途中の棋譜スナップショット (spawn + lock 済み)。 */
export function makeKifuSnapshot(battle = false): KifuRecorderSnapshot {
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
  if (battle) {
    rec.recordSpawn(1, { shape: 'single', cells: [[4, 0, 0]] })
    rec.recordLock(1, 1, 9, [{ value: 4, dCol: 0, dRow: 0 }], 0)
  }
  return rec.snapshot()
}

/** dealt・board・goal=scoreWithinMoves を含む完全形の問題フィクスチャ。 */
export const RESUME_TEST_PROBLEM: ProblemDefinition = {
  version: 1,
  id: 'resume-fixture',
  cols: 5,
  rows: 10,
  seed: 'resume-fixture-seed',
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
    '...77',
  ],
  dealt: [
    { shape: 'single', values: [7] },
    { shape: 'domino', values: [1, 2] },
    { shape: 'single', values: [3] },
  ],
  goal: { type: 'scoreWithinMoves', targetScore: 300, maxMoves: 10 },
}

export function makeSingleSave(
  overrides: Partial<GameState> = {}
): Extract<ResumeSave, { kind: 'single' }> {
  return {
    kind: 'single',
    state: makeResumeState(overrides),
    kifu: makeKifuSnapshot(false),
  }
}

export function makeProblemSingleSave(): Extract<
  ResumeSave,
  { kind: 'problemSingle' }
> {
  return {
    kind: 'problemSingle',
    state: makeResumeState(),
    problem: RESUME_TEST_PROBLEM,
    sources: { pieceCalls: 5, garbageDraws: 3 },
    kifu: makeKifuSnapshot(false),
    lockedMoves: [{ cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
    pendingSevenRunKeys: ['45,46,47'],
  }
}

export function makeBattleSave(): Extract<ResumeSave, { kind: 'battle' }> {
  return {
    kind: 'battle',
    p1: makeResumeState({ score: 10 }),
    p2: makeResumeState({ score: 99, elapsedMs: 1234 }),
    matchSeed: 123456789,
    cursors: { p1Piece: 11, p2Piece: 7, p1Garbage: 3, p2Garbage: 5 },
    kifu: makeKifuSnapshot(true),
  }
}

export function makeProblemBattleSave(
  garbageEnabled = true
): Extract<ResumeSave, { kind: 'problemBattle' }> {
  return {
    kind: 'problemBattle',
    p1: makeResumeState(),
    p2: makeResumeState({ score: 5 }),
    problem: RESUME_TEST_PROBLEM,
    sources: {
      p1: { pieceCalls: 2, garbageDraws: 0 },
      p2: { pieceCalls: 9, garbageDraws: 4 },
    },
    garbageEnabled,
    kifu: makeKifuSnapshot(true),
    lockedMoves: {
      p1: [{ cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
      p2: [],
    },
    pendingSevenRunKeys: { p1: [], p2: ['0,1,2'] },
  }
}
