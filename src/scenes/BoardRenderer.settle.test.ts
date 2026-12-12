/**
 * 重力で沈む積みセルの描画補間引き継ぎ (Issue #164)。
 *
 * ロック直後の settle (Issue #143) と連鎖重力 (Issue #107) は論理的に
 * 1 ステップ = 1 セルずつセルを沈める。旧描画はステップごとに補間
 * 状態を作り直していたため、描画位置が毎ステップ (セルサイズ − 14) px
 * 跳んでガクガクしていた。本テスト群は、BoardRenderer が補間状態
 * (描画位置・速度) を新しい論理位置へ引き継ぎ、バネがステップを跨いで
 * 連続すること、そして最終セルへ正確に収束することを固定する。
 * 論理側 (ChainRunner / board.ts) のタイミング・判定は対象外。
 */
import { describe, expect, it } from 'vitest'
import { BoardRenderer } from './BoardRenderer'
import { applyGravityStep, overflowPositionKey } from '../game/board'
import { createInitialGameState, type GameState } from '../types/GameState'
import { CELL_SIZE } from '../constants/colors'

function makeClock(startMs = 1000): {
  now: () => number
  advance: (ms: number) => void
} {
  let t = startMs
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
  }
}

interface CellVisualView {
  x: number
  y: number
  vx: number
  vy: number
}
interface BoardRendererInternals {
  visuals: Map<number, CellVisualView>
}
function rendererInternals(r: BoardRenderer): BoardRendererInternals {
  return r as unknown as BoardRendererInternals
}

function emptyState(): GameState {
  return createInitialGameState()
}

/** バネが目標位置へ収束するまで時計を進めながら描画する。 */
function settleFrames(
  renderer: BoardRenderer,
  clock: ReturnType<typeof makeClock>,
  frames = 120
): void {
  for (let i = 0; i < frames; i++) {
    clock.advance(16)
    renderer.update()
  }
}

