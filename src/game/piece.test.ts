/**
 * ピースモデルと回転のユニットテスト (Issue #110)。
 *
 * 対象: `src/game/piece.ts` の純粋関数群。
 * - `rotateCells`: 回転の幾何 (CW/CCW の写像、4 回転での復元、値の追随、
 *   純粋性)。
 * - `rotateFallingBlock`: キック [0, -1, +1] の順序、壁・床・固定済み
 *   セルによる棄却 (失敗時は state 無変更)、盤面上方での回転、防御経路。
 * - `generatePiece` / `PIECE_SHAPE_WEIGHTS` / `SHAPE_CELL_OFFSETS`:
 *   形状抽選の境界値、RNG 消費回数、分布、不変条件。
 * - `pieceSpawnColumn`: ピース全体が収まるスポーン列へのクランプ。
 */
import { describe, expect, it } from 'vitest'
import {
  PIECE_SHAPE_WEIGHTS,
  SHAPE_CELL_OFFSETS,
  generatePiece,
  singleCellPiece,
  pendingGarbageOf,
  pendingGarbagePositions,
  pieceSpawnColumn,
  rotateCells,
  rotateFallingBlock,
} from './piece'
import { SEVEN_PROBABILITY, generateBlockValue } from './randomBlocks'
import {
  createEmptyBoard,
  type BlockValue,
  type GameState,
  type PieceCell,
  type PieceShape,
} from '../types/GameState'

/** 形状の正規オフセットに値を割り当てたセル集合を作る。 */
function shapeCells(shape: PieceShape, values: BlockValue[]): PieceCell[] {
  return SHAPE_CELL_OFFSETS[shape].map((offset, i) => ({
    value: values[i],
    dCol: offset.dCol,
    dRow: offset.dRow,
  }))
}

/** 空盤面 (5×10) の GameState。 */
function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(10, 5),
    fallingBlock: null,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
    ...overrides,
  }
}

/** 決まった列を順に返す RNG スタブ (消費回数も数える)。 */
function sequenceRng(values: number[]): {
  rng: () => number
  calls: () => number
} {
  let i = 0
  return {
    rng: () => values[Math.min(i++, values.length - 1)],
    calls: () => i,
  }
}

/** mulberry32 ベースの簡易 PRNG (再現性確保、randomBlocks.test.ts と同じ流儀)。 */
function seededRng(seed: number): () => number {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('rotateCells (回転の幾何)', () => {
  it('ROT-G1: l/j/straight/domino は CW×4 で元のセル集合 (オフセット・値の対応・順序) に戻る', () => {
    const cases: [PieceShape, BlockValue[]][] = [
      ['l', [2, 3, 4]],
      ['j', [2, 3, 4]],
      ['straight', [2, 3, 4]],
      ['domino', [2, 3]],
    ]
    for (const [shape, values] of cases) {
      const original = shapeCells(shape, values)
      let cells = original
      for (let i = 0; i < 4; i++) cells = rotateCells(cells, 'right')
      expect(cells).toEqual(original)
    }
  })

  it('ROT-G2: CW→CCW と CCW→CW はどちらも恒等 (l / straight)', () => {
    for (const shape of ['l', 'straight'] as const) {
      const original = shapeCells(shape, [2, 3, 4])
      expect(rotateCells(rotateCells(original, 'right'), 'left')).toEqual(
        original
      )
      expect(rotateCells(rotateCells(original, 'left'), 'right')).toEqual(
        original
      )
    }
  })

  it('ROT-G3: domino は CW で横→縦→逆向き横と交互し、CCW では上向き縦になる', () => {
    const spawn = shapeCells('domino', [2, 3])
    const cw1 = rotateCells(spawn, 'right')
    expect(cw1).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ])
    const cw2 = rotateCells(cw1, 'right')
    expect(cw2).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
    ])
    expect(rotateCells(spawn, 'left')).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: -1 },
    ])
  })

  it('ROT-G4: L / J のスポーン形の CW・CCW 写像が仕様通り', () => {
    const lSpawn = shapeCells('l', [2, 3, 4])
    expect(rotateCells(lSpawn, 'right')).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: 1 },
    ])
    expect(rotateCells(lSpawn, 'left')).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
      { value: 4, dCol: 1, dRow: -1 },
    ])
    const jSpawn = shapeCells('j', [2, 3, 4])
    expect(rotateCells(jSpawn, 'right')).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: -1 },
    ])
  })

  it('ROT-G5: 値はセルに追随し、アンカーセル (0,0) は CW/CCW 後も自分の値を保つ', () => {
    const cells: PieceCell[] = [
      { value: 5, dCol: 0, dRow: 0 },
      { value: 2, dCol: 0, dRow: 1 },
      { value: 3, dCol: 1, dRow: 1 },
    ]
    for (const dir of ['right', 'left'] as const) {
      const rotated = rotateCells(cells, dir)
      const anchor = rotated.find(c => c.dCol === 0 && c.dRow === 0)
      expect(anchor?.value).toBe(5)
    }
    // 値 2 のセルは CW で (-1, 0)、値 3 のセルは (-1, 1) へ移る。
    const cw = rotateCells(cells, 'right')
    expect(cw.find(c => c.value === 2)).toEqual({
      value: 2,
      dCol: -1,
      dRow: 0,
    })
    expect(cw.find(c => c.value === 3)).toEqual({
      value: 3,
      dCol: -1,
      dRow: 1,
    })
  })

  it('ROT-G6: rotateCells は純粋で、入力セル集合を深く変更しない', () => {
    const cells = shapeCells('l', [2, 3, 4])
    const snapshot = JSON.parse(JSON.stringify(cells))
    rotateCells(cells, 'right')
    rotateCells(cells, 'left')
    expect(cells).toEqual(snapshot)
  })
})

