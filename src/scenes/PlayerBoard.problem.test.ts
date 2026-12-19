/**
 * 問題挑戦 (Issue #169) の PlayerBoard 統合テスト。
 *
 * PlayerBoard.timeAttack.test.ts と同じハーネス流儀 (chainStepDelayMs=0 の
 * DI で連鎖を即時完了、ロックディレイは update の反復で消化)。
 * 盤面は原則 scoreAttack モードで用意する。タイムアタック自身のクリア
 * 条件 (Issue #148) と問題目標の優先関係はレビュー SHOULD-4 で確定した
 * (問題目標がある間は問題評価だけが終了判定者) ため、PB-13〜PB-15 で
 * timeAttack モード + 問題目標の相互作用も固定する。
 *
 * 固定する振る舞い:
 * - 目標 (make777 / clearTargets / scoreWithinMoves) の達成・失敗で
 *   status が確定し、onProblemEnd が正確に 1 回、棋譜互換の結果で呼ばれる。
 * - ロックしたピースが手数・手リスト (getMovesUsed / getLockedMoves) に
 *   記録され、initWithState でリセットされる。
 * - setSeededSources で差し替えた決定的ソースがスポーン補充とお邪魔値を担う。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'
import { countSevens } from '../game/board'
import { generatePiece, singleCellPiece } from '../game/piece'
import {
  buildGameStateFromProblem,
  createGarbageRng,
  problemFromPuzzle,
} from '../game/problem'
import { generateGarbageValue } from '../game/seededRng'
import type { ProblemAttemptOutcome, ProblemGoal } from '../types/Problem'
import type { PuzzleDefinition } from '../types/Puzzle'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** scoreAttack の空盤面 (問題目標だけを観測するための土台)。 */
function makeState(): GameState {
  const state = createInitialGameState()
  state.mode = 'scoreAttack'
  return state
}

/** 通常着地パス (ロックディレイ 500ms を update 反復で消化) で 1 手ロックする。 */
async function driveNormalLock(pb: PlayerBoard): Promise<void> {
  pb.update(ticker(16))
  for (let i = 0; i < 40; i++) pb.update(ticker(16))
  await wait(20)
}

