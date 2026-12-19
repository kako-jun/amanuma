/**
 * スポーンと Next キュー進行のユニットテスト (Issue #68、ピース化は Issue #110)。
 *
 * 対象: `src/game/spawn.ts` の関数群 (判定系の純粋関数と、渡された
 * `state` を進める mutate 関数 `spawnNextBlock`)。
 * - `spawnNextBlock`: デシジョンテーブル (falling 有無 × スポーン位置占有)
 *   とキュー進行・RNG 呼び出し回数を固定する。スポーン位置が占有されて
 *   いても空中へスポーンする (Issue #71 でスポーン不能の概念を廃止)。
 * - `enteredWater`: 着水閾値 WATER_ENTRY_ROW (-0.5) の境界値
 *   (prev は < 厳密、next は >=) を固定する。
 * - `spawnColumn`: 中央列の同値分割。
 *
 * Issue #110: キュー要素はピースになった。補充ピースの生成
 * (`generatePiece`) は「形状抽選 1 回 + セルごとの値抽選」で RNG を
 * 消費するため、旧来の「RNG ちょうど 1 回」契約はピース単位の消費回数
 * (1 セルピースで 2 回) に読み替える。RNG は全てスタブ差し替えで
 * 決定論化する。`generateBlockValue` の写像: r < 0.02 → 7、それ以外は
 * [0.02, 1) を 6 等分して 1〜6 (r=0 → 7、r=0.5 → 3、r=0.99 → 6)。
 * 形状抽選の写像 (PIECE_SHAPE_WEIGHTS): r < 0.5 → single、
 * 0.5 <= r < 0.7 → domino、0.7 <= r < 0.8 → l、0.8 <= r < 0.9 → j、
 * 0.9 <= r → straight。
 */
import { describe, expect, it } from 'vitest'
import {
  AIR_PHASE_MS,
  SPAWN_ROW,
  airPhaseMsForDifficulty,
  enteredWater,
  hasEnteredWater,
  spawnColumn,
  spawnNextBlock,
} from './spawn'
import { SHAPE_CELL_OFFSETS, singleCellPiece } from './piece'
import {
  createEmptyBoard,
  type BlockValue,
  type FallingBlock,
  type GameState,
  type PieceCell,
  type PieceShape,
  type QueuedPiece,
} from '../types/GameState'

/** 空盤面の GameState (nextBlocks は [3, 5] の 1 セルピースを既定にする)。 */
function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(10, 5),
    fallingBlock: null,
    nextBlocks: [singleCellPiece(3), singleCellPiece(5)],
    score: 0,
    chainCount: 0,
    status: 'playing',
    ...overrides,
  }
}

/** 呼び出し回数を数える RNG スタブ。常に value を返す。 */
function countingRng(value: number): {
  rng: () => number
  calls: () => number
} {
  let n = 0
  return {
    rng: () => {
      n++
      return value
    },
    calls: () => n,
  }
}

/** 決まった列を順に返す RNG スタブ (形状抽選と値抽選を分けて制御する)。 */
function sequenceRng(values: number[]): () => number {
  let i = 0
  return () => values[Math.min(i++, values.length - 1)]
}

