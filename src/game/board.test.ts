/**
 * board.ts のユニットテスト (Issue #18)。
 *
 * 消去判定 (合計 = 7、7+7+7 のみ消える)、重力、着地計算、消去実行を検証する。
 */
import { describe, expect, it } from 'vitest'
import type {
  BlockValue,
  BoardCell,
  GameState,
  PieceCell,
} from '../types/GameState'
import {
  decodeOverflowPositionKey,
  overflowPositionKey,
  applyGravity,
  applyGravityStep,
  applyLockedCellsGravityStep,
  canMoveFallingTo,
  clearCells,
  countSevens,
  findClearablePositions,
  findClearGroups,
  findLandingRow,
  isGarbageBoardCell,
  lockFallingBlock,
  markGarbageBoardCell,
} from './board'
import { runChain } from './ChainRunner'
import { singleCellPiece } from './piece'
import { createInitialGameState } from '../types/GameState'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'

/** 文字列ボードから GameState を作る。 `.` = null、`1`〜`7` = ブロック。 */
function makeState(
  rows: string[],
  options?: { fallingBlock?: GameState['fallingBlock'] }
): GameState {
  const cols = rows[0]?.length ?? 0
  const board: BoardCell[][] = rows.map(line => {
    const row: BoardCell[] = []
    for (let i = 0; i < cols; i++) {
      const ch = line[i]
      if (ch === '.') row.push(null)
      else row.push(parseInt(ch, 10) as BlockValue)
    }
    return row
  })
  return {
    cols,
    rows: rows.length,
    board,
    fallingBlock: options?.fallingBlock ?? null,
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

/** Set<number> を `{row, col}[]` に変換 (アサート用)。 */
function decodePositions(
  positions: Set<number>,
  cols: number
): { row: number; col: number }[] {
  return [...positions]
    .map(key => ({ row: Math.floor(key / cols), col: key % cols }))
    .sort((a, b) => a.row - b.row || a.col - b.col)
}

describe('findClearablePositions', () => {
  it('横の 3+4 = 7 を消す', () => {
    const state = makeState(['.....', '.....', '.34..'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 2, col: 1 },
      { row: 2, col: 2 },
    ])
  })

  it('横の 2+5 = 7 を消す', () => {
    const state = makeState(['.....', '25...'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 1, col: 0 },
      { row: 1, col: 1 },
    ])
  })

  it('横の 1+2+4 = 7 を消す', () => {
    const state = makeState(['.....', '.124.'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 1, col: 1 },
      { row: 1, col: 2 },
      { row: 1, col: 3 },
    ])
  })

  it('縦の 3+4 = 7 を消す', () => {
    const state = makeState(['..3..', '..4..', '.....'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 0, col: 2 },
      { row: 1, col: 2 },
    ])
  })

  it('1 が 7 個並んだら消える', () => {
    const state = makeState(['1111111'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 0, col: 2 },
      { row: 0, col: 3 },
      { row: 0, col: 4 },
      { row: 0, col: 5 },
      { row: 0, col: 6 },
    ])
  })

  it('7+7 は消えない', () => {
    const state = makeState(['.77..'])
    const positions = findClearablePositions(state)
    expect(positions.size).toBe(0)
  })

  it('7+7+7 は消える', () => {
    const state = makeState(['.777.'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 0, col: 1 },
      { row: 0, col: 2 },
      { row: 0, col: 3 },
    ])
  })

  it('単独の 7 は消えない (特別ルールが優先)', () => {
    const state = makeState(['..7..'])
    const positions = findClearablePositions(state)
    expect(positions.size).toBe(0)
  })

  it('縦の 7+7+7 も消える', () => {
    const state = makeState(['..7..', '..7..', '..7..'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 0, col: 2 },
      { row: 1, col: 2 },
      { row: 2, col: 2 },
    ])
  })

  it('縦横同時で消えるセルは 1 つに統合される', () => {
    // 中央セル (1,2) = 3 が縦 (3+4) と横 (3+4) の両方に属する。
    // 縦: (0,2)=3, (1,2)=4 → 横ルールで 3+4 はマッチしない (上 3 段は別行)。
    // ここでは横 (1,1)=3, (1,2)=4 と縦 (1,2)=4, (2,2)=3 が両方マッチする盤面にする。
    const state = makeState(['.....', '.34..', '..3..', '..4..'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    // 横 (1,1)+(1,2) と縦 (1,2)+(2,2) は 4+3 = 7 だけど (2,2)+(3,2) = 7 が
    // 縦のマッチ。整理して期待値:
    // - 横: (1,1)=3, (1,2)=4 → match
    // - 縦 (col=2): 3, 4, 3, 4 → 部分列 (3,4) = 7 が複数。
    //   (0,2)+(1,2) はないので skip (0,2 は null)。
    //   実際は (1,2)..(3,2) = [4,3,4]
    //   - [4] = 4 ×
    //   - [4,3] = 7 → (1,2),(2,2) を追加
    //   - [4,3,4] = 11 break
    //   - [3] = 3 ×
    //   - [3,4] = 7 → (2,2),(3,2) を追加
    //   - [4] = 4 ×
    expect(positions).toEqual([
      { row: 1, col: 1 },
      { row: 1, col: 2 },
      { row: 2, col: 2 },
      { row: 3, col: 2 },
    ])
  })

  it('null セルを跨いでは合計しない', () => {
    const state = makeState(['3.4..'])
    const positions = findClearablePositions(state)
    expect(positions.size).toBe(0)
  })

  it('合計 = 7 の部分列が複数あれば全部追加', () => {
    // 行: 1 2 4 . 1 2 4 → 左の [1,2,4] と右の [1,2,4] が両方マッチ。
    const state = makeState(['124.124'])
    const positions = decodePositions(findClearablePositions(state), state.cols)
    expect(positions).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 0, col: 2 },
      { row: 0, col: 4 },
      { row: 0, col: 5 },
      { row: 0, col: 6 },
    ])
  })
})

describe('findClearGroups (Issue #166 テスト設計 §12)', () => {
  it('SC166-30 (§12): [6,1,6] は中央セルを共有する 2 グループになり、スコア 240 だが totalClears は 3', async () => {
    const state = makeState(['616'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(2)
    // 両グループが中央 (col=1) のキーを共有する。
    expect(groups[0].positions.has(1)).toBe(true)
    expect(groups[1].positions.has(1)).toBe(true)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    // (80+80)×1.5 = 240。消去セルは和集合の 3 個だけ。
    expect(state.score).toBe(240)
    expect(result.totalClears).toBe(3)
  })

  it('SC166-31 (§12): 縦横クロスは交点セルを共有する 2 グループになり、スコア 240 / totalClears 3', async () => {
    // 10 行 × 5 列: 縦 [3,4] が col2 の row8-9、横 [4,3] が row9 の
    // col2-3 で、(9,2) の 4 を共有する。
    const rows = Array.from({ length: 10 }, () => '.....')
    rows[8] = '..3..'
    rows[9] = '..43.'
    const state = makeState(rows)
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(2)
    const crossKey = 9 * state.cols + 2
    expect(groups.every(g => g.positions.has(crossKey))).toBe(true)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(state.score).toBe(240)
    expect(result.totalClears).toBe(3)
  })

  it('SC166-32 (§12): findClearGroups の和集合は findClearablePositions と一致する (共有・クロス両盤面)', () => {
    const boards = [
      makeState(['616']),
      (() => {
        const rows = Array.from({ length: 10 }, () => '.....')
        rows[8] = '..3..'
        rows[9] = '..43.'
        return makeState(rows)
      })(),
    ]
    for (const state of boards) {
      const union = new Set<number>()
      for (const g of findClearGroups(state)) {
        for (const k of g.positions) union.add(k)
      }
      expect(union).toEqual(findClearablePositions(state))
      expect(union.size).toBe(3)
    }
  })

  it('SC166-33 (§12): はみ出し行の 7 は自列の盤面 7 と縦に繋がって 7 連続グループになり、はみ出しセルも消える', async () => {
    const state = makeState(['..7..', '..7..', '.....'])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(1)
    expect(groups[0].isSevenRun).toBe(true)
    expect(groups[0].sevenRunLength).toBe(3)
    expect(groups[0].positions.has(overflowPositionKey(2, -1))).toBe(true)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(state.score).toBe(600)
    expect(result.totalClears).toBe(3)
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('SC166-34 (§12): はみ出しの 7 は横グループを作らない', () => {
    // 盤面 row0 に 7 が 2 つ並んでいても、はみ出しは横セグメントに
    // 参加しないため 7 連続にはならない。
    const state = makeState(['77...', '.....'])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    expect(findClearGroups(state)).toHaveLength(0)
    expect(findClearablePositions(state).size).toBe(0)
  })
})

describe('applyGravity', () => {
  it('空セルの上にあるブロックが下に詰まる', () => {
    const state = makeState(['..1..', '.....', '..2..', '.....'])
    const moved = applyGravity(state)
    expect(moved).toBe(true)
    expect(state.board[3][2]).toBe(2)
    expect(state.board[2][2]).toBe(1)
    expect(state.board[1][2]).toBeNull()
    expect(state.board[0][2]).toBeNull()
  })

  it('何も動かないなら false', () => {
    const state = makeState(['.....', '.....', '.....', '..1..'])
    const moved = applyGravity(state)
    expect(moved).toBe(false)
    expect(state.board[3][2]).toBe(1)
  })

  it('複数列を独立して詰める', () => {
    const state = makeState(['1.2', '...', '..3'])
    const moved = applyGravity(state)
    expect(moved).toBe(true)
    expect(state.board[2][0]).toBe(1)
    expect(state.board[2][1]).toBeNull()
    expect(state.board[2][2]).toBe(3)
    expect(state.board[1][2]).toBe(2)
  })
})

describe('findLandingRow', () => {
  it('列にブロックが無ければ最下段', () => {
    const state = makeState(['.....', '.....', '.....'], {
      fallingBlock: { value: 1, col: 2, row: 0.5, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(2)
  })

  it('直下のブロックの 1 つ上に着地', () => {
    const state = makeState(['.....', '.....', '..2..'], {
      fallingBlock: { value: 1, col: 2, row: 0.5, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(1)
  })

  it('列が満杯なら -1 を返す (はみ出し着地、Issue #71。旧仕様の 0 = 最上段への上書きは廃止)', () => {
    const state = makeState(['..2..', '..3..', '..4..'], {
      fallingBlock: { value: 1, col: 2, row: 0, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(-1)
  })

  it('fallingBlock が null なら null', () => {
    const state = makeState(['.....'])
    expect(findLandingRow(state)).toBeNull()
  })
})

describe('lockFallingBlock', () => {
  it('fallingBlock を board に書き込み null にする', () => {
    const state = makeState(['.....', '.....', '.....'], {
      fallingBlock: { value: 3, col: 2, row: 1.6, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.fallingBlock).toBeNull()
    expect(state.board[2][2]).toBe(3) // Math.round(1.6) = 2
  })

  it('範囲外なら no-op', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 3, col: 99, row: 0, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.fallingBlock).not.toBeNull()
  })
})

describe('clearCells', () => {
  it('指定セルを null にして数を返す', () => {
    const state = makeState(['.34..', '.....'])
    const positions = new Set<number>()
    positions.add(0 * state.cols + 1) // (0,1)
    positions.add(0 * state.cols + 2) // (0,2)
    const cleared = clearCells(state, positions)
    expect(cleared).toBe(2)
    expect(state.board[0][1]).toBeNull()
    expect(state.board[0][2]).toBeNull()
  })

  it('既に null のセルはカウントしない', () => {
    const state = makeState(['.....'])
    const positions = new Set([0])
    expect(clearCells(state, positions)).toBe(0)
  })
})

describe('canMoveFallingTo', () => {
  it('fallingBlock が null なら false', () => {
    const state = makeState(['.....', '.....'])
    expect(canMoveFallingTo(state, 0)).toBe(false)
  })

  it('範囲外 (左) は false', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 3, col: 0, row: 0, velocity: 0 },
    })
    expect(canMoveFallingTo(state, -1)).toBe(false)
  })

  it('範囲外 (右) は false', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 3, col: 4, row: 0, velocity: 0 },
    })
    expect(canMoveFallingTo(state, 5)).toBe(false)
  })

  it('衝突セル無しなら true', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 3, col: 2, row: 0, velocity: 0 },
    })
    expect(canMoveFallingTo(state, 1)).toBe(true)
    expect(canMoveFallingTo(state, 3)).toBe(true)
  })

  it('移動先の現在 row に既存ブロックがあれば false', () => {
    // row=1 で右隣 (col=3) が埋まっている。
    const state = makeState(['.....', '..15.'], {
      fallingBlock: { value: 3, col: 2, row: 1, velocity: 0 },
    })
    expect(canMoveFallingTo(state, 3)).toBe(false)
    // 左 (col=1) は空なので true。
    expect(canMoveFallingTo(state, 1)).toBe(true)
  })

  it('row が浮動小数 (1.4) でも floor/ceil いずれかにブロックがあれば false', () => {
    // row=1 が空、row=2 が埋まっている。row=1.4 なので ceil=2 で衝突判定が動く。
    const state = makeState(['.....', '.....', '..15.'], {
      fallingBlock: { value: 3, col: 2, row: 1.4, velocity: 0 },
    })
    expect(canMoveFallingTo(state, 3)).toBe(false)
  })

  it('newCol が非整数なら false (誤呼び出し防御)', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 3, col: 2, row: 0, velocity: 0 },
    })
    expect(canMoveFallingTo(state, 1.5)).toBe(false)
  })
})

