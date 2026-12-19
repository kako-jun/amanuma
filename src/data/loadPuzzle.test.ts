/**
 * お題 → GameState 変換の Next キューテスト (Issue #68)。
 *
 * お題の `nextBlocks` から GameState の Next キュー (長さ 2) が
 * どう作られるかを固定する (Issue #110 で各値は 1 セルピースになる):
 * - 2 要素あればそのまま「次に落ちるブロック」「その次のブロック」になる。
 * - 1 要素しかなければ 2 番目は `1` にフォールバックする。
 * - 省略時は [1, 1]。
 * - 3 要素以上あっても先頭 2 つだけが使われる。
 */
import { describe, expect, it } from 'vitest'
import {
  buildGameStateFromPuzzle,
  listPuzzles,
  listPuzzlesByDifficulty,
  listPuzzlesByMode,
  PuzzleRotation,
} from './loadPuzzle'
import type { PuzzleDefinition } from '../types/Puzzle'
import type { BlockValue } from '../types/GameState'
import { singleCellPiece } from '../game/piece'
import { chooseStartingPuzzle } from '../game/mode'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'
import type { GameDifficulty, GameMode } from '../types/GameState'

/** 最小の妥当なお題 (空盤面 5x10)。 */
function makePuzzle(
  overrides: Partial<PuzzleDefinition> = {}
): PuzzleDefinition {
  return {
    id: 'test-puzzle',
    title: 'テストお題',
    cols: 5,
    rows: 10,
    board: Array.from({ length: 10 }, () => '.....'),
    ...overrides,
  }
}

describe('buildGameStateFromPuzzle の Next キュー (Issue #68)', () => {
  it('I1: nextBlocks が 2 要素あればそのままキューになる', () => {
    const result = buildGameStateFromPuzzle(makePuzzle({ nextBlocks: [3, 5] }))
    expect(result.ok).toBe(true)
    if (result.ok)
      expect(result.state.nextBlocks).toEqual([
        singleCellPiece(3),
        singleCellPiece(5),
      ])
  })

  it('I2: nextBlocks が 1 要素だけなら 2 番目は 1 にフォールバックする', () => {
    const result = buildGameStateFromPuzzle(makePuzzle({ nextBlocks: [4] }))
    expect(result.ok).toBe(true)
    if (result.ok)
      expect(result.state.nextBlocks).toEqual([
        singleCellPiece(4),
        singleCellPiece(1),
      ])
  })

  it('I3: nextBlocks 省略時は [1, 1] になる', () => {
    const result = buildGameStateFromPuzzle(makePuzzle())
    expect(result.ok).toBe(true)
    if (result.ok)
      expect(result.state.nextBlocks).toEqual([
        singleCellPiece(1),
        singleCellPiece(1),
      ])
  })

  it('I4: nextBlocks が 3 要素あっても先頭 2 つだけが使われる', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({ nextBlocks: [2, 6, 7] })
    )
    expect(result.ok).toBe(true)
    if (result.ok)
      expect(result.state.nextBlocks).toEqual([
        singleCellPiece(2),
        singleCellPiece(6),
      ])
  })
})

describe('buildGameStateFromPuzzle の state 独立性 (Issue #87)', () => {
  it('I5: 同じお題への 2 回の呼び出しは盤面配列を共有しない独立した state を返す', () => {
    const puzzle = makePuzzle({
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '12345',
      ],
      nextBlocks: [3, 5],
    })
    const a = buildGameStateFromPuzzle(puzzle)
    const b = buildGameStateFromPuzzle(puzzle)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return

    expect(a.state).not.toBe(b.state)
    expect(a.state.board).not.toBe(b.state.board)
    expect(a.state.board[9]).not.toBe(b.state.board[9])
    expect(a.state.nextBlocks).not.toBe(b.state.nextBlocks)
    expect(a.state.board).toEqual(b.state.board)

    // 片方への書き換えがもう片方に見えないこと。
    a.state.board[9][0] = 7
    a.state.nextBlocks[0] = singleCellPiece(7)
    expect(b.state.board[9][0]).toBe(1)
    expect(b.state.nextBlocks).toEqual([singleCellPiece(3), singleCellPiece(5)])
  })
})

describe('対戦の公平性の前提 (Issue #147)', () => {
  it('TD147-02: 対戦お題の構築直後 state は fallingBlock が null で Next キューが 2 つ揃っている', () => {
    // 公平性は「両 state とも fallingBlock 未設定で開始する」前提の上に
    // 立つ (spawnInitialBlocks は fallingBlock 済みの state には no-op で、
    // 片方だけスポーン済みだと消費 index がずれる)。対戦で使うお題は
    // 全てこの前提を満たすことを固定する。
    const battlePuzzles = listPuzzlesByMode('battle')
    expect(battlePuzzles.length).toBeGreaterThan(0)
    for (const puzzle of battlePuzzles) {
      const result = buildGameStateFromPuzzle(puzzle)
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.state.fallingBlock).toBeNull()
      expect(result.state.nextBlocks).toHaveLength(2)
    }
  })
})