describe('spawnNextBlock', () => {
  it('A1: キュー先頭が value・中央列・row=SPAWN_ROW・velocity=0 の fallingBlock になり true を返す', () => {
    const state = makeState()
    const { rng } = countingRng(0.99)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    })
    expect(SPAWN_ROW).toBe(-2)
  })

  it('A2: キューが [旧[1], RNG生成ピース] に前進して長さ2を維持し、RNG はピース生成ぶん (形状+値 = 2 回) 呼ばれる', () => {
    const state = makeState()
    // r=0.1: 形状は single、値は 1 (generateBlockValue(0.1) = 1)。
    const { rng, calls } = countingRng(0.1)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.nextBlocks).toEqual([singleCellPiece(5), singleCellPiece(1)])
    expect(state.nextBlocks).toHaveLength(2)
    expect(calls()).toBe(2)
  })

  it('A3: 末尾の補充ピースのセル値は RNG スタブの写像 (generateBlockValue) 通りに決まる', () => {
    // 形状抽選は先頭の 0.1 で single に固定し、値抽選 r で写像を見る。
    // r=0 → 7、r=0.5 → 3、r=0.99 → 6。
    const cases: [number, BlockValue][] = [
      [0, 7],
      [0.5, 3],
      [0.99, 6],
    ]
    for (const [r, expected] of cases) {
      const state = makeState()
      expect(spawnNextBlock(state, sequenceRng([0.1, r]))).toBe(true)
      expect(state.nextBlocks[1]).toEqual(singleCellPiece(expected))
    }
  })

  it('A4: fallingBlock が既にある場合は false で、state は深い無変更・RNG は 0 回', () => {
    const falling: FallingBlock = { value: 2, col: 1, row: 3.5, velocity: 1.25 }
    const state = makeState({ fallingBlock: falling })
    const snapshot = JSON.parse(JSON.stringify(state))
    const { rng, calls } = countingRng(0.5)
    expect(spawnNextBlock(state, rng)).toBe(false)
    expect(state).toEqual(snapshot)
    expect(state.fallingBlock).toBe(falling)
    expect(calls()).toBe(0)
  })

  it('A5: スポーン位置 (最上段・中央列) が占有されていても空中へスポーンする (Issue #71 でスポーン不能を廃止)', () => {
    const state = makeState()
    state.board[0][2] = 4
    const { rng, calls } = countingRng(0.1)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    })
    expect(state.nextBlocks).toEqual([singleCellPiece(5), singleCellPiece(1)])
    expect(calls()).toBe(2)
  })

  // 旧 A6 (ignoreSpawnBlocked:true で無条件スポーン) は、Issue #71 で
  // スポーン不能の概念自体を廃止しオプションを削除したため削除した。
  // 「占有されていてもスポーンする」挙動は A5 が引き継ぐ。

  it('A9 (現挙動固定・防御経路の仕様): キュー長1では不足ぶんと末尾ぶんでピース生成が 2 回走る', () => {
    // 防御経路の仕様: nextBlocks は常に長さ2が不変条件 (生成元が保証) で、
    // これはキュー長不足の任意局面が渡された場合のフォールバックを固定する。
    // r=0.1 の生成ピースは single(1) で、1 回の生成につき RNG 2 回。
    const state = makeState({
      nextBlocks: [singleCellPiece(4)] as unknown as QueuedPiece[],
    })
    const { rng, calls } = countingRng(0.1)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.nextBlocks).toEqual([singleCellPiece(1), singleCellPiece(1)])
    expect(calls()).toBe(4)
  })

  it('A10 (現挙動固定・防御経路の仕様): キュー長0では先頭・2番目・末尾ぶんでピース生成が 3 回走る', () => {
    // 防御経路の仕様: A9 と同じく、キュー長0の任意局面へのフォールバックを固定する。
    const state = makeState({ nextBlocks: [] as unknown as QueuedPiece[] })
    const { rng, calls } = countingRng(0.1)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(1)
    expect(state.nextBlocks).toEqual([singleCellPiece(1), singleCellPiece(1)])
    expect(calls()).toBe(6)
  })

  it('A11: スポーン→着地模擬→再スポーンでキューが通算2つ前進する', () => {
    const state = makeState({
      nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
    })
    const { rng } = countingRng(0.1) // 補充ピースは常に single(1)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(1)
    expect(state.nextBlocks).toEqual([singleCellPiece(2), singleCellPiece(1)])

    // 着地模擬: fallingBlock が固定されて消える。
    state.fallingBlock = null
    expect(spawnNextBlock(state, rng)).toBe(true)
    // `= null` 代入後の narrowing で state.fallingBlock が never 扱いに
    // なるため、FallingBlock | null と明示した変数経由で観測する。
    const respawned: FallingBlock | null =
      state.fallingBlock as FallingBlock | null
    expect(respawned?.value).toBe(2)
    expect(state.nextBlocks).toEqual([singleCellPiece(1), singleCellPiece(1)])
  })

  it('A12: 生成された fallingBlock と新キューは入力オブジェクトと参照を共有しない', () => {
    const queue: QueuedPiece[] = [singleCellPiece(3), singleCellPiece(5)]
    const state = makeState({ nextBlocks: queue })
    expect(spawnNextBlock(state, () => 0.1)).toBe(true)
    // キューは新しい配列に差し替わる (入力配列そのものは書き換えられない)。
    expect(state.nextBlocks).not.toBe(queue)
    expect(queue).toEqual([singleCellPiece(3), singleCellPiece(5)])
    // fallingBlock は新規オブジェクトで、セルもキューのセルと参照を共有しない。
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    })
    expect(state.fallingBlock?.cells).not.toBe(queue[0].cells)
  })
})

