/**
 * 横穴 (空洞) への横移動着地テスト (Issue #149)。
 *
 * バグ: 張り出し (オーバーハング) の下に空洞がある列へ、落下中ピースを
 * 横から滑り込ませると、ピースがスタック最上部へワープして固定されて
 * しまう。原因は `findLandingRow` が列の最上セル基準で着地行を求めて
 * いたこと (ピースの現在位置より下の障害物を見ていなかった)。
 *
 * 本ファイルは PlayerBoard の実経路 (tryMove → update の物理 + 着地判定、
 * および tryHardDrop) で再現・回帰防止する。
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

/**
 * col2 に張り出しと空洞がある盤面 (5 列 × 10 行):
 *   row3: col2 = 1  … 張り出し (オーバーハング)
 *   row4..7: col2 = 空 … 空洞
 *   row8: col2 = 2  … 空洞の床
 *   row9: col2 = 4  … 支え
 * 空洞へ入ったピースの正しい着地行は row7 (床 row8 の 1 つ上)。
 * スタック最上部基準の旧計算では着地行が row2 になってしまう。
 * 値の組み合わせは着地後に合計 7 の消去が起きないよう選んである
 * (縦 segment row7..9 = 3,2,4 → 部分合計 3/5/9/2/6/4 のみ)。
 */
function cavityState(): GameState {
  const state = createInitialGameState()
  state.board[3][2] = 1
  state.board[8][2] = 2
  state.board[9][2] = 4
  // 隣列 col1 で空洞の高さ (row6.5) まで既に降りてきた 1 セルピース。
  state.fallingBlock = { value: 3, col: 1, row: 6.5, velocity: 0 }
  return state
}

describe('PlayerBoard の横穴着地 (Issue #149)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('CAV-01: 空洞の高さまで降りたピースを横移動で滑り込ませると、スタック最上部へワープせず空洞の床に着地する', () => {
    const state = cavityState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    // 横移動で空洞の列へ滑り込む (移動先セルは空なので許可される)。
    pb.tryMove(+1)
    expect(state.fallingBlock?.col).toBe(2)

    // 固定されるまで update を回す (連鎖の非同期継続は待たない:
    // 固定は update 内で同期的に起きる)。
    for (
      let i = 0;
      i < 300 &&
      state.fallingBlock !== null &&
      state.board[7][2] === null &&
      state.board[2][2] === null;
      i++
    ) {
      pb.update(ticker(16))
    }

    // 空洞の床 (row8) の 1 つ上 row7 に固定され、最上部 row2 には居ない。
    expect(state.board[7][2]).toBe(3)
    expect(state.board[2][2]).toBeNull()
    // 張り出し・床はそのまま。
    expect(state.board[3][2]).toBe(1)
    expect(state.board[8][2]).toBe(2)
  })

  it('CAV-02: 空洞へ滑り込んだ後のハードドロップも空洞の床に着地する (最上部へワープしない)', () => {
    const state = cavityState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryMove(+1)
    expect(state.fallingBlock?.col).toBe(2)

    pb.tryHardDrop()

    expect(state.board[7][2]).toBe(3)
    expect(state.board[2][2]).toBeNull()
    expect(state.fallingBlock).toBeNull()
  })

  it('CAV-03: 張り出しセルそのものへの横移動は従来通り拒否される', () => {
    const state = cavityState()
    // 張り出し (row3, col2) と同じ高さにピースを置く。
    state.fallingBlock = { value: 3, col: 1, row: 3, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryMove(+1)

    expect(state.fallingBlock?.col).toBe(1)
  })
})
