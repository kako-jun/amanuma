/**
 * レジュームのシーン統合テスト (Issue #372、テスト設計書 E / F / O 系)。
 *
 * 保存の構築・終端 clear の分岐は main.ts のクロージャ
 * (buildCurrentResumeSave / persistCurrentRun) にあるため、本ファイル
 * ではその単一モード分の契約をシーン + アダプタの合成で再現する
 * (persistSingle / persistBattle)。実配線 (保存サイトが persist を
 * 通ること) は main.test.ts の静的ガードが固定する。
 *
 * 連鎖の完了待ちは状態ポーリング (waitForCondition) で取る。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { GameScene } from './GameScene'
import { BattleScene } from './BattleScene'
import { PlayerBoard } from './PlayerBoard'
import {
  createInitialGameState,
  type GameState,
  type QueuedPiece,
} from '../types/GameState'
import { singleCellPiece } from '../game/piece'
import { createGarbageRng, createPieceSource } from '../game/problem'
import type { ProblemDefinition, ProblemMove } from '../types/Problem'
import { clearResume, loadResume, saveResume } from '../persistence/saveStorage'
import { isResumableStatus } from '../persistence/gameStateCodec'
import {
  deserializeResumeSave,
  normalizeResumeSaveStatusesToPaused,
  serializeResumeSave,
  type ResumeSave,
} from '../persistence/resumeCodec'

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

/** 落下ピースと Next を固定した決定的な開始局面。 */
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

/** main.ts の buildCurrentResumeSave + persistCurrentRun (single 分) の再現。 */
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

/** main.ts の buildCurrentResumeSave + persistCurrentRun (battle 分) の再現。 */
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

const PROBLEM: ProblemDefinition = {
  version: 1,
  id: 'resume-scene-problem',
  cols: 5,
  rows: 10,
  seed: 'resume-scene-seed',
  dealt: [
    { shape: 'single', values: [1] },
    { shape: 'single', values: [2] },
    { shape: 'single', values: [3] },
    { shape: 'single', values: [4] },
    { shape: 'single', values: [5] },
    { shape: 'single', values: [6] },
  ],
  goal: { type: 'make777' },
}

/** main.ts の trackProblemSources と同じ計数ラッパ (テスト側の再現)。 */
function trackedSources(problem: ProblemDefinition) {
  const counts = { pieceCalls: 0, garbageDraws: 0 }
  const rawPiece = createPieceSource(problem)
  const rawGarbage = createGarbageRng(problem.seed)
  return {
    counts,
    pieceSource: (): QueuedPiece => {
      counts.pieceCalls += 1
      return rawPiece()
    },
    garbageRng: (): number => {
      counts.garbageDraws += 1
      return rawGarbage()
    },
  }
}