describe('spawnColumn', () => {
  it('A7: 盤面のどこが埋まっていてもスポーンできる (Issue #71)', () => {
    const state = makeState()
    state.board[0][0] = 1
    state.board[0][4] = 7
    state.board[1][2] = 2
    expect(spawnNextBlock(state, () => 0.5)).toBe(true)
  })

  // 旧 A7b (isSpawnBlocked の占有判定) は、Issue #71 で isSpawnBlocked 自体を
  // 廃止したため削除した。

  it('A8: spawnColumn は中央列 (cols=5→2, 4→2, 1→0, 2→1)', () => {
    expect(spawnColumn(5)).toBe(2)
    expect(spawnColumn(4)).toBe(2)
    expect(spawnColumn(1)).toBe(0)
    expect(spawnColumn(2)).toBe(1)
  })
})

describe('enteredWater (閾値 -0.5 の境界値)', () => {
  it('B1: -0.6 → -0.4 は水面を跨いだので true', () => {
    expect(enteredWater(-0.6, -0.4)).toBe(true)
  })

  it('B2: -1 → -0.6 はまだ閾値に届かず false', () => {
    expect(enteredWater(-1, -0.6)).toBe(false)
  })

  it('B3: -0.4 → 0.2 は既に水中なので false', () => {
    expect(enteredWater(-0.4, 0.2)).toBe(false)
  })

  it('B4: 上向きの跨ぎ (-0.4 → -0.6) は false', () => {
    expect(enteredWater(-0.4, -0.6)).toBe(false)
  })

  it('B5: prev=-0.51, next=-0.5 ちょうどは true (next は >=)', () => {
    expect(enteredWater(-0.51, -0.5)).toBe(true)
  })

  it('B6: prev=-0.5 ちょうどは false (prev は < 厳密)', () => {
    expect(enteredWater(-0.5, -0.4)).toBe(false)
  })

  it('B7: prev=-0.5, next=-0.5 は false', () => {
    expect(enteredWater(-0.5, -0.5)).toBe(false)
  })

  it('B8: -1 → -0.99 は false (スポーン直後は着水しない)', () => {
    expect(enteredWater(-1, -0.99)).toBe(false)
  })
})

describe('hasEnteredWater (Issue #174、着水済みの状態述語)', () => {
  function falling(row: number, cells?: PieceCell[]): FallingBlock {
    return { value: 2, col: 2, row, velocity: 0, cells }
  }

  it('W1: スポーン位置 (row = SPAWN_ROW) は未着水', () => {
    expect(hasEnteredWater(falling(SPAWN_ROW))).toBe(false)
  })

  it('W2: 最下セルがちょうど WATER_ENTRY_ROW (-0.5) で着水済み (>=)', () => {
    expect(hasEnteredWater(falling(-0.5))).toBe(true)
  })

  it('W3: 最下セルが -0.51 では未着水', () => {
    expect(hasEnteredWater(falling(-0.51))).toBe(false)
  })

  it('W4: 深水 (row = 3.0) は着水済み (復元された水中ブロック相当)', () => {
    expect(hasEnteredWater(falling(3.0))).toBe(true)
  })

  it('W5: 多セルピースはアンカーではなく最下セルで判定する (縦ドミノ: アンカー -1.5 + 最下セル -0.5 で着水済み)', () => {
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 2, dCol: 0, dRow: 1 },
    ]
    expect(hasEnteredWater(falling(-1.5, cells))).toBe(true)
    expect(hasEnteredWater(falling(-1.51, cells))).toBe(false)
  })
})

