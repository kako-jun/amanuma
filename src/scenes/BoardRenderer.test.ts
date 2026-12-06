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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Graphics, Texture } from 'pixi.js'
import { BoardRenderer } from './BoardRenderer'
import { applyGravity, clearCells } from '../game/board'
import {
  createInitialGameState,
  type BlockValue,
  type FallingBlock,
  type GameState,
} from '../types/GameState'
import { BLOCK_COLORS, CELL_SIZE } from '../constants/colors'

/**
 * エフェクトアートワークの差し込み (Issue #82 の BR / NG 系テスト用)。
 *
 * `src/assets/effects.ts` の getter はモジュール状態を持ち setter が無いため、
 * テクスチャ差し込みは `vi.mock` 経由で行う (観点表の指定)。
 * `pickEffectTexture` は実物を残し (importOriginal)、getter だけを
 * hoisted フラグで切り替える: enabled=false の間は all-null を返し、
 * 従来テストと NF-01 は「テクスチャ未読み込み」環境のまま走る。
 * フェイクテクスチャは種別ごとに distinct な {width:96, height:96} で、
 * sprite.texture への直接代入 (drawGhost の経路) ではそのまま保持される。
 */
const fxMock = vi.hoisted(() => {
  const mk = (): { width: number; height: number } => ({
    width: 96,
    height: 96,
  })
  return {
    enabled: false,
    crack: [mk(), mk(), mk(), mk()],
    glow: [mk(), mk()],
    bubble: [mk(), mk(), mk(), mk()],
    droplet: [mk(), mk()],
  }
})

vi.mock('../assets/effects', async importOriginal => {
  const actual = await importOriginal<typeof import('../assets/effects')>()
  const nulls = (n: number): null[] => Array.from({ length: n }, () => null)
  return {
    ...actual,
    getCrackTextures: () => (fxMock.enabled ? fxMock.crack : nulls(4)),
    getGlowTextures: () => (fxMock.enabled ? fxMock.glow : nulls(2)),
    getBubbleTextures: () => (fxMock.enabled ? fxMock.bubble : nulls(4)),
    getDropletTextures: () => (fxMock.enabled ? fxMock.droplet : nulls(2)),
  }
})

import {
  getBubbleTextures,
  getCrackTextures,
  getGlowTextures,
} from '../assets/effects'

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
 * CELL_SIZE=48: 着地 row≈8.6 → y≈412.8、スポーン row=-2 → y=-96。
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
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(
      8.6 * CELL_SIZE
    )

    // 着地: セルに固定され fallingBlock は null になる。
    state.board[9][2] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).fallingVisual).toBeNull()

    // 新しいオブジェクトが同列 row=SPAWN_ROW にスポーン。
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
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(
      8.6 * CELL_SIZE
    )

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
    expect(rendererInternals(renderer).fallingVisual?.y).toBeCloseTo(
      5 * CELL_SIZE
    )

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

/**
 * はみ出しブロックの描画 (Issue #71)。
 *
 * はみ出しは盤面外キー (OVERFLOW_POSITION_KEY = -1) の visual として
 * 水面より上 (y=-CELL_SIZE) に描かれ、消去通知では overflowBlock の
 * 値・位置からゴーストが決まる。沈み込み (overflowBlock の null 化) では
 * ゴーストを出さずに visual だけが掃除される。
 */
interface OverflowRendererInternals {
  visuals: Map<number, CellVisualView>
  ghosts: { cx: number; cy: number; value: number }[]
}
function overflowInternals(r: BoardRenderer): OverflowRendererInternals {
  return r as unknown as OverflowRendererInternals
}

/** バネが目標位置へ収束するまで時計を進めながら描画する。 */
function settle(
  renderer: BoardRenderer,
  clock: ReturnType<typeof makeClock>
): void {
  for (let i = 0; i < 120; i++) {
    clock.advance(16)
    renderer.update()
  }
}

