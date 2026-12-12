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
import type { Ticker } from 'pixi.js'
import { BoardRenderer } from './BoardRenderer'
import { PlayerBoard } from './PlayerBoard'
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

  it('RA-03b: 描画間に 2 回転入ると (180° 変化) 0 へ跳ばず -180° から補間が始まり 0 へ収束する', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    // 2 回の回転入力が 1 回の描画も挟まずに入る (ネット 180° 変化)。
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    renderer.update() // 変化を検知した draw: -180° から補間が始まる。
    expect(renderer.fallingRotationAngleDeg).toBe(-180)

    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    // easeOutCubic(0.5) = 0.875 のため残りは -180 * 0.125。
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-22.5, 6)

    now += ROTATION_ANIMATION_MS / 2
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

  it('RA-V01: 多点サンプリング — 角度は単調に 0 へ近づき、中間点は (-90, 0) の内側に厳密に入る', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'right')).toBe(true)
    const samples: number[] = []
    for (const elapsed of [0, 25, 50, 75, 100, 150]) {
      now = 1000 + elapsed
      renderer.update()
      samples.push(renderer.fallingRotationAngleDeg)
    }
    // easeOutCubic: t=0.25 → -90*(0.75^3)、t=0.5 → -11.25、t=0.75 → -90*(0.25^3)。
    expect(samples[0]).toBe(-90)
    expect(samples[1]).toBeCloseTo(-90 * 0.421875, 6)
    expect(samples[2]).toBeCloseTo(-11.25, 6)
    expect(samples[3]).toBeCloseTo(-90 * 0.015625, 6)
    expect(samples[4]).toBe(0)
    expect(samples[5]).toBe(0)
    // 中間点は区間の内側に厳密に入り、単調に 0 へ近づく。
    for (let i = 1; i <= 3; i++) {
      expect(samples[i]).toBeGreaterThan(-90)
      expect(samples[i]).toBeLessThan(0)
      expect(samples[i]).toBeGreaterThan(samples[i - 1])
    }
    renderer.destroy()
  })

  it('RA-V04: アニメーション途中の逆方向回転は現在の見かけ角から再始動し (+78.75°)、跳ばずに 0 へ収束する', () => {
    let now = 1000
    const state = dominoState()
    const renderer = new BoardRenderer(
      state,
      { cellSize: CELL_SIZE },
      () => now
    )
    renderer.update()

    expect(rotateFallingBlock(state, 'right')).toBe(true) // CW。
    renderer.update()
    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-11.25, 6)

    expect(rotateFallingBlock(state, 'left')).toBe(true) // 逆方向 (CCW) へ戻す。
    renderer.update() // 再始動した draw: 現在角 (-11.25°) + 90° から始まる。
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(78.75, 6)

    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(78.75 * 0.125, 6)

    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    renderer.destroy()
  })

  it('RA-V06: アニメーション途中で固定され次ピースがスポーンすると、新ピースの角度は 0 (傾きを引き継がない)', () => {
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
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBeCloseTo(-11.25, 6)

    // ハードドロップ相当の遷移: 落下ピースが消え (固定)、次ピースが現れる。
    state.fallingBlock = null
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    state.fallingBlock = {
      value: 5,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [
        { value: 5, dCol: 0, dRow: 0 },
        { value: 6, dCol: 1, dRow: 0 },
      ],
    }
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    now += ROTATION_ANIMATION_MS / 2
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
    renderer.destroy()
  })

  it('RA-V06b: ディレイ満了で固定される遷移でも、次ピースの角度は 0 になる', () => {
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
    now += 30 // アニメーション途中 (まだ角度が残っている)。
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBeLessThan(0)
    expect(renderer.fallingRotationAngleDeg).toBeGreaterThan(-90)

    // 満了固定相当の遷移: 落下ピースが消え、次ピースが現れる。
    state.fallingBlock = null
    renderer.update()
    state.fallingBlock = {
      value: 4,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    renderer.update()
    expect(renderer.fallingRotationAngleDeg).toBe(0)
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

describe('回転アニメーション中のポーズ (Issue #141)', () => {
  it('PS-V02: ポーズ中も角度は有効範囲 [-90, 0] を出ず論理状態は影響を受けず、再開後に 0 へ収束する', async () => {
    const state = dominoState()
    const pb = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    const ticker = (deltaMS: number): Ticker =>
      ({ deltaMS }) as unknown as Ticker
    const rendererOf = (): BoardRenderer =>
      (pb as unknown as { renderer: BoardRenderer }).renderer

    pb.update(ticker(16))
    pb.tryRotate('right') // CW 回転 (論理状態は即時適用)。
    pb.update(ticker(16)) // レンダラが回転を検知した draw。
    expect(rendererOf().fallingRotationAngleDeg).toBe(-90)
    const cellsAfterRotate = JSON.stringify(state.fallingBlock?.cells)

    pb.togglePause()
    expect(state.status).toBe('paused')
    // 保証範囲: レンダラの時計は実時間 (performance.now) 駆動のため、
    // ポーズ中にアニメーションが進んで 0 へ収束し切ることはありうる
    // (ポーズで凍結する保証は無い)。ここで固定するのは「ポーズ中でも
    // 角度が有効範囲 [-90, 0] を出ず、逆行も跳躍もしない」ことと、
    // 下の「論理状態が影響を受けない」ことだけである。
    let lastAngle = -90
    for (let i = 0; i < 8; i++) {
      await new Promise(resolve => setTimeout(resolve, 30))
      pb.update(ticker(16))
      const angle = rendererOf().fallingRotationAngleDeg
      expect(angle).toBeGreaterThanOrEqual(-90)
      expect(angle).toBeLessThanOrEqual(0)
      expect(angle).toBeGreaterThanOrEqual(lastAngle) // 逆行しない。
      lastAngle = angle
    }
    expect(lastAngle).toBe(0)

    // 論理状態はポーズ前後で変わらない (固定も落下もしていない)。
    expect(JSON.stringify(state.fallingBlock?.cells)).toBe(cellsAfterRotate)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.board.flat().every(c => c === null)).toBe(true)

    pb.togglePause()
    pb.update(ticker(16))
    expect(rendererOf().fallingRotationAngleDeg).toBe(0)
    pb.destroy()
  })
})