describe('spawnNextBlock (Issue #71 はみ出しとの共存)', () => {
  it('SPN-02: 全列満杯 + はみ出し有りでもスポーンでき、row=SPAWN_ROW で空中に出る', () => {
    const state = makeState()
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) state.board[r][c] = 6
    }
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    expect(spawnNextBlock(state, () => 0.99)).toBe(true)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.value).toBe(3)
  })

  it('SPN-03: スポーンは既存の overflowCells を消したり上書きしたりしない', () => {
    const state = makeState()
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    expect(spawnNextBlock(state, () => 0.99)).toBe(true)
    expect(state.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
  })
})

describe('spawnNextBlock (Issue #169 ピースソース優先)', () => {
  it('P169-SPN-01: pieceSource を渡すと補充は常にソースの順序に従い、RNG は使われず、キュー長は 2 を維持する', () => {
    const distinct = (v: BlockValue): QueuedPiece => singleCellPiece(v)
    const sourcePieces: QueuedPiece[] = [distinct(3), distinct(4), distinct(5)]
    let sourceIndex = 0
    const pieceSource = (): QueuedPiece => sourcePieces[sourceIndex++]
    // RNG スタブはソースと異なるピース (r=0.99 → 6) を生成するはずの値。
    // pieceSource がある経路では RNG は一切消費されないことも併せて固定する。
    const { rng, calls } = countingRng(0.99)

    const state = makeState({
      nextBlocks: [distinct(1), distinct(2)],
    })
    const spawnedValues: (BlockValue | undefined)[] = []
    const queues: QueuedPiece[][] = []
    for (let turn = 0; turn < 3; turn++) {
      expect(spawnNextBlock(state, rng, pieceSource)).toBe(true)
      spawnedValues.push(state.fallingBlock?.value)
      queues.push(state.nextBlocks)
      expect(state.nextBlocks).toHaveLength(2)
      // 着地模擬: fallingBlock が固定されて消える。
      state.fallingBlock = null
    }
    // スポーン順は初期キュー → ソース補充の順で切れ目なく続く。
    expect(spawnedValues).toEqual([1, 2, 3])
    expect(queues[0]).toEqual([distinct(2), distinct(3)])
    expect(queues[1]).toEqual([distinct(3), distinct(4)])
    expect(queues[2]).toEqual([distinct(4), distinct(5)])
    expect(calls()).toBe(0)
  })
})

