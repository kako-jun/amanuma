/**
 * タイムアタック対戦の勝敗テスト (Issue #108)。
 *
 * 先に 777 を達成した側が勝ち、専用コールバック
 * (onP1TimeAttackWin / onP2TimeAttackWin) が発火する。
 * スコアアタック対戦は従来通り相手の gameover のみで決まるため、
 * 777 消去では勝敗が確定しないことも確認する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { VersusScene } from './VersusScene'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** 着地で col2 に縦 777 が成立する盤面 (PlayerBoard.timeAttack テストと同型)。 */
function sevenSetup(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 1
  state.fallingBlock = { value: 7, col: 2, row: 6, velocity: 0 }
  return state
}

function idleState(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  // 空中フェーズ (SPAWN_ROW) のまま止めておく (テスト中に着地しない)。
  state.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
  return state
}

describe('VersusScene のタイムアタック (Issue #108)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
  })

  it('VS108-01: P1 が先に 777 を達成すると P1 のタイムアタック勝ちになる', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = sevenSetup('timeAttack')
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    await wait(10)

    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(p1.status).toBe('cleared')
  })

  it('VS108-02: スコアアタックでは 777 消去でも勝敗は確定しない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win, onP1TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = sevenSetup('scoreAttack')
    const p2 = idleState('scoreAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    await wait(10)

    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p1.status).toBe('playing')
  })
})