describe('レジューム境界保存 (Issue #372、E 系)', () => {
  let scene: GameScene | null = null
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    if (scene && !scene.board.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('E-01: 1 手境界で kind=single が保存され、局面と確定した棋譜の手を含む', async () => {
    scene = new GameScene(null)
    const captured: ResumeSave[] = []
    scene.onMoveBoundary = () => {
      const saved = persistSingle(scene!)
      if (saved) captured.push(saved)
    }
    scene.initWithState(deterministicState())
    // 初期スポーンでも境界が発火する (E-08 の差し替え期待)。
    expect(captured.length).toBeGreaterThanOrEqual(1)
    const base = captured.length

    scene.board.tryHardDrop()
    await waitForCondition(() => captured.length > base)

    const save = captured[captured.length - 1]
    expect(save.kind).toBe('single')
    if (save.kind !== 'single') return
    // 落とした 1 が最下段にあり、次のピース (2) が落下中。
    expect(save.state.board[9][2]).toBe(1)
    expect(save.state.fallingBlock?.cells?.[0].value).toBe(2)
    // 棋譜スナップショットは確定した 1 手目を含む。
    expect(save.kifu.moves).toHaveLength(1)
    expect(save.kifu.pieces[0].length).toBeGreaterThanOrEqual(2)
    // スロットにも同じ内容が残る。
    expect(loadResume()).toEqual(save)
  })

  it('E-02: 3 手続けて進めると境界ごとにスロットが更新され、3 手目の局面と一致する', async () => {
    scene = new GameScene(null)
    const captured: ResumeSave[] = []
    scene.onMoveBoundary = () => {
      const saved = persistSingle(scene!)
      if (saved) captured.push(saved)
    }
    const state = deterministicState()
    // 落下・Next をすべて 1 に統一し、同じ列へ積んでも消去が起きないようにする。
    state.fallingBlock = {
      value: 1,
      col: 0,
      row: -2,
      velocity: 0,
      cells: [{ value: 1, dCol: 0, dRow: 0 }],
    }
    state.nextBlocks = [singleCellPiece(1), singleCellPiece(1)]
    scene.initWithState(state)
    const base = captured.length
    for (let move = 1; move <= 3; move++) {
      scene.board.tryHardDrop()
      await waitForCondition(() => captured.length >= base + move)
    }
    const last = captured[captured.length - 1]
    if (last.kind !== 'single') throw new Error('expected single')
    expect(last.kifu.moves).toHaveLength(3)
    const filled = last.state.board.flat().filter(c => c !== null)
    expect(filled).toHaveLength(3)
    expect(loadResume()).toEqual(last)
  })

  it('E-03: 問題セッションでも境界で problemSingle (problem / sources / lockedMoves) が保存される', async () => {
    scene = new GameScene(null)
    const tracked = trackedSources(PROBLEM)
    scene.setProblemGoal(PROBLEM.goal)
    scene.setSeededSources(tracked)
    const state = deterministicState()
    // 初期キュー 2 個は問題ソースから引く (ビルド時の 2 回消費を再現)。
    state.nextBlocks = [tracked.pieceSource(), tracked.pieceSource()]
    expect(tracked.counts.pieceCalls).toBe(2)

    const holder: { saved: ResumeSave | null } = { saved: null }
    scene.onMoveBoundary = () => {
      const st = scene!.getState()
      if (st === null) return
      const candidate: ResumeSave = {
        kind: 'problemSingle',
        state: st,
        problem: PROBLEM,
        sources: { ...tracked.counts },
        kifu: scene!.kifuRecorder.snapshot(),
        lockedMoves: scene!.board.getLockedMoves(),
        pendingSevenRunKeys: scene!.board.getPendingSevenRunKeys(),
      }
      if (saveResume(candidate)) holder.saved = loadResume()
    }
    scene.initWithState(state)
    scene.board.tryHardDrop()
    await waitForCondition(() => {
      const s = holder.saved
      return (
        s !== null && s.kind === 'problemSingle' && s.lockedMoves.length === 1
      )
    })
    const saved = holder.saved
    if (saved === null || saved.kind !== 'problemSingle') {
      throw new Error('expected problemSingle save')
    }
    expect(saved.problem).toEqual(PROBLEM)
    // 補充でソース消費が進み、保存値は実呼び出し回数と一致する。
    expect(saved.sources.pieceCalls).toBe(tracked.counts.pieceCalls)
    expect(saved.sources.pieceCalls).toBeGreaterThan(2)
    expect(saved.lockedMoves).toHaveLength(1)
    expect(Array.isArray(saved.pendingSevenRunKeys)).toBe(true)
  })

  it('E-08 (差し替え期待): 初期スポーンでも境界保存が起き、復元すると開始直後と等価になる', () => {
    scene = new GameScene(null)
    const captured: ResumeSave[] = []
    scene.onMoveBoundary = () => {
      const saved = persistSingle(scene!)
      if (saved) captured.push(saved)
    }
    const initial = deterministicState()
    scene.initWithState(clone(initial))
    expect(captured.length).toBeGreaterThanOrEqual(1)
    const save = captured[0]
    if (save.kind !== 'single') throw new Error('expected single')
    // 復元した局面は開始直後の局面 (盤面・落下ピース・Next) と等価。
    expect(save.state.board).toEqual(initial.board)
    expect(save.state.fallingBlock?.cells?.[0].value).toBe(1)
    expect(save.state.nextBlocks.map(p => p.cells[0].value)).toEqual([2, 3])
  })

  it('E-10: 保存が失敗 (setItem throw) してもゲームは進行し、次の境界で正常に保存される', async () => {
    scene = new GameScene(null)
    const captured: ResumeSave[] = []
    scene.onMoveBoundary = () => {
      const saved = persistSingle(scene!)
      if (saved) captured.push(saved)
    }
    scene.initWithState(deterministicState())
    const base = captured.length

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    scene.board.tryHardDrop()
    // 境界は発火するが保存は失敗する。ゲーム自体は例外なく進む。
    await waitForCondition(
      () => scene!.board.getState()?.fallingBlock?.cells?.[0].value === 2
    )
    await wait(50)
    expect(captured.length).toBe(base)
    expect(scene.getState()?.status).toBe('playing')

    vi.restoreAllMocks()
    scene.board.tryHardDrop()
    await waitForCondition(() => captured.length > base)
    expect(loadResume()).not.toBeNull()
  })

  it('E-11: 境界保存はライブ state を mutate せず、読み戻した候補は以後の進行に影響されない', async () => {
    scene = new GameScene(null)
    const captured: ResumeSave[] = []
    scene.onMoveBoundary = () => {
      const saved = persistSingle(scene!)
      if (saved) captured.push(saved)
    }
    scene.initWithState(deterministicState())
    scene.board.tryHardDrop()
    await waitForCondition(() => captured.length >= 2)
    const save = captured[captured.length - 1]
    if (save.kind !== 'single') throw new Error('expected single')
    const atBoundary = clone(save.state)
    // 読み戻し候補はライブ state と参照を共有しない。
    expect(save.state).not.toBe(scene.getState())
    // ライブ盤面をさらに進めても、保存済み候補は保存時点のまま。
    scene.board.tryHardDrop()
    await waitForCondition(() => captured.length >= 3)
    expect(save.state).toEqual(atBoundary)
  })

  it('E-12: playing で保存された save でも復元は常に paused で入り、update でも物理が進まない', () => {
    // レビュー判定 (c) への追従: 期待は「保存される status が paused」
    // ではなく「復元は常に paused で入る」。保存時の status は playing
    // のままでよく、復元経路 (main の resumePendingContinue が開始前に
    // 呼ぶ normalizeResumeSaveStatusesToPaused) が paused へ寄せる。
    // togglePause 自体には手を入れない (Issue #342 の既存仕様のまま)。
    const save: ResumeSave = {
      kind: 'single',
      state: deterministicState({ status: 'playing' }),
      kifu: new GameScene(null).kifuRecorder.snapshot(),
    }
    const loaded = deserializeResumeSave(serializeResumeSave(save))
    if (loaded === null || loaded.kind !== 'single') {
      throw new Error('round trip failed')
    }
    expect(loaded.state.status).toBe('playing') // 保存値は playing のまま。
    normalizeResumeSaveStatusesToPaused(loaded)
    scene = new GameScene(null)
    scene.initWithState(loaded.state)
    const before = clone(scene.getState()!)
    for (let i = 0; i < 10; i++) scene.update(ticker(16))
    expect(scene.getState()?.status).toBe('paused')
    expect(scene.getState()?.fallingBlock?.row).toBe(before.fallingBlock?.row)
    // 再開は P (togglePause) で初めて起きる。
    scene.board.togglePause()
    expect(scene.getState()?.status).toBe('playing')
  })
})

describe('レジューム境界保存 (Issue #372、E-04 / E-05 対戦)', () => {
  let battle: BattleScene | null = null
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    if (battle && !battle.destroyed) battle.destroy()
    battle = null
    localStorage.clear()
  })

  it('E-04: P1 / P2 どちらの境界でも kind=battle が保存され、両盤面のその時点を含む', async () => {
    const captured: ResumeSave[] = []
    battle = new BattleScene(
      {
        onMoveBoundary: () => {
          const saved = persistBattle(battle!)
          if (saved) captured.push(saved)
        },
      },
      null,
      { matchSeed: 4242 }
    )
    battle.beginNewMatch()
    battle.initWithStates(deterministicState(), deterministicState())
    const base = captured.length
    expect(base).toBeGreaterThanOrEqual(1)

    battle.p1.tryHardDrop()
    await waitForCondition(() => captured.length > base)
    let save = captured[captured.length - 1]
    if (save.kind !== 'battle') throw new Error('expected battle')
    expect(save.p1.board[9][2]).toBe(1) // P1 の落下が反映される。
    expect(save.p2).toEqual(clone(battle.p2.getState())) // 相手はその時点のまま。

    const afterP1 = captured.length
    battle.p2.tryHardDrop()
    await waitForCondition(() => captured.length > afterP1)
    save = captured[captured.length - 1]
    if (save.kind !== 'battle') throw new Error('expected battle')
    expect(save.p2.board[9][2]).toBe(1)
    expect(save.matchSeed).toBe(4242)
  })

  it('E-05: 問題対戦の境界で problemBattle (garbageEnabled / 両 sources) が保存される', async () => {
    const t1 = trackedSources(PROBLEM)
    const t2 = trackedSources(PROBLEM)
    battle = new BattleScene({}, null, { matchSeed: 99 })
    battle.setProblemGoal(PROBLEM.goal)
    battle.setGarbageEnabled(false)
    battle.setSeededSources(t1, t2)
    const s1 = deterministicState()
    const s2 = deterministicState()
    s1.nextBlocks = [t1.pieceSource(), t1.pieceSource()]
    s2.nextBlocks = [t2.pieceSource(), t2.pieceSource()]

    let saved: ResumeSave | null = null
    battle.initWithStates(s1, s2)
    const candidate: ResumeSave = {
      kind: 'problemBattle',
      p1: battle.p1.getState()!,
      p2: battle.p2.getState()!,
      problem: PROBLEM,
      sources: { p1: { ...t1.counts }, p2: { ...t2.counts } },
      garbageEnabled: battle.getGarbageEnabled(),
      kifu: battle.kifuRecorder.snapshot(),
      lockedMoves: {
        p1: battle.p1.getLockedMoves(),
        p2: battle.p2.getLockedMoves(),
      },
      pendingSevenRunKeys: {
        p1: battle.p1.getPendingSevenRunKeys(),
        p2: battle.p2.getPendingSevenRunKeys(),
      },
    }
    expect(saveResume(candidate)).toBe(true)
    saved = loadResume()
    if (saved === null || saved.kind !== 'problemBattle') {
      throw new Error('expected problemBattle save')
    }
    expect(saved.garbageEnabled).toBe(false)
    expect(saved.sources.p1.pieceCalls).toBe(2)
    expect(saved.sources.p2.pieceCalls).toBe(2)
  })
})