describe('spawnNextBlock (Issue #110 多セルピースのスポーン形状)', () => {
  /** 形状の正規オフセットに、アンカーだけ distinct な値を割り当てる。 */
  function pieceOf(shape: PieceShape, values: BlockValue[]): QueuedPiece {
    return {
      shape,
      cells: SHAPE_CELL_OFFSETS[shape].map((offset, i) => ({
        value: values[i],
        dCol: offset.dCol,
        dRow: offset.dRow,
      })),
    }
  }

  it('SPN-M1: 全形状で anchor 列は中央 (2)、row は底面基準、falling.value はアンカーセルの値', () => {
    const cases: { shape: PieceShape; values: BlockValue[]; row: number }[] = [
      { shape: 'single', values: [4], row: -2 },
      { shape: 'domino', values: [4, 2], row: -2 },
      { shape: 'straight', values: [4, 2, 3], row: -2 },
      { shape: 'l', values: [4, 2, 3], row: -3 },
      { shape: 'j', values: [4, 2, 3], row: -3 },
    ]
    for (const { shape, values, row } of cases) {
      const piece = pieceOf(shape, values)
      const state = makeState({ nextBlocks: [piece, singleCellPiece(5)] })
      expect(spawnNextBlock(state, () => 0.1)).toBe(true)
      const falling = state.fallingBlock
      expect(falling?.col).toBe(2)
      expect(falling?.row).toBe(row)
      // 全セルの絶対列が盤面幅 [0, 5) に収まる。
      for (const cell of falling?.cells ?? []) {
        const absCol = (falling?.col ?? 0) + cell.dCol
        expect(absCol).toBeGreaterThanOrEqual(0)
        expect(absCol).toBeLessThan(5)
      }
      // アンカーセルの値 (4、他セルと distinct) が falling.value になる。
      expect(falling?.value).toBe(4)
      // セル集合はキューのピースと深く等しいが、参照は共有しない。
      expect(falling?.cells).toEqual(piece.cells)
      expect(falling?.cells).not.toBe(piece.cells)
      for (let i = 0; i < piece.cells.length; i++) {
        expect(falling?.cells?.[i]).not.toBe(piece.cells[i])
      }
    }
  })

  it('SPN-M3: spawn→lock を繰り返してもキュー長 2 と要素の妥当性が保たれ、スポーン順はキューの先頭順', () => {
    const lPiece = pieceOf('l', [2, 3, 4] as BlockValue[])
    const jPiece = pieceOf('j', [5, 6, 7] as BlockValue[])
    const state = makeState({ nextBlocks: [lPiece, jPiece] })
    const validShapes: PieceShape[] = ['single', 'domino', 'l', 'j', 'straight']
    const assertValidQueue = (): void => {
      expect(state.nextBlocks).toHaveLength(2)
      for (const piece of state.nextBlocks) {
        expect(validShapes).toContain(piece.shape)
        expect(piece.cells).toHaveLength(SHAPE_CELL_OFFSETS[piece.shape].length)
        expect(
          piece.cells.filter(c => c.dCol === 0 && c.dRow === 0)
        ).toHaveLength(1)
      }
    }
    const spawnedCells: (PieceCell[] | undefined)[] = []
    for (let turn = 0; turn < 3; turn++) {
      // 補充は rng=0.1 で常に single(1)。
      expect(spawnNextBlock(state, () => 0.1)).toBe(true)
      spawnedCells.push(state.fallingBlock?.cells)
      assertValidQueue()
      // lock 模擬: fallingBlock が固定されて消える。
      state.fallingBlock = null
    }
    // スポーンされたピースは元のキューの先頭から順に現れる。
    expect(spawnedCells[0]).toEqual(lPiece.cells)
    expect(spawnedCells[1]).toEqual(jPiece.cells)
    // 3 つ目は 1 回目のスポーンで補充された single(1)。
    expect(spawnedCells[2]).toEqual(singleCellPiece(1).cells)
    assertValidQueue()
  })
})

