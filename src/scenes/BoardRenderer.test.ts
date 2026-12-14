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
import { Graphics as PixiGraphics } from 'pixi.js'
import { BoardRenderer, crackMaskRect } from './BoardRenderer'
import {
  applyGravity,
  clearCells,
  isGarbageBoardCell,
  markGarbageBoardCell,
  overflowPositionKey,
} from '../game/board'
import {
  createInitialGameState,
  type BlockValue,
  type FallingBlock,
  type GameState,
} from '../types/GameState'
import {
  BLOCK_COLORS,
  CELL_SIZE,
  GARBAGE_BLOCK_COLOR,
} from '../constants/colors'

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

/**
 * ガラスブロックテクスチャの差し込み (Issue #106 観点24 用)。
 * fxMock と同じ流儀で、enabled=false の間は null (= jsdom の実挙動) を返し、
 * enabled=true の間だけフェイクテクスチャを返してスプライト経路を開く。
 */
const glassMock = vi.hoisted(() => ({
  enabled: false,
  // Sprite.width の setter が texture.orig.width を読むため orig も持たせる。
  texture: {
    width: 192,
    height: 192,
    orig: { width: 192, height: 192 },
    frame: { x: 0, y: 0, width: 192, height: 192 },
  },
  // お邪魔 (灰色) テクスチャ (Issue #159)。通常テクスチャとは別個体で、
  // sprite.texture の同一性で「灰色が選ばれた」ことを検証できるようにする。
  garbageTexture: {
    width: 192,
    height: 192,
    orig: { width: 192, height: 192 },
    frame: { x: 0, y: 0, width: 192, height: 192 },
  },
}))

vi.mock('./effects/glassBlock', async importOriginal => {
  const actual = await importOriginal<typeof import('./effects/glassBlock')>()
  return {
    ...actual,
    getGlassBlockTexture: () => (glassMock.enabled ? glassMock.texture : null),
    getGarbageGlassBlockTexture: () =>
      glassMock.enabled ? glassMock.garbageTexture : null,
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

  it('E7: 横移動してから着地しても、着地セルは falling の描画位置を引き継ぐ', () => {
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
    // Issue #106: 着地スクアッシュは撤去されたため、visual に変形量は
    // 存在しない (硬いガラスは潰れない)。
    expect(cell).not.toHaveProperty('squash')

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
    // Issue #106: 着地スクアッシュは撤去済み (変形量を持たない)。
    expect(cell).not.toHaveProperty('squash')

    renderer.destroy({ children: true })
  })

  it('E9: 着地フレームに近傍へ現れた無関係なセルは falling の補間状態を引き継がない (PR #127 レビュー)', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 8.6, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    const fallingY = rendererInternals(renderer).fallingVisual!.y
    expect(fallingY).toBeCloseTo(8.6 * CELL_SIZE)

    // 1 セルピースが (9, 2) に着地するのと同一フレームで、隣 (9, 3) に
    // 無関係なセルが現れる (重力落下の模擬)。(9, 3) はアンカー着地
    // 目標から 1 セル以内だが、ピースの実セル位置ではない。
    state.board[9][2] = 3
    state.board[9][3] = 5
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()

    const landed = rendererInternals(renderer).visuals.get(9 * state.cols + 2)
    expect(landed).toBeDefined()
    // 着地セル本人は従来通り falling の位置 (≈412.8) を引き継ぐ。
    expect(Math.abs(landed!.y - fallingY)).toBeLessThan(5)

    const other = rendererInternals(renderer).visuals.get(9 * state.cols + 3)
    expect(other).toBeDefined()
    // 無関係なセルは引き継がず、既定の生成位置 (targetY-14 = 418) から
    // バネで落ち着く途中であること (引き継いでいれば ≈412.8 になる)。
    expect(other!.y).toBeGreaterThan(417)
    expect(Math.abs(other!.y - fallingY)).toBeGreaterThan(5)

    renderer.destroy({ children: true })
  })
})

/**
 * はみ出しブロックの描画 (Issue #71)。
 *
 * はみ出しは盤面外キー (overflowPositionKey(col, row)、負数) の visual
 * として水面より上 (y=row×CELL_SIZE) に描かれ、消去通知でははみ出し
 * セルの値・位置からゴーストが決まる。沈み込み (overflowCells の空化)
 * ではゴーストを出さずに visual だけが掃除される。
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
  it('RND-01: overflowCells 有りで update するとはみ出しキーの visual が目標位置 (col×cellSize, -cellSize) に来る', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    const visual = overflowInternals(renderer).visuals.get(
      overflowPositionKey(2, -1)
    )
    expect(visual).toBeDefined()
    expect(Math.abs(visual!.x - 2 * CELL_SIZE)).toBeLessThan(2)
    expect(Math.abs(visual!.y - -CELL_SIZE)).toBeLessThan(2)

    renderer.destroy({ children: true })
  })

  it('RND-02: 複数フレーム update してもはみ出しキーの visual は 1 個のまま (同一オブジェクト)', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    const key = overflowPositionKey(2, -1)
    renderer.update()
    const first = overflowInternals(renderer).visuals.get(key)
    expect(first).toBeDefined()

    for (let i = 0; i < 10; i++) {
      clock.advance(16)
      renderer.update()
    }
    const keys = [...overflowInternals(renderer).visuals.keys()].filter(
      k => k === key
    )
    expect(keys).toHaveLength(1)
    expect(overflowInternals(renderer).visuals.get(key)).toBe(first)

    renderer.destroy({ children: true })
  })

  it('RND-03: notifyCleared({はみ出しキー}) でゴーストが 1 個出て、寿命 (1500ms) 後に 0 になる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()

    renderer.notifyCleared(new Set([overflowPositionKey(2, -1)]))
    expect(renderer.activeGhostCount).toBe(1)

    clock.advance(1600)
    renderer.update()
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })

  it('RND-04: ゴーストの値・位置は、はみ出しの value / col から決まる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 5, col: 3, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    renderer.notifyCleared(new Set([overflowPositionKey(3, -1)]))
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

  it('RND-06: 沈み込み (overflowCells が空に) 後の update ではみ出し visual が掃除され、ゴーストは出ない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(true)

    // 沈み込みの模擬: notifyCleared を経由せず overflowCells だけが消える。
    state.overflowCells = []
    state.board[9][1] = 2
    clock.advance(16)
    renderer.update()

    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(false)
    expect(renderer.activeGhostCount).toBe(0)

    renderer.destroy({ children: true })
  })

  it('RND-07: 沈み込み後の row0 セルには通常 visual が新規生成される', () => {
    const clock = makeClock()
    const state = emptyState()
    // col=1: 最下段に 5 だけがあり、はみ出し 2 がその上へ沈む余地がある。
    state.board[9][1] = 5
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.update()
    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(true)

    // 重力で、はみ出しが盤面内 (row=8) へ沈み込む。
    applyGravity(state)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[8][1]).toBe(2)

    clock.advance(16)
    renderer.update()
    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(false)
    const sunk = overflowInternals(renderer).visuals.get(8 * state.cols + 1)
    expect(sunk).toBeDefined()

    renderer.destroy({ children: true })
  })

  it('RND-11: はみ出し表示中に setState で別盤面へ切り替えると、はみ出し visual は持ち越されない', () => {
    const clock = makeClock()
    const stateA = emptyState()
    stateA.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const renderer = new BoardRenderer(stateA, {}, clock.now)
    renderer.update()
    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(true)

    const stateB = emptyState()
    renderer.setState(stateB)
    renderer.update()
    expect(
      overflowInternals(renderer).visuals.has(overflowPositionKey(1, -1))
    ).toBe(false)

    renderer.destroy({ children: true })
  })
})

/**
 * 盤面 + はみ出し + fallingBlock の 3 者共存描画 (Issue #71 レビュー S1)。
 *
 * textPool は実際に描く数 (占有盤面セル + はみ出し + falling のセル数)
 * ちょうどまで拡張される (PR #127 レビューで盤面寸法ベースの概算式
 * から実数ベースへ変更)。フォールバック描画 (ガラス不可環境) では
 * drawBlock が textPool[textIndex] を引くため、容量不足だと例外になる。
 * 従来の RND 系テストは共存ケースを描画していなかったため、満杯盤面で
 * 実際に描かせて固定する。jsdom ではガラススプライトが null になり、
 * 常にフォールバック経路になる。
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
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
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
    // はみ出しと falling の両方が visual として存在すること。
    expect(internals.visuals.has(overflowPositionKey(2, -1))).toBe(true)
    expect(internals.fallingVisual?.owner).toBe(falling)
    // プールは実際の描画数ちょうど (盤面 cols*rows + はみ出し 1 +
    // falling 1 = 52 本) まで拡張され、全て使い切る (PR #127 レビュー)。
    expect(internals.textPool).toHaveLength(state.cols * state.rows + 2)
    expect(internals.textPool.filter(t => t.visible)).toHaveLength(
      state.cols * state.rows + 2
    )

    renderer.destroy({ children: true })
  })

  it('RND-13: 満杯盤面 + はみ出し 8 個でもプールが実数ぶん拡張され例外なく描ける (PR #127 レビュー)', () => {
    const clock = makeClock()
    const state = emptyState()
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        state.board[r][c] = (((r + c) % 6) + 1) as BlockValue
      }
    }
    const renderer = new BoardRenderer(state, {}, clock.now)
    // setState の後に手作りではみ出しを 8 個追加する (概算式ベースの
    // 旧プールでは 50 + 8 = 58 本ちょうどで際どく、行が深い分は
    // 数え方次第で不足しえた。実数ベースでは描画時に拡張される)。
    state.overflowCells = [
      { value: 1, col: 0, row: -1 },
      { value: 2, col: 0, row: -2 },
      { value: 3, col: 1, row: -1 },
      { value: 4, col: 1, row: -2 },
      { value: 5, col: 2, row: -1 },
      { value: 6, col: 2, row: -2 },
      { value: 7, col: 3, row: -1 },
      { value: 1, col: 4, row: -1 },
    ]
    expect(() => {
      for (let i = 0; i < 10; i++) {
        clock.advance(16)
        renderer.update()
      }
    }).not.toThrow()

    const internals = coexistInternals(renderer)
    expect(internals.useGlass).toBe(false)
    // 盤面 50 + はみ出し 8 = 58 本がプールちょうどで全て表示される。
    expect(internals.textPool).toHaveLength(state.cols * state.rows + 8)
    expect(internals.textPool.filter(t => t.visible)).toHaveLength(
      state.cols * state.rows + 8
    )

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
  /** Issue #98: 生の sprite.mask (Graphics | null | undefined)。 */
  mask: unknown
}
interface FxInternals {
  fxSpritePool: FxSpriteView[]
  fxSpriteCursor: number
  fxSpriteLayer: unknown
  fxGraphics: Graphics
  ghosts: {
    cx: number
    cy: number
    value: BlockValue
    startMs: number
    phase: number
  }[]
  /** Issue #98: ヒビマスクプールと今フレームの割当数。 */
  crackMaskPool: { visible: boolean; destroyed: boolean }[]
  crackMaskCursor: number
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
    // ヒビはガラスの中の傷なので、中心はゴースト中心ではなくその
    // フレームの本体中心 (震え込み) に付く (Nit 3)。本体中心は
    // expectedMaskRect の矩形中心と一致する。
    const maskRect = expectedMaskRect(ghost, 225)
    const bodyCx = maskRect.x + maskRect.width / 2
    const bodyCy = maskRect.y + maskRect.height / 2
    // 暗パス: 暗色 tint、本体中心から (+0.8, +0.8) ずれ、alpha は 0.55 系。
    expect(dark.tint).toBe(0x0a1420)
    expect(dark.x).toBeCloseTo(bodyCx + 0.8, 10)
    expect(dark.y).toBeCloseTo(bodyCy + 0.8, 10)
    expect(dark.alpha).toBeCloseTo(0.55, 10)
    // 白パス: 白 tint、本体中心ちょうど、alpha は 0.9 系。
    expect(light.tint).toBe(0xffffff)
    expect(light.x).toBeCloseTo(bodyCx, 10)
    expect(light.y).toBeCloseTo(bodyCy, 10)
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
    // Issue #98 (CM-N-01 を BR-01 へ統合): 両パスともヒビマスクが付き、
    // マスクはパスごとに別個体で、プールの先頭 2 個と同一であること。
    const internals = fxInternals(renderer)
    expect(dark.mask).toBeTruthy()
    expect(light.mask).toBeTruthy()
    expect(dark.mask).not.toBe(light.mask)
    expect((dark.mask as { visible: boolean }).visible).toBe(true)
    expect((light.mask as { visible: boolean }).visible).toBe(true)
    expect(internals.crackMaskCursor).toBe(2)
    expect(internals.crackMaskPool).toHaveLength(2)
    expect(dark.mask).toBe(internals.crackMaskPool[0])
    expect(light.mask).toBe(internals.crackMaskPool[1])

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

