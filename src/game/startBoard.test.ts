/**
 * 開始盤面の構成的生成器 (Issue #361) の不変条件テスト。
 *
 * 対象: `src/game/startBoard.ts` の `generateStartBoard`。
 * Issue #361 実施項目 4 の検証として、生成器が構成で保証すると
 * 謳う性質を、十分な数のシードで生成した盤面コーパスに対して固定する:
 * - 既成グループ (合計 7 / 777 連続) が 0 件
 * - 下詰め (浮きセル無し) で、列の高さがパラメータ範囲内
 * - 7 の個数がパラメータ範囲内、使用数字がプール内のみ
 * - hard は合計 6 の部分列 (長さ 2 以上) が上限以下
 * - 決定的: 同じ RNG シードからは同じ盤面
 *
 * あわせてシード盤面 (`src/game/problem.ts` の `generateSeededBoard`)
 * について、既存の problem.test.ts (P200 系) が固定していない
 * 「数字 3〜6 の出現」だけを追加で固定する (清浄性・高さ・7 個数・
 * 決定性は P200-PRB-02/04/05 が既にカバーするため重複させない)。
 */
import { describe, expect, it } from 'vitest'
import {
  countSumSixSubarrays,
  generateStartBoard,
  SEEDED_START_BOARD_PARAMS,
  START_BOARD_PARAMS_BY_DIFFICULTY,
  type StartBoardParams,
} from './startBoard'
import { createSeededRng } from './seededRng'
import { generateSeededBoard } from './problem'
import { findClearGroups } from './board'
import {
  createEmptyBoard,
  DEFAULT_COLS,
  DEFAULT_ROWS,
  type BlockValue,
  type BoardCell,
  type GameState,
} from '../types/GameState'

/** 検証するパラメータ集合 (難易度 3 種 + シード盤面用)。 */
const PARAM_SETS: { name: string; params: StartBoardParams }[] = [
  { name: 'easy', params: START_BOARD_PARAMS_BY_DIFFICULTY.easy },
  { name: 'normal', params: START_BOARD_PARAMS_BY_DIFFICULTY.normal },
  { name: 'hard', params: START_BOARD_PARAMS_BY_DIFFICULTY.hard },
  { name: 'seeded', params: SEEDED_START_BOARD_PARAMS },
]

/** パラメータ集合あたりの生成件数。 */
const SAMPLES_PER_SET = 200

/** 文字列行配列 → BoardCell グリッド。 */
function gridOf(board: readonly string[]): BoardCell[][] {
  const grid = createEmptyBoard(board.length, board[0].length)
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      const ch = board[r][c]
      grid[r][c] = ch === '.' ? null : (parseInt(ch, 10) as BlockValue)
    }
  }
  return grid
}

