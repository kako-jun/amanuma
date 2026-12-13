/**
 * 問題対戦 (Issue #169) の BattleScene テスト。
 *
 * BattleScene.test.ts と同じ流儀で、private メソッド (transferGarbage /
 * handleProblemEnd) と private フィールド (pendingGarbageOut) へ
 * ブラケットアクセスで直接触り、入出力契約を決定的に固定する。
 *
 * 固定する振る舞い:
 * - 同じ問題から構築した 2 つの state は盤面・キューが一致しつつ独立参照。
 * - お邪魔 OFF の間は transferGarbage が消費だけして何も送らない
 *   (再び ON にしても残分が漏れない)。ON では従来通り届く。
 * - handleProblemEnd は成功側の勝ち / 失敗側の負けへ変換し、先着確定後は
 *   no-op。コールバックへは (side, outcome) がそのまま渡る。
 * - setProblemGoal は両盤面へ伝播し、null で両方解除される。
 * - 問題の成否で終わる手でも、その手の合計スコアのラダー分のお邪魔が
 *   終了通知より前に相手へ届く (お邪魔 ON のとき)。OFF では届かない。
 * - TimeAttackWin コールバックが指定されている場合、問題成功は
 *   onP*Win フォールバックではなくそちらへ届く (main.ts はその経路で
 *   問題の detailText を表示するため、この優先順位が表示の前提になる)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BattleScene } from './BattleScene'
import { createBattleRestartSource } from './battleRestartSource'
import type { PlayerBoard } from './PlayerBoard'
import { KeyboardManager } from '../input/KeyboardManager'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'
import { spawnNextBlock } from '../game/spawn'
import { singleCellPiece } from '../game/piece'
import { countSevens } from '../game/board'
import {
  buildGameStateFromProblem,
  createGarbageRng,
} from '../game/problem'
import { generateGarbageValue } from '../game/seededRng'
import type {
  ProblemAttemptOutcome,
  ProblemDefinition,
} from '../types/Problem'

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** 状態変化ベースの完了待ち (BattleScene.test.ts の waitForCondition と同型)。 */
async function waitForCondition(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!cond()) {
    if (Date.now() > deadline) {
      throw new Error('waitForCondition: 条件が満たされなかった')
    }
    await wait(5)
  }
}

interface BattleSceneInternals {
  transferGarbage(from: PlayerBoard, to: PlayerBoard): void
  handleProblemEnd(
    side: 'p1' | 'p2',
    outcome: ProblemAttemptOutcome
  ): void
}
function internals(scene: BattleScene): BattleSceneInternals {
  return scene as unknown as BattleSceneInternals
}

/** PlayerBoard の private pendingGarbageOut を直接積む補助 (既存テストと同型)。 */
function setPending(pb: PlayerBoard, n: number): void {
  ;(pb as unknown as { pendingGarbageOut: number }).pendingGarbageOut = n
}

