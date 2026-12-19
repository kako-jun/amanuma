/**
 * 収録お題 (puzzles.json) の Issue #361 検証テスト (実施項目 4)。
 *
 * 対象: `src/data/puzzles.json` の全 24 件。データ形式の検証
 * (loadPuzzle.test.ts) とは別に、Issue #361 の新規則そのものを固定する:
 * - 既成グループ (合計 7 / 777 連続) が 0 件
 * - targetBlocks が盤面の 7 セル全てと一致 (過不足なし)
 * - 難易度 × 用途の各プールが 4 件以上で、数字 3〜6 を含む
 *   (easy プールは仕様上 6 を除く)
 * - ソルバー検証: 全ての 7 が消去可能であること (下記の楽観探索)
 * - 一手目の初回消去セル数が過大でないこと (最大 ≤ 3、平均上限あり)
 * - 列ごとの高さが難易度範囲内、hard の合計 6 部分列が上限以下
 *
 * [ソルバー検証の方式]
 * 既存の `solveProblem` (src/game/problemSolver.ts) は流用しない。
 * あれは問題モードの配布列 (出現率前提のピース列) と目標
 * (make777 等) に対する検証であり、お題プールの「7 を全部消せるか」
 * とは前提が違う。実装担当がお題生成の gate に使った簡易探索
 * (落下値を自由に選べる楽観抽象) はリポジトリに残っていないため、
 * 本ファイルに同等の探索をテストローカルで実装する。利用箇所が
 * 本ファイルだけなので共通モジュール化はしない。
 *
 * 探索の定義: 1 手 = 任意の列へ任意の値 (1〜7) の 1 セルを落下させ、
 * 実ルール (`findClearGroups` + 重力) で連鎖を全て解決する。幅優先で
 * 「7 が 1 個も残らない盤面」に到達できるかを探す。到達できれば、
 * その手列自体が楽観抽象における消去可能性の構成的な証拠になる。
 * 枝刈りは「1〜6 の落下は消去が起きる場合のみ」「7 の落下はその列の
 * 最上セルが 7 の場合のみ (777 の延長)」に限る: 枝刈りは手の集合を
 * 狭めるだけなので、到達可能という結論が偽になることはない
 * (逆に、刈り過ぎれば未到達と誤判定しうるが、その場合は本テストが
 * 落ちて気付ける。収録 24 件は全件到達可能であることを確認済み)。
 */
import { describe, expect, it } from 'vitest'
import { buildGameStateFromPuzzle, listPuzzles } from './loadPuzzle'
import { findClearGroups } from '../game/board'
import {
  countSumSixSubarrays,
  START_BOARD_PARAMS_BY_DIFFICULTY,
} from '../game/startBoard'
import {
  createEmptyBoard,
  type BlockValue,
  type BoardCell,
  type GameState,
} from '../types/GameState'
import type {
  PuzzleDefinition,
  PuzzleDifficulty,
  PuzzleMode,
} from '../types/Puzzle'

type Grid = BoardCell[][]

const DIFFICULTIES: PuzzleDifficulty[] = ['easy', 'normal', 'hard']
const MODES: PuzzleMode[] = ['single', 'battle']

/** お題の文字列盤面 → BoardCell グリッド。 */
function gridOf(puzzle: PuzzleDefinition): Grid {
  const grid = createEmptyBoard(puzzle.rows, puzzle.cols)
  for (let r = 0; r < puzzle.rows; r++) {
    for (let c = 0; c < puzzle.cols; c++) {
      const ch = puzzle.board[r][c]
      grid[r][c] = ch === '.' ? null : (parseInt(ch, 10) as BlockValue)
    }
  }
  return grid
}