describe('BoardRenderer のはみ出し描画 (Issue #71)', () => {
  it('RND-01: overflowBlock 有りで update するとキー -1 の visual が目標位置 (col×cellSize, -cellSize) に来る', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 3, col: 2 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    const visual = overflowInternals(renderer).visuals.get(-1)
    expect(visual).toBeDefined()
    expect(Math.abs(visual!.x - 2 * CELL_SIZE)).toBeLessThan(2)
    expect(Math.abs(visual!.y - -CELL_SIZE)).toBeLessThan(2)

    renderer.destroy({ children: true })
  })

  it('RND-02: 複数フレーム update してもキー -1 の visual は 1 個のまま (同一オブジェクト)', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 3, col: 2 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    const first = overflowInternals(renderer).visuals.get(-1)
    expect(first).toBeDefined()

    for (let i = 0; i < 10; i++) {
      clock.advance(16)
      renderer.update()
    }
    const keys = [...overflowInternals(renderer).visuals.keys()].filter(
      k => k === -1
    )
    expect(keys).toHaveLength(1)
    expect(overflowInternals(renderer).visuals.get(-1)).toBe(first)

    renderer.destroy({ children: true })
  })

  it('RND-03: notifyCleared({-1}) でゴーストが 1 個出て、寿命 (1500ms) 後に 0 になる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 3, col: 2 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()

    renderer.notifyCleared(new Set([-1]))
    expect(renderer.activeGhostCount).toBe(1)

    clock.advance(1600)
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })

  it('RND-04: ゴーストの値・位置は、はみ出しの value / col から決まる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 5, col: 3 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    renderer.notifyCleared(new Set([-1]))
    const ghosts = overflowInternals(renderer).ghosts
    expect(ghosts).toHaveLength(1)
    expect(ghosts[0].value).toBe(5)
    // 中心座標: x = col の中心、y = 水面より上のセル中心 (-CELL_SIZE / 2)。
    expect(
      Math.abs(ghosts[0].cx - (3 * CELL_SIZE + CELL_SIZE / 2))
    ).toBeLessThan(2)
    expect(Math.abs(ghosts[0].cy - -CELL_SIZE / 2)).toBeLessThan(2)

    renderer.destroy({ children: true })
  })

  it('RND-05: はみ出し null の状態で notifyCleared({-1}) を呼んでもゴーストは出ない', () => {
    const clock = makeClock()
    const state = emptyState()
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    renderer.notifyCleared(new Set([-1]))
    expect(renderer.activeGhostCount).toBe(0)
    renderer.destroy({ children: true })
  })

  it('RND-06: 沈み込み (overflowBlock が null 化) 後の update でキー -1 の visual が掃除され、ゴーストは出ない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 2, col: 1 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(overflowInternals(renderer).visuals.has(-1)).toBe(true)

    // 沈み込みの模擬: notifyCleared を経由せず overflowBlock だけが消える。
    state.overflowBlock = null
    state.board[9][1] = 2
    clock.advance(16)
    renderer.update()

    expect(overflowInternals(renderer).visuals.has(-1)).toBe(false)
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })

  it('RND-07: 沈み込み後の row0 セルには通常 visual が新規生成される', () => {
    const clock = makeClock()
    const state = emptyState()
    // col=1: 最下段に 5 だけがあり、はみ出し 2 がその上へ沈む余地がある。
    state.board[9][1] = 5
    state.overflowBlock = { value: 2, col: 1 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(overflowInternals(renderer).visuals.has(-1)).toBe(true)

    // 重力で、はみ出しが盤面内 (row=8) へ沈み込む。
    applyGravity(state)
    expect(state.overflowBlock).toBeNull()
    expect(state.board[8][1]).toBe(2)

    clock.advance(16)
    renderer.update()
    expect(overflowInternals(renderer).visuals.has(-1)).toBe(false)
    const sunk = overflowInternals(renderer).visuals.get(8 * state.cols + 1)
    expect(sunk).toBeDefined()

    renderer.destroy({ children: true })
  })

  it('RND-11: はみ出し表示中に setState で別盤面へ切り替えると、キー -1 の visual は持ち越されない', () => {
    const clock = makeClock()
    const stateA = emptyState()
    stateA.overflowBlock = { value: 2, col: 1 }
    const renderer = new BoardRenderer(stateA, {}, clock.now)
    renderer.update()
    expect(overflowInternals(renderer).visuals.has(-1)).toBe(true)

    const stateB = emptyState()
    renderer.setState(stateB)
    renderer.update()
    expect(overflowInternals(renderer).visuals.has(-1)).toBe(false)

    renderer.destroy({ children: true })
  })
})

