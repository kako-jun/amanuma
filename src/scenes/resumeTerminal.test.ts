/**
 * レジュームの終端 clear / 問題進行の復元 / 対戦カーソル / 回帰の
 * シーン統合テスト (Issue #372、テスト設計書 G / H-09 / H-10 / I / M 系)。
 *
 * 終端時の persist の分岐は main.ts のクロージャにあるため、single /
 * battle 分の契約を resume.test.ts と同じ persist ミラーで再現する。
 * 実配線は main.test.ts の静的ガード (N-04 / N-05 / BB134-S07) が固定する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { GameScene } from './GameScene'
import { BattleScene } from './BattleScene'
import { PlayerBoard } from './PlayerBoard'
import { createBattleRestartSource } from './battleRestartSource'
import { createInitialGameState, type GameState } from '../types/GameState'
import { generatePiece, singleCellPiece } from '../game/piece'
import { createBattleSharedStreams } from '../game/sharedSequence'
import {
  clearResume,
  loadResume,
  saveResume,
  SAVE_STORAGE_KEY,
} from '../persistence/saveStorage'
import { isResumableStatus } from '../persistence/gameStateCodec'
import type { ResumeSave } from '../persistence/resumeCodec'
import { makeBattleSave, makeSingleSave } from '../persistence/resumeFixtures'
import { KifuRecorder, queuedPieceToKifu } from '../kifu/recorder'
import { encodeBoardRows } from '../kifu/boardCodec'
import { verifyKifu } from '../kifu/replay'
import { gameDifficultyOf, gameModeOf } from '../game/mode'
import type { ProblemAttemptOutcome, ProblemMove } from '../types/Problem'

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

async function waitForCondition(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 8000
  while (!cond()) {
    if (Date.now() > deadline) {
      throw new Error('waitForCondition: 条件が満たされなかった')
    }
    await wait(5)
  }
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function deterministicState(overrides: Partial<GameState> = {}): GameState {
  const state = createInitialGameState()
  state.difficulty = 'normal'
  state.mode = 'scoreAttack'
  state.fallingBlock = {
    value: 1,
    col: 2,
    row: -2,
    velocity: 0,
    cells: [{ value: 1, dCol: 0, dRow: 0 }],
  }
  state.nextBlocks = [singleCellPiece(2), singleCellPiece(3)]
  return { ...state, ...overrides }
}

/** main.ts の persist (single 分) の再現。 */
function persistSingle(scene: GameScene): ResumeSave | null {
  const state = scene.getState()
  if (state === null) return null
  if (!isResumableStatus(state.status)) {
    clearResume()
    return null
  }
  const save: ResumeSave = {
    kind: 'single',
    state,
    kifu: scene.kifuRecorder.snapshot(),
  }
  if (!saveResume(save)) return null
  return loadResume()
}

/** main.ts の persist (battle 分) の再現。決着は isSettled でも判定する。 */
function persistBattle(scene: BattleScene): ResumeSave | null {
  const p1 = scene.p1.getState()
  const p2 = scene.p2.getState()
  if (p1 === null || p2 === null) return null
  if (
    scene.isSettled() ||
    !isResumableStatus(p1.status) ||
    !isResumableStatus(p2.status)
  ) {
    clearResume()
    return null
  }
  const save: ResumeSave = {
    kind: 'battle',
    p1,
    p2,
    matchSeed: scene.getMatchSeed(),
    cursors: scene.getSharedCursors(),
    kifu: scene.kifuRecorder.snapshot(),
  }
  if (!saveResume(save)) return null
  return loadResume()
}

/** 満杯列へ落として水面ルールでトップアウトする局面 (PlayerBoard.test F5 と同型)。 */
function topOutState(): GameState {
  const state = deterministicState()
  for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
  state.board[9][0] = 7
  state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
  return state
}

