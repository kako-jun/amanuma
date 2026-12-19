/**
 * 開始盤面の構成的生成器 (Issue #361)。
 *
 * お題プール (puzzles.json) の盤面生成と、問題モードのシード盤面
 * (`src/game/problem.ts` の `drawSeededBoard`) が共有する純粋モジュール。
 *
 * [共通規則 (全難易度)]
 * - 既成グループ禁止: 合計 7 グループ・777 連続が最初からある盤面は
 *   作らない (Issue #200 の規則をお題プールにも拡張)。
 * - 数字プールに 3〜6 を含める (開始盤面が 1・2・7 だけにならない)。
 * - 盤面は下詰め (浮きセル無し) で、各列の高さはパラメータ範囲内。
 * - ターゲット 7 の個数はパラメータ範囲内。
 *
 * [構成的生成]
 * 再抽選 (ランダム盤面を作っては捨てる) は hard で歩留まりが低い
 * (検証時 128/300) ため、本生成器はセルを 1 つ置くたびに
 * 「その配置で消去可能グループが完成しないか」を検査し、完成する
 * 値だけを棄却する構成的生成を基本とする:
 *
 * 1. 列ごとに高さを決め、下詰めのセル位置リストを作る。
 * 2. セルを列順・下から順に置く。各セルではプールの値を重み付き
 *    ランダム順に試し、置いた瞬間に消去グループが完成する値は
 *    採用しない。全候補が駄目なら 1 セル戻って次の候補を試す
 *    (バックトラック)。部分盤面での検査は「完成したグループ」しか
 *    見ないため、後から置くセルで初めて完成するグループは、その
 *    セルを置く時点で必ず捕捉される。
 * 3. 1〜6 を置き終えたら、7 をランダムな順に 1 個ずつセルへ
 *    上書きし、777 連続が完成する位置には置かない。合計 7
 *    グループは 7 の上書きでは作られない (7 を含む部分列の合計は
 *    単独の 7 を除き 7 を超えるため)。念のため各上書き後も
 *    `findClearGroups` 全体で検査する。
 * 4. 最終盤面は必ず `findClearGroups` で検証し、既成グループ
 *    0 件を確認してから返す。
 *
 * 乱数は注入可能 (`rng`) で、同じ rng 列からは同じ盤面が再現される。
 * 本モジュールは PixiJS / DOM / Math.random / Date に依存しない。
 */
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  createEmptyBoard,
  DEFAULT_COLS,
  DEFAULT_ROWS,
} from '../types/GameState'
import { findClearGroups } from './board'
import type { PuzzleDifficulty } from '../types/Puzzle'

/** 開始盤面生成の難易度パラメータ。 */
export interface StartBoardParams {
  /** 列ごとの積み高さの下限 (含む)。 */
  minHeight: number
  /** 列ごとの積み高さの上限 (含む)。 */
  maxHeight: number
  /**
   * 値 1〜6 の出現重み。重みが 0 または未指定の値は出現しない。
   * セルを置くときの候補順はこの重みでランダム化されるため、
   * 完成盤面の分布は概ね重みに比例する (棄却の影響で厳密ではない)。
   */
  weights: Readonly<Partial<Record<BlockValue, number>>>
  /** ターゲット 7 の個数の下限 (含む)。 */
  minSevens: number
  /** ターゲット 7 の個数の上限 (含む)。 */
  maxSevens: number
  /**
   * 「あと 1 つで消える」合計 6 の部分列 (長さ 2 以上) の盤面あたり
   * 上限。未指定なら無制限。部分列の数え方は
   * {@link countSumSixSubarrays} を参照。
   */
  maxSumSixSubarrays?: number
}

/** 生成の観測値 (歩留まり計測用、任意)。 */
export interface StartBoardStats {
  /** 盤面全体の再試行回数 (1 = 一発成功)。 */
  attempts: number
  /** バックトラックを含むセルの配置試行回数 (7 の上書きを除く)。 */
  placements: number
}

/** 盤面全体の再試行の上限。これを超えたら例外 (パラメータ異常の兆候)。 */
const MAX_BOARD_ATTEMPTS = 200

/**
 * 難易度ごとの開始盤面パラメータ (Issue #361 の提案A)。
 *
 * - easy: 高さ 2〜3、プールは 1・2 主体で 3 を混ぜ、4・5 を軽く。
 *   6 は入れない。7 は 1〜2 個。
 * - normal: 高さ 2〜4、1〜6 概ね均等 (5・6 軽め)。7 は 2〜3 個。
 * - hard: 高さ 3〜5、1〜6 均等 (4・5・6 を十分に)。7 は 3〜4 個。
 *   合計 6 の部分列に上限を設ける (下記)。
 *
 * [hard の合計 6 上限 = 7 の根拠]
 * 本生成器 (上限なし) で hard 盤面を 300 件生成した実測では、合計 6
 * の部分列は平均 3.8 件 / p90 = 6 件 / 最大 12 件だった。部分列が
 * 集中した盤面は、どの列に 1 を落としても消えがちで「置き場所の
 * 意味が無い」状態に近づくため、分布の裾 (p90 超) を切り取る上限
 * として 7 を採用した: 上限 7 でも歩留まりは 300/300 (全件 1 回目の
 * 盤面試行で成功)、配置試行は平均 31.6 回 (上限なし 28.3 回) と
 * ほぼ変わらない。一方、上限 6 以下では配置試行が平均 121.6 回へ
 * 跳ね上がり (バックトラックの急増)、質の改善 (平均 3.5 → 3.2 件)
 * に対して生成コストが見合わない。実測の詳細は PR の説明を参照。
 */