    const props = (r: BoardRenderer) => {
      const internals = fxInternals(r)
      return visibleFxSprites(r).map(s => ({
        texture: s.texture,
        tint: s.tint,
        alpha: s.alpha,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        scaleX: s.scale.x,
        scaleY: s.scale.y,
        // Issue #98 (CM-V-02): マスクの同一性も決定性の一部。プール内の
        // インデックスと表示状態で比較する (2 台のレンダラ間で Graphics
        // 個体そのものは一致しないため)。
        maskIndex: internals.crackMaskPool.indexOf(
          s.mask as { visible: boolean; destroyed: boolean }
        ),
        maskVisible: s.mask ? (s.mask as { visible: boolean }).visible : false,
      }))
    }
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
      expect(propsB[i].maskIndex).toBe(pa.maskIndex)
      expect(propsB[i].maskVisible).toBe(pa.maskVisible)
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
    state2.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer2 = new BoardRenderer(state2, {}, clock2.now)
    settle(renderer2, clock2)
    renderer2.notifyCleared(new Set([overflowPositionKey(2, -1)]))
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
    // Issue #98 (CM-T-02): 失効後はマスクも全て外れ、ヒビマスクは
    // 全て隠れ、マスクプールもそれ以上増えない。Pixi v8 では
    // mask = null 代入後の getter は undefined を返すため、null 判定は
    // `== null` で行う (toBeNull は使わない)。
    const maskPoolSize = fxInternals(renderer).crackMaskPool.length
    expect(maskPoolSize).toBeGreaterThan(0)
    for (const s of fxInternals(renderer).fxSpritePool) {
      expect(s.mask == null).toBe(true)
    }
    for (const m of fxInternals(renderer).crackMaskPool) {
      expect(m.visible).toBe(false)
    }
    for (let i = 0; i < 5; i++) {
      clock.advance(16)
      renderer.update()
    }
    expect(fxInternals(renderer).fxSpritePool).toHaveLength(poolSize)
    expect(fxInternals(renderer).crackMaskPool).toHaveLength(maskPoolSize)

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
      // Issue #98 (CM-X-01): テクスチャが無い環境ではヒビ自体が出ない
      // ため、ヒビマスクプールも一切作られない。
      expect(fxInternals(renderer).crackMaskPool).toHaveLength(0)
      expect(fxInternals(renderer).crackMaskCursor).toBe(0)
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
    // プールは実際の描画数ちょうど (占有盤面 0 + 保留 7 + falling 1)
    // まで拡張される (PR #127 レビューで実数ベースへ変更)。
    expect(internals.textPool).toHaveLength(values.length + 1)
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
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    state.fallingBlock = { value: 5, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setPendingGarbage([1])
    clock.advance(16)
    renderer.update()

    const visible = pendingInternals(renderer).textPool.filter(t => t.visible)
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

/**
 * ヒビマスク (Issue #98、観点 CM-*)。
 *
 * ヒビはブロックの表面を走るものなので、輪郭の外へはみ出してはならない。
 * 実装はヒビの両パス (暗パス + 白パス) に、本体と同じ変換 (震え込みの
 * 中心・bodyScale 倍のサイズ) から crackMaskRect で作った角丸矩形マスクを
 * 付け、テクスチャの拡大・回転・反転の散らしはそのままに輪郭で切り抜く。
 * 本テスト群は「マスク幾何 = 本体矩形」「ヒビが見えている間は両パスとも
 * マスク付き」「プール衛生 (マスクが発光・泡・次ゴーストへ漏れない)」を
 * 固定する。
 *
 * カバレッジ上の注記:
 * (a) NG-01〜NG-03 が引き続き通る理由: マスクの roundRect / fill は
 *     fxGraphics ではなくマスク専用 Graphics 上で呼ばれるため、
 *     fxGraphics への spy には観測されない。
 * (b) ガラス経路 (glassBlock テクスチャで本体を描く経路) は直接テスト
 *     できない: jsdom ではガラススプライトが作れず、glassBlock のモックも
 *     本ハーネスには無い。ガラス経路の可視輪郭も crackMaskRect と同一の
 *     幾何 (pad 0.75px・本体 46.5px・角半径 8px を sizePx 倍) であることは
 *     実装コメントで担保され、本テスト群では CM-GEO の数式同一性で間接的
 *     に固定するに留める。
 * (c) jsdom ではラスタライズされないため、「輪郭の外にヒビが見えない」
 *     という受け入れ条件そのものはピクセルでは検証できない。代わりに
 *     マスク幾何 = 本体矩形、両ヒビパスへのマスク付与、スプライト変換の
 *     散らし不変を固定することで間接的に担保する。
 * (d) Pixi v8 では sprite.mask = null 代入後の getter は null ではなく
 *     undefined を返す。「マスク無し」の検証は必ず `mask == null` で行い、
 *     toBeNull() は使わない。
 */
type GhostView = FxInternals['ghosts'][number]
type RectTuple = [number, number, number, number, number]

/**
 * drawGhost の本体変換 (Issue #98 §0.4) を複製し、そのフレームで
 * ヒビマスクに期待される矩形を返す。BR-04 が発光エンベロープを
 * 複製するのと同じ流儀で、sin の震え値をハードコードしない。
 *
 * 役割分担: 数式そのものは CM-GEO-01〜08 と CM-B-06 がハードコード
 * した値で固定している。本ヘルパーは crackMaskRect を呼ぶため数式の
 * 検証にはならず、検証しているのは配線 — プールされたマスク Graphics
 * が実際に本体変換の矩形で描かれていること — である。
 */
function expectedMaskRect(
  gh: GhostView,
  elapsedMs: number,
  cellSize: number = CELL_SIZE
): ReturnType<typeof crackMaskRect> {
  const nowMs = gh.startMs + elapsedMs
  const p = elapsedMs / 1500
  const crumble = Math.min(p / 0.38, 1)
  const jitter = crumble * crumble * 2.2 * Math.sin(nowMs * 0.09 + gh.phase * 9)
  const gasFade = p < 0.3 ? 0 : Math.min((p - 0.3) / 0.32, 1)
  const bodyScale =
    (1 - 0.1 * crumble) * (1 + 0.1 * gasFade) - 0.05 * Math.max(p - 0.6, 0)
  return crackMaskRect(
    gh.cx + jitter,
    gh.cy + jitter * 0.6,
    cellSize * bodyScale,
    cellSize
  )
}

function expectRectCloseTo(
  actual: RectTuple,
  expected: ReturnType<typeof crackMaskRect>
): void {
  expect(actual[0]).toBeCloseTo(expected.x, 10)
  expect(actual[1]).toBeCloseTo(expected.y, 10)
  expect(actual[2]).toBeCloseTo(expected.width, 10)
  expect(actual[3]).toBeCloseTo(expected.height, 10)
  expect(actual[4]).toBeCloseTo(expected.radius, 10)
}

/** spy 対象の Graphics 個体に対して呼ばれた roundRect の引数一覧。 */
function roundRectTuplesFor(
  spy: { mock: { calls: unknown[][]; instances: unknown[] } },
  instance: unknown
): RectTuple[] {
  const tuples: RectTuple[] = []
  spy.mock.calls.forEach((call, i) => {
    if (spy.mock.instances[i] === instance) {
      tuples.push(call as unknown as RectTuple)
    }
  })
  return tuples
}

describe('BoardRenderer のヒビマスク (Issue #98)', () => {
  beforeEach(() => {
    fxMock.enabled = true
  })
  afterEach(() => {
    fxMock.enabled = false
    vi.restoreAllMocks()
  })

  it('CM-GEO-01: 基準寸法 (sizePx = cellSize = 48) では pad 0.75・内寸 46.5・半径 8', () => {
    const r = crackMaskRect(24, 456, 48, 48)
    expect(r.x).toBeCloseTo(0.75, 10)
    expect(r.y).toBeCloseTo(432.75, 10)
    expect(r.width).toBeCloseTo(46.5, 10)
    expect(r.height).toBeCloseTo(46.5, 10)
    expect(r.radius).toBeCloseTo(8, 10)
  })

  it('CM-GEO-02: ratio 0.9 では pad・半径も 0.9 倍に線形追随する', () => {
    const r = crackMaskRect(24, 456, 43.2, 48)
    expect(r.x).toBeCloseTo(3.075, 10)
    expect(r.y).toBeCloseTo(435.075, 10)
    expect(r.width).toBeCloseTo(41.85, 10)
    expect(r.height).toBeCloseTo(41.85, 10)
    expect(r.radius).toBeCloseTo(7.2, 10)
  })

  it('CM-GEO-03: ratio 1.1 でも線形 (現行 bodyScale では到達しない範囲の数式固定)', () => {
    const r = crackMaskRect(24, 456, 52.8, 48)
    expect(r.x).toBeCloseTo(-1.575, 10)
    // y は定義式どおり 456 - 26.4 + 0.825 = 430.425。
    expect(r.y).toBeCloseTo(430.425, 10)
    expect(r.width).toBeCloseTo(51.15, 10)
    expect(r.height).toBeCloseTo(51.15, 10)
    expect(r.radius).toBeCloseTo(8.8, 10)
  })

  it('CM-GEO-04: ratio 1 では cellSize に依らず inset 0.75・半径 8', () => {
    for (const cs of [36, 60]) {
      const r = crackMaskRect(100, 100, cs, cs)
      expect(r.x).toBeCloseTo(100 - cs / 2 + 0.75, 10)
      expect(r.y).toBeCloseTo(100 - cs / 2 + 0.75, 10)
      expect(r.width).toBeCloseTo(cs - 1.5, 10)
      expect(r.radius).toBeCloseTo(8, 10)
    }
  })

  it('CM-GEO-05: ratio 0.5 (sizePx 30 / cellSize 60)', () => {
    const r = crackMaskRect(50, 50, 30, 60)
    expect(r.x).toBeCloseTo(35.375, 10)
    expect(r.y).toBeCloseTo(35.375, 10)
    expect(r.width).toBeCloseTo(29.25, 10)
    expect(r.height).toBeCloseTo(29.25, 10)
    expect(r.radius).toBeCloseTo(4, 10)
  })

  it('CM-GEO-06: 小数・負の中心でもクランプせず数式どおり', () => {
    const r = crackMaskRect(100.37, -24, 48, 48)
    expect(r.x).toBeCloseTo(77.12, 10)
    expect(r.y).toBeCloseTo(-47.25, 10)
    expect(r.width).toBeCloseTo(46.5, 10)
    expect(r.height).toBeCloseTo(46.5, 10)
    expect(r.radius).toBeCloseTo(8, 10)
  })

  it('CM-GEO-07: 封じ込め性質 — 矩形は本体正方形の内側に収まり、中心を保ち、正方形である', () => {
    const sizes = [30, 43.2, 46.1053, 48, 52.8]
    const cellSizes = [36, 48, 60]
    const centres: [number, number][] = [
      [0, 0],
      [24, 456],
      [-24, -24],
      [100.37, 33.3],
    ]
    for (const sizePx of sizes) {
      for (const cellSize of cellSizes) {
        for (const [cx, cy] of centres) {
          const r = crackMaskRect(cx, cy, sizePx, cellSize)
          expect(r.x).toBeGreaterThanOrEqual(cx - sizePx / 2)
          expect(r.y).toBeGreaterThanOrEqual(cy - sizePx / 2)
          expect(r.x + r.width).toBeLessThanOrEqual(cx + sizePx / 2)
          expect(r.y + r.height).toBeLessThanOrEqual(cy + sizePx / 2)
          expect(r.width).toBe(r.height)
          expect(r.radius).toBeLessThan(r.width / 2)
          expect(r.x + r.width / 2).toBeCloseTo(cx, 10)
          expect(r.y + r.height / 2).toBeCloseTo(cy, 10)
        }
      }
    }
  })

  it('CM-GEO-08: sizePx 0 の退化ケースでも NaN にならず中心点に潰れる (数式固定のみ)', () => {
    const r = crackMaskRect(10, 20, 0, 48)
    expect(r).toEqual({ x: 10, y: 20, width: 0, height: 0, radius: 0 })
    for (const v of Object.values(r)) expect(Number.isNaN(v)).toBe(false)
  })

  it('CM-B-06: sizePx 47 / 48 / 49 の 3 点で pad と半径が線形に変わる', () => {
    // 期待値は crackMaskRect の定義式 (pad = 0.75 × sizePx/cellSize)
    // から算出したもの。
    const cases: {
      size: number
      x: number
      y: number
      w: number
      rad: number
    }[] = [
      { size: 47, x: 1.234375, y: 433.234375, w: 45.53125, rad: 7.8333333333 },
      { size: 48, x: 0.75, y: 432.75, w: 46.5, rad: 8 },
      { size: 49, x: 0.265625, y: 432.265625, w: 47.46875, rad: 8.1666666667 },
    ]
    for (const c of cases) {
      const r = crackMaskRect(24, 456, c.size, 48)
      expect(r.x).toBeCloseTo(c.x, 10)
      expect(r.y).toBeCloseTo(c.y, 10)
      expect(r.width).toBeCloseTo(c.w, 10)
      expect(r.height).toBeCloseTo(c.w, 10)
      expect(r.radius).toBeCloseTo(c.rad, 10)
    }
  })

  it('CM-INT-01: マスクの roundRect は本体変換から複製した期待矩形と一致し、個体は両パスのマスクそのもの', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225)
    renderer.update()

    const [dark, light] = visibleFxSprites(renderer)
    const gh = fxInternals(renderer).ghosts[0]
    const expected = expectedMaskRect(gh, 225)
    // 本体描画など他の roundRect 呼び出しは引数ではなく個体で切り分ける。
    for (const mask of [dark.mask, light.mask]) {
      expect(mask).toBeTruthy()
      const tuples = roundRectTuplesFor(spy, mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expected)
    }

    renderer.destroy({ children: true })
  })

  it('CM-N-02: ヒビ+発光の重なり (p≈0.35) ではヒビ 2 枚だけがマスクされ、発光 2 枚はマスク無し', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(525) // p = 0.35
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(4)
    const [dark, light, halo, core] = visible
    expect(texIn(getCrackTextures(), dark.texture)).toBe(true)
    expect(texIn(getCrackTextures(), light.texture)).toBe(true)
    expect(texIn(getGlowTextures(), halo.texture)).toBe(true)
    expect(texIn(getGlowTextures(), core.texture)).toBe(true)
    expect(dark.mask).toBeTruthy()
    expect(light.mask).toBeTruthy()
    expect(dark.mask).not.toBe(light.mask)
    expect(halo.mask == null).toBe(true)
    expect(core.mask == null).toBe(true)
    const internals = fxInternals(renderer)
    expect(internals.crackMaskCursor).toBe(2)
    expect(internals.crackMaskPool).toHaveLength(2)

    renderer.destroy({ children: true })
  })