describe('お題の分類 (Issue #53)', () => {
  it('C1: difficulty が不正な値なら ok: false を返す', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'extreme' as PuzzleDefinition['difficulty'],
      })
    )
    expect(result.ok).toBe(false)
  })

  it('C2: mode が不正な値なら ok: false を返す', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({ mode: 'coop' as PuzzleDefinition['mode'] })
    )
    expect(result.ok).toBe(false)
  })

  it('C3: difficulty / mode が妥当な値なら ok: true を返す', () => {
    const result = buildGameStateFromPuzzle(
      makePuzzle({ difficulty: 'hard', mode: 'battle' })
    )
    expect(result.ok).toBe(true)
  })

  it('C4: 難易度で絞り込める', () => {
    expect(listPuzzlesByDifficulty('easy').map(p => p.id)).toEqual([
      'tutorial-01',
      'easy-01',
      'easy-02',
      'easy-03',
      'easy-04',
      'easy-05',
      'easy-06',
      'easy-07',
    ])
    expect(listPuzzlesByDifficulty('normal')).toHaveLength(8)
    expect(listPuzzlesByDifficulty('hard')).toHaveLength(8)
  })

  it('C5: 用途で絞り込める', () => {
    expect(listPuzzlesByMode('single')).toHaveLength(12)
    expect(listPuzzlesByMode('battle')).toHaveLength(12)
  })

  it('C6: 収録お題は全て分類を持ち、検証を通る', () => {
    const puzzles = listPuzzles()
    expect(puzzles).toHaveLength(24)
    for (const puzzle of puzzles) {
      expect(puzzle.difficulty).toBeDefined()
      expect(puzzle.mode).toBeDefined()
      expect(buildGameStateFromPuzzle(puzzle).ok).toBe(true)
    }
  })
})