describe('rotateFallingBlock (キックと棄却)', () => {
  it('ROT-C1: 空盤面の L (anchor 2,5) は CW でその場回転し、列は 2 のまま', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: 5,
        velocity: 0,
        cells: shapeCells('l', [2, 3, 4]),
      },
    })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.row).toBe(5)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: 1 },
    ])
    expect(state.fallingBlock?.value).toBe(2)
  })

  it('ROT-C2: その場だけ固定済みセルで塞がれるとキック -1 が +1 より先に採用される', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: 5,
        velocity: 0,
        cells: shapeCells('l', [2, 3, 4]),
      },
    })
    // CW 後のセル (-1, +1) の着地点 (col 1, row 6) だけを塞ぐ。
    // キック -1 (anchor col 1) と +1 (anchor col 3) はどちらも成立する
    // 配置だが、ROTATION_KICKS の順序 [0, -1, +1] で -1 が勝つ。
    state.board[6][1] = 6
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: 1 },
    ])
  })

  it('ROT-C3: 0 / -1 が失敗するとキック +1 で縦 straight が横になる', () => {
    const vertical: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 0, dRow: 2 },
    ]
    const state = makeState({
      fallingBlock: { value: 2, col: 1, row: 5, velocity: 0, cells: vertical },
    })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -2, dRow: 0 },
    ])
  })

  it('ROT-C4: 左壁で全キックが失敗すると false で state はバイト同一', () => {
    const vertical: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 0, dRow: 2 },
    ]
    const state = makeState({
      fallingBlock: { value: 2, col: 0, row: 5, velocity: 0, cells: vertical },
    })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('ROT-C5: 右壁 (col 5 へ出る回転) は全キック失敗で false、state はバイト同一', () => {
    const vertical: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 0, dRow: 2 },
    ]
    const state = makeState({
      fallingBlock: { value: 2, col: 4, row: 5, velocity: 0, cells: vertical },
    })
    const before = JSON.stringify(state)
    // CCW では [(0,0),(1,0),(2,0)] になり、キック 0/-1/+1 のすべてで
    // いずれかのセルが col 5 以上へ出る。
    expect(rotateFallingBlock(state, 'left')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('ROT-C6: 床 (anchor row = rows-1 の横 straight を CW) は false、state はバイト同一', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 1,
        row: 9,
        velocity: 0,
        cells: shapeCells('straight', [2, 3, 4]),
      },
    })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('ROT-C7: 全キック先が固定済みセルと重なると false、state はバイト同一', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: 5,
        velocity: 0,
        cells: shapeCells('l', [2, 3, 4]),
      },
    })
    // CW 後の相対セルは (0,0), (-1,0), (-1,1)。キック 0 の着地点
    // (1,5)、キック -1 の着地点 (1,5) 共有、キック +1 の着地点 (3,5)
    // を塞ぐと全キックが失敗する。
    state.board[5][1] = 6
    state.board[5][3] = 6
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('ROT-C8: 浮動小数 row 3.5 でも floor 行 (row 4) の固定済みセルで回転が棄却される', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: 3.5,
        velocity: 0,
        cells: shapeCells('l', [2, 3, 4]),
      },
    })
    // 回転後セルの下段は row 4.5 に来る。row 3 は全て空だが、floor(4.5)=4
    // の行に固定済みセルがある列では衝突する。全キック先の下段列
    // (col 0 / 1 / 2) の row 4 を塞ぐ。
    state.board[4][0] = 6
    state.board[4][1] = 6
    state.board[4][2] = 6
    expect(state.board[3].every(c => c === null)).toBe(true)
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('ROT-C9: 盤面上方 (スポーン位置 row=-2) でも回転でき、row と velocity は不変', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: -2,
        velocity: 1.25,
        cells: shapeCells('straight', [2, 3, 4]),
      },
    })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 0, dRow: 2 },
    ])
    expect(state.fallingBlock?.row).toBe(-2)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.velocity).toBe(1.25)
  })

  it('ROT-C10: その場回転で満杯列 (col 3) の上にセルが来る場合はキック -1 で回転する', () => {
    const state = makeState({
      fallingBlock: {
        value: 2,
        col: 2,
        row: 5,
        velocity: 0,
        cells: shapeCells('j', [2, 3, 4]),
      },
    })
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    // J を CCW すると [(0,0),(1,0),(1,1)] になり、その場では col 3 の
    // 満杯列にセルが重なる。キック -1 (anchor col 1) では全セルが
    // 空きセルに収まるため、ROTATION_KICKS の順序通り -1 が採用される。
    expect(rotateFallingBlock(state, 'left')).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
      { value: 4, dCol: 1, dRow: 1 },
    ])
  })

  it('ROT-C11: fallingBlock が null なら false を返し throw しない', () => {
    const state = makeState()
    expect(() => rotateFallingBlock(state, 'right')).not.toThrow()
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(rotateFallingBlock(state, 'left')).toBe(false)
  })

  it('ROT-C12: cells を持たない落下ブロックは 1 セルピースとして回転し cells が実体化する', () => {
    const state = makeState({
      fallingBlock: { value: 4, col: 2, row: 3, velocity: 0 },
    })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 4, dCol: 0, dRow: 0 },
    ])
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.value).toBe(4)
  })
})

