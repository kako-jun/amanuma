/**
 * board.ts のユニットテスト (Issue #18)。
 *
 * 消去判定 (合計 = 7、7+7+7 のみ消える)、重力、着地計算、消去実行を検証する。
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  OVERFLOW_POSITION_KEY,
  applyGravity,
  canMoveFallingTo,
  clearCells,
  countSevens,
  findClearablePositions,
  findLandingRow,
  lockFallingBlock,
} from './board'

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
    nextBlocks: [1, 2],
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
 * 満杯列の上に着地したブロックは盤面に入らず `overflowBlock` として保持され、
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

describe('lockFallingBlock (Issue #71 はみ出し固定)', () => {
  it('LCK-01: row=-1・はみ出し無し → overflowBlock に固定され falling は null、盤面は不変', () => {
    const state = makeState(['..6..', '..6..'], {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowBlock).toEqual({ value: 2, col: 2 })
    expect(state.fallingBlock).toBeNull()
    expect(state.board[0][2]).toBe(6)
    expect(state.board[1][2]).toBe(6)
  })

  it('LCK-02: row=-1・はみ出し有り → no-op で既存はみ出し・盤面は不変、falling は残る', () => {
    const state = makeState(['..6..', '..6..'], {
      fallingBlock: { value: 2, col: 2, row: -1, velocity: 0 },
    })
    state.overflowBlock = { value: 5, col: 0 }
    lockFallingBlock(state)
    expect(state.overflowBlock).toEqual({ value: 5, col: 0 })
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[0][2]).toBe(6)
  })

  it('LCK-03: 占有セルへの lock は no-op で上書きせず、falling は残る (#70 回帰防止)', () => {
    const state = makeState(['.....', '..5..'], {
      fallingBlock: { value: 3, col: 2, row: 1, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.board[1][2]).toBe(5)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.overflowBlock ?? null).toBeNull()
  })

  it('LCK-04a: row=-1.5 は Math.round で -1 になり、はみ出しとして固定される', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 4, col: 1, row: -1.5, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowBlock).toEqual({ value: 4, col: 1 })
    expect(state.fallingBlock).toBeNull()
  })

  it('LCK-04b: row=-1.51 は Math.round で -2 になり no-op (はみ出しにならない)', () => {
    const state = makeState(['.....'], {
      fallingBlock: { value: 4, col: 1, row: -1.51, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.overflowBlock ?? null).toBeNull()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('LCK-05: row=-0.5 は Math.round で 0 になり通常セルへ固定され、はみ出しにならない', () => {
    const state = makeState(['.....', '.....'], {
      fallingBlock: { value: 4, col: 1, row: -0.5, velocity: 0 },
    })
    lockFallingBlock(state)
    expect(state.board[0][1]).toBe(4)
    expect(state.overflowBlock ?? null).toBeNull()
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
  it('CLR-01: はみ出し 2 + row0 の 5 = 7 で両方消え、キーに OVERFLOW_POSITION_KEY を含む', () => {
    const state = makeState(['.5...', '.....', '.....'])
    state.overflowBlock = { value: 2, col: 1 }
    const positions = findClearablePositions(state)
    expect(positions).toEqual(new Set([OVERFLOW_POSITION_KEY, 0 * 5 + 1]))
  })

  it('CLR-02: はみ出し 2 + row0 の 4 = 6 では消えない', () => {
    const state = makeState(['.4...', '.....'])
    state.overflowBlock = { value: 2, col: 1 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-03: はみ出し 2 + row0 の 6 = 8 ではその部分列は消えない', () => {
    const state = makeState(['.6...', '.....'])
    state.overflowBlock = { value: 2, col: 1 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-04: はみ出し 7 単独では消えない', () => {
    const state = makeState(['.....', '.....'])
    state.overflowBlock = { value: 7, col: 2 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-05: はみ出し 7 + row0 の 7 の 2 連続では消えない', () => {
    const state = makeState(['..7..', '.....'])
    state.overflowBlock = { value: 7, col: 2 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-06: はみ出し 7 + row0 の 7 + row1 の 7 の 3 連続で 3 個全て消える', () => {
    const state = makeState(['..7..', '..7..', '.....'])
    state.overflowBlock = { value: 7, col: 2 }
    const positions = findClearablePositions(state)
    expect(positions).toEqual(
      new Set([OVERFLOW_POSITION_KEY, 0 * 5 + 2, 1 * 5 + 2])
    )
  })

  it('CLR-07: はみ出しは他列の縦セグメントには参加しない', () => {
    // はみ出し (col=0, 2) と col=1 の row0=5 が列を跨いで合算されれば
    // 2+5=7 になるが、列が違うので消えない。
    const state = makeState(['.5...', '.....'])
    state.overflowBlock = { value: 2, col: 0 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-08: はみ出しは横セグメントには参加しない', () => {
    // はみ出し (col=2, 3) が row0 の横セグメントに混ざれば col0 の 4 と
    // 4+3=7 になり得るが、横方向には参加しないので消えない。
    const state = makeState(['4....', '.....'])
    state.overflowBlock = { value: 3, col: 2 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-09: はみ出しと row0 の間に空セルがあるとセグメントが切れて消えない', () => {
    const state = makeState(['.....', '..5..', '.....'])
    state.overflowBlock = { value: 2, col: 2 }
    expect(findClearablePositions(state).size).toBe(0)
  })

  it('CLR-10: はみ出しを含まない下位部分列だけが消え、はみ出しは集合に入らない', () => {
    // col=2 の縦セグメントは [2(はみ出し), 6, 1]。6+1=7 の部分列だけが
    // 消え、2+6=8 なので、はみ出しは消去対象にならない。
    const state = makeState(['..6..', '..1..', '.....'])
    state.overflowBlock = { value: 2, col: 2 }
    const positions = findClearablePositions(state)
    expect(positions).toEqual(new Set([0 * 5 + 2, 1 * 5 + 2]))
    expect(positions.has(OVERFLOW_POSITION_KEY)).toBe(false)
  })

  it('CLR-11: findClearablePositions は純粋 (2 回呼んでも同一結果で state は無変更)', () => {
    const state = makeState(['.5...', '.....'])
    state.overflowBlock = { value: 2, col: 1 }
    const snapshot = JSON.parse(JSON.stringify(state))
    const first = findClearablePositions(state)
    const second = findClearablePositions(state)
    expect(second).toEqual(first)
    expect(state).toEqual(snapshot)
  })
})

describe('clearCells (Issue #71 はみ出しキー)', () => {
  it('CLR-12: キー -1 を渡すと overflowBlock が null になり、戻り値に +1 される', () => {
    const state = makeState(['.3...'])
    state.overflowBlock = { value: 2, col: 1 }
    const positions = new Set([OVERFLOW_POSITION_KEY, 0 * 5 + 1])
    const cleared = clearCells(state, positions)
    expect(cleared).toBe(2)
    expect(state.overflowBlock).toBeNull()
    expect(state.board[0][1]).toBeNull()
  })

  it('CLR-13: はみ出しが無い状態でキー -1 を渡しても戻り値 0 で例外なし', () => {
    const state = makeState(['.....'])
    expect(clearCells(state, new Set([OVERFLOW_POSITION_KEY]))).toBe(0)
    expect(state.overflowBlock ?? null).toBeNull()
  })
})

describe('countSevens (Issue #71 はみ出し計数)', () => {
  it('CLR-14a: はみ出しの 7 も数える', () => {
    const state = makeState(['..7..'])
    state.overflowBlock = { value: 7, col: 0 }
    expect(countSevens(state)).toBe(2)
  })

  it('CLR-14b: はみ出しが 7 でなければ数えない', () => {
    const state = makeState(['..7..'])
    state.overflowBlock = { value: 6, col: 0 }
    expect(countSevens(state)).toBe(1)
  })

  it('CLR-14c: overflowBlock 欠落・null でも従来通り盤面だけを数える', () => {
    const missing = makeState(['..7..'])
    expect(countSevens(missing)).toBe(1)
    const nulled = makeState(['..7..'])
    nulled.overflowBlock = null
    expect(countSevens(nulled)).toBe(1)
  })
})

describe('applyGravity (Issue #71 はみ出しの沈み込み)', () => {
  it('GRV-01: 満杯列 + はみ出しでは不変で false', () => {
    const state = makeState(['.6.', '.6.', '.6.'])
    state.overflowBlock = { value: 2, col: 1 }
    const snapshot = JSON.parse(JSON.stringify(state.board))
    expect(applyGravity(state)).toBe(false)
    expect(state.board).toEqual(snapshot)
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
  })

  it('GRV-02: 自列に空き 1 つ → はみ出しが row0 へ沈み overflowBlock=null・true', () => {
    const state = makeState(['...', '.5.', '.6.'])
    state.overflowBlock = { value: 2, col: 1 }
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowBlock).toBeNull()
    expect(state.board[0][1]).toBe(2)
    expect(state.board[1][1]).toBe(5)
    expect(state.board[2][1]).toBe(6)
  })

  it('GRV-03: 自列に空き 2 つ → 上下順序を保って収まる', () => {
    const state = makeState(['...', '...', '.5.', '.6.'])
    state.overflowBlock = { value: 2, col: 1 }
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowBlock).toBeNull()
    expect(state.board[0][1]).toBeNull()
    expect(state.board[1][1]).toBe(2)
    expect(state.board[2][1]).toBe(5)
    expect(state.board[3][1]).toBe(6)
  })

  it('GRV-04: 他列だけ空き → はみ出しは残留し、他列だけ詰まる', () => {
    const state = makeState(['63.', '6..', '644'])
    state.overflowBlock = { value: 2, col: 0 }
    expect(applyGravity(state)).toBe(true)
    expect(state.overflowBlock).toEqual({ value: 2, col: 0 })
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
    state.overflowBlock = { value: 4, col: 2 }
    expect(() => applyGravity(state)).not.toThrow()
    expect(state.overflowBlock).toBeNull()
    expect(state.board[2][2]).toBe(4)
  })

  it('GRV-06: applyGravity を 2 回連続で呼ぶと 2 回目は不変 (冪等)', () => {
    const state = makeState(['...', '.5.', '.6.'])
    state.overflowBlock = { value: 2, col: 1 }
    expect(applyGravity(state)).toBe(true)
    const snapshot = JSON.parse(JSON.stringify(state))
    expect(applyGravity(state)).toBe(false)
    expect(state).toEqual(snapshot)
  })
})

describe('overflowBlock の undefined / null 同値性 (Issue #71)', () => {
  it('REG-01: overflowBlock: undefined と null の両与え方で findClearablePositions / applyGravity / countSevens の結果が同一', () => {
    const withUndefined = makeState(['.5...', '.....', '..7..'])
    const withNull = makeState(['.5...', '.....', '..7..'])
    withNull.overflowBlock = null

    expect(findClearablePositions(withNull)).toEqual(
      findClearablePositions(withUndefined)
    )
    expect(countSevens(withNull)).toBe(countSevens(withUndefined))
    expect(applyGravity(withNull)).toBe(applyGravity(withUndefined))
    expect(withNull.board).toEqual(withUndefined.board)
    expect(withNull.overflowBlock ?? null).toBe(
      withUndefined.overflowBlock ?? null
    )
  })
})