  it('CM-N-03: 発光段階 (p=0.5) と泡段階 (p=0.75) ではマスク消費は 0', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(750) // p = 0.5
    renderer.update()
    const glow = visibleFxSprites(renderer)
    expect(glow).toHaveLength(2)
    for (const s of glow) expect(s.mask == null).toBe(true)
    expect(fxInternals(renderer).crackMaskCursor).toBe(0)

    clock.advance(375) // 累計 1125ms、p = 0.75
    renderer.update()
    const bubbles = visibleFxSprites(renderer)
    expect(bubbles.length).toBeGreaterThan(0)
    expect(bubbles.every(s => texIn(getBubbleTextures(), s.texture))).toBe(true)
    for (const s of bubbles) expect(s.mask == null).toBe(true)
    expect(fxInternals(renderer).crackMaskCursor).toBe(0)

    renderer.destroy({ children: true })
  })

  it('CM-N-04: マスク幾何はフレームごとの本体変換に追随し、マスク個体はプールで再利用される', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    const gh = () => fxInternals(renderer).ghosts[0]

    clock.advance(100)
    renderer.update()
    const first = visibleFxSprites(renderer)
    expect(first).toHaveLength(2)
    for (const s of first) {
      const tuples = roundRectTuplesFor(spy, s.mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expectedMaskRect(gh(), 100))
    }
    const firstMasks = first.map(s => s.mask)

    spy.mockClear()
    clock.advance(200) // 累計 300ms
    renderer.update()
    const second = visibleFxSprites(renderer)
    expect(second).toHaveLength(2)
    second.forEach((s, i) => {
      expect(s.mask).toBe(firstMasks[i])
      const tuples = roundRectTuplesFor(spy, s.mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expectedMaskRect(gh(), 300))
    })

    renderer.destroy({ children: true })
  })

  it('CM-N-05: はみ出しゴースト (中心 cy<0) でもヒビはマスクされ、幾何に負値の特例は無い', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)
    renderer.notifyCleared(new Set([overflowPositionKey(2, -1)]))
    clock.advance(225)
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(2)
    const gh = fxInternals(renderer).ghosts[0]
    expect(gh.cy).toBeCloseTo(-CELL_SIZE / 2, 10)
    const expected = expectedMaskRect(gh, 225)
    for (const s of visible) {
      expect(s.mask).toBeTruthy()
      const tuples = roundRectTuplesFor(spy, s.mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expected)
    }

    renderer.destroy({ children: true })
  })

  it('CM-V-01: 20 ゴースト一斉ヒビでも散らし (大きさ・回転・反転) は不変で、全スプライトが自ゴーストの本体矩形でマスクされる', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const cells: { row: number; col: number; value: BlockValue }[] = []
    for (let r = 6; r <= 9; r++) {
      for (let c = 0; c < 5; c++) {
        cells.push({
          row: r,
          col: c,
          value: (((r + c) % 6) + 1) as BlockValue,
        })
      }
    }
    const { clock, renderer } = makeGhostScene(cells)
    clock.advance(225)
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(40) // 20 ゴースト × 2 パス
    const ghosts = fxInternals(renderer).ghosts
    expect(ghosts).toHaveLength(20)
    const lightSigns = new Set<number>()
    const rotations = new Set<number>()
    const textures = new Set<unknown>()
    for (let k = 0; k < 20; k++) {
      const dark = visible[k * 2]
      const light = visible[k * 2 + 1]
      expect(dark.tint).toBe(0x0a1420)
      expect(light.tint).toBe(0xffffff)
      // 描画サイズ: |scale.y| × テクスチャ長辺 (fx モックは 96)。
      const drawn = Math.abs(light.scale.y) * 96
      expect(drawn).toBeGreaterThanOrEqual(1.35 * CELL_SIZE)
      expect(drawn).toBeLessThanOrEqual(1.65 * CELL_SIZE)
      expect(Math.abs(dark.scale.y)).toBeCloseTo(
        Math.abs(light.scale.y) * 1.05,
        10
      )
      expect(light.rotation).toBeGreaterThanOrEqual(0)
      expect(light.rotation).toBeLessThan(Math.PI * 2)
      expect(Math.sign(dark.scale.x)).toBe(Math.sign(light.scale.x))
      lightSigns.add(Math.sign(light.scale.x))
      rotations.add(light.rotation)
      textures.add(light.texture)
      // 最大・反転個体を含め、全スプライトが自ゴーストの本体矩形マスク。
      const expected = expectedMaskRect(ghosts[k], 225)
      for (const s of [dark, light]) {
        expect(s.mask).toBeTruthy()
        const tuples = roundRectTuplesFor(spy, s.mask)
        expect(tuples).toHaveLength(1)
        expectRectCloseTo(tuples[0], expected)
      }
    }
    // 空転防止: 反転は両符号、回転とテクスチャも実際に散っている。
    expect(lightSigns.has(1)).toBe(true)
    expect(lightSigns.has(-1)).toBe(true)
    expect(rotations.size).toBeGreaterThanOrEqual(2)
    expect(textures.size).toBeGreaterThanOrEqual(2)

    renderer.destroy({ children: true })
  })

  it('CM-X-02: ヒビテクスチャが 1 種だけ非 null でも、その 1 種で両パスともマスク付きで描かれる', () => {
    const original = fxMock.crack
    const sole = original[1]
    fxMock.crack = [null, sole, null, null] as typeof original
    try {
      const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      clock.advance(225)
      renderer.update()
      const visible = visibleFxSprites(renderer)
      expect(visible).toHaveLength(2)
      for (const s of visible) {
        expect(s.texture).toBe(sole as unknown as Texture)
        expect(s.mask).toBeTruthy()
      }
      expect(visible[0].mask).not.toBe(visible[1].mask)
      expect(fxInternals(renderer).crackMaskCursor).toBe(2)
      renderer.destroy({ children: true })
    } finally {
      fxMock.crack = original
    }
  })

  it('CM-X-03: 発光・泡テクスチャが全 null でもヒビはマスクされ、泡段階では残存マスクが掃除される', () => {
    const originalGlow = fxMock.glow
    const originalBubble = fxMock.bubble
    fxMock.glow = [null, null] as unknown as typeof originalGlow
    fxMock.bubble = [null, null, null, null] as unknown as typeof originalBubble
    try {
      const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      clock.advance(225)
      renderer.update()
      const crack = visibleFxSprites(renderer)
      expect(crack).toHaveLength(2)
      for (const s of crack) expect(s.mask).toBeTruthy()
      expect(fxInternals(renderer).crackMaskCursor).toBe(2)

      clock.advance(900) // 累計 1125ms、泡段階だがテクスチャ無し
      renderer.update()
      expect(visibleFxSprites(renderer)).toHaveLength(0)
      expect(fxInternals(renderer).crackMaskCursor).toBe(0)
      for (const s of fxInternals(renderer).fxSpritePool) {
        expect(s.visible).toBe(false)
        expect(s.mask == null).toBe(true)
      }
      renderer.destroy({ children: true })
    } finally {
      fxMock.glow = originalGlow
      fxMock.bubble = originalBubble
    }
  })

  it('CM-X-04: ゴーストが無ければ何度描いてもマスクプールは作られない', () => {
    const clock = makeClock()
    const renderer = new BoardRenderer(emptyState(), {}, clock.now)
    expect(() => {
      for (let i = 0; i < 10; i++) {
        clock.advance(16)
        renderer.update()
      }
    }).not.toThrow()
    expect(fxInternals(renderer).crackMaskPool).toHaveLength(0)
    expect(fxInternals(renderer).crackMaskCursor).toBe(0)
    renderer.destroy({ children: true })
  })

  it('CM-T-01: 同一プール個体が ヒビ→発光→泡 と回っても、マスクはヒビのフレームでしか付かない', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    const internals = fxInternals(renderer)

    // フレーム 1 (225ms): プール先頭 2 個がヒビパスで、両方マスク付き。
    clock.advance(225)
    renderer.update()
    const pool = internals.fxSpritePool
    expect(pool[0].mask).toBeTruthy()
    expect(pool[1].mask).toBeTruthy()
    const maskA = pool[0].mask as { visible: boolean }
    const maskB = pool[1].mask as { visible: boolean }
    expect(maskA.visible).toBe(true)
    expect(maskB.visible).toBe(true)

    // フレーム 2 (累計 750ms, p=0.5): 同じ個体が発光ハロー/芯として
    // 表示されるが、マスクは外れている (貸し出し時クリア)。使われ
    // なくなったマスク個体は隠れている。
    clock.advance(525)
    renderer.update()
    const glowVisible = visibleFxSprites(renderer)
    expect(glowVisible).toHaveLength(2)
    expect(glowVisible[0]).toBe(pool[0])
    expect(glowVisible[1]).toBe(pool[1])
    for (const s of glowVisible) {
      expect(s.visible).toBe(true)
      expect(s.mask == null).toBe(true)
    }
    expect(maskA.visible).toBe(false)
    expect(maskB.visible).toBe(false)

    // フレーム 3 (累計 1125ms, p=0.75): 泡も全てマスク無し。
    clock.advance(375)
    renderer.update()
    const bubbles = visibleFxSprites(renderer)
    expect(bubbles.length).toBeGreaterThan(0)
    for (const s of bubbles) expect(s.mask == null).toBe(true)

    renderer.destroy({ children: true })
  })

  it('CM-T-03: マスク消費が減るフレームでは余剰マスクが隠れ、後発ゴーストのヒビだけがマスクされる', () => {
    const { clock, state, renderer } = makeGhostScene([
      { row: 9, col: 0, value: 3 },
      { row: 9, col: 1, value: 4 },
    ])
    const internals = fxInternals(renderer)

    // 段階 1: 2 ゴースト同時ヒビ → マスク 4 個消費。
    clock.advance(225)
    renderer.update()
    expect(visibleFxSprites(renderer)).toHaveLength(4)
    expect(internals.crackMaskCursor).toBe(4)
    expect(internals.crackMaskPool).toHaveLength(4)

    // 段階 2: 両方とも発光のみ (累計 750ms) → 消費 0、全マスクが隠れる。
    clock.advance(525)
    renderer.update()
    expect(internals.crackMaskCursor).toBe(0)
    for (const m of internals.crackMaskPool) expect(m.visible).toBe(false)
    for (const s of visibleFxSprites(renderer)) {
      expect(s.mask == null).toBe(true)
    }

    // 段階 3: 後発ゴースト C がヒビ段階に入る (先行 2 体は泡段階)。
    // マスクされるのは C のヒビだけ、余剰マスク (プール 2,3) は隠れたまま。
    state.board[9][2] = 5
    const posC = new Set<number>([9 * state.cols + 2])
    renderer.notifyCleared(posC)
    clearCells(state, posC)
    clock.advance(225)
    renderer.update()
    expect(internals.crackMaskCursor).toBe(2)
    const visible = visibleFxSprites(renderer)
    const crackSprites = visible.filter(s =>
      texIn(getCrackTextures(), s.texture)
    )
    expect(crackSprites).toHaveLength(2)
    expect(crackSprites[0].mask).toBe(internals.crackMaskPool[0])
    expect(crackSprites[1].mask).toBe(internals.crackMaskPool[1])
    expect(internals.crackMaskPool[2].visible).toBe(false)
    expect(internals.crackMaskPool[3].visible).toBe(false)
    const bubbleSprites = visible.filter(s =>
      texIn(getBubbleTextures(), s.texture)
    )
    expect(bubbleSprites.length).toBeGreaterThan(0)
    for (const s of bubbleSprites) expect(s.mask == null).toBe(true)

    renderer.destroy({ children: true })
  })

  it('CM-T-04: ヒビの途中で setState しても、切替先のゴーストにマスクは漏れない', () => {
    const a = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    a.clock.advance(225)
    a.renderer.update()
    expect(fxInternals(a.renderer).crackMaskCursor).toBe(2)

    const stateB = emptyState()
    stateB.board[9][1] = 4
    a.renderer.setState(stateB)
    a.renderer.update()
    const pos = new Set<number>([9 * stateB.cols + 1])
    a.renderer.notifyCleared(pos)
    clearCells(stateB, pos)
    a.clock.advance(750) // 切替先ゴーストの発光段階
    a.renderer.update()

    const visible = visibleFxSprites(a.renderer)
    expect(visible.length).toBeGreaterThan(0)
    for (const s of visible) expect(s.mask == null).toBe(true)
    expect(fxInternals(a.renderer).crackMaskCursor).toBe(0)

    a.renderer.destroy({ children: true })
  })

  it('CM-T-05: マスクプールは同時ピーク数までしか伸びず、逐次ゴーストでは再利用される', () => {
    const clock = makeClock()
    const state = emptyState()
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = fxInternals(renderer)

    // 逐次 5 ゴースト: 各回ヒビを描いてから失効させる。
    for (let k = 0; k < 5; k++) {
      const col = k % state.cols
      state.board[9][col] = 3
      renderer.update()
      const pos = new Set<number>([9 * state.cols + col])
      renderer.notifyCleared(pos)
      clearCells(state, pos)
      clock.advance(225)
      renderer.update()
      expect(internals.crackMaskCursor).toBe(2)
      clock.advance(1600)
      renderer.update()
      expect(renderer.activeGhostCount).toBe(0)
    }
    expect(internals.crackMaskPool).toHaveLength(2)

    // 同時 3 ゴーストのヒビ: プールは 6 まで伸び、同一個体の再描画では
    // それ以上伸びない。
    for (let c = 0; c < 3; c++) state.board[9][c] = (c + 3) as BlockValue
    renderer.update()
    const positions = new Set<number>([0, 1, 2].map(c => 9 * state.cols + c))
    renderer.notifyCleared(positions)
    clearCells(state, positions)
    clock.advance(225)
    renderer.update()
    expect(internals.crackMaskPool).toHaveLength(6)
    expect(internals.crackMaskCursor).toBe(6)
    renderer.update()
    expect(internals.crackMaskPool).toHaveLength(6)
    expect(internals.crackMaskCursor).toBe(6)

    renderer.destroy({ children: true })
  })

  it('CM-M-01: ずらした 2 ゴースト (発光 / ヒビ) ではヒビ側だけが自ゴーストの幾何でマスクされる', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3 // A
    state.board[9][2] = 4 // B (A と同時に置き、通知だけをずらす)
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)
    const posA = new Set<number>([9 * state.cols + 0])
    renderer.notifyCleared(posA)
    clearCells(state, posA)
    clock.advance(525)
    const posB = new Set<number>([9 * state.cols + 2])
    renderer.notifyCleared(posB)
    clearCells(state, posB)
    clock.advance(225) // A は累計 750ms (発光のみ)、B は 225ms (ヒビ)
    renderer.update()

    const internals = fxInternals(renderer)
    const [ghA, ghB] = internals.ghosts
    const visible = visibleFxSprites(renderer)
    const crackSprites = visible.filter(s =>
      texIn(getCrackTextures(), s.texture)
    )
    const glowSprites = visible.filter(s => texIn(getGlowTextures(), s.texture))
    expect(crackSprites).toHaveLength(2)
    expect(glowSprites).toHaveLength(2)
    const expectedB = expectedMaskRect(ghB, 225)
    // ヒビの中心はゴースト中心ではなく B の本体中心 (震え込み、
    // マスク矩形の中心) に付き、暗パスはそこから +0.8 ずれる (Nit 3)。
    // 中心は 10 桁精度で厳密に assert し、本体中心への追随を
    // ゴーストごとに固定する (BR-01 と同じ流儀)。
    const bodyCxB = expectedB.x + expectedB.width / 2
    const bodyCyB = expectedB.y + expectedB.height / 2
    // パスの同定は tint で行う (暗パス 0x0a1420 / 白パス 0xffffff)。
    const darkB = crackSprites.find(s => s.tint === 0x0a1420)
    const lightB = crackSprites.find(s => s.tint === 0xffffff)
    expect(darkB).toBeDefined()
    expect(lightB).toBeDefined()
    expect(darkB!.x).toBeCloseTo(bodyCxB + 0.8, 10)
    expect(darkB!.y).toBeCloseTo(bodyCyB + 0.8, 10)
    expect(lightB!.x).toBeCloseTo(bodyCxB, 10)
    expect(lightB!.y).toBeCloseTo(bodyCyB, 10)
    for (const s of crackSprites) {
      expect(s.mask).toBeTruthy()
      const tuples = roundRectTuplesFor(spy, s.mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expectedB)
    }
    for (const s of glowSprites) {
      expect(Math.abs(s.x - ghA.cx)).toBeLessThan(1)
      expect(s.mask == null).toBe(true)
    }
    expect(internals.crackMaskCursor).toBe(2)

    renderer.destroy({ children: true })
  })

  it('CM-M-02: 2 ゴースト同時ヒビでは 4 枚全てがマスクされ、幾何はゴーストごとに分かれる', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const { clock, renderer } = makeGhostScene([
      { row: 9, col: 0, value: 3 },
      { row: 9, col: 2, value: 5 },
    ])
    clock.advance(225)
    renderer.update()

    const internals = fxInternals(renderer)
    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(4)
    expect(internals.crackMaskPool).toHaveLength(4)
    const masks = new Set(visible.map(s => s.mask))
    expect(masks.size).toBe(4)
    // 割当順 (ゴースト順 × 暗→白) でグループ化し、各ゴーストの
    // 本体矩形と一致すること。スプライト位置も各ゴーストの本体中心
    // (震え込み、マスク矩形の中心) に付き、暗パスは +0.8 ずれる (Nit 3)。
    // 中心は 10 桁精度で厳密に assert し、本体中心への追随を
    // ゴーストごとに固定する (BR-01 と同じ流儀)。
    for (let k = 0; k < 2; k++) {
      const gh = internals.ghosts[k]
      const expected = expectedMaskRect(gh, 225)
      const bodyCx = expected.x + expected.width / 2
      const bodyCy = expected.y + expected.height / 2
      const dark = visible[k * 2]
      const light = visible[k * 2 + 1]
      expect(dark.tint).toBe(0x0a1420)
      expect(dark.x).toBeCloseTo(bodyCx + 0.8, 10)
      expect(dark.y).toBeCloseTo(bodyCy + 0.8, 10)
      expect(light.tint).toBe(0xffffff)
      expect(light.x).toBeCloseTo(bodyCx, 10)
      expect(light.y).toBeCloseTo(bodyCy, 10)
      for (const s of [dark, light]) {
        expect(s.mask).toBeTruthy()
        const tuples = roundRectTuplesFor(spy, s.mask)
        expect(tuples).toHaveLength(1)
        expectRectCloseTo(tuples[0], expected)
      }
    }
    expect(visible[0].mask).not.toBe(visible[2].mask)

    renderer.destroy({ children: true })
  })

  it('CM-M-03: 先行ゴーストが泡・後発がヒビの同フレームでは、割当順ではなく用途でマスクが決まる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3 // A
    state.board[9][2] = 4 // B
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)
    const posA = new Set<number>([9 * state.cols + 0])
    renderer.notifyCleared(posA)
    clearCells(state, posA)
    clock.advance(900)
    const posB = new Set<number>([9 * state.cols + 2])
    renderer.notifyCleared(posB)
    clearCells(state, posB)
    clock.advance(225) // A は累計 1125ms (泡)、B は 225ms (ヒビ)
    renderer.update()

    const visible = visibleFxSprites(renderer)
    const bubbleSprites = visible.filter(s =>
      texIn(getBubbleTextures(), s.texture)
    )
    const crackSprites = visible.filter(s =>
      texIn(getCrackTextures(), s.texture)
    )
    expect(bubbleSprites.length).toBeGreaterThan(0)
    expect(crackSprites).toHaveLength(2)
    for (const s of bubbleSprites) expect(s.mask == null).toBe(true)
    for (const s of crackSprites) expect(s.mask).toBeTruthy()
    // A (先に描画 = 低インデックス) の泡より後に B のヒビが割り当てられる。
    const lastBubbleIdx = Math.max(
      ...bubbleSprites.map(s => visible.indexOf(s))
    )
    const firstCrackIdx = Math.min(...crackSprites.map(s => visible.indexOf(s)))
    expect(firstCrackIdx).toBeGreaterThan(lastBubbleIdx)
    expect(fxInternals(renderer).crackMaskCursor).toBe(2)

    renderer.destroy({ children: true })
  })

  it('CM-D-01: ヒビ描画後の destroy で全 fx スプライトのマスクが外れ、全マスクが破棄され、プールが空になる', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225)
    renderer.update()
    const internals = fxInternals(renderer)
    const fxSprites = [...internals.fxSpritePool]
    const masks = [...internals.crackMaskPool]
    expect(masks).toHaveLength(2)

    expect(() => renderer.destroy({ children: true })).not.toThrow()
    for (const s of fxSprites) expect(s.mask == null).toBe(true)
    // Pixi v8 の Graphics は destroyed プロパティを持つため、それで
    // 破棄を観測する (destroy spy との二重検証はしない)。
    for (const m of masks) expect(m.destroyed).toBe(true)
    expect(fxInternals(renderer).crackMaskPool).toHaveLength(0)
  })

  it('CM-D-02: プール未使用の destroy は引数有無どちらでも例外なく終わる', () => {
    const clock = makeClock()
    const r1 = new BoardRenderer(emptyState(), {}, clock.now)
    expect(() => r1.destroy({ children: true })).not.toThrow()
    const r2 = new BoardRenderer(emptyState(), {}, clock.now)
    expect(() => r2.destroy()).not.toThrow()
  })

  it('CM-D-03: 二重 destroy でも例外は出ない', () => {
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225)
    renderer.update()
    expect(() => {
      renderer.destroy({ children: true })
      renderer.destroy({ children: true })
    }).not.toThrow()
    expect(fxInternals(renderer).crackMaskPool).toHaveLength(0)
  })

  it('CM-B-01: ヒビ出現境界 (crackAlpha > 0.01 の閾値 ≈2.25ms) の 3 点', () => {
    const at2 = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    at2.clock.advance(2)
    at2.renderer.update()
    expect(visibleFxSprites(at2.renderer)).toHaveLength(0)
    expect(fxInternals(at2.renderer).crackMaskCursor).toBe(0)
    at2.renderer.destroy({ children: true })

    const alphas: number[] = []
    for (const ms of [3, 4]) {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(ms)
      scene.renderer.update()
      const visible = visibleFxSprites(scene.renderer)
      expect(visible).toHaveLength(2)
      for (const s of visible) expect(s.mask).toBeTruthy()
      alphas.push(visible[1].alpha) // 白パス
      scene.renderer.destroy({ children: true })
    }
    expect(alphas[1]).toBeGreaterThan(alphas[0])
  })

  it('CM-B-02: ヒビ消滅境界 (≈673.05ms) の 3 点 — 発光は全点でマスク無しのまま共存する', () => {
    for (const ms of [673, 674, 675]) {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(ms)
      scene.renderer.update()
      const visible = visibleFxSprites(scene.renderer)
      const cracks = visible.filter(s => texIn(getCrackTextures(), s.texture))
      const glows = visible.filter(s => texIn(getGlowTextures(), s.texture))
      expect(glows.length).toBeGreaterThan(0)
      for (const s of glows) expect(s.mask == null).toBe(true)
      if (ms === 673) {
        expect(cracks).toHaveLength(2)
        for (const s of cracks) expect(s.mask).toBeTruthy()
      } else {
        expect(cracks).toHaveLength(0)
        expect(fxInternals(scene.renderer).crackMaskCursor).toBe(0)
      }
      scene.renderer.destroy({ children: true })
    }
  })

  it('CM-B-03: 824 / 825 / 826ms では外側ゲート (p<0.55) の内側でもヒビは既に出ない', () => {
    for (const ms of [824, 825, 826]) {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(ms)
      scene.renderer.update()
      const cracks = visibleFxSprites(scene.renderer).filter(s =>
        texIn(getCrackTextures(), s.texture)
      )
      expect(cracks).toHaveLength(0)
      expect(fxInternals(scene.renderer).crackMaskCursor).toBe(0)
      scene.renderer.destroy({ children: true })
    }
  })

  it('CM-B-04: 発光出現境界 (p > 0.28 厳密、閾値ちょうど 420ms) の 3 点', () => {
    for (const ms of [419, 420, 421]) {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(ms)
      scene.renderer.update()
      const visible = visibleFxSprites(scene.renderer)
      const cracks = visible.filter(s => texIn(getCrackTextures(), s.texture))
      const glows = visible.filter(s => texIn(getGlowTextures(), s.texture))
      expect(cracks).toHaveLength(2)
      for (const s of cracks) expect(s.mask).toBeTruthy()
      if (ms === 421) {
        expect(glows).toHaveLength(2)
        for (const s of glows) expect(s.mask == null).toBe(true)
      } else {
        // 420ms は p = 0.28 ちょうどで、厳密な > のため発光はまだ出ない。
        expect(glows).toHaveLength(0)
      }
      scene.renderer.destroy({ children: true })
    }
  })

  it('CM-B-05: 失効境界 1499 / 1500 / 1501ms — 1500ms から掃除が完了している', () => {
    const at1499 = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    at1499.clock.advance(1499)
    at1499.renderer.update()
    expect(at1499.renderer.activeGhostCount).toBe(1)
    at1499.renderer.destroy({ children: true })

    for (const total of [1500, 1501]) {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(225)
      scene.renderer.update()
      expect(fxInternals(scene.renderer).crackMaskPool.length).toBeGreaterThan(
        0
      )
      scene.clock.advance(total - 225)
      scene.renderer.update()
      expect(scene.renderer.activeGhostCount).toBe(0)
      const internals = fxInternals(scene.renderer)
      for (const s of internals.fxSpritePool) {
        expect(s.visible).toBe(false)
        expect(s.mask == null).toBe(true)
      }
      for (const m of internals.crackMaskPool) expect(m.visible).toBe(false)
      const fxLen = internals.fxSpritePool.length
      const maskLen = internals.crackMaskPool.length
      scene.clock.advance(16)
      scene.renderer.update()
      expect(internals.fxSpritePool).toHaveLength(fxLen)
      expect(internals.crackMaskPool).toHaveLength(maskLen)
      scene.renderer.destroy({ children: true })
    }
  })

  it('CM-B-07: crackAlpha の膝 — 白パス alpha は 224ms < 225ms = 0.9、226ms も 0.9 (頭打ち)', () => {
    const lightAlpha = (ms: number): number => {
      const scene = makeGhostScene([{ row: 9, col: 0, value: 3 }])
      scene.clock.advance(ms)
      scene.renderer.update()
      const light = visibleFxSprites(scene.renderer).find(
        s => s.tint === 0xffffff && texIn(getCrackTextures(), s.texture)
      )
      expect(light).toBeDefined()
      const alpha = light!.alpha
      scene.renderer.destroy({ children: true })
      return alpha
    }
    const a224 = lightAlpha(224)
    const a225 = lightAlpha(225)
    const a226 = lightAlpha(226)
    expect(a224).toBeLessThan(a225)
    expect(a225).toBeCloseTo(0.9, 10)
    expect(a226).toBeCloseTo(0.9, 10)
  })

  it('CM-I-01: ヒビフレームの同刻再描画ではスプライト・マスク個体・幾何が完全一致する', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(225)
    renderer.update()
    const snap = () =>
      visibleFxSprites(renderer).map(s => ({
        texture: s.texture,
        tint: s.tint,
        alpha: s.alpha,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        scaleX: s.scale.x,
        scaleY: s.scale.y,
        mask: s.mask,
        maskTuple: roundRectTuplesFor(spy, s.mask).slice(-1)[0],
      }))
    const first = snap()
    expect(first).toHaveLength(2)
    renderer.update()
    renderer.update()
    expect(snap()).toEqual(first)
    renderer.destroy({ children: true })
  })

  it('CM-I-02: ヒビ+発光フレーム (p=0.35) の同刻再描画でも割当とマスクが完全一致する', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    clock.advance(525)
    renderer.update()
    const snap = () =>
      visibleFxSprites(renderer).map(s => ({
        texture: s.texture,
        tint: s.tint,
        alpha: s.alpha,
        x: s.x,
        y: s.y,
        rotation: s.rotation,
        scaleX: s.scale.x,
        scaleY: s.scale.y,
        mask: s.mask,
        maskTuple: s.mask ? roundRectTuplesFor(spy, s.mask).slice(-1)[0] : null,
      }))
    const first = snap()
    expect(first).toHaveLength(4)
    renderer.update()
    renderer.update()
    expect(snap()).toEqual(first)
    renderer.destroy({ children: true })
  })

  it('CM-CELL-01: cellSize 36 でもマスク幾何は cellSize 基準の本体矩形に一致する', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    const renderer = new BoardRenderer(state, { cellSize: 36 }, clock.now)
    settle(renderer, clock)
    const pos = new Set<number>([9 * state.cols + 0])
    renderer.notifyCleared(pos)
    clearCells(state, pos)
    clock.advance(225)
    renderer.update()

    const visible = visibleFxSprites(renderer)
    expect(visible).toHaveLength(2)
    const gh = fxInternals(renderer).ghosts[0]
    const expected = expectedMaskRect(gh, 225, 36)
    for (const s of visible) {
      expect(s.mask).toBeTruthy()
      const tuples = roundRectTuplesFor(spy, s.mask)
      expect(tuples).toHaveLength(1)
      expectRectCloseTo(tuples[0], expected)
    }

    renderer.destroy({ children: true })
  })

  it('CM-L-01: ゴースト全寿命の描画と destroy を通じて console.error / warn は呼ばれない', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { clock, renderer } = makeGhostScene([{ row: 9, col: 0, value: 3 }])
    expect(() => {
      for (let elapsed = 16; elapsed <= 1600; elapsed += 16) {
        clock.advance(16)
        renderer.update()
      }
      renderer.destroy({ children: true })
    }).not.toThrow()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
  })
})