export const START_BOARD_PARAMS_BY_DIFFICULTY: Record<
  PuzzleDifficulty,
  StartBoardParams
> = {
  easy: {
    minHeight: 2,
    maxHeight: 3,
    weights: { 1: 3, 2: 3, 3: 2, 4: 1, 5: 1 },
    minSevens: 1,
    maxSevens: 2,
  },
  normal: {
    minHeight: 2,
    maxHeight: 4,
    weights: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 1, 6: 1 },
    minSevens: 2,
    maxSevens: 3,
  },
  hard: {
    minHeight: 3,
    maxHeight: 5,
    weights: { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2 },
    minSevens: 3,
    maxSevens: 4,
    maxSumSixSubarrays: 7,
  },
}

/**
 * シード盤面 (問題モード) 用パラメータ (Issue #361)。
 *
 * 高さ 2〜4・7 は 1〜3 個という従来のシード盤面の不変条件
 * (Issue #200) は維持し、数字プールだけを normal 相当
 * (1〜6、5・6 軽め) を基本に 1・2 をやや厚くした混合へ変える。
 */
export const SEEDED_START_BOARD_PARAMS: StartBoardParams = {
  minHeight: 2,
  maxHeight: 4,
  weights: { 1: 3, 2: 3, 3: 2, 4: 2, 5: 1, 6: 1 },
  minSevens: 1,
  maxSevens: 3,
}

/** グリッド (BoardCell) を findClearGroups 用の最小 GameState へ包む。 */
function probeState(
  grid: readonly (readonly BoardCell[])[],
  cols: number,
  rows: number
): GameState {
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

/** 部分盤面に消去可能グループ (合計 7 / 777 連続) が完成しているか。 */
function hasClearGroup(
  grid: readonly (readonly BoardCell[])[],
  cols: number,
  rows: number
): boolean {
  return findClearGroups(probeState(grid, cols, rows)).length > 0
}

/**
 * 合計 6 の部分列 (長さ 2 以上) の数を数える。
 *
 * 縦・横の各連続区間 (非 null セルの並び) について、合計がちょうど
 * 6 になる部分列 (連続した 2 セル以上) を数える。長さ 1 の部分列
 * (= 値 6 のセルそのもの) は数えない: 「あと 1 つ」は、既に並んだ
 * 組へ 1 を足して合計 7 にする形を指し、単独の 6 はどのお題にも
 * 一定数含まれる通常ブロックとして扱う。
 *
 * 値は全て正なので、区間へのセル追加で既存の部分列が消えることは
 * 無く、総数は単調に増える。構成的生成の途中で上限を検査すれば、
 * 最終盤面でも上限以下が保証される (7 の上書きは合計を増やす
 * 方向にしか働かないため、合計 6 の部分列を新たに作らない)。
 */
export function countSumSixSubarrays(
  grid: readonly (readonly BoardCell[])[]
): number {
  const rows = grid.length
  const cols = rows > 0 ? grid[0].length : 0
  let count = 0
  const scan = (segment: BoardCell[]): void => {
    for (let start = 0; start < segment.length; start++) {
      let sum = 0
      for (let end = start; end < segment.length; end++) {
        const v = segment[end]
        if (v === null) break
        sum += v
        if (sum > 6) break
        if (sum === 6 && end - start + 1 >= 2) count++
      }
    }
  }
  // 縦方向。
  for (let c = 0; c < cols; c++) {
    let segment: BoardCell[] = []
    for (let r = 0; r <= rows; r++) {
      const cell = r < rows ? grid[r][c] : null
      if (cell !== null) segment.push(cell)
      if ((cell === null || r === rows) && segment.length > 0) {
        scan(segment)
        segment = []
      }
    }
  }
  // 横方向。
  for (let r = 0; r < rows; r++) {
    let segment: BoardCell[] = []
    for (let c = 0; c <= cols; c++) {
      const cell = c < cols ? grid[r][c] : null
      if (cell !== null) segment.push(cell)
      if ((cell === null || c === cols) && segment.length > 0) {
        scan(segment)
        segment = []
      }
    }
  }
  return count
}

/** 重み付きランダム順に並べた候補値リスト (重み > 0 の値のみ)。 */
function weightedCandidateOrder(
  weights: StartBoardParams['weights'],
  rng: () => number
): BlockValue[] {
  const pool: { value: BlockValue; weight: number }[] = []
  for (let v = 1; v <= 6; v++) {
    const weight = weights[v as BlockValue] ?? 0
    if (weight > 0) pool.push({ value: v as BlockValue, weight })
  }
  const order: BlockValue[] = []
  while (pool.length > 0) {
    const total = pool.reduce((acc, p) => acc + p.weight, 0)
    let pick = rng() * total
    let idx = 0
    while (idx < pool.length - 1 && pick >= pool[idx].weight) {
      pick -= pool[idx].weight
      idx++
    }
    order.push(pool[idx].value)
    pool.splice(idx, 1)
  }
  return order
}

/** rng から [min, max] の整数を 1 つ引く。 */
function drawInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1))
}