describe('spawnNextBlock (Issue #360 干ばつ防止 SPN)', () => {
  /** 回数計数付き sequenceRng (末尾でクランプ)。 */
  function countingSequenceRng(values: number[]): {
    rng: () => number
    calls: () => number
  } {
    let i = 0
    return {
      rng: () => values[Math.min(i++, values.length - 1)],
      calls: () => i,
    }
  }

  it('SPN-01: カウンタ 45 (p=6.5%) では r=0.06 の補充が 7 になり、カウンタ 44 (p=5%) では 1 になる', () => {
    const hi = makeState({ clearsSinceSeven: 45 })
    expect(spawnNextBlock(hi, sequenceRng([0.1, 0.06]))).toBe(true)
    expect(hi.nextBlocks[1]).toEqual(singleCellPiece(7))
    // 補充に 7 が出たためリセットされる (SPN-03 と同じ規則)。
    expect(hi.clearsSinceSeven).toBe(0)

    const lo = makeState({ clearsSinceSeven: 44 })
    expect(spawnNextBlock(lo, sequenceRng([0.1, 0.06]))).toBe(true)
    expect(lo.nextBlocks[1]).toEqual(singleCellPiece(1))
    expect(lo.clearsSinceSeven).toBe(44)
  })

  it('SPN-02: カウンタ 60 (p=8%) では r=0.05 の補充が 7 になり、カウンタ 0 では 1 になる', () => {
    const hi = makeState({ clearsSinceSeven: 60 })
    expect(spawnNextBlock(hi, sequenceRng([0.1, 0.05]))).toBe(true)
    expect(hi.nextBlocks[1]).toEqual(singleCellPiece(7))

    const lo = makeState({ clearsSinceSeven: 0 })
    expect(spawnNextBlock(lo, sequenceRng([0.1, 0.05]))).toBe(true)
    expect(lo.nextBlocks[1]).toEqual(singleCellPiece(1))
    expect(lo.clearsSinceSeven).toBe(0)
  })

  it('SPN-03: 補充ピースに 7 があればカウンタは 0 にリセットされる', () => {
    const state = makeState({ clearsSinceSeven: 10 })
    expect(spawnNextBlock(state, sequenceRng([0.1, 0]))).toBe(true)
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(7))
    expect(state.clearsSinceSeven).toBe(0)
  })

  it('SPN-04: 補充に 7 が無ければカウンタは不変', () => {
    const state = makeState({ clearsSinceSeven: 10 })
    expect(spawnNextBlock(state, sequenceRng([0.1, 0.5]))).toBe(true)
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(3))
    expect(state.clearsSinceSeven).toBe(10)
  })

  it('SPN-05: キュー既存ピース (先頭) の 7 では再リセットしない', () => {
    const state = makeState({
      clearsSinceSeven: 30,
      nextBlocks: [singleCellPiece(7), singleCellPiece(5)],
    })
    expect(spawnNextBlock(state, sequenceRng([0.1, 0.5]))).toBe(true)
    expect(state.fallingBlock?.value).toBe(7)
    expect(state.clearsSinceSeven).toBe(30)
  })

  it('SPN-06: キュー 2 番目の 7 がスポーン後に先頭へ繰り上がっても再リセットしない', () => {
    const state = makeState({
      clearsSinceSeven: 30,
      nextBlocks: [singleCellPiece(3), singleCellPiece(7)],
    })
    expect(spawnNextBlock(state, sequenceRng([0.1, 0.5]))).toBe(true)
    expect(state.nextBlocks[0]).toEqual(singleCellPiece(7))
    expect(state.clearsSinceSeven).toBe(30)
  })

  it('SPN-07: ソース経由の生成ピースに 7 があればリセットされる (ソース呼び出しは 1 回)', () => {
    let sourceCalls = 0
    const source = (): QueuedPiece => {
      sourceCalls++
      return singleCellPiece(7)
    }
    const state = makeState({ clearsSinceSeven: 30 })
    expect(spawnNextBlock(state, () => 0.5, source)).toBe(true)
    expect(sourceCalls).toBe(1)
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(7))
    expect(state.clearsSinceSeven).toBe(0)
  })

  it('SPN-08: ソース経由で 7 が無ければカウンタは不変', () => {
    const state = makeState({ clearsSinceSeven: 30 })
    expect(
      spawnNextBlock(
        state,
        () => 0.5,
        () => singleCellPiece(4)
      )
    ).toBe(true)
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(4))
    expect(state.clearsSinceSeven).toBe(30)
  })

  it('SPN-09: フォールバック (キュー長 1) でも生成したピース全部がリセット判定対象', () => {
    // 2 番目の生成 (single(7)) がリセットを起こす。末尾生成は single(3)。
    const state = makeState({
      clearsSinceSeven: 20,
      nextBlocks: [singleCellPiece(4)] as unknown as QueuedPiece[],
    })
    const { rng, calls } = countingSequenceRng([0.1, 0, 0.1, 0.5])
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(calls()).toBe(4)
    expect(state.nextBlocks).toEqual([singleCellPiece(7), singleCellPiece(3)])
    expect(state.clearsSinceSeven).toBe(0)
  })

  it('SPN-10: フォールバック (キュー長 0) で末尾生成だけに 7 があってもリセットされる', () => {
    const state = makeState({
      clearsSinceSeven: 20,
      nextBlocks: [] as unknown as QueuedPiece[],
    })
    const { rng, calls } = countingSequenceRng([0.1, 0.5, 0.1, 0.5, 0.1, 0])
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(calls()).toBe(6)
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(7))
    expect(state.clearsSinceSeven).toBe(0)
  })

  it('SPN-11: スポーン不成立 (fallingBlock 既存) では確率決定もリセットも走らず無変更', () => {
    const falling: FallingBlock = { value: 2, col: 1, row: 3.5, velocity: 1.25 }
    const state = makeState({ fallingBlock: falling, clearsSinceSeven: 30 })
    const snapshot = JSON.parse(JSON.stringify(state))
    const { rng, calls } = countingRng(0.1)
    expect(spawnNextBlock(state, rng)).toBe(false)
    expect(calls()).toBe(0)
    expect(state.clearsSinceSeven).toBe(30)
    expect(state).toEqual(snapshot)
  })

  it('SPN-12: カウンタ未設定は基本確率 (2%) として処理される', () => {
    const state = makeState()
    expect('clearsSinceSeven' in state).toBe(false)
    expect(spawnNextBlock(state, sequenceRng([0.1, 0.05]))).toBe(true)
    // r=0.05 は p=2% では 1 (p=8% なら 7 になる判別値)。
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(1))
    expect(state.clearsSinceSeven ?? 0).toBe(0)
  })
})