/**
 * 硬いガラスの描画幾何 (Issue #106 追加観点 23〜30)。
 *
 * 着地スクアッシュ撤去後、ブロックは全経路で常に正方形のまま、動きは
 * 位置バネだけで表現されることを、Graphics.roundRect の実引数・
 * スプライト変換・テキスト変換・バネ軌跡で固定する。
 */
interface SquareInternals {
  visuals: Map<number, CellVisualView>
  fallingVisual: FallingVisualView | null
  graphics: Graphics
  textPool: {
    visible: boolean
    text: string
    x: number
    y: number
    scale: { x: number; y: number }
  }[]
  spritePool: {
    visible: boolean
    width: number
    height: number
    x: number
    y: number
  }[]
  useGlass: boolean
}
function squareInternals(r: BoardRenderer): SquareInternals {
  return r as unknown as SquareInternals
}

describe('BoardRenderer の硬いガラス幾何 (Issue #106)', () => {
  afterEach(() => {
    glassMock.enabled = false
    vi.restoreAllMocks()
  })

  it('観点23: 積みブロックの本体矩形はスポーン時も後続フレームも正方形 (w=h=cellSize−1.5, y=visual.y+0.75)', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    const key = 9 * state.cols + 0

    const checkFrame = (): void => {
      const visual = internals.visuals.get(key)
      expect(visual).toBeDefined()
      const tuples = roundRectTuplesFor(spy, internals.graphics)
      expect(tuples.length).toBeGreaterThanOrEqual(1)
      const [x, y, w, h] = tuples[0]
      expect(w).toBeCloseTo(CELL_SIZE - 1.5, 10)
      expect(h).toBeCloseTo(CELL_SIZE - 1.5, 10)
      expect(w).toBe(h)
      expect(y).toBeCloseTo(visual!.y + 0.75, 10)
      // x は漂い (最大 0.7px) を含むため、visual.x + 0.75 の近傍にある。
      expect(Math.abs(x - (visual!.x + 0.75))).toBeLessThanOrEqual(0.71)
    }

    // スポーンフレーム (constructor の draw、dt=0 で y は生成位置のまま)。
    checkFrame()
    // 後続フレーム (バネで沈み込む途中〜収束後) でも正方形のまま。
    for (let i = 0; i < 30; i++) {
      spy.mockClear()
      clock.advance(16)
      renderer.update()
      checkFrame()
    }

    renderer.destroy({ children: true })
  })

  it('観点24: ガラススプライト経路でも正方形 (width=height=cellSize) で、y は位置バネだけに追随する', () => {
    glassMock.enabled = true
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    expect(internals.useGlass).toBe(true)
    const key = 9 * state.cols + 0
    // 本体占有率で割るため sprite は cellSize ちょうど (46.5 / (46.5/48))。
    for (let i = 0; i < 30; i++) {
      const sprite = internals.spritePool[0]
      const visual = internals.visuals.get(key)
      expect(sprite).toBeDefined()
      expect(visual).toBeDefined()
      expect(sprite.visible).toBe(true)
      expect(sprite.width).toBeCloseTo(CELL_SIZE, 8)
      expect(sprite.height).toBeCloseTo(CELL_SIZE, 8)
      expect(sprite.width).toBe(sprite.height)
      // sprite.y = drawY + h = visual.y + 0.75 + 46.5 (アンカーは下端)。
      // バネで y が揺れてもこの関係 (と寸法) は不変 = 変形は無い。
      expect(sprite.y).toBeCloseTo(visual!.y + 0.75 + (CELL_SIZE - 1.5), 8)
      clock.advance(16)
      renderer.update()
    }

    renderer.destroy({ children: true })
  })

  it('観点25: 数字テキストは毎フレーム scale (1,1) で、y はセル中心 (drawY + h/2)', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][1] = 4
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    const key = 9 * state.cols + 1
    for (let i = 0; i < 20; i++) {
      const visual = internals.visuals.get(key)
      const text = internals.textPool[0]
      expect(text.visible).toBe(true)
      expect(text.text).toBe('4')
      expect(text.scale.x).toBe(1)
      expect(text.scale.y).toBe(1)
      // drawY + h/2 = visual.y + 0.75 + 23.25 = セル中心。
      expect(text.y).toBeCloseTo(visual!.y + CELL_SIZE / 2, 10)
      clock.advance(16)
      renderer.update()
    }

    renderer.destroy({ children: true })
  })

  it('観点26: 位置バネの軌跡 — 生成オフセット −14、行き過ぎ、収束、残留振動なし', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][2] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    const key = 9 * state.cols + 2
    const targetY = 9 * CELL_SIZE

    const ys: number[] = [internals.visuals.get(key)!.y]
    // 非落下経路の生成位置は targetY − 14。
    expect(ys[0]).toBeCloseTo(targetY - 14, 10)
    for (let i = 0; i < 240; i++) {
      clock.advance(16)
      renderer.update()
      ys.push(internals.visuals.get(key)!.y)
    }
    // 減衰比 < 1 のバネなので目標を一度は行き過ぎる。
    expect(Math.max(...ys)).toBeGreaterThan(targetY)
    // 十分なフレーム後は収束し、残留振動は無い。
    const tail = ys.slice(-30)
    expect(Math.abs(tail[tail.length - 1] - targetY)).toBeLessThan(0.5)
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(0.5)

    renderer.destroy({ children: true })
  })

  it('観点27: 非落下スポーン経路の visual にも squash / vSquash は存在しない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    for (let i = 0; i < 10; i++) {
      clock.advance(16)
      renderer.update()
    }
    for (const visual of internals.visuals.values()) {
      expect(visual).not.toHaveProperty('squash')
      expect(visual).not.toHaveProperty('vSquash')
    }
    expect(internals.visuals.has(overflowPositionKey(1, -1))).toBe(true)

    renderer.destroy({ children: true })
  })

  it('観点28: はみ出しブロックと保留お邪魔も正方形で描かれる', () => {
    const spy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setPendingGarbage([1, 2] as BlockValue[])
    spy.mockClear()
    clock.advance(16)
    renderer.update()

    const internals = squareInternals(renderer)
    const tuples = roundRectTuplesFor(spy, internals.graphics)
    // 描画順: 保留お邪魔 2 個 → はみ出し (通常) 1 個。層数は質感で違う:
    // お邪魔は曇りガラス (Issue #48) のためベクター経路でも白ツヤ 2 層を
    // 省き roundRect 2 回 (本体 + 下半分の影)、通常ブロックは従来どおり
    // 4 回 (本体 + ハイライト 2 層 + 下半分の影)。よって本体は
    // 0 / 2 / 4 番目で、総数は 2 + 2 + 4 = 8。
    expect(tuples.length).toBe(8)
    const garbageTuples = tuples.slice(0, 4)
    const overflowTuples = tuples.slice(4)
    expect(garbageTuples).toHaveLength(4)
    expect(overflowTuples).toHaveLength(4)
    const mains = [tuples[0], tuples[2], tuples[4]]
    for (const [, , w, h] of mains) {
      expect(w).toBeCloseTo(CELL_SIZE - 1.5, 10)
      expect(h).toBeCloseTo(CELL_SIZE - 1.5, 10)
      expect(w).toBe(h)
    }
    // お邪魔の 2 層目は下半分の影のみ (全面の白ツヤ層は無い):
    // 幅は本体と同一、高さは本体の半分で、本体の下半分に重なる。
    for (const i of [0, 1]) {
      const main = garbageTuples[i * 2]
      const shade = garbageTuples[i * 2 + 1]
      expect(shade[0]).toBeCloseTo(main[0], 10)
      expect(shade[1]).toBeCloseTo(main[1] + (CELL_SIZE - 1.5) / 2, 10)
      expect(shade[2]).toBeCloseTo(CELL_SIZE - 1.5, 10)
      expect(shade[3]).toBeCloseTo((CELL_SIZE - 1.5) / 2, 10)
    }
    // はみ出し (通常) は従来どおり: 全面ツヤ → 上半分ツヤ → 下半分影。
    expect(overflowTuples[1][2]).toBeCloseTo(CELL_SIZE - 1.5, 10)
    expect(overflowTuples[1][3]).toBeCloseTo(CELL_SIZE - 1.5, 10)
    expect(overflowTuples[2][3]).toBeCloseTo((CELL_SIZE - 1.5) / 2, 10)
    expect(overflowTuples[3][1]).toBeCloseTo(
      overflowTuples[0][1] + (CELL_SIZE - 1.5) / 2,
      10
    )
    expect(overflowTuples[3][3]).toBeCloseTo((CELL_SIZE - 1.5) / 2, 10)
    // 保留はバネ無しの固定位置: (col×cellSize + 0.75, −cellSize + 0.75)。
    expect(mains[0][0]).toBeCloseTo(0.75, 10)
    expect(mains[0][1]).toBeCloseTo(-CELL_SIZE + 0.75, 10)
    expect(mains[1][0]).toBeCloseTo(CELL_SIZE + 0.75, 10)
    expect(mains[1][1]).toBeCloseTo(-CELL_SIZE + 0.75, 10)
    // はみ出しは visual のバネ位置 + 0.75 (x は漂い込みで近傍判定)。
    const overflowVisual = internals.visuals.get(overflowPositionKey(1, -1))
    expect(overflowVisual).toBeDefined()
    expect(mains[2][1]).toBeCloseTo(overflowVisual!.y + 0.75, 10)
    expect(
      Math.abs(mains[2][0] - (overflowVisual!.x + 0.75))
    ).toBeLessThanOrEqual(0.71)

    renderer.destroy({ children: true })
  })

  it('観点29: 落下中ブロックも正方形で、x はスウェイ範囲内を揺れ、残像は TRAIL_ALPHAS で描かれる', () => {
    const roundRectSpy = vi.spyOn(PixiGraphics.prototype, 'roundRect')
    const fillSpy = vi.spyOn(PixiGraphics.prototype, 'fill')
    const clock = makeClock()
    const state = emptyState()
    const falling: FallingBlock = { value: 3, col: 2, row: 3, velocity: 0 }
    state.fallingBlock = falling
    const renderer = new BoardRenderer(state, {}, clock.now)
    const internals = squareInternals(renderer)
    const targetX = 2 * CELL_SIZE
    const targetY = 3 * CELL_SIZE

    const textXs: number[] = []
    for (let i = 0; i < 40; i++) {
      clock.advance(16)
      renderer.update()
      const visibleTexts = internals.textPool.filter(t => t.visible)
      expect(visibleTexts).toHaveLength(1)
      textXs.push(visibleTexts[0].x)
    }
    // テキスト中心 x = targetX + cellSize/2 + sway、sway は ±2.4px 以内で変動する。
    const sways = textXs.map(x => x - (targetX + CELL_SIZE / 2))
    for (const sway of sways) {
      expect(Math.abs(sway)).toBeLessThanOrEqual(2.41)
    }
    expect(Math.max(...sways) - Math.min(...sways)).toBeGreaterThan(0.5)

    // 本体矩形 (全面サイズのもの) は全て正方形で、y は targetY + 0.75。
    const tuples = roundRectTuplesFor(roundRectSpy, internals.graphics)
    const fullSize = tuples.filter(
      t => Math.abs(t[3] - (CELL_SIZE - 1.5)) < 1e-9
    )
    expect(fullSize.length).toBeGreaterThan(0)
    for (const [x, y, w, h] of fullSize) {
      expect(w).toBe(h)
      expect(y).toBeCloseTo(targetY + 0.75, 8)
      expect(Math.abs(x - (targetX + 0.75))).toBeLessThanOrEqual(2.41)
    }

    // 残像: drawBlockShape が TRAIL_ALPHAS (0.1 / 0.05) でブロック色を
    // 塗る (本体の塗りは alpha 無し、ハイライトは白なので区別できる)。
    const fills = fillSpy.mock.calls.map(
      c => c[0] as unknown as { color: number; alpha?: number }
    )
    const color = BLOCK_COLORS[3]
    expect(fills.some(f => f.color === color && f.alpha === 0.1)).toBe(true)
    expect(fills.some(f => f.color === color && f.alpha === 0.05)).toBe(true)

    renderer.destroy({ children: true })
  })

  it('観点30: 静的ガード — src/ の非テストソースに squash 系シンボルが残っていない', () => {
    const modules = import.meta.glob<string>('../**/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const paths = Object.keys(modules)
    // スキャンが空転していないこと (対象ファイルが実際に読めている)。
    expect(paths.length).toBeGreaterThan(10)
    expect(paths.some(p => p.endsWith('BoardRenderer.ts'))).toBe(true)
    const offenders: string[] = []
    for (const [path, source] of Object.entries(modules)) {
      if (path.includes('.test.')) continue
      if (/squash|SPAWN_SQUASH|SQUASH_K|SQUASH_DAMPING/i.test(source)) {
        offenders.push(path)
      }
    }
    expect(offenders).toEqual([])
  })
})