/**
 * 盤面 + はみ出し + fallingBlock の 3 者共存描画 (Issue #71 レビュー S1)。
 *
 * textPool は setState で `cols*rows + 2` 本まで拡張される (盤面 + はみ出し
 * + falling の 3 者共存対応)。フォールバック描画 (ガラス不可環境) では
 * drawBlock が textPool[textIndex] を引くため、3 者が共存して textIndex が
 * 上限 (cols*rows+1) に達したとき、容量不足だと例外になる。従来の RND 系
 * テストは共存ケースを描画していなかったため、満杯盤面で上限を実際に
 * 踏ませて固定する。jsdom ではガラススプライトが null になり、常に
 * フォールバック経路になる。
 */
interface CoexistRendererInternals {
  visuals: Map<number, CellVisualView>
  fallingVisual: FallingVisualView | null
  textPool: { visible: boolean }[]
  useGlass: boolean
}
function coexistInternals(r: BoardRenderer): CoexistRendererInternals {
  return r as unknown as CoexistRendererInternals
}

describe('BoardRenderer の3者共存描画 (Issue #71 レビュー S1)', () => {
  it('RND-12: 満杯盤面 + はみ出し + falling の共存でもフォールバック描画で例外なく描け、textPool を上限まで使い切る', () => {
    const clock = makeClock()
    const state = emptyState()
    // 満杯盤面 (全セル占有)。値は 1..6 を散らし、描画だけが対象。
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        state.board[r][c] = (((r + c) % 6) + 1) as BlockValue
      }
    }
    state.overflowBlock = { value: 3, col: 2 }
    const falling: FallingBlock = { value: 4, col: 1, row: 3.5, velocity: 0 }
    state.fallingBlock = falling
    const renderer = new BoardRenderer(state, {}, clock.now)

    // 複数フレーム回しても textPool 由来の例外が出ないこと。
    expect(() => {
      for (let i = 0; i < 10; i++) {
        clock.advance(16)
        renderer.update()
      }
    }).not.toThrow()

    const internals = coexistInternals(renderer)
    // jsdom ではガラスが使えず、textPool を使うフォールバック経路であること。
    expect(internals.useGlass).toBe(false)
    // はみ出し (キー -1) と falling の両方が visual として存在すること。
    expect(internals.visuals.has(-1)).toBe(true)
    expect(internals.fallingVisual?.owner).toBe(falling)
    // プールは 3 者共存の上限 (盤面 cols*rows + はみ出し 1 + falling 1)
    // ちょうどで、全本が表示に使われている (= 上限の textIndex まで
    // 到達している)。
    const total = state.cols * state.rows + 2
    expect(internals.textPool).toHaveLength(total)
    expect(internals.textPool.filter(t => t.visible)).toHaveLength(total)

    renderer.destroy({ children: true })
  })
})

/**
/**
 * ゴーストのスプライト描画 (Issue #82、観点 BR-01〜BR-09 / NG-01〜NG-03 /
 * NF-01)。
 *
 * ヒビ・発光・泡はベクター描画ではなく生成アートワークのスプライトで
 * 描かれる。フェイクテクスチャを差し込んだ環境 (fxMock.enabled=true) で
 * fx スプライトプールの状態を internals cast で読み、段階分離・バリアント
 * の散らし・水中専用ルールを固定する。GHOST_DURATION_MS = 1500、
 * seed = phase * 13.7 + value * 7.3、phase = key * 1.37。
 */
interface FxSpriteView {
  visible: boolean
  texture: Texture | null
  tint: number
  alpha: number
  x: number
  y: number
  rotation: number
  scale: { x: number; y: number }
  anchor: { x: number; y: number }
}
interface FxInternals {
  fxSpritePool: FxSpriteView[]
  fxSpriteCursor: number
  fxSpriteLayer: unknown
  fxGraphics: Graphics
  ghosts: { cx: number; cy: number; value: BlockValue }[]
}
function fxInternals(r: BoardRenderer): FxInternals {
  return r as unknown as FxInternals
}