describe('PlayerBoard の問題目標 (Issue #169)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function board(
    callbacks: { onProblemEnd?: (o: ProblemAttemptOutcome) => void } = {},
    rng: () => number = () => 0
  ): PlayerBoard {
    pb = new PlayerBoard(callbacks, null, { rng, chainStepDelayMs: 0 })
    return pb
  }

  it('P169-PB-01: make777 — 盤面の 77 の横に 7 を落としてロックすると cleared で成功終了する', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)

    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 1,
      score: state.score,
    })
    // 横 777 の消去スコア (Issue #166 の式: 777 特別消去の基本点 600、
    // 同時消し 1 グループ・連鎖 1 段で倍率はいずれも ×1)。
    expect(state.score).toBe(600)
  })

  it('P169-PB-02: make777 — 通常の合計 7 消去 (777 でない) では終わらず、次スポーンして続く', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][0] = 3
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)

    expect(state.score).toBe(80) // 2 セル・1 段の通常消去 (基本点 2² × 20、Issue #166)。
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('P169-PB-03: make777 — 連鎖 2 段目で初めて揃う 777 でもシーケンス確定時点で成功になる', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    // 1 段目: row8 の 3+4 が消え、重力で col2 の 7 が縦に揃う。2 段目で 777。
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 3
    state.board[8][3] = 4
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(30)

    expect(state.chainCount).toBe(2)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    // Issue #166 の式: 1 段目 80 (2 セル基本点) + 2 段目 1800
    // (777 基本点 600 × 連鎖倍率 3) = 1880。
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 1,
      score: 1880,
    })
  })

  it('P169-PB-04: setProblemGoal(null) で通常プレイに戻ると、777 消去でもランは終わらない', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })
    pb!.setProblemGoal(null)
    expect(pb!.getProblemGoal()).toBeNull()

    pb!.tryHardDrop()
    await wait(20)

    expect(state.score).toBe(600) // 777 消去自体は通常消去として起きる (基本点 600、Issue #166)。
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('P169-PB-05: clearTargets — 2 つの 7 を 1 つずつ消すと、最後の 1 つで成功。最初から 7 が無い盤面は成功しない', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    // col0 と col4 の最下部に縦ペアの 7 (各列 2 個)。
    state.board[8][0] = 7
    state.board[9][0] = 7
    state.board[8][4] = 7
    state.board[9][4] = 7
    state.fallingBlock = { value: 7, col: 0, row: 7, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'clearTargets' })

    // 1 手目: col0 の縦 777 が消えるが、col4 の 2 個が残るため継続。
    pb!.tryHardDrop()
    await wait(20)
    expect(countSevens(state)).toBe(2)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()

    // 2 手目: col4 の縦 777 が消えて 7 が 0 になり成功。
    state.fallingBlock = { value: 7, col: 4, row: 7, velocity: 0 }
    pb!.tryHardDrop()
    await wait(20)
    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 2,
      score: state.score,
    })

    // 別盤面: 最初から 7 が無い盤面では、消去が起きても成功しない。
    const onProblemEnd2 = vi.fn()
    const noSeven = makeState()
    noSeven.board[9][0] = 3
    noSeven.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    const pb2 = new PlayerBoard({ onProblemEnd: onProblemEnd2 }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    try {
      pb2.initWithState(noSeven)
      pb2.setProblemGoal({ type: 'clearTargets' })
      pb2.tryHardDrop()
      await wait(20)
      expect(noSeven.score).toBeGreaterThan(0)
      expect(noSeven.status).toBe('playing')
      expect(onProblemEnd2).not.toHaveBeenCalled()
    } finally {
      pb2.destroy()
    }
  })

  it('P169-PB-06: scoreWithinMoves (上限 2 手) — 2 手目で目標到達なら成功、未達なら gameover で失敗', async () => {
    const goal: ProblemGoal = {
      type: 'scoreWithinMoves',
      targetScore: 70,
      maxMoves: 2,
    }

    // 成功ケース: 1 手目は無得点、2 手目に 3+4 消去 (80 点、Issue #166 の式) で到達。
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][0] = 3
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal(goal)

    pb!.tryHardDrop()
    await wait(20)
    expect(pb!.getMovesUsed()).toBe(1)
    expect(state.score).toBe(0)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()

    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    pb!.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 2,
      score: 80,
    })

    // 失敗ケース: 2 手目も無得点のまま上限到達。
    const onProblemEnd2 = vi.fn()
    const failing = makeState()
    failing.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    const pb2 = new PlayerBoard({ onProblemEnd: onProblemEnd2 }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    try {
      pb2.initWithState(failing)
      pb2.setProblemGoal(goal)
      pb2.tryHardDrop()
      await wait(20)
      expect(failing.status).toBe('playing')
      failing.fallingBlock = { value: 1, col: 3, row: 9, velocity: 0 }
      pb2.tryHardDrop()
      await wait(20)
      expect(failing.status).toBe('gameover')
      expect(onProblemEnd2).toHaveBeenCalledTimes(1)
      expect(onProblemEnd2).toHaveBeenCalledWith({
        success: false,
        movesUsed: 2,
        score: 0,
      })
    } finally {
      pb2.destroy()
    }
  })

  it('P169-PB-07: 手の記録 — 通常ロックとハードドロップで手数と手リストが残り、返却値は防御コピー、initWithState でリセットされる', async () => {
    const state = makeState()
    state.fallingBlock = { value: 3, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)

    // 1 手目: 通常着地パス (ロックディレイ経由)。
    await driveNormalLock(pb!)
    expect(pb!.getMovesUsed()).toBe(1)
    expect(pb!.getLockedMoves()).toEqual([
      { cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 0, row: 9 },
    ])

    // 2 手目: スポーンされた単体 1 (初期キューの先頭) をハードドロップ。
    pb!.tryHardDrop()
    await wait(20)
    expect(pb!.getMovesUsed()).toBe(2)
    const moves = pb!.getLockedMoves()
    expect(moves).toHaveLength(2)
    expect(moves[1]).toEqual({
      cells: [{ value: 1, dCol: 0, dRow: 0 }],
      col: 2,
      row: 9,
    })

    // 返却値を書き換えても内部状態は変わらない。
    ;(moves[0].cells[0] as { value: number }).value = 99
    moves.push({ cells: [], col: 0, row: 0 })
    const again = pb!.getLockedMoves()
    expect(again).toHaveLength(2)
    expect(again[0].cells[0].value).toBe(3)

    // initWithState で手数・手リストはリセットされる。
    pb!.initWithState(makeState())
    expect(pb!.getMovesUsed()).toBe(0)
    expect(pb!.getLockedMoves()).toEqual([])
  })

  it('P169-PB-08: 整合性 — 2 手成功では onProblemEnd の movesUsed と getLockedMoves().length と state.score が一致する', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop() // 1 手目: 無消去のロック。
    await wait(20)
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    pb!.tryHardDrop() // 2 手目: 横 777 で成功。
    await wait(20)

    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    const outcome = onProblemEnd.mock.calls[0][0] as ProblemAttemptOutcome
    expect(outcome.success).toBe(true)
    expect(outcome.movesUsed).toBe(2)
    expect(outcome.movesUsed).toBe(pb!.getLockedMoves().length)
    expect(outcome.score).toBe(state.score)
  })

  it('P169-PB-09: setSeededSources — スポーン補充はスタブソースの順序に従い、お邪魔の保留値はシード列と一致する', async () => {
    const state = makeState()
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)

    const stubPieces = [
      singleCellPiece(5),
      singleCellPiece(6),
      singleCellPiece(3),
    ]
    let index = 0
    pb!.setSeededSources({
      pieceSource: () => stubPieces[index++],
      garbageRng: createGarbageRng('pb-seed'),
    })

    pb!.tryHardDrop()
    await wait(20)
    // 補充はスタブの 1 個目 (5)。落下中は初期キューの先頭 (単体 1)。
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(5))

    pb!.tryHardDrop()
    await wait(20)
    expect(state.nextBlocks[0]).toEqual(singleCellPiece(5))
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(6))

    // お邪魔の保留値は 'pb-seed' のお邪魔ストリームと一致する。
    const expectedRng = createGarbageRng('pb-seed')
    const expected = Array.from({ length: 3 }, () =>
      generateGarbageValue(expectedRng)
    ) as BlockValue[]
    pb!.garbageReceived(3)
    expect(pb!.getPendingGarbageIn()).toEqual(expected)
  })

  it('P169-PB-10: お邪魔 settle の連鎖で完成した 777 / 目標も拾う (settle 後の再評価)', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    // EDGE-06B と同じ構図: settle で落ちた値 4 のお邪魔が row7 の 3+4 を
    // 消し、重力で col2 の 7 が縦 777 になって消える。
    state.board[5][2] = 7
    state.board[6][2] = 7
    state.board[7][2] = 3
    state.board[9][2] = 7
    state.board[8][3] = 1
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd }, () => 0.5) // お邪魔値は全て 4。
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })
    pb!.garbageReceived(4)

    pb!.tryHardDrop()
    await wait(40)

    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    const outcome = onProblemEnd.mock.calls[0][0] as ProblemAttemptOutcome
    expect(outcome.success).toBe(true)
    expect(outcome.movesUsed).toBe(1)
  })

  it('P169-PB-11: 通常の初期 state (問題から構築していない) の seed は undefined', () => {
    const state = createInitialGameState()
    expect(state.seed).toBeUndefined()
  })

  it('P169-PB-12: setSeededSources({}) はシード列を完全にクリアし、お邪魔 RNG とピース補充が既定へ戻る (レビュー SHOULD-3)', async () => {
    const state = makeState()
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    // 既定 RNG は呼び出し時に Math.random へ委譲する形で注入する
    // (本番の既定そのもの。コンストラクタが Math.random の参照を
    // 捕捉する実装では spyOn で差し替えを観測できないための形)。
    pb = new PlayerBoard({}, null, {
      rng: () => Math.random(),
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    // シード付きソースを差し替えると、保留お邪魔はシード列になる。
    pb.setSeededSources({
      pieceSource: () => singleCellPiece(6),
      garbageRng: createGarbageRng('clear-seed'),
    })
    const seeded = createGarbageRng('clear-seed')
    const seededValues = [
      generateGarbageValue(seeded),
      generateGarbageValue(seeded),
    ] as BlockValue[]
    pb.garbageReceived(2)
    expect(pb.getPendingGarbageIn()).toEqual(seededValues)

    // クリア後は既定へ戻る: お邪魔値は Math.random 由来になり、
    // スポーン補充もスタブソースではなく Math.random 生成になる。
    pb.setSeededSources({})
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    try {
      pb.garbageReceived(3)
      expect(pb.getPendingGarbageIn()).toEqual([...seededValues, 4, 4, 4])
      pb.tryHardDrop()
      await wait(20)
      expect(state.nextBlocks[1]).toEqual(generatePiece(() => 0.5))
      expect(state.nextBlocks[1]).not.toEqual(singleCellPiece(6))
    } finally {
      spy.mockRestore()
    }
  })

  it('P169-PB-13: timeAttack + make777 問題 — 777 成功は onProblemEnd で終わり、タイムアタッククリアにはならない (レビュー SHOULD-4a)', async () => {
    const onProblemEnd = vi.fn()
    const onTimeAttackComplete = vi.fn()
    const state = makeState()
    state.mode = 'timeAttack'
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onProblemEnd, onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.setProblemGoal({ type: 'make777' })

    pb.tryHardDrop()
    await wait(20)

    // 777 で盤面の 7 は全て消える (タイムアタック条件も同時に成立する)
    // が、問題目標がある間は問題評価だけが終了判定者になる。
    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 1,
      score: state.score,
    })
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })

  it('P169-PB-14: timeAttack + clearTargets 問題 — 目標 7 の全消しは問題成功として終わり、タイムアタッククリアにはならない (レビュー SHOULD-4b)', async () => {
    const onProblemEnd = vi.fn()
    const onTimeAttackComplete = vi.fn()
    const state = makeState()
    state.mode = 'timeAttack'
    state.board[8][0] = 7
    state.board[9][0] = 7
    state.board[8][4] = 7
    state.board[9][4] = 7
    state.fallingBlock = { value: 7, col: 0, row: 7, velocity: 0 }
    pb = new PlayerBoard({ onProblemEnd, onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.setProblemGoal({ type: 'clearTargets' })

    // 1 手目: col0 の 7 が消えるが col4 の 2 個が残るため継続。
    pb.tryHardDrop()
    await wait(20)
    expect(countSevens(state)).toBe(2)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(onTimeAttackComplete).not.toHaveBeenCalled()

    // 2 手目: 最後の 7 が消える。タイムアタック条件も成立するが、
    // 終了は問題成功 (onProblemEnd) でなければならない。
    state.fallingBlock = { value: 7, col: 4, row: 7, velocity: 0 }
    pb.tryHardDrop()
    await wait(20)
    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 2,
      score: state.score,
    })
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })

  it('P169-PB-15: problemFromPuzzle 変換 (timeAttack + clearTargets) でも成功は問題結果として記録される (レビュー SHOULD-4c)', async () => {
    const puzzle: PuzzleDefinition = {
      id: 'pz-ta',
      title: 'pz',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '7...7',
        '7...7',
      ],
      nextBlocks: [7, 7],
      difficulty: 'easy',
      mode: 'single',
    }
    const problem = problemFromPuzzle(puzzle)
    // 変換の既定: モードは timeAttack、目標は clearTargets。
    expect(problem.mode).toBe('timeAttack')
    expect(problem.goal).toEqual({ type: 'clearTargets' })
    const built = buildGameStateFromProblem(problem)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const state = built.value.state
    expect(state.mode).toBe('timeAttack')

    const onProblemEnd = vi.fn()
    const onTimeAttackComplete = vi.fn()
    pb = new PlayerBoard({ onProblemEnd, onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.setProblemGoal(problem.goal)

    state.fallingBlock = { value: 7, col: 0, row: 7, velocity: 0 }
    pb.tryHardDrop()
    await wait(20)
    expect(countSevens(state)).toBe(2)
    expect(state.status).toBe('playing')

    state.fallingBlock = { value: 7, col: 4, row: 7, velocity: 0 }
    pb.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 2,
      score: state.score,
    })
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })
})