describe('収録お題データの整合性 (Issue #53)', () => {
  // Issue #361: お題プールは 24 件 (難易度×用途ごとに 4 件)。
  const EXPECTED_IDS = [
    'tutorial-01',
    'tutorial-02',
    'tutorial-03',
    'easy-01',
    'easy-02',
    'easy-03',
    'easy-04',
    'easy-05',
    'easy-06',
    'easy-07',
    'normal-01',
    'normal-02',
    'normal-03',
    'normal-04',
    'normal-05',
    'normal-06',
    'hard-01',
    'hard-02',
    'hard-03',
    'hard-04',
    'hard-05',
    'hard-06',
    'hard-07',
    'hard-08',
  ] as const
  const EXPECTED_CLASSIFICATION: Record<
    string,
    { difficulty: string; mode: string }
  > = {
    'tutorial-01': { difficulty: 'easy', mode: 'single' },
    'tutorial-02': { difficulty: 'normal', mode: 'single' },
    'tutorial-03': { difficulty: 'normal', mode: 'battle' },
    'easy-01': { difficulty: 'easy', mode: 'single' },
    'easy-02': { difficulty: 'easy', mode: 'battle' },
    'easy-03': { difficulty: 'easy', mode: 'single' },
    'easy-04': { difficulty: 'easy', mode: 'single' },
    'easy-05': { difficulty: 'easy', mode: 'battle' },
    'easy-06': { difficulty: 'easy', mode: 'battle' },
    'easy-07': { difficulty: 'easy', mode: 'battle' },
    'normal-01': { difficulty: 'normal', mode: 'single' },
    'normal-02': { difficulty: 'normal', mode: 'battle' },
    'normal-03': { difficulty: 'normal', mode: 'single' },
    'normal-04': { difficulty: 'normal', mode: 'single' },
    'normal-05': { difficulty: 'normal', mode: 'battle' },
    'normal-06': { difficulty: 'normal', mode: 'battle' },
    'hard-01': { difficulty: 'hard', mode: 'single' },
    'hard-02': { difficulty: 'hard', mode: 'battle' },
    'hard-03': { difficulty: 'hard', mode: 'single' },
    'hard-04': { difficulty: 'hard', mode: 'single' },
    'hard-05': { difficulty: 'hard', mode: 'single' },
    'hard-06': { difficulty: 'hard', mode: 'battle' },
    'hard-07': { difficulty: 'hard', mode: 'battle' },
    'hard-08': { difficulty: 'hard', mode: 'battle' },
  }
  const EXPECTED_TARGET_COUNTS = [
    2, 3, 2, 1, 1, 2, 2, 1, 1, 2, 3, 2, 2, 3, 3, 3, 4, 3, 3, 3, 4, 3, 4, 3,
  ]
  const EXPECTED_FILLED_ROWS = [
    3, 3, 4, 3, 3, 3, 2, 2, 3, 3, 4, 4, 4, 4, 4, 3, 5, 5, 5, 5, 5, 5, 5, 5,
  ]
  const EXPECTED_FILLED_CELLS = [
    11, 12, 13, 12, 11, 13, 10, 10, 12, 12, 14, 14, 12, 15, 13, 12, 18, 19, 21,
    21, 18, 20, 18, 22,
  ]
  // お題の nextBlocks (値) は構築時に 1 セルピースへ変換される (Issue #110)。
  const EXPECTED_NEXT_BLOCKS = [
    [3, 4],
    [2, 1],
    [1, 2],
    [2, 3],
    [1, 2],
    [4, 1],
    [1, 1],
    [1, 3],
    [1, 2],
    [1, 5],
    [3, 1],
    [2, 1],
    [1, 2],
    [5, 1],
    [3, 1],
    [4, 2],
    [1, 3],
    [4, 2],
    [5, 3],
    [2, 1],
    [4, 2],
    [6, 6],
    [4, 5],
    [5, 2],
  ].map(([first, second]) => [
    singleCellPiece(first as BlockValue),
    singleCellPiece(second as BlockValue),
  ])

  it('D1: id は一意で期待セットと一致し、listPuzzles() は宣言順に全 24 件を返す', () => {
    const puzzles = listPuzzles()
    const ids = puzzles.map(p => p.id)
    expect(ids).toEqual([...EXPECTED_IDS])
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(ids)).toEqual(new Set(EXPECTED_IDS))
  })

  it('D2: targetBlocks は盤面の 7 の座標集合とちょうど一致し、件数も一致する', () => {
    const puzzles = listPuzzles()
    puzzles.forEach((puzzle, idx) => {
      const sevenCoords: string[] = []
      puzzle.board.forEach((rowStr, r) => {
        for (let c = 0; c < rowStr.length; c++) {
          if (rowStr[c] === '7') sevenCoords.push(`${r},${c}`)
        }
      })
      const targetCoords = (puzzle.targetBlocks ?? []).map(
        t => `${t.row},${t.col}`
      )
      expect(new Set(targetCoords).size).toBe(targetCoords.length)
      expect([...targetCoords].sort()).toEqual([...sevenCoords].sort())
      expect(targetCoords).toHaveLength(EXPECTED_TARGET_COUNTS[idx])
      expect(sevenCoords).toHaveLength(EXPECTED_TARGET_COUNTS[idx])
    })
  })

  it('D3: 各お題の difficulty / mode の組が期待通りである', () => {
    for (const puzzle of listPuzzles()) {
      const expected = EXPECTED_CLASSIFICATION[puzzle.id]
      expect(expected).toBeDefined()
      expect(puzzle.difficulty).toBe(expected.difficulty)
      expect(puzzle.mode).toBe(expected.mode)
    }
  })

  it('D4: 全盤面が 5x10 で、構築した board が文字列とセル単位で一致する', () => {
    listPuzzles().forEach((puzzle, idx) => {
      expect(puzzle.cols).toBe(5)
      expect(puzzle.rows).toBe(10)
      expect(puzzle.board).toHaveLength(10)
      for (const rowStr of puzzle.board) expect(rowStr).toHaveLength(5)

      const result = buildGameStateFromPuzzle(puzzle)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.state.board).toHaveLength(10)
      let filled = 0
      for (let r = 0; r < 10; r++) {
        expect(result.state.board[r]).toHaveLength(5)
        for (let c = 0; c < 5; c++) {
          const ch = puzzle.board[r][c]
          const expectedCell = ch === '.' ? null : Number(ch)
          expect(result.state.board[r][c]).toBe(expectedCell)
          if (ch !== '.') filled++
        }
      }
      expect(filled).toBe(EXPECTED_FILLED_CELLS[idx])
    })
  })

  it('D5: どの列も完全には埋まっていない (各列に空セルが少なくとも 1 つある)', () => {
    for (const puzzle of listPuzzles()) {
      for (let c = 0; c < puzzle.cols; c++) {
        const column = puzzle.board.map(rowStr => rowStr[c])
        expect(column).toContain('.')
      }
    }
  })

  it('D6: 構築した state の初期値と result.puzzle が正しい', () => {
    for (const puzzle of listPuzzles()) {
      const result = buildGameStateFromPuzzle(puzzle)
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      expect(result.state.status).toBe('playing')
      expect(result.state.score).toBe(0)
      expect(result.state.chainCount).toBe(0)
      expect(result.state.fallingBlock).toBeNull()
      expect(result.puzzle).toBe(puzzle)
    }
  })

  it('D7: フィルタが期待通りの id リストを返す', () => {
    expect(listPuzzlesByDifficulty('normal').map(p => p.id)).toEqual([
      'tutorial-02',
      'tutorial-03',
      'normal-01',
      'normal-02',
      'normal-03',
      'normal-04',
      'normal-05',
      'normal-06',
    ])
    expect(listPuzzlesByDifficulty('hard').map(p => p.id)).toEqual([
      'hard-01',
      'hard-02',
      'hard-03',
      'hard-04',
      'hard-05',
      'hard-06',
      'hard-07',
      'hard-08',
    ])
    expect(listPuzzlesByMode('single').map(p => p.id)).toEqual([
      'tutorial-01',
      'tutorial-02',
      'easy-01',
      'easy-03',
      'easy-04',
      'normal-01',
      'normal-03',
      'normal-04',
      'hard-01',
      'hard-03',
      'hard-04',
      'hard-05',
    ])
    expect(listPuzzlesByMode('battle').map(p => p.id)).toEqual([
      'tutorial-03',
      'easy-02',
      'easy-05',
      'easy-06',
      'easy-07',
      'normal-02',
      'normal-05',
      'normal-06',
      'hard-02',
      'hard-06',
      'hard-07',
      'hard-08',
    ])
  })

  it('D8: 難易度リスト同士・用途リスト同士は疎で、合併すると全 24 件になる', () => {
    const byDifficulty = (['easy', 'normal', 'hard'] as const).map(d =>
      listPuzzlesByDifficulty(d).map(p => p.id)
    )
    for (let i = 0; i < byDifficulty.length; i++) {
      for (let j = i + 1; j < byDifficulty.length; j++) {
        expect(
          byDifficulty[i].filter(id => byDifficulty[j].includes(id))
        ).toEqual([])
      }
    }
    expect(new Set(byDifficulty.flat())).toEqual(new Set(EXPECTED_IDS))
    expect(byDifficulty.flat()).toHaveLength(24)

    const byMode = (['single', 'battle'] as const).map(m =>
      listPuzzlesByMode(m).map(p => p.id)
    )
    expect(byMode[0].filter(id => byMode[1].includes(id))).toEqual([])
    expect(new Set(byMode.flat())).toEqual(new Set(EXPECTED_IDS))
    expect(byMode.flat()).toHaveLength(24)
  })

  it('D9: 難易度 x 用途のクロス集計が期待通りである', () => {
    const cross = (
      difficulty: 'easy' | 'normal' | 'hard',
      mode: 'single' | 'battle'
    ) => listPuzzlesByDifficulty(difficulty).filter(p => p.mode === mode).length
    // Issue #361: 難易度 × 用途ごとに 4 件ずつ。
    expect(cross('easy', 'single')).toBe(4)
    expect(cross('easy', 'battle')).toBe(4)
    expect(cross('normal', 'single')).toBe(4)
    expect(cross('normal', 'battle')).toBe(4)
    expect(cross('hard', 'single')).toBe(4)
    expect(cross('hard', 'battle')).toBe(4)
  })

  it('D10: 難易度勾配 (平均ターゲット数・平均充填行数・範囲・充填行数スナップショット)', () => {
    const puzzles = listPuzzles()
    const groups = {
      easy: puzzles.filter(p => p.difficulty === 'easy'),
      normal: puzzles.filter(p => p.difficulty === 'normal'),
      hard: puzzles.filter(p => p.difficulty === 'hard'),
    }
    const mean = (values: number[]) =>
      values.reduce((a, b) => a + b, 0) / values.length
    const targetCounts = (list: typeof puzzles) =>
      list.map(p => (p.targetBlocks ?? []).length)
    const filledRows = (list: typeof puzzles) =>
      list.map(p => p.board.filter(rowStr => rowStr !== '.....').length)

    const meanTargets = {
      easy: mean(targetCounts(groups.easy)),
      normal: mean(targetCounts(groups.normal)),
      hard: mean(targetCounts(groups.hard)),
    }
    expect(meanTargets.easy).toBeCloseTo(1.5)
    expect(meanTargets.normal).toBeCloseTo(2.625)
    expect(meanTargets.hard).toBeCloseTo(3.375)
    expect(meanTargets.easy).toBeLessThan(meanTargets.normal)
    expect(meanTargets.normal).toBeLessThan(meanTargets.hard)

    const meanFilledRows = {
      easy: mean(filledRows(groups.easy)),
      normal: mean(filledRows(groups.normal)),
      hard: mean(filledRows(groups.hard)),
    }
    expect(meanFilledRows.easy).toBeCloseTo(2.75)
    expect(meanFilledRows.normal).toBeCloseTo(3.75)
    expect(meanFilledRows.hard).toBeCloseTo(5)
    expect(meanFilledRows.easy).toBeLessThan(meanFilledRows.normal)
    expect(meanFilledRows.normal).toBeLessThan(meanFilledRows.hard)

    // Issue #361 の難易度パラメータ: easy の 7 は 1〜2 個。
    for (const p of groups.easy) {
      const n = (p.targetBlocks ?? []).length
      expect(n).toBeGreaterThanOrEqual(1)
      expect(n).toBeLessThanOrEqual(2)
    }
    for (const p of groups.normal) {
      const n = (p.targetBlocks ?? []).length
      expect(n).toBeGreaterThanOrEqual(2)
      expect(n).toBeLessThanOrEqual(3)
    }
    for (const p of groups.hard) {
      const n = (p.targetBlocks ?? []).length
      expect(n).toBeGreaterThanOrEqual(3)
      expect(n).toBeLessThanOrEqual(4)
    }

    expect(filledRows(puzzles)).toEqual(EXPECTED_FILLED_ROWS)
  })

  it('D11: フィルタは純粋で順序安定であり、listPuzzles() に影響しない', () => {
    const first = listPuzzlesByDifficulty('normal').map(p => p.id)
    const second = listPuzzlesByDifficulty('normal').map(p => p.id)
    expect(second).toEqual(first)
    const firstMode = listPuzzlesByMode('battle').map(p => p.id)
    const secondMode = listPuzzlesByMode('battle').map(p => p.id)
    expect(secondMode).toEqual(firstMode)
    expect(listPuzzles().map(p => p.id)).toEqual([...EXPECTED_IDS])

    // フィルタ結果は毎回新しい配列であり、返り値への変更が元に漏れない。
    const filteredA = listPuzzlesByDifficulty('normal')
    const filteredB = listPuzzlesByDifficulty('normal')
    expect(filteredA).not.toBe(filteredB)
    const filteredModeA = listPuzzlesByMode('battle')
    const filteredModeB = listPuzzlesByMode('battle')
    expect(filteredModeA).not.toBe(filteredModeB)

    const mutated = filteredA as unknown as PuzzleDefinition[]
    mutated.pop()
    expect(mutated.map(p => p.id)).toHaveLength(7)
    expect(listPuzzles().map(p => p.id)).toEqual([...EXPECTED_IDS])
    expect(listPuzzlesByDifficulty('normal').map(p => p.id)).toEqual(first)
    expect(listPuzzlesByMode('battle').map(p => p.id)).toEqual(firstMode)
  })

  it('D12: battle リストのローテーションが順送りで循環する', () => {
    const rotation = new PuzzleRotation(listPuzzlesByMode('battle'))
    expect(rotation.current().id).toBe('tutorial-03')
    expect(rotation.next().id).toBe('easy-02')
    expect(rotation.next().id).toBe('easy-05')
    expect(rotation.next().id).toBe('easy-06')
    expect(rotation.next().id).toBe('easy-07')
    expect(rotation.next().id).toBe('normal-02')
    expect(rotation.next().id).toBe('normal-05')
    expect(rotation.next().id).toBe('normal-06')
    expect(rotation.next().id).toBe('hard-02')
    expect(rotation.next().id).toBe('hard-06')
    expect(rotation.next().id).toBe('hard-07')
    expect(rotation.next().id).toBe('hard-08')
    expect(rotation.next().id).toBe('tutorial-03')
  })

  it('D13: hard リストのローテーションが順送りで循環する', () => {
    const rotation = new PuzzleRotation(listPuzzlesByDifficulty('hard'))
    expect(rotation.current().id).toBe('hard-01')
    expect(rotation.next().id).toBe('hard-02')
    expect(rotation.next().id).toBe('hard-03')
    expect(rotation.next().id).toBe('hard-04')
    expect(rotation.next().id).toBe('hard-05')
    expect(rotation.next().id).toBe('hard-06')
    expect(rotation.next().id).toBe('hard-07')
    expect(rotation.next().id).toBe('hard-08')
    expect(rotation.next().id).toBe('hard-01')
  })

  it('D14: スタブ rng 0 は先頭、0.999 は末尾を選ぶ', () => {
    const battle = listPuzzlesByMode('battle')
    expect(new PuzzleRotation(battle, () => 0).random().id).toBe('tutorial-03')
    expect(new PuzzleRotation(battle, () => 0.999).random().id).toBe('hard-08')
  })

  it('D15: デフォルトのローテーションは tutorial-01 から始まり 24 回で一周する', () => {
    const rotation = new PuzzleRotation()
    expect(rotation.current().id).toBe('tutorial-01')
    const visited: string[] = []
    for (let i = 0; i < 24; i++) visited.push(rotation.next().id)
    expect(visited).toEqual([
      'tutorial-02',
      'tutorial-03',
      'easy-01',
      'easy-02',
      'easy-03',
      'easy-04',
      'easy-05',
      'easy-06',
      'easy-07',
      'normal-01',
      'normal-02',
      'normal-03',
      'normal-04',
      'normal-05',
      'normal-06',
      'hard-01',
      'hard-02',
      'hard-03',
      'hard-04',
      'hard-05',
      'hard-06',
      'hard-07',
      'hard-08',
      'tutorial-01',
    ])
    expect(rotation.current().id).toBe('tutorial-01')
  })

  it('D16: 収録お題の構築した nextBlocks が期待通りである', () => {
    listPuzzles().forEach((puzzle, idx) => {
      const result = buildGameStateFromPuzzle(puzzle)
      expect(result.ok).toBe(true)
      if (result.ok)
        expect(result.state.nextBlocks).toEqual(EXPECTED_NEXT_BLOCKS[idx])
    })
  })

  it('D27: 収録お題の nextBlocks 全体が puzzles.json の配列と一致し、全値が 1〜6 の範囲内である', () => {
    const EXPECTED_FULL_NEXT_BLOCKS: Record<string, number[]> = {
      'tutorial-01': [3, 4, 2, 1, 5],
      'tutorial-02': [2, 1, 3, 4, 1, 2, 5],
      'tutorial-03': [1, 2, 1, 2, 3, 4],
      'easy-01': [2, 3, 1, 4, 2],
      'easy-02': [1, 2, 3, 1, 2, 4],
      'easy-03': [4, 1, 3, 2, 2, 3],
      'easy-04': [1, 1, 1, 1, 4, 1],
      'easy-05': [1, 3, 4, 3, 1, 1],
      'easy-06': [1, 2, 3, 2, 3, 5],
      'easy-07': [1, 5, 2, 2, 4, 5],
      'normal-01': [3, 1, 2, 4, 1, 2, 5],
      'normal-02': [2, 1, 4, 3, 2, 1],
      'normal-03': [1, 2, 2, 3, 3, 4],
      'normal-04': [5, 1, 2, 4, 5, 1],
      'normal-05': [3, 1, 1, 2, 1, 4],
      'normal-06': [4, 2, 1, 4, 4, 6],
      'hard-01': [1, 3, 2, 5, 4, 1, 2],
      'hard-02': [4, 2, 1, 3, 5, 2],
      'hard-03': [5, 3, 3, 3, 5, 1],
      'hard-04': [2, 1, 3, 1, 4, 1],
      'hard-05': [4, 2, 4, 1, 1, 3],
      'hard-06': [6, 6, 4, 1, 3, 3],
      'hard-07': [4, 5, 5, 5, 2, 1],
      'hard-08': [5, 2, 3, 3, 5, 5],
    }
    const puzzles = listPuzzles()
    expect(puzzles.map(p => p.id)).toEqual(
      Object.keys(EXPECTED_FULL_NEXT_BLOCKS)
    )
    for (const puzzle of puzzles) {
      expect(puzzle.nextBlocks).toEqual(EXPECTED_FULL_NEXT_BLOCKS[puzzle.id])
      for (const value of puzzle.nextBlocks ?? []) {
        expect(value).toBeGreaterThanOrEqual(1)
        expect(value).toBeLessThanOrEqual(6)
      }
    }
  })
})