describe('generatePiece / PIECE_SHAPE_WEIGHTS / SHAPE_CELL_OFFSETS', () => {
  // REG-02 (Issue #360): 引数省略時の従来分布・消費回数の固定は、この
  // 既存群 (GEN-1〜GEN-4) が担う。
  it('GEN-1: PIECE_SHAPE_WEIGHTS は [.5, .2, .1, .1, .1] の順で合計 1 (浮動小数誤差内)', () => {
    expect(PIECE_SHAPE_WEIGHTS).toEqual([
      { shape: 'single', weight: 0.5 },
      { shape: 'domino', weight: 0.2 },
      { shape: 'l', weight: 0.1 },
      { shape: 'j', weight: 0.1 },
      { shape: 'straight', weight: 0.1 },
    ])
    const sum = PIECE_SHAPE_WEIGHTS.reduce((a, e) => a + e.weight, 0)
    // 重み自体は上の toEqual で厳密に固定する。合計は二進浮動小数では
    // 0.5+0.2+0.1+0.1+0.1 = 0.9999999999999999 になる (言語固有の誤差で
    // あって本番データの欠陥ではない) ため、近似で 1 を確認する。
    expect(sum).toBeCloseTo(1, 15)
  })

  it('GEN-2: 形状抽選の境界値 (0.4999/0.5/0.6999/0.7/0.8/0.9/0.9999)', () => {
    const cases: [number, PieceShape][] = [
      [0.4999, 'single'],
      [0.5, 'domino'],
      [0.6999, 'domino'],
      [0.7, 'l'],
      [0.8, 'j'],
      [0.9, 'straight'],
      [0.9999, 'straight'],
    ]
    for (const [r, shape] of cases) {
      const { rng } = sequenceRng([r, 0.5, 0.5, 0.5])
      expect(generatePiece(rng).shape).toBe(shape)
    }
  })

  it('GEN-3: rng 列 [0.85, 0, 0.5, 0.99] で j ピースになり、値抽選は順に消費される', () => {
    const { rng, calls } = sequenceRng([0.85, 0, 0.5, 0.99])
    const piece = generatePiece(rng)
    expect(piece.shape).toBe('j')
    expect(piece.cells).toEqual([
      { value: generateBlockValue(() => 0), dCol: 0, dRow: 0 },
      { value: generateBlockValue(() => 0.5), dCol: 0, dRow: 1 },
      { value: generateBlockValue(() => 0.99), dCol: -1, dRow: 1 },
    ])
    // 形状抽選 1 回 + セル 3 個ぶんの値抽選 = 4 回。
    expect(calls()).toBe(4)
  })

  it('GEN-4: 100000 回生成で形状頻度とセル値分布が期待分布に近い', () => {
    const rng = seededRng(0x110)
    const shapeCounts: Record<PieceShape, number> = {
      single: 0,
      domino: 0,
      l: 0,
      j: 0,
      straight: 0,
    }
    const valueCounts: Record<number, number> = {}
    let totalCells = 0
    const N = 100000
    for (let i = 0; i < N; i++) {
      const piece = generatePiece(rng)
      shapeCounts[piece.shape]++
      for (const cell of piece.cells) {
        valueCounts[cell.value] = (valueCounts[cell.value] ?? 0) + 1
        totalCells++
      }
    }
    const expectedShapes: Record<PieceShape, number> = {
      single: 0.5,
      domino: 0.2,
      l: 0.1,
      j: 0.1,
      straight: 0.1,
    }
    for (const shape of Object.keys(expectedShapes) as PieceShape[]) {
      const ratio = shapeCounts[shape] / N
      expect(Math.abs(ratio - expectedShapes[shape])).toBeLessThan(0.01)
    }
    // セル値の分布は generateBlockValue と同一: 7 が約 2%、1〜6 は
    // 残りをほぼ均等に分ける (各約 16.33%)。
    const sevenRatio = (valueCounts[7] ?? 0) / totalCells
    expect(Math.abs(sevenRatio - 0.02)).toBeLessThan(0.003)
    for (let v = 1; v <= 6; v++) {
      const ratio = (valueCounts[v] ?? 0) / totalCells
      expect(Math.abs(ratio - 0.98 / 6)).toBeLessThan(0.005)
    }
  })

  it('GPC-01: 形状抽選の境界値は確率引数 (0.02 / 0.08) に影響されない', () => {
    const cases: [number, PieceShape][] = [
      [0.4999, 'single'],
      [0.5, 'domino'],
      [0.6999, 'domino'],
      [0.7, 'l'],
      [0.8, 'j'],
      [0.9, 'straight'],
      [0.9999, 'straight'],
    ]
    for (const p of [0.02, 0.08]) {
      for (const [r, shape] of cases) {
        const { rng } = sequenceRng([r, 0.5, 0.5, 0.5])
        expect(generatePiece(rng, p).shape).toBe(shape)
      }
    }
  })

  it('GPC-02: p=0.08 でも RNG 消費は 1 + セル数 (single 2 / domino 3 / j 4)', () => {
    const cases: [number[], number][] = [
      [[0.1, 0.5], 2],
      [[0.6, 0.5, 0.5], 3],
      [[0.85, 0.5, 0.5, 0.5], 4],
    ]
    for (const [seq, expected] of cases) {
      const { rng, calls } = sequenceRng(seq)
      generatePiece(rng, 0.08)
      expect(calls()).toBe(expected)
    }
  })

  it('GPC-03: 同じ RNG 列 [0.1, 0.05] でも p=0.08 → 7、p=0.02 → 1 (透過が効いている)', () => {
    const a = sequenceRng([0.1, 0.05])
    expect(generatePiece(a.rng, 0.08)).toEqual(singleCellPiece(7))
    const b = sequenceRng([0.1, 0.05])
    expect(generatePiece(b.rng, 0.02)).toEqual(singleCellPiece(1))
  })

  it('GPC-04: 多セル (j) ではセルごとに確率が透過し、帯外のセルの値は不変', () => {
    // GEN-3 と同じ列・同じオフセット。r=0.05 のセルだけが確率で変わる。
    const hi = sequenceRng([0.85, 0.05, 0.5, 0.99])
    const hiPiece = generatePiece(hi.rng, 0.08)
    expect(hiPiece.shape).toBe('j')
    expect(hiPiece.cells.map(c => c.value)).toEqual([7, 3, 6])
    expect(hiPiece.cells.map(c => [c.dCol, c.dRow])).toEqual([
      [0, 0],
      [0, 1],
      [-1, 1],
    ])
    const lo = sequenceRng([0.85, 0.05, 0.5, 0.99])
    const loPiece = generatePiece(lo.rng, 0.02)
    expect(loPiece.shape).toBe('j')
    expect(loPiece.cells.map(c => c.value)).toEqual([1, 3, 6])
  })

  it('GPC-05: p 省略は p = SEVEN_PROBABILITY 明示と深く一致する', () => {
    const seq = [0.85, 0.05, 0.5, 0.99]
    const a = sequenceRng(seq)
    const b = sequenceRng(seq)
    expect(generatePiece(a.rng)).toEqual(
      generatePiece(b.rng, SEVEN_PROBABILITY)
    )
  })

  it('GPC-06: p=0.08 でも 7 帯外の r (全セル 0.99) は 7 に化けない', () => {
    const { rng } = sequenceRng([0.95, 0.99, 0.99, 0.99])
    const piece = generatePiece(rng, 0.08)
    expect(piece.shape).toBe('straight')
    expect(piece.cells.map(c => c.value)).toEqual([6, 6, 6])
  })

  it('GEN-5: 全形状のオフセットは (0,0) をちょうど 1 つ含み、重複が無く、長さが形状通り', () => {
    const expectedLengths: Record<PieceShape, number> = {
      single: 1,
      domino: 2,
      l: 3,
      j: 3,
      straight: 3,
    }
    for (const shape of Object.keys(expectedLengths) as PieceShape[]) {
      const offsets = SHAPE_CELL_OFFSETS[shape]
      expect(offsets).toHaveLength(expectedLengths[shape])
      expect(offsets.filter(o => o.dCol === 0 && o.dRow === 0)).toHaveLength(1)
      const keys = new Set(offsets.map(o => `${o.dCol},${o.dRow}`))
      expect(keys.size).toBe(offsets.length)
    }
  })
})