/** 文字列行配列 → findClearGroups 用の最小 GameState。 */
function stateOf(board: readonly string[]): GameState {
  return {
    cols: board[0].length,
    rows: board.length,
    board: gridOf(board),
    fallingBlock: null,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

/** パラメータ集合のコーパス (シードは集合名で分離し決定的に生成)。 */
function corpus(name: string, params: StartBoardParams): string[][] {
  return Array.from({ length: SAMPLES_PER_SET }, (_, i) =>
    generateStartBoard(createSeededRng(`p361-sb-${name}-${i}`), params)
  )
}

describe('generateStartBoard の不変条件 (Issue #361)', () => {
  it('P361-SB-01: 全パラメータ集合で、生成盤面に既成グループ (合計 7 / 777 連続) が 0 件', () => {
    for (const { name, params } of PARAM_SETS) {
      for (const [i, board] of corpus(name, params).entries()) {
        expect(findClearGroups(stateOf(board)), `${name}-${i}`).toEqual([])
      }
    }
  })

  it('P361-SB-02: 全パラメータ集合で、盤面は下詰め (浮きセル無し) で列の高さがパラメータ範囲内', () => {
    // 違反は文字列で集めて最後に一括で縛る (P200-PRB-05 と同じ流儀:
    // コーパスが大きいためシードごとの expect は避ける)。
    const violations: string[] = []
    for (const { name, params } of PARAM_SETS) {
      for (const [i, board] of corpus(name, params).entries()) {
        if (board.length !== DEFAULT_ROWS)
          violations.push(`${name}-${i}: rows=${board.length}`)
        for (let c = 0; c < DEFAULT_COLS; c++) {
          let height = 0
          let seenEmpty = false
          for (let r = DEFAULT_ROWS - 1; r >= 0; r--) {
            if (board[r][c] === '.') {
              seenEmpty = true
            } else {
              if (seenEmpty)
                violations.push(`${name}-${i}: col ${c} has a floating cell`)
              height++
            }
          }
          if (height < params.minHeight || height > params.maxHeight)
            violations.push(`${name}-${i}: col ${c} height=${height}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('P361-SB-03: 7 の個数がパラメータ範囲内で、使用数字はプール (重み > 0 の値と 7) のみ', () => {
    const violations: string[] = []
    for (const { name, params } of PARAM_SETS) {
      const pool = new Set<number>([7])
      for (let v = 1; v <= 6; v++) {
        if ((params.weights[v as BlockValue] ?? 0) > 0) pool.add(v)
      }
      for (const [i, board] of corpus(name, params).entries()) {
        let sevens = 0
        for (const row of board) {
          for (const ch of row) {
            if (ch === '.') continue
            const v = parseInt(ch, 10)
            if (!pool.has(v))
              violations.push(`${name}-${i}: value ${v} is outside the pool`)
            if (v === 7) sevens++
          }
        }
        if (sevens < params.minSevens || sevens > params.maxSevens)
          violations.push(`${name}-${i}: sevens=${sevens}`)
      }
    }
    expect(violations).toEqual([])
    // easy は仕様上プールに 6 を含まないことを明示的に固定する
    // (上記のプール検査でも落ちるが、仕様の要点として独立に示す)。
    for (const board of corpus('easy', START_BOARD_PARAMS_BY_DIFFICULTY.easy)) {
      expect(board.join('')).not.toContain('6')
    }
  })

  it('P361-SB-04: hard は合計 6 の部分列 (長さ 2 以上) が上限 (7 件) 以下', () => {
    const params = START_BOARD_PARAMS_BY_DIFFICULTY.hard
    expect(params.maxSumSixSubarrays).toBe(7)
    for (const [i, board] of corpus('hard', params).entries()) {
      const count = countSumSixSubarrays(gridOf(board))
      expect(count, `hard-${i}`).toBeLessThanOrEqual(params.maxSumSixSubarrays!)
    }
  })

  it('P361-SB-05: 決定的 — 同じ RNG シードでは同じ盤面が返り、シードが違えば盤面にばらつきがある', () => {
    for (const { name, params } of PARAM_SETS) {
      for (const i of [0, 1, 42]) {
        const seed = `p361-sb-det-${name}-${i}`
        const first = generateStartBoard(createSeededRng(seed), params)
        expect(generateStartBoard(createSeededRng(seed), params)).toEqual(first)
      }
      // 生成が定数盤面へ退化していないことの健全性チェック。
      const distinct = new Set(
        Array.from({ length: 20 }, (_, i) =>
          generateStartBoard(
            createSeededRng(`p361-sb-var-${name}-${i}`),
            params
          ).join('/')
        )
      )
      expect(distinct.size).toBeGreaterThan(10)
    }
  })
})

describe('シード盤面の数字プール (Issue #361)', () => {
  it('P361-SB-06: 代表シード群 (seed-0..seed-99) では数字 3〜6 がそれぞれ十分な数の盤面に現れる', () => {
    // P200-PRB-05 は「文字が 1〜7 の範囲内」までは固定していたが、
    // 新プール (1〜6 の混合) の要点である 3〜6 の出現自体は固定して
    // いなかった。100 件中、実測では 3:80 / 4:87 / 5:77 / 6:71 件の
    // 盤面に現れる。下限 30 件は、プールから特定の数字が脱落する
    // 退化 (例: 旧仕様の 1・2・7 のみ) を確実に検出できる水準。
    const boardCounts: Record<string, number> = {
      '3': 0,
      '4': 0,
      '5': 0,
      '6': 0,
    }
    for (let i = 0; i < 100; i++) {
      const joined = generateSeededBoard(`seed-${i}`).join('')
      for (const d of Object.keys(boardCounts)) {
        if (joined.includes(d)) boardCounts[d]++
      }
    }
    for (const d of Object.keys(boardCounts)) {
      expect(boardCounts[d], `digit ${d}`).toBeGreaterThanOrEqual(30)
    }
  })
})