describe('分類の後方互換と検証の厳密さ (Issue #53)', () => {
  it('D17: 分類が無い / 片方だけ / 両方 undefined のお題は検証を通る', () => {
    expect(buildGameStateFromPuzzle(makePuzzle()).ok).toBe(true)
    expect(
      buildGameStateFromPuzzle(makePuzzle({ difficulty: 'easy' })).ok
    ).toBe(true)
    expect(buildGameStateFromPuzzle(makePuzzle({ mode: 'battle' })).ok).toBe(
      true
    )
    expect(
      buildGameStateFromPuzzle(
        makePuzzle({ difficulty: undefined, mode: undefined })
      ).ok
    ).toBe(true)
  })

  it('D18: difficulty の型違いの値は throw せず ok: false になる (null は拒否)', () => {
    const badValues: unknown[] = [null, 1, 0, true, '', ['easy'], {}]
    for (const value of badValues) {
      let result: ReturnType<typeof buildGameStateFromPuzzle> | undefined
      expect(() => {
        result = buildGameStateFromPuzzle(
          makePuzzle({
            difficulty: value as unknown as PuzzleDefinition['difficulty'],
          })
        )
      }).not.toThrow()
      expect(result?.ok).toBe(false)
    }
  })

  it('D19: mode の型違いの値は throw せず ok: false になる (null は拒否)', () => {
    const badValues: unknown[] = [null, 1, false, '', ['single'], {}]
    for (const value of badValues) {
      let result: ReturnType<typeof buildGameStateFromPuzzle> | undefined
      expect(() => {
        result = buildGameStateFromPuzzle(
          makePuzzle({
            mode: value as unknown as PuzzleDefinition['mode'],
          })
        )
      }).not.toThrow()
      expect(result?.ok).toBe(false)
    }
  })

  it('D20: difficulty は完全一致のみ受理する (大文字・空白・綴り違いは拒否)', () => {
    const badValues = [
      'EASY',
      'Easy',
      'HARD',
      ' easy',
      'easy ',
      'normal ',
      'eas',
      'hardd',
    ]
    for (const value of badValues) {
      const result = buildGameStateFromPuzzle(
        makePuzzle({
          difficulty: value as PuzzleDefinition['difficulty'],
        })
      )
      expect(result.ok).toBe(false)
    }
  })

  it('D21: mode は完全一致のみ受理する (大文字・空白・綴り違いは拒否)', () => {
    const badValues = ['SINGLE', 'Battle', 'vs', 'battle ', 'singl']
    for (const value of badValues) {
      const result = buildGameStateFromPuzzle(
        makePuzzle({ mode: value as PuzzleDefinition['mode'] })
      )
      expect(result.ok).toBe(false)
    }
  })

  it('D22: difficulty の各妥当値を単独で指定すると検証を通る', () => {
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      expect(buildGameStateFromPuzzle(makePuzzle({ difficulty })).ok).toBe(true)
    }
  })

  it('D23: mode の各妥当値を単独で指定すると検証を通る', () => {
    for (const mode of ['single', 'battle'] as const) {
      expect(buildGameStateFromPuzzle(makePuzzle({ mode })).ok).toBe(true)
    }
  })

  it('D24: 分類エラーのメッセージは空でなく、お題 id と不正値を含む', () => {
    const diffResult = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'extreme' as PuzzleDefinition['difficulty'],
      })
    )
    expect(diffResult.ok).toBe(false)
    if (!diffResult.ok) {
      expect(diffResult.error.length).toBeGreaterThan(0)
      expect(diffResult.error).toContain('test-puzzle')
      expect(diffResult.error).toContain('extreme')
    }
    const modeResult = buildGameStateFromPuzzle(
      makePuzzle({ mode: 'coop' as PuzzleDefinition['mode'] })
    )
    expect(modeResult.ok).toBe(false)
    if (!modeResult.ok) {
      expect(modeResult.error.length).toBeGreaterThan(0)
      expect(modeResult.error).toContain('test-puzzle')
      expect(modeResult.error).toContain('coop')
    }
  })

  it('D25: 検証の優先順位と複合不正でも throw しないこと', () => {
    const boardWithBadChar = [
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '....x',
    ]
    // 不正 difficulty + 不正な盤面文字 → difficulty エラー
    const a = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'extreme' as PuzzleDefinition['difficulty'],
        board: boardWithBadChar,
      })
    )
    expect(a.ok).toBe(false)
    if (!a.ok) expect(a.error).toContain('invalid difficulty')

    // 不正 difficulty + 不正 mode → difficulty エラー
    const b = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'extreme' as PuzzleDefinition['difficulty'],
        mode: 'coop' as PuzzleDefinition['mode'],
      })
    )
    expect(b.ok).toBe(false)
    if (!b.ok) expect(b.error).toContain('invalid difficulty')

    // 不正 mode + 7 でないセルを指す targetBlock → mode エラー
    const c = buildGameStateFromPuzzle(
      makePuzzle({
        mode: 'coop' as PuzzleDefinition['mode'],
        targetBlocks: [{ row: 0, col: 0 }],
      })
    )
    expect(c.ok).toBe(false)
    if (!c.ok) expect(c.error).toContain('invalid mode')

    // 不正 difficulty + cols 0 → cols エラー
    const d = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'extreme' as PuzzleDefinition['difficulty'],
        cols: 0,
      })
    )
    expect(d.ok).toBe(false)
    if (!d.ok) expect(d.error).toContain('cols must be positive integer')

    // 妥当な分類 + 不正な盤面文字 → 盤面エラー (従来通り)
    const e = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'easy',
        mode: 'single',
        board: boardWithBadChar,
      })
    )
    expect(e.ok).toBe(false)
    if (!e.ok) expect(e.error).toContain('invalid char')

    // 不正 difficulty + nextBlocks 値 9 → ok: false (throw しない)
    let f: ReturnType<typeof buildGameStateFromPuzzle> | undefined
    expect(() => {
      f = buildGameStateFromPuzzle(
        makePuzzle({
          difficulty: 'extreme' as PuzzleDefinition['difficulty'],
          nextBlocks: [9 as never],
        })
      )
    }).not.toThrow()
    expect(f?.ok).toBe(false)

    // 不正 mode + targetBlock 行 99 → ok: false (throw しない)
    let g: ReturnType<typeof buildGameStateFromPuzzle> | undefined
    expect(() => {
      g = buildGameStateFromPuzzle(
        makePuzzle({
          mode: 'coop' as PuzzleDefinition['mode'],
          targetBlocks: [{ row: 99, col: 0 }],
        })
      )
    }).not.toThrow()
    expect(g?.ok).toBe(false)
  })

  it('D26: 分類がある場合も state は独立し、行長エラーは従来通り報告される', () => {
    const puzzle = makePuzzle({
      difficulty: 'hard',
      mode: 'battle',
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '12345',
      ],
      nextBlocks: [3, 5],
    })
    const a = buildGameStateFromPuzzle(puzzle)
    const b = buildGameStateFromPuzzle(puzzle)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    expect(a.state.board).not.toBe(b.state.board)
    expect(a.state.board[9]).not.toBe(b.state.board[9])
    expect(a.state.nextBlocks).not.toBe(b.state.nextBlocks)
    a.state.board[9][0] = 7
    a.state.nextBlocks[0] = singleCellPiece(7)
    expect(b.state.board[9][0]).toBe(1)
    expect(b.state.nextBlocks).toEqual([singleCellPiece(3), singleCellPiece(5)])

    const shortRow = buildGameStateFromPuzzle(
      makePuzzle({
        difficulty: 'easy',
        mode: 'single',
        board: [
          '.....',
          '.....',
          '.....',
          '.....',
          '....',
          '.....',
          '.....',
          '.....',
          '.....',
          '.....',
        ],
      })
    )
    expect(shortRow.ok).toBe(false)
    if (!shortRow.ok) expect(shortRow.error).toContain('has length 4')
  })

  it('D28: toJSON / toString が両方 throw する敵対的な分類値でも throw せず ok: false になる', () => {
    const hostile = {
      toJSON() {
        throw new Error('toJSON throws')
      },
      toString() {
        throw new Error('toString throws')
      },
    }
    let diffResult: ReturnType<typeof buildGameStateFromPuzzle> | undefined
    expect(() => {
      diffResult = buildGameStateFromPuzzle(
        makePuzzle({
          difficulty: hostile as unknown as PuzzleDefinition['difficulty'],
        })
      )
    }).not.toThrow()
    expect(diffResult?.ok).toBe(false)
    if (diffResult && !diffResult.ok) {
      expect(diffResult.error).toContain('(unprintable value)')
    }

    let modeResult: ReturnType<typeof buildGameStateFromPuzzle> | undefined
    expect(() => {
      modeResult = buildGameStateFromPuzzle(
        makePuzzle({
          mode: hostile as unknown as PuzzleDefinition['mode'],
        })
      )
    }).not.toThrow()
    expect(modeResult?.ok).toBe(false)
    if (modeResult && !modeResult.ok) {
      expect(modeResult.error).toContain('(unprintable value)')
    }
  })
})