describe('終端での clear (Issue #372、G 系 single)', () => {
  let scene: GameScene | null = null
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    if (scene && !scene.board.destroyed) scene.destroy()
    scene = null
    localStorage.clear()
  })

  it('G-01/G-09: gameover 確定で persist はスロットを空にし、以後も蘇らない', async () => {
    expect(saveResume(makeSingleSave())).toBe(true)
    scene = new GameScene(null)
    const onGameOver = vi.fn()
    scene.onGameOver = onGameOver
    scene.initWithState(topOutState())
    for (let i = 0; i < 60; i++) scene.update(ticker(16))
    await waitForCondition(() => onGameOver.mock.calls.length > 0)
    expect(scene.getState()?.status).toBe('gameover')

    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
    // G-09: 終端後に visibility / pagehide 相当の persist を呼んでも空のまま。
    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-02: タイムアタックで全 7 消去 (cleared) でもスロットが空になる', async () => {
    expect(saveResume(makeSingleSave())).toBe(true)
    scene = new GameScene(null)
    const onComplete = vi.fn()
    scene.onTimeAttackComplete = onComplete
    const state = deterministicState({ mode: 'timeAttack' })
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 1
    state.fallingBlock = { value: 7, col: 2, row: 6, velocity: 0 }
    scene.initWithState(state)
    for (let i = 0; i < 60; i++) scene.update(ticker(16))
    await waitForCondition(() => onComplete.mock.calls.length > 0)
    expect(scene.getState()?.status).toBe('cleared')
    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-03: problemSingle の成功確定 (make777) でスロットが空になる', async () => {
    expect(saveResume(makeSingleSave())).toBe(true)
    scene = new GameScene(null)
    const onProblemEnd = vi.fn()
    scene.onProblemEnd = onProblemEnd
    scene.setProblemGoal({ type: 'make777' })
    const state = deterministicState()
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = {
      value: 7,
      col: 3,
      row: -2,
      velocity: 0,
      cells: [{ value: 7, dCol: 0, dRow: 0 }],
    }
    scene.initWithState(state)
    scene.board.tryHardDrop()
    await waitForCondition(() => onProblemEnd.mock.calls.length > 0)
    expect(onProblemEnd.mock.calls[0][0].success).toBe(true)
    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-04: problemSingle の失敗確定 (手数超過) でスロットが空になる', async () => {
    expect(saveResume(makeSingleSave())).toBe(true)
    scene = new GameScene(null)
    const onProblemEnd = vi.fn()
    scene.onProblemEnd = onProblemEnd
    scene.setProblemGoal({
      type: 'scoreWithinMoves',
      targetScore: 100000,
      maxMoves: 1,
    })
    scene.initWithState(deterministicState())
    scene.board.tryHardDrop() // 得点しない 1 手で手数上限に到達する。
    await waitForCondition(() => onProblemEnd.mock.calls.length > 0)
    expect(onProblemEnd.mock.calls[0][0].success).toBe(false)
    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-08: 終端 state を持つシーンで persist を直接呼ぶと、書かずに既存 save を clear する', () => {
    expect(saveResume(makeSingleSave())).toBe(true)
    scene = new GameScene(null)
    scene.initWithState(deterministicState({ status: 'gameover' }))
    expect(persistSingle(scene)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
    // アダプタ側でも、終端 save は load 時点で棄却されスロットが空になる。
    expect(saveResume(makeSingleSave({ status: 'gameover' }))).toBe(true)
    expect(loadResume()).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-10: 終了したランの save は復活せず、新ランの境界で新ランの save が書かれる', async () => {
    scene = new GameScene(null)
    const captured: (ResumeSave | null)[] = []
    scene.onMoveBoundary = () => captured.push(persistSingle(scene!))
    scene.initWithState(deterministicState({ score: 777 }))
    await waitForCondition(() => captured.some(s => s !== null))
    const oldSave = captured.find(s => s !== null)!
    if (oldSave.kind !== 'single') throw new Error('expected single')
    expect(oldSave.state.score).toBe(777)

    // 終端 + 結果表示相当の clear (showResult の clear は N-04 が固定)。
    clearResume()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()

    // リスタートした新ラン: 境界で新ランの save が書かれ、旧 save は蘇らない。
    const fresh = new GameScene(null)
    const captured2: (ResumeSave | null)[] = []
    fresh.onMoveBoundary = () => captured2.push(persistSingle(fresh))
    fresh.initWithState(deterministicState({ score: 0 }))
    await waitForCondition(() => captured2.some(s => s !== null))
    const newSave = loadResume()
    if (newSave === null || newSave.kind !== 'single') {
      throw new Error('expected new single save')
    }
    expect(newSave.state.score).toBe(0)
    fresh.destroy()
  })
})

