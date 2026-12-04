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
import {
  createInitialGameState,
  type FallingBlock,
  type GameState,
} from '../types/GameState'
import { CELL_SIZE } from '../constants/colors'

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

/**
 * 落下中ブロックの補間状態 (fallingVisual) の引き継ぎ境界 (Issue #68)。
 *
 * 旧実装は列一致だけで前ブロックの補間状態を引き継いだため、着地位置
 * (盤面下部) から次ブロックがスポーン位置へバネで跳ね戻るポップバックが
 * 起きていた。現実装は fallingBlock のオブジェクト同一性 (owner) で判定し、
 * 別オブジェクトなら補間状態を作り直す。本テスト群はその回帰を縛る。
 *
 * CELL_SIZE=48: 着地 row≈8.6 → y≈412.8、スポーン row=-1 → y=-48。
 */
interface FallingVisualView {
  x: number
  y: number
  col: number
  history: { x: number; y: number }[]
  owner: FallingBlock
}
interface CellVisualView {
  x: number
  y: number
  squash: number
}
interface BoardRendererInternals {
  fallingVisual: FallingVisualView | null
  visuals: Map<number, CellVisualView>
}
function rendererInternals(r: BoardRenderer): BoardRendererInternals {
  return r as unknown as BoardRendererInternals
}