describe('BattleScene の問題対戦 (Issue #169)', () => {
  let scene: BattleScene | null = null
  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('P169-VS-01: 同じ問題から構築した 2 state は盤面とキューが一致し、参照は独立している', () => {
    const problem: ProblemDefinition = {
      version: 1,
      id: 'vs-problem',
      cols: 5,
      rows: 10,
      seed: 'vs-seed',
      goal: { type: 'make777' },
      battle: true,
    }
    const b1 = buildGameStateFromProblem(problem)
    const b2 = buildGameStateFromProblem(problem)
    expect(b1.ok).toBe(true)
    expect(b2.ok).toBe(true)
    if (!b1.ok || !b2.ok) return

    scene = new BattleScene({})
    scene.initWithStates(b1.value.state, b2.value.state)
    const s1 = scene.p1.getState()
    const s2 = scene.p2.getState()
    expect(s1).not.toBeNull()
    expect(s2).not.toBeNull()
    if (s1 === null || s2 === null) return
    expect(s2.board).toEqual(s1.board)
    expect(s2.nextBlocks).toEqual(s1.nextBlocks)
    expect(s1.board).not.toBe(s2.board)
    expect(s1.nextBlocks).not.toBe(s2.nextBlocks)

    // 片方を書き換えても他方へ漏れない。
    const before = s2.board[9][0]
    s1.board[9][0] = before === 5 ? 6 : 5
    expect(s2.board[9][0]).toBe(before)
  })

  it('P169-VS-02: お邪魔 OFF では transferGarbage は消費だけして何も送らず、再 ON 後も残分は漏れない', () => {
    scene = new BattleScene({})
    scene.initWithStates(createInitialGameState(), createInitialGameState())
    scene.setGarbageEnabled(false)

    setPending(scene.p1, 3)
    internals(scene).transferGarbage(scene.p1, scene.p2)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    // 溜まっていた分は消費済み (0) になっている。
    expect(scene.p1.consumePendingGarbage()).toBe(0)

    // 再び ON にして転送しても、OFF の間に消えた分は届かない。
    scene.setGarbageEnabled(true)
    internals(scene).transferGarbage(scene.p1, scene.p2)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
  })

  it('P169-VS-03: お邪魔 ON では溜まった分が相手へ届き、値は 1..6 の範囲', () => {
    scene = new BattleScene({})
    scene.initWithStates(createInitialGameState(), createInitialGameState())
    scene.setGarbageEnabled(true)

    setPending(scene.p1, 3)
    internals(scene).transferGarbage(scene.p1, scene.p2)
    const received = scene.p2.getPendingGarbageIn()
    expect(received).toHaveLength(3)
    for (const v of received) {
      expect(v).toBeGreaterThanOrEqual(1)
      expect(v).toBeLessThanOrEqual(6)
    }
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('P169-VS-04: handleProblemEnd は成功側の勝ち・失敗側の負けへ変換し、(side, outcome) をそのまま通知し、2 回目は勝敗に影響しない', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onProblemEnd = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win, onProblemEnd })
    scene.initWithStates(createInitialGameState(), createInitialGameState())

    const outcome: ProblemAttemptOutcome = {
      success: true,
      movesUsed: 3,
      score: 120,
    }
    internals(scene).handleProblemEnd('p1', outcome)
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd.mock.calls[0][0]).toBe('p1')
    // outcome は同じオブジェクト参照で渡る。
    expect(onProblemEnd.mock.calls[0][1]).toBe(outcome)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()

    // 先着確定後の 2 回目は勝敗を覆さない。
    internals(scene).handleProblemEnd('p2', {
      success: true,
      movesUsed: 1,
      score: 999,
    })
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()

    // 失敗ケース: 失敗した側の相手が勝つ。
    const onP1Win2 = vi.fn()
    const onP2Win2 = vi.fn()
    const onProblemEnd2 = vi.fn()
    const scene2 = new BattleScene({
      onP1Win: onP1Win2,
      onP2Win: onP2Win2,
      onProblemEnd: onProblemEnd2,
    })
    try {
      scene2.initWithStates(
        createInitialGameState(),
        createInitialGameState()
      )
      const failure: ProblemAttemptOutcome = {
        success: false,
        movesUsed: 9,
        score: 10,
      }
      internals(scene2).handleProblemEnd('p1', failure)
      expect(onProblemEnd2).toHaveBeenCalledTimes(1)
      expect(onProblemEnd2.mock.calls[0][0]).toBe('p1')
      expect(onProblemEnd2.mock.calls[0][1]).toBe(failure)
      expect(onP2Win2).toHaveBeenCalledTimes(1)
      expect(onP1Win2).not.toHaveBeenCalled()
    } finally {
      scene2.destroy()
    }
  })

  it('P169-VS-08: TimeAttackWin 指定時は問題成功が onP*Win ではなく onP*TimeAttackWin へ届き、onProblemEnd が先に発火する', () => {
    // main.ts は onProblemEnd で lastProblemOutcome を保持し、
    // onP*TimeAttackWin がそれを見て detailText を組む。よって
    // (1) 成功は TimeAttackWin を優先し、(2) onProblemEnd が
    // TimeAttackWin より先に発火することが表示の前提条件になる。
    const order: string[] = []
    const record =
      (name: string) =>
      (): void => {
        order.push(name)
      }
    scene = new BattleScene({
      onP1Win: record('onP1Win'),
      onP2Win: record('onP2Win'),
      onP1TimeAttackWin: record('onP1TimeAttackWin'),
      onP2TimeAttackWin: record('onP2TimeAttackWin'),
      onProblemEnd: record('onProblemEnd'),
    })
    scene.initWithStates(createInitialGameState(), createInitialGameState())

    internals(scene).handleProblemEnd('p1', {
      success: true,
      movesUsed: 3,
      score: 120,
    })
    expect(order).toEqual(['onProblemEnd', 'onP1TimeAttackWin'])

    // P2 成功側も対称に TimeAttackWin が優先される。
    order.length = 0
    const scene2 = new BattleScene({
      onP1Win: record('onP1Win'),
      onP2Win: record('onP2Win'),
      onP1TimeAttackWin: record('onP1TimeAttackWin'),
      onP2TimeAttackWin: record('onP2TimeAttackWin'),
      onProblemEnd: record('onProblemEnd'),
    })
    try {
      scene2.initWithStates(
        createInitialGameState(),
        createInitialGameState()
      )
      internals(scene2).handleProblemEnd('p2', {
        success: true,
        movesUsed: 5,
        score: 340,
      })
      expect(order).toEqual(['onProblemEnd', 'onP2TimeAttackWin'])
    } finally {
      scene2.destroy()
    }
  })

  it('P169-VS-05: setProblemGoal は両盤面へ伝播し、null で両方解除される', () => {
    scene = new BattleScene({})
    scene.initWithStates(createInitialGameState(), createInitialGameState())
    const goal = { type: 'make777' } as const
    scene.setProblemGoal(goal)
    expect(scene.p1.getProblemGoal()).toEqual(goal)
    expect(scene.p2.getProblemGoal()).toEqual(goal)
    scene.setProblemGoal(null)
    expect(scene.p1.getProblemGoal()).toBeNull()
    expect(scene.p2.getProblemGoal()).toBeNull()
  })

  it('P169-VS-06: R リスタートで両盤面のライブソース (配布列 + お邪魔 RNG) が再構築した問題へ再バインドされ、配布列とお邪魔列が先頭から再現される (レビュー MUST-1)', async () => {
    // シングル側 GS-02 と同じ問題 (空盤面 + 5/6 交互配布 + シード)。
    const problem: ProblemDefinition = {
      version: 1,
      id: 'rst-battle',
      cols: 5,
      rows: 10,
      board: Array.from({ length: 10 }, () => '.....'),
      seed: 'rst-seed',
      dealt: [5, 6, 5, 6, 5, 6, 5, 6].map(v => ({
        shape: 'single' as const,
        values: [v as BlockValue],
      })),
      goal: { type: 'make777' },
      battle: true,
    }
    type Sources = {
      pieceSource: () => GameState['nextBlocks'][number]
      garbageRng: () => number
    }
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    // main.ts の配線と同じ形: 2 回の build のソース一式を順に集め、
    // 揃った時点で latest へ差し替える。プロバイダが restart へ渡す。
    let latest: { p1: Sources; p2: Sources } | null = null
    const pending: Sources[] = []
    scene.setRestartSource(
      createBattleRestartSource(() => {
        const r = buildGameStateFromProblem(problem)
        if (!r.ok) return r
        pending.push({
          pieceSource: r.value.pieceSource,
          garbageRng: r.value.garbageRng,
        })
        if (pending.length === 2) {
          latest = { p1: pending[0], p2: pending[1] }
          pending.length = 0
        }
        return { ok: true, state: r.value.state }
      })
    )
    scene.setRestartSourcesProvider(() => latest)
    const b1 = buildGameStateFromProblem(problem)
    const b2 = buildGameStateFromProblem(problem)
    if (!b1.ok || !b2.ok) throw new Error('problem build failed')
    latest = {
      p1: {
        pieceSource: b1.value.pieceSource,
        garbageRng: b1.value.garbageRng,
      },
      p2: {
        pieceSource: b2.value.pieceSource,
        garbageRng: b2.value.garbageRng,
      },
    }
    scene.setProblemGoal(problem.goal)
    scene.setSeededSources(
      { pieceSource: b1.value.pieceSource, garbageRng: b1.value.garbageRng },
      { pieceSource: b2.value.pieceSource, garbageRng: b2.value.garbageRng }
    )
    spawnNextBlock(b1.value.state, Math.random, b1.value.pieceSource)
    spawnNextBlock(b2.value.state, Math.random, b2.value.pieceSource)
    scene.initWithStates(b1.value.state, b2.value.state)

    // P1 のランを進める: 1 手ロックして配布列を消費し、お邪魔 RNG も進める。
    scene.p1.tryHardDrop()
    await waitForCondition(
      () =>
        scene!.p1.getMovesUsed() === 1 &&
        scene!.p1.getState()?.fallingBlock !== null
    )
    scene.p1.garbageReceived(2)

    const keyboard = new KeyboardManager()
    keyboard.attach(window)
    const unsub = scene.attachInputs(keyboard, null)
    try {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'r',
          bubbles: true,
          cancelable: true,
        })
      )
      const p1State = scene.p1.getState()
      const p2State = scene.p2.getState()
      expect(p1State).not.toBeNull()
      expect(p2State).not.toBeNull()
      if (p1State === null || p2State === null) return
      // 両盤面とも配布列が先頭から再現される (スポーン後のキュー)。
      expect(p1State.nextBlocks).toEqual([
        singleCellPiece(6),
        singleCellPiece(5),
      ])
      expect(p2State.nextBlocks).toEqual([
        singleCellPiece(6),
        singleCellPiece(5),
      ])

      // P1 のお邪魔列も先頭から再現される (前ランの続きではない)。
      const freshGarbage = createGarbageRng('rst-seed')
      const expectedGarbage = Array.from({ length: 3 }, () =>
        generateGarbageValue(freshGarbage)
      )
      scene.p1.garbageReceived(3)
      expect(scene.p1.getPendingGarbageIn()).toEqual(expectedGarbage)

      // リスタート後のロック補充も再バインドされたソースの続き
      // (配布 4 個目 = 6) で、前ランの消費済みソースではない。
      scene.p1.tryHardDrop()
      await waitForCondition(
        () =>
          scene!.p1.getMovesUsed() === 1 && p1State.fallingBlock !== null
      )
      expect(p1State.nextBlocks).toEqual([
        singleCellPiece(5),
        singleCellPiece(6),
      ])
    } finally {
      unsub()
      keyboard.detach()
    }
  })

  it('P169-VS-07: 問題終了手 (777 成功) でもその手のお邪魔が相手へ届く (ON: ラダー 1 個 / OFF: 0 個)', async () => {
    // P169-PB-01 と同じ構図: 盤面の 77 の横に 7 を落として横 777 を作る。
    // この手の合計スコアは 777 特別消去の 600 点で、Issue #166 の
    // しきい値ラダー (1 個目 >=200、2 個目 >=1000、以降 +1000 ごと) では
    // ちょうど 1 個になる (garbageCountForMoveScore(600) === 1)。
    const make777EndState = (): GameState => {
      const state = createInitialGameState()
      state.mode = 'scoreAttack'
      state.board[9][1] = 7
      state.board[9][2] = 7
      state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
      return state
    }

    // お邪魔 ON: 問題成功で終わる手の分が、終了通知の時点で既に
    // 相手の保留キューへ転送済みでなければならない (finishProblemIfDecided
    // の flushMoveGarbage が onProblemEnd より前に走る契約)。
    const onProblemEnd = vi.fn()
    const onP1Win = vi.fn()
    scene = new BattleScene({ onProblemEnd, onP1Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = make777EndState()
    scene.initWithStates(p1State, createInitialGameState())
    scene.setProblemGoal({ type: 'make777' })
    scene.setGarbageEnabled(true)

    scene.p1.tryHardDrop()
    await waitForCondition(() => onProblemEnd.mock.calls.length === 1)

    // 問題経路で成功終了したこと。
    expect(p1State.status).toBe('cleared')
    expect(p1State.score).toBe(600)
    expect(onProblemEnd.mock.calls[0][0]).toBe('p1')
    expect(onProblemEnd.mock.calls[0][1]).toEqual({
      success: true,
      movesUsed: 1,
      score: 600,
    })
    expect(onP1Win).toHaveBeenCalledTimes(1)
    // 終了手のお邪魔がラダー通りちょうど 1 個、値 1..6 で相手へ届く。
    const received = scene.p2.getPendingGarbageIn()
    expect(received).toHaveLength(1)
    expect(received[0]).toBeGreaterThanOrEqual(1)
    expect(received[0]).toBeLessThanOrEqual(6)
    // 送信側の保留は消費済み (二重送信しない)。
    expect(scene.p1.consumePendingGarbage()).toBe(0)

    // 対照 (お邪魔 OFF): 同じ問題終了手でも相手へは何も届かない。
    // P169-VS-02 は transferGarbage 単体の消費契約であり、問題終了
    // 経路のフラッシュは固定していないため、ここで対照として置く。
    const onProblemEndOff = vi.fn()
    const sceneOff = new BattleScene(
      { onProblemEnd: onProblemEndOff },
      null,
      { chainStepDelayMs: 0 }
    )
    try {
      const p1OffState = make777EndState()
      sceneOff.initWithStates(p1OffState, createInitialGameState())
      sceneOff.setProblemGoal({ type: 'make777' })
      sceneOff.setGarbageEnabled(false)

      sceneOff.p1.tryHardDrop()
      await waitForCondition(
        () => onProblemEndOff.mock.calls.length === 1
      )
      expect(p1OffState.status).toBe('cleared')
      expect(onProblemEndOff.mock.calls[0][1]).toEqual({
        success: true,
        movesUsed: 1,
        score: 600,
      })
      expect(sceneOff.p2.getPendingGarbageIn()).toHaveLength(0)
    } finally {
      sceneOff.destroy()
    }
  })
})

