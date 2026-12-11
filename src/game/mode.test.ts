/**
 * ゲームモード純粋ロジックの境界値テスト (Issue #108)。
 *
 * 対象: 777 判定 / 経過時間 / 開始盤面選択 / モード・難易度の正規化。
 * いずれも GameState と引数だけに依存する純粋関数。
 */
import { describe, expect, it } from 'vitest'
import {
  createEmptyBoard,
  createInitialGameState,
  type GameState,
} from '../types/GameState'
import type { PuzzleDefinition } from '../types/Puzzle'
import { OVERFLOW_POSITION_KEY } from './board'
import { runChain } from './ChainRunner'
import {
  advanceElapsedMs,
  chooseStartingPuzzle,
  formatElapsedMs,
  gameDifficultyOf,
  gameModeOf,
  is777Clear,
} from './mode'

function stateWith(rows: string[]): GameState {
  const state = createInitialGameState()
  state.board = createEmptyBoard(10, 5)
  rows.forEach((rowStr, r) => {
    for (let c = 0; c < 5; c++) {
      const ch = rowStr[c]
      state.board[r][c] =
        ch === '.' ? null : (Number(ch) as GameState['board'][0][0])
    }
  })
  return state
}

const key = (r: number, c: number): number => r * 5 + c

describe('is777Clear (Issue #108)', () => {
  it('M1: 横に 7 が 3 つ連続して消える場合は true', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.777.',
    ])
    expect(is777Clear(s, new Set([key(9, 1), key(9, 2), key(9, 3)]))).toBe(true)
  })

  it('M2: 縦に 7 が 3 つ連続して消える場合は true', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '..7..',
      '..7..',
      '..7..',
    ])
    expect(is777Clear(s, new Set([key(7, 2), key(8, 2), key(9, 2)]))).toBe(true)
  })

  it('M3: 7 が 2 つだけでは false (境界値)', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.77..',
    ])
    expect(is777Clear(s, new Set([key(9, 1), key(9, 2)]))).toBe(false)
  })

  it('M4: 7 が 4 つ連続すれば true', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '7777.',
    ])
    expect(
      is777Clear(s, new Set([key(9, 0), key(9, 1), key(9, 2), key(9, 3)]))
    ).toBe(true)
  })

  it('M5: 盤面に 7 が 3 つあっても、消去位置に含まれない 7 は数えない', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '777..',
    ])
    // 中央の 7 だけ消去位置に含まない → 連続は 1 個ずつに分断される。
    expect(is777Clear(s, new Set([key(9, 0), key(9, 2)]))).toBe(false)
  })

  it('M6: 合計 7 の通常消去 (3+4) では false', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.34..',
    ])
    expect(is777Clear(s, new Set([key(9, 1), key(9, 2)]))).toBe(false)
  })

  it('M7: 7 を 1 個含む合計 7 消去 (7 は単独) では false', () => {
    // 1+... ではなく、7 単独は特別ルール側。positions に 7 が 1 個だけ。
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '7....',
    ])
    expect(is777Clear(s, new Set([key(9, 0)]))).toBe(false)
  })

  it('M8: はみ出し 7 + 自列の 7 が 2 つで縦 3 連続になれば true', () => {
    const s = stateWith([
      '..7..',
      '..7..',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
    ])
    s.overflowBlock = { value: 7, col: 2 }
    expect(
      is777Clear(s, new Set([OVERFLOW_POSITION_KEY, key(0, 2), key(1, 2)]))
    ).toBe(true)
  })

  it('M9: 空の消去位置では false', () => {
    const s = stateWith(['777..'])
    expect(is777Clear(s, new Set())).toBe(false)
  })

  it('M10: 斜めの 7 の並びは連続ではない (false)', () => {
    const s = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '7....',
      '.7...',
      '..7..',
    ])
    expect(is777Clear(s, new Set([key(7, 0), key(8, 1), key(9, 2)]))).toBe(
      false
    )
  })
})

describe('advanceElapsedMs / formatElapsedMs (Issue #108)', () => {
  it('E1: 通常の加算', () => {
    expect(advanceElapsedMs(100, 16)).toBe(116)
    expect(advanceElapsedMs(0, 0)).toBe(0)
  })

  it('E2: 負・非有限の delta は無視し、負の蓄積は 0 に丸める', () => {
    expect(advanceElapsedMs(100, -5)).toBe(100)
    expect(advanceElapsedMs(100, Number.NaN)).toBe(100)
    expect(advanceElapsedMs(-50, 10)).toBe(10)
  })

  it('E3: 整形の境界値', () => {
    expect(formatElapsedMs(0)).toBe('0:00.000')
    expect(formatElapsedMs(999)).toBe('0:00.999')
    expect(formatElapsedMs(1000)).toBe('0:01.000')
    expect(formatElapsedMs(59999)).toBe('0:59.999')
    expect(formatElapsedMs(60000)).toBe('1:00.000')
    expect(formatElapsedMs(61001)).toBe('1:01.001')
    expect(formatElapsedMs(3661001)).toBe('61:01.001')
    expect(formatElapsedMs(-1)).toBe('0:00.000')
    expect(formatElapsedMs(1500.9)).toBe('0:01.500')
  })
})