describe('buildGameStateFromPuzzle のラン設定 (Issue #108)', () => {
  it('R1: ラン設定を渡すと mode / difficulty / elapsedMs=0 が state に載る', () => {
    const r = buildGameStateFromPuzzle(makePuzzle(), {
      mode: 'timeAttack',
      difficulty: 'hard',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.state.mode).toBe('timeAttack')
      expect(r.state.difficulty).toBe('hard')
      expect(r.state.elapsedMs).toBe(0)
    }
  })

  it('DEF-04 (旧 R2): ラン設定を省略すると既定値 (timeAttack / easy / elapsedMs 0) になる', () => {
    const r = buildGameStateFromPuzzle(makePuzzle())
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.state.mode).toBe('timeAttack')
      expect(r.state.difficulty).toBe('easy')
      expect(r.state.elapsedMs).toBe(0)
    }
  })

  it('DIFF-04: mode / difficulty を渡すとそのまま載り、elapsedMs は 0', () => {
    const r = buildGameStateFromPuzzle(makePuzzle(), {
      mode: 'scoreAttack',
      difficulty: 'hard',
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.state.mode).toBe('scoreAttack')
      expect(r.state.difficulty).toBe('hard')
      expect(r.state.elapsedMs).toBe(0)
    }
  })

  it('DIFF-02: chooseStartingPuzzle は両モードで難易度を尊重し、同難易度では構築盤面がモード間で一致する', () => {
    const puzzles = listPuzzles()
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      for (const battle of [false, true]) {
        const picked = chooseStartingPuzzle(
          puzzles,
          difficulty,
          battle,
          () => 0
        )
        expect(picked).not.toBeNull()
        if (!picked) continue
        expect(picked.difficulty).toBe(difficulty)
        // 同じお題・同じ難易度なら、モードを変えても開始盤面と
        // Next は同一 (難易度効果は開始盤面プールのみ、モード直交)。
        const ta = buildGameStateFromPuzzle(picked, {
          mode: 'timeAttack',
          difficulty,
        })
        const sa = buildGameStateFromPuzzle(picked, {
          mode: 'scoreAttack',
          difficulty,
        })
        expect(ta.ok && sa.ok).toBe(true)
        if (ta.ok && sa.ok) {
          expect(sa.state.board).toEqual(ta.state.board)
          expect(sa.state.nextBlocks).toEqual(ta.state.nextBlocks)
        }
      }
    }
  })

  it('TD108-DIFF-05: 実データでは全 6 通り (難易度 × 用途) で難易度一致のお題が選ばれる', () => {
    const puzzles = listPuzzles()
    const difficulties = ['easy', 'normal', 'hard'] as const
    for (const difficulty of difficulties) {
      for (const battle of [false, true]) {
        const usage = battle ? 'battle' : 'single'
        const exactExists = puzzles.some(
          p => p.difficulty === difficulty && p.mode === usage
        )
        const picked = chooseStartingPuzzle(
          puzzles,
          difficulty,
          battle,
          () => 0
        )
        expect(picked).not.toBeNull()
        expect(picked?.difficulty).toBe(difficulty)
        if (exactExists) expect(picked?.mode).toBe(usage)
      }
    }
  })

  it('TD108-SEL-06: 対戦開始の合成では 2 つの state が同じ盤面・同じラン設定で独立している', () => {
    const puzzle = chooseStartingPuzzle(listPuzzles(), 'hard', true, () => 0)
    expect(puzzle).not.toBeNull()
    if (!puzzle) return
    const run = {
      mode: 'timeAttack' as GameMode,
      difficulty: 'hard' as GameDifficulty,
    }
    const a = buildGameStateFromPuzzle(puzzle, run)
    const b = buildGameStateFromPuzzle(puzzle, run)
    expect(a.ok && b.ok).toBe(true)
    if (!a.ok || !b.ok) return

    expect(b.state.board).toEqual(a.state.board)
    expect(b.state.nextBlocks).toEqual(a.state.nextBlocks)
    for (const s of [a.state, b.state]) {
      expect(s.mode).toBe('timeAttack')
      expect(s.difficulty).toBe('hard')
      expect(s.elapsedMs).toBe(0)
    }
    expect(a.state).not.toBe(b.state)
    a.state.board[0][0] = 7
    expect(b.state.board[0][0]).not.toBe(7)
  })

  it('TD108-SER-07: 復元したラン設定で再構築すると設定が引き継がれ、計測はリセットされる', () => {
    const original = buildGameStateFromPuzzle(makePuzzle(), {
      mode: 'scoreAttack',
      difficulty: 'normal',
    })
    expect(original.ok).toBe(true)
    if (!original.ok) return
    original.state.score = 500
    original.state.elapsedMs = 9999
    const restored = deserializeGameState(serializeGameState(original.state))
    expect(restored).not.toBeNull()
    if (!restored) return

    const rebuilt = buildGameStateFromPuzzle(makePuzzle(), {
      mode: restored.mode,
      difficulty: restored.difficulty,
    })
    expect(rebuilt.ok).toBe(true)
    if (!rebuilt.ok) return
    expect(rebuilt.state.mode).toBe('scoreAttack')
    expect(rebuilt.state.difficulty).toBe('normal')
    expect(rebuilt.state.elapsedMs).toBe(0)
    expect(rebuilt.state.score).toBe(0)

    // 旧形式 (ラン設定なし) の復元からは既定値で再構築される。
    const legacy = buildGameStateFromPuzzle(makePuzzle())
    expect(legacy.ok).toBe(true)
    if (!legacy.ok) return
    delete legacy.state.mode
    delete legacy.state.difficulty
    delete legacy.state.elapsedMs
    const legacyRestored = deserializeGameState(
      serializeGameState(legacy.state)
    )
    expect(legacyRestored).not.toBeNull()
    if (!legacyRestored) return
    const legacyRebuilt = buildGameStateFromPuzzle(makePuzzle(), {
      mode: legacyRestored.mode,
      difficulty: legacyRestored.difficulty,
    })
    expect(legacyRebuilt.ok).toBe(true)
    if (!legacyRebuilt.ok) return
    expect(legacyRebuilt.state.mode).toBe('timeAttack')
    expect(legacyRebuilt.state.difficulty).toBe('easy')
    // DEF-05: 旧形式の復元でもスコア・経過時間はリセットされる。
    expect(legacyRebuilt.state.score).toBe(0)
    expect(legacyRebuilt.state.elapsedMs).toBe(0)
  })

  it('R3 (改訂): モードを変えても開始盤面は同じお題のまま (直交性)', () => {
    const a = buildGameStateFromPuzzle(makePuzzle(), { mode: 'timeAttack' })
    const b = buildGameStateFromPuzzle(makePuzzle(), {
      mode: 'scoreAttack',
      difficulty: 'normal',
    })
    expect(a.ok && b.ok).toBe(true)
    if (a.ok && b.ok) {
      expect(b.state.board).toEqual(a.state.board)
      expect(b.state.nextBlocks).toEqual(a.state.nextBlocks)
      expect(b.state.mode).toBe('scoreAttack')
      expect(b.state.difficulty).toBe('normal')
    }
  })
})