describe('終端での clear (Issue #372、G 系 battle)', () => {
  let battle: BattleScene | null = null
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    if (battle && !battle.destroyed) battle.destroy()
    battle = null
    localStorage.clear()
  })

  it('G-05: 対戦決着では勝者側 status が playing のままでも、settled 判定でスロットが空になる', async () => {
    expect(saveResume(makeBattleSave())).toBe(true)
    const onP1Win = vi.fn()
    battle = new BattleScene({ onP1Win }, null, { matchSeed: 606 })
    battle.beginNewMatch()
    battle.initWithStates(deterministicState(), topOutState())
    for (let i = 0; i < 80; i++) battle.update(ticker(16))
    await waitForCondition(() => battle!.isSettled())
    expect(onP1Win.mock.calls.length).toBeGreaterThanOrEqual(1)
    // 勝者側は終端 status にならない (status 判定だけでは clear できない)。
    expect(battle.p1.getState()?.status).toBe('playing')
    expect(persistBattle(battle)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('G-06: 問題対戦の成否確定 (先着) 時点でスロットが空になる', async () => {
    expect(saveResume(makeBattleSave())).toBe(true)
    battle = new BattleScene({}, null, { matchSeed: 707 })
    battle.setProblemGoal({ type: 'make777' })
    const p1 = deterministicState()
    p1.board[9][1] = 7
    p1.board[9][2] = 7
    p1.fallingBlock = {
      value: 7,
      col: 3,
      row: -2,
      velocity: 0,
      cells: [{ value: 7, dCol: 0, dRow: 0 }],
    }
    battle.initWithStates(p1, deterministicState())
    battle.p1.tryHardDrop()
    await waitForCondition(() => battle!.isSettled())
    expect(persistBattle(battle)).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })
})

describe('問題進行の復元 (Issue #372、H-09 / H-10)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function board(
    callbacks: { onProblemEnd?: (o: ProblemAttemptOutcome) => void } = {}
  ): PlayerBoard {
    pb = new PlayerBoard(callbacks, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    return pb
  }

  it('H-09: 復元した lockedMoves が getLockedMoves と一致し、復元後のロックは末尾へ追加される', async () => {
    const restored: ProblemMove[] = [
      { cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 },
    ]
    const b = board()
    const state = deterministicState()
    b.initWithState(state)
    b.restoreProblemProgress({
      lockedMoves: restored,
      pendingSevenRunKeys: [],
    })
    expect(b.getLockedMoves()).toEqual(restored)
    b.tryHardDrop()
    await wait(30)
    const moves = b.getLockedMoves()
    expect(moves).toHaveLength(2)
    expect(moves[0]).toEqual(restored[0])
  })

  it('H-10: 未消費の既存 777 は復元後も帰属せず、プレイヤーが作った 777 では成功する', async () => {
    // --- 復元前のラン: 開始盤面に既存 777 があり、未消費のまま保存される。
    const onEndA = vi.fn()
    const a = board({ onProblemEnd: onEndA })
    const start = deterministicState()
    start.board[9][0] = 7
    start.board[9][1] = 7
    start.board[9][2] = 7
    start.fallingBlock = {
      value: 1,
      col: 4,
      row: -2,
      velocity: 0,
      cells: [{ value: 1, dCol: 0, dRow: 0 }],
    }
    a.initWithState(clone(start))
    a.setProblemGoal({ type: 'make777' })
    const savedKeys = a.getPendingSevenRunKeys()
    expect(savedKeys.length).toBeGreaterThan(0)
    a.destroy()
    pb = null

    // --- 復元後のラン: 同じ盤面 + 保存キーで復元し、既存 777 を消す。
    const onEndB = vi.fn()
    const b = board({ onProblemEnd: onEndB })
    b.initWithState(clone(start))
    b.setProblemGoal({ type: 'make777' })
    b.restoreProblemProgress({
      lockedMoves: [],
      pendingSevenRunKeys: savedKeys,
    })
    expect(b.getPendingSevenRunKeys()).toEqual(savedKeys)
    b.tryHardDrop()
    await wait(30)
    // 既存 777 の消去スコアは付くが、帰属しないため成功にならない。
    expect(b.getState()?.score).toBe(600)
    expect(b.getState()?.status).toBe('playing')
    expect(onEndB).not.toHaveBeenCalled()
    b.destroy()
    pb = null

    // --- プレイヤーが新規に作った 777 は成功する。
    const onEndC = vi.fn()
    const c = board({ onProblemEnd: onEndC })
    const made = deterministicState()
    made.board[9][1] = 7
    made.board[9][2] = 7
    made.fallingBlock = {
      value: 7,
      col: 3,
      row: -2,
      velocity: 0,
      cells: [{ value: 7, dCol: 0, dRow: 0 }],
    }
    c.initWithState(made)
    c.setProblemGoal({ type: 'make777' })
    c.restoreProblemProgress({
      lockedMoves: [],
      pendingSevenRunKeys: savedKeys,
    })
    c.tryHardDrop()
    await wait(30)
    expect(onEndC).toHaveBeenCalledTimes(1)
    expect(onEndC.mock.calls[0][0].success).toBe(true)
  })
})

