/**
 * ReplayScene のテスト (Issue #168)。
 */
import { describe, expect, it, vi } from 'vitest'
import { createInitialGameState, type GameState } from '../types/GameState'
import { REPLAY_STEP_INTERVAL_MS, ReplayScene } from './ReplayScene'

function stateWith(score: number): GameState {
  const s = createInitialGameState()
  s.score = score
  s.board[9][0] = 3
  return s
}

describe('ReplayScene', () => {
  it('ステップ前後移動と自動送りが動く', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const initial = stateWith(0)
    const after1 = stateWith(70)
    const after2 = stateWith(140)
    scene.setReplay([initial], [[after1], [after2]])
    expect(scene.stepCount).toBe(3)
    expect(scene.currentStep).toBe(0)

    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)

    // 自動送り: 間隔ぶん進めると 1 手進み、末尾で止まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('対戦 (2 盤面) でも構築できる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(scene.stepCount).toBe(2)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })
})