describe('BoardRenderer のポップバック回帰 (Issue #68)', () => {
  it('E1: 同列着地→null を挟んで同列スポーンすると、新ブロックは盤面上部 (y<0) から始まる', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    // 前ブロックは着地位置付近 (y≈412.8) にいる。
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(8.6 * CELL_SIZE)

    // 着地: セルに固定され fallingBlock は null になる。
    state.board[9][2] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual).toBeNull()

    // 新しいオブジェクトが同列 row=-1 にスポーン。
    const fallingB: FallingBlock = { value: 5, col: 2, row: -1, velocity: 0 }
    state.fallingBlock = fallingB
    clock.advance(16)
    renderer.update()

    const fv = rendererInternals(renderer).fallingVisual
    expect(fv?.owner).toBe(fallingB)
    // スポーン位置 (y=-48) から始まり、着地位置 (≈414) にはならない。
    expect(fv?.y).toBe(-CELL_SIZE)
    expect(fv?.y).toBeLessThan(0)

    renderer.destroy({ children: true })
  })

  it('E2: null を挟まない直接差し替えでも owner 判定で補間状態を作り直す', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(8.6 * CELL_SIZE)

    // fallingBlock を別オブジェクトに直接差し替える (null フレームなし)。
    const fallingB: FallingBlock = { value: 5, col: 2, row: -1, velocity: 0 }
    state.fallingBlock = fallingB
    clock.advance(16)
    renderer.update()

    const fv = rendererInternals(renderer).fallingVisual
    expect(fv?.owner).toBe(fallingB)
    expect(fv?.y).toBe(-CELL_SIZE)

    renderer.destroy({ children: true })
  })

  it('E3: 別列スポーンでも自身のスポーン位置から始まる', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()

    const fallingB: FallingBlock = { value: 5, col: 4, row: -1, velocity: 0 }
    state.fallingBlock = fallingB
    clock.advance(16)
    renderer.update()

    const fv = rendererInternals(renderer).fallingVisual
    expect(fv?.owner).toBe(fallingB)
    expect(fv?.x).toBe(4 * CELL_SIZE)
    expect(fv?.y).toBe(-CELL_SIZE)

    renderer.destroy({ children: true })
  })

  it('E4 (正の対照): 着地セルの visual は本人の falling 描画位置を引き継ぐ', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    const fallingY = rendererInternals(renderer).fallingVisual!.y
    expect(fallingY).toBeCloseTo(8.6 * CELL_SIZE)

    // 着地して最下段セルになる。
    state.board[9][2] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()

    const cell = rendererInternals(renderer).visuals.get(9 * state.cols + 2)
    expect(cell).toBeDefined()
    // 既定の生成位置 (targetY-14 = 418) ではなく、falling の位置 (≈412.8)
    // からバネで着地位置 (432) へ沈み込む途中であること。
    expect(cell!.y).toBeGreaterThan(405)
    expect(cell!.y).toBeLessThan(416)
    expect(Math.abs(cell!.y - fallingY)).toBeLessThan(5)

    renderer.destroy({ children: true })
  })

  it('E5: 落下中ブロックと同列で重力落下した別セルは falling の補間状態を継承しない', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 2, col: 2, row: 5, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(5 * CELL_SIZE)

    // fallingA がまだ落下中のまま、同列最下段に別セルが現れる (重力落下の模擬)。
    state.board[9][2] = 4
    clock.advance(16)
    renderer.update()

    const cell = rendererInternals(renderer).visuals.get(9 * state.cols + 2)
    expect(cell).toBeDefined()
    // 継承していれば falling の y≈240 付近から始まる。既定位置
    // (targetY-14 = 418) から始まっていること。
    expect(cell!.y).toBeGreaterThan(415)
    expect(Math.abs(cell!.y - 5 * CELL_SIZE)).toBeGreaterThan(100)

    renderer.destroy({ children: true })
  })

  it('E6: 新ブロックは前ブロックの残像履歴を引き継がない', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    for (let i = 0; i < 5; i++) {
      clock.advance(16)
      renderer.update()
    }
    // 前ブロックの履歴は複数フレームぶん溜まっている。
    expect(
      rendererInternals(renderer).fallingVisual!.history.length
    ).toBeGreaterThan(1)

    const fallingB: FallingBlock = { value: 5, col: 2, row: -1, velocity: 0 }
    state.fallingBlock = fallingB
    clock.advance(16)
    renderer.update()

    const fv = rendererInternals(renderer).fallingVisual
    expect(fv?.owner).toBe(fallingB)
    // 履歴は作り直され、今フレームの 1 件だけ (中心 y = -48 + 24 = -24)。
    expect(fv?.history).toHaveLength(1)
    expect(fv?.history[0].y).toBeCloseTo(-CELL_SIZE + CELL_SIZE / 2)

    renderer.destroy({ children: true })
  })

  it('E7: 横移動してから着地しても、着地セルは falling の描画位置と沈み込みを引き継ぐ', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual?.col).toBe(2)

    // tryMove と同じく、同一オブジェクトの col をインプレースで変える。
    fallingA.col = 3
    clock.advance(16)
    renderer.update()
    // 補間状態の col も現在の列へ追随していること。
    expect(rendererInternals(renderer).fallingVisual?.col).toBe(3)
    const fallingY = rendererInternals(renderer).fallingVisual!.y
    expect(fallingY).toBeCloseTo(8.6 * CELL_SIZE)

    // 横移動後の列 (3) の最下段に着地する。
    state.board[9][3] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()

    const cell = rendererInternals(renderer).visuals.get(9 * state.cols + 3)
    expect(cell).toBeDefined()
    // 描画位置の引き継ぎ: 既定位置 (x=144, y=418) ではなく、falling の
    // 位置 (x は列 2→3 へバネ移動の途中、y≈412.8) から沈み込む。
    expect(cell!.y).toBeGreaterThan(405)
    expect(cell!.y).toBeLessThan(416)
    expect(Math.abs(cell!.y - fallingY)).toBeLessThan(5)
    expect(cell!.x).toBeGreaterThan(90)
    expect(cell!.x).toBeLessThan(120)
    // 沈み込みの引き継ぎ: SPAWN_SQUASH (0.26) を 1 ステップ進めた値
    // (≈0.239)。フォールバック (0.26*0.7 → ≈0.167) ではないこと。
    expect(cell!.squash).toBeGreaterThan(0.22)

    renderer.destroy({ children: true })
  })

  it('E8: 最後の描画後に横移動して同一フレームで着地しても、着地セルは補間状態を引き継ぐ', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual?.col).toBe(2)
    const fallingY = rendererInternals(renderer).fallingVisual!.y
    expect(fallingY).toBeCloseTo(8.6 * CELL_SIZE)

    // draw を挟まずに横移動 (tryMove 相当のインプレース変更) して着地する。
    // この時点ではキャッシュ済み fallingVisual.col は列 2 のまま陳腐化して
    // いるが、owner (fallingA) の col は列 3 が最新であること。
    fallingA.col = 3
    expect(rendererInternals(renderer).fallingVisual?.col).toBe(2)
    expect(fallingA.col).toBe(3)
    state.board[9][3] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()

    const cell = rendererInternals(renderer).visuals.get(9 * state.cols + 3)
    expect(cell).toBeDefined()
    // 描画位置の引き継ぎ: 既定位置 (x=144, y=418) ではなく、falling の
    // 位置 (x=96 = 列 2 のまま、y≈412.8) からバネで着地位置へ沈み込む。
    expect(cell!.y).toBeGreaterThan(405)
    expect(cell!.y).toBeLessThan(416)
    expect(Math.abs(cell!.y - fallingY)).toBeLessThan(5)
    expect(cell!.x).toBeGreaterThan(90)
    expect(cell!.x).toBeLessThan(120)
    // 沈み込みの引き継ぎ: SPAWN_SQUASH (0.26) を 1 ステップ進めた値
    // (≈0.239)。フォールバック (0.26*0.7 → ≈0.167) ではないこと。
    expect(cell!.squash).toBeGreaterThan(0.22)

    renderer.destroy({ children: true })
  })
})
