/**
 * 問題対戦 (Issue #169) の VersusScene テスト。
 *
 * VersusScene.test.ts と同じ流儀で、private メソッド (transferGarbage /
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
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VersusScene } from './VersusScene'
import type { PlayerBoard } from './PlayerBoard'
import { createInitialGameState } from '../types/GameState'
import { buildGameStateFromProblem } from '../game/problem'
import type {
  ProblemAttemptOutcome,
  ProblemDefinition,
} from '../types/Problem'

interface VersusSceneInternals {
  transferGarbage(from: PlayerBoard, to: PlayerBoard): void
  handleProblemEnd(
    side: 'p1' | 'p2',
    outcome: ProblemAttemptOutcome
  ): void
}
function internals(scene: VersusScene): VersusSceneInternals {
  return scene as unknown as VersusSceneInternals
}

/** PlayerBoard の private pendingGarbageOut を直接積む補助 (既存テストと同型)。 */
function setPending(pb: PlayerBoard, n: number): void {
  ;(pb as unknown as { pendingGarbageOut: number }).pendingGarbageOut = n
}

describe('VersusScene の問題対戦 (Issue #169)', () => {
  let scene: VersusScene | null = null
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
      versus: true,
    }
    const b1 = buildGameStateFromProblem(problem)
    const b2 = buildGameStateFromProblem(problem)
    expect(b1.ok).toBe(true)
    expect(b2.ok).toBe(true)
    if (!b1.ok || !b2.ok) return

    scene = new VersusScene({})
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
    scene = new VersusScene({})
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
    scene = new VersusScene({})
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
    scene = new VersusScene({ onP1Win, onP2Win, onProblemEnd })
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
    const scene2 = new VersusScene({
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

  it('P169-VS-05: setProblemGoal は両盤面へ伝播し、null で両方解除される', () => {
    scene = new VersusScene({})
    scene.initWithStates(createInitialGameState(), createInitialGameState())
    const goal = { type: 'make777' } as const
    scene.setProblemGoal(goal)
    expect(scene.p1.getProblemGoal()).toEqual(goal)
    expect(scene.p2.getProblemGoal()).toEqual(goal)
    scene.setProblemGoal(null)
    expect(scene.p1.getProblemGoal()).toBeNull()
    expect(scene.p2.getProblemGoal()).toBeNull()
  })
})