describe('countSevens', () => {
  it('盤面上の 7 を数える', () => {
    const state = makeState(['..7..', '7.7..', '.....'])
    expect(countSevens(state)).toBe(3)
  })

  it('7 がなければ 0', () => {
    const state = makeState(['123', '456'])
    expect(countSevens(state)).toBe(0)
  })
})

/**
 * はみ出しブロック (Issue #71) の盤面ロジック。
 *
 * 満杯列の上に着地したブロックは盤面に入らず `overflowCells` として保持され、
 * 自列の縦セグメントでのみ消去判定に参加し、重力で盤面内へ沈み込む。
 * ここでは着地計算・固定・消去・重力・残 7 計数の各分岐を 1 観点ずつ固定する。
 */
describe('findLandingRow (Issue #71 はみ出し)', () => {
  it('LND-02: 最上ブロックが row=1 の列では landing=0', () => {
    const state = makeState(['.....', '..2..', '.....'], {
      fallingBlock: { value: 1, col: 2, row: -1, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(0)
  })

  it('LND-04: falling の col が盤面範囲外なら null', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 1, col: 99, row: 0, velocity: 0 },
    })
    expect(findLandingRow(state)).toBeNull()
  })
})

describe('findLandingRow (Issue #149 横穴)', () => {
  // col2: row1 = 張り出し、row2..3 = 空洞、row4 = 空洞の床 (5 行盤面)。
  const cavityRows = ['.....', '..1..', '.....', '.....', '..2..']

  it('LND-149-01: 空洞内に居るピースは張り出しを無視し、空洞の床の 1 つ上に着地する', () => {
    const state = makeState(cavityRows, {
      fallingBlock: { value: 3, col: 2, row: 2.5, velocity: 0 },
    })
    // 旧仕様 (列の最上セル基準) では 0 が返り、row >= 0 で最上部へ
    // ワープ着地していた。正しくは床 (row4) の 1 つ上 = 3。
    expect(findLandingRow(state)).toBe(3)
  })

  it('LND-149-02: 張り出しより上に居るピースは従来通り張り出しの 1 つ上に着地する', () => {
    const state = makeState(cavityRows, {
      fallingBlock: { value: 3, col: 2, row: -1, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(0)
  })

  it('LND-149-03: 空洞の下に床が無ければ盤面の底に着地する', () => {
    const state = makeState(['.....', '..1..', '.....', '.....', '.....'], {
      fallingBlock: { value: 3, col: 2, row: 2.5, velocity: 0 },
    })
    expect(findLandingRow(state)).toBe(4)
  })
})

describe('findLandingRow (Issue #149 フォローアップ)', () => {
  // col2: row4 = 張り出し、row5..7 = 空洞、row8 = 空洞の床、row9 = 支え。
  const fracRows = [
    '.....',
    '.....',
    '.....',
    '.....',
    '..1..',
    '.....',
    '.....',
    '.....',
    '..2..',
    '..4..',
  ]

  it('LND-149-04 (FRAC-NEAR-FLOOR): 床の直上に小数行で居るピースはめり込み扱いされず、床の 1 つ上に着地する', () => {
    // 最下セルの floor 行は 7 で床 (row8) はその ceil 行にあるだけなので、
    // めり込み防御分岐ではなく通常走査になり、着地行は 7。
    for (const row of [7.1, 7.5, 7.9]) {
      const state = makeState(fracRows, {
        fallingBlock: { value: 3, col: 2, row, velocity: 0 },
      })
      expect(findLandingRow(state)).toBe(7)
    }
  })

  it('LND-149-05 (EMB-MIXED-MULTI): めり込み列のフォールバックと通常列の走査は列ごとに独立に効く', () => {
    // 横ドミノ (アンカー col1 row6、セル (1,6) (2,6))。
    // col1: row6 に固定セルが重なる (めり込み) + スタック最上部 row3
    //   → フォールバック候補 = 3 - 1 = 2。
    // col2: 張り出し row4、床 row9 の素直な空洞列
    //   → 通常走査候補 = 9 - 1 = 8。
    // 全体は min(2, 8) = 2 (フォールバックは列単位)。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.1...',
        '..2..',
        '.....',
        '.4...',
        '.....',
        '.....',
        '..5..',
      ],
      {
        fallingBlock: {
          value: 3,
          col: 1,
          row: 6,
          velocity: 0,
          cells: [
            { value: 3, dCol: 0, dRow: 0 },
            { value: 3, dCol: 1, dRow: 0 },
          ],
        },
      }
    )
    expect(findLandingRow(state)).toBe(2)

    // 対照: col2 だけの 1 セルピース (同じ row6) はめり込んでおらず、
    // 通常走査で空洞の床の 1 つ上 = 8 になる。
    const single = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.1...',
        '..2..',
        '.....',
        '.4...',
        '.....',
        '.....',
        '..5..',
      ],
      { fallingBlock: { value: 3, col: 2, row: 6, velocity: 0 } }
    )
    expect(findLandingRow(single)).toBe(8)
  })

  it('LND-149-06 (CODEC-EMBEDDED): codec はめり込み局面を受け入れ、着地計算は最上部フォールバックになる', () => {
    // fallingBlock (単セル col2 row6) が固定セル (6,2) と重なる局面。
    // codec は重なりを検証しないためデコードは成功し (outcome a)、
    // findLandingRow は col2 のめり込み防御分岐で最上セル (張り出し
    // row4) を障害物とするため着地行は 3 (<= 6、空洞の床基準の 8 ではない)。
    const state = createInitialGameState()
    state.board[4][2] = 1
    state.board[6][2] = 4
    state.board[9][2] = 2
    state.fallingBlock = { value: 3, col: 2, row: 6, velocity: 0 }

    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored?.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: 6,
      velocity: 0,
    })
    expect(findLandingRow(restored as GameState)).toBe(3)
  })

  it('LND-149-07 (DOM-CAVITY-ONE-COL): ドミノは空洞列ではなく隣列のスタックに乗って着地する', () => {
    // col1: rows8-9 にスタック。col2: 張り出し row4、床 row9 のみで
    // rows5-8 は空。ドミノが anchor col1 row7 まで来た局面では
    // col1 候補 = 7、col2 候補 = 8 なので着地行は 7。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '..1..',
        '.....',
        '.....',
        '.....',
        '.2...',
        '.45..',
      ],
      {
        fallingBlock: {
          value: 3,
          col: 1,
          row: 7,
          velocity: 0,
          cells: [
            { value: 3, dCol: 0, dRow: 0 },
            { value: 3, dCol: 1, dRow: 0 },
          ],
        },
      }
    )
    expect(findLandingRow(state)).toBe(7)
    lockFallingBlock(state)
    expect(state.board[7][1]).toBe(3)
    expect(state.board[7][2]).toBe(3)
    // col2 のセルは床 (row9) ではなく row7 に乗り、row8 は空のまま。
    expect(state.board[8][2]).toBeNull()
  })

  it('LND-149-08 (L-STEP-FLOORS): 段違いの床では浅い側の列が着地行を決める', () => {
    // 天井 (2,4) (3,4)。col2 は天井の下に床 row9 のみ、col3 は
    // rows7-9 が埋まっている。L (スポーン向き) が anchor col2 row5 に
    // 滑り込んだ局面: col2 候補 = 9 - 1 - 1 = 7、col3 候補 = 7 - 1 - 1
    // = 5 なので着地アンカーは 5。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '..11.',
        '.....',
        '.....',
        '...2.',
        '...4.',
        '..56.',
      ],
      {
        fallingBlock: {
          value: 3,
          col: 2,
          row: 5,
          velocity: 0,
          cells: [
            { value: 3, dCol: 0, dRow: 0 },
            { value: 3, dCol: 0, dRow: 1 },
            { value: 3, dCol: 1, dRow: 1 },
          ],
        },
      }
    )
    expect(findLandingRow(state)).toBe(5)
    lockFallingBlock(state)
    expect(state.board[5][2]).toBe(3)
    expect(state.board[6][2]).toBe(3)
    expect(state.board[6][3]).toBe(3)
    // col2 の深い空洞 (rows7-8) には落ちない。
    expect(state.board[7][2]).toBeNull()
    expect(state.board[8][2]).toBeNull()
  })

  it('LND-149-09 (DOUBLE-DECKER): 二段空洞では下段の空洞の床に着地する', () => {
    // col2: rows3, 6, 9 のみ (上段空洞 rows4-5、下段空洞 rows7-8)。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '..1..',
        '.....',
        '.....',
        '..2..',
        '.....',
        '.....',
        '..4..',
      ],
      { fallingBlock: { value: 3, col: 1, row: 7, velocity: 0 } }
    )
    // 隣列 col1 の row7 から col2 への横移動は許可される。
    expect(canMoveFallingTo(state, 2)).toBe(true)
    // 滑り込んだ後は上段空洞ではなく下段空洞の床 (row9) の 1 つ上。
    if (state.fallingBlock) state.fallingBlock.col = 2
    expect(findLandingRow(state)).toBe(8)
  })

  it('LND-149-10 (BOTTOM-BOUNDARIES a): 床が最下段なら横入りピースはその 1 つ上に着地する', () => {
    // col2: 張り出し row6、床セル row9、rows7-8 は空。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..1..',
        '.....',
        '.....',
        '..2..',
      ],
      { fallingBlock: { value: 3, col: 2, row: 7, velocity: 0 } }
    )
    expect(findLandingRow(state)).toBe(8)
  })

  it('LND-149-11 (BOTTOM-BOUNDARIES b): 下に何も無ければ盤面の底 (最下段) に着地する', () => {
    // col2: 張り出し row6 のみ、下は全て空。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..1..',
        '.....',
        '.....',
        '.....',
      ],
      { fallingBlock: { value: 3, col: 2, row: 7, velocity: 0 } }
    )
    expect(findLandingRow(state)).toBe(9)
  })

  it('LND-149-12 (PARTIAL-DESCENT-ENTRY): 張り出しの高さでは横移動が拒否され、空洞に入って初めて許可される', () => {
    // col2: 張り出し row5、空洞 rows6-8、床 row9。col1 のピースが
    // 右へ入れるのは、張り出しと重なる行範囲を抜けた row6.0 から。
    const state = makeState(
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..1..',
        '.....',
        '.....',
        '.....',
        '..2..',
      ],
      { fallingBlock: { value: 3, col: 1, row: 4.5, velocity: 0 } }
    )
    const falling = state.fallingBlock
    if (!falling) throw new Error('fallingBlock が必要')
    for (const row of [4.5, 5.0, 5.5]) {
      falling.row = row
      expect(canMoveFallingTo(state, 2)).toBe(false)
    }
    falling.row = 6.0
    expect(canMoveFallingTo(state, 2)).toBe(true)
  })
})