/** グリッド → findClearGroups 用の最小 GameState。 */
function probeOf(grid: Grid, cols: number, rows: number): GameState {
  return {
    cols,
    rows,
    board: grid.map(row => [...row]),
    fallingBlock: null,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

/** 全列を下詰めにする (連鎖解決の重力)。 */
function applyGravity(grid: Grid, cols: number, rows: number): void {
  for (let c = 0; c < cols; c++) {
    const stack: BoardCell[] = []
    for (let r = rows - 1; r >= 0; r--) {
      if (grid[r][c] !== null) stack.push(grid[r][c])
    }
    for (let r = rows - 1; r >= 0; r--) {
      grid[r][c] = stack[rows - 1 - r] ?? null
    }
  }
}

interface DropResult {
  grid: Grid
  /** 連鎖 1 段目で消えたセル数。 */
  firstStepClears: number
  /** 連鎖全体で消えたセル数。 */
  totalClears: number
}

/**
 * 1 セルを列へ落下させ、連鎖を全て解決した結果を返す。
 * 列が満杯なら null。入力グリッドは mutate しない。
 */
function dropAndResolve(
  gridIn: Grid,
  cols: number,
  rows: number,
  col: number,
  value: BlockValue
): DropResult | null {
  const grid = gridIn.map(row => [...row])
  let land = rows - 1
  for (let r = 0; r < rows; r++) {
    if (grid[r][col] !== null) {
      land = r - 1
      break
    }
  }
  if (land < 0) return null
  grid[land][col] = value
  let firstStepClears = 0
  let totalClears = 0
  let step = 0
  for (;;) {
    const groups = findClearGroups(probeOf(grid, cols, rows))
    if (groups.length === 0) break
    const positions = new Set<number>()
    for (const g of groups) for (const k of g.positions) positions.add(k)
    if (step === 0) firstStepClears = positions.size
    totalClears += positions.size
    for (const k of positions) grid[Math.floor(k / cols)][k % cols] = null
    applyGravity(grid, cols, rows)
    step++
  }
  return { grid, firstStepClears, totalClears }
}

/** 列の最上セル (空列なら null)。 */
function topCell(grid: Grid, rows: number, col: number): BoardCell {
  for (let r = 0; r < rows; r++) {
    if (grid[r][col] !== null) return grid[r][col]
  }
  return null
}

/** 楽観探索の深さ上限 (収録お題の実測最大は 10 手)。 */
const OPTIMISTIC_MAX_DEPTH = 30
/** 楽観探索の訪問盤面上限 (収録お題の実測最大は約 1.4 万件)。 */
const OPTIMISTIC_MAX_VISITED = 200_000

/**
 * 楽観抽象で全ての 7 を消去できるか (ヘッダの [ソルバー検証の方式]
 * 参照)。到達できれば true。予算 (深さ / 訪問数) を超えたら false
 * を返し、テスト側はそれを「消去可能性を固定できなかった」として
 * 失敗扱いにする。
 */
function canClearAllSevensOptimistically(puzzle: PuzzleDefinition): boolean {
  const { cols, rows } = puzzle
  const hasSeven = (g: Grid) => g.some(row => row.some(cell => cell === 7))
  const keyOf = (g: Grid) =>
    g
      .map(row =>
        row.map(cell => (cell === null ? '.' : String(cell))).join('')
      )
      .join('/')
  const start = gridOf(puzzle)
  if (!hasSeven(start)) return true
  const visited = new Set<string>([keyOf(start)])
  let frontier: Grid[] = [start]
  for (let depth = 0; depth < OPTIMISTIC_MAX_DEPTH; depth++) {
    const next: Grid[] = []
    for (const grid of frontier) {
      for (let c = 0; c < cols; c++) {
        const values: { value: BlockValue; mustClear: boolean }[] = []
        for (let v = 1; v <= 6; v++) {
          values.push({ value: v as BlockValue, mustClear: true })
        }
        if (topCell(grid, rows, c) === 7) {
          values.push({ value: 7, mustClear: false })
        }
        for (const { value, mustClear } of values) {
          const res = dropAndResolve(grid, cols, rows, c, value)
          if (res === null) continue
          if (mustClear && res.totalClears === 0) continue
          if (!hasSeven(res.grid)) return true
          const k = keyOf(res.grid)
          if (!visited.has(k)) {
            visited.add(k)
            if (visited.size > OPTIMISTIC_MAX_VISITED) return false
            next.push(res.grid)
          }
        }
      }
    }
    if (next.length === 0) return false
    frontier = next
  }
  return false
}

describe('収録お題の Issue #361 規則 (puzzles.json 全 24 件)', () => {
  const puzzles = listPuzzles()

  it('P361-PZ-01: 全お題に既成グループ (合計 7 / 777 連続) が 0 件', () => {
    for (const puzzle of puzzles) {
      const built = buildGameStateFromPuzzle(puzzle)
      expect(built.ok, puzzle.id).toBe(true)
      if (!built.ok) continue
      expect(findClearGroups(built.state), puzzle.id).toEqual([])
    }
  })

  it('P361-PZ-02: targetBlocks が盤面の 7 セル全てと一致する (過不足なし)', () => {
    for (const puzzle of puzzles) {
      const sevenPositions: string[] = []
      for (let r = 0; r < puzzle.rows; r++) {
        for (let c = 0; c < puzzle.cols; c++) {
          if (puzzle.board[r][c] === '7') sevenPositions.push(`${r},${c}`)
        }
      }
      const targetPositions = (puzzle.targetBlocks ?? []).map(
        t => `${t.row},${t.col}`
      )
      expect(targetPositions.sort(), puzzle.id).toEqual(sevenPositions.sort())
    }
  })

  it('P361-PZ-03: 難易度 × 用途の各プールが 4 件以上ある', () => {
    for (const difficulty of DIFFICULTIES) {
      for (const mode of MODES) {
        const pool = puzzles.filter(
          p => p.difficulty === difficulty && p.mode === mode
        )
        expect(pool.length, `${difficulty}/${mode}`).toBeGreaterThanOrEqual(4)
      }
    }
  })

  it('P361-PZ-04: 各プールに数字 3〜6 が含まれる (easy プールは 6 を除き 3・4・5、かつ 6 を含まない)', () => {
    for (const difficulty of DIFFICULTIES) {
      for (const mode of MODES) {
        const pool = puzzles.filter(
          p => p.difficulty === difficulty && p.mode === mode
        )
        const digits = new Set<string>()
        for (const puzzle of pool) {
          for (const ch of puzzle.board.join('')) {
            if (ch !== '.') digits.add(ch)
          }
        }
        const required =
          difficulty === 'easy' ? ['3', '4', '5'] : ['3', '4', '5', '6']
        for (const d of required) {
          expect(digits.has(d), `${difficulty}/${mode} must contain ${d}`).toBe(
            true
          )
        }
        if (difficulty === 'easy') {
          expect(digits.has('6'), 'easy pool must not contain 6').toBe(false)
        }
      }
    }
  })

  it('P361-PZ-05: ソルバー検証 — 全お題で全ての 7 が消去可能 (楽観抽象の到達可能性)', () => {
    for (const puzzle of puzzles) {
      expect(canClearAllSevensOptimistically(puzzle), puzzle.id).toBe(true)
    }
  }, 120_000)

  it('P361-PZ-06: 一手目の初回消去セル数が過大でない (難易度ごとの平均上限と絶対上限)', () => {
    // 一手目 = 盤面へ 1 セルを落とす試行を全列 × 全値 (1〜7) で列挙し、
    // 初回消去 = その連鎖の 1 段目で消えるセル数とする。お題生成の
    // gate に「一手目最大消去 ≤ 3 セル」があるため (レビュー should-1)、
    // 絶対上限は Issue 目標 (2〜3 セル) 通りの 3 で固定する。
    // 平均上限は再生成後の収録お題での実測 (本定義): easy 0.60 /
    // normal 0.52 / hard 0.40 へ +0.25 程度の余裕を持たせ、Issue 目標
    // (0.9 / 0.7 / 0.6) に近い水準に置く: easy 0.85 / normal 0.75 /
    // hard 0.65。お題の差し替えで多少振れても壊れず、「どの列に
    // 何を落としても大きく消える」退化 (置き場所の意味が無い盤面)
    // は検出できる水準である。
    const MEAN_CAPS: Record<PuzzleDifficulty, number> = {
      easy: 0.85,
      normal: 0.75,
      hard: 0.65,
    }
    const ABSOLUTE_CAP = 3
    let absoluteMax = 0
    for (const difficulty of DIFFICULTIES) {
      const samples: number[] = []
      for (const puzzle of puzzles.filter(p => p.difficulty === difficulty)) {
        const grid = gridOf(puzzle)
        for (let c = 0; c < puzzle.cols; c++) {
          for (let v = 1; v <= 7; v++) {
            const res = dropAndResolve(
              grid,
              puzzle.cols,
              puzzle.rows,
              c,
              v as BlockValue
            )
            if (res === null) continue
            samples.push(res.firstStepClears)
            if (res.firstStepClears > absoluteMax) {
              absoluteMax = res.firstStepClears
            }
          }
        }
      }
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length
      expect(mean, `${difficulty} mean`).toBeLessThanOrEqual(
        MEAN_CAPS[difficulty]
      )
    }
    expect(absoluteMax).toBeLessThanOrEqual(ABSOLUTE_CAP)
  })

  it('P361-PZ-07: 列ごとの高さが難易度範囲内 (easy 2〜3 / normal 2〜4 / hard 3〜5)', () => {
    // 生成器パラメータ (START_BOARD_PARAMS_BY_DIFFICULTY) の高さ範囲を
    // 収録データ側でも固定する (レビュー nit-1)。範囲は生成器の
    // パラメータ表から引くため、仕様変更時は両方が同時に動く。
    for (const puzzle of puzzles) {
      const difficulty = puzzle.difficulty
      expect(difficulty, puzzle.id).toBeDefined()
      if (difficulty === undefined) continue
      const params = START_BOARD_PARAMS_BY_DIFFICULTY[difficulty]
      for (let c = 0; c < puzzle.cols; c++) {
        let height = 0
        for (let r = 0; r < puzzle.rows; r++) {
          if (puzzle.board[r][c] !== '.') height++
        }
        expect(height, `${puzzle.id} col ${c}`).toBeGreaterThanOrEqual(
          params.minHeight
        )
        expect(height, `${puzzle.id} col ${c}`).toBeLessThanOrEqual(
          params.maxHeight
        )
      }
    }
  })

  it('P361-PZ-08: hard お題の合計 6 の部分列 (長さ 2 以上) が上限 7 以下', () => {
    // hard の生成パラメータ maxSumSixSubarrays = 7 を収録データ側でも
    // 固定する (レビュー nit-1)。数え方は生成器の
    // countSumSixSubarrays と同一。
    const cap =
      START_BOARD_PARAMS_BY_DIFFICULTY.hard.maxSumSixSubarrays ?? Infinity
    expect(cap).toBe(7)
    for (const puzzle of puzzles.filter(p => p.difficulty === 'hard')) {
      expect(
        countSumSixSubarrays(gridOf(puzzle)),
        puzzle.id
      ).toBeLessThanOrEqual(cap)
    }
  })
})