describe('BattleScene の問題対戦 (Issue #200: 決着後凍結と勝ち通知の遅延)', () => {
  let scene: BattleScene | null = null
  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  function ticker(deltaMS: number): import('pixi.js').Ticker {
    return { deltaMS } as unknown as import('pixi.js').Ticker
  }

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  it('P200-VS-01 [PRES]: 問題勝利の決着後は両盤面とも完全に凍結し、相手の落下中ブロックも動かない', async () => {
    const onProblemEnd = vi.fn()
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onProblemEnd, onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    // P1 は P169-VS-07 と同じ 777 成功局面。P2 は空中フェーズの
    // 落下中ブロックを持つプレイ中の盤面。
    const p1State = createInitialGameState()
    p1State.mode = 'scoreAttack'
    p1State.board[9][1] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    const p2State = createInitialGameState()
    p2State.mode = 'scoreAttack'
    p2State.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithStates(p1State, p2State)
    scene.setProblemGoal({ type: 'make777' })

    scene.p1.tryHardDrop()
    await waitForCondition(() => onProblemEnd.mock.calls.length === 1)
    expect(onProblemEnd.mock.calls[0][0]).toBe('p1')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()

    const frozenP1 = snapshot(p1State)
    const frozenP2 = snapshot(p2State)
    for (let i = 0; i < 50; i++) scene.update(ticker(1000))
    scene.p2.tryMove(1)
    scene.p2.tryDrop()
    scene.p2.tryHardDrop()
    scene.p2.togglePause()
    scene.p1.tryMove(1)
    scene.p1.tryHardDrop()
    await wait(50)
    for (let i = 0; i < 50; i++) scene.update(ticker(1000))

    expect(scene.p1.getState()).toEqual(frozenP1)
    expect(scene.p2.getState()).toEqual(frozenP2)
    expect(p2State.score).toBe(frozenP2.score)
    expect(p2State.elapsedMs).toBe(frozenP2.elapsedMs)
    // P2 の落下中ブロックは決着時点の位置のまま (進みも固定もしない)。
    expect(p2State.fallingBlock).toEqual(frozenP2.fallingBlock)
    expect(p2State.fallingBlock).not.toBeNull()
    expect(p2State.chainCount).toBe(frozenP2.chainCount)
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('P200-VS-03 [REG]: 相手の決着で両盤面は即時凍結するが勝ち通知は連鎖静定まで遅延し、進行中の連鎖は完走して自身の終了判定も評価される', async () => {
    const onProblemEnd = vi.fn()
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onProblemEnd, onP1Win, onP2Win }, null, {
      chainStepDelayMs: 100,
    })
    // P1 は些細なプレイ中盤面。P2 は P169-PB-03 と同じ 2 段連鎖局面
    // (1 段目 3+4 → 重力で縦 777 が 2 段目)。
    const p1State = createInitialGameState()
    p1State.mode = 'scoreAttack'
    p1State.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    const p2State = createInitialGameState()
    p2State.mode = 'scoreAttack'
    p2State.board[6][2] = 7
    p2State.board[7][2] = 7
    p2State.board[8][2] = 3
    p2State.board[8][3] = 4
    p2State.board[9][2] = 7
    p2State.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    scene.initWithStates(p1State, p2State)
    scene.setProblemGoal({ type: 'make777' })

    scene.p2.tryHardDrop()
    // 1 段目 (80 点) が確定し、2 段目が遅延中であることを観測してから
    // P1 側の決着を差し込む (2 つの連鎖を競合させない決定的構成)。
    const deadline = Date.now() + 5000
    while (p2State.score !== 80) {
      if (Date.now() > deadline) {
        throw new Error('P200-VS-03: 1 段目の消去が観測できなかった')
      }
      await wait(5)
    }
    internals(scene).handleProblemEnd('p1', {
      success: true,
      movesUsed: 1,
      score: 600,
    })

    // 決着確定の直後 (2 段目の遅延窓の中): 両盤面は凍結済みだが、
    // 勝ち通知は P2 の連鎖シーケンス静定まで遅延され、まだ来ない。
    // onProblemEnd は遅延対象ではないため P1 分は既に発火している。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd.mock.calls[0][0]).toBe('p1')
    // P2 は入力・タイマー面で凍結している: 入力試行で何も変わらない。
    const p2FallingAtDecision = p2State.fallingBlock
    scene.p2.tryMove(1)
    scene.p2.tryDrop()
    scene.p2.tryHardDrop()
    expect(p2State.fallingBlock).toEqual(p2FallingAtDecision)
    expect(p2State.score).toBe(80)

    // 静定後: 勝ち通知がちょうど 1 回届き、P2 の連鎖は打ち切られず
    // 完走する (2 段目 777 = 600×3 = 1800、合計 1880)。P2 自身の
    // 問題評価も完走中に評価され、'cleared' に確定して P2 分の
    // onProblemEnd も発火する。発火順は決定的: P1 分は直接呼び出しで
    // 同期発火済みであり、P2 分はそれ以降の連鎖完了時にしか来ない。
    await waitForCondition(() => onP1Win.mock.calls.length === 1)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p2State.score).toBe(1880)
    expect(countSevens(p2State)).toBe(0)
    expect(p2State.status).toBe('cleared')
    expect(onProblemEnd).toHaveBeenCalledTimes(2)
    expect(onProblemEnd.mock.calls.map(c => c[0])).toEqual(['p1', 'p2'])

    // リザルト表示後は完全停止: どちらの盤面も背後で変化しない。
    const frozenP1 = snapshot(p1State)
    const frozenP2 = snapshot(p2State)
    for (let i = 0; i < 20; i++) scene.update(ticker(100))
    await wait(50)
    expect(scene.p1.getState()).toEqual(frozenP1)
    expect(scene.p2.getState()).toEqual(frozenP2)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledTimes(2)
  })

  it('P200-VS-06 [REG]: 遅延した勝ち通知は決着側の outcome を運ぶ — 遅延中に相手側の onProblemEnd が発火しても、その outcome には化けない (レビュー M1)', async () => {
    // P200-VS-03 と同じ差し込み構成 (P2 の 2 段連鎖が進行中に P1 の
    // 決着を確定させる) を、決着側 outcome を名前付きオブジェクトで
    // 渡して再演する。P2 の連鎖完走で P2 自身の onProblemEnd も
    // 発火する (発火順 ['p1','p2']) が、静定後に届く勝ち通知が運ぶ
    // のは先着で決着を決めた P1 の outcome でなければならない。
    // 修正前は遅延通知が後勝ちで P2 の outcome を運んでいた。
    const p1Outcome: ProblemAttemptOutcome = {
      success: true,
      movesUsed: 3,
      score: 600,
    }
    const buildMatch = (
      callbacks: ConstructorParameters<typeof BattleScene>[0]
    ): { match: BattleScene; p2State: GameState } => {
      const match = new BattleScene(callbacks, null, {
        chainStepDelayMs: 100,
      })
      const p1State = createInitialGameState()
      p1State.mode = 'scoreAttack'
      p1State.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
      const p2State = createInitialGameState()
      p2State.mode = 'scoreAttack'
      p2State.board[6][2] = 7
      p2State.board[7][2] = 7
      p2State.board[8][2] = 3
      p2State.board[8][3] = 4
      p2State.board[9][2] = 7
      p2State.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
      match.initWithStates(p1State, p2State)
      match.setProblemGoal({ type: 'make777' })
      return { match, p2State }
    }
    /** P2 の 1 段目 (80 点) を観測してから P1 の決着を差し込む。 */
    const decideDuringP2Chain = async (
      match: BattleScene,
      p2State: GameState
    ): Promise<void> => {
      match.p2.tryHardDrop()
      const deadline = Date.now() + 5000
      while (p2State.score !== 80) {
        if (Date.now() > deadline) {
          throw new Error('P200-VS-06: 1 段目の消去が観測できなかった')
        }
        await wait(5)
      }
      internals(match).handleProblemEnd('p1', p1Outcome)
    }

    // (a) onP1Win 経路: 遅延勝ち通知は決着側の outcome そのものを運ぶ。
    const onProblemEnd = vi.fn()
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const built = buildMatch({ onProblemEnd, onP1Win, onP2Win })
    scene = built.match
    await decideDuringP2Chain(scene, built.p2State)
    // 遅延窓の中では勝ち通知はまだ来ない。
    expect(onP1Win).not.toHaveBeenCalled()

    await waitForCondition(() => onP1Win.mock.calls.length === 1)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
    // P2 自身の終了も評価され、onProblemEnd は ['p1','p2'] の順で
    // 発火している。P2 の outcome は値が明確に異なる (1 手・1880 点)。
    expect(onProblemEnd).toHaveBeenCalledTimes(2)
    expect(onProblemEnd.mock.calls.map(c => c[0])).toEqual(['p1', 'p2'])
    expect(onProblemEnd.mock.calls[0][1]).toBe(p1Outcome)
    const p2Outcome = onProblemEnd.mock.calls[1][1] as ProblemAttemptOutcome
    expect(p2Outcome).toEqual({ success: true, movesUsed: 1, score: 1880 })
    // 勝ち通知の引数は決着側の outcome オブジェクトそのものであり、
    // 遅延中に発火した P2 の outcome ではない。
    expect(onP1Win).toHaveBeenCalledWith(p1Outcome)
    expect(onP1Win.mock.calls[0][0]).toBe(p1Outcome)
    expect(onP1Win.mock.calls[0][0]).not.toBe(p2Outcome)
    expect(onP1Win.mock.calls[0][0]).not.toEqual(p2Outcome)

    // (b) TimeAttackWin 経路: 問題成功は onP*TimeAttackWin を優先する
    // ため (P169-VS-08)、遅延通知もそちらへ決着側の outcome を運ぶ。
    const onProblemEndB = vi.fn()
    const onP1WinB = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const builtB = buildMatch({
      onProblemEnd: onProblemEndB,
      onP1Win: onP1WinB,
      onP1TimeAttackWin,
    })
    try {
      await decideDuringP2Chain(builtB.match, builtB.p2State)
      expect(onP1TimeAttackWin).not.toHaveBeenCalled()
      await waitForCondition(
        () => onP1TimeAttackWin.mock.calls.length === 1
      )
      expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
      expect(onP1TimeAttackWin).toHaveBeenCalledWith(p1Outcome)
      expect(onP1TimeAttackWin.mock.calls[0][0]).toBe(p1Outcome)
      expect(onP1WinB).not.toHaveBeenCalled()
      expect(onProblemEndB.mock.calls.map(c => c[0])).toEqual(['p1', 'p2'])
    } finally {
      builtB.match.destroy()
    }
  })

  it('P200-VS-05: 連鎖静定前に新しい対戦へ差し替えると、保留中の勝ち通知は世代ガードで破棄され、新しい盤面は凍結されない', async () => {
    const onProblemEnd = vi.fn()
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onProblemEnd, onP1Win, onP2Win }, null, {
      chainStepDelayMs: 100,
    })
    // P200-VS-03 と同じ決着差し込み: P2 の 2 段連鎖が進行中に
    // P1 の決着を確定させ、勝ち通知を保留状態にする。
    const p1State = createInitialGameState()
    p1State.mode = 'scoreAttack'
    p1State.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    const p2State = createInitialGameState()
    p2State.mode = 'scoreAttack'
    p2State.board[6][2] = 7
    p2State.board[7][2] = 7
    p2State.board[8][2] = 3
    p2State.board[8][3] = 4
    p2State.board[9][2] = 7
    p2State.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    scene.initWithStates(p1State, p2State)
    scene.setProblemGoal({ type: 'make777' })

    scene.p2.tryHardDrop()
    const deadline = Date.now() + 5000
    while (p2State.score !== 80) {
      if (Date.now() > deadline) {
        throw new Error('P200-VS-05: 1 段目の消去が観測できなかった')
      }
      await wait(5)
    }
    internals(scene).handleProblemEnd('p1', {
      success: true,
      movesUsed: 1,
      score: 600,
    })
    expect(onP1Win).not.toHaveBeenCalled()

    // 静定前に新しい対戦へ差し替える (世代が進む)。
    const freshP1 = createInitialGameState()
    freshP1.mode = 'scoreAttack'
    freshP1.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    const freshP2 = createInitialGameState()
    freshP2.mode = 'scoreAttack'
    freshP2.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithStates(freshP1, freshP2)

    // 旧連鎖の残り遅延を十分に超えて待ち、更新も駆動する。
    await wait(1000)
    for (let i = 0; i < 10; i++) scene.update(ticker(100))
    await wait(50)

    // 保留中だった旧対戦の勝ち通知は決して発火しない。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    // 新しい対戦の盤面は凍結されていない: 経過時間が update で進む。
    const elapsedBefore = freshP1.elapsedMs ?? 0
    for (let i = 0; i < 5; i++) scene.update(ticker(100))
    expect(freshP1.elapsedMs ?? 0).toBeGreaterThan(elapsedBefore)
    expect(freshP1.status).toBe('playing')
  })

  it('P200-VS-04 [PRES]: 両盤面が同時に 777 を達成しても勝ち通知は 1 回だけで、両方とも cleared に確定し次スポーンしない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    scene = new BattleScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    // 両盤面とも P169-PB-01 と同じ make777 局面 (TC-150-23 の問題版)。
    const make777State = (): GameState => {
      const state = createInitialGameState()
      state.mode = 'scoreAttack'
      state.board[9][1] = 7
      state.board[9][2] = 7
      state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
      return state
    }
    const p1State = make777State()
    const p2State = make777State()
    scene.initWithStates(p1State, p2State)
    scene.setProblemGoal({ type: 'make777' })

    scene.p1.tryHardDrop()
    scene.p2.tryHardDrop()
    await wait(30)

    expect(p1State.status).toBe('cleared')
    expect(p2State.status).toBe('cleared')
    const winNotifications =
      onP1Win.mock.calls.length +
      onP2Win.mock.calls.length +
      onP1TimeAttackWin.mock.calls.length +
      onP2TimeAttackWin.mock.calls.length
    expect(winNotifications).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(p2State.fallingBlock).toBeNull()
  })
})