describe('gameModeOf / gameDifficultyOf (Issue #108)', () => {
  it('N1: 未指定は既定値 (puzzle / easy) に正規化される', () => {
    const s = createInitialGameState()
    delete s.mode
    delete s.difficulty
    expect(gameModeOf(s)).toBe('puzzle')
    expect(gameDifficultyOf(s)).toBe('easy')
  })

  it('N2: 指定値はそのまま返る', () => {
    const s = createInitialGameState()
    s.mode = 'scoreAttack'
    s.difficulty = 'hard'
    expect(gameModeOf(s)).toBe('scoreAttack')
    expect(gameDifficultyOf(s)).toBe('hard')
  })
})

function puzzle(
  id: string,
  difficulty: PuzzleDefinition['difficulty'],
  mode: PuzzleDefinition['mode']
): PuzzleDefinition {
  return {
    id,
    title: id,
    cols: 5,
    rows: 10,
    board: Array.from({ length: 10 }, () => '.....'),
    difficulty,
    mode,
  }
}

describe('chooseStartingPuzzle (Issue #108)', () => {
  const pool = [
    puzzle('easy-single', 'easy', 'single'),
    puzzle('easy-versus', 'easy', 'versus'),
    puzzle('hard-single', 'hard', 'single'),
  ]

  it('P1: 難易度と用途の両方が一致するお題を選ぶ', () => {
    expect(chooseStartingPuzzle(pool, 'easy', true, () => 0)?.id).toBe(
      'easy-versus'
    )
    expect(chooseStartingPuzzle(pool, 'hard', false, () => 0)?.id).toBe(
      'hard-single'
    )
  })

  it('P2: 用途一致が無ければ難易度一致へフォールバックする', () => {
    expect(chooseStartingPuzzle(pool, 'hard', true, () => 0)?.id).toBe(
      'hard-single'
    )
  })

  it('P3: 難易度一致も無ければ全お題へフォールバックする', () => {
    expect(chooseStartingPuzzle(pool, 'normal', false, () => 0)?.id).toBe(
      'easy-single'
    )
  })

  it('P4: RNG の境界 (0 は先頭、1 未満の最大は末尾、1 以上は末尾にクランプ)', () => {
    const two = [puzzle('a', 'easy', 'single'), puzzle('b', 'easy', 'single')]
    expect(chooseStartingPuzzle(two, 'easy', false, () => 0)?.id).toBe('a')
    expect(chooseStartingPuzzle(two, 'easy', false, () => 0.999)?.id).toBe('b')
    expect(chooseStartingPuzzle(two, 'easy', false, () => 1)?.id).toBe('b')
    expect(chooseStartingPuzzle(two, 'easy', false, () => -1)?.id).toBe('a')
  })

  it('P5: お題が空なら null', () => {
    expect(chooseStartingPuzzle([], 'easy', false, () => 0)).toBeNull()
  })
})

describe('runChain の shouldStopAfterStep (Issue #108)', () => {
  // 土台: col2 に 7,7,(3),7 と並び、row8 の 3+4 が 1 段目で消えると
  // 重力で 7 が 3 つ縦に揃って 2 段目が成立する盤面。
  const chainBoard = (): GameState =>
    stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '..7..',
      '..7..',
      '..34.',
      '..7..',
    ])

  it('S1: true を返すステップで連鎖が打ち切られ、後続ステップは進まない', async () => {
    const s = chainBoard()
    const result = await runChain(s, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      shouldStopAfterStep: () => true,
    })
    expect(result.chainLevel).toBe(1)
    // 1 段目 (3+4) だけが消え、重力で揃った 777 は残る。
    expect([s.board[7][2], s.board[8][2], s.board[9][2]]).toEqual([7, 7, 7])
    expect(s.board[8][3]).toBeNull()
  })

  it('S2: フック未指定では従来通り最後まで連鎖する', async () => {
    const s = chainBoard()
    const result = await runChain(s, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.chainLevel).toBe(2)
    expect(s.board.flat().every(c => c === null)).toBe(true)
  })
})