describe('spawnNextBlock (Issue #360 対戦 BTL)', () => {
  /** 回数計数付き sequenceRng (末尾でクランプ)。 */
  function countingSequenceRng(values: number[]): {
    rng: () => number
    calls: () => number
  } {
    let i = 0
    return {
      rng: () => values[Math.min(i++, values.length - 1)],
      calls: () => i,
    }
  }

  function windowOf(state: GameState): unknown {
    return JSON.parse(
      JSON.stringify({
        falling: state.fallingBlock,
        nextBlocks: state.nextBlocks,
      })
    )
  }

  it('BTL-01: 同一履歴 (同じ加算列) の 2 盤面は 5 スポーン分の配布窓が完全一致する', () => {
    const seq = [0.1, 0.5]
    const a = makeState({ clearsSinceSeven: 0 })
    const b = makeState({ clearsSinceSeven: 0 })
    const windowsA: unknown[] = []
    const windowsB: unknown[] = []
    for (let turn = 0; turn < 5; turn++) {
      expect(spawnNextBlock(a, sequenceRng(seq))).toBe(true)
      expect(spawnNextBlock(b, sequenceRng(seq))).toBe(true)
      windowsA.push(windowOf(a))
      windowsB.push(windowOf(b))
      // 次スポーンへ: 着地模擬 + 両盤面へ同じ消去数を加算する。
      a.fallingBlock = null
      b.fallingBlock = null
      a.clearsSinceSeven = (a.clearsSinceSeven ?? 0) + 6
      b.clearsSinceSeven = (b.clearsSinceSeven ?? 0) + 6
    }
    expect(windowsB).toEqual(windowsA)
  })

  it('BTL-02: 履歴分岐では形状は一致し、値だけが判別帯のセルで変わる (引き数も一致)', () => {
    const a = makeState({ clearsSinceSeven: 0 })
    const b = makeState({ clearsSinceSeven: 60 })
    const rngA = countingSequenceRng([0.1, 0.05])
    const rngB = countingSequenceRng([0.1, 0.05])
    expect(spawnNextBlock(a, rngA.rng)).toBe(true)
    expect(spawnNextBlock(b, rngB.rng)).toBe(true)
    expect(a.nextBlocks[1].shape).toBe('single')
    expect(b.nextBlocks[1].shape).toBe(a.nextBlocks[1].shape)
    expect(a.nextBlocks[1]).toEqual(singleCellPiece(1))
    expect(b.nextBlocks[1]).toEqual(singleCellPiece(7))
    expect(rngA.calls()).toBe(2)
    expect(rngB.calls()).toBe(rngA.calls())
  })

  it('BTL-03: 多セル (straight) の分岐でも差は判別帯に入ったセルだけに限られる', () => {
    const seq = [0.95, 0.05, 0.5, 0.99]
    const a = makeState({ clearsSinceSeven: 0 })
    const b = makeState({ clearsSinceSeven: 60 })
    expect(spawnNextBlock(a, sequenceRng(seq))).toBe(true)
    expect(spawnNextBlock(b, sequenceRng(seq))).toBe(true)
    const tailA = a.nextBlocks[1]
    const tailB = b.nextBlocks[1]
    expect(tailA.shape).toBe('straight')
    expect(tailB.shape).toBe('straight')
    expect(tailB.cells.map(c => [c.dCol, c.dRow])).toEqual(
      tailA.cells.map(c => [c.dCol, c.dRow])
    )
    expect(tailA.cells.map(c => c.value)).toEqual([1, 3, 6])
    expect(tailB.cells.map(c => c.value)).toEqual([7, 3, 6])
  })

  it('BTL-04: B 側だけリセットが起きる列でも、各スポーン時点の累計引き数は両盤面で一致する', () => {
    const a = makeState({ clearsSinceSeven: 0 })
    const b = makeState({ clearsSinceSeven: 60 })
    let callsA = 0
    let callsB = 0
    for (let turn = 0; turn < 5; turn++) {
      // 各スポーンで新しいスタブを使うが、列は両盤面で同一にする。
      // r=0.05 は B (p=8%) でのみ 7 になり、B のカウンタだけリセットされる。
      const stubA = countingSequenceRng([0.1, 0.05])
      const stubB = countingSequenceRng([0.1, 0.05])
      expect(spawnNextBlock(a, stubA.rng)).toBe(true)
      expect(spawnNextBlock(b, stubB.rng)).toBe(true)
      callsA += stubA.calls()
      callsB += stubB.calls()
      expect(callsB).toBe(callsA)
      if (turn === 0) {
        // 前提の固定: B は生成 7 でリセットされ、A の補充は 1 だった。
        expect(b.clearsSinceSeven).toBe(0)
        expect(a.nextBlocks[1]).toEqual(singleCellPiece(1))
      }
      a.fallingBlock = null
      b.fallingBlock = null
    }
    expect(callsA).toBe(10)
  })
})

