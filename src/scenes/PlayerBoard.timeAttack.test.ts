/**
 * タイムアタック / スコアアタックの PlayerBoard 統合テスト (Issue #108)。
 *
 * - タイムアタック: 777 を形成する消去ステップでランが終了する
 *   (status='cleared'、onTimeAttackComplete 発火、次スポーンなし)。
 * - お題モードで同じ消去をしても終了しない (モード直交性)。
 * - 経過時間は playing の間だけ進み、ポーズで止まる。
 * 連鎖は chainStepDelayMs=0 の DI で即時完了させる (既存テストと同じ流儀)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/**
 * col2 の row7/row8 に 7 があり、落下中の 7 が row6 に着地すると
 * 縦に 777 が成立する盤面。
 */
function sevenSetup(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 1 // 支え (着地列の最下段)
  // 着地行は row6 (row7 の 7 の上)。row を着地行以上にして即着地させる。
  state.fallingBlock = { value: 7, col: 2, row: 6, velocity: 0 }
  return state
}

describe('PlayerBoard のゲームモード (Issue #108)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('TA-01: タイムアタックで 777 を成立させるとランが終了する', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = sevenSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    // 終了後は次スポーンしない (fallingBlock は消えたまま)。
    expect(state.fallingBlock).toBeNull()
    // 777 は消えている。
    expect(state.board[7][2]).toBeNull()
    expect(state.board[8][2]).toBeNull()
  })

  it('TA-02: お題モードで同じ 777 消去をしても終了せず、次スポーンして続く', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('puzzle')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-03: スコアアタックで 777 消去をしても終了しない (エンドレス)', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('scoreAttack')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-04: タイムアタックで 777 でない消去では終了しない', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // 3+4 の通常消去が着地で成立する盤面。
    state.board[9][0] = 3
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.score).toBeGreaterThan(0)
  })

  it('TA-05: 経過時間は playing の間だけ進み、ポーズ中は止まる', () => {
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.fallingBlock = { value: 1, col: 0, row: 5, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(100))
    expect(state.elapsedMs).toBe(100)
    pb.update(ticker(50))
    expect(state.elapsedMs).toBe(150)

    state.status = 'paused'
    pb.update(ticker(1000))
    expect(state.elapsedMs).toBe(150)
  })
})
