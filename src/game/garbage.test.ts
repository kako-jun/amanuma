/**
 * お邪魔由来マークのユニットテスト (Issue #159)。
 *
 * - マークは値と一緒に重力 (一括 / ステップ / ロック後 settle) で動き、
 *   消去で一緒に消える。
 * - プレイヤー自身のピースの固定ではマークは付かない。
 * - セーブ codec はマークを往復保持し、マークの無い旧形式は
 *   「マーク無し」として復元される。
 *
 * Issue #168 の棋譜マージで、お邪魔配置の純粋関数
 * (`dropGarbageValues` / `placeGarbageValueAtColumn`、観点 #74〜#76)
 * のテストも本ファイルへ統合した。配置関数は配置と同時に
 * お邪魔由来マークも付ける (Issue #159 との一本化点)。
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  applyGravity,
  applyGravityStep,
  applyLockedCellsGravityStep,
  clearCells,
  isGarbageBoardCell,
  lockFallingBlock,
  markGarbageBoardCell,
  overflowPositionKey,
  type LockedCell,
} from './board'
import { singleCellPiece } from './piece'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'
import { createEmptyBoard, createInitialGameState } from '../types/GameState'
import { dropGarbageValues, placeGarbageValueAtColumn } from './garbage'
import { PlayerBoard } from '../scenes/PlayerBoard'

/** 文字列ボードから GameState を作る。 `.` = null、`1`〜`7` = ブロック。 */
function makeState(rows: string[]): GameState {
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
    fallingBlock: null,
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

/** マークのある盤面セルを [row, col] のリストで返す。 */
function markedCells(state: GameState): [number, number][] {
  const out: [number, number][] = []
  for (let r = 0; r < state.rows; r++) {
    for (let c = 0; c < state.cols; c++) {
      if (isGarbageBoardCell(state, r, c)) out.push([r, c])
    }
  }
  return out
}

describe('お邪魔由来マーク (Issue #159)', () => {
  it('applyGravity: マークは値と一緒に下詰めされる', () => {
    const state = makeState(['3..', '...', '4..'])
    markGarbageBoardCell(state, 0, 0) // 値 3 のセルをお邪魔由来に
    expect(applyGravity(state)).toBe(true)
    expect(state.board[1][0]).toBe(3)
    expect(state.board[2][0]).toBe(4)
    expect(markedCells(state)).toEqual([[1, 0]])
  })

  it('applyGravity: 盤面からはみ出したお邪魔は OverflowCell.garbage になる', () => {
    const state = makeState(['3', '4'])
    state.overflowCells = [{ value: 5, col: 0, row: -1, garbage: true }]
    markGarbageBoardCell(state, 0, 0)
    applyGravity(state)
    // 列は [5(お邪魔), 3(お邪魔), 4] の 3 個で盤面は 2 行: 先頭がはみ出す。
    expect(state.board[0][0]).toBe(3)
    expect(state.board[1][0]).toBe(4)
    expect(markedCells(state)).toEqual([[0, 0]])
    expect(state.overflowCells).toEqual([
      { value: 5, col: 0, row: -1, garbage: true },
    ])
  })

  it('applyGravityStep: マークは 1 セルずつ値と一緒に沈む', () => {
    const state = makeState(['3..', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    expect(applyGravityStep(state)).toBe(true)
    expect(state.board[1][0]).toBe(3)
    expect(markedCells(state)).toEqual([[1, 0]])
    expect(applyGravityStep(state)).toBe(true)
    expect(markedCells(state)).toEqual([[2, 0]])
    expect(applyGravityStep(state)).toBe(false)
    expect(markedCells(state)).toEqual([[2, 0]])
  })

  it('applyLockedCellsGravityStep: 支持側のお邪魔マークは動かず、対象セルには付かない', () => {
    const state = makeState(['...', '...', '...', '5..'])
    markGarbageBoardCell(state, 3, 0) // 床のお邪魔が支持になる
    const locked: LockedCell[] = [{ value: 2, col: 0, row: 1 }]
    state.board[1][0] = 2
    while (applyLockedCellsGravityStep(state, locked)) {
      // 収束まで進める
    }
    expect(state.board[2][0]).toBe(2)
    expect(markedCells(state)).toEqual([[3, 0]])
  })

  it('clearCells: 消えたセルのマークも消える', () => {
    const state = makeState(['34.', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    markGarbageBoardCell(state, 0, 1)
    const cleared = clearCells(state, new Set([0]))
    expect(cleared).toBe(1)
    expect(markedCells(state)).toEqual([[0, 1]])
  })

  it('lockFallingBlock: プレイヤーのピースにはマークが付かない', () => {
    const state = makeState(['...', '...', '...'])
    state.fallingBlock = {
      value: 3,
      col: 1,
      row: 2,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    expect(lockFallingBlock(state)).not.toBeNull()
    expect(state.board[2][1]).toBe(3)
    expect(state.garbageCells).toBeUndefined()
    expect(markedCells(state)).toEqual([])
  })

  it('マークの無い局面では重力をかけてもグリッドは作られない', () => {
    const state = makeState(['3..', '...', '4..'])
    applyGravity(state)
    expect(state.garbageCells).toBeUndefined()
  })
})

describe('お邪魔由来マークの codec (Issue #159)', () => {
  it('盤面マークとはみ出しマークが往復保持される', () => {
    const state = makeState(['...', '...', '34.'])
    markGarbageBoardCell(state, 2, 0)
    state.overflowCells = [{ value: 6, col: 2, row: -1, garbage: true }]
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toEqual(state.garbageCells)
    expect(restored!.overflowCells).toEqual([
      { value: 6, col: 2, row: -1, garbage: true },
    ])
  })

  it('マークの無い局面 (旧形式) はマーク無しで復元される', () => {
    const state = makeState(['...', '...', '34.'])
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toBeUndefined()
    expect(restored!.overflowCells).toBeUndefined()
  })

  it('寸法の合わない garbageCells は棄却される', () => {
    const state = makeState(['...', '...', '34.'])
    const raw = JSON.parse(
      decodeURIComponent(serializeGameState(state))
    ) as { v: number; state: Record<string, unknown> }
    raw.state.garbageCells = [[true]]
    expect(
      deserializeGameState(encodeURIComponent(JSON.stringify(raw)))
    ).toBeNull()
  })

  it('非 boolean の garbageCells は棄却される', () => {
    const state = makeState(['...', '...', '34.'])
    const raw = JSON.parse(
      decodeURIComponent(serializeGameState(state))
    ) as { v: number; state: Record<string, unknown> }
    raw.state.garbageCells = [
      [false, false, false],
      [false, false, false],
      [1, false, false],
    ]
    expect(
      deserializeGameState(encodeURIComponent(JSON.stringify(raw)))
    ).toBeNull()
  })
})

describe('お邪魔由来マーク: 消去での除去と漏れ防止 (Issue #159)', () => {
  it('G159-K01: 消去されたお邪魔の跡地へ落ちた通常ブロックにはマークが付かない', () => {
    // 列 0: 5 (上) / 4 / お邪魔 3 (下)。4 + 3 = 7 で下 2 セルが消え、
    // 5 がお邪魔 3 のいた最下段 (2,0) へ落ちる。
    const state = makeState(['5..', '4..', '3..'])
    markGarbageBoardCell(state, 2, 0)
    const positions = new Set([1 * state.cols + 0, 2 * state.cols + 0])
    expect(clearCells(state, positions)).toBe(2)
    applyGravity(state)
    expect(state.board[2][0]).toBe(5)
    expect(isGarbageBoardCell(state, 2, 0)).toBe(false)
    expect(markedCells(state)).toEqual([])
  })

  it('G159-K02a: 消去対象のはみ出しお邪魔は overflowCells から完全に除かれる', () => {
    // はみ出しお邪魔 3 + 盤面 (0,0) の 4 が自列の縦セグメントで 3 + 4 = 7。
    const state = makeState(['4..', '...', '...'])
    state.overflowCells = [{ value: 3, col: 0, row: -1, garbage: true }]
    const positions = new Set([
      overflowPositionKey(0, -1),
      0 * state.cols + 0,
    ])
    expect(clearCells(state, positions)).toBe(2)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][0]).toBeNull()
    expect(markedCells(state)).toEqual([])
  })

  it('G159-K02b: 消去対象でないはみ出しお邪魔は、無関係な消去後の重力で盤面へ沈んでもマークを保つ', () => {
    // col=1 の 3 + 4 が消え、col=0 のはみ出しお邪魔 5 は対象外。
    const state = makeState(['.34', '...', '...'])
    state.overflowCells = [{ value: 5, col: 0, row: -1, garbage: true }]
    const positions = new Set([0 * state.cols + 1, 0 * state.cols + 2])
    expect(clearCells(state, positions)).toBe(2)
    applyGravity(state)
    expect(state.board[2][0]).toBe(5)
    expect(state.overflowCells ?? []).toEqual([])
    expect(markedCells(state)).toEqual([[2, 0]])
  })

  it('G159-N03: マーク付きお邪魔の上に固定されたプレイヤーピースにはマークが付かない (ロック / settle 両経路)', () => {
    // ロック経路: 1 セルピースがお邪魔 5 の上にそのまま接地する。
    const state = makeState(['...', '...', '...', '5..'])
    markGarbageBoardCell(state, 3, 0)
    state.fallingBlock = {
      value: 2,
      col: 0,
      row: 2,
      velocity: 0,
      cells: [{ value: 2, dCol: 0, dRow: 0 }],
    }
    expect(lockFallingBlock(state)).not.toBeNull()
    expect(state.board[2][0]).toBe(2)
    expect(markedCells(state)).toEqual([[3, 0]])

    // settle 経路 (鏡像): 2 セルピースの片方がお邪魔に支持され、
    // もう片方だけがセル単位で床まで落ちる。落ちた側にもマークは付かない。
    const state2 = makeState(['...', '...', '...', '5..'])
    markGarbageBoardCell(state2, 3, 0)
    state2.fallingBlock = {
      value: 2,
      col: 0,
      row: 2,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 6, dCol: 1, dRow: 0 },
      ],
    }
    const locked = lockFallingBlock(state2)
    expect(locked).not.toBeNull()
    while (applyLockedCellsGravityStep(state2, locked!)) {
      // 収束まで進める
    }
    expect(state2.board[2][0]).toBe(2) // お邪魔に支持されて残る
    expect(state2.board[3][1]).toBe(6) // 支持の無い側だけ床へ落ちる
    expect(markedCells(state2)).toEqual([[3, 0]])
  })
})

describe('お邪魔由来マーク: はみ出し→盤面の輸送と境界 (Issue #159)', () => {
  it('G159-E01a: applyGravityStep の反復で、はみ出しお邪魔がマーク付きのまま盤面へ沈む', () => {
    const state = makeState(['...', '...', '...'])
    state.overflowCells = [{ value: 5, col: 0, row: -1, garbage: true }]
    while (applyGravityStep(state)) {
      // 収束まで進める
    }
    expect(state.board[2][0]).toBe(5)
    expect(state.overflowCells ?? []).toEqual([])
    expect(markedCells(state)).toEqual([[2, 0]])
  })

  it('G159-E01b: applyGravity (一括) でも、はみ出しお邪魔がマーク付きのまま盤面へ沈む', () => {
    const state = makeState(['...', '...', '...'])
    state.overflowCells = [{ value: 5, col: 0, row: -1, garbage: true }]
    expect(applyGravity(state)).toBe(true)
    expect(state.board[2][0]).toBe(5)
    expect(state.overflowCells ?? []).toEqual([])
    expect(markedCells(state)).toEqual([[2, 0]])
  })

  it('G159-E01c: 同列に通常はみ出しとお邪魔盤面セルが混在しても、マークは元の値に付いたまま沈む', () => {
    // 列 0: はみ出し通常 2 (row -1) / 盤面お邪魔 5 (row 0)。
    // 重力後は下から [5 (お邪魔), 2 (通常)] の順で、マークは 5 にだけ付く。
    const state = makeState(['5..', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    applyGravity(state)
    expect(state.board[2][0]).toBe(5)
    expect(state.board[1][0]).toBe(2)
    expect(state.overflowCells ?? []).toEqual([])
    expect(markedCells(state)).toEqual([[2, 0]])
    expect(isGarbageBoardCell(state, 1, 0)).toBe(false)
  })

  it('G159-R01: clearCells で最後のマークが消えると garbageCells フィールド自体が取り除かれる', () => {
    const state = makeState(['34.', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    expect(state.garbageCells).toBeDefined()
    expect(clearCells(state, new Set([0]))).toBe(1)
    // 全 false グリッドを残さず、マークを持ったことのない局面と同じ形になる。
    expect(state.garbageCells).toBeUndefined()
    expect(state && 'garbageCells' in state).toBe(false)
  })

  it('G159-R02: マークが 1 つ残る場合はグリッドは保持される', () => {
    const state = makeState(['34.', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    markGarbageBoardCell(state, 0, 1)
    expect(clearCells(state, new Set([0]))).toBe(1)
    expect(state.garbageCells).toBeDefined()
    expect(markedCells(state)).toEqual([[0, 1]])
  })

  it('G159-R03: applyGravity の列書き戻しで最後のマークが消えるとグリッドは取り除かれる', () => {
    // 空セルへのマーク (live 局面では通常あり得ないが、重力の書き戻しは
    // 値のあるセルだけを運ぶため、このマークは書き戻しで消える)。
    // 書き戻し結果が全 false ならグリッド自体を残さないことを固定する。
    const state = makeState(['3..', '...', '4..'])
    markGarbageBoardCell(state, 0, 1) // 空セル (0,1) へのマーク
    expect(state.garbageCells).toBeDefined()
    applyGravity(state)
    expect(state.board[1][0]).toBe(3)
    expect(state.board[2][0]).toBe(4)
    expect(markedCells(state)).toEqual([])
    expect(state.garbageCells).toBeUndefined()
  })

  it('G159-R04: 最後のマークを消去した後の重力でもグリッドは復活しない', () => {
    // K01 と同じ消去 → 重力の流れで、live 局面の形 (フィールド不在) が
    // 重力後も保たれることを固定する。
    const state = makeState(['5..', '4..', '3..'])
    markGarbageBoardCell(state, 2, 0)
    const positions = new Set([1 * state.cols + 0, 2 * state.cols + 0])
    expect(clearCells(state, positions)).toBe(2)
    expect(state.garbageCells).toBeUndefined()
    applyGravity(state)
    expect(state.board[2][0]).toBe(5)
    expect(state.garbageCells).toBeUndefined()
    expect(applyGravityStep(state)).toBe(false)
    expect(state.garbageCells).toBeUndefined()
  })

  it('G159-E05: isGarbageBoardCell は空セル・負の行・範囲外座標でも throw せず false を返す', () => {
    const state = makeState(['3..', '...', '...'])
    markGarbageBoardCell(state, 0, 0)
    expect(isGarbageBoardCell(state, 0, 0)).toBe(true)
    expect(isGarbageBoardCell(state, 0, 1)).toBe(false) // 空セル
    expect(isGarbageBoardCell(state, -1, 0)).toBe(false) // 負の行
    expect(isGarbageBoardCell(state, 99, 0)).toBe(false) // 行の範囲外
    expect(isGarbageBoardCell(state, 0, 99)).toBe(false) // 列の範囲外
    // グリッド自体が無い局面でも false。
    const bare = makeState(['3..', '...', '...'])
    expect(isGarbageBoardCell(bare, 0, 0)).toBe(false)
    expect(isGarbageBoardCell(bare, -1, -1)).toBe(false)
  })
})

// ----------------------------------------------------------------------
// Issue #168: お邪魔配置の純粋関数 (棋譜リプレイと共有する配置規則)
// ----------------------------------------------------------------------

function emptyState(): GameState {
  const s = createInitialGameState()
  s.board = createEmptyBoard()
  s.overflowCells = []
  s.fallingBlock = null
  s.nextBlocks = []
  return s
}

describe('dropGarbageValues の列巡回と着地 (#74)', () => {
  it('空盤面では列 0,1,2,... の最下段へ順に落ち、placedValues の順序が保たれる', () => {
    const s = emptyState()
    const res = dropGarbageValues(s, [4, 2, 6, 1, 3])
    expect(res.placedValues).toEqual([4, 2, 6, 1, 3])
    expect(res.placements).toEqual([
      { value: 4, col: 0 },
      { value: 2, col: 1 },
      { value: 6, col: 2 },
      { value: 1, col: 3 },
      { value: 3, col: 4 },
    ])
    expect(res.unplaced).toEqual([])
    expect(s.board[9]).toEqual([4, 2, 6, 1, 3])
  })

  it('列数を超えると巡回が折り返す (index % cols)', () => {
    const s = emptyState()
    const res = dropGarbageValues(s, [1, 1, 1, 1, 1, 2])
    expect(res.placedValues).toEqual([1, 1, 1, 1, 1, 2])
    // 6 個目 (index 5) は列 0 のスタック上 (row 8) へ。
    expect(s.board[8][0]).toBe(2)
    expect(s.board[9][0]).toBe(1)
  })

  it('既存スタックの最上部の 1 つ上へ着地する', () => {
    const s = emptyState()
    s.board[9][2] = 5
    s.board[8][2] = 5
    const res = dropGarbageValues(s, [1, 1, 3])
    expect(res.placedValues).toEqual([1, 1, 3])
    expect(s.board[7][2]).toBe(3)
    expect(s.board[9][0]).toBe(1)
  })
})

describe('dropGarbageValues の配置不能 (#75)', () => {
  it('満杯列 (row 0 占有) の値は unplaced へ順序を保って残り、盤面は変わらない', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][1] = 2
    const before = structuredClone(s.board)
    const res = dropGarbageValues(s, [4, 5, 6])
    // index 1 (値 5) は満杯の列 1 担当のため配置できない。
    expect(res.placedValues).toEqual([4, 6])
    // 配置できなかった値は placements に現れず、後続の列も巡回通り。
    expect(res.placements).toEqual([
      { value: 4, col: 0 },
      { value: 6, col: 2 },
    ])
    expect(res.unplaced).toEqual([5])
    expect(s.board[9][0]).toBe(4)
    expect(s.board[9][2]).toBe(6)
    for (let r = 0; r < 10; r++) expect(s.board[r][1]).toBe(before[r][1])
  })

  it('自列にはみ出しセルがある列は満杯扱いで配置しない', () => {
    const s = emptyState()
    s.overflowCells = [{ value: 3, col: 0, row: -1 }]
    const res = dropGarbageValues(s, [4, 2])
    expect(res.unplaced).toEqual([4])
    expect(res.placedValues).toEqual([2])
    expect(res.placements).toEqual([{ value: 2, col: 1 }])
    expect(s.board[9][0]).toBeNull()
    expect(s.board[9][1]).toBe(2)
  })

  it('レビュー round 3 のシナリオ: 列 0 満杯で [6,3,4] は 3@列1 / 4@列2 と配置され 6 が残る', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][0] = 2
    const res = dropGarbageValues(s, [6, 3, 4])
    expect(res.placements).toEqual([
      { value: 3, col: 1 },
      { value: 4, col: 2 },
    ])
    expect(res.unplaced).toEqual([6])
    expect(s.board[9][1]).toBe(3)
    expect(s.board[9][2]).toBe(4)
  })
})

describe('placeGarbageValueAtColumn (列指定の単体配置)', () => {
  it('指定列のスタック最上部の 1 つ上へ着地し、巡回でない列にも置ける', () => {
    const s = emptyState()
    s.board[9][3] = 5
    expect(placeGarbageValueAtColumn(s, 2, 3)).toBe(true)
    expect(s.board[8][3]).toBe(2)
    // 空列は最下段。
    expect(placeGarbageValueAtColumn(s, 6, 0)).toBe(true)
    expect(s.board[9][0]).toBe(6)
  })

  it('満杯列・はみ出し列には配置せず false を返し盤面不変', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) s.board[r][1] = 2
    s.overflowCells = [{ value: 3, col: 2, row: -1 }]
    const before = structuredClone(s.board)
    expect(placeGarbageValueAtColumn(s, 4, 1)).toBe(false)
    expect(placeGarbageValueAtColumn(s, 4, 2)).toBe(false)
    expect(s.board).toEqual(before)
  })

  it('全列が満杯なら全て unplaced で盤面不変', () => {
    const s = emptyState()
    for (let r = 0; r < 10; r++) for (let c = 0; c < 5; c++) s.board[r][c] = 1
    const before = structuredClone(s.board)
    const res = dropGarbageValues(s, [3, 4])
    expect(res.placedValues).toEqual([])
    expect(res.unplaced).toEqual([3, 4])
    expect(s.board).toEqual(before)
  })
})

describe('PlayerBoard の保留お邪魔 settle との等価性 (#76)', () => {
  it('実プレイの settle 結果は dropGarbageValues を clone に適用した結果と一致する', async () => {
    // 期待値側: ロック後の盤面 clone へ純粋関数で落とす。
    const expected = emptyState()
    expected.board[9][4] = 6 // ロックされるピース (col 4、最下段)
    const dropped = dropGarbageValues(expected, [2, 4])
    expect(dropped.placedValues).toEqual([2, 4])

    // 実プレイ側: 保留お邪魔 2 個 (rng 固定で値 [2, 4]) を受けてから
    // col 4 へハードドロップすると、ターン境界で settle が走る。
    const values = [2, 4]
    let rngCalls = 0
    const board = new PlayerBoard({}, null, {
      rng: () => {
        const v = values[rngCalls]
        rngCalls++
        return (v - 1) / 6 + 0.01
      },
      chainStepDelayMs: 0,
    })
    const state = emptyState()
    state.fallingBlock = {
      value: 6,
      col: 4,
      row: -2,
      velocity: 0,
      cells: [{ value: 6, dCol: 0, dRow: 0 }],
    }
    state.nextBlocks = [
      { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
    ]
    board.initWithState(state)
    board.garbageReceived(2)
    board.tryHardDrop()
    await new Promise(r => setTimeout(r, 100))

    expect(state.board).toEqual(expected.board)
    // Issue #159 のマークも実プレイ (共有関数経由) と純粋関数で一致する。
    expect(markedCells(state)).toEqual(markedCells(expected))
    board.destroy()
  })
})