describe('airPhaseMsForDifficulty (Issue #362 難易度別の空中フェーズ)', () => {
  it('DF362-A1: やさしい (easy) は 2600ms で、ふつうより長い', () => {
    expect(airPhaseMsForDifficulty('easy')).toBe(2600)
    expect(airPhaseMsForDifficulty('easy')).toBeGreaterThan(AIR_PHASE_MS)
  })

  it('DF362-A2: ふつう (normal) は従来値 AIR_PHASE_MS (2000ms) そのもの', () => {
    expect(airPhaseMsForDifficulty('normal')).toBe(AIR_PHASE_MS)
    expect(AIR_PHASE_MS).toBe(2000)
  })

  it('DF362-A3: むずかしい (hard) は 1400ms で、ふつうより短い', () => {
    expect(airPhaseMsForDifficulty('hard')).toBe(1400)
    expect(airPhaseMsForDifficulty('hard')).toBeLessThan(AIR_PHASE_MS)
  })

  it('DF362-A4: 未指定 (undefined) は ふつう として扱われ AIR_PHASE_MS になる', () => {
    // Issue #362 の計画: 未指定・旧 state は normal。開始盤面プール選択用の
    // gameDifficultyOf の既定 (やさしい) とは異なることをここで固定する。
    expect(airPhaseMsForDifficulty(undefined)).toBe(AIR_PHASE_MS)
    expect(airPhaseMsForDifficulty(undefined)).toBe(
      airPhaseMsForDifficulty('normal')
    )
  })

  it('DF362-A5: 難易度順に単調: easy > normal > hard', () => {
    expect(airPhaseMsForDifficulty('easy')).toBeGreaterThan(
      airPhaseMsForDifficulty('normal')
    )
    expect(airPhaseMsForDifficulty('normal')).toBeGreaterThan(
      airPhaseMsForDifficulty('hard')
    )
  })
})
