/**
 * 棋譜用の盤面文字列エンコーディング (Issue #168)。
 *
 * お題定義 (`src/types/Puzzle.ts`) と同じ規約: `.` = 空、`1`〜`7` = 値、
 * 0 行目 = 最上段。棋譜ではこれに加えて、盤面より上に残ったはみ出し
 * セル (Issue #71) を表すため、はみ出しの段数ぶんの行を盤面行の上に
 * 前置する (例: row -1 のはみ出しがあれば先頭行が row -1 を表す)。
 * これにより最終盤面のはみ出しも欠落なく記録・検証できる。
 * はみ出しが無ければ行数は `state.rows` と一致する。
 */
import type {
  BlockValue,
  BoardCell,
  GameState,
  OverflowCell,
} from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'

/**
 * GameState の盤面 + はみ出しセルを文字列行配列へエンコードする。
 * mutate しない。
 */
export function encodeBoardRows(state: GameState): string[] {
  const overflow = state.overflowCells ?? []
  // 最も上のはみ出し行 (最も負) が先頭行になる。
  const topRow = overflow.length > 0 ? Math.min(...overflow.map(o => o.row)) : 0
  const rows: string[] = []
  for (let r = topRow; r < state.rows; r++) {
    let line = ''
    for (let c = 0; c < state.cols; c++) {
      if (r < 0) {
        const cell = overflow.find(o => o.col === c && o.row === r)
        line += cell ? String(cell.value) : '.'
      } else {
        const cell = state.board[r][c]
        line += cell === null ? '.' : String(cell)
      }
    }
    rows.push(line)
  }
  return rows
}

/**
 * 文字列行配列を盤面 + はみ出しセルへデコードする。
 *
 * `rowsCount` (= 論理行数) より多い行は、先頭側がはみ出し行
 * (row = -(余分数) .. -1) として解釈される。不正な文字・寸法では
 * throw する (呼び出し側は棋譜パーサの検証エラーとして扱う)。
 */
export function decodeBoardRows(
  lines: readonly string[],
  cols: number,
  rowsCount: number
): { board: BoardCell[][]; overflowCells: OverflowCell[] } {
  if (lines.length < rowsCount) {
    throw new Error(
      `board has ${lines.length} rows, expected at least ${rowsCount}`
    )
  }
  const extra = lines.length - rowsCount
  const board = createEmptyBoard(rowsCount, cols)
  const overflowCells: OverflowCell[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length !== cols) {
      throw new Error(
        `board row ${i} has length ${line.length}, expected ${cols}`
      )
    }
    const row = i - extra
    for (let c = 0; c < cols; c++) {
      const ch = line[c]
      if (ch === '.') continue
      if (ch < '1' || ch > '7') {
        throw new Error(`invalid board char "${ch}" at row=${i} col=${c}`)
      }
      const value = parseInt(ch, 10) as BlockValue
      if (row < 0) overflowCells.push({ value, col: c, row })
      else board[row][c] = value
    }
  }
  return { board, overflowCells }
}

/**
 * 棋譜の初期盤面行配列から、再生用の初期 GameState を構築する。
 *
 * Next キューと fallingBlock は再生側 (`replay.ts`) が着手ごとに
 * 記録から直接セットするため、ここではダミーの空キューを置く。
 */
export function createStateFromBoardRows(
  lines: readonly string[],
  cols: number,
  rowsCount: number,
  mode: GameState['mode'],
  difficulty: GameState['difficulty']
): GameState {
  const { board, overflowCells } = decodeBoardRows(lines, cols, rowsCount)
  return {
    cols,
    rows: rowsCount,
    board,
    fallingBlock: null,
    overflowCells,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
    mode,
    difficulty,
    elapsedMs: 0,
  }
}
