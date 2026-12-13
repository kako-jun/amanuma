/**
 * ゲームモード純粋ロジックの境界値テスト (Issue #108、Issue #148 で改訂)。
 *
 * 対象: タイムアタッククリア判定 (isTimeAttackCleared) / 経過時間 /
 * 開始盤面選択 / モード・難易度の正規化。
 * いずれも GameState と引数だけに依存する純粋関数。
 *
 * Issue #148: 「777 成立でラン終了」は廃止されたため、is777Clear の
 * テスト (M1–M10、TD108-777-04…09、TD108-BUG-01) と
 * shouldStopAfterStep のテスト (S1、TD108-777-12) は削除した
 * (777-05)。777 が通常の消去メカニクスとして残ることは board.test.ts
 * の CLR-* が固定する (777-04)。不在の積極的な実行時テストは置かない。
 */
import { describe, expect, it } from 'vitest'
import {
  createEmptyBoard,
  createInitialGameState,
  type GameState,
} from '../types/GameState'
import type { PuzzleDefinition } from '../types/Puzzle'
import { countSevens } from './board'
import { runChain } from './ChainRunner'
import {
  advanceElapsedMs,
  chooseStartingPuzzle,
  DEFAULT_GAME_MODE,
  formatElapsedMs,
  gameDifficultyOf,
  gameModeOf,
  isTimeAttackCleared,
} from './mode'
import { formatElapsedMs as canonicalFormatElapsedMs } from './scoreDisplay'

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

describe('advanceElapsedMs 追加観点 (TD108, Issue #108)', () => {
  it('TD108-TIME-04: advanceElapsedMs の Infinity / NaN 境界', () => {
    // 非有限の蓄積値は 0 として扱い、有限の delta だけが加わる。
    expect(advanceElapsedMs(Number.POSITIVE_INFINITY, 10)).toBe(10)
    expect(advanceElapsedMs(Number.NaN, 10)).toBe(10)
    expect(advanceElapsedMs(Number.NaN, Number.NaN)).toBe(0)
    // 非有限の delta は無視される。
    expect(advanceElapsedMs(100, Number.POSITIVE_INFINITY)).toBe(100)
    expect(advanceElapsedMs(100, Number.NEGATIVE_INFINITY)).toBe(100)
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

  it('E3b: mode の formatElapsedMs は scoreDisplay の正典関数の再エクスポートそのもの (Issue #236)', () => {
    expect(formatElapsedMs).toBe(canonicalFormatElapsedMs)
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
  it('DEF-02 (旧 N1): 未指定は既定値 (timeAttack / easy) に正規化され、DEFAULT_GAME_MODE は timeAttack', () => {
    const s = createInitialGameState()
    delete s.mode
    delete s.difficulty
    expect(gameModeOf(s)).toBe('timeAttack')
    expect(gameDifficultyOf(s)).toBe('easy')
    expect(DEFAULT_GAME_MODE).toBe('timeAttack')
  })

  it('DEF-01: createInitialGameState() の既定は timeAttack / easy / elapsedMs 0 / playing', () => {
    const s = createInitialGameState()
    expect(s.mode).toBe('timeAttack')
    expect(s.difficulty).toBe('easy')
    expect(s.elapsedMs).toBe(0)
    expect(s.status).toBe('playing')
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

describe('runChain は 777 でも打ち切られない (Issue #148、777-02 の純粋関数版)', () => {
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

  it('S2 (改訂): 打ち切りフックは廃止され、777 を含む連鎖は最後まで進む', async () => {
    const s = chainBoard()
    const result = await runChain(s, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.chainLevel).toBe(2)
    expect(s.board.flat().every(c => c === null)).toBe(true)
  })

  it('TD108-DIFF-01: RNG は厳密プール内でのみ適用される (easy/single の末尾)', () => {
    const exactPool = [
      puzzle('easy-single-a', 'easy', 'single'),
      puzzle('easy-single-b', 'easy', 'single'),
      puzzle('hard-single-c', 'hard', 'single'),
    ]
    expect(chooseStartingPuzzle(exactPool, 'easy', false, () => 0.99)?.id).toBe(
      'easy-single-b'
    )
  })

  it('TD108-DIFF-02: RNG インデックスはフォールバックプール内でも適用される', () => {
    // 難易度一致フォールバック: hard のお題は versus のみ 2 件。
    const hardVersus = [
      puzzle('hard-versus-a', 'hard', 'versus'),
      puzzle('hard-versus-b', 'hard', 'versus'),
    ]
    expect(
      chooseStartingPuzzle(hardVersus, 'hard', false, () => 0.99)?.id
    ).toBe('hard-versus-b')
    // 全お題フォールバック: 要求した難易度のお題が無い。
    const easyOnly = [
      puzzle('easy-a', 'easy', 'single'),
      puzzle('easy-b', 'easy', 'versus'),
    ]
    expect(
      chooseStartingPuzzle(easyOnly, 'normal', false, () => 0.99)?.id
    ).toBe('easy-b')
  })

  it('TD108-DIFF-03: 未分類のお題は全お題フォールバックで選ばれうる', () => {
    const unclassified: PuzzleDefinition[] = [
      {
        id: 'plain',
        title: 'plain',
        cols: 5,
        rows: 10,
        board: Array.from({ length: 10 }, () => '.....'),
      },
    ]
    expect(chooseStartingPuzzle(unclassified, 'hard', true, () => 0)?.id).toBe(
      'plain'
    )
  })

  it('TD108-DIFF-04: 選択は決定的で純粋 (RNG は 1 回だけ呼ばれ、入力は変わらない)', () => {
    const input = [
      puzzle('a', 'easy', 'single'),
      puzzle('b', 'easy', 'single'),
      puzzle('c', 'hard', 'versus'),
    ]
    const snapshot = [...input]
    let calls = 0
    const rng = (): number => {
      calls++
      return 0.5
    }
    const first = chooseStartingPuzzle(input, 'easy', false, rng)
    expect(calls).toBe(1)
    const second = chooseStartingPuzzle(input, 'easy', false, rng)
    expect(calls).toBe(2)
    expect(second).toBe(first)
    expect(input).toEqual(snapshot)
    expect(input.map(p => p.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('isTimeAttackCleared (Issue #148、SA-05)', () => {
  it('SA-05: scoreAttack + 7 ゼロ → false、timeAttack + 7 ゼロ → true、timeAttack + 7 あり → false', () => {
    const zero = stateWith([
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
    zero.mode = 'scoreAttack'
    expect(countSevens(zero)).toBe(0)
    expect(isTimeAttackCleared(zero)).toBe(false)

    zero.mode = 'timeAttack'
    expect(isTimeAttackCleared(zero)).toBe(true)

    const withSeven = stateWith([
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
    withSeven.mode = 'timeAttack'
    expect(isTimeAttackCleared(withSeven)).toBe(false)
    // はみ出しの 7 も数える (countSevens は盤面 + はみ出し)。
    const overflowSeven = stateWith([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
    ])
    overflowSeven.mode = 'timeAttack'
    overflowSeven.overflowCells = [{ value: 7, col: 0, row: -1 }]
    expect(isTimeAttackCleared(overflowSeven)).toBe(false)
    // 注: 7 ゼロの timeAttack が純粋関数レベルで true になるのは仕様通り。
    // 「最初から 7 が無い盤面をクリアにしない」ゲートは PlayerBoard 側
    // (固定前スナップショット) が担う (EDGE-01 / EDGE-02 / EDGE-09)。
  })
})
