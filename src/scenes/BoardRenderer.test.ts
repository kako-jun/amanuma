/**
 * BoardRenderer の単体テスト (Issue #64 レビュー should#1)。
 *
 * 消去ゴースト (相変化エフェクト) の生成条件を固定する:
 * - ゴーストは「実際に消去されたブロック」に対してだけ出る。
 * - 重力で下のセルへ移動しただけのブロック (まだ生きている) には
 *   絶対に出ない。旧実装はフレーム差分 (前フレームにあって今無い
 *   セル = 消去) で検知していたため、重力で動いたブロックの旧位置が
 *   「消えた」と誤判定され、二重表示になっていた (must#1)。
 *
 * 時刻は constructor の `now` DI で決定論化する。jsdom 環境では
 * Canvas 2D が使えずガラススプライトは null フォールバックになるが、
 * ゴーストの生存数 (activeGhostCount) は描画経路に依存しない。
 */
import { describe, expect, it } from 'vitest'
import { BoardRenderer } from './BoardRenderer'
import { applyGravity, clearCells } from '../game/board'
import { createInitialGameState, type GameState } from '../types/GameState'

/** 決定論的な時刻ソース。 */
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

function emptyState(): GameState {
  return createInitialGameState()
}

describe('BoardRenderer の消去ゴースト', () => {
  it('消去通知を受けたセルぶんだけゴーストが生成され、寿命で消える', () => {
    const clock = makeClock()
    const state = emptyState()
    // 合計 7 のペア (3 + 4) を最下段に置く。
    state.board[9][0] = 3
    state.board[9][1] = 4
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)

    // ChainRunner の順序を再現: onClear (消去直前通知) → clearCells。
    const positions = new Set<number>([9 * state.cols + 0, 9 * state.cols + 1])
    renderer.notifyCleared(positions)
    expect(renderer.activeGhostCount).toBe(2)
    clearCells(state, positions)

    clock.advance(16)
    renderer.update()
    // 消去後もゴーストは残り (相変化の見せ場)、盤面側は空のまま。
    expect(renderer.activeGhostCount).toBe(2)

    // 寿命 (1500ms) を過ぎたら次の描画で掃除される。
    clock.advance(1600)
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })

  it('消去と重力が同じ連鎖で起きても、ゴーストは消去セルぶんだけ', () => {
    const clock = makeClock()
    const state = emptyState()
    // (9,0)=3 と (9,1)=4 が消え、(8,1)=5 は重力で (9,1) へ落ちる。
    state.board[9][0] = 3
    state.board[9][1] = 4
    state.board[8][1] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()

    const positions = new Set<number>([9 * state.cols + 0, 9 * state.cols + 1])
    renderer.notifyCleared(positions)
    clearCells(state, positions)
    applyGravity(state)
    expect(state.board[9][1]).toBe(5)

    clock.advance(16)
    renderer.update()
    // ゴーストは消えた 2 セルぶんだけ。落ちた 5 には出ない。
    expect(renderer.activeGhostCount).toBe(2)

    renderer.destroy({ children: true })
  })

  it('既に空のセルへの消去通知は無視される (値は辿れない)', () => {
    const clock = makeClock()
    const state = emptyState()
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    renderer.notifyCleared(new Set<number>([9 * state.cols + 0]))
    expect(renderer.activeGhostCount).toBe(0)
    renderer.destroy({ children: true })
  })

  it('重力で下へ移動しただけのブロックにはゴーストが出ない (must#1)', () => {
    const clock = makeClock()
    const state = emptyState()
    // (8,0) にブロックがあり、その下 (9,0) は空。
    state.board[8][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)

    // ChainRunner と同じ順序: 消去なしで重力だけが掛かり、
    // ブロックは (8,0) → (9,0) へ移動する (まだ生きている)。
    const moved = applyGravity(state)
    expect(moved).toBe(true)
    expect(state.board[8][0]).toBeNull()
    expect(state.board[9][0]).toBe(5)

    clock.advance(16)
    renderer.update()
    // 旧位置が「消えた」ように見えても、消去ではないのでゴースト 0。
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })
})