describe('lockFallingBlock (Issue #71 はみ出し固定)', () => {
  it('LCK-01: row=-1・はみ出し無し → overflowCells に固定され falling は null、盤面は不変', () => {
    const state = makeState(['..6..', '..6..'], {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowCells).toEqual([{ value: 2, col: 2, row: -1 }])
    expect(state.fallingBlock).toBeNull()
    expect(state.board[0][2]).toBe(6)
    expect(state.board[1][2]).toBe(6)
  })

  it('LCK-02: row=-1・別列にはみ出し有り → 両方のはみ出しが保持され falling は null (Issue #110 で複数化)', () => {
    const state = makeState(['..6..', '..6..'], {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0 },
    })
    state.overflowCells = [{ value: 5, col: 0, row: -1 }]
    lockFallingBlock(state)
    expect(state.overflowCells).toEqual([
      { value: 5, col: 0, row: -1 },
      { value: 2, col: 2, row: -1 },
    ])
    expect(state.fallingBlock).toBeNull()
    expect(state.board[0][2]).toBe(6)
  })

  it('LCK-03: 占有セルへの lock は no-op で上書きせず、falling は残る (#70 回帰防止)', () => {
    const state = makeState(['.....', '..5..'], {
      fallingBlock: { value: 3, col: 2, row: 1, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.board[1][2]).toBe(5)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('LCK-04a: row=-1.5 は Math.round で -1 になり、はみ出しとして固定される', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 4, col: 1, row: -1.5, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowCells).toEqual([{ value: 4, col: 1, row: -1 }])
    expect(state.fallingBlock).toBeNull()
  })

  it('LCK-04b: row=-1.51 は Math.round で -2 になり、row -2 のはみ出しとして固定される (Issue #110)', () => {
    // Issue #110: 多セルピースでは盤面より 2 段以上上にはみ出すセルが
    // ありうるため、row -2 もはみ出しとして固定する (旧仕様では no-op)。
    const state = makeState(['.....'], {
      fallingBlock: { value: 4, col: 1, row: -1.51, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowCells).toEqual([{ value: 4, col: 1, row: -2 }])
    expect(state.fallingBlock).toBeNull()
  })

  it('LCK-05: row=-0.5 は Math.round で 0 になり通常セルへ固定され、はみ出しにならない', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 4, col: 1, row: -0.5, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.board[0][1]).toBe(4)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.fallingBlock).toBeNull()
  })

  it('LCK-06a: row=rows は範囲外で no-op (例外・警告なし)', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 3, col: 2, row: 2, velocity: 0 },
    })
    expect(() => lockFallingBlock(state)).not.toThrow()
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board.flat().every(c => c === null)).toBe(true)
  })

  it('LCK-06b: col=-1 は範囲外で no-op (例外・警告なし)', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 3, col: -1, row: 0, velocity: 0 },
    })
    expect(() => lockFallingBlock(state)).not.toThrow()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('LCK-06c: col=cols は範囲外で no-op (例外・警告なし)', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 3, col: 5, row: 0, velocity: 0 },
    })
    expect(() => lockFallingBlock(state)).not.toThrow()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('LCK-07: fallingBlock=null の lock は no-op', () => {
    const state = makeState(['..1..'])
    const snapshot = JSON.parse(JSON.stringify(state))
    lockFallingBlock(state)
    expect(state).toEqual(snapshot)
  })
})