/**
 * 多セルピースの描画 (Issue #110)。
 *
 * 落下ピースは全セルがアンカー + オフセットの位置にセルごとの値で
 * 描かれ、同列複数のはみ出しは行ごとに異なる y に描かれる。
 * jsdom ではガラスが使えないため、数字テキスト (textPool) の位置と
 * はみ出し visual の目標位置で固定する。
 */
describe('BoardRenderer の多セルピース描画 (Issue #110)', () => {
  interface TextPoolView {
    textPool: { text: string; x: number; y: number; visible: boolean }[]
  }

  it('BR-M1: 落下 L の 3 セルが正しい位置・値で描かれ、同列 2 はみ出しは行ごとに別の y に描かれる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 4,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    state.overflowCells = [
      { value: 5, col: 2, row: -1 },
      { value: 6, col: 2, row: -2 },
    ]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    // 落下セルの数字テキスト: 中心は (col*48+24, row*48+24)。
    // 横揺れ (sway ±2.4px) の範囲で一致を見る。
    const texts = (renderer as unknown as TextPoolView).textPool.filter(
      t => t.visible
    )
    const expected: { value: string; cx: number; cy: number }[] = [
      { value: '2', cx: 2 * CELL_SIZE + 24, cy: 4 * CELL_SIZE + 24 },
      { value: '3', cx: 2 * CELL_SIZE + 24, cy: 5 * CELL_SIZE + 24 },
      { value: '4', cx: 3 * CELL_SIZE + 24, cy: 5 * CELL_SIZE + 24 },
    ]
    for (const e of expected) {
      const found = texts.find(
        t =>
          t.text === e.value &&
          Math.abs(t.x - e.cx) <= 6 &&
          Math.abs(t.y - e.cy) <= 6
      )
      expect(found).toBeDefined()
    }

    // 同列のはみ出し 2 個は行 -1 / -2 で異なる y に visual が来る。
    const v1 = overflowInternals(renderer).visuals.get(
      overflowPositionKey(2, -1)
    )
    const v2 = overflowInternals(renderer).visuals.get(
      overflowPositionKey(2, -2)
    )
    expect(v1).toBeDefined()
    expect(v2).toBeDefined()
    expect(Math.abs(v1!.y - -CELL_SIZE)).toBeLessThan(2)
    expect(Math.abs(v2!.y - -2 * CELL_SIZE)).toBeLessThan(2)
    expect(v1!.y).not.toBe(v2!.y)

    renderer.destroy({ children: true })
  })
})

