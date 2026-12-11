/**
 * 落下ピースの回転アニメーション描画テスト (Issue #141)。
 *
 * 論理回転は入力の瞬間に適用されるが、描画は旧向きから新しい論理向きへ
 * ROTATION_ANIMATION_MS かけて補間される。BoardRenderer はセル集合の
 * 変化から回転を検知するため、入力イベントを知らなくても補間できる。
 * 時刻は constructor の `now` DI で決定論化する。
 *
 * - 回転直後: 相対角は ∓90° (旧向きと一致)。
 * - 経過とともに 0° へ収束し、以後は従来通り (角度 0)。
 * - 連続回転: 現在の見かけ角を引き継いで再始動する (跳ばない)。
 * - 横移動: 論理位置は即時適用され、回転補間はリスタートしない。
 * - 1 セルピース: 回転しても角度は付かない。
 */
import { describe, expect, it } from 'vitest'
import { BoardRenderer } from './BoardRenderer'
import { rotateFallingBlock } from '../game/piece'
import { ROTATION_ANIMATION_MS } from '../game/rotationAnimation'
import { CELL_SIZE } from '../constants/colors'
import { createInitialGameState, type GameState } from '../types/GameState'

/** 横ドミノが空中 (row=3) にある state。 */
function dominoState(): GameState {
  const state = createInitialGameState()
  state.fallingBlock = {
    value: 2,
    col: 2,
    row: 3,
    velocity: 0,
    cells: [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
    ],
  }
  return state
}

describe('BoardRenderer の回転アニメーション (Issue #141)', () => {
  it('RA-01: CW 回転直後は相対角 -90° から始まり、ROTATION_ANIMATION_MS で 0° に収束する', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)

    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update() // 回転を検知した draw (経過 0)。
    expect(renderer.fallingRotationAngleDeg).toBe(-90)

    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    // easeOutCubic(0.5) = 0.875 のため残りは -90 * 0.125。
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-11.25, 6)

    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    renderer.destroy()
  })

  it('RA-02: CCW 回転は +90° から始まる', () => {
    const now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'left')).toBe(true)
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(90)
    renderer.destroy()
  })

  it('RA-03: アニメーション中の連続回転は現在の見かけ角を引き継いで再始動する', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update()
    now += ROTATION_ANIMATION_MS / 2 // -11.25° まで進んだ時点で 2 回転目。
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update()
    // 現在角 (-11.25°) に新しい回転ぶん (-90°) を加えた -101.25° から再始動。
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-101.25, 6)

    now += ROTATION_ANIMATION_MS
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    renderer.destroy()
  })

  it('RA-04: アニメーション中の横移動では回転補間はリスタートしない', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update()
    now += ROTATION_ANIMATION_MS / 2
    state.fallingBlock!.col = 3 // 論理移動は即時適用される。
    renderer.update()
    // 角度は経過時間ぶん進んだ値のままで、-90° へは戻らない。
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-11.25, 6)
    renderer.destroy()
  })

  it('RA-05: 1 セルピースの回転では角度が付かない (コードパスは一様)', () => {
    let now = 1000
    const state = createInitialGameState()
    state.fallingBlock = { value: 1, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    now += ROTATION_ANIMATION_MS
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    renderer.destroy()
  })
})
