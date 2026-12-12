/**
 * お題 (PuzzleDefinition) の管理とローダー。
 *
 * - `listPuzzles()` / `getPuzzleById()`: コレクション参照
 * - `buildGameStateFromPuzzle()`: PuzzleDefinition → GameState 変換 (検証つき)
 * - `PuzzleRotation`: お題ローテーション (順送り / ランダム)
 *
 * 文字列 board の解釈は `src/types/Puzzle.ts` の規約に従う:
 *   `.` = 空、`1` 〜 `7` = ブロック値、JSON の行順 = GameState の行順 (0 = 最上段)。
 */

import puzzlesData from './puzzles.json'
import type {
  BlockValue,
  BoardCell,
  GameState,
  GameDifficulty,
  GameMode,
  QueuedPiece,
} from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'
import { singleCellPiece } from '../game/piece'
import type {
  PuzzleCollection,
  PuzzleDefinition,
  PuzzleDifficulty,
  PuzzleLoadResult,
  PuzzleMode,
} from '../types/Puzzle'

const collection = puzzlesData as PuzzleCollection

/** 全お題を宣言順で返す。 */
export function listPuzzles(): readonly PuzzleDefinition[] {
  return collection.puzzles
}

/** id を指定して お題を取得。見つからない場合は undefined。 */
export function getPuzzleById(id: string): PuzzleDefinition | undefined {
  return collection.puzzles.find(p => p.id === id)
}

/** 難易度を指定して お題を宣言順で取得。 */
export function listPuzzlesByDifficulty(
  difficulty: PuzzleDifficulty
): readonly PuzzleDefinition[] {
  return collection.puzzles.filter(p => p.difficulty === difficulty)
}

/** 用途を指定して お題を宣言順で取得。 */
export function listPuzzlesByMode(
  mode: PuzzleMode
): readonly PuzzleDefinition[] {
  return collection.puzzles.filter(p => p.mode === mode)
}

/**
 * 文字 1 つを BoardCell に変換。
 * `.` → null、`1`〜`7` → BlockValue、それ以外 → undefined (= 不正)。
 */
function parseCellChar(ch: string): BoardCell | undefined {
  if (ch === '.') return null
  if (ch >= '1' && ch <= '7') {
    return parseInt(ch, 10) as BlockValue
  }
  return undefined
}

/**
 * 分類値 (difficulty / mode) をエラーメッセージ用に描画する。
 * 文字列はそのまま (従来のメッセージ形式を維持)、それ以外は
 * `JSON.stringify` で描画し (`['easy']` が `easy` と紛れないように)、
 * stringify が undefined を返す場合 (undefined / 関数 / シンボル等) は
 * `String(...)` にフォールバックする。
 */
function formatClassificationValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    try {
      return String(value)
    } catch {
      return '(unprintable value)'
    }
  }
}

/**
 * お題定義から GameState を構築する。
 *
 * 検証内容:
 * - cols / rows が正の整数か
 * - difficulty (もしあれば) が `easy` / `normal` / `hard` のいずれかか
 * - mode (もしあれば) が `single` / `versus` のいずれかか
 * - board の行数が rows と一致するか
 * - 各行の長さが cols と一致するか
 * - 各文字が `.` または `1`〜`7` か
 * - nextBlocks (もしあれば) の各値が 1〜7 か
 * - targetBlocks (もしあれば) の各座標が範囲内かつ盤面の `7` を指しているか
 *
 * 不正な場合は `{ ok: false, error }` を返す (throw しない)。
 */
/**
 * ラン設定 (Issue #108)。モードと難易度は直交する軸として
 * 別々に渡す。省略時は `timeAttack` / `easy` (既定値、Issue #148) になる。
 * 開始盤面そのもの (board / nextBlocks) はモードによらずお題のまま:
 * スコアアタックでも開始盤面は難易度プールのお題を使う。`targetBlocks`
 * 自体は定義データ側の情報用途のままで GameState には持ち込まない:
 * タイムアタック (Issue #148) のクリア判定は、盤面に残る 7 の個数
 * (`countSevens`) が 0 になったことで行う (Issue #83 以前のクリア
 * 判定と同じ方式。スコアアタックではこの判定自体を行わない)。
 */
export interface RunConfig {
  mode?: GameMode
  difficulty?: GameDifficulty
}