/** 今フレームに使われ、かつ表示中の fx スプライト。 */
function visibleFxSprites(r: BoardRenderer): FxSpriteView[] {
  const internals = fxInternals(r)
  return internals.fxSpritePool
    .slice(0, internals.fxSpriteCursor)
    .filter(s => s.visible)
}

function texIn(set: readonly (Texture | null)[], tex: Texture | null): boolean {
  return set.some(t => t === tex)
}

/**
 * セルを置いてバネを収束させてから消去通知 → clearCells の順で
 * ゴーストを発生させる (ゴースト中心 = セル中心に一致させるため)。
 */
function makeGhostScene(
  cells: { row: number; col: number; value: BlockValue }[]
): {
  clock: ReturnType<typeof makeClock>
  state: GameState
  renderer: BoardRenderer
} {
  const clock = makeClock()
  const state = emptyState()
  for (const cell of cells) state.board[cell.row][cell.col] = cell.value
  const renderer = new BoardRenderer(state, {}, clock.now)
  settle(renderer, clock)
  const positions = new Set<number>(
    cells.map(cell => cell.row * state.cols + cell.col)
  )
  renderer.notifyCleared(positions)
  clearCells(state, positions)
  return { clock, state, renderer }
}

describe('BoardRenderer のゴーストスプライト描画 (Issue #82)', () => {
  beforeEach(() => {
    fxMock.enabled = true
  })
  afterEach(() => {
    fxMock.enabled = false
    vi.restoreAllMocks()
  })

  it('BR-01: ヒビ段階 (p≈0.15) では暗パス + 白パスの 2 枚がヒビテクスチャで描かれる', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225) // p = 225 / 1500 = 0.15、crackAlpha = 1
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(2)
    const [dark, light] = visible
    const ghost = fxInternals(renderer).ghosts[0]
    // 2 枚とも同じヒビテクスチャ (バリアント選択はゴースト単位で 1 回)。
    expect(texIn(getCrackTextures(), dark.texture)).toBe(true)
    expect(light.texture).toBe(dark.texture)
    // 暗パス: 暗色 tint、中心から (+0.8, +0.8) ずれ、alpha は 0.55 系。
    expect(dark.tint).toBe(0x0a1420)
    expect(dark.x).toBeCloseTo(ghost.cx + 0.8, 10)
    expect(dark.y).toBeCloseTo(ghost.cy + 0.8, 10)
    expect(dark.alpha).toBeCloseTo(0.55, 10)
    // 白パス: 白 tint、中心ちょうど、alpha は 0.9 系。
    expect(light.tint).toBe(0xffffff)
    expect(light.x).toBeCloseTo(ghost.cx, 10)
    expect(light.y).toBeCloseTo(ghost.cy, 10)
    expect(light.alpha).toBeCloseTo(0.9, 10)
    expect(dark.alpha / light.alpha).toBeCloseTo(0.55 / 0.9, 10)
    // 回転は共通、暗パスは白パスの 1.05 倍の大きさ。
    expect(dark.rotation).toBe(light.rotation)
    expect(Math.abs(dark.scale.x)).toBeCloseTo(
      Math.abs(light.scale.x) * 1.05,
      10
    )
    expect(Math.abs(dark.scale.y)).toBeCloseTo(
      Math.abs(light.scale.y) * 1.05,
      10
    )

    renderer.destroy({ children: true })
  })

  it('BR-02: ゴーストが違えばヒビの回転・テクスチャ・反転・大きさが散る', () => {
    const { clock, renderer } = makeGhostScene([
      { row: 9, col: 0, value: 3 },
      { row: 9, col: 1, value: 4 },
      { row: 9, col: 2, value: 5 },
      { row: 9, col: 3, value: 2 },
    ])
    clock.advance(225)
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(8) // 4 ゴースト × 2 パス
    const lightPasses = visible.filter(s => s.tint === 0xffffff)
    expect(lightPasses).toHaveLength(4)
    const rotations = lightPasses.map(s => s.rotation)
    expect(new Set(rotations).size).toBeGreaterThan(1)
    const textureKinds = new Set(lightPasses.map(s => s.texture))
    const flipSigns = new Set(lightPasses.map(s => Math.sign(s.scale.x)))
    expect(
      textureKinds.size > 1 || (flipSigns.has(1) && flipSigns.has(-1))
    ).toBe(true)

    renderer.destroy({ children: true })
  })

  it('BR-03: 決定性 — 同一状態・同一時刻の 2 台と、同台の再描画で fx スプライトが完全一致する', () => {
    const a = makeGhostScene([{ row: 9, col: 1, value: 4 }])
    const b = makeGhostScene([{ row: 9, col: 1, value: 4 }])
    a.clock.advance(225)
    b.clock.advance(225)
    a.renderer.update()
    b.renderer.update()

    const props = (r: BoardRenderer) =>
      visibleFxSprites(r).map(s => ({
        texture: s.texture,
        tint: s.tint,
        alpha: s.alpha,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        scaleX: s.scale.x,
        scaleY: s.scale.y,
      }))
    const propsA = props(a.renderer)
    const propsB = props(b.renderer)
    expect(propsA).toHaveLength(2)
    expect(propsB).toHaveLength(propsA.length)
    propsA.forEach((pa, i) => {
      expect(propsB[i].texture).toBe(pa.texture)
      expect(propsB[i].tint).toBe(pa.tint)
      expect(propsB[i].alpha).toBe(pa.alpha)
      expect(propsB[i].x).toBe(pa.x)
      expect(propsB[i].y).toBe(pa.y)
      expect(propsB[i].rotation).toBe(pa.rotation)
      expect(propsB[i].scaleX).toBe(pa.scaleX)
      expect(propsB[i].scaleY).toBe(pa.scaleY)
    })

    // 同じ nowMs での再描画でも値は再現される。
    a.renderer.update()
    expect(props(a.renderer)).toEqual(propsA)

    a.renderer.destroy({ children: true })
    b.renderer.destroy({ children: true })
  })

  it('BR-04: 発光段階 (p≈0.5) ではブロック色ハロー + 白い芯の 2 枚になる', () => {
    const value: BlockValue = 5
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value }])
    clock.advance(750) // p = 0.5
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(2)
    const [halo, core] = visible
    expect(texIn(getGlowTextures(), halo.texture)).toBe(true)
    expect(core.texture).toBe(halo.texture)
    expect(halo.tint).toBe(BLOCK_COLORS[value])
    expect(core.tint).toBe(0xffffff)
    expect(core.rotation).toBe(halo.rotation)
    // 芯はハローの 0.45 倍、alpha は sin(gp*π) のエンベロープに従う。
    expect(core.scale.x).toBeCloseTo(halo.scale.x * 0.45, 10)
    const gp = (0.5 - 0.28) / 0.47
    const glow = Math.sin(gp * Math.PI)
    expect(halo.alpha).toBeCloseTo(0.6 * glow, 10)
    expect(core.alpha).toBeCloseTo(0.5 * glow, 10)

    renderer.destroy({ children: true })
  })

  it('BR-05: 段階分離 — ヒビ段階はヒビのみ、発光段階にヒビは無く、泡段階は泡のみ', () => {
    const cracks = getCrackTextures()
    const glows = getGlowTextures()
    const bubbles = getBubbleTextures()

    const crackScene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    crackScene.clock.advance(225) // p = 0.15
    crackScene.renderer.update()
    const crackVisible = visibleFxSprites(crackScene.renderer)
    expect(crackVisible.length).toBeGreaterThan(0)
    expect(crackVisible.every(s => texIn(cracks, s.texture))).toBe(true)
    crackScene.renderer.destroy({ children: true })

    const glowScene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    glowScene.clock.advance(750) // p = 0.5
    glowScene.renderer.update()
    const glowVisible = visibleFxSprites(glowScene.renderer)
    expect(glowVisible.some(s => texIn(glows, s.texture))).toBe(true)
    expect(glowVisible.every(s => !texIn(cracks, s.texture))).toBe(true)
    glowScene.renderer.destroy({ children: true })

    const bubbleScene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    bubbleScene.clock.advance(1125) // p = 0.75
    bubbleScene.renderer.update()
    const bubbleVisible = visibleFxSprites(bubbleScene.renderer)
    expect(bubbleVisible.some(s => texIn(bubbles, s.texture))).toBe(true)
    expect(bubbleVisible.every(s => !texIn(cracks, s.texture))).toBe(true)
    bubbleScene.renderer.destroy({ children: true })
  })

  it('BR-06: 泡段階 (最下段ゴースト, p≈0.7) の泡は 1 ゴーストあたり 5 個以下で、白 tint・中心アンカー', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(1050) // p = 0.7
    renderer.update()

    const bubbles = visibleFxSprites(renderer).filter(s =>
      texIn(getBubbleTextures(), s.texture)
    )
    expect(bubbles.length).toBeGreaterThan(0)
    expect(bubbles.length).toBeLessThanOrEqual(5)
    for (const s of bubbles) {
      expect(s.tint).toBe(0xffffff)
      expect(s.anchor.x).toBe(0.5)
      expect(s.anchor.y).toBe(0.5)
    }

    renderer.destroy({ children: true })
  })

  it('BR-07: row 0 ゴーストの泡は、泡段階の全フレームで上端が水面 (y=0) より下にある', () => {
    const { clock, renderer } = makeGhostScene([{ row: 0, col: 0, value: 3 }])
    clock.advance(825) // p = 0.55 (泡段階の開始)
    renderer.update()
    let seen = 0
    for (let elapsed = 825; elapsed < 1500; elapsed += 16) {
      clock.advance(16)
      renderer.update()
      for (const s of visibleFxSprites(renderer)) {
        if (!texIn(getBubbleTextures(), s.texture)) continue
        seen++
        const tex = s.texture as { width: number; height: number }
        // 半径は scale * テクスチャ長辺 / 2 で復元する。
        const radius = (s.scale.y * tex.height) / 2
        expect(s.y - radius).toBeGreaterThan(0)
      }
    }
    // 不変条件が空転していないこと (泡が実際に現れたフレームがある)。
    expect(seen).toBeGreaterThan(0)

    renderer.destroy({ children: true })
  })

  it('BR-08: row 0 ゴースト終盤では泡が水面フェードで減り、はみ出しゴーストでは泡が一切出ない', () => {
    const { clock, renderer } = makeGhostScene([{ row: 0, col: 0, value: 3 }])
    clock.advance(1350) // p = 0.9
    renderer.update()
    const bubbles = visibleFxSprites(renderer).filter(s =>
      texIn(getBubbleTextures(), s.texture)
    )
    expect(bubbles.length).toBeLessThan(5)
    // 見えている泡も未フェードの上限 0.9 には達しない。
    for (const s of bubbles) expect(s.alpha).toBeLessThan(0.9)
    renderer.destroy({ children: true })

    // はみ出しゴースト (中心 cy = -CELL_SIZE/2) では泡段階でも泡 0。
    const clock2 = makeClock()
    const state2 = emptyState()
    state2.overflowBlock = { value: 3, col: 2 }
    const renderer2 = new BoardRenderer(state2, {}, clock2.now)
    settle(renderer2, clock2)
    renderer2.notifyCleared(new Set([-1]))
    clock2.advance(1050) // p = 0.7 (泡段階)
    renderer2.update()
    const overflowBubbles = visibleFxSprites(renderer2).filter(s =>
      texIn(getBubbleTextures(), s.texture)
    )
    expect(overflowBubbles).toHaveLength(0)
    renderer2.destroy({ children: true })
  })

  it('BR-09: ゴースト失効後はプールの全スプライトが不可視になり、プールはそれ以上増えない', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225)
    renderer.update()
    const poolSize = fxInternals(renderer).fxSpritePool.length
    expect(poolSize).toBeGreaterThan(0)

    clock.advance(1600) // 寿命超過
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)
    for (const s of fxInternals(renderer).fxSpritePool) {
      expect(s.visible).toBe(false)
    }
    for (let i = 0; i < 5; i++) {
      clock.advance(16)
      renderer.update()
    }
    expect(fxInternals(renderer).fxSpritePool).toHaveLength(poolSize)

    renderer.destroy({ children: true })
  })
})