describe('findClearablePositions (Issue #71 はみ出しの参加範囲)', () => {
  it('CLR-01: はみ出し 2 + row0 の 5 = 7 で両方消え、キーにはみ出しキー (overflowPositionKey) を含む', () => {
    const state = makeState(['.5...', '.....', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const positions = findClearablePositions(state)
    expect(positions).toEqual(new Set([overflowPositionKey(1, -1), 0 * 5 + 1]))
  })

  it('CLR-02: はみ出し 2 + row0 の 4 = 6 では消えない', () => {
    const state = makeState(['.4...', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-03: はみ出し 2 + row0 の 6 = 8 ではその部分列は消えない', () => {
    const state = makeState(['.6...', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-04: はみ出し 7 単独では消えない', () => {
    const state = makeState(['.....', '.....'])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-05: はみ出し 7 + row0 の 7 の 2 連続では消えない', () => {
    const state = makeState(['..7..', '.....'])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-06: はみ出し 7 + row0 の 7 + row1 の 7 の 3 連続で 3 個全て消える', () => {
    const state = makeState(['..7..', '..7..', '.....'])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    const positions = findClearablePositions(state)
    expect(positions).toEqual(
      new Set([overflowPositionKey(2, -1), 0 * 5 + 2, 1 * 5 + 2])
    )
  })

  it('CLR-07: はみ出しは他列の縦セグメントには参加しない', () => {
    // はみ出し (col=0, 2) と col=1 の row0=5 が列を跨いで合算されれば
    // 2+5=7 になるが、列が違うので消えない。
    const state = makeState(['.5...', '.....'])
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-08: はみ出しは横セグメントには参加しない', () => {
    // はみ出し (col=2, 3) が row0 の横セグメントに混ざれば col0 の 4 と
    // 4+3=7 になり得るが、横方向には参加しないので消えない。
    const state = makeState(['4....', '.....'])
    state.overflowCells = [{ value: 3, col: 2, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-09: はみ出しと row0 の間に空セルがあるとセグメントが切れて消えない', () => {
    const state = makeState(['.....', '..5..', '.....'])
    state.overflowCells = [{ value: 2, col: 2, row: -1 }]
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-10: はみ出しを含まない下位部分列だけが消え、はみ出しは集合に入らない', () => {
    // col=2 の縦セグメントは [2(はみ出し), 6, 1]。6+1=7 の部分列だけが
    // 消え、2+6=8 なので、はみ出しは消去対象にならない。
    const state = makeState(['..6..', '..1..', '.....'])
    state.overflowCells = [{ value: 2, col: 2, row: -1 }]
    const positions = findClearablePositions(state)
    expect(positions).toEqual(new Set([0 * 5 + 2, 1 * 5 + 2]))
    expect(positions.has(overflowPositionKey(2, -1))).toBe(false)
  })

  it('CLR-11: findClearablePositions は純粋 (2 回呼んでも同一結果で state は無変更)', () => {
    const state = makeState(['.5...', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const snapshot = JSON.parse(JSON.stringify(state))
    const first = findClearablePositions(state)
    const second = findClearablePositions(state)
    expect(second).toEqual(first)
    expect(state).toEqual(snapshot)
  })
})

describe('clearCells (Issue #71 はみ出しキー)', () => {
  it('CLR-12: はみ出しキーを渡すとはみ出しが消え、戻り値に +1 される', () => {
    const state = makeState(['.3...'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const positions = new Set([overflowPositionKey(1, -1), 0 * 5 + 1])
    const cleared = clearCells(state, positions)
    expect(cleared).toBe(2)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBeNull()
  })

  it('CLR-13: はみ出しが無い状態ではみ出しキーを渡しても戻り値 0 で例外なし', () => {
    const state = makeState(['.....'])
    expect(clearCells(state, new Set([overflowPositionKey(0, -1)]))).toBe(0)
    expect(state.overflowCells ?? []).toEqual([])
  })
})

describe('countSevens (Issue #71 はみ出し計数)', () => {
  it('CLR-14a: はみ出しの 7 も数える', () => {
    const state = makeState(['..7..'])
    state.overflowCells = [{ value: 7, col: 0, row: -1 }]
    expect(countSevens(state)).toBe(2)
  })

  it('CLR-14b: はみ出しが 7 でなければ数えない', () => {
    const state = makeState(['..7..'])
    state.overflowCells = [{ value: 6, col: 0, row: -1 }]
    expect(countSevens(state)).toBe(1)
  })

  it('CLR-14c: overflowCells 欠落・空でも従来通り盤面だけを数える', () => {
    const missing = makeState(['..7..'])
    expect(countSevens(missing)).toBe(1)
    const nulled = makeState(['..7..'])
    nulled.overflowCells = []
    expect(countSevens(nulled)).toBe(1)
  })
})

describe('applyGravity (Issue #71 はみ出しの沈み込み)', () => {
  it('GRV-01: 満杯列 + はみ出しでは不変で false', () => {
    const state = makeState(['.6.', '.6.', '.6.'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const snapshot = JSON.parse(JSON.stringify(state.board))
    expect(applyGravity(state)).toBe(false)
    expect(state.board).toEqual(snapshot)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('GRV-02: 自列に空き 1 つ → はみ出しが row0 へ沈み overflowCells が空・true', () => {
    const state = makeState(['...', '.5.', '.6.'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(2)
    expect(state.board[1][1]).toBe(5)
    expect(state.board[2][1]).toBe(6)
  })

  it('GRV-03: 自列に空き 2 つ → 上下順序を保って収まる', () => {
    const state = makeState(['...', '...', '.5.', '.6.'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBeNull()
    expect(state.board[1][1]).toBe(2)
    expect(state.board[2][1]).toBe(5)
    expect(state.board[3][1]).toBe(6)
  })

  it('GRV-04: 他列だけ空き → はみ出しは残留し、他列だけ詰まる', () => {
    const state = makeState(['63.', '6..', '644'])
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    // col=0 は満杯のまま不変。
    expect(state.board[0][0]).toBe(6)
    expect(state.board[1][0]).toBe(6)
    expect(state.board[2][0]).toBe(6)
    // col=1 は下に詰まる (3 が row1 へ沈み、4 は row2 のまま)。
    expect(state.board[0][1]).toBeNull()
    expect(state.board[1][1]).toBe(3)
    expect(state.board[2][1]).toBe(4)
    // col=2 は既に詰まっているので不変。
    expect(state.board[2][2]).toBe(4)
  })

  it('GRV-05: はみ出し列が空列 (不整合状態) → 最下段へ沈んで解消し、例外なし', () => {
    const state = makeState(['...', '...', '...'])
    state.overflowCells = [{ value: 4, col: 2, row: -1 }]
    expect(() => applyGravity(state)).not.toThrow()
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[2][2]).toBe(4)
  })

  it('GRV-06: applyGravity を 2 回連続で呼ぶと 2 回目は不変 (冪等)', () => {
    const state = makeState(['...', '.5.', '.6.'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(applyGravity(state)).toBe(true)
    const snapshot = JSON.parse(JSON.stringify(state))
    expect(applyGravity(state)).toBe(false)
    expect(state).toEqual(snapshot)
  })
})

describe('overflowCells の undefined / 空配列同値性 (Issue #71 / #110)', () => {
  it('REG-01: overflowCells: undefined と空配列の両与え方で findClearablePositions / applyGravity / countSevens の結果が同一', () => {
    const withUndefined = makeState(['.5...', '.....', '..7..'])
    const withNull = makeState(['.5...', '.....', '..7..'])
    withNull.overflowCells = []

    expect(findClearablePositions(withNull)).toEqual(
      findClearablePositions(withUndefined)
    )
    expect(countSevens(withNull)).toBe(countSevens(withUndefined))
    expect(applyGravity(withNull)).toBe(applyGravity(withUndefined))
    expect(withNull.board).toEqual(withUndefined.board)
    expect(withNull.overflowCells ?? []).toEqual(
      withUndefined.overflowCells ?? []
    )
  })
})

/**
 * 段階重力 (Issue #107)。
 *
 * `applyGravityStep` は各ブロックを最終位置 (`applyGravity` の下詰め配置)
 * に向けて最大 1 セルだけ進める。繰り返し呼ぶと `applyGravity` 1 回と
 * 完全に同じ最終盤面に収束し、収束後は false を返して何も変えない。
 * はみ出しブロックは拡張座標 (pos 0 = はみ出し位置) で参加し、
 * 1 ステップごとに 1 セルずつ沈む。
 */
describe('applyGravityStep (Issue #107)', () => {
  /** 盤面を文字列行の配列に戻す (makeState の逆変換、アサート用)。 */
  function toRows(state: GameState): string[] {
    return state.board.map(row =>
      row.map(c => (c === null ? '.' : String(c))).join('')
    )
  }

  /** 盤面 + はみ出しの値の多重集合 (ソート済み)。保存則の検証用。 */
  function valuesOf(state: GameState): number[] {
    const values: number[] = []
    for (const row of state.board) {
      for (const cell of row) if (cell !== null) values.push(cell)
    }
    for (const o of state.overflowCells ?? []) values.push(o.value)
    return values.sort()
  }

  /** false になるまでステップを繰り返し、true を返した回数を返す。 */
  function converge(state: GameState): number {
    let steps = 0
    while (applyGravityStep(state)) steps++
    return steps
  }

  /** applyGravity を 1 回適用したクローン (収束先の期待値)。 */
  function gravityResult(
    rows: string[],
    overflow?: { value: BlockValue; col: number }
  ): GameState {
    const state = makeState(rows)
    if (overflow) state.overflowCells = [{ ...overflow, row: -1 }]
    applyGravity(state)
    return state
  }

  it('GRVS-01: 1 ステップでは落下距離 3 のブロックが 1 セルだけ落ちる', () => {
    const state = makeState(['..1..', '.....', '.....', '.....'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['.....', '..1..', '.....', '.....'])
  })

  it('GRVS-02: 床に着いたブロックは最初の呼び出しから false で盤面不変', () => {
    const state = makeState(['.....', '.....', '.....', '..1..'])
    const before = toRows(state)
    expect(applyGravityStep(state)).toBe(false)
    expect(toRows(state)).toEqual(before)
  })

  it('GRVS-03: 空盤面では false で不変、例外なし', () => {
    const state = makeState(['.....', '.....', '.....'])
    expect(() => {
      expect(applyGravityStep(state)).toBe(false)
    }).not.toThrow()
    expect(toRows(state)).toEqual(['.....', '.....', '.....'])
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('GRVS-04: 各ブロックは最大 1 セルだけ進み、順序を保ち、目標位置のブロックは動かない', () => {
    // col0 / col2: 値 3 つが不等間隔 (gap 1, 1)。col1: 最下段の 6 のみ (目標位置)。
    const state = makeState(['1.4', '...', '2.5', '...', '367'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['...', '1.4', '...', '2.5', '367'])
    // 列内の上下順序はステップ前と同一。
    const columnValues = (s: GameState, col: number) =>
      s.board.map(r => r[col]).filter(c => c !== null)
    expect(columnValues(state, 0)).toEqual([1, 2, 3])
    expect(columnValues(state, 2)).toEqual([4, 5, 7])
  })

  it('GRVS-05: 下のブロック (距離 1) は最終行で止まり、上のブロック (距離 4) は追い越さず進み続ける', () => {
    const state = makeState(['1', '.', '.', '.', '2', '.'])
    // ステップ 1: 2 は最終行 (row5) へ、1 は row1 へ。
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['.', '1', '.', '.', '.', '2'])
    // ステップ 2 以降: 2 は最終行に留まり、1 だけが 1 セルずつ近づく。
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['.', '.', '1', '.', '.', '2'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['.', '.', '.', '1', '.', '2'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['.', '.', '.', '.', '1', '2'])
    expect(applyGravityStep(state)).toBe(false)
  })

  it('GRVS-06: 複数列が 1 ステップで独立に進む (距離大 / 静止 / 距離 1)', () => {
    // col0: 距離 3、col1: 最下段で静止、col2: 距離 1。
    const state = makeState(['1..', '...', '..3', '.2.'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['...', '1..', '...', '.23'])
  })

  it('GRVS-07: 繰り返しステップの収束先は applyGravity 1 回と一致する (疎な列・混合 gap)', () => {
    const rows = ['1', '.', '2', '.', '.', '3']
    const stepped = makeState(rows)
    converge(stepped)
    const instant = gravityResult(rows)
    expect(toRows(stepped)).toEqual(toRows(instant))
    expect(toRows(stepped)).toEqual(['.', '.', '.', '1', '2', '3'])
    expect(stepped.overflowCells ?? []).toEqual(instant.overflowCells ?? [])
  })

  it('GRVS-08: 満杯・静止盤面ではステップも applyGravity も no-op で一致する', () => {
    const rows = ['123', '456']
    const stepped = makeState(rows)
    expect(applyGravityStep(stepped)).toBe(false)
    const instant = gravityResult(rows)
    expect(toRows(stepped)).toEqual(toRows(instant))
    expect(toRows(stepped)).toEqual(rows)
  })

  it('GRVS-09: 空盤面では収束してもブロックが出現しない', () => {
    const rows = ['...', '...', '...']
    const stepped = makeState(rows)
    expect(converge(stepped)).toBe(0)
    expect(toRows(stepped)).toEqual(toRows(gravityResult(rows)))
    expect(valuesOf(stepped)).toEqual([])
  })

  it('GRVS-10: ステップ回数は最大落下距離と一致する (距離 1 と 3 で 3 回)', () => {
    const state = makeState(['1..', '...', '..2', '...'])
    expect(applyGravityStep(state)).toBe(true)
    expect(applyGravityStep(state)).toBe(true)
    expect(applyGravityStep(state)).toBe(true)
    expect(applyGravityStep(state)).toBe(false)
    expect(toRows(state)).toEqual(['...', '...', '...', '1.2'])
  })

  it('GRVS-11: 収束後の追加呼び出しは false で、状態はスナップショットと完全一致する (冪等)', () => {
    const state = makeState(['1', '.', '2', '.', '.', '3'])
    converge(state)
    const snapshot = JSON.parse(JSON.stringify(state))
    expect(applyGravityStep(state)).toBe(false)
    expect(applyGravityStep(state)).toBe(false)
    expect(state).toEqual(snapshot)
  })

  it('GRVS-12: 静止列と落下列が混在すると true を返し、静止列は不変で、最後は false になる', () => {
    // col1 は最下段の 5 のみで静止。col0 / col2 は落下中。
    const state = makeState(['1.2', '...', '...', '354'])
    expect(applyGravityStep(state)).toBe(true)
    expect(toRows(state)).toEqual(['...', '1.2', '...', '354'])
    // col1 は収束までずっと不変。
    expect(state.board.map(r => r[1])).toEqual([null, null, null, 5])
    converge(state)
    expect(state.board.map(r => r[1])).toEqual([null, null, null, 5])
    expect(applyGravityStep(state)).toBe(false)
  })

  it('GRVS-13: 途中ステップごとに値の多重集合 (盤面 + はみ出し) が保存される', () => {
    const state = makeState(['1.2', '...', '3..', '...'])
    state.overflowCells = [{ value: 6, col: 0, row: -1 }]
    const initial = valuesOf(state)
    expect(initial).toEqual([1, 2, 3, 6])
    let guard = 0
    while (applyGravityStep(state)) {
      expect(valuesOf(state)).toEqual(initial)
      if (++guard > 20) throw new Error('収束しない')
    }
    expect(valuesOf(state)).toEqual(initial)
  })

  it('GRVS-14: 空き 1 つのはみ出しはステップ 1 で row0 へ入り、収束先は applyGravity と一致する', () => {
    const rows = ['...', '.5.', '.6.']
    const state = makeState(rows)
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(2)
    converge(state)
    const instant = gravityResult(rows, { value: 2, col: 1 })
    expect(toRows(state)).toEqual(toRows(instant))
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('GRVS-15: 空き 2 つ以上のはみ出しはステップ 1 で盤面に入り、以後 1 セルずつ沈む', () => {
    const rows = ['...', '...', '.5.', '.6.']
    const state = makeState(rows)
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const initial = valuesOf(state)
    // ステップ 1: はみ出しが row0 へ入る。
    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(2)
    expect(valuesOf(state)).toEqual(initial)
    // ステップ 2: ちょうど 1 セルだけ沈む。
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[0][1]).toBeNull()
    expect(state.board[1][1]).toBe(2)
    expect(valuesOf(state)).toEqual(initial)
    // 収束先は applyGravity 1 回と一致する。
    converge(state)
    expect(toRows(state)).toEqual(
      toRows(gravityResult(rows, { value: 2, col: 1 }))
    )
    expect(toRows(state)).toEqual(['...', '.2.', '.5.', '.6.'])
  })

  it('GRVS-16: 空列の上のはみ出しは rows 回のステップで最下段まで沈む', () => {
    const state = makeState(['.', '.', '.'])
    state.overflowCells = [{ value: 4, col: 0, row: -1 }]
    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][0]).toBe(4)
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[1][0]).toBe(4)
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[2][0]).toBe(4)
    expect(applyGravityStep(state)).toBe(false)
  })

  it('GRVS-17: 満杯列の上のはみ出しは全ステップ false で盤面・はみ出しとも不変', () => {
    const state = makeState(['6', '6', '6'])
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    for (let i = 0; i < 3; i++) {
      expect(applyGravityStep(state)).toBe(false)
    }
    expect(toRows(state)).toEqual(['6', '6', '6'])
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
  })

  it('GRVS-18: 満杯の col0 のはみ出しは不変のまま、空きのある col1 だけが収束する', () => {
    const rows = ['6..', '63.', '6..']
    const state = makeState(rows)
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    // col1 の 3 が落ちるので全体としては true。
    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    expect(state.board.map(r => r[0])).toEqual([6, 6, 6])
    expect(applyGravityStep(state)).toBe(false)
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    const instant = gravityResult(rows, { value: 2, col: 0 })
    expect(toRows(state)).toEqual(toRows(instant))
    expect(instant.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
  })

  it('GRVS-19: はみ出しと gap の下の盤面ブロックが一緒に 1 セルずつ進み、順序を保つ', () => {
    const state = makeState(['...', '.1.', '...', '.2.', '...'])
    state.overflowCells = [{ value: 6, col: 1, row: -1 }]
    expect(applyGravityStep(state)).toBe(true)
    // はみ出し 6 は row0 へ、1 は row1→row2、2 は row3→row4。
    expect(toRows(state)).toEqual(['.6.', '...', '.1.', '...', '.2.'])
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('GRVS-20: fallingBlock / score / chainCount / status には副作用がなく、overflowCells の undefined / 空配列は同値', () => {
    const state = makeState(['..1..', '.....', '.....'], {
      fallingBlock: { value: 3, col: 0, row: 0.5, velocity: 1.5 },
    })
    state.score = 123
    state.chainCount = 4
    state.status = 'paused'
    converge(state)
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 0,
      row: 0.5,
      velocity: 1.5,
    })
    expect(state.score).toBe(123)
    expect(state.chainCount).toBe(4)
    expect(state.status).toBe('paused')

    // REG-01 と同じ流儀: overflowCells 未設定と空配列で結果が同一。
    const withUndefined = makeState(['..1..', '.....'])
    const withNull = makeState(['..1..', '.....'])
    withNull.overflowCells = []
    const returnsUndefined: boolean[] = []
    const returnsNull: boolean[] = []
    let moved = true
    while (moved) {
      moved = applyGravityStep(withUndefined)
      returnsUndefined.push(moved)
    }
    moved = true
    while (moved) {
      moved = applyGravityStep(withNull)
      returnsNull.push(moved)
    }
    expect(returnsNull).toEqual(returnsUndefined)
    expect(toRows(withNull)).toEqual(toRows(withUndefined))
    expect(withNull.overflowCells ?? []).toEqual(
      withUndefined.overflowCells ?? []
    )
  })
})

/**
 * 多セルピースの盤面ロジック (Issue #110)。
 *
 * 着地・固定・横移動・消去・重力・はみ出しキーを、複数セルを持つ
 * ピース / 同列複数はみ出しの局面で固定する。盤面は 5×10 の文字列で
 * 構築する (makeState の行数が rows になる)。
 */
describe('多セルピースの着地と固定 (Issue #110)', () => {
  const empty10 = (): string[] => Array.from({ length: 10 }, () => '.....')

  it('LND-M1: 高さの違う 2 列に跨る L は高い方のスタック基準で着地し、全セルが固定される', () => {
    const rows = empty10()
    // col2: top row 5、col3: top row 8 (値 6 のスタック)。
    for (let r = 5; r < 10; r++) rows[r] = '..6..'
    rows[8] = '..66.'
    rows[9] = '..66.'
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ]
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: 0, velocity: 0, cells },
    })
    // col2 の寄与: 5-1-1=3、col3 の寄与: 8-1-1=6 → 最小の 3。
    expect(findLandingRow(state)).toBe(3)
    state.fallingBlock!.row = 3
    lockFallingBlock(state)
    expect(state.board[3][2]).toBe(2)
    expect(state.board[4][2]).toBe(3)
    expect(state.board[4][3]).toBe(4)
    expect(state.fallingBlock).toBeNull()
    // 既存 7 セル + ピース 3 セル = 10 セルが盤面にある。
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(10)
  })

  it('LND-M2: 満杯列への縦ドミノ着地は landing=-2 で、2 セルともはみ出しに固定される', () => {
    const rows = Array.from({ length: 10 }, () => '..6..')
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ]
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: 0, velocity: 0, cells },
    })
    const boardBefore = JSON.stringify(state.board)
    // 満杯列の寄与: 0-1-1 = -2。
    expect(findLandingRow(state)).toBe(-2)
    state.fallingBlock!.row = -2
    lockFallingBlock(state)
    // locked 順 (セル配列順) に (2,-2) → (2,-1) と積まれる。
    expect(state.overflowCells).toEqual([
      { value: 2, col: 2, row: -2 },
      { value: 3, col: 2, row: -1 },
    ])
    expect(JSON.stringify(state.board)).toBe(boardBefore)
    expect(state.fallingBlock).toBeNull()
  })

  it('LCK-M1: 回転した L の 1 セルだけがはみ出し、残り 2 セルは盤面へ (セル喪失・重複なし)', () => {
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: -1, dRow: 1 },
    ]
    const state = makeState(empty10(), {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0, cells },
    })
    lockFallingBlock(state)
    expect(state.overflowCells).toEqual([{ value: 2, col: 2, row: -1 }])
    expect(state.board[0][2]).toBe(3)
    expect(state.board[0][1]).toBe(4)
    expect(state.fallingBlock).toBeNull()
    const total =
      state.board.flat().filter(c => c !== null).length +
      (state.overflowCells?.length ?? 0)
    expect(total).toBe(3)
  })

  it('LCK-M2: 固定先のはみ出しが既にあるセルがあると、全体が no-op で falling が残る (PR #127 レビュー)', () => {
    // 旧期待は「重なるセルだけスキップして他セルは固定される」部分固定
    // だったが、固定できなかったセルの値が黙って失われるため、全セル
    // 事前検証で 1 セルでも固定できなければ何も置かない意味論に変更した。
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ]
    const state = makeState(empty10(), {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0, cells },
    })
    // アンカーセルの固定先 (2,-1) には既にはみ出しがある。
    state.overflowCells = [{ value: 6, col: 2, row: -1 }]
    const before = JSON.stringify(state)
    lockFallingBlock(state)
    expect(state.fallingBlock).not.toBeNull()
    expect(JSON.stringify(state)).toBe(before)
  })

  it('LCK-M3: 盤面セルの固定先が占有されていると、空いている他セルも固定されず全体が no-op', () => {
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ]
    const rows = empty10()
    rows[1] = '..6..'
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: 0, velocity: 0, cells },
    })
    // 第 2 セルの固定先 (2,1) は占有済み。第 1 / 第 3 セルの固定先は
    // 空いているが、部分固定はしない。
    const before = JSON.stringify(state)
    lockFallingBlock(state)
    expect(state.fallingBlock).not.toBeNull()
    expect(JSON.stringify(state)).toBe(before)
  })

  it('LCK-M2b: 全セルが固定できない場合は falling が残り、盤面・はみ出しはバイト同一', () => {
    const rows = empty10()
    rows[0] = '..66.'
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ]
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0, cells },
    })
    state.overflowCells = [{ value: 6, col: 2, row: -1 }]
    const before = JSON.stringify(state)
    lockFallingBlock(state)
    expect(state.fallingBlock).not.toBeNull()
    expect(JSON.stringify(state)).toBe(before)
  })

  it('MOV-M1: canMoveFallingTo はピースの全セルで壁・固定済みセルとの衝突を見る', () => {
    const domino: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
    ]
    // (4,4) に固定済みセル。col2 のドミノが col3 へ動くと第 2 セルが重なる。
    const rowsA = empty10()
    rowsA[4] = '....6'
    const stateA = makeState(rowsA, {
      fallingBlock: { value: 2, col: 2, row: 4, velocity: 0, cells: domino },
    })
    expect(canMoveFallingTo(stateA, 3)).toBe(false)
    expect(canMoveFallingTo(stateA, 1)).toBe(true)

    // col3 のドミノが col4 へ動くと第 2 セルが右壁の外へ出る。
    const stateB = makeState(empty10(), {
      fallingBlock: { value: 2, col: 3, row: 4, velocity: 0, cells: domino },
    })
    expect(canMoveFallingTo(stateB, 4)).toBe(false)

    // col0 のドミノは左壁の外へ出られない。
    const stateC = makeState(empty10(), {
      fallingBlock: { value: 2, col: 0, row: 4, velocity: 0, cells: domino },
    })
    expect(canMoveFallingTo(stateC, -1)).toBe(false)

    // 幅 3 の straight が col2 → col3 では右端セルが盤外へ出る。
    const straight: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
      { value: 4, dCol: 2, dRow: 0 },
    ]
    const stateD = makeState(empty10(), {
      fallingBlock: {
        value: 2,
        col: 2,
        row: 4,
        velocity: 0,
        cells: straight,
      },
    })
    expect(canMoveFallingTo(stateD, 3)).toBe(false)
    expect(canMoveFallingTo(stateD, 2)).toBe(true)
  })
})

describe('多セルピースの消去判定 (Issue #110)', () => {
  const empty10 = (): string[] => Array.from({ length: 10 }, () => '.....')
  const key = (row: number, col: number): number => row * 5 + col

  it('CLR-M1: L の縦 2 セルが列の既存セルと合計 7 を作り、足セルは消去に含まれない', () => {
    const rows = empty10()
    rows[8] = '..1..'
    rows[9] = '..2..'
    const cells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 2, dCol: 0, dRow: 1 },
      { value: 3, dCol: 1, dRow: 1 },
    ]
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: 6, velocity: 0, cells },
    })
    lockFallingBlock(state)
    // col2 は rows 6..9 が [2, 2, 1, 2] で合計 7。足 (3,7)=3 は対象外。
    const positions = findClearablePositions(state)
    expect(positions).toEqual(
      new Set([key(6, 2), key(7, 2), key(8, 2), key(9, 2)])
    )
    expect(positions.has(key(7, 3))).toBe(false)
  })

  it('CLR-M2: 最下段でドミノが既存 2 セルと横に合計 7 を作る', () => {
    const rows = empty10()
    rows[9] = '12...'
    const cells: PieceCell[] = [
      { value: 3, dCol: 0, dRow: 0 },
      { value: 1, dCol: 1, dRow: 0 },
    ]
    const state = makeState(rows, {
      fallingBlock: { value: 3, col: 2, row: 9, velocity: 0, cells },
    })
    lockFallingBlock(state)
    // row9 は [1, 2, 3, 1] で合計 7 (全体の部分列)。
    expect(findClearablePositions(state)).toEqual(
      new Set([key(9, 0), key(9, 1), key(9, 2), key(9, 3)])
    )
  })

  it('CLR-M3a: 横 straight の 7,7,7 は 3 セル全てが消去対象', () => {
    const state = makeState(['777..'])
    expect(findClearablePositions(state)).toEqual(new Set([0, 1, 2]))
  })

  it('CLR-M3b: ドミノの 7,7 は消去対象にならない', () => {
    const state = makeState(['77...'])
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-M3c: L の全セル 7 でも、一直線の連続区間でなければ消えない', () => {
    // (2,0),(2,1),(3,1) の L。縦の連続は 2 個、横の連続も 2 個までで、
    // 777 ルール (同一セグメントで 3 連続) を満たさない。
    const state = makeState(['..7..', '..77.'])
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-M3d: 縦 straight の 7,7,7 は 3 セル全てが消去対象', () => {
    const state = makeState(['..7..', '..7..', '..7..'])
    expect(findClearablePositions(state)).toEqual(new Set([2, 7, 12]))
  })

  it('CLR-M4: 同列 2 はみ出し + row0 が合計 7 で全て消え、clearCells がはみ出しを空にする', () => {
    const state = makeState(['..2..', '.....'])
    state.overflowCells = [
      { value: 2, col: 2, row: -2 },
      { value: 3, col: 2, row: -1 },
    ]
    // col2 の縦セグメントは [2(行-2), 3(行-1), 2(行0)] で合計 7。
    const positions = findClearablePositions(state)
    expect(positions).toEqual(
      new Set([
        overflowPositionKey(2, -2),
        overflowPositionKey(2, -1),
        key(0, 2),
      ])
    )
    expect(clearCells(state, positions)).toBe(3)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][2]).toBeNull()
  })

  it('CLR-M4b: 同列 2 はみ出し 7,7 + row0 の 7 は 777 ルールで 3 セル全てが対象', () => {
    const state = makeState(['..7..', '.....'])
    state.overflowCells = [
      { value: 7, col: 2, row: -2 },
      { value: 7, col: 2, row: -1 },
    ]
    expect(findClearablePositions(state)).toEqual(
      new Set([
        overflowPositionKey(2, -2),
        overflowPositionKey(2, -1),
        key(0, 2),
      ])
    )
  })
})