describe('PlayerBoard の手数カウンタ (Issue #176)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function board(
    callbacks: {
      onProblemEnd?: (o: ProblemAttemptOutcome) => void
      onNoOpLockSequence?: (
        cells: readonly import('../types/GameState').PieceCell[],
        anchorCol: number,
        anchorRow: number
      ) => void
    } = {}
  ): PlayerBoard {
    pb = new PlayerBoard(callbacks, null, { rng: () => 0, chainStepDelayMs: 0 })
    return pb
  }

  /**
   * ハードドロップ後にスポーンしたピースを通常着地パス (空中フェーズ →
   * 落下 → ロックディレイ) でロックするまで駆動する。
   */
  async function driveSpawnedPieceNormalLock(
    state: GameState,
    targetMoves: number
  ): Promise<void> {
    await wait(30) // 連鎖シーケンス完了と次スポーンを待つ。
    expect(state.fallingBlock).not.toBeNull()
    pb!.update(ticker(2000)) // 空中フェーズ (AIR_PHASE_MS) を満了させる。
    for (let i = 0; i < 300 && pb!.getMovesUsed() < targetMoves; i++) {
      pb!.update(ticker(50))
    }
    await wait(20)
  }

  /** N3-01 (Issue #71) と同じ overflow-overlap の no-op 土台を作る。 */
  function noOpState(): GameState {
    const state = makeState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 3, col: 1, row: 8.99, velocity: 5 }
    return state
  }

  it('M176-PB-01: state.moves への書き戻しはハードドロップ・通常ロックの両経路で即時に起きる', async () => {
    const state = makeState()
    state.fallingBlock = { value: 3, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)

    // ハードドロップ: 戻った時点で既に書き戻されている (連鎖完了を待たない)。
    pb!.tryHardDrop()
    expect(pb!.getMovesUsed()).toBe(1)
    expect(state.moves).toBe(1)
    expect(pb!.getLockedMoves()).toHaveLength(1)
    await wait(20)

    // 通常着地パス (ロックディレイ経由) でも同じく 2 になる。
    await driveSpawnedPieceNormalLock(state, 2)
    expect(pb!.getMovesUsed()).toBe(2)
    expect(state.moves).toBe(2)
    expect(pb!.getLockedMoves()).toHaveLength(2)
  })

  it('M176-PB-02: 複数段の連鎖でも 1 手はちょうど 1 と数える (P169-PB-03 の盤面)', async () => {
    const state = makeState()
    // P169-PB-03 と同じ: 777 が連鎖 2 段目で初めて揃う盤面。
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 3
    state.board[8][3] = 4
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(30)

    expect(state.chainCount).toBe(2)
    expect(pb!.getMovesUsed()).toBe(1)
    expect(state.moves).toBe(1)
    expect(pb!.getLockedMoves()).toHaveLength(1)
  })

  it('M176-PB-03a: ロックディレイ満了時の lock no-op は手数に数えない (N3-01 の土台)', async () => {
    const onNoOpLockSequence = vi.fn()
    const state = noOpState()
    board({ onNoOpLockSequence })
    pb!.initWithState(state)

    pb!.update(ticker(16)) // 着地 (まだ固定されない)。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // ディレイ満了 → lock 試行が no-op。
    await wait(10)

    // no-op が実際に起きたこと (観測が 1 回、ピースは未固定のまま)。
    expect(onNoOpLockSequence).toHaveBeenCalledTimes(1)
    expect(state.fallingBlock).not.toBeNull()
    expect(pb!.getMovesUsed()).toBe(0)
    expect(state.moves).toBe(0)
    expect(pb!.getLockedMoves()).toHaveLength(0)
  })

  it('M176-PB-03b: ハードドロップ経路の lock no-op も手数に数えない', async () => {
    const onNoOpLockSequence = vi.fn()
    const state = noOpState()
    board({ onNoOpLockSequence })
    pb!.initWithState(state)

    pb!.tryHardDrop()
    await wait(10)

    expect(onNoOpLockSequence).toHaveBeenCalledTimes(1)
    expect(state.fallingBlock).not.toBeNull()
    expect(pb!.getMovesUsed()).toBe(0)
    expect(state.moves).toBe(0)
    expect(pb!.getLockedMoves()).toHaveLength(0)
  })

  it('M176-PB-03c: no-op の後に同じピースが救済されて固定されたら、手数は合計ちょうど 1 (N3-04 の土台)', async () => {
    const state = makeState()
    // N3-04 と同じ: 既存はみ出しが連鎖で沈み、同じピースが後で固定できる盤面。
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    state.board[0][1] = 3
    for (let r = 1; r < state.rows; r++) state.board[r][1] = 6
    state.board[0][2] = 4
    state.fallingBlock = { value: 3, col: 1, row: 8.99, velocity: 5 }
    board()
    pb!.initWithState(state)

    pb!.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // ディレイ満了 → lock は no-op → 連鎖。
    await wait(10) // 連鎖完了: 既存はみ出しが沈む (救済)。
    expect(state.status).toBe('playing')
    expect(pb!.getMovesUsed()).toBe(0)

    pb!.update(ticker(16)) // 固定の再試行が成功する。
    expect(state.fallingBlock).toBeNull()
    await wait(10)
    expect(pb!.getMovesUsed()).toBe(1)
    expect(state.moves).toBe(1)
    expect(pb!.getLockedMoves()).toHaveLength(1)
  })

  it('M176-PB-04: initWithState は state.moves からカウンタを復元し、不正値は 0 から始める', async () => {
    const state = makeState()
    state.moves = 42
    state.fallingBlock = { value: 3, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)
    expect(pb!.getMovesUsed()).toBe(42)

    pb!.tryHardDrop()
    expect(pb!.getMovesUsed()).toBe(43)
    expect(state.moves).toBe(43)
    await wait(20)

    for (const bad of [-3, 1.5]) {
      const s2 = makeState()
      s2.moves = bad
      pb!.initWithState(s2)
      expect(pb!.getMovesUsed()).toBe(0)
    }
  })

  it('M176-PB-05: 再初期化で手数と手リストはリセットされる (moves 無しの新 state)', async () => {
    const state = makeState()
    state.fallingBlock = { value: 3, col: 0, row: 9, velocity: 0 }
    board()
    pb!.initWithState(state)
    pb!.tryHardDrop()
    await wait(20)
    await driveSpawnedPieceNormalLock(state, 2)
    expect(pb!.getMovesUsed()).toBe(2)
    expect(pb!.getLockedMoves()).toHaveLength(2)

    const fresh = makeState()
    delete fresh.moves
    expect('moves' in fresh).toBe(false)
    pb!.initWithState(fresh)
    expect(pb!.getMovesUsed()).toBe(0)
    expect(pb!.getLockedMoves()).toEqual([])
  })
})