export function buildGameStateFromPuzzle(
  puzzle: PuzzleDefinition,
  run?: RunConfig
): PuzzleLoadResult {
  if (!Number.isInteger(puzzle.cols) || puzzle.cols <= 0) {
    return {
      ok: false,
      error: `puzzle "${puzzle.id}": cols must be positive integer`,
    }
  }
  if (!Number.isInteger(puzzle.rows) || puzzle.rows <= 0) {
    return {
      ok: false,
      error: `puzzle "${puzzle.id}": rows must be positive integer`,
    }
  }
  if (
    puzzle.difficulty !== undefined &&
    puzzle.difficulty !== 'easy' &&
    puzzle.difficulty !== 'normal' &&
    puzzle.difficulty !== 'hard'
  ) {
    return {
      ok: false,
      error: `puzzle "${puzzle.id}": invalid difficulty "${formatClassificationValue(puzzle.difficulty)}"`,
    }
  }
  if (
    puzzle.mode !== undefined &&
    puzzle.mode !== 'single' &&
    puzzle.mode !== 'versus'
  ) {
    return {
      ok: false,
      error: `puzzle "${puzzle.id}": invalid mode "${formatClassificationValue(puzzle.mode)}"`,
    }
  }
  if (puzzle.board.length !== puzzle.rows) {
    return {
      ok: false,
      error: `puzzle "${puzzle.id}": board has ${puzzle.board.length} rows, expected ${puzzle.rows}`,
    }
  }

  const board: BoardCell[][] = createEmptyBoard(puzzle.rows, puzzle.cols)

  for (let r = 0; r < puzzle.rows; r++) {
    const rowStr = puzzle.board[r]
    if (rowStr.length !== puzzle.cols) {
      return {
        ok: false,
        error: `puzzle "${puzzle.id}": row ${r} has length ${rowStr.length}, expected ${puzzle.cols}`,
      }
    }
    for (let c = 0; c < puzzle.cols; c++) {
      const cell = parseCellChar(rowStr[c])
      if (cell === undefined) {
        return {
          ok: false,
          error: `puzzle "${puzzle.id}": invalid char "${rowStr[c]}" at row=${r} col=${c}`,
        }
      }
      board[r][c] = cell
    }
  }

  if (puzzle.nextBlocks) {
    for (let i = 0; i < puzzle.nextBlocks.length; i++) {
      const v = puzzle.nextBlocks[i]
      if (!Number.isInteger(v) || v < 1 || v > 7) {
        return {
          ok: false,
          error: `puzzle "${puzzle.id}": invalid nextBlocks[${i}] = ${v}`,
        }
      }
    }
  }

  if (puzzle.targetBlocks) {
    for (let i = 0; i < puzzle.targetBlocks.length; i++) {
      const { row, col } = puzzle.targetBlocks[i]
      if (
        !Number.isInteger(row) ||
        !Number.isInteger(col) ||
        row < 0 ||
        row >= puzzle.rows ||
        col < 0 ||
        col >= puzzle.cols
      ) {
        return {
          ok: false,
          error: `puzzle "${puzzle.id}": targetBlocks[${i}] = (${row},${col}) is out of range`,
        }
      }
      if (board[row][col] !== 7) {
        return {
          ok: false,
          error: `puzzle "${puzzle.id}": targetBlocks[${i}] = (${row},${col}) does not point to a 7-block (got ${board[row][col]})`,
        }
      }
    }
  }

  // Next キュー (Issue #68 / #110): お題キューの先頭 2 つを次に落ちるピースとその次のピースとする。
  // お題データのキューは従来通り「値」の並びで、各値は 1 セルピースへ
  // 変換して初期キューにする (お題は初期盤面の定義であり、ランダムな
  // 多セルピースはスポーン時の補充から現れる)。
  // 要素が無い場合は `1` 固定にフォールバックする
  // (Issue #18 で確定の MVP 仕様。1〜6 のランダム生成は将来のお題拡張時に検討)。
  const nextBlocks: QueuedPiece[] = [
    singleCellPiece(puzzle.nextBlocks?.[0] ?? 1),
    singleCellPiece(puzzle.nextBlocks?.[1] ?? 1),
  ]

  const state: GameState = {
    cols: puzzle.cols,
    rows: puzzle.rows,
    board,
    fallingBlock: null,
    nextBlocks,
    score: 0,
    chainCount: 0,
    status: 'playing',
    // ラン設定 (Issue #108): プリミティブのみで保持し、直列化可能に保つ。
    mode: run?.mode ?? 'timeAttack',
    difficulty: run?.difficulty ?? 'easy',
    elapsedMs: 0,
  }

  return { ok: true, state, puzzle }
}

/**
 * お題ローテーション管理。
 *
 * - シングルプレイ: `next()` で順送り、`random()` でランダム選択
 * - 対戦: `current()` で現在のお題 ID を保持し、両者に同じお題を渡せる
 * - 内部 RNG は引数で差し替え可能 (テスタビリティ)
 */
export class PuzzleRotation {
  private readonly puzzles: readonly PuzzleDefinition[]
  private readonly rng: () => number
  private index: number = 0

  constructor(
    puzzles: readonly PuzzleDefinition[] = listPuzzles(),
    rng: () => number = Math.random
  ) {
    if (puzzles.length === 0) {
      throw new Error('PuzzleRotation: puzzles must not be empty')
    }
    this.puzzles = puzzles
    this.rng = rng
  }

  /** 現在のお題。 */
  current(): PuzzleDefinition {
    return this.puzzles[this.index]
  }

  /** 順送り。末尾の次は先頭に戻る。返り値は新しい current。 */
  next(): PuzzleDefinition {
    this.index = (this.index + 1) % this.puzzles.length
    return this.current()
  }

  /** ランダム選択 (rng を使用)。現在の index を更新する。返り値は新しい current。 */
  random(): PuzzleDefinition {
    const r = this.rng()
    const i = Math.min(
      this.puzzles.length - 1,
      Math.max(0, Math.floor(r * this.puzzles.length))
    )
    this.index = i
    return this.current()
  }

  /** index を 0 に戻す。 */
  reset(): void {
    this.index = 0
  }
}