describe('pieceSpawnColumn (スポーン列クランプ)', () => {
  it('SPN-M2: ピース全体が盤面幅に収まるよう希望列がクランプされる', () => {
    const asCells = (shape: PieceShape): PieceCell[] =>
      shapeCells(
        shape,
        SHAPE_CELL_OFFSETS[shape].map(() => 1 as BlockValue)
      )
    // cols=3 の straight (幅 3) は anchor 0 でしか収まらない。
    expect(pieceSpawnColumn(3, asCells('straight'), 1)).toBe(0)
    // cols=5 の j は左に 1 セルはみ出すため anchor は 1 以上。
    expect(pieceSpawnColumn(5, asCells('j'), 0)).toBe(1)
    // cols=5 の straight は右に 2 セル伸びるため anchor は 2 以下。
    expect(pieceSpawnColumn(5, asCells('straight'), 4)).toBe(2)
  })
})

/**
 * Issue #145: 空中フェーズの沈水ルールと保留お邪魔干渉の回転検証。
 *
 * 幾何の前提 (テスト設計パスで確定):
 * - CW (dCol,dRow)→(−dRow,dCol)、CCW →(dRow,−dCol)。キック [0,−1,+1] 列のみ。
 * - スポーン時アンカー行: straight −2 / domino −2 / L −3 / J −3
 *   (SPAWN_ROW −2 から maxDRow を引いた値)。
 * - 沈水判定は厳密比較 `rowFloat > -0.5` (セル中心 rowFloat+0.5 が水面 0 を
 *   超えるとき)。ちょうど −0.5 は沈水ではない (RISK-5)。
 * - お邪魔位置 (cols=5): index i → (i%5, −1−floor(i/5))。
 * - 盤面衝突・お邪魔干渉とも、浮動小数行は floor / ceil 両方の整数行で見る。
 */