describe('境界の否定 (Issue #372、E-06 / E-07)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('E-06/E-07: ロック直後・連鎖途中では境界は発火せず、スポーンで初めて発火する', async () => {
    const events: string[] = []
    let slot: GameState | null = null
    pb = new PlayerBoard(
      {
        onPieceLocked: () => events.push('locked'),
        onPieceSpawned: () => {
          events.push('spawned')
          slot = clone(pb!.getState()!)
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 800 }
    )
    const state = createInitialGameState()
    state.mode = 'scoreAttack'
    state.board[9][0] = 3
    state.fallingBlock = {
      value: 4,
      col: 1,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    state.nextBlocks = [singleCellPiece(5), singleCellPiece(6)]
    pb.initWithState(state)
    events.length = 0 // 初期スポーン観測を捨てる。
    slot = null

    pb.tryHardDrop() // 3+4=7 で消去 → 連鎖シーケンス (800ms 遅延)。
    await waitForCondition(() => events.includes('locked'))
    await wait(150)
    // ロック済み・連鎖途中: まだスポーン境界は来ていない。
    expect(events).not.toContain('spawned')
    expect(slot).toBeNull()

    await waitForCondition(() => events.includes('spawned'))
    expect(slot).not.toBeNull()
    expect(slot!.board[9][0]).toBeNull() // 消去が解決した後の局面で初めて保存される。
  })
})