describe('BoardRenderer のゴーストにベクター描画が残っていないこと (Issue #82)', () => {
  beforeEach(() => {
    fxMock.enabled = true
  })
  afterEach(() => {
    fxMock.enabled = false
    vi.restoreAllMocks()
  })

  /** ゴースト全寿命を 16ms 刻みで描画し、その間 spy を観測する。 */
  function sweepGhostLifetime(
    renderer: BoardRenderer,
    clock: ReturnType<typeof makeClock>,
    onFrame?: (p: number) => void
  ): void {
    renderer.update()
    onFrame?.(0)
    for (let elapsed = 16; elapsed <= 1500; elapsed += 16) {
      clock.advance(16)
      renderer.update()
      onFrame?.(elapsed / 1500)
    }
  }

  it('NG-01: 全寿命を通じて fxGraphics.stroke / moveTo / lineTo は呼ばれない', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    const fx = fxInternals(renderer).fxGraphics
    const stroke = vi.spyOn(fx, 'stroke')
    const moveTo = vi.spyOn(fx, 'moveTo')
    const lineTo = vi.spyOn(fx, 'lineTo')

    sweepGhostLifetime(renderer, clock)

    expect(stroke).not.toHaveBeenCalled()
    expect(moveTo).not.toHaveBeenCalled()
    expect(lineTo).not.toHaveBeenCalled()
    renderer.destroy({ children: true })
  })

  it('NG-02: fxGraphics.circle は微粒子の半径 1.6 でだけ呼ばれ、少なくとも 1 回は呼ばれる', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    const fx = fxInternals(renderer).fxGraphics
    const circle = vi.spyOn(fx, 'circle')

    sweepGhostLifetime(renderer, clock)

    expect(circle.mock.calls.length).toBeGreaterThan(0)
    for (const call of circle.mock.calls) {
      expect(call[2]).toBe(1.6)
    }
    renderer.destroy({ children: true })
  })

  it('NG-03 (正の対照): 崩壊段階 (0.08 < p < 0.55) では破片の fxGraphics.poly が呼ばれる', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    const fx = fxInternals(renderer).fxGraphics
    const poly = vi.spyOn(fx, 'poly')
    let polyCallsInCrumble = 0
    let prevCalls = 0

    sweepGhostLifetime(renderer, clock, p => {
      const now = poly.mock.calls.length
      if (p > 0.08 && p < 0.55) polyCallsInCrumble += now - prevCalls
      prevCalls = now
    })

    expect(polyCallsInCrumble).toBeGreaterThan(0)
    renderer.destroy({ children: true })
  })
})