describe('同列複数はみ出しの重力 (Issue #110)', () => {
  it('GRV-M1: 2 はみ出しはステップごとに 1 セルずつ沈み、収束先は applyGravity と一致する', () => {
    const rows = Array.from({ length: 10 }, (_, r) =>
      r >= 2 ? '.6...' : '.....'
    )
    const state = makeState(rows)
    state.overflowCells = [
      { value: 2, col: 1, row: -2 },
      { value: 3, col: 1, row: -1 },
    ]
    const gravityClone = JSON.parse(JSON.stringify(state)) as GameState
    applyGravity(gravityClone)

    // 1 ステップ: 下のはみ出し (3) だけが row0 へ入り、上 (2) は row -1 へ。
    expect(applyGravityStep(state)).toBe(true)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(state.board[0][1]).toBe(3)

    // 収束までステップする (有界ループ)。
    for (let i = 0; i < 20 && applyGravityStep(state); i++) {
      // 収束待ち。
    }
    expect(state.board[0][1]).toBe(2)
    expect(state.board[1][1]).toBe(3)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board).toEqual(gravityClone.board)
    expect(state.overflowCells ?? []).toEqual(gravityClone.overflowCells ?? [])
  })

  it('GRV-M2: 空き 1 つの列では下のはみ出しだけが入り、上は row -1 に詰め直される', () => {
    const rows = Array.from({ length: 10 }, (_, r) =>
      r === 0 ? '.....' : '..6..'
    )
    const state = makeState(rows)
    state.overflowCells = [
      { value: 2, col: 2, row: -2 },
      { value: 3, col: 2, row: -1 },
    ]
    expect(applyGravity(state)).toBe(true)
    // row -1 の値 3 が row0 へ。row -2 の値 2 は唯一のはみ出しとして
    // row -1 に詰め直される。
    expect(state.board[0][2]).toBe(3)
    expect(state.overflowCells).toEqual([{ value: 2, col: 2, row: -1 }])
  })

  it('KEY-1: はみ出しキーは負で一意、盤面キーと衝突せず、decode で (col, row) に戻る', () => {
    const cases: [number, number][] = [
      [0, -1],
      [4, -1],
      [2, -2],
      [3, -3],
    ]
    const keys = cases.map(([col, row]) => overflowPositionKey(col, row))
    for (const k of keys) expect(k).toBeLessThan(0)
    expect(new Set(keys).size).toBe(cases.length)
    // 盤面キー (0..49、5×10) とは衝突しない。
    const boardKeys = new Set<number>()
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 5; c++) boardKeys.add(r * 5 + c)
    }
    for (const k of keys) expect(boardKeys.has(k)).toBe(false)
    cases.forEach(([col, row], i) => {
      expect(decodeOverflowPositionKey(keys[i])).toEqual({ col, row })
    })
  })
})

