/**
 * レジューム復元のシーン統合テスト (Issue #372、基本分)。
 *
 * - BattleScene.restoreMatchPosition: カーソル保存 → 復元後の配布窓が
 *   未中断対戦の続きと一致すること (I-02 の土台)。
 * - GameScene.onMoveBoundary: スポーン境界でフックが発火すること。
 */
import { describe, expect, it } from 'vitest'
import { BattleScene } from './BattleScene'
import { GameScene } from './GameScene'
import { spawnNextBlock } from '../game/spawn'
import { createInitialGameState, type GameState } from '../types/GameState'

function freshState(): GameState {
  const state = createInitialGameState()
  state.difficulty = 'normal'
  return state
}

/** 配布窓 = [fallingBlock, nextBlocks[0], nextBlocks[1]] の深いコピー。 */
function distributionWindow(state: GameState): unknown {
  return JSON.parse(
    JSON.stringify([
      state.fallingBlock,
      state.nextBlocks[0],
      state.nextBlocks[1],
    ])
  ) as unknown
}

/** fallingBlock を null に戻して初期スポーンをもう 1 回引く。 */
function drawSpawnWindow(scene: BattleScene): { p1: unknown; p2: unknown } {
  const s1 = freshState()
  const s2 = freshState()
  scene.spawnInitialBlocks(s1, s2)
  return { p1: distributionWindow(s1), p2: distributionWindow(s2) }
}

describe('BattleScene レジューム復元 (Issue #372)', () => {
  it('I-02: restoreMatchPosition 後の配布列が未中断対戦の続きと一致する', () => {
    const live = new BattleScene({}, null, { matchSeed: 777 })
    live.beginNewMatch()
    drawSpawnWindow(live)
    drawSpawnWindow(live)
    const cursors = live.getSharedCursors()
    expect(cursors.p1Piece).toBeGreaterThan(0)
    expect(cursors.p2Piece).toBeGreaterThan(0)
    const expectedNext = drawSpawnWindow(live)

    const restored = new BattleScene({}, null, { matchSeed: 4242 })
    restored.restoreMatchPosition(777, cursors)
    expect(restored.getMatchSeed()).toBe(777)
    expect(restored.getSharedCursors()).toEqual(cursors)
    expect(drawSpawnWindow(restored)).toEqual(expectedNext)
    expect(restored.isSettled()).toBe(false)
  })

  it('I-07: restoreMatchPosition を二重に呼んでもカーソルは保存値ちょうど', () => {
    const scene = new BattleScene({}, null, { matchSeed: 99 })
    const cursors = { p1Piece: 10, p2Piece: 3, p1Garbage: 5, p2Garbage: 0 }
    scene.restoreMatchPosition(99, cursors)
    scene.restoreMatchPosition(99, cursors)
    expect(scene.getSharedCursors()).toEqual(cursors)
  })
})

describe('GameScene 境界フック (Issue #372)', () => {
  it('E: 初期スポーンでも onMoveBoundary が発火する (規則は一律 onPieceSpawned)', () => {
    const scene = new GameScene(null)
    let count = 0
    scene.onMoveBoundary = () => {
      count++
    }
    const state = freshState()
    spawnNextBlock(state, () => 0.5)
    expect(state.fallingBlock).not.toBeNull()
    scene.initWithState(state)
    expect(count).toBeGreaterThanOrEqual(1)
    scene.destroy()
  })
})