describe('保存 → 再読込での局面復元 (Issue #372、F 系)', () => {
  let scene: GameScene | null = null
  let restoredScene: GameScene | null = null
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    for (const s of [scene, restoredScene]) {
      if (s && !s.board.destroyed) s.destroy()
    }
    scene = null
    restoredScene = null
    localStorage.clear()
  })

  /** codec 往復した single save の state を返す (再読込相当)。 */
  function roundTripState(save: ResumeSave): GameState {
    const restored = deserializeResumeSave(serializeResumeSave(save))
    if (restored === null || restored.kind !== 'single') {
      throw new Error('round trip failed')
    }
    return restored.state
  }

  it('F-01: 盤面・スコア・手数・経過・干ばつ・保留お邪魔・マーク・はみ出しが保存時点と一致する', () => {
    const rich = deterministicState({ status: 'paused' })
    rich.board[9][0] = 1
    rich.board[9][1] = 2
    rich.board[9][2] = 3
    rich.board[8][2] = 4
    rich.garbageCells = rich.board.map(row => row.map(() => false))
    rich.garbageCells[9][1] = true
    rich.pendingGarbage = [4, 5]
    rich.overflowCells = [{ value: 6, col: 0, row: -1 }]
    rich.score = 123
    rich.elapsedMs = 4567
    rich.moves = 3
    rich.clearsSinceSeven = 9
    rich.fallingBlock = {
      value: 2,
      col: 2,
      row: 3.5,
      velocity: 1.25,
      cells: [{ value: 2, dCol: 0, dRow: 0 }],
    }
    const save: ResumeSave = {
      kind: 'single',
      state: rich,
      kifu: new GameScene(null).kifuRecorder.snapshot(),
    }
    const restoredState = roundTripState(save)
    const expected = clone(restoredState)
    restoredScene = new GameScene(null)
    restoredScene.initWithState(restoredState)
    expect(restoredScene.getState()).toEqual(expected)
  })

  it('F-02: playing で保存された save でも復元したランは paused で入り、update を回しても進まず、togglePause で初めて再開する', () => {
    // MUST-1 / 判定 (c): ポーズ入りは保存時の status に依存しない。
    // 復元経路が load 済みコピーを paused へ正規化してから開始する。
    const save = makePausedSingleSave()
    if (save.kind === 'single') save.state.status = 'playing'
    const loaded = deserializeResumeSave(serializeResumeSave(save))
    if (loaded === null || loaded.kind !== 'single') {
      throw new Error('round trip failed')
    }
    normalizeResumeSaveStatusesToPaused(loaded)
    const state = loaded.state
    restoredScene = new GameScene(null)
    restoredScene.initWithState(state)
    expect(restoredScene.getState()?.status).toBe('paused')
    const rowBefore = restoredScene.getState()?.fallingBlock?.row
    for (let i = 0; i < 20; i++) restoredScene.update(ticker(16))
    expect(restoredScene.getState()?.fallingBlock?.row).toBe(rowBefore)
    restoredScene.board.togglePause()
    expect(restoredScene.getState()?.status).toBe('playing')
  })

  it('F-03: fallingBlock=null の中断局面はポーズ解除の回復スポーンで Next 先頭が落ち、キューが補充される', () => {
    const tracked = trackedSources(PROBLEM)
    const state = deterministicState({ status: 'paused' })
    state.fallingBlock = null
    state.nextBlocks = [singleCellPiece(6), singleCellPiece(5)]
    const expectedRefill = createPieceSource(PROBLEM)()
    restoredScene = new GameScene(null)
    restoredScene.setSeededSources(tracked)
    restoredScene.initWithState(clone(state))
    expect(restoredScene.getState()?.fallingBlock).toBeNull()
    restoredScene.board.togglePause()
    const after = restoredScene.getState()!
    expect(after.fallingBlock?.cells?.[0].value).toBe(6) // 保存された Next 先頭。
    expect(after.nextBlocks[0].cells[0].value).toBe(5)
    expect(after.nextBlocks[1]).toEqual(expectedRefill) // 復元ソースから補充。
    expect(tracked.counts.pieceCalls).toBe(1) // 回復スポーンの補充は 1 回だけ。
  })

  it('F-04: 落下途中の保存 (小数 row / velocity) は落下ピースがそのまま保持される', () => {
    const state = deterministicState({ status: 'paused' })
    state.fallingBlock = {
      value: 3,
      col: 1,
      row: 2.75,
      velocity: 2.5,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    const save: ResumeSave = {
      kind: 'single',
      state,
      kifu: new GameScene(null).kifuRecorder.snapshot(),
    }
    const restoredState = roundTripState(save)
    restoredScene = new GameScene(null)
    restoredScene.initWithState(restoredState)
    expect(restoredScene.getState()?.fallingBlock).toEqual(state.fallingBlock)
  })

  it('F-05: problemSingle 復元後は問題目標が再設定され、達成で onProblemEnd が発火する', async () => {
    const onProblemEnd = vi.fn()
    restoredScene = new GameScene(null)
    restoredScene.onProblemEnd = onProblemEnd
    restoredScene.setProblemGoal({ type: 'make777' })
    const tracked = trackedSources(PROBLEM)
    restoredScene.setSeededSources(tracked)
    const state = deterministicState({ status: 'paused' })
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = {
      value: 7,
      col: 3,
      row: -2,
      velocity: 0,
      cells: [{ value: 7, dCol: 0, dRow: 0 }],
    }
    restoredScene.initWithState(state)
    restoredScene.board.restoreProblemProgress({
      lockedMoves: [],
      pendingSevenRunKeys: [],
    })
    expect(restoredScene.board.getProblemGoal()).toEqual({ type: 'make777' })
    restoredScene.board.togglePause()
    restoredScene.board.tryHardDrop()
    await waitForCondition(() => onProblemEnd.mock.calls.length > 0)
    expect(onProblemEnd.mock.calls[0][0].success).toBe(true)
  })

  it('F-08: 保存 → 時間を空けて復元しても elapsedMs は増えず、ポーズ滞留中も増えない', async () => {
    const state = deterministicState({
      status: 'paused',
      mode: 'timeAttack',
      elapsedMs: 5000,
    })
    const save: ResumeSave = {
      kind: 'single',
      state,
      kifu: new GameScene(null).kifuRecorder.snapshot(),
    }
    const restoredState = roundTripState(save)
    await wait(60) // 実時間を空ける。
    restoredScene = new GameScene(null)
    restoredScene.initWithState(restoredState)
    for (let i = 0; i < 10; i++) restoredScene.update(ticker(16))
    await wait(30)
    expect(restoredScene.getState()?.elapsedMs).toBe(5000)
  })

  function makePausedSingleSave(): ResumeSave {
    const s = new GameScene(null)
    const save: ResumeSave = {
      kind: 'single',
      state: deterministicState({ status: 'paused' }),
      kifu: s.kifuRecorder.snapshot(),
    }
    s.destroy()
    return save
  }
})