/**
 * fallingBlock 描画抑止 (Issue #103) のテスト。
 *
 * Next パネルの旧 1 つ目がスポーン位置へ飛行している間、実物の落下
 * ブロックは描かない。ただし補間状態 (fallingVisual) の追随自体は
 * 抑止中も続けるため、抑止を解いた瞬間にブロックは描かれている
 * 位置へ現れる。引き継ぎの基準は最後に完了した draw 時点の描画
 * 位置なので、最終フレーム (群) 分の移動差 (高速落下が続く場合で
 * y 方向に最大 ~10–19px 程度) は残りうる。本テスト群はその契約を
 * 固定する。
 *
 * スポーン位置: col=2, row=SPAWN_ROW(-2) → (2*48, -2*48) = (96, -96)。
 */
import { SPAWN_ROW } from '../game/spawn'

interface SuppressionInternals {
  fallingSuppressed: boolean
  fallingVisual: FallingVisualView | null
  textPool: { visible: boolean; text: string }[]
}

function suppressionInternals(r: BoardRenderer): SuppressionInternals {
  return r as unknown as SuppressionInternals
}

function spawnState(): GameState {
  const state = emptyState()
  state.fallingBlock = { value: 3, col: 2, row: SPAWN_ROW, velocity: 0 }
  return state
}

describe('BoardRenderer の fallingBlock 描画抑止 (Issue #103)', () => {
  it('D4: 抑止の既定値は false', () => {
    const clock = makeClock()
    const renderer = new BoardRenderer(spawnState(), {}, clock.now)
    expect(suppressionInternals(renderer).fallingSuppressed).toBe(false)
    renderer.destroy({ children: true })
  })

  it('C5: 抑止中も fallingVisual は生成・追随し履歴が伸びるが、本体の数字 Text は描かれない', () => {
    const clock = makeClock()
    const renderer = new BoardRenderer(spawnState(), {}, clock.now)
    const p = suppressionInternals(renderer)
    // 空盤面では落下ブロックの Text はプールの先頭スロットを使う。
    const fallingText = p.textPool[0]
    expect(fallingText.visible).toBe(true) // 抑止前は通常どおり描かれている。

    renderer.setFallingBlockSuppressed(true)
    const historyBefore = p.fallingVisual?.history.length ?? 0
    for (let i = 0; i < 3; i++) {
      clock.advance(16)
      renderer.update()
    }
    const fv = p.fallingVisual
    expect(fv).not.toBeNull()
    // 補間状態はスポーン目標 (col*48, SPAWN_ROW*48) へ追随し続ける。
    expect(fv?.x).toBeCloseTo(2 * CELL_SIZE)
    expect(fv?.y).toBeCloseTo(SPAWN_ROW * CELL_SIZE)
    expect(fv?.history.length).toBeGreaterThan(historyBefore)
    // 描画だけが抑止される: 落下ブロックの数字 Text は見えない。
    expect(fallingText.visible).toBe(false)
    renderer.destroy({ children: true })
  })

  it('C6: 抑止を解いても fallingVisual の同一性と位置は連続する (ジャンプなし)', () => {
    const clock = makeClock()
    const renderer = new BoardRenderer(spawnState(), {}, clock.now)
    const p = suppressionInternals(renderer)
    renderer.setFallingBlockSuppressed(true)
    for (let i = 0; i < 3; i++) {
      clock.advance(16)
      renderer.update()
    }
    const before = p.fallingVisual
    expect(before).not.toBeNull()
    const xBefore = before?.x ?? NaN
    const yBefore = before?.y ?? NaN

    renderer.setFallingBlockSuppressed(false)
    clock.advance(16)
    renderer.update()
    expect(p.fallingVisual).toBe(before)
    expect(p.fallingVisual?.x).toBeCloseTo(xBefore, 10)
    expect(p.fallingVisual?.y).toBeCloseTo(yBefore, 10)
    // 描画は再開される。
    expect(p.textPool[0].visible).toBe(true)
    renderer.destroy({ children: true })
  })

  it('C7: 抑止の切替は論理状態と fallingVisual 履歴に触れず、冪等である', () => {
    const clock = makeClock()
    const state = spawnState()
    const falling = state.fallingBlock
    const renderer = new BoardRenderer(state, {}, clock.now)
    const p = suppressionInternals(renderer)
    clock.advance(16)
    renderer.update()
    const fv = p.fallingVisual
    const historyBefore = fv?.history.length ?? 0

    renderer.setFallingBlockSuppressed(true)
    renderer.setFallingBlockSuppressed(true)
    clock.advance(16)
    renderer.update()
    renderer.setFallingBlockSuppressed(false)
    renderer.setFallingBlockSuppressed(false)
    clock.advance(16)
    renderer.update()

    expect(state.fallingBlock).toBe(falling)
    expect(p.fallingVisual).toBe(fv)
    // 履歴はクリアされず、フレームぶん伸びている。
    expect(p.fallingVisual?.history.length).toBeGreaterThan(historyBefore)
    renderer.destroy({ children: true })
  })

  it('C8: fallingBlock が null のまま抑止しても throw せず fallingVisual は生まれない', () => {
    const clock = makeClock()
    const renderer = new BoardRenderer(emptyState(), {}, clock.now)
    const p = suppressionInternals(renderer)
    renderer.setFallingBlockSuppressed(true)
    expect(() => {
      clock.advance(16)
      renderer.update()
    }).not.toThrow()
    expect(p.fallingVisual).toBeNull()
    renderer.destroy({ children: true })
  })
})

/**
 * fallingBlockDrawnPosition の契約 (Issue #103 レビュー S-1)。
 *
 * getter は「直近の draw で落下ブロックを描いた (抑止中は描くはず
 * だった) 左上座標」= {x: fv.x + sin(nowMs*0.0018 + fv.phase*7)*2.4,
 * y: fv.y} を返し、落下ブロックが無い・補間状態の所有者が現在の
 * fallingBlock でない・setState 直後では null を返す。Next パネルの
 * 飛行到達点はこの値に一致させることで、引き継ぎの差を最終フレー
 * ム (群) 分の移動量以下に収める (最後に完了した draw 以後の移動
 * 差は残りうる)。
 */