describe('rotateFallingBlock (Issue #145: 沈水ルールと保留お邪魔干渉)', () => {
  /** 指定形状のピースを (col,row) に置いた空盤面 state。 */
  function pieceState(
    shape: PieceShape,
    col: number,
    row: number,
    opts: { garbage?: BlockValue[]; velocity?: number } = {}
  ): GameState {
    const values: BlockValue[] = [2, 3, 4]
    const state = makeState({
      fallingBlock: {
        value: 2,
        col,
        row,
        velocity: opts.velocity ?? 0,
        cells: shapeCells(shape, values),
      },
    })
    if (opts.garbage !== undefined) state.pendingGarbage = [...opts.garbage]
    return state
  }

  function garbage(n: number, value: BlockValue = 1): BlockValue[] {
    return Array.from({ length: n }, () => value)
  }

  // ---- A. 空中フェーズで回転が成功するケース ----

  it('A1: straight @ (2,−2) CCW は空中フェーズでも成功し、縦上向き [(0,0),(0,−1),(0,−2)] になり row/velocity 不変', () => {
    const state = pieceState('straight', 2, -2, { velocity: 1.25 })
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.row).toBe(-2)
    expect(state.fallingBlock?.velocity).toBe(1.25)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: -1 },
      { value: 4, dCol: 0, dRow: -2 },
    ])
  })

  it('A2: domino @ (2,−2) は CW/CCW とも空中フェーズで成功する (CW の最下セル中心はちょうど −0.5)', () => {
    const cw = pieceState('domino', 2, -2)
    expect(rotateFallingBlock(cw, 'right', { inAirPhase: true })).toBe(true)
    expect(cw.fallingBlock?.col).toBe(2)
    expect(cw.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ])
    const ccw = pieceState('domino', 2, -2)
    expect(rotateFallingBlock(ccw, 'left', { inAirPhase: true })).toBe(true)
    expect(ccw.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: -1 },
    ])
  })

  it('A3a: L @ (2,−3) CW は空中フェーズで成功する', () => {
    const state = pieceState('l', 2, -3)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('A3b: L @ (2,−3) CCW は空中フェーズで成功する', () => {
    const state = pieceState('l', 2, -3)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('A3c: J @ (2,−3) CW は空中フェーズで成功する', () => {
    const state = pieceState('j', 2, -3)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('A3d: J @ (2,−3) CCW は空中フェーズで成功する', () => {
    const state = pieceState('j', 2, -3)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('A4: single @ (2,−2) は両方向とも空中フェーズで成功し、セルは [(0,0)] のまま', () => {
    for (const dir of ['right', 'left'] as const) {
      const state = pieceState('single', 2, -2)
      expect(rotateFallingBlock(state, dir, { inAirPhase: true })).toBe(true)
      expect(state.fallingBlock?.cells ?? []).toEqual([
        { value: 2, dCol: 0, dRow: 0 },
      ])
      expect(state.fallingBlock?.col).toBe(2)
    }
  })

  // ---- B. お邪魔干渉 (落下フェーズ) ----

  it('B1: お邪魔 1 個 (0,−1) で domino @ (0,−2) CW はキック +1 で成功し col=1 になる', () => {
    const state = pieceState('domino', 0, -2, { garbage: garbage(1) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
  })

  it('B2: お邪魔 2 個では全キックが塞がれ false、state はバイト同一 (pendingGarbage 含む)', () => {
    const state = pieceState('domino', 0, -2, { garbage: garbage(2) })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('B3: お邪魔 5 個 (row −1 全列) で domino @ (2,−1) は CW/CCW とも false、state はバイト同一', () => {
    for (const dir of ['right', 'left'] as const) {
      const state = pieceState('domino', 2, -1, { garbage: garbage(5) })
      const before = JSON.stringify(state)
      expect(rotateFallingBlock(state, dir)).toBe(false)
      expect(JSON.stringify(state)).toBe(before)
    }
  })

  it('B4: お邪魔 2 個でも domino @ (2,−2) CW はキック 0 で成功する (列隣接のニアミス)', () => {
    const state = pieceState('domino', 2, -2, { garbage: garbage(2) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('B5: お邪魔 5 個でも straight @ (0,−2) CCW は成功する (最下セル (0,−2) は お邪魔 (0,−1) の直上)', () => {
    const state = pieceState('straight', 0, -2, { garbage: garbage(5) })
    expect(rotateFallingBlock(state, 'left')).toBe(true)
    expect(state.fallingBlock?.col).toBe(0)
    const lState = pieceState('l', 2, -3, { garbage: garbage(5) })
    expect(rotateFallingBlock(lState, 'right')).toBe(true)
    expect(lState.fallingBlock?.col).toBe(2)
  })

  it('B6: お邪魔 5 個でも L @ (2,5) CW は成功する (row >= 0 の回転をお邪魔は塞がない)', () => {
    const state = pieceState('l', 2, 5, { garbage: garbage(5) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('B7: pendingGarbageOf / pendingGarbagePositions のヘルパーは state を変更しない', () => {
    const absent = makeState()
    const absentBefore = JSON.stringify(absent)
    expect(pendingGarbageOf(absent)).toEqual([])
    expect(pendingGarbagePositions(absent)).toEqual([])
    expect(JSON.stringify(absent)).toBe(absentBefore)

    const present = makeState({ pendingGarbage: [3, 1, 7] })
    const presentBefore = JSON.stringify(present)
    expect(pendingGarbageOf(present)).toEqual([3, 1, 7])
    expect(pendingGarbagePositions(present)).toEqual([
      { col: 0, row: -1 },
      { col: 1, row: -1 },
      { col: 2, row: -1 },
    ])
    expect(JSON.stringify(present)).toBe(presentBefore)
  })

  it('B8: お邪魔の値が違っても (B1 は [7]、B2 は異なる 2 値) 結果は件数だけで決まる', () => {
    const b1 = pieceState('domino', 0, -2, { garbage: [7] })
    expect(rotateFallingBlock(b1, 'right')).toBe(true)
    expect(b1.fallingBlock?.col).toBe(1)

    const b2 = pieceState('domino', 0, -2, { garbage: [3, 6] })
    const before = JSON.stringify(b2)
    expect(rotateFallingBlock(b2, 'right')).toBe(false)
    expect(JSON.stringify(b2)).toBe(before)
  })

  // ---- C. お邪魔の折り返し (count > cols) ----

  it('C1: pendingGarbagePositions は列数を超えると 1 段ずつ上へ折り返す (6→最後 {0,−2}、7→{1,−2} を含む、11→最後 {0,−3})', () => {
    const p6 = pendingGarbagePositions(
      makeState({ pendingGarbage: garbage(6) })
    )
    expect(p6).toHaveLength(6)
    expect(p6[p6.length - 1]).toEqual({ col: 0, row: -2 })
    const p7 = pendingGarbagePositions(
      makeState({ pendingGarbage: garbage(7) })
    )
    expect(p7).toContainEqual({ col: 1, row: -2 })
    const p11 = pendingGarbagePositions(
      makeState({ pendingGarbage: garbage(11) })
    )
    expect(p11).toHaveLength(11)
    expect(p11[p11.length - 1]).toEqual({ col: 0, row: -3 })
  })

  it('C2: お邪魔 6 個で domino @ (0,−3) CW は折り返し (0,−2) を避けてキック +1 で成功し col=1 になる', () => {
    const state = pieceState('domino', 0, -3, { garbage: garbage(6) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
  })

  it('C3: お邪魔 7 個では domino @ (0,−3) CW は false、state はバイト同一', () => {
    const state = pieceState('domino', 0, -3, { garbage: garbage(7) })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('C4: お邪魔 11 個で straight @ (0,−2) CCW (落下フェーズ) は折り返し行に塞がれ false、state はバイト同一', () => {
    const state = pieceState('straight', 0, -2, { garbage: garbage(11) })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'left')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  // ---- D. floor/ceil 規約 (落下フェーズ、浮動小数行) ----

  it('D1: お邪魔 1 個で domino @ (0,−1.5) CW は ceil −1 の重なりでキック 0 が棄却され、+1 で成功し col=1 になる', () => {
    const state = pieceState('domino', 0, -1.5, { garbage: garbage(1) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
  })

  it('D2: お邪魔 2 個では domino @ (0,−1.5) CW は false、state はバイト同一', () => {
    const state = pieceState('domino', 0, -1.5, { garbage: garbage(2) })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right')).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('D3: お邪魔 1 個で domino @ (0,−0.5) CW は floor −1 の重なりでキック 0 が棄却され、+1 で成功する (落下フェーズの分数行規約)', () => {
    const state = pieceState('domino', 0, -0.5, { garbage: garbage(1) })
    expect(rotateFallingBlock(state, 'right', { inAirPhase: false })).toBe(true)
    expect(state.fallingBlock?.col).toBe(1)
  })

  it('D3b: お邪魔 2 個では domino @ (0,−0.5) CW は false、state はバイト同一', () => {
    const state = pieceState('domino', 0, -0.5, { garbage: garbage(2) })
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: false })).toBe(
      false
    )
    expect(JSON.stringify(state)).toBe(before)
  })

  it('D4: お邪魔 5 個でも domino @ (2,−2.5) CCW は成功する (floor/ceil どちらも −1 に触れない)', () => {
    const state = pieceState('domino', 2, -2.5, { garbage: garbage(5) })
    expect(rotateFallingBlock(state, 'left')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('D5: お邪魔 3 個で domino @ (2,−2) CW は最下セル rowFloat ちょうど −1 がキック 0/−1 を塞ぎ、+1 で成功し col=3 になる', () => {
    const state = pieceState('domino', 2, -2, { garbage: garbage(3) })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(3)
  })

  // ---- E. 沈水ルール ----

  it('E1: straight @ (2,−2) CW は空中フェーズでは沈水 (最下セル rowFloat 0) で false、state はバイト同一', () => {
    const state = pieceState('straight', 2, -2)
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('E2: straight @ (2,−2) CCW は空中フェーズでも成功する (縦上向きはどのセルも沈水しない、コーディネーター決定)', () => {
    const state = pieceState('straight', 2, -2)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: -1 },
      { value: 4, dCol: 0, dRow: -2 },
    ])
  })

  it('E3: straight @ (2,−2) CW は {inAirPhase:false} / {} / オプション無しのいずれでも成功する (落下フェーズでは沈水ルール無効)', () => {
    for (const opts of [{ inAirPhase: false }, {}, undefined] as const) {
      const state = pieceState('straight', 2, -2)
      const result =
        opts === undefined
          ? rotateFallingBlock(state, 'right')
          : rotateFallingBlock(state, 'right', opts)
      expect(result).toBe(true)
      expect(state.fallingBlock?.cells ?? []).toEqual([
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 0, dRow: 2 },
      ])
    }
  })

  it('E4: domino @ (2,−2) CW は空中フェーズでも成功する (最下セル中心ちょうど −0.5、沈水比較は厳密 > )', () => {
    const state = pieceState('domino', 2, -2)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(true)
  })

  it('E5a: アンカー −0.5 (最大セル rowFloat ちょうど −0.5) の straight CCW は空中フェーズで成功する (厳密 > の境界内側)', () => {
    // CCW 後の straight は dRow <= 0 のため、最大セル rowFloat = アンカー行そのもの。
    const state = pieceState('straight', 2, -0.5)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('E5b: アンカー −0.4 (最大セル rowFloat −0.4 > −0.5) の straight CCW は空中フェーズでは false、state はバイト同一 (厳密 > の境界外側)', () => {
    const state = pieceState('straight', 2, -0.4)
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: true })).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('E5c: アンカー −0.4 の straight CCW は落下フェーズ (inAirPhase:false) では成功する', () => {
    const state = pieceState('straight', 2, -0.4)
    expect(rotateFallingBlock(state, 'left', { inAirPhase: false })).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('E6: L / J @ (2,−3) の CW・CCW は空中フェーズで全て成功する', () => {
    for (const shape of ['l', 'j'] as const) {
      for (const dir of ['right', 'left'] as const) {
        const state = pieceState(shape, 2, -3)
        expect(rotateFallingBlock(state, dir, { inAirPhase: true })).toBe(true)
      }
    }
  })

  it('E7: L スポーン向き @ (2,−2) は空中フェーズで CW (最大 rowFloat −1) も CCW も成功する', () => {
    const cw = pieceState('l', 2, -2)
    expect(rotateFallingBlock(cw, 'right', { inAirPhase: true })).toBe(true)
    const ccw = pieceState('l', 2, -2)
    expect(rotateFallingBlock(ccw, 'left', { inAirPhase: true })).toBe(true)
  })

  it('E8: straight @ (0,−2) CW と @ (4,−2) CW は空中フェーズでは両端でも false、state はバイト同一 (キックで沈水は逃れられない)', () => {
    for (const col of [0, 4]) {
      const state = pieceState('straight', col, -2)
      const before = JSON.stringify(state)
      expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(
        false
      )
      expect(JSON.stringify(state)).toBe(before)
    }
  })

  it('E9: お邪魔 2 個で domino @ (0,−2) CW は空中フェーズでも false (沈水は許すがお邪魔が全キックを塞ぐ)。お邪魔無しの対照は成功する', () => {
    const blocked = pieceState('domino', 0, -2, { garbage: garbage(2) })
    const before = JSON.stringify(blocked)
    expect(rotateFallingBlock(blocked, 'right', { inAirPhase: true })).toBe(
      false
    )
    expect(JSON.stringify(blocked)).toBe(before)

    const free = pieceState('domino', 0, -2)
    expect(rotateFallingBlock(free, 'right', { inAirPhase: true })).toBe(true)
    expect(free.fallingBlock?.col).toBe(0)
  })

  it('E10: L @ (2,5) に inAirPhase:true を渡すと false (純粋関数は呼び出し側のフラグを信じ、行からフェーズを推測しない)', () => {
    const state = pieceState('l', 2, 5)
    const before = JSON.stringify(state)
    expect(rotateFallingBlock(state, 'right', { inAirPhase: true })).toBe(false)
    expect(JSON.stringify(state)).toBe(before)
  })

  // ---- F. 最小回帰 ----

  it('F1: ROT-C1 の局面に pendingGarbage: [] を明示しても結果は同一 (空配列は干渉なし)', () => {
    const state = pieceState('l', 2, 5, { garbage: [] })
    expect(rotateFallingBlock(state, 'right')).toBe(true)
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: 1 },
    ])
  })
})