describe('BoardRenderer の重力セル引き継ぎ (Issue #164)', () => {
  it('ST-01: 1 セル沈んだセルの visual は同一オブジェクトのまま新キーへ移る', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const before = rendererInternals(renderer).visuals.get(5 * state.cols + 0)
    expect(before).toBeDefined()
    expect(Math.abs(before!.y - 5 * CELL_SIZE)).toBeLessThan(0.5)

    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    const after = rendererInternals(renderer).visuals.get(6 * state.cols + 0)
    // 作り直しではなく、同じ補間状態が移し替えられていること。
    expect(after).toBe(before)
    expect(rendererInternals(renderer).visuals.has(5 * state.cols + 0)).toBe(
      false
    )
    renderer.destroy({ children: true })
  })

  it('ST-02: ステップ直後の描画位置は旧位置から連続する (テレポートしない)', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const settledY = rendererInternals(renderer).visuals.get(
      5 * state.cols + 0
    )!.y

    // 50ms 間隔の重力ステップを 3 回、描画フレームを挟みながら進める
    // (settle / 連鎖重力の実遷移)。各ステップ直後の描画 y は、前ステップ
    // の描画 y から 1 フレームのバネ移動ぶんしか進まない: 旧実装の
    // 作り直し (targetY - 14 への跳躍、約 34px の不連続) は起きない。
    let prevY = settledY
    for (let step = 0; step < 3; step++) {
      expect(applyGravityStep(state)).toBe(true)
      clock.advance(16)
      renderer.update()
      const visual = rendererInternals(renderer).visuals.get(
        (6 + step) * state.cols + 0
      )!
      expect(visual.y).toBeGreaterThan(prevY)
      expect(visual.y - prevY).toBeLessThan(20)
      prevY = visual.y
    }
    renderer.destroy({ children: true })
  })

  it('ST-03: 連続ステップの末尾では最終セルへ正確に収束する (残留オフセットなし)', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    while (applyGravityStep(state)) {
      clock.advance(16)
      renderer.update()
    }
    settleFrames(renderer, clock)
    const visual = rendererInternals(renderer).visuals.get(9 * state.cols + 0)!
    expect(Math.abs(visual.y - 9 * CELL_SIZE)).toBeLessThan(0.5)
    expect(Math.abs(visual.vy)).toBeLessThan(1)
    renderer.destroy({ children: true })
  })

  it('ST-04: 積み重なったランが一斉に沈んでも各セルの visual が取り違えられない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[6][1] = 1
    state.board[7][1] = 2
    state.board[8][1] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const v1 = rendererInternals(renderer).visuals.get(6 * state.cols + 1)
    const v2 = rendererInternals(renderer).visuals.get(7 * state.cols + 1)
    const v3 = rendererInternals(renderer).visuals.get(8 * state.cols + 1)

    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    expect(rendererInternals(renderer).visuals.get(7 * state.cols + 1)).toBe(v1)
    expect(rendererInternals(renderer).visuals.get(8 * state.cols + 1)).toBe(v2)
    expect(rendererInternals(renderer).visuals.get(9 * state.cols + 1)).toBe(v3)
    renderer.destroy({ children: true })
  })

  it('ST-05: はみ出しセルが 1 セルずつ沈んで盤面へ入るときも visual が引き継がれる', () => {
    const clock = makeClock()
    const state = emptyState()
    // 列 2 は (9,2) だけが埋まり、はみ出しが row 0 まで沈む余地がある。
    state.board[9][2] = 5
    state.overflowCells = [{ value: 2, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const overflowVisual = rendererInternals(renderer).visuals.get(
      overflowPositionKey(2, -1)
    )
    expect(overflowVisual).toBeDefined()

    // applyGravityStep ははみ出しを 1 セルだけ沈める: row -1 → row 0 は
    // 盤面内への遷移で、キーの空間がはみ出しキーから盤面キーへ変わる。
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[0][2]).toBe(2)
    clock.advance(16)
    renderer.update()

    expect(rendererInternals(renderer).visuals.get(0 * state.cols + 2)).toBe(
      overflowVisual
    )
    expect(
      rendererInternals(renderer).visuals.has(overflowPositionKey(2, -1))
    ).toBe(false)
    renderer.destroy({ children: true })
  })

  it('ST-06: setState を挟むと引き継ぎは起きず、新盤面は従来の生成挙動になる', () => {
    const clock = makeClock()
    const stateA = emptyState()
    stateA.board[5][0] = 5
    const renderer = new BoardRenderer(stateA, {}, clock.now)
    settleFrames(renderer, clock)
    const visualA = rendererInternals(renderer).visuals.get(5 * stateA.cols + 0)

    const stateB = emptyState()
    stateB.board[6][0] = 5
    renderer.setState(stateB)
    clock.advance(16)
    renderer.update()

    const visualB = rendererInternals(renderer).visuals.get(6 * stateB.cols + 0)
    expect(visualB).toBeDefined()
    expect(visualB).not.toBe(visualA)
    // 従来の生成位置 (targetY - 14) からバネで落ち着く途中であること。
    expect(visualB!.y).toBeLessThan(6 * CELL_SIZE - 5)
    renderer.destroy({ children: true })
  })

  it('ST-07: 上限を超えるジャンプ (手構築の差し替え) は引き継がれない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[2][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const before = rendererInternals(renderer).visuals.get(2 * state.cols + 0)

    // 重力ではありえない大ジャンプを手で作る (復元・差し替えの模擬)。
    state.board[2][0] = null
    state.board[9][0] = 5
    clock.advance(16)
    renderer.update()

    const after = rendererInternals(renderer).visuals.get(9 * state.cols + 0)
    expect(after).toBeDefined()
    expect(after).not.toBe(before)
    expect(after!.y).toBeLessThan(9 * CELL_SIZE - 5)
    renderer.destroy({ children: true })
  })
})