interface FallingVisualFullView {
  x: number
  y: number
  vx: number
  vy: number
  col: number
  phase: number
  owner: FallingBlock
}
interface BoardRendererDrawnInternals {
  fallingVisual: FallingVisualFullView | null
}
function drawnInternals(r: BoardRenderer): BoardRendererDrawnInternals {
  return r as unknown as BoardRendererDrawnInternals
}

/** getter の期待値を補間状態と時刻から再計算する (BR1 の導出)。 */
function expectedDrawn(
  fv: FallingVisualFullView,
  nowMs: number
): { x: number; y: number } {
  return {
    x: fv.x + Math.sin(nowMs * 0.0018 + fv.phase * 7) * 2.4,
    y: fv.y,
  }
}

describe('BoardRenderer の fallingBlockDrawnPosition (Issue #103 S-1)', () => {
  it('BR1: getter は補間状態と時計から再計算した描画位置と高精度で一致する', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)

    const fv = drawnInternals(renderer).fallingVisual
    expect(fv).not.toBeNull()
    const pos = renderer.fallingBlockDrawnPosition
    expect(pos).not.toBeNull()
    const expected = expectedDrawn(fv!, 1000)
    expect(pos!.x).toBeCloseTo(expected.x, 10)
    expect(pos!.y).toBeCloseTo(expected.y, 10)
    expect(pos!.y).toBe(fv!.y)

    // 時刻を進めて再描画しても、再計算と一致し続ける。
    clock.advance(16)
    renderer.update()
    const fv2 = drawnInternals(renderer).fallingVisual
    const pos2 = renderer.fallingBlockDrawnPosition
    expect(pos2).not.toBeNull()
    const expected2 = expectedDrawn(fv2!, 1016)
    expect(pos2!.x).toBeCloseTo(expected2.x, 10)
    expect(pos2!.y).toBeCloseTo(expected2.y, 10)

    renderer.destroy({ children: true })
  })

  it('BR2: 論理行を +3 セル跳ばすと getter y は単調に追随し、遅れを経て論理位置へ収束する', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 2, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    const startY = 2 * CELL_SIZE
    expect(renderer.fallingBlockDrawnPosition?.y).toBe(startY)

    // 同一オブジェクトの row をインプレースで +3 セル跳ばす。
    state.fallingBlock.row += 3
    const targetY = 5 * CELL_SIZE

    clock.advance(16)
    renderer.update()
    const firstStepY = renderer.fallingBlockDrawnPosition?.y
    expect(firstStepY).not.toBeUndefined()
    // 最初のステップではまだ遅れが残る (旧位置と論理位置の間)。
    expect(firstStepY!).toBeGreaterThan(startY)
    expect(firstStepY!).toBeLessThan(targetY)

    // 以後も単調に論理位置へ近づく。
    let prevY = firstStepY!
    for (let i = 0; i < 60; i++) {
      clock.advance(16)
      renderer.update()
      const y = renderer.fallingBlockDrawnPosition!.y
      expect(y).toBeGreaterThanOrEqual(prevY)
      expect(y).toBeLessThanOrEqual(targetY)
      prevY = y
    }
    // 十分なステップで論理位置へ収束する。y には横揺れが乗らない
    // ため、getter y は補間状態の y そのものと常時一致する。
    for (let i = 0; i < 240; i++) {
      clock.advance(16)
      renderer.update()
    }
    const fv = drawnInternals(renderer).fallingVisual
    const settled = renderer.fallingBlockDrawnPosition
    expect(settled).not.toBeNull()
    expect(settled!.y).toBe(fv!.y)
    expect(Math.abs(settled!.y - targetY)).toBeLessThan(1e-9)

    renderer.destroy({ children: true })
  })

  it('BR3: 描画抑止中も getter は生きていて毎 draw 更新される', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 2, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setFallingBlockSuppressed(true)

    state.fallingBlock.row += 3
    const targetY = 5 * CELL_SIZE
    let prevY = renderer.fallingBlockDrawnPosition?.y ?? Number.NaN
    expect(Number.isNaN(prevY)).toBe(false)
    for (let i = 0; i < 10; i++) {
      clock.advance(16)
      renderer.update()
      const pos = renderer.fallingBlockDrawnPosition
      // 抑止中でも null にならず、バネ追随が進んで y が更新される。
      expect(pos).not.toBeNull()
      expect(pos!.y).toBeGreaterThan(prevY)
      expect(pos!.y).toBeLessThan(targetY)
      prevY = pos!.y
    }

    renderer.destroy({ children: true })
  })

  it('BR4: 落下ブロックが無い状態では draw の前後とも null で、ロック後も残らない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = null
    const renderer = new BoardRenderer(state, {}, clock.now)
    expect(renderer.fallingBlockDrawnPosition).toBeNull()
    clock.advance(16)
    renderer.update()
    expect(renderer.fallingBlockDrawnPosition).toBeNull()

    // ブロックを置いて描いた後、ロックされて fallingBlock=null に
    // なった draw では、最後の位置を持ち越さず null に戻る。
    state.fallingBlock = { value: 3, col: 2, row: 4, velocity: 0 }
    clock.advance(16)
    renderer.update()
    expect(renderer.fallingBlockDrawnPosition).not.toBeNull()
    state.board[9][2] = 3
    state.fallingBlock = null
    clock.advance(16)
    renderer.update()
    expect(renderer.fallingBlockDrawnPosition).toBeNull()

    renderer.destroy({ children: true })
  })

  it('BR5: 所有者が stale な間は null を返し、次の draw で新ブロックの描画位置になる', () => {
    const clock = makeClock()
    const state = emptyState()
    const fallingA: FallingBlock = { value: 3, col: 2, row: 4, velocity: 0 }
    state.fallingBlock = fallingA
    const renderer = new BoardRenderer(state, {}, clock.now)
    expect(renderer.fallingBlockDrawnPosition).not.toBeNull()

    // draw を挟まずに別オブジェクトへ差し替える: 補間状態の所有者は
    // まだ A のため、B の位置としては返さない。
    const fallingB: FallingBlock = { value: 5, col: 4, row: 1, velocity: 0 }
    state.fallingBlock = fallingB
    expect(renderer.fallingBlockDrawnPosition).toBeNull()

    clock.advance(16)
    renderer.update()
    const fv = drawnInternals(renderer).fallingVisual
    expect(fv?.owner).toBe(fallingB)
    const pos = renderer.fallingBlockDrawnPosition
    expect(pos).not.toBeNull()
    const expected = expectedDrawn(fv!, 1016)
    expect(pos!.x).toBeCloseTo(expected.x, 10)
    expect(pos!.y).toBe(1 * CELL_SIZE)

    renderer.destroy({ children: true })
  })

  it('BR6: setState は描画位置をクリアし、新しい state の draw で再記録する', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 4, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    expect(renderer.fallingBlockDrawnPosition).not.toBeNull()

    // 落下ブロックの無い state へ切り替えると null。
    const empty = emptyState()
    empty.fallingBlock = null
    renderer.setState(empty)
    expect(renderer.fallingBlockDrawnPosition).toBeNull()

    // 落下ブロックのある state へ切り替えると、setState 内の draw で
    // そのブロックの論理位置 + 横揺れが記録される。
    const withFalling = emptyState()
    withFalling.fallingBlock = { value: 5, col: 1, row: 2, velocity: 0 }
    renderer.setState(withFalling)
    const fv = drawnInternals(renderer).fallingVisual
    expect(fv).not.toBeNull()
    expect(fv!.x).toBe(1 * CELL_SIZE)
    expect(fv!.y).toBe(2 * CELL_SIZE)
    const pos = renderer.fallingBlockDrawnPosition
    expect(pos).not.toBeNull()
    const expected = expectedDrawn(fv!, 1000)
    expect(pos!.x).toBeCloseTo(expected.x, 10)
    expect(pos!.y).toBe(2 * CELL_SIZE)

    renderer.destroy({ children: true })
  })

  it('BR7: getter の戻り値は防御的コピーで、書き換えても次の取得に影響しない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)

    const first = renderer.fallingBlockDrawnPosition
    expect(first).not.toBeNull()
    const originalX = first!.x
    const originalY = first!.y
    first!.x = -9999
    first!.y = -9999

    const second = renderer.fallingBlockDrawnPosition
    expect(second).not.toBeNull()
    expect(second!.x).toBe(originalX)
    expect(second!.y).toBe(originalY)
    expect(second).not.toBe(first)

    renderer.destroy({ children: true })
  })

  it('B1: 横揺れは ±2.4px 以内で実際に振幅へ達し、y は常時補間状態そのもの', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 2, row: 2, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)

    let maxSway = 0
    for (let i = 0; i < 250; i++) {
      clock.advance(7)
      renderer.update()
      const fv = drawnInternals(renderer).fallingVisual
      const pos = renderer.fallingBlockDrawnPosition
      expect(fv).not.toBeNull()
      expect(pos).not.toBeNull()
      const sway = Math.abs(pos!.x - fv!.x)
      expect(sway).toBeLessThanOrEqual(2.4)
      expect(pos!.y).toBe(fv!.y)
      if (sway > maxSway) maxSway = sway
    }
    // 揺れが実際にほぼ全振幅まで達している (位相の掃引確認)。
    expect(maxSway).toBeGreaterThan(2.3)

    renderer.destroy({ children: true })
  })

  it('B2: dt=0 のフレームでは getter は不変で、setState 直後の初回 draw は論理位置に生成される', () => {
    const clock = makeClock(1000)
    const state = emptyState()
    state.fallingBlock = { value: 3, col: 3, row: 5, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)

    // setState 内の初回 draw は dt が 0 に強制され、補間状態は論理
    // 位置そのものに生成される (x は横揺れぶんだけずれる)。
    const fv = drawnInternals(renderer).fallingVisual
    expect(fv).not.toBeNull()
    expect(fv!.x).toBe(3 * CELL_SIZE)
    expect(fv!.y).toBe(5 * CELL_SIZE)

    // 時計を進めずに draw を繰り返しても getter は同一値を返す。
    const first = renderer.fallingBlockDrawnPosition
    for (let i = 0; i < 5; i++) {
      renderer.update()
      expect(renderer.fallingBlockDrawnPosition).toEqual(first)
    }

    renderer.destroy({ children: true })
  })

  it('B4: 同一オブジェクトのインプレース変更では getter は null にならず追随する', () => {
    const clock = makeClock()
    const state = emptyState()
    const falling: FallingBlock = { value: 3, col: 2, row: 2, velocity: 0 }
    state.fallingBlock = falling
    const renderer = new BoardRenderer(state, {}, clock.now)
    expect(renderer.fallingBlockDrawnPosition).not.toBeNull()

    // BR5 と対照的に、同一オブジェクトのまま row/col を変えると
    // 所有者は本人のままなので getter は生き続け、draw ごとに
    // 新しい論理位置へ追随する。
    falling.row = 4
    falling.col = 3
    expect(renderer.fallingBlockDrawnPosition).not.toBeNull()
    clock.advance(16)
    renderer.update()
    const pos = renderer.fallingBlockDrawnPosition
    expect(pos).not.toBeNull()
    expect(drawnInternals(renderer).fallingVisual?.owner).toBe(falling)
    // y は旧位置 (2 セル) と新しい論理位置 (4 セル) の間から追随する。
    expect(pos!.y).toBeGreaterThan(2 * CELL_SIZE)
    expect(pos!.y).toBeLessThan(4 * CELL_SIZE)

    renderer.destroy({ children: true })
  })
})

/**
 * お邪魔ブロックのグレー描画 (Issue #159、観点 G159-P01/P02/K03/N01/N02)。
 *
 * 保留表示・盤面セル・はみ出し・消去ゴーストの全経路で、お邪魔由来の
 * ブロックは値によらず GARBAGE_BLOCK_COLOR (グレー) で描かれ、通常
 * ブロックは値ごとの色のままであることを固定する。観測は §8 の代理
 * 指標を使う: ガラス経路では sprite.texture の同一性 (glassMock の
 * お邪魔用フェイクテクスチャ)、ベクター経路では Graphics.fill の
 * 実引数 (本体の塗りは alpha 無し) と textPool の数字。
 */
interface GarbageRendererInternals {
  spritePool: {
    visible: boolean
    texture: unknown
    x: number
    y: number
  }[]
  spriteCursor: number
  textPool: { visible: boolean; text: string }[]
  ghosts: { garbage: boolean }[]
}
function garbageInternals(r: BoardRenderer): GarbageRendererInternals {
  return r as unknown as GarbageRendererInternals
}

/** 今フレームに使われ、かつ表示中の本体スプライト (描画順)。 */
function visibleBlockSprites(
  r: BoardRenderer
): { texture: unknown; y: number }[] {
  const internals = garbageInternals(r)
  return internals.spritePool
    .slice(0, internals.spriteCursor)
    .filter(s => s.visible)
}

