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
import { findLandingRow } from '../game/board'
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

  it('CAV-04 (FRAC-NEAR-FLOOR): 床の直上の小数行 (7.5) からでも通常走査で row7 に固定される', () => {
    const state = createInitialGameState()
    // col2: row4 = 張り出し、rows5-7 = 空洞、row8 = 床、row9 = 支え。
    state.board[4][2] = 1
    state.board[8][2] = 2
    state.board[9][2] = 4
    // 床セルは最下セルの ceil 行にあるだけで、floor 行 (7) には無い
    // ため、めり込み防御分岐ではなく通常走査になる局面。
    state.fallingBlock = { value: 3, col: 2, row: 7.5, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    expect(findLandingRow(state)).toBe(7)

    for (
      let i = 0;
      i < 300 && state.fallingBlock !== null && state.board[7][2] === null;
      i++
    ) {
      pb.update(ticker(16))
    }

    expect(state.board[7][2]).toBe(3)
    expect(state.board[8][2]).toBe(2)
  })

  it('CAV-05 (ROW0-OVERHANG-SPAWN): row0 の張り出しの下の空洞へ滑り込んでも -1 着地や即はみ出し固定にならない', () => {
    const state = createInitialGameState()
    // col2: row0 = 張り出し、rows1-2 = 空洞、row3 = 床。
    state.board[0][2] = 1
    state.board[3][2] = 6
    state.fallingBlock = { value: 3, col: 1, row: 1, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryMove(+1)
    expect(state.fallingBlock?.col).toBe(2)
    // 着地行は空洞の床の 1 つ上 = 2 (-1 のはみ出し着地ではない)。
    expect(findLandingRow(state)).toBe(2)

    for (
      let i = 0;
      i < 300 && state.fallingBlock !== null && state.board[2][2] === null;
      i++
    ) {
      pb.update(ticker(16))
    }

    expect(state.board[2][2]).toBe(3)
    expect(state.board[0][2]).toBe(1)
    expect(state.overflowCells ?? []).toHaveLength(0)
  })

  it('CAV-06 (BOTTOM-BOUNDARIES b): 張り出しの下に何も無い列では盤面の底 (row9) まで落ちて固定される', () => {
    const state = createInitialGameState()
    // col2: row6 = 張り出しのみ、下は全て空。
    state.board[6][2] = 1
    state.fallingBlock = { value: 3, col: 1, row: 7, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryMove(+1)
    expect(state.fallingBlock?.col).toBe(2)
    expect(findLandingRow(state)).toBe(9)

    for (
      let i = 0;
      i < 300 && state.fallingBlock !== null && state.board[9][2] === null;
      i++
    ) {
      pb.update(ticker(16))
    }

    expect(state.board[9][2]).toBe(3)
    expect(state.board[8][2]).toBeNull()
  })

  it('CAV-07 (TOP-CAVITY-WATERLINE): 水面際の 1 行空洞に固定されてもはみ出しは生じず playing が続く', () => {
    const state = createInitialGameState()
    // col2: row1 = 張り出し、row2 = 空洞 (1 行のみ)、rows3-9 = スタック。
    // 縦 segment rows1-9 = 1,3,6,6,6,6,6,6,6 は部分合計に 7 を含まない
    // (消去が起きない値の組み合わせ)。
    state.board[1][2] = 1
    for (let r = 3; r <= 9; r++) state.board[r][2] = 6
    state.fallingBlock = { value: 3, col: 1, row: 2, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryMove(+1)
    expect(state.fallingBlock?.col).toBe(2)
    expect(findLandingRow(state)).toBe(2)

    for (
      let i = 0;
      i < 600 && state.fallingBlock !== null && state.board[2][2] === null;
      i++
    ) {
      pb.update(ticker(16))
    }
    // 連鎖解決の継続にも update を回し切る。
    for (let i = 0; i < 300; i++) pb.update(ticker(16))

    expect(state.board[2][2]).toBe(3)
    expect(state.overflowCells ?? []).toHaveLength(0)
    expect(state.status).toBe('playing')
  })

  it('CAV-08 (ROT-IN-CAVITY a): 空洞内での右回転が成功し、回転後のスパンで空洞内に着地する', () => {
    const state = createInitialGameState()
    // cols2-3: row4 = 天井、row9 = 床。rows5-8 が空洞。
    state.board[4][2] = 2
    state.board[4][3] = 2
    state.board[9][2] = 6
    state.board[9][3] = 6
    // L (スポーン向き) が空洞内 anchor col2 row6 に居る局面。
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: 6,
      velocity: 0,
      cells: [
        { value: 3, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.tryRotate('right')

    // 右回転 (CW) が成功し、オフセットが回転後の形になっている。
    const offsets = (state.fallingBlock?.cells ?? [])
      .map(c => `${c.dCol},${c.dRow}`)
      .sort()
    expect(offsets).toEqual(['-1,0', '-1,1', '0,0'])
    // 着地行は回転後のスパンから計算され、天井の上 (row3) にはならない。
    expect(findLandingRow(state)).toBe(8)

    pb.tryHardDrop()

    expect(state.fallingBlock).toBeNull()
    expect(state.board[8][2]).toBe(3)
    expect(state.board[8][1]).toBe(3)
    expect(state.board[9][1]).toBe(3)
    // 天井とその上にはピースは居ない。
    expect(state.board[4][2]).toBe(2)
    expect(state.board[4][3]).toBe(2)
    expect(state.board[3][2]).toBeNull()
  })
})