describe('対戦の復元 (Issue #372、F-06 / F-07)', () => {
  let battle: BattleScene | null = null
  afterEach(() => {
    if (battle && !battle.destroyed) battle.destroy()
    battle = null
    localStorage.clear()
  })

  it('F-06: 両盤面の盤面・スコア・手数・経過時間が保存時点と一致し、両盤面ともポーズで入る', () => {
    const live = new BattleScene({}, null, { matchSeed: 31337 })
    live.beginNewMatch()
    const a = deterministicState()
    const b = deterministicState()
    live.spawnInitialBlocks(a, b)
    live.initWithStates(a, b)
    const cursors = live.getSharedCursors()
    const p1Saved = clone(live.p1.getState()!)
    const p2Saved = clone(live.p2.getState()!)
    // 保存値は playing のまま。復元時に両盤面とも paused へ正規化する
    // (MUST-1: main の復元経路が initWithStates の前に適用する)。
    const resumeSave: ResumeSave = {
      kind: 'battle',
      p1: p1Saved,
      p2: p2Saved,
      matchSeed: 31337,
      cursors,
      kifu: live.kifuRecorder.snapshot(),
    }
    normalizeResumeSaveStatusesToPaused(resumeSave)
    expect(p1Saved.status).toBe('paused')
    expect(p2Saved.status).toBe('paused')
    live.destroy()

    battle = new BattleScene({}, null, { matchSeed: 1 })
    battle.restoreMatchPosition(31337, cursors)
    battle.initWithStates(clone(p1Saved), clone(p2Saved))
    expect(battle.p1.getState()).toEqual(p1Saved)
    expect(battle.p2.getState()).toEqual(p2Saved)
    expect(battle.p1.getState()?.status).toBe('paused')
    expect(battle.p2.getState()?.status).toBe('paused')
    expect(battle.isSettled()).toBe(false)
  })

  it('F-07: problemBattle 復元では目標・garbageEnabled・両者の lockedMoves が復元される', () => {
    battle = new BattleScene({}, null, { matchSeed: 55 })
    battle.setProblemGoal(PROBLEM.goal)
    battle.setGarbageEnabled(false)
    battle.initWithStates(
      deterministicState({ status: 'paused' }),
      deterministicState({ status: 'paused' })
    )
    const locked: ProblemMove[] = [
      { cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 },
    ]
    battle.p1.restoreProblemProgress({
      lockedMoves: locked,
      pendingSevenRunKeys: ['45,46,47'],
    })
    battle.p2.restoreProblemProgress({
      lockedMoves: [],
      pendingSevenRunKeys: [],
    })
    expect(battle.p1.getProblemGoal()).toEqual(PROBLEM.goal)
    expect(battle.p2.getProblemGoal()).toEqual(PROBLEM.goal)
    expect(battle.getGarbageEnabled()).toBe(false)
    expect(battle.p1.getLockedMoves()).toEqual(locked)
    expect(battle.p2.getLockedMoves()).toEqual([])
    expect(battle.p1.getPendingSevenRunKeys()).toEqual(['45,46,47'])
  })
})

describe('visibility / pagehide 相当の保存 (Issue #372、O-01 / O-02)', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    localStorage.clear()
  })

  it('O-01: 落下途中で persist を呼ぶと kind=single で現局面 (落下ピース込み) が保存される', () => {
    const scene = new GameScene(null)
    const state = deterministicState()
    state.fallingBlock = {
      value: 4,
      col: 1,
      row: 4.5,
      velocity: 1.5,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    scene.initWithState(state)
    const saved = persistSingle(scene)
    if (saved === null || saved.kind !== 'single') {
      throw new Error('expected single save')
    }
    expect(saved.state.fallingBlock?.row).toBe(4.5)
    expect(saved.state.fallingBlock?.velocity).toBe(1.5)
    scene.destroy()
  })

  it('O-02: 対戦中でも persist 経路は kind=battle を保存できる (従来は対戦は保存対象外)', () => {
    const battle = new BattleScene({}, null, { matchSeed: 8080 })
    battle.beginNewMatch()
    battle.initWithStates(deterministicState(), deterministicState())
    const saved = persistBattle(battle)
    if (saved === null || saved.kind !== 'battle') {
      throw new Error('expected battle save')
    }
    expect(saved.matchSeed).toBe(8080)
    battle.destroy()
  })
})