describe('BoardRenderer のお邪魔グレー描画 (Issue #159)', () => {
  afterEach(() => {
    glassMock.enabled = false
    fxMock.enabled = false
    vi.restoreAllMocks()
  })

  it('G159-P01: 保留お邪魔 [1..6] は全値グレーで描かれ、数字は値のまま表示される', () => {
    // ガラス経路: テクスチャ同一性で色源を固定する。
    glassMock.enabled = true
    const clock = makeClock()
    const state = emptyState()
    const renderer = new BoardRenderer(state, {}, clock.now)
    renderer.setPendingGarbage([1, 2, 3, 4, 5, 6])
    clock.advance(16)
    renderer.update()
    const sprites = visibleBlockSprites(renderer)
    expect(sprites).toHaveLength(6)
    for (const s of sprites) {
      expect(s.texture).toBe(glassMock.garbageTexture)
      expect(s.texture).not.toBe(glassMock.texture)
    }
    renderer.destroy({ children: true })
    glassMock.enabled = false

    // ベクター経路: 本体の塗り色と数字テキストで固定する。
    const fillSpy = vi.spyOn(PixiGraphics.prototype, 'fill')
    const clock2 = makeClock()
    const state2 = emptyState()
    const renderer2 = new BoardRenderer(state2, {}, clock2.now)
    renderer2.setPendingGarbage([1, 2, 3, 4, 5, 6])
    fillSpy.mockClear()
    clock2.advance(16)
    renderer2.update()
    const mainFills = fillSpy.mock.calls
      .map(c => c[0] as unknown as { color: number; alpha?: number })
      .filter(f => f.alpha === undefined)
    // 本体の塗りは 6 個全て GARBAGE_BLOCK_COLOR で、値ごとの色は 1 つも無い。
    expect(mainFills.map(f => f.color)).toEqual([
      GARBAGE_BLOCK_COLOR,
      GARBAGE_BLOCK_COLOR,
      GARBAGE_BLOCK_COLOR,
      GARBAGE_BLOCK_COLOR,
      GARBAGE_BLOCK_COLOR,
      GARBAGE_BLOCK_COLOR,
    ])
    for (const v of [1, 2, 3, 4, 5, 6] as BlockValue[]) {
      expect(mainFills.some(f => f.color === BLOCK_COLORS[v])).toBe(false)
    }
    // 数字はグレーでも値のまま読める。
    const texts = garbageInternals(renderer2).textPool.filter(t => t.visible)
    expect(texts.map(t => t.text)).toEqual(['1', '2', '3', '4', '5', '6'])
    renderer2.destroy({ children: true })
  })

  it('G159-P02: 保留お邪魔が列数を超えて 2 段目へ折り返しても全てグレーで描かれる', () => {
    glassMock.enabled = true
    const clock = makeClock()
    const state = emptyState()
    const renderer = new BoardRenderer(state, {}, clock.now)
    // 7 個 (列数 5 + 2): 2 段目 (row -2) へ折り返す分も対象。
    renderer.setPendingGarbage([1, 2, 3, 4, 5, 6, 1])
    clock.advance(16)
    renderer.update()
    const sprites = visibleBlockSprites(renderer)
    expect(sprites).toHaveLength(7)
    for (const s of sprites) {
      expect(s.texture).toBe(glassMock.garbageTexture)
    }
    // 実際に 2 段に分かれて描かれている (スプライトの y が 2 種類)。
    expect(new Set(sprites.map(s => Math.round(s.y))).size).toBe(2)
    renderer.destroy({ children: true })
  })

  it('G159-K03: マーク付き盤面セルと garbage はみ出しのゴーストは、発光段階で両方ともグレーのハローになる', () => {
    fxMock.enabled = true
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    markGarbageBoardCell(state, 9, 0)
    state.overflowCells = [{ value: 4, col: 2, row: -1, garbage: true }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)

    renderer.notifyCleared(
      new Set([9 * state.cols + 0, overflowPositionKey(2, -1)])
    )
    expect(renderer.activeGhostCount).toBe(2)
    // 両ゴーストともお邪魔由来として記録される。
    expect(garbageInternals(renderer).ghosts.map(g => g.garbage)).toEqual([
      true,
      true,
    ])

    clock.advance(750) // p = 0.5 (発光段階)
    renderer.update()
    const visible = visibleFxSprites(renderer)
    const halos = visible.filter(s => s.tint === GARBAGE_BLOCK_COLOR)
    const cores = visible.filter(s => s.tint === 0xffffff)
    // ゴースト 2 個ぶんのハローが両方ともグレーで、白い芯と対になる。
    expect(halos).toHaveLength(2)
    expect(cores).toHaveLength(2)
    expect(visible.some(s => s.tint === BLOCK_COLORS[3])).toBe(false)
    expect(visible.some(s => s.tint === BLOCK_COLORS[4])).toBe(false)

    renderer.destroy({ children: true })
  })

  it('G159-N01: マーク付きお邪魔 3 と通常の 3 が並ぶと、お邪魔だけがグレーになり、数字は両方 3 のまま', () => {
    // 状態側の前提: (9,0) だけがマークされている。
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    state.board[9][1] = 3
    markGarbageBoardCell(state, 9, 0)
    expect(isGarbageBoardCell(state, 9, 0)).toBe(true)
    expect(isGarbageBoardCell(state, 9, 1)).toBe(false)

    // ガラス経路: 描画順 (行優先) で、お邪魔はグレー用・通常は通常用。
    glassMock.enabled = true
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    const sprites = visibleBlockSprites(renderer)
    expect(sprites).toHaveLength(2)
    expect(sprites[0].texture).toBe(glassMock.garbageTexture)
    expect(sprites[1].texture).toBe(glassMock.texture)
    renderer.destroy({ children: true })
    glassMock.enabled = false

    // ベクター経路: 本体の塗り色の順序と、両方とも数字は '3'。
    const fillSpy = vi.spyOn(PixiGraphics.prototype, 'fill')
    const clock2 = makeClock()
    const renderer2 = new BoardRenderer(state, {}, clock2.now)
    fillSpy.mockClear()
    clock2.advance(16)
    renderer2.update()
    const mainColors = fillSpy.mock.calls
      .map(c => c[0] as unknown as { color: number; alpha?: number })
      .filter(f => f.alpha === undefined)
      .map(f => f.color)
    expect(mainColors).toEqual([GARBAGE_BLOCK_COLOR, BLOCK_COLORS[3]])
    const texts = garbageInternals(renderer2).textPool.filter(t => t.visible)
    expect(texts.map(t => t.text)).toEqual(['3', '3'])
    renderer2.destroy({ children: true })
  })

  it('G159-N02: マーク付きお邪魔 3 が盤面にある間も、落下ピース (単セル / 多セル) は通常色で描かれる', () => {
    glassMock.enabled = true

    // 単セルピース (値 3)。
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 3
    markGarbageBoardCell(state, 9, 0)
    state.fallingBlock = { value: 3, col: 2, row: 3, velocity: 0 }
    const renderer = new BoardRenderer(state, {}, clock.now)
    settle(renderer, clock)
    const sprites = visibleBlockSprites(renderer)
    // グレーのテクスチャは盤面のお邪魔 1 個だけ。残像・本体は通常色。
    expect(
      sprites.filter(s => s.texture === glassMock.garbageTexture)
    ).toHaveLength(1)
    expect(
      sprites.filter(s => s.texture === glassMock.texture).length
    ).toBeGreaterThanOrEqual(1)
    renderer.destroy({ children: true })

    // 多セルピース (値 3 を含む L 型)。
    const clock2 = makeClock()
    const state2 = emptyState()
    state2.board[9][0] = 3
    markGarbageBoardCell(state2, 9, 0)
    state2.fallingBlock = {
      value: 3,
      col: 2,
      row: 3,
      velocity: 0,
      cells: [
        { value: 3, dCol: 0, dRow: 0 },
        { value: 1, dCol: 1, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
      ],
    }
    const renderer2 = new BoardRenderer(state2, {}, clock2.now)
    settle(renderer2, clock2)
    const sprites2 = visibleBlockSprites(renderer2)
    expect(
      sprites2.filter(s => s.texture === glassMock.garbageTexture)
    ).toHaveLength(1)
    // 本体 3 セルぶん以上が通常色で描かれる。
    expect(
      sprites2.filter(s => s.texture === glassMock.texture).length
    ).toBeGreaterThanOrEqual(3)
    renderer2.destroy({ children: true })
  })
})

// ----------------------------------------------------------------------
// 観点 B: snap オプション (Issue #199、棋譜リプレイ専用)
// ----------------------------------------------------------------------

interface SnapVisualView {
  x: number
  y: number
  vx: number
  vy: number
}
interface SnapRendererInternals {
  visuals: Map<number, SnapVisualView>
  fallingVisual: SnapVisualView | null
}
function snapInternals(r: BoardRenderer): SnapRendererInternals {
  return r as unknown as SnapRendererInternals
}

describe('BoardRenderer の snap 表示 (Issue #199)', () => {
  it('B8: snap:true の積みセルは +16/+500/+5000ms のどの描画でも論理位置ちょうどで速度 0', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][2] = 3
    const renderer = new BoardRenderer(state, { snap: true }, clock.now)
    renderer.setState(state)
    const key = 9 * state.cols + 2
    for (const stepMs of [16, 500, 5000]) {
      clock.advance(stepMs)
      renderer.update()
      const visual = snapInternals(renderer).visuals.get(key)
      expect(visual).toBeDefined()
      // 生成位置 (targetY-14) の -14px オフセットは決して現れない。
      expect(visual!.x).toBe(2 * CELL_SIZE)
      expect(visual!.y).toBe(9 * CELL_SIZE)
      expect(visual!.vx).toBe(0)
      expect(visual!.vy).toBe(0)
    }
    renderer.destroy({ children: true })
  })

  it('B9 (正の対照): snap 無しでは新規 visual は targetY-14 から始まる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][2] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    const visual = snapInternals(renderer).visuals.get(9 * state.cols + 2)
    expect(visual).toBeDefined()
    expect(visual!.x).toBe(2 * CELL_SIZE)
    expect(visual!.y).toBe(9 * CELL_SIZE - 14)
    renderer.destroy({ children: true })
  })

  it('B10: snap:true の落下ブロック (小数 row 3.5) はどの時刻でも論理位置ちょうどに描かれる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.fallingBlock = { value: 4, col: 1, row: 3.5, velocity: 0 }
    const renderer = new BoardRenderer(state, { snap: true }, clock.now)
    for (const stepMs of [0, 16, 500, 5000]) {
      clock.advance(stepMs)
      renderer.update()
      const fv = snapInternals(renderer).fallingVisual
      expect(fv).not.toBeNull()
      expect({ x: fv!.x, y: fv!.y }).toEqual({
        x: 1 * CELL_SIZE,
        y: 3.5 * CELL_SIZE,
      })
      expect(fv!.vx).toBe(0)
      expect(fv!.vy).toBe(0)
      // 実際に描かれた位置 (getter) も横揺れ・バネ遅れなしで一致する。
      expect(renderer.fallingBlockDrawnPosition).toEqual({
        x: 1 * CELL_SIZE,
        y: 3.5 * CELL_SIZE,
      })
    }
    renderer.destroy({ children: true })
  })

  it('B11: snap:true のはみ出しセル (row -1) は複数回の描画でも (col*CELL_SIZE, -CELL_SIZE) ちょうど', () => {
    const clock = makeClock()
    const state = emptyState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const renderer = new BoardRenderer(state, { snap: true }, clock.now)
    const key = overflowPositionKey(2, -1)
    for (const stepMs of [16, 500, 5000]) {
      clock.advance(stepMs)
      renderer.update()
      const visual = snapInternals(renderer).visuals.get(key)
      expect(visual).toBeDefined()
      expect(visual!.x).toBe(2 * CELL_SIZE)
      expect(visual!.y).toBe(-CELL_SIZE)
      expect(visual!.vx).toBe(0)
      expect(visual!.vy).toBe(0)
    }
    renderer.destroy({ children: true })
  })

  it('B12: リプレイ式の差し替え (setState A → 描画 → setState B) で B のセルは初回描画から B の論理位置にある', () => {
    const clock = makeClock()
    const stateA = emptyState()
    stateA.board[9][0] = 3
    const renderer = new BoardRenderer(stateA, { snap: true }, clock.now)
    renderer.update()
    expect(snapInternals(renderer).visuals.get(9 * stateA.cols + 0)?.y).toBe(
      9 * CELL_SIZE
    )

    const stateB = emptyState()
    stateB.board[5][3] = 4
    renderer.setState(stateB)
    // setState 直後 (内部 draw 済み) の時点で既に B の位置にある。
    const visualB = snapInternals(renderer).visuals.get(5 * stateB.cols + 3)
    expect(visualB).toBeDefined()
    expect(visualB!.x).toBe(3 * CELL_SIZE)
    expect(visualB!.y).toBe(5 * CELL_SIZE)
    // A のセルの visual は持ち越されない。
    expect(snapInternals(renderer).visuals.has(9 * stateB.cols + 0)).toBe(false)
    clock.advance(16)
    renderer.update()
    const after = snapInternals(renderer).visuals.get(5 * stateB.cols + 3)
    expect(after!.x).toBe(3 * CELL_SIZE)
    expect(after!.y).toBe(5 * CELL_SIZE)
    renderer.destroy({ children: true })
  })
})