describe('対戦の共有列位置 (Issue #372、I-01 / I-05 / I-06)', () => {
  let battle: BattleScene | null = null
  afterEach(() => {
    if (battle && !battle.destroyed) battle.destroy()
    battle = null
  })

  function distributionWindow(state: GameState): unknown {
    return clone([state.fallingBlock, state.nextBlocks[0], state.nextBlocks[1]])
  }

  it('I-01: 境界 save のカーソルは各消費者の実描画回数と一致する (初期スポーン分を含む)', () => {
    battle = new BattleScene({}, null, { matchSeed: 777 })
    battle.beginNewMatch()
    expect(battle.getSharedCursors()).toEqual({
      p1Piece: 0,
      p2Piece: 0,
      p1Garbage: 0,
      p2Garbage: 0,
    })
    const s1 = deterministicState({ fallingBlock: null })
    const s2 = deterministicState({ fallingBlock: null })
    battle.spawnInitialBlocks(s1, s2)
    const cursors = battle.getSharedCursors()
    // 独立参照: 同じシードのストリームで generatePiece を 1 回引いた描画回数。
    const ref = createBattleSharedStreams(777)
    const refConsumer = ref.piece.createTrackedConsumer()
    generatePiece(() => refConsumer.draw())
    expect(cursors.p1Piece).toBe(refConsumer.cursor())
    expect(cursors.p2Piece).toBe(refConsumer.cursor())
    expect(cursors.p1Piece).toBeGreaterThan(0)
    expect(cursors.p1Garbage).toBe(0)
    expect(cursors.p2Garbage).toBe(0)
  })

  it('I-05: 復元後 getMatchSeed が保存値と一致し、R リスタートでマッチ開始時と同一列が先頭から配られる', () => {
    const start = new BattleScene({}, null, { matchSeed: 777 })
    start.beginNewMatch()
    const a1 = deterministicState({ fallingBlock: null })
    const a2 = deterministicState({ fallingBlock: null })
    start.spawnInitialBlocks(a1, a2)
    const startWindow = {
      p1: distributionWindow(a1),
      p2: distributionWindow(a2),
    }
    // 途中まで進めてカーソルを保存する。
    const b1 = deterministicState({ fallingBlock: null })
    const b2 = deterministicState({ fallingBlock: null })
    start.spawnInitialBlocks(b1, b2)
    const cursors = start.getSharedCursors()
    start.destroy()

    battle = new BattleScene({}, null, { matchSeed: 4242 })
    battle.restoreMatchPosition(777, cursors)
    expect(battle.getMatchSeed()).toBe(777)
    battle.setRestartSource(
      createBattleRestartSource(() => ({
        ok: true,
        state: deterministicState({ fallingBlock: null }),
      }))
    )
    ;(battle as unknown as { restart(): void }).restart()
    const p1State = battle.p1.getState()!
    const p2State = battle.p2.getState()!
    expect(distributionWindow(p1State)).toEqual(startWindow.p1)
    expect(distributionWindow(p2State)).toEqual(startWindow.p2)
  })

  it('I-06: 復元後に beginNewMatch するとカーソルは 0 から始まり、列は新しいシードの先頭になる', () => {
    battle = new BattleScene({}, null, { matchSeed: 777 })
    battle.restoreMatchPosition(777, {
      p1Piece: 10,
      p2Piece: 3,
      p1Garbage: 5,
      p2Garbage: 0,
    })
    expect(battle.getSharedCursors().p1Piece).toBe(10)
    battle.beginNewMatch()
    expect(battle.getSharedCursors()).toEqual({
      p1Piece: 0,
      p2Piece: 0,
      p1Garbage: 0,
      p2Garbage: 0,
    })
    // 新しいシードで配られる列は、そのシードの先頭列と一致する。
    const s1 = deterministicState({ fallingBlock: null })
    const s2 = deterministicState({ fallingBlock: null })
    battle.spawnInitialBlocks(s1, s2)
    const ref = new BattleScene({}, null, { matchSeed: battle.getMatchSeed() })
    ref.beginNewMatch()
    const r1 = deterministicState({ fallingBlock: null })
    const r2 = deterministicState({ fallingBlock: null })
    ref.spawnInitialBlocks(r1, r2)
    expect(distributionWindow(s1)).toEqual(distributionWindow(r1))
    expect(distributionWindow(s2)).toEqual(distributionWindow(r2))
    ref.destroy()
  })

  it('M-05: 同じ matchSeed の新規対戦 2 回は同一列になる (復元機構の追加が通常開始を変えない)', () => {
    const windows: unknown[] = []
    for (let i = 0; i < 2; i++) {
      const s = new BattleScene({}, null, { matchSeed: 20261220 })
      s.beginNewMatch()
      const a = deterministicState({ fallingBlock: null })
      const b = deterministicState({ fallingBlock: null })
      s.spawnInitialBlocks(a, b)
      windows.push([distributionWindow(a), distributionWindow(b)])
      s.destroy()
    }
    expect(windows[0]).toEqual(windows[1])
  })
})