/**
 * ロックしたセルのみの段階重力 (Issue #143)。
 *
 * ロックで連結が解けたピースのセルだけが対象で、対象外のセルは
 * 浮いていても動かない (既存セルの落下順序は runChain の重力が担う)。
 */
describe('applyLockedCellsGravityStep (Issue #143)', () => {
  const empty10 = (): string[] => Array.from({ length: 10 }, () => '.....')

  it('DSG-01: 架かったセルだけが 1 セルずつ落ち、接地したセルと対象外の浮いたセルは動かない', () => {
    const rows = empty10()
    // col2: top row 5、col3: top row 8 (値 6 のスタック)。LND-M1 と同じ局面。
    for (let r = 5; r < 10; r++) rows[r] = '..6..'
    rows[8] = '..66.'
    rows[9] = '..66.'
    const state = makeState(rows, {
      fallingBlock: {
        value: 2,
        col: 2,
        row: 3,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 0, dRow: 1 },
          { value: 4, dCol: 1, dRow: 1 },
        ],
      },
    })
    // 対象外の浮いたセル (col0 の row0)。settle では動かないことの対照。
    state.board[0][0] = 1
    const locked = lockFallingBlock(state)
    expect(locked).toEqual([
      { value: 2, col: 2, row: 3 },
      { value: 3, col: 2, row: 4 },
      { value: 4, col: 3, row: 4 },
    ])

    // 1 ステップ: col2 の 2 セルはスタック (top row 5) に接地済みで
    // 動かず、col3 の 4 だけが 1 セル落ちる (目標はスタック top row 8
    // の上の row 7)。
    expect(applyLockedCellsGravityStep(state, locked!)).toBe(true)
    expect(state.board[3][2]).toBe(2)
    expect(state.board[4][2]).toBe(3)
    expect(state.board[5][3]).toBe(4)
    expect(state.board[0][0]).toBe(1) // 対象外は不動。

    // 収束まで: 4 は (7,3) へ落ち着き、col2 の 2 セルは元の位置のまま。
    for (
      let i = 0;
      i < 20 && applyLockedCellsGravityStep(state, locked!);
      i++
    ) {
      // 収束待ち。
    }
    expect(state.board[3][2]).toBe(2)
    expect(state.board[4][2]).toBe(3)
    expect(state.board[7][3]).toBe(4)
    expect(locked!.map(c => c.row)).toEqual([3, 4, 7])
    // 収束後は冪等 (false で盤面不変)。
    const snapshot = JSON.stringify(state.board)
    expect(applyLockedCellsGravityStep(state, locked!)).toBe(false)
    expect(JSON.stringify(state.board)).toBe(snapshot)
    expect(state.board[0][0]).toBe(1)
  })

  it('DSG-02: 1 セルピースのロックは接地済みで、ステップは即 false (従来通り no-op)', () => {
    const state = makeState(empty10(), {
      fallingBlock: { value: 1, col: 2, row: 9, velocity: 0 },
    })
    const locked = lockFallingBlock(state)
    expect(locked).toEqual([{ value: 1, col: 2, row: 9 }])
    expect(applyLockedCellsGravityStep(state, locked!)).toBe(false)
    expect(state.board[9][2]).toBe(1)
  })

  it('DSG-03: 満杯列へのはみ出しドミノは動かず残り、空きのある列のはみ出しは沈む', () => {
    const rows = Array.from({ length: 10 }, () => '..6..')
    const state = makeState(rows, {
      fallingBlock: {
        value: 2,
        col: 2,
        row: -2,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 0, dRow: 1 },
        ],
      },
    })
    const locked = lockFallingBlock(state)
    // 満杯列の上では支持が row 0 なので目標 = 現在行。動かない。
    expect(applyLockedCellsGravityStep(state, locked!)).toBe(false)
    expect(state.overflowCells).toEqual([
      { value: 2, col: 2, row: -2 },
      { value: 3, col: 2, row: -1 },
    ])

    // 空きのある列: はみ出し 1 セルが盤面内へ 1 セルずつ沈む。
    const state2 = makeState(empty10())
    state2.board[9][1] = 6
    state2.overflowCells = [{ value: 5, col: 1, row: -1 }]
    const cells2 = [{ value: 5 as BlockValue, col: 1, row: -1 }]
    expect(applyLockedCellsGravityStep(state2, cells2)).toBe(true)
    expect(state2.overflowCells ?? []).toEqual([])
    expect(state2.board[0][1]).toBe(5)
    for (
      let i = 0;
      i < 20 && applyLockedCellsGravityStep(state2, cells2);
      i++
    ) {
      // 収束待ち。
    }
    expect(state2.board[8][1]).toBe(5) // (9,1) の 6 の上に接地。
    expect(cells2[0].row).toBe(8)
  })

  it('DSG-04: lock が no-op のとき戻り値は null で、対象なしステップは false', () => {
    const state = makeState(empty10())
    expect(lockFallingBlock(state)).toBeNull()
    expect(applyLockedCellsGravityStep(state, [])).toBe(false)
  })
})