describe('PlayerBoard の問題目標 (Issue #200: 帰属ゲートと決着後凍結)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function board(
    callbacks: { onProblemEnd?: (o: ProblemAttemptOutcome) => void } = {},
    rng: () => number = () => 0
  ): PlayerBoard {
    pb = new PlayerBoard(callbacks, null, { rng, chainStepDelayMs: 0 })
    return pb
  }

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  it('P200-PB-01 [REG]: 最初から揃っている横 777 が 1 手目で消えても成功にならず、スコアだけ付いてランは続く', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][0] = 7
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)

    // 立っていた 777 の消去スコア (600) は通常通り付く。
    expect(state.score).toBe(600)
    expect(state.board[9][0]).toBeNull()
    expect(state.board[9][1]).toBeNull()
    expect(state.board[9][2]).toBeNull()
    // しかしプレイヤーが作った 777 ではないため終了しない。
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull() // 次スポーンしている。
    expect(pb!.getMovesUsed()).toBe(1)
  })

  it('P200-PB-02 [REG]: 立っていた 777 と通常グループが同時消しされても成功にならない (スコアは同時消し倍率込み)', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    // 最下段: 777 (立っていた連続) + 3、その右に落下する 4 で 3+4 も
    // 同じステップで消える。
    state.board[9][0] = 7
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.board[9][3] = 3
    state.fallingBlock = { value: 4, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)

    // Issue #166 の式: (777 の 600 + 2 個グループの 80) × 同時消し
    // 倍率 1.5 = 1020。消去自体は通常通り起きる。
    expect(state.score).toBe(1020)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('P200-PB-03 [REG]: 最初から揃っている縦 777 が消えても成功にならない', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)

    expect(state.score).toBe(600)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
    expect(pb!.getMovesUsed()).toBe(1)
  })

  it('P200-PB-04: 重力で落ちて新しい位置に揃った 777 は正当な達成として成功になる (2 連鎖)', async () => {
    // 設計フィクスチャ (row8 '777..' / row9 '223..') は、row8 の 777
    // 自体が消去グループとして 1 段目に 223 と同時消しされてしまう
    // (実測: (600+180)×1.5 = 1170、帰属ゲートで不成立) ため、縦型の
    // ずらし局面に替える: col2 の 7,7 と最下段の 7 の間にある
    // 2+2+3 が 1 段目で消え、7 が落ちて新しい位置集合で縦 777 が
    // 揃い、2 段目で消える。期待値 (2 連鎖 / 180 + 600×3 = 1980) は
    // 設計通り。
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 2
    state.board[8][3] = 2
    state.board[8][4] = 3
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(40)

    expect(state.chainCount).toBe(2)
    expect(state.score).toBe(1980)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 1,
      score: 1980,
    })
  })

  it('P200-PB-05 [PRES]: 問題クリアの決着後は盤面が完全に凍結する (入力・時間経過でも変わらない)', async () => {
    const onProblemEnd = vi.fn()
    const state = makeState()
    // P169-PB-01 と同じ成功局面。
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    pb!.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)

    const frozen = snapshot(state)
    for (let i = 0; i < 50; i++) pb!.update(ticker(1000))
    pb!.tryMove(1)
    pb!.startFastFall()
    pb!.tryHardDrop()
    pb!.togglePause()
    await wait(50)
    for (let i = 0; i < 50; i++) pb!.update(ticker(1000))

    expect(state).toEqual(frozen)
    expect(state.score).toBe(frozen.score)
    expect(state.elapsedMs).toBe(frozen.elapsedMs)
    expect(state.fallingBlock).toEqual(frozen.fallingBlock)
    expect(state.chainCount).toBe(frozen.chainCount)
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
  })

  it('P200-PB-06 [PRES]: 問題失敗 (手数超過) の決着後も盤面が完全に凍結する', async () => {
    const onProblemEnd = vi.fn()
    const goal: ProblemGoal = {
      type: 'scoreWithinMoves',
      targetScore: 70,
      maxMoves: 2,
    }
    const state = makeState()
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal(goal)

    // P169-PB-06 の失敗分岐: 2 手とも無得点で上限到達。
    pb!.tryHardDrop()
    await wait(20)
    state.fallingBlock = { value: 1, col: 3, row: 9, velocity: 0 }
    pb!.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('gameover')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: false,
      movesUsed: 2,
      score: 0,
    })

    const frozen = snapshot(state)
    for (let i = 0; i < 50; i++) pb!.update(ticker(1000))
    pb!.tryMove(1)
    pb!.startFastFall()
    pb!.tryHardDrop()
    pb!.togglePause()
    await wait(50)
    for (let i = 0; i < 50; i++) pb!.update(ticker(1000))

    expect(state).toEqual(frozen)
    expect(state.score).toBe(frozen.score)
    expect(state.elapsedMs).toBe(frozen.elapsedMs)
    expect(state.fallingBlock).toEqual(frozen.fallingBlock)
    expect(state.chainCount).toBe(frozen.chainCount)
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
  })

  it('P200-PB-09 [REG]: 配布 777 が消えた後、同じ位置に新しく作った 777 は消費意味論で成功になる', async () => {
    // 消費意味論 (consumeSevenRunClears) の固定: 1 手目で最下段の
    // 配布 777 (row9 cols 0-2) が消えると、その位置キーは pending
    // 集合から消費 (除去) される。row8 の 77 は重力で最下段に落ち、
    // 2 手目の単体 7 で全く同じ位置集合 (row9 cols 0-2) に新しい
    // 777 が形成されると、それは未消費のため成功として数えられる。
    // 位置同一性ゲート (消費なしの旧実装) では同じ位置集合である
    // ことを理由に弾かれ、成功にならない。
    const onProblemEnd = vi.fn()
    const state = makeState()
    state.board[9][0] = 7
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.board[8][0] = 7
    state.board[8][1] = 7
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    board({ onProblemEnd })
    pb!.initWithState(state)
    pb!.setProblemGoal({ type: 'make777' })

    // 1 手目: 消去に関与しない単体 1 を落とす。配布 777 は消えて
    // スコア 600 が付くが、帰属しないためランは続く。
    pb!.tryHardDrop()
    await wait(20)
    expect(state.score).toBe(600)
    expect(state.status).toBe('playing')
    expect(onProblemEnd).not.toHaveBeenCalled()
    // row8 の 77 が重力で最下段 cols 0-1 に落ちている。
    expect(state.board[9][0]).toBe(7)
    expect(state.board[9][1]).toBe(7)
    expect(state.board[9][2]).toBeNull()

    // 2 手目: 単体 7 を col2 の最下段に落とし、配布 777 と同じ
    // 位置集合 (row9 cols 0-2) に新しい 777 を形成する。
    state.fallingBlock = { value: 7, col: 2, row: 9, velocity: 0 }
    pb!.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 2,
      score: 1200,
    })
  })
})