describe('BoardRenderer の null テクスチャ fallback (Issue #82)', () => {
  afterEach(() => {
    fxMock.enabled = false
  })

  it('NF-01: テクスチャが無い環境でもゴーストのライフサイクルは変わらず、fx スプライトは一切出ない', () => {
    fxMock.enabled = false // all-null (未読み込み) 環境を明示する。
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    state.board[9][1] = 4
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    const positions = new Set<number>([9 * state.cols + 0, 9 * state.cols + 1])
    renderer.notifyCleared(positions)
    expect(renderer.activeGhostCount).toBe(2)
    clearCells(state, positions)

    // 全寿命 + 失効後まで 16ms 刻みで回し、例外なく、プールが
    // 作られない (スプライト自体が出ない) ことを固定する。
    for (let elapsed = 16; elapsed <= 1600; elapsed += 16) {
      clock.advance(16)
      renderer.update()
      expect(fxInternals(renderer).fxSpritePool).toHaveLength(0)
      expect(fxInternals(renderer).fxSpriteCursor).toBe(0)
      if (elapsed < 1500) expect(renderer.activeGhostCount).toBe(2)
    }
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })
})

/**
 * 保留お邪魔の表示 (Issue #83 QA83-G08)。
 *
 * 保留は水面のすぐ上 (row -1) に受け取り順で左から並び、列数を超えた分は
 * 1 段ずつ上 (row -2, …) へ折り返す。描画順は盤面 → 保留 → はみ出し →
 * 落下ブロックで、保留がはみ出し・落下ブロックより背面になる (同列で
 * 重なってもはみ出しの値・存在が保留に隠れない)。
 *
 * jsdom ではガラススプライトが使えずフォールバック (textPool) 経路になる
 * ため、段構造と描画順は textPool の割当順・表示テキスト・座標で固定する。
 * textPool は drawBlock の呼出順に割り当てられるので、プール内の並びが
 * そのまま描画順 (後ろのものほど手前) になる。
 */