/**
 * applyLockedCellsGravityStep の残り観点 (Issue #143 テスト設計パス)。
 *
 * DSG-01〜04 で固定済みの観点 (L の架かり / 1 セル no-op / はみ出しドミノ /
 * lock no-op の戻り値) は再掲しない。ここでは横ドミノの架かり、接地の
 * 定義、満杯列への 1 セルはみ出し、はみ出しの段階的沈み込み、列ごとの
 * 独立した運命、lock no-op の不変条件、接地セル皆無の防御ケース、
 * applyGravity との収束一致を固定する。
 */
describe('applyLockedCellsGravityStep (Issue #143 追加観点)', () => {
  const empty10 = (): string[] => Array.from({ length: 10 }, () => '.....')

  /** 盤面 + はみ出しの値の多重集合 (ソート済み)。 */
  function valueMultiset(state: GameState): number[] {
    const values: number[] = []
    for (const row of state.board) {
      for (const c of row) if (c !== null) values.push(c)
    }
    for (const o of state.overflowCells ?? []) values.push(o.value)
    return values.sort((a, b) => a - b)
  }

  it('DSG-05 (観点 1b): 空列に架かった横ドミノは、接地側が残り浮いた側だけが床まで落ち、他のセルは一切動かない', () => {
    const rows = empty10()
    for (let r = 5; r < 10; r++) rows[r] = '..6..'
    const state = makeState(rows, {
      fallingBlock: {
        value: 6,
        col: 2,
        row: 4,
        velocity: 0,
        cells: [
          { value: 6, dCol: 0, dRow: 0 },
          { value: 4, dCol: 1, dRow: 0 },
        ],
      },
    })
    // 対象外の浮いたセル (settle では動かないことの対照)。
    state.board[0][0] = 1
    const locked = lockFallingBlock(state)
    expect(locked).toEqual([
      { value: 6, col: 2, row: 4 },
      { value: 4, col: 3, row: 4 },
    ])

    // 1 ステップ: col2 の 6 はスタック (top row 5) に接地済みで動かず、
    // col3 の 4 だけが 1 セル落ちる。
    expect(applyLockedCellsGravityStep(state, locked!)).toBe(true)
    expect(state.board[4][2]).toBe(6)
    expect(state.board[4][3]).toBeNull()
    expect(state.board[5][3]).toBe(4)
    expect(state.board[0][0]).toBe(1)

    // 収束まで: 4 は床 (row 9) へ。接地側と対象外セルは元の位置のまま。
    for (
      let i = 0;
      i < 20 && applyLockedCellsGravityStep(state, locked!);
      i++
    ) {
      // 収束待ち。
    }
    expect(state.board[9][3]).toBe(4)
    expect(state.board[4][2]).toBe(6)
    expect(state.board[0][0]).toBe(1)
    expect(locked!.map(c => c.row)).toEqual([4, 9])
  })

  it('DSG-06 (観点 1c): 接地は同列の支持でのみ決まる — 横隣のセルは接地させず、同列の真下の兄弟セルは支持になる', () => {
    // 横隣: (5,1) に既存セルがあっても、真下が空なら対象セルは落ちる。
    const lateral = makeState(empty10())
    lateral.board[5][1] = 3
    lateral.board[5][2] = 4
    const lateralCells = [{ value: 4 as BlockValue, col: 2, row: 5 }]
    expect(applyLockedCellsGravityStep(lateral, lateralCells)).toBe(true)
    expect(lateral.board[5][2]).toBeNull()
    expect(lateral.board[6][2]).toBe(4)
    expect(lateral.board[5][1]).toBe(3) // 横隣の既存セルは不動。

    // 同列の兄弟: 真下の対象セルが既存ブロックに支えられていれば、
    // 上の対象セルもその兄弟を支持として接地する (連鎖支持)。
    const sibling = makeState(empty10())
    sibling.board[6][2] = 6 // 既存の支持。
    sibling.board[4][2] = 2
    sibling.board[5][2] = 3
    const siblingCells = [
      { value: 2 as BlockValue, col: 2, row: 4 },
      { value: 3 as BlockValue, col: 2, row: 5 },
    ]
    expect(applyLockedCellsGravityStep(sibling, siblingCells)).toBe(false)
    expect(sibling.board[4][2]).toBe(2)
    expect(sibling.board[5][2]).toBe(3)
  })

  it('DSG-07 (観点 4b): 満杯列への 1 セル着地ははみ出し 1 件 (row -1) になり、settle では一切触られない', () => {
    const rows = Array.from({ length: 10 }, () => '..6..')
    const state = makeState(rows, {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0 },
    })
    const locked = lockFallingBlock(state)
    expect(locked).toEqual([{ value: 2, col: 2, row: -1 }])
    expect(state.overflowCells).toEqual([{ value: 2, col: 2, row: -1 }])

    expect(applyLockedCellsGravityStep(state, locked!)).toBe(false)
    expect(state.overflowCells).toEqual([{ value: 2, col: 2, row: -1 }])
    expect(locked![0].row).toBe(-1)
    // 盤面側は満杯列のまま不変。
    expect(state.board.every(r => r[2] === 6)).toBe(true)
  })

  it('DSG-08 (観点 7a): 満杯列のはみ出しは他列の settle 中も落下せず、順序と行が保持される', () => {
    const rows = Array.from({ length: 10 }, () => '6....')
    const state = makeState(rows)
    state.overflowCells = [
      { value: 2, col: 0, row: -2 },
      { value: 3, col: 0, row: -1 },
    ]
    // 他列 (col3) の対象セルは空列の上 (row 2) に浮いている。
    state.board[2][3] = 4
    const cells = [{ value: 4 as BlockValue, col: 3, row: 2 }]

    expect(applyLockedCellsGravityStep(state, cells)).toBe(true)
    // 1 ステップ後もはみ出しは同一内容・同一順序。
    expect(state.overflowCells).toEqual([
      { value: 2, col: 0, row: -2 },
      { value: 3, col: 0, row: -1 },
    ])
    for (let i = 0; i < 20 && applyLockedCellsGravityStep(state, cells); i++) {
      // 収束待ち。
    }
    expect(state.board[9][3]).toBe(4)
    expect(state.overflowCells).toEqual([
      { value: 2, col: 0, row: -2 },
      { value: 3, col: 0, row: -1 },
    ])
  })

  it('DSG-09 (観点 7b): 部分はみ出しは同列の下の対象セルが空けた分だけ 1 セルずつ沈み、順序と値の多重集合を保つ', () => {
    const state = makeState(empty10())
    state.board[0][1] = 3
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const cells = [
      { value: 2 as BlockValue, col: 1, row: -1 },
      { value: 3 as BlockValue, col: 1, row: 0 },
    ]
    const before = valueMultiset(state)
    let prevRows = cells.map(c => c.row)
    let steps = 0
    while (applyLockedCellsGravityStep(state, cells)) {
      steps++
      // 各ステップで各セルは最大 1 セルだけ進み、上下順序は入れ替わらない。
      cells.forEach((c, i) => {
        expect(c.row - prevRows[i]).toBeLessThanOrEqual(1)
        expect(c.row - prevRows[i]).toBeGreaterThanOrEqual(0)
      })
      expect(cells[0].row).toBeLessThan(cells[1].row)
      expect(valueMultiset(state)).toEqual(before)
      prevRows = cells.map(c => c.row)
      expect(steps).toBeLessThan(30)
    }
    // row -1 / 0 から床詰めの row 8 / 9 まで 9 ステップ。
    expect(steps).toBe(9)
    expect(cells.map(c => c.row)).toEqual([8, 9])
    expect(state.board[8][1]).toBe(2)
    expect(state.board[9][1]).toBe(3)
    expect(state.overflowCells ?? []).toEqual([])
  })

  it('DSG-10 (観点 7c): 満杯列・高い列・空列に跨るピースは列ごとに独立した運命をたどる', () => {
    const rows = empty10()
    for (let r = 0; r < 10; r++) rows[r] = '6....' // col0 満杯。
    for (let r = 5; r < 10; r++) rows[r] = '66...' // col1 は top row 5。
    const state = makeState(rows, {
      fallingBlock: {
        value: 2,
        col: 0,
        row: -1,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 1, dRow: 0 },
          { value: 4, dCol: 2, dRow: 0 },
        ],
      },
    })
    const locked = lockFallingBlock(state)
    // 着地行は満杯列基準の -1 で、全セルが row -1 に固定される
    // (col0 / col1 ははみ出し、col2 は盤面最上段の上に浮く形)。
    expect(locked).toEqual([
      { value: 2, col: 0, row: -1 },
      { value: 3, col: 1, row: -1 },
      { value: 4, col: 2, row: -1 },
    ])

    for (
      let i = 0;
      i < 30 && applyLockedCellsGravityStep(state, locked!);
      i++
    ) {
      // 収束待ち。
    }
    // col0 (満杯): はみ出しのまま残る。
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    // col1 (高い列): スタック top (row 5) の上の row 4 へ沈む。
    expect(state.board[4][1]).toBe(3)
    // col2 (空列): 床 (row 9) まで落ちる。
    expect(state.board[9][2]).toBe(4)
    expect(locked!.map(c => c.row)).toEqual([-1, 4, 9])
  })

  it('DSG-11 (観点 7c 不変条件): lock の事前検証が失敗したら盤面はバイト同一で、settle も判定も起きない', () => {
    const state = makeState(empty10(), {
      fallingBlock: {
        value: 2,
        col: 2,
        row: 4,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 1, dRow: 0 },
        ],
      },
    })
    state.board[4][2] = 6 // 固定先の 1 つが占有されている。
    const before = JSON.stringify(state)
    const clearableBefore = findClearablePositions(state)

    expect(lockFallingBlock(state)).toBeNull()
    // 部分固定は起きず、fallingBlock も残る (全体 no-op)。
    expect(JSON.stringify(state)).toBe(before)
    expect(state.fallingBlock).not.toBeNull()
    // 対象が無い settle は false で、判定結果も着地試行前と同一。
    expect(applyLockedCellsGravityStep(state, [])).toBe(false)
    expect(findClearablePositions(state)).toEqual(clearableBefore)
    expect(JSON.stringify(state)).toBe(before)
  })

  it('DSG-12 (観点 7d): 接地セル皆無の対象群 (手組み) は同列の順序を保ったまま全セルが落ち切る', () => {
    // settle 入口は lock 戻り値に限らない公開関数なので、浮いた対象群を
    // 直接渡すケースも到達可能。防御として全セルが順序を保って接地する
    // ことを固定する (判定に進まないことは STL-08 が担う)。
    const state = makeState(empty10())
    state.board[2][2] = 2
    state.board[3][2] = 3
    state.board[4][2] = 4
    const cells = [
      { value: 2 as BlockValue, col: 2, row: 2 },
      { value: 3 as BlockValue, col: 2, row: 3 },
      { value: 4 as BlockValue, col: 2, row: 4 },
    ]
    let prevRows = cells.map(c => c.row)
    let steps = 0
    while (applyLockedCellsGravityStep(state, cells)) {
      steps++
      cells.forEach((c, i) => {
        // 全セルが毎ステップちょうど 1 セル進む (追い越しなし)。
        expect(c.row - prevRows[i]).toBe(1)
      })
      prevRows = cells.map(c => c.row)
      expect(steps).toBeLessThan(30)
    }
    expect(steps).toBe(5)
    expect(cells.map(c => c.row)).toEqual([7, 8, 9])
    expect(state.board[7][2]).toBe(2)
    expect(state.board[8][2]).toBe(3)
    expect(state.board[9][2]).toBe(4)
  })

  it('DSG-13 (観点 7g): settle の収束先は剛体ロック盤面への applyGravity 1 回と一致し、収束後の追加ステップは完全な no-op', () => {
    const fixture = (): GameState => {
      const rows = empty10()
      for (let r = 5; r < 10; r++) rows[r] = '..6..'
      rows[8] = '..66.'
      rows[9] = '..66.'
      return makeState(rows, {
        fallingBlock: {
          value: 2,
          col: 2,
          row: 3,
          velocity: 0,
          cells: [
            { value: 2, dCol: 0, dRow: 0 },
            { value: 3, dCol: 0, dRow: 1 },
            { value: 4, dCol: 1, dRow: 1 },
          ],
        },
      })
    }

    // A: 剛体ロックした盤面へ applyGravity を 1 回だけ適用。
    const rigid = fixture()
    lockFallingBlock(rigid)
    applyGravity(rigid)

    // B: 同じロック結果から settle を収束させる。各ステップで各セルは
    // 最大 1 セルだけ進む。
    const settled = fixture()
    const locked = lockFallingBlock(settled)!
    let prevRows = locked.map(c => c.row)
    for (let i = 0; i < 30; i++) {
      if (!applyLockedCellsGravityStep(settled, locked)) break
      locked.forEach((c, j) => {
        expect(c.row - prevRows[j]).toBeLessThanOrEqual(1)
        expect(c.row - prevRows[j]).toBeGreaterThanOrEqual(0)
      })
      prevRows = locked.map(c => c.row)
    }
    expect(settled.board).toEqual(rigid.board)
    expect(settled.overflowCells ?? []).toEqual(rigid.overflowCells ?? [])

    // 収束後の追加ステップは false で、state 全体がバイト同一。
    const snapshot = JSON.stringify(settled)
    expect(applyLockedCellsGravityStep(settled, locked)).toBe(false)
    expect(JSON.stringify(settled)).toBe(snapshot)
  })
})