/**
 * 1〜6 のセルを構成的に埋める (バックトラック付き)。
 *
 * `cells` は配置順 (列順・列内は下から) のセル位置リスト。
 * 成功したら true、行き詰まったら false (呼び出し側が盤面全体を
 * やり直す)。配置のたびに消去グループの完成と、合計 6 上限を
 * 検査する。
 */
function fillConstructively(
  grid: BoardCell[][],
  cells: readonly { row: number; col: number }[],
  params: StartBoardParams,
  rng: () => number,
  cols: number,
  rows: number,
  stats: StartBoardStats | undefined
): boolean {
  const place = (idx: number): boolean => {
    if (idx === cells.length) return true
    const { row, col } = cells[idx]
    for (const value of weightedCandidateOrder(params.weights, rng)) {
      if (stats !== undefined) stats.placements++
      grid[row][col] = value
      const sumSixOk =
        params.maxSumSixSubarrays === undefined ||
        countSumSixSubarrays(grid) <= params.maxSumSixSubarrays
      if (sumSixOk && !hasClearGroup(grid, cols, rows)) {
        if (place(idx + 1)) return true
      }
      grid[row][col] = null
    }
    return false
  }
  return place(0)
}

/**
 * 開始盤面を構成的に生成し、文字列行配列 (0 行目 = 最上段) で返す。
 *
 * 返す盤面は次を構成で保証し、最後に `findClearGroups` で検証する:
 * - 既成グループ (合計 7 / 777 連続) が 0 件
 * - 各列は下詰めで高さが [minHeight, maxHeight]
 * - 非 7 セルは重み表にある値 (1〜6) のみ
 * - 7 の個数が [minSevens, maxSevens]
 * - maxSumSixSubarrays 指定時は合計 6 の部分列が上限以下
 *
 * 同じ rng 列を与えれば同じ盤面が返る (決定的)。
 */
export function generateStartBoard(
  rng: () => number,
  params: StartBoardParams,
  options?: {
    cols?: number
    rows?: number
    stats?: StartBoardStats
  }
): string[] {
  const cols = options?.cols ?? DEFAULT_COLS
  const rows = options?.rows ?? DEFAULT_ROWS
  const stats = options?.stats
  if (stats !== undefined) {
    stats.attempts = 0
    stats.placements = 0
  }

  for (let attempt = 0; attempt < MAX_BOARD_ATTEMPTS; attempt++) {
    if (stats !== undefined) stats.attempts++
    // 列ごとの高さと、配置順 (列順・下から) のセルリスト。
    const cells: { row: number; col: number }[] = []
    for (let c = 0; c < cols; c++) {
      const height = Math.min(
        rows,
        drawInt(rng, params.minHeight, params.maxHeight)
      )
      for (let i = 0; i < height; i++) {
        cells.push({ row: rows - 1 - i, col: c })
      }
    }
    const grid: BoardCell[][] = createEmptyBoard(rows, cols)
    if (!fillConstructively(grid, cells, params, rng, cols, rows, stats)) {
      continue
    }

    // 7 の配置: 埋まったセルをランダム順に試し、グループが完成
    // しない位置にだけ上書きする。
    const sevenTarget = drawInt(rng, params.minSevens, params.maxSevens)
    const shuffled = [...cells]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    let placedSevens = 0
    for (const cell of shuffled) {
      if (placedSevens >= sevenTarget) break
      const original = grid[cell.row][cell.col]
      grid[cell.row][cell.col] = 7
      if (hasClearGroup(grid, cols, rows)) {
        grid[cell.row][cell.col] = original
      } else {
        placedSevens++
      }
    }
    if (placedSevens < params.minSevens) continue

    // 最終検証: 構成の保証を findClearGroups で裏取りする。
    if (hasClearGroup(grid, cols, rows)) continue
    if (
      params.maxSumSixSubarrays !== undefined &&
      countSumSixSubarrays(grid) > params.maxSumSixSubarrays
    ) {
      continue
    }
    return grid.map(row =>
      row.map(cell => (cell === null ? '.' : String(cell))).join('')
    )
  }
  throw new Error(
    'generateStartBoard: could not construct a clean start board ' +
      `after ${MAX_BOARD_ATTEMPTS} attempts`
  )
}
