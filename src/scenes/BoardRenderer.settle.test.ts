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
import {
  applyGravityStep,
  clearCells,
  overflowPositionKey,
} from '../game/board'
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
  fallingVisual: CellVisualView | null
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

  it('ST-08: 長い落下の全フレームで描画 y は単調非減少であり、x は列位置から動かない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[2][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    let row = 2
    let prevY = rendererInternals(renderer).visuals.get(row * state.cols + 0)!.y
    // row 2 → 9 の落下。各ステップの間にも 16ms フレームを複数挟み、
    // どのフレームでも y が後退しないこと (漂いは x 方向のみで、
    // visual.x 自体は列位置に留まる) を見る。
    while (applyGravityStep(state)) {
      row++
      for (let frame = 0; frame < 3; frame++) {
        clock.advance(16)
        renderer.update()
        const visual = rendererInternals(renderer).visuals.get(
          row * state.cols + 0
        )!
        expect(visual.y).toBeGreaterThanOrEqual(prevY)
        expect(Math.abs(visual.x - 0 * CELL_SIZE)).toBeLessThan(0.001)
        prevY = visual.y
      }
    }
    expect(row).toBe(9)
    renderer.destroy({ children: true })
  })

  it('ST-09: 最終着地後は行き過ぎ・跳ね返りなく目標の帯の中に留まり収束する', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    while (applyGravityStep(state)) {
      clock.advance(16)
      renderer.update()
    }
    const targetY = 9 * CELL_SIZE
    const ys: number[] = []
    for (let frame = 0; frame < 30; frame++) {
      clock.advance(16)
      renderer.update()
      ys.push(rendererInternals(renderer).visuals.get(9 * state.cols + 0)!.y)
    }
    const entered = ys.findIndex(y => Math.abs(y - targetY) < 0.5)
    expect(entered).toBeGreaterThanOrEqual(0)
    // 目標 ±0.5 に入った後は ±0.7 の帯を出ず、目標より上へも戻らない。
    for (const y of ys.slice(entered)) {
      expect(Math.abs(y - targetY)).toBeLessThanOrEqual(0.7)
      expect(y).toBeGreaterThanOrEqual(targetY - 0.7)
    }
    settleFrames(renderer, clock)
    const visual = rendererInternals(renderer).visuals.get(9 * state.cols + 0)!
    expect(Math.abs(visual.y - targetY)).toBeLessThan(0.5)
    renderer.destroy({ children: true })
  })

  it('ST-10: 飛行中の速度はステップを跨いで引き継がれ、描画位置も連続する', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    // 生成直後の数フレームだけ描く: visual はまだ目標へ到達しておらず、
    // 下向きの速度を持ったまま宙にある。
    for (let frame = 0; frame < 3; frame++) {
      clock.advance(16)
      renderer.update()
    }
    const before = rendererInternals(renderer).visuals.get(5 * state.cols + 0)!
    const preY = before.y
    const preVy = before.vy
    expect(Math.abs(preVy)).toBeGreaterThan(1)
    expect(Math.abs(preY - 5 * CELL_SIZE)).toBeGreaterThan(0.5)

    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    const after = rendererInternals(renderer).visuals.get(6 * state.cols + 0)!
    expect(after).toBe(before)
    // 速度は 0 にリセットされず、同じ符号のままバネの続きとして進む。
    expect(after.vy).not.toBe(0)
    expect(Math.sign(after.vy)).toBe(Math.sign(preVy))
    expect(after.vy).toBeGreaterThan(preVy)
    // 描画位置もステップ前の位置から連続し、新目標の生成位置
    // (targetY - 14) へは跳ばない。
    expect(after.y).toBeGreaterThan(preY)
    expect(after.y - preY).toBeLessThan(20)
    expect(Math.abs(after.y - (6 * CELL_SIZE - 14))).toBeGreaterThan(5)
    renderer.destroy({ children: true })
  })

  it('ST-11: renderer は純粋な観測者であり、論理状態とステップ数を変えない', () => {
    const makeScenario = (): GameState => {
      const s = emptyState()
      s.board[2][0] = 5
      s.board[6][1] = 2
      s.board[8][1] = 3
      s.board[9][2] = 1
      s.overflowCells = [{ value: 4, col: 2, row: -1 }]
      return s
    }
    const runToFixedPoint = (
      withRenderer: boolean
    ): {
      state: GameState
      steps: number
    } => {
      const state = makeScenario()
      const clock = makeClock()
      const renderer = withRenderer
        ? new BoardRenderer(state, {}, clock.now)
        : null
      const advances = [16, 50, 8, 100, 16, 33]
      let tick = 0
      let steps = 0
      for (;;) {
        const moved = applyGravityStep(state)
        if (renderer) {
          clock.advance(advances[tick++ % advances.length])
          renderer.update()
          clock.advance(advances[tick++ % advances.length])
          renderer.update()
        }
        if (!moved) break
        steps++
      }
      renderer?.destroy({ children: true })
      return { state, steps }
    }
    const control = runToFixedPoint(false)
    const observed = runToFixedPoint(true)
    expect(observed.steps).toBe(control.steps)
    expect(observed.steps).toBeGreaterThan(0)
    expect(observed.state.board).toEqual(control.state.board)
    expect(observed.state.overflowCells).toEqual(control.state.overflowCells)
  })

  it('ST-12: 2 列が同時に沈んでも列ごとに同一性が保たれ、接地セルは一切動かない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    state.board[7][2] = 3
    state.board[9][3] = 4
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const fallerA = rendererInternals(renderer).visuals.get(5 * state.cols + 0)
    const fallerB = rendererInternals(renderer).visuals.get(7 * state.cols + 2)
    const grounded = rendererInternals(renderer).visuals.get(9 * state.cols + 3)
    const groundedY = grounded!.y

    for (let step = 1; step <= 4; step++) {
      expect(applyGravityStep(state)).toBe(true)
      clock.advance(16)
      renderer.update()
      expect(
        rendererInternals(renderer).visuals.get(
          Math.min(5 + step, 9) * state.cols + 0
        )
      ).toBe(fallerA)
      expect(
        rendererInternals(renderer).visuals.get(
          Math.min(7 + step, 9) * state.cols + 2
        )
      ).toBe(fallerB)
      const g = rendererInternals(renderer).visuals.get(9 * state.cols + 3)
      expect(g).toBe(grounded)
      expect(Math.abs(g!.y - groundedY)).toBeLessThan(0.5)
    }
    settleFrames(renderer, clock)
    expect(
      Math.abs(
        rendererInternals(renderer).visuals.get(9 * state.cols + 0)!.y -
          9 * CELL_SIZE
      )
    ).toBeLessThan(0.5)
    expect(
      Math.abs(
        rendererInternals(renderer).visuals.get(9 * state.cols + 2)!.y -
          9 * CELL_SIZE
      )
    ).toBeLessThan(0.5)
    renderer.destroy({ children: true })
  })

  it('ST-13: 同値の積みランが沈むとき、上のセルの visual が上のまま順序通り移る', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[7][1] = 3
    state.board[8][1] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const upper = rendererInternals(renderer).visuals.get(7 * state.cols + 1)
    const lower = rendererInternals(renderer).visuals.get(8 * state.cols + 1)

    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    const atRow8 = rendererInternals(renderer).visuals.get(8 * state.cols + 1)
    const atRow9 = rendererInternals(renderer).visuals.get(9 * state.cols + 1)
    expect(atRow8).toBe(upper)
    expect(atRow9).toBe(lower)
    expect(atRow8).not.toBe(atRow9)
    renderer.destroy({ children: true })
  })

  it('ST-14: 片方の列が接地した後も、その visual は目標に留まり他列の落下と同一性を保つ', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[8][0] = 5
    state.board[4][2] = 3
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const grounding = rendererInternals(renderer).visuals.get(
      8 * state.cols + 0
    )
    const falling = rendererInternals(renderer).visuals.get(4 * state.cols + 2)

    // 1 ステップで col 0 は row 9 に接地し、col 2 は row 5 へ進む。
    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).visuals.get(9 * state.cols + 0)).toBe(
      grounding
    )
    expect(rendererInternals(renderer).visuals.get(5 * state.cols + 2)).toBe(
      falling
    )
    // 接地セルを先に収束させる (col 2 の目標は row 5 のままで進まない)。
    settleFrames(renderer, clock)
    expect(
      Math.abs(
        rendererInternals(renderer).visuals.get(9 * state.cols + 0)!.y -
          9 * CELL_SIZE
      )
    ).toBeLessThan(0.5)

    // 残りのステップで col 2 が沈み続ける間、接地セルは同一オブジェクト
    // のまま目標 ±0.5px に留まる。
    for (let step = 2; step <= 5; step++) {
      expect(applyGravityStep(state)).toBe(true)
      for (let frame = 0; frame < 10; frame++) {
        clock.advance(16)
        renderer.update()
        const g = rendererInternals(renderer).visuals.get(9 * state.cols + 0)!
        expect(g).toBe(grounding)
        expect(Math.abs(g.y - 9 * CELL_SIZE)).toBeLessThan(0.5)
      }
      expect(
        rendererInternals(renderer).visuals.get((4 + step) * state.cols + 2)
      ).toBe(falling)
    }
    renderer.destroy({ children: true })
  })

  it('ST-15: 描画を挟まず 2 ステップ進んでも (上限内) 同一 visual が引き継がれる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const before = rendererInternals(renderer).visuals.get(5 * state.cols + 0)
    const settledY = before!.y

    expect(applyGravityStep(state)).toBe(true)
    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    const after = rendererInternals(renderer).visuals.get(7 * state.cols + 0)
    expect(after).toBe(before)
    // 作り直し (targetY - 14 への跳躍) ではなく旧位置からの連続移動。
    expect(after!.y).toBeGreaterThan(settledY)
    expect(after!.y - settledY).toBeLessThan(20)
    renderer.destroy({ children: true })
  })

  it('ST-16: はみ出しセル同士の沈み込み (-2 → -1) でも visual がはみ出しキー空間内で移る', () => {
    const clock = makeClock()
    const state = emptyState()
    // 列 0 を満杯にし (値は 2 を含めない)、はみ出し (row -2, 値 2) を置く。
    // 盤面 + はみ出し = 11 セルなので、はみ出しだけが -2 → -1 へ沈む。
    const columnValues = [1, 3, 4, 5, 6, 7, 1, 3, 4, 5] as const
    columnValues.forEach((value, row) => {
      state.board[row][0] = value
    })
    state.overflowCells = [{ value: 2, col: 0, row: -2 }]
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const overflowVisual = rendererInternals(renderer).visuals.get(
      overflowPositionKey(0, -2)
    )
    expect(overflowVisual).toBeDefined()
    const sizeBefore = rendererInternals(renderer).visuals.size

    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    clock.advance(16)
    renderer.update()

    expect(
      rendererInternals(renderer).visuals.get(overflowPositionKey(0, -1))
    ).toBe(overflowVisual)
    expect(
      rendererInternals(renderer).visuals.has(overflowPositionKey(0, -2))
    ).toBe(false)
    // 盤面キー側へ visual が新規生成されたりはしない (総数は不変で、
    // 盤面セルのどの visual もはみ出しの個体ではない)。
    expect(rendererInternals(renderer).visuals.size).toBe(sizeBefore)
    for (let row = 0; row < state.rows; row++) {
      expect(
        rendererInternals(renderer).visuals.get(row * state.cols + 0)
      ).not.toBe(overflowVisual)
    }
    renderer.destroy({ children: true })
  })

  it('ST-17: 論理変化のない再描画の繰り返しは全 visual の同一性と総数を変えない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[9][0] = 5
    state.board[8][1] = 3
    state.board[9][1] = 4
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const snapshot = new Map(rendererInternals(renderer).visuals)

    for (const advanceMs of [16, 16, 100, 8, 250]) {
      clock.advance(advanceMs)
      renderer.update()
    }

    const after = rendererInternals(renderer).visuals
    expect(after.size).toBe(snapshot.size)
    for (const [key, visual] of snapshot) {
      expect(after.get(key)).toBe(visual)
    }
    renderer.destroy({ children: true })
  })

  it('ST-18: 同じ描画区間の着地セルと重力セルは互いの visual を取り違えない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: 9,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const gravityVisual = rendererInternals(renderer).visuals.get(
      5 * state.cols + 0
    )
    const fallingY = rendererInternals(renderer).fallingVisual!.y
    expect(Math.abs(fallingY - 9 * CELL_SIZE)).toBeLessThan(0.5)

    // 同じ区間でピースが着地し (盤面へ固定 + fallingBlock 解除)、
    // 既存の積みセルが重力で 1 セル沈む。
    state.board[9][2] = 3
    state.fallingBlock = null
    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()

    // 重力セルは自分の visual を引き継ぐ。
    expect(rendererInternals(renderer).visuals.get(6 * state.cols + 0)).toBe(
      gravityVisual
    )
    // 着地セルは落下 visual の描画位置から引き継ぐ (従来の生成位置
    // targetY - 14 ではない) 別の個体になる。
    const landed = rendererInternals(renderer).visuals.get(9 * state.cols + 2)
    expect(landed).toBeDefined()
    expect(landed).not.toBe(gravityVisual)
    expect(Math.abs(landed!.y - fallingY)).toBeLessThan(5)
    expect(landed!.y).toBeGreaterThan(9 * CELL_SIZE - 5)
    renderer.destroy({ children: true })
  })

  it('ST-19: 消去されたセルの visual は落下してくるセルへ決して引き継がれない', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[7][0] = 5
    state.board[9][0] = 2
    const renderer = new BoardRenderer(state, {}, clock.now)
    settleFrames(renderer, clock)
    const dropping = rendererInternals(renderer).visuals.get(7 * state.cols + 0)
    expect(renderer.activeGhostCount).toBe(0)

    // 契約通り、消去の直前に notifyCleared を呼び、その後にセルを消す。
    const cleared = new Set([9 * state.cols + 0])
    renderer.notifyCleared(cleared)
    expect(clearCells(state, cleared)).toBe(1)
    expect(renderer.activeGhostCount).toBe(1)

    // 5 は row 7 → 8 → 9 と自分の visual のまま沈む。ステップのたびに
    // ゴーストが増えることもない (増えるのは notifyCleared の 1 個だけ)。
    for (const expectedRow of [8, 9]) {
      expect(applyGravityStep(state)).toBe(true)
      clock.advance(16)
      renderer.update()
      expect(
        rendererInternals(renderer).visuals.get(expectedRow * state.cols + 0)
      ).toBe(dropping)
      expect(renderer.activeGhostCount).toBe(1)
    }
    settleFrames(renderer, clock, 60)
    expect(
      Math.abs(
        rendererInternals(renderer).visuals.get(9 * state.cols + 0)!.y -
          9 * CELL_SIZE
      )
    ).toBeLessThan(0.5)
    expect(renderer.activeGhostCount).toBe(1)
    renderer.destroy({ children: true })
  })

  it('ST-20: setState 直後は他盤面と対応付かず、2 回目の描画からは新盤面内で引き継がれる', () => {
    const clock = makeClock()
    const stateA = emptyState()
    stateA.board[5][0] = 5
    const renderer = new BoardRenderer(stateA, {}, clock.now)
    settleFrames(renderer, clock)
    const visualA = rendererInternals(renderer).visuals.get(5 * stateA.cols + 0)

    // B の (6, col 0, 値 5) は A の (5, col 0, 値 5) から上限内の落下に
    // 見えるが、setState を挟むため対応付けられてはならない。
    const stateB = emptyState()
    stateB.board[6][0] = 5
    stateB.board[5][1] = 3
    renderer.setState(stateB)
    clock.advance(16)
    renderer.update()

    const bCol0 = rendererInternals(renderer).visuals.get(6 * stateB.cols + 0)
    const bCol1 = rendererInternals(renderer).visuals.get(5 * stateB.cols + 1)
    expect(bCol0).toBeDefined()
    expect(bCol0).not.toBe(visualA)
    // 1 回目は従来の生成挙動 (targetY - 14 からバネで落ち着く途中)。
    expect(bCol0!.y).toBeLessThan(6 * CELL_SIZE - 5)

    // 2 回目以降は B の中での重力ステップが通常通り引き継がれる。
    expect(applyGravityStep(stateB)).toBe(true)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).visuals.get(7 * stateB.cols + 0)).toBe(
      bCol0
    )
    expect(rendererInternals(renderer).visuals.get(6 * stateB.cols + 1)).toBe(
      bCol1
    )
    renderer.destroy({ children: true })
  })

  it('ST-21: コンストラクタ経由の初回描画は従来生成で、その後のステップは引き継がれる', () => {
    const clock = makeClock()
    const state = emptyState()
    state.board[5][0] = 5
    const renderer = new BoardRenderer(state, {}, clock.now)
    clock.advance(16)
    renderer.update()
    const spawned = rendererInternals(renderer).visuals.get(5 * state.cols + 0)
    expect(spawned).toBeDefined()
    // 初回はスナップショットが無いため従来の生成 (targetY - 14 付近)。
    expect(spawned!.y).toBeLessThan(5 * CELL_SIZE - 5)

    settleFrames(renderer, clock)
    expect(applyGravityStep(state)).toBe(true)
    clock.advance(16)
    renderer.update()
    expect(rendererInternals(renderer).visuals.get(6 * state.cols + 0)).toBe(
      spawned
    )
    expect(rendererInternals(renderer).visuals.has(5 * state.cols + 0)).toBe(
      false
    )
    renderer.destroy({ children: true })
  })
})