interface PendingRendererInternals {
  textPool: { visible: boolean; text: string; x: number; y: number }[]
}
function pendingInternals(r: BoardRenderer): PendingRendererInternals {
  return r as unknown as PendingRendererInternals
}

describe('BoardRenderer の保留お邪魔表示 (Issue #83)', () => {
  it('QA83-G08: 保留が列数を超えると上の段へ折り返して描かれ、落下ブロックより先 (背面) に割り当てられる', () => {
    const clock = makeClock()
    const state = emptyState()
    const falling: FallingBlock = { value: 5, col: 2, row: 3, velocity: 0 }
    state.fallingBlock = falling
    const renderer = new BoardRenderer(state, {}, clock.now)

    // 列数 (5) を超える 7 個: 1 段目 (row -1) に 5 個、2 段目 (row -2) に 2 個。
    const values: BlockValue[] = [1, 2, 3, 4, 5, 6, 1]
    renderer.setPendingGarbage(values)
    expect(renderer.pendingGarbageValues).toEqual(values)

    clock.advance(16)
    renderer.update()

    const internals = pendingInternals(renderer)
    // プールは「盤面 + はみ出し + falling + 保留分」まで拡張される。
    expect(internals.textPool).toHaveLength(
      state.cols * state.rows + 2 + values.length
    )
    const visible = internals.textPool.filter(t => t.visible)
    // 表示は保留 7 個 + 落下ブロック 1 個。プール順 = 描画順なので、
    // 保留 (先) が落下ブロック (後 = 手前) より背面に描かれる。
    expect(visible.map(t => t.text)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '1',
      '5',
    ])
    // 1 段目 (row -1): 左から列順に並ぶ (中心座標で確認)。
    expect(visible[0].x).toBe(0 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[0].y).toBe(-1 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[4].x).toBe(4 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[4].y).toBe(-1 * CELL_SIZE + CELL_SIZE / 2)
    // 2 段目 (row -2) への折り返し: 段が 1 つ上がり、列は左から数え直す。
    expect(visible[5].x).toBe(0 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[5].y).toBe(-2 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[6].x).toBe(1 * CELL_SIZE + CELL_SIZE / 2)
    expect(visible[6].y).toBe(-2 * CELL_SIZE + CELL_SIZE / 2)
    // 落下ブロックは最後 (最前面)。y は自身の論理位置の中心。
    expect(visible[7].text).toBe('5')
    expect(visible[7].y).toBe(3 * CELL_SIZE + CELL_SIZE / 2)

    renderer.destroy({ children: true })
  })

  it('QA83-G08c: 同列 (col 0, row -1) に保留の先頭段があっても、はみ出しブロックは保留より後 (手前) に割り当てられる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowBlock = { value: 2, col: 0 }
    state.fallingBlock = { value: 5, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setPendingGarbage([1])
    clock.advance(16)
    renderer.update()

    const visible = pendingInternals(renderer).textPool.filter(
      t => t.visible
    )
    // プール順 = 描画順: 保留 → はみ出し → 落下ブロック。はみ出しは
    // 保留と同じ列 (col 0) に重なるが、後から割り当てられるため
    // 保留スプライトに隠れない。
    expect(visible.map(t => t.text)).toEqual(['1', '2', '5'])
    expect(visible[0].x).toBe(0 * CELL_SIZE + CELL_SIZE / 2)

    renderer.destroy({ children: true })
  })

  it('QA83-G08b: 保留が空なら保留表示は出ず、落下ブロックだけが描かれる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 5, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setPendingGarbage([])
    clock.advance(16)
    renderer.update()

    const visible = pendingInternals(renderer).textPool.filter(t => t.visible)
    expect(visible.map(t => t.text)).toEqual(['5'])
    expect(renderer.pendingGarbageValues).toEqual([])

    renderer.destroy({ children: true })
  })
})