describe('お邪魔由来マークと消去判定の不変条件 (Issue #159)', () => {
  it('G159-V01: マークは合計 7 の消去判定を変えない (お邪魔 3 + 通常 4 / 通常 3 + お邪魔 4 / お邪魔 3 + 通常 3)', () => {
    // マーク付きお邪魔 3 + 通常 4 → 両方消去対象。
    const a = makeState(['34.'])
    markGarbageBoardCell(a, 0, 0)
    expect(isGarbageBoardCell(a, 0, 0)).toBe(true)
    expect(decodePositions(findClearablePositions(a), a.cols)).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
    ])

    // 通常 3 + マーク付きお邪魔 4 → 両方消去対象 (鏡像)。
    const b = makeState(['34.'])
    markGarbageBoardCell(b, 0, 1)
    expect(decodePositions(findClearablePositions(b), b.cols)).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
    ])

    // マーク付きお邪魔 3 + 通常 3 (合計 6) → 消去対象なし。
    const c = makeState(['33.'])
    markGarbageBoardCell(c, 0, 0)
    expect(findClearablePositions(c).size).toBe(0)
  })

  it('G159-V02: 単独のマーク付きお邪魔 7 は消去対象にならない (マークがルールへ漏れないことの探り)', () => {
    // 本番経路ではお邪魔に 7 は配られない。手作りで置いても、単独 7 の
    // 特別ルール (3 連続でのみ消去) がマークで変わらないことを固定する。
    const state = makeState(['7..'])
    markGarbageBoardCell(state, 0, 0)
    expect(isGarbageBoardCell(state, 0, 0)).toBe(true)
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('G159-V03: countSevens はマーク付きお邪魔 7・通常 7・はみ出しのお邪魔 7 を全て数える', () => {
    const state = makeState(['77.'])
    markGarbageBoardCell(state, 0, 0) // (0,0) の 7 をお邪魔由来に
    state.overflowCells = [{ value: 7, col: 2, row: -1, garbage: true }]
    expect(countSevens(state)).toBe(3)
  })
})