describe('回帰 (Issue #372、M-03 / M-07)', () => {
  it('M-03: 復元したランの棋譜は開始からの全手を含み、リプレイ検証を通る (欠落・重複なし)', async () => {
    let current = new KifuRecorder()
    const board = new PlayerBoard(
      {
        onChain: (cleared, level) => current.recordChainStep(0, cleared, level),
        onPieceLocked: (cells, col, row) =>
          current.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onNoOpLockSequence: (cells, col, row) =>
          current.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onPieceSpawned: piece => {
          current.closePending(0, board.getState()?.score ?? 0)
          current.recordSpawn(0, queuedPieceToKifu(piece))
        },
        onGarbageDropped: placements =>
          current.recordGarbageDropped(0, placements),
      },
      null,
      { chainStepDelayMs: 0 }
    )
    const state = deterministicState()
    state.board[9][0] = 3
    state.fallingBlock = {
      value: 4,
      col: 1,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    current.startGame({
      mode: gameModeOf(state),
      difficulty: gameDifficultyOf(state),
      battle: false,
      cols: state.cols,
      rows: state.rows,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-20T00:00:00.000Z',
    })
    board.initWithState(state)
    board.tryHardDrop() // 1 手目: 3+4 が消える。
    await wait(60)

    // ここで保存 → 復元相当: snapshot を新しいレコーダへ restore し、
    // 以後の観測は復元側へ集める。
    const restored = new KifuRecorder()
    restored.restore(current.snapshot())
    current = restored

    board.tryHardDrop() // 2 手目。
    await wait(60)

    const finalState = board.getState()!
    const record = current.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 100,
      },
      [encodeBoardRows(finalState)]
    )
    expect(record.moves).toHaveLength(2)
    expect(record.moves.map(m => m.piece)).toEqual([0, 1])
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    board.destroy()
  })

  it('M-07: 復元した single ランの R リスタートは復元時点からではなくラン開始の再構築になる', () => {
    const scene = new GameScene(null)
    const restored = deterministicState({ score: 555 })
    scene.initWithState(clone(restored))
    expect(scene.getState()?.score).toBe(555)
    const startState = deterministicState({ score: 0 })
    scene.setRestartSource({ build: () => clone(startState) })
    ;(scene as unknown as { restart(): void }).restart()
    const after = scene.getState()!
    expect(after.score).toBe(0)
    expect(after.board).toEqual(startState.board)
    scene.destroy()
  })
})
