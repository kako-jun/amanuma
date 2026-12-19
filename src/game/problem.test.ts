/**
 * 問題形式 (Issue #169) の純粋ロジックのユニットテスト。
 *
 * 対象: `src/game/problem.ts`。
 * - シード決定性 (盤面・配布列・お邪魔列はストリーム分離で互いに影響しない)
 * - serialize / parse の往復と、不正入力での { ok: false } (throw しない)
 * - 777 系特別消去の検知 (hasSevenRunClear) と目標評価 (evaluateProblemGoal)
 * - 既存お題 (PuzzleDefinition) からの変換と棋譜互換レコード
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildFallbackSeededBoard,
  buildGameStateFromProblem,
  clearedSevenRunKeys,
  consumeSevenRunClears,
  createGarbageRng,
  createPieceSource,
  dealtPieceToQueued,
  evaluateProblemGoal,
  findSevenRunKeys,
  generateSeededBoard,
  hasSevenRunClear,
  isGarbageEnabled,
  makeProblemKifu,
  parseProblem,
  problemFromPuzzle,
  problemGoalLabel,
  serializeProblem,
  serializeProblemKifu,
  sevenRunKey,
} from './problem'
import { generateGarbageValue } from './seededRng'
import { generatePiece, singleCellPiece } from './piece'
import { findClearGroups, overflowPositionKey } from './board'
import {
  createInitialGameState,
  type GameState,
  type QueuedPiece,
} from '../types/GameState'
import type {
  ProblemDefinition,
  ProblemGoal,
  ProblemMove,
} from '../types/Problem'
import type { PuzzleDefinition } from '../types/Puzzle'

function seedProblem(
  overrides: Partial<ProblemDefinition> = {}
): ProblemDefinition {
  return {
    version: 1,
    id: 'seed-problem',
    cols: 5,
    rows: 10,
    seed: 'prb-seed',
    goal: { type: 'make777' },
    ...overrides,
  }
}

function drawN(source: () => QueuedPiece, n: number): QueuedPiece[] {
  return Array.from({ length: n }, () => source())
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('buildGameStateFromProblem の決定性 (Issue #169)', () => {
  it('P169-PRB-01: シードのみの問題を 2 回構築すると盤面と初期キューが深く一致し、続きの 10 ピースも一致する', () => {
    const problem = seedProblem()
    const a = buildGameStateFromProblem(problem)
    const b = buildGameStateFromProblem(problem)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    expect(b.value.state.board).toEqual(a.value.state.board)
    expect(b.value.state.nextBlocks).toEqual(a.value.state.nextBlocks)
    expect(drawN(b.value.pieceSource, 10)).toEqual(
      drawN(a.value.pieceSource, 10)
    )
  })

  it('P169-PRB-02: キュー連続性 — 初期キュー 2 個 + ソースの続き 3 個が、新規ソースの先頭 5 個と一致する', () => {
    const problem = seedProblem()
    const built = buildGameStateFromProblem(problem)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const viaBuild = [
      ...built.value.state.nextBlocks,
      ...drawN(built.value.pieceSource, 3),
    ]
    const fresh = drawN(createPieceSource(problem), 5)
    expect(viaBuild).toEqual(fresh)
  })

  it('P169-PRB-03: シードが異なれば盤面か先頭 10 ピースの配布が異なる', () => {
    const a = buildGameStateFromProblem(seedProblem({ seed: 'seed-a' }))
    const b = buildGameStateFromProblem(seedProblem({ seed: 'seed-b' }))
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    const piecesA = drawN(a.value.pieceSource, 10)
    const piecesB = drawN(b.value.pieceSource, 10)
    const boardDiffers =
      JSON.stringify(a.value.state.board) !==
      JSON.stringify(b.value.state.board)
    const piecesDiffer = JSON.stringify(piecesA) !== JSON.stringify(piecesB)
    expect(boardDiffers || piecesDiffer).toBe(true)
  })

  it('P169-PRB-04: ソース独立性 — 同じ問題から作った 2 つのソースを交互に引いても位置ごとに一致する (共有クロージャ状態なし)', () => {
    const problem = seedProblem({
      dealt: [
        { shape: 'single', values: [5] },
        { shape: 'domino', values: [3, 4] },
      ],
    })
    const a = createPieceSource(problem)
    const b = createPieceSource(problem)
    const seqA: QueuedPiece[] = []
    const seqB: QueuedPiece[] = []
    for (let i = 0; i < 6; i++) {
      seqA.push(a())
      seqB.push(b())
    }
    expect(seqB).toEqual(seqA)
  })

  it('P169-PRB-05: ストリーム独立性 — お邪魔 RNG を先に消費しても、盤面を先に生成しても、配布列は変わらない', () => {
    const problem = seedProblem()
    const baseline = drawN(createPieceSource(problem), 5)

    const garbage = createGarbageRng(problem.seed)
    for (let i = 0; i < 5; i++) generateGarbageValue(garbage)
    expect(drawN(createPieceSource(problem), 5)).toEqual(baseline)

    generateSeededBoard(problem.seed!, problem.cols, problem.rows)
    expect(drawN(createPieceSource(problem), 5)).toEqual(baseline)
  })

  it('P169-PRB-06: シード経路は Math.random に触れない (throw するスタブでも結果不変・例外なし)', () => {
    const problem = seedProblem()
    const expectedBoard = generateSeededBoard(problem.seed!)
    const expectedPieces = drawN(createPieceSource(problem), 5)
    const expectedGarbage = (() => {
      const rng = createGarbageRng(problem.seed)
      return Array.from({ length: 5 }, () => generateGarbageValue(rng))
    })()

    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random must not be used on the seeded path')
    })

    expect(generateSeededBoard(problem.seed!)).toEqual(expectedBoard)
    expect(drawN(createPieceSource(problem), 5)).toEqual(expectedPieces)
    const rng = createGarbageRng(problem.seed)
    expect(Array.from({ length: 5 }, () => generateGarbageValue(rng))).toEqual(
      expectedGarbage
    )
  })

  it('P169-PRB-07: 明示配布列は順に消費され、尽きたらシード列へ切れ目なく続く', () => {
    const dealt = [
      { shape: 'single', values: [5] },
      { shape: 'domino', values: [3, 4] },
    ] as ProblemDefinition['dealt']
    const source = createPieceSource(seedProblem({ dealt }))
    const drawn = drawN(source, 6)
    expect(drawn[0]).toEqual(dealtPieceToQueued(dealt![0]))
    expect(drawn[1]).toEqual(dealtPieceToQueued(dealt![1]))
    // 3 個目以降はシードのみのソースの先頭列と一致する。
    const seedOnly = drawN(createPieceSource(seedProblem()), 4)
    expect(drawn.slice(2)).toEqual(seedOnly)
  })

  it('P169-PRB-08: 明示盤面はそのまま構築され (`.`=null、0 行目=最上段)、seed/mode/difficulty/status/score が定義通りになる', () => {
    const board = [
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '..7..',
      '12.7.',
    ]
    const built = buildGameStateFromProblem(
      seedProblem({
        board,
        mode: 'timeAttack',
        difficulty: 'hard',
      })
    )
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const { state } = built.value
    expect(state.board[0]).toEqual([null, null, null, null, null])
    expect(state.board[8][2]).toBe(7)
    expect(state.board[9]).toEqual([1, 2, null, 7, null])
    expect(state.seed).toBe('prb-seed')
    expect(state.mode).toBe('timeAttack')
    expect(state.difficulty).toBe('hard')
    expect(state.status).toBe('playing')
    expect(state.score).toBe(0)
  })

  it('P169-PRB-08b: mode / difficulty 省略時は scoreAttack / easy が既定になる', () => {
    const board = Array.from({ length: 10 }, () => '.....')
    const built = buildGameStateFromProblem({
      version: 1,
      id: 'board-only',
      cols: 5,
      rows: 10,
      board,
      goal: { type: 'clearTargets' },
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.value.state.mode).toBe('scoreAttack')
    expect(built.value.state.difficulty).toBe('easy')
    expect(built.value.state.seed).toBeUndefined()
  })

  it('P169-PRB-09: 盤面もシードも無い問題は throw せず { ok: false } を返す', () => {
    const problem: ProblemDefinition = {
      version: 1,
      id: 'empty',
      cols: 5,
      rows: 10,
      goal: { type: 'make777' },
    }
    let result: ReturnType<typeof buildGameStateFromProblem> | undefined
    expect(() => {
      result = buildGameStateFromProblem(problem)
    }).not.toThrow()
    expect(result?.ok).toBe(false)
    if (result && !result.ok) expect(result.error.length).toBeGreaterThan(0)
  })

  it('SRC-01: dealt 消費中はプロバイダが呼ばれず、dealt の値はプロバイダで変わらない', () => {
    let providerCalls = 0
    const source = createPieceSource(
      seedProblem({
        dealt: [
          { shape: 'single', values: [1] },
          { shape: 'domino', values: [3, 4] },
        ],
      }),
      {
        sevenProbabilityOf: () => {
          providerCalls++
          return 0.08
        },
      }
    )
    expect(source()).toEqual(
      dealtPieceToQueued({ shape: 'single', values: [1] })
    )
    expect(source()).toEqual(
      dealtPieceToQueued({ shape: 'domino', values: [3, 4] })
    )
    expect(providerCalls).toBe(0)
  })

  it('SRC-02: dealt 尽き後の生成列にはプロバイダの確率が生成のたびに効く', () => {
    // Math.random は [0.1, 0.05] の循環 (形状 single + 値 r=0.05)。
    // r=0.05 は p=0.08 では 7、p=0.02 では 1 になる判別値。
    const cycle = [0.1, 0.05]
    let i = 0
    vi.spyOn(Math, 'random').mockImplementation(() => cycle[i++ % cycle.length])
    let current = 0.02
    const source = createPieceSource(
      { dealt: [{ shape: 'single', values: [5] }] },
      { sevenProbabilityOf: () => current }
    )
    expect(source()).toEqual(singleCellPiece(5)) // dealt (プロバイダ無関係)
    current = 0.08
    expect(source()).toEqual(singleCellPiece(7))
    current = 0.02
    expect(source()).toEqual(singleCellPiece(1))
  })

  it('SRC-03: プロバイダ評価は生成ピース単位 (dealt 中 0 回、生成 1 個につき 1 回)', () => {
    const cycle = [0.1, 0.05]
    let i = 0
    vi.spyOn(Math, 'random').mockImplementation(() => cycle[i++ % cycle.length])
    let providerCalls = 0
    const source = createPieceSource(
      { dealt: [{ shape: 'single', values: [5] }] },
      {
        sevenProbabilityOf: () => {
          providerCalls++
          return 0.02
        },
      }
    )
    source()
    expect(providerCalls).toBe(0)
    source()
    expect(providerCalls).toBe(1)
    source()
    expect(providerCalls).toBe(2)
  })

  it('SRC-04: buildGameStateFromProblem の初期キューはカウンタ 0 = 基本確率で配られ、続きも新規ソースと一致する', () => {
    const problem = seedProblem()
    const built = buildGameStateFromProblem(problem)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.value.state.clearsSinceSeven ?? 0).toBe(0)
    const viaBuild = [
      ...built.value.state.nextBlocks,
      ...drawN(built.value.pieceSource, 3),
    ]
    expect(viaBuild).toEqual(drawN(createPieceSource(problem), 5))
  })

  it('SRC-05: 配線されたプロバイダは構築時点の値でなく自 state の現在値を読む', () => {
    const cycle = [0.1, 0.05]
    let i = 0
    vi.spyOn(Math, 'random').mockImplementation(() => cycle[i++ % cycle.length])
    const board = Array.from({ length: 10 }, () => '.....')
    const built = buildGameStateFromProblem({
      version: 1,
      id: 'src-05',
      cols: 5,
      rows: 10,
      board,
      goal: { type: 'make777' },
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    // 初期キューは基本確率 (r=0.05 → 1) で配られる。
    expect(built.value.state.nextBlocks).toEqual([
      singleCellPiece(1),
      singleCellPiece(1),
    ])
    built.value.state.clearsSinceSeven = 60
    expect(built.value.pieceSource()).toEqual(singleCellPiece(7))
    built.value.state.clearsSinceSeven = 0
    expect(built.value.pieceSource()).toEqual(singleCellPiece(1))
  })

  it('SRC-06: 初期キューに 7 が含まれても構築直後のカウンタは 0 相当のまま', () => {
    const cycle = [0.1, 0]
    let i = 0
    vi.spyOn(Math, 'random').mockImplementation(() => cycle[i++ % cycle.length])
    const board = Array.from({ length: 10 }, () => '.....')
    const built = buildGameStateFromProblem({
      version: 1,
      id: 'src-06',
      cols: 5,
      rows: 10,
      board,
      goal: { type: 'make777' },
    })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.value.state.nextBlocks).toEqual([
      singleCellPiece(7),
      singleCellPiece(7),
    ])
    expect(built.value.state.clearsSinceSeven ?? 0).toBe(0)
  })

  it('SRC-07: 同じシード + 同じカウンタ遷移列では 2 回の構築の配布列が一致する', () => {
    const problem = seedProblem()
    const a = buildGameStateFromProblem(problem)
    const b = buildGameStateFromProblem(problem)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    const transitions = [0, 20, 45, 60, 15]
    const drawnA: QueuedPiece[] = []
    const drawnB: QueuedPiece[] = []
    for (const clears of transitions) {
      a.value.state.clearsSinceSeven = clears
      b.value.state.clearsSinceSeven = clears
      drawnA.push(a.value.pieceSource())
      drawnB.push(b.value.pieceSource())
    }
    expect(drawnB).toEqual(drawnA)
  })

  it('SRC-08: カウンタの差は差が出た引きだけに局所化し、前後は一致に戻る', () => {
    // 判別列: Math.random は [0.1, 0.05] 循環 (single + r=0.05)。
    // r=0.05 は p=0.065 (カウンタ 45) では 7、p=0.02 では 1。
    const cycle = [0.1, 0.05]
    let i = 0
    vi.spyOn(Math, 'random').mockImplementation(() => cycle[i++ % cycle.length])
    const board = Array.from({ length: 10 }, () => '.....')
    const problem: ProblemDefinition = {
      version: 1,
      id: 'src-08',
      cols: 5,
      rows: 10,
      board,
      goal: { type: 'make777' },
    }
    const a = buildGameStateFromProblem(problem)
    const b = buildGameStateFromProblem(problem)
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    const transitions = [0, 20, 45, 60, 15]
    const drawnA: QueuedPiece[] = []
    const drawnB: QueuedPiece[] = []
    transitions.forEach((clears, idx) => {
      a.value.state.clearsSinceSeven = clears
      // 3 個目 (カウンタ 45 の引き) だけ B のカウンタを 0 に変える。
      b.value.state.clearsSinceSeven = idx === 2 ? 0 : clears
      drawnA.push(a.value.pieceSource())
      drawnB.push(b.value.pieceSource())
    })
    expect(drawnA[2]).toEqual(singleCellPiece(7))
    expect(drawnB[2]).toEqual(singleCellPiece(1))
    for (const idx of [0, 1, 3, 4]) {
      expect(drawnB[idx]).toEqual(drawnA[idx])
    }
  })

  it('P169-PRB-24: シードも明示配布も無いソースは従来通り Math.random で生成する', () => {
    const values = [0.1, 0.5, 0.9, 0.3, 0.7, 0.2, 0.6, 0.4, 0.8, 0.05]
    const makeStub = (): (() => number) => {
      let i = 0
      return () => values[i++ % values.length]
    }
    const expectedRng = makeStub()
    const expected = Array.from({ length: 3 }, () => generatePiece(expectedRng))

    vi.spyOn(Math, 'random').mockImplementation(makeStub())
    const source = createPieceSource({})
    expect(drawN(source, 3)).toEqual(expected)
  })
})

describe('serialize / parse の往復 (Issue #169)', () => {
  /** 全フィールド + 指定ゴールの最大構成の問題。 */
  function maximalProblem(goal: ProblemGoal): ProblemDefinition {
    return {
      version: 1,
      id: 'max-1',
      title: '最大構成の問題',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..7..',
        '11211',
      ],
      seed: 'max-seed',
      dealt: [
        { shape: 'single', values: [7] },
        { shape: 'domino', values: [3, 4] },
        { shape: 'l', values: [1, 2, 3] },
        { shape: 'j', values: [4, 5, 6] },
        { shape: 'straight', values: [7, 7, 7] },
      ],
      goal,
      mode: 'timeAttack',
      battle: true,
      difficulty: 'hard',
      garbage: true,
    }
  }

  const goals: ProblemGoal[] = [
    { type: 'make777' },
    { type: 'clearTargets' },
    { type: 'scoreWithinMoves', targetScore: 500, maxMoves: 9 },
  ]

  it('P169-PRB-10: 最大構成の問題は serialize→parse で深く一致し、parse→serialize→parse も安定する (全ゴール種)', () => {
    for (const goal of goals) {
      const p = maximalProblem(goal)
      const parsed = parseProblem(serializeProblem(p))
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) continue
      expect(parsed.value).toEqual(p)
      const reparsed = parseProblem(serializeProblem(parsed.value))
      expect(reparsed.ok).toBe(true)
      if (reparsed.ok) expect(reparsed.value).toEqual(p)
    }
  })

  it('TC-193-P-01: serializeProblem の出力はワイヤリテラル `"battle": true` キーをそのまま含む (Issue #193)', () => {
    const text = serializeProblem(
      seedProblem({ battle: true, difficulty: 'easy' })
    )
    // 往復の深い一致ではなく、直列化文字列そのものを固定する
    // (キー名の改名は外部互換を壊すため)。
    expect(text).toContain('"battle": true')
    expect(text.split('\n').map(l => l.trim())).toContain('"battle": true,')
  })

  it('P169-PRB-11: parseProblem は棋譜で包んだテキストからも問題を取り出せる', () => {
    const p = maximalProblem({ type: 'make777' })
    const text = serializeProblemKifu(makeProblemKifu(p, []))
    const parsed = parseProblem(text)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value).toEqual(p)
  })

  it('P169-PRB-12: 不正入力はすべて throw せず { ok: false, error: 非空 } を返す', () => {
    const base = {
      version: 1,
      id: 't',
      cols: 5,
      rows: 10,
      seed: 's',
      goal: { type: 'make777' },
    }
    const boardOf = (rows: string[]): Record<string, unknown> => ({
      ...base,
      seed: undefined,
      board: rows,
    })
    const emptyRows = Array.from({ length: 10 }, () => '.....')
    const cases: [string, string][] = [
      ['非 JSON', 'this is not json {'],
      ['JSON null', 'null'],
      ['配列', '[]'],
      ['空の id', JSON.stringify({ ...base, id: '' })],
      ['盤面の行数不一致', JSON.stringify(boardOf(emptyRows.slice(0, 9)))],
      [
        '盤面の行長不一致',
        JSON.stringify(boardOf([...emptyRows.slice(0, 9), '....'])),
      ],
      [
        "盤面の不正文字 '0'",
        JSON.stringify(boardOf([...emptyRows.slice(0, 9), '...0.'])),
      ],
      [
        "盤面の不正文字 '8'",
        JSON.stringify(boardOf([...emptyRows.slice(0, 9), '...8.'])),
      ],
      [
        "盤面の不正文字 'x'",
        JSON.stringify(boardOf([...emptyRows.slice(0, 9), '...x.'])),
      ],
      [
        'dealt の不正な形',
        JSON.stringify({
          ...base,
          dealt: [{ shape: 'square', values: [1] }],
        }),
      ],
      [
        'dealt の values 長不一致',
        JSON.stringify({
          ...base,
          dealt: [{ shape: 'domino', values: [3] }],
        }),
      ],
      [
        'dealt の範囲外の値',
        JSON.stringify({
          ...base,
          dealt: [{ shape: 'single', values: [8] }],
        }),
      ],
      [
        '未知のゴール種別',
        JSON.stringify({ ...base, goal: { type: 'bogus' } }),
      ],
      [
        'scoreWithinMoves の targetScore=0',
        JSON.stringify({
          ...base,
          goal: { type: 'scoreWithinMoves', targetScore: 0, maxMoves: 3 },
        }),
      ],
      [
        'scoreWithinMoves の maxMoves が負',
        JSON.stringify({
          ...base,
          goal: { type: 'scoreWithinMoves', targetScore: 100, maxMoves: -1 },
        }),
      ],
      [
        'scoreWithinMoves の targetScore が非整数',
        JSON.stringify({
          ...base,
          goal: { type: 'scoreWithinMoves', targetScore: 1.5, maxMoves: 3 },
        }),
      ],
      ['version ≠ 1', JSON.stringify({ ...base, version: 2 })],
      ['不正な mode', JSON.stringify({ ...base, mode: 'puzzle' })],
      ['不正な difficulty', JSON.stringify({ ...base, difficulty: 'extreme' })],
      ['battle が非 boolean', JSON.stringify({ ...base, battle: 'yes' })],
      ['garbage が非 boolean', JSON.stringify({ ...base, garbage: 1 })],
      [
        '盤面もシードも無い',
        JSON.stringify({
          version: 1,
          id: 't',
          cols: 5,
          rows: 10,
          goal: { type: 'make777' },
        }),
      ],
    ]
    for (const [name, text] of cases) {
      let result: ReturnType<typeof parseProblem> | undefined
      expect(() => {
        result = parseProblem(text)
      }, name).not.toThrow()
      expect(result?.ok, name).toBe(false)
      if (result && !result.ok) {
        expect(result.error.length, name).toBeGreaterThan(0)
      }
    }
  })
})

describe('hasSevenRunClear (Issue #169)', () => {
  function stateWith(cells: [number, number, number][]): GameState {
    const state = createInitialGameState()
    for (const [row, col, value] of cells) {
      state.board[row][col] = value as GameState['board'][number][number]
    }
    return state
  }
  const key = (row: number, col: number): number => row * 5 + col

  it('P169-PRB-13: 縦 3・横 4・横 5 の 7 連続を検出する', () => {
    const vertical = stateWith([
      [7, 2, 7],
      [8, 2, 7],
      [9, 2, 7],
    ])
    expect(
      hasSevenRunClear(vertical, new Set([key(7, 2), key(8, 2), key(9, 2)]))
    ).toBe(true)

    const horizontal4 = stateWith([
      [9, 0, 7],
      [9, 1, 7],
      [9, 2, 7],
      [9, 3, 7],
    ])
    expect(
      hasSevenRunClear(
        horizontal4,
        new Set([key(9, 0), key(9, 1), key(9, 2), key(9, 3)])
      )
    ).toBe(true)

    const horizontal5 = stateWith([
      [9, 0, 7],
      [9, 1, 7],
      [9, 2, 7],
      [9, 3, 7],
      [9, 4, 7],
    ])
    expect(
      hasSevenRunClear(
        horizontal5,
        new Set([key(9, 0), key(9, 1), key(9, 2), key(9, 3), key(9, 4)])
      )
    ).toBe(true)
  })

  it('P169-PRB-14: 7 が 2 個だけ・間隔のある 3 個・斜め 3 個・7 を含まない合計 7 消去は検出しない', () => {
    const two = stateWith([
      [8, 2, 7],
      [9, 2, 7],
    ])
    expect(hasSevenRunClear(two, new Set([key(8, 2), key(9, 2)]))).toBe(false)

    const gapped = stateWith([
      [9, 0, 7],
      [9, 1, 7],
      [9, 3, 7],
    ])
    expect(
      hasSevenRunClear(gapped, new Set([key(9, 0), key(9, 1), key(9, 3)]))
    ).toBe(false)

    const diagonal = stateWith([
      [7, 0, 7],
      [8, 1, 7],
      [9, 2, 7],
    ])
    expect(
      hasSevenRunClear(diagonal, new Set([key(7, 0), key(8, 1), key(9, 2)]))
    ).toBe(false)

    const sumClear = stateWith([
      [9, 0, 3],
      [9, 1, 4],
    ])
    expect(hasSevenRunClear(sumClear, new Set([key(9, 0), key(9, 1)]))).toBe(
      false
    )
  })

  it('P169-PRB-15: はみ出しセル (row −1) も縦連続に参加し、state を mutate しない', () => {
    const state = stateWith([
      [0, 2, 7],
      [1, 2, 7],
    ])
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    const positions = new Set([
      overflowPositionKey(2, -1),
      key(0, 2),
      key(1, 2),
    ])
    const snapshot = JSON.stringify(state)
    expect(hasSevenRunClear(state, positions)).toBe(true)
    expect(JSON.stringify(state)).toBe(snapshot)
    expect(positions.size).toBe(3)
  })
})

describe('evaluateProblemGoal / isGarbageEnabled (Issue #169)', () => {
  const baseInput = {
    sevenRunAchieved: false,
    sevensRemaining: 0,
    sevensAtStart: 0,
    score: 0,
    movesUsed: 0,
  }

  it('P169-PRB-16: make777 は sevenRunAchieved のときだけ success で、他は継続', () => {
    const goal: ProblemGoal = { type: 'make777' }
    expect(
      evaluateProblemGoal({ ...baseInput, goal, sevenRunAchieved: true })
    ).toBe('success')
    expect(
      evaluateProblemGoal({
        ...baseInput,
        goal,
        sevenRunAchieved: false,
        score: 99999,
        sevensRemaining: 0,
        sevensAtStart: 5,
      })
    ).toBeNull()
  })

  it('P169-PRB-17: clearTargets は「開始時に 7 があり、残り 0」のときだけ success', () => {
    const goal: ProblemGoal = { type: 'clearTargets' }
    expect(
      evaluateProblemGoal({
        ...baseInput,
        goal,
        sevensAtStart: 2,
        sevensRemaining: 0,
      })
    ).toBe('success')
    // 最初から 7 が無い盤面は空振り成功にしない。
    expect(
      evaluateProblemGoal({
        ...baseInput,
        goal,
        sevensAtStart: 0,
        sevensRemaining: 0,
      })
    ).toBeNull()
    expect(
      evaluateProblemGoal({
        ...baseInput,
        goal,
        sevensAtStart: 2,
        sevensRemaining: 1,
      })
    ).toBeNull()
  })

  it('P169-PRB-18: scoreWithinMoves の境界 (上限手数ちょうどで達成=成功 / 未達=失敗、途中は継続、早期達成=成功)', () => {
    const goal: ProblemGoal = {
      type: 'scoreWithinMoves',
      targetScore: 500,
      maxMoves: 9,
    }
    expect(
      evaluateProblemGoal({ ...baseInput, goal, score: 500, movesUsed: 9 })
    ).toBe('success')
    expect(
      evaluateProblemGoal({ ...baseInput, goal, score: 499, movesUsed: 9 })
    ).toBe('failure')
    expect(
      evaluateProblemGoal({ ...baseInput, goal, score: 499, movesUsed: 8 })
    ).toBeNull()
    expect(
      evaluateProblemGoal({ ...baseInput, goal, score: 500, movesUsed: 3 })
    ).toBe('success')
  })

  it('P169-PRB-19: isGarbageEnabled の既定 — 対戦+未指定は false、対戦+true は true、シングルは false', () => {
    const base = seedProblem()
    expect(isGarbageEnabled({ ...base, battle: true })).toBe(false)
    expect(isGarbageEnabled({ ...base, battle: true, garbage: true })).toBe(
      true
    )
    expect(isGarbageEnabled({ ...base, battle: false, garbage: true })).toBe(
      false
    )
    expect(isGarbageEnabled({ ...base })).toBe(false)
  })
})

describe('problemFromPuzzle / 棋譜互換レコード (Issue #169)', () => {
  // REG-05 (Issue #360): 棋譜形式 version 1 に新フィールドが増えていない
  // ことの固定は、この既存群 (P169-PRB-25 等の棋譜往復) が担う。
  const puzzle: PuzzleDefinition = {
    id: 'pz1',
    title: 'お題1',
    cols: 5,
    rows: 10,
    board: [
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '..7..',
      '11211',
    ],
    nextBlocks: [3, 4, 5],
    difficulty: 'normal',
    mode: 'battle',
  }

  it('P169-PRB-20: 変換した問題を構築すると盤面がお題とセル単位で一致し、初期キューはお題の nextBlocks の単体ピースで始まる', () => {
    const built = buildGameStateFromProblem(problemFromPuzzle(puzzle))
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const { state } = built.value
    for (let r = 0; r < puzzle.rows; r++) {
      for (let c = 0; c < puzzle.cols; c++) {
        const ch = puzzle.board[r][c]
        expect(state.board[r][c]).toBe(ch === '.' ? null : Number(ch))
      }
    }
    expect(state.nextBlocks[0]).toEqual(singleCellPiece(3))
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(4))
  })

  it('P169-PRB-21: problemFromPuzzle の写像 (id / mode / battle / 既定ゴール / difficulty / 盤面コピー)', () => {
    const problem = problemFromPuzzle(puzzle)
    expect(problem.id).toBe('puzzle-pz1')
    expect(problem.mode).toBe('timeAttack')
    expect(problem.battle).toBe(true)
    expect(problem.goal).toEqual({ type: 'clearTargets' })
    expect(problem.difficulty).toBe('normal')
    // ゴールは上書きできる。
    expect(problemFromPuzzle(puzzle, { type: 'make777' }).goal).toEqual({
      type: 'make777',
    })
    // シングル用途のお題は battle=false。
    expect(problemFromPuzzle({ ...puzzle, mode: 'single' }).battle).toBe(false)
    // 盤面はコピー: 変換後にお題を書き換えても問題へ影響しない。
    expect(problem.board).not.toBe(puzzle.board)
    const original = problem.board![9]
    puzzle.board[9] = '77777'
    expect(problem.board![9]).toBe(original)
    puzzle.board[9] = original
  })

  it('P169-PRB-22: makeProblemKifu の形と防御コピー (入力 moves を後から書き換えても棋譜は変わらない)', () => {
    const problem = seedProblem()
    const moves: ProblemMove[] = [
      { cells: [{ value: 3, dCol: 0, dRow: 0 }], col: 2, row: 9 },
    ]
    const outcome = { success: true, movesUsed: 1, score: 80 }
    const kifu = makeProblemKifu(problem, moves, outcome)
    expect(kifu.version).toBe(1)
    expect(kifu.kind).toBe('amanuma-problem-kifu')
    // ヘッダは参照ではなく防御コピー (レビュー NIT-8、PRB-25 で固定)。
    expect(kifu.problem).not.toBe(problem)
    expect(kifu.problem).toEqual(problem)
    expect(kifu.moves).toEqual(moves)
    expect(kifu.outcome).toEqual(outcome)

    moves[0].cells[0].value = 6
    moves.push({ cells: [{ value: 1, dCol: 0, dRow: 0 }], col: 0, row: 9 })
    expect(kifu.moves).toHaveLength(1)
    expect(kifu.moves[0].cells[0].value).toBe(3)
  })

  it('P169-PRB-25: makeProblemKifu のヘッダ不変性 — 記録後に元の問題定義 (goal / board / dealt) を書き換えても棋譜は変わらない (レビュー NIT-8)', () => {
    const problem = seedProblem({
      board: Array.from({ length: 10 }, () => '.....'),
      dealt: [{ shape: 'single', values: [3] }],
    })
    const kifu = makeProblemKifu(problem, [], {
      success: true,
      movesUsed: 0,
      score: 0,
    })
    expect(kifu.problem).not.toBe(problem)
    expect(kifu.problem.board).not.toBe(problem.board)
    expect(kifu.problem.dealt).not.toBe(problem.dealt)
    expect(kifu.problem.goal).not.toBe(problem.goal)

    // 呼び出し側の問題定義を後から書き換える。
    problem.board![9] = '77777'
    problem.dealt![0].values[0] = 6
    ;(problem.goal as { type: string }).type = 'clearTargets'
    problem.seed = 'rewritten'

    // 記録済みの棋譜ヘッダは記録時点のまま。
    expect(kifu.problem.board![9]).toBe('.....')
    expect(kifu.problem.dealt![0].values[0]).toBe(3)
    expect(kifu.problem.goal).toEqual({ type: 'make777' })
    expect(kifu.problem.seed).toBe('prb-seed')
  })

  it('P169-PRB-23: serializeProblemKifu は JSON.parse で深く一致する形へ往復する', () => {
    const kifu = makeProblemKifu(
      seedProblem(),
      [{ cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
      { success: false, movesUsed: 1, score: 0 }
    )
    expect(JSON.parse(serializeProblemKifu(kifu))).toEqual(kifu)
  })
})

describe('verification フィールドの検証・直列化 (Issue #175)', () => {
  /** 検証記録つきの問題 (garbage も持ち、フィールド順の確認に使う)。 */
  function verifiedProblem(): ProblemDefinition {
    return {
      ...seedProblem({ garbage: true }),
      verification: {
        solvable: 'verified',
        solution: [{ cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
      },
    }
  }

  it('P175-PRB-01: verification は往復で深く一致し、直列化では garbage の後に 1 回だけ現れる', () => {
    const p = verifiedProblem()
    const text = serializeProblem(p)
    const parsed = parseProblem(text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value).toEqual(p)
    const reparsed = parseProblem(serializeProblem(parsed.value))
    expect(reparsed.ok).toBe(true)
    if (reparsed.ok) expect(reparsed.value).toEqual(p)
    // フィールド順は固定: verification は garbage の後ろに 1 回だけ。
    expect(text.split('verification').length - 1).toBe(1)
    expect(text.indexOf('"verification"')).toBeGreaterThan(
      text.indexOf('"garbage"')
    )
  })

  it('P175-PRB-02: verification の無い従来形式は undefined のまま読み込め、直列化にも現れない', () => {
    const legacy = seedProblem({ garbage: true })
    const parsed = parseProblem(serializeProblem(legacy))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value.verification).toBeUndefined()
    expect(serializeProblem(parsed.value)).not.toContain('verification')
  })

  it('P175-PRB-03: solvable の不正値・欠落は verification.solvable を指す error で弾く (throw しない)', () => {
    const solution = [
      { cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 },
    ]
    const cases: [string, Record<string, unknown>][] = [
      ["'unsolvable'", { solvable: 'unsolvable', solution }],
      ["'unknown'", { solvable: 'unknown', solution }],
      ['true', { solvable: true, solution }],
      ['1', { solvable: 1, solution }],
      ['欠落', { solution }],
    ]
    for (const [name, verification] of cases) {
      const text = JSON.stringify({
        version: 1,
        id: 't',
        cols: 5,
        rows: 10,
        seed: 's',
        goal: { type: 'make777' },
        verification,
      })
      let result: ReturnType<typeof parseProblem> | undefined
      expect(() => {
        result = parseProblem(text)
      }, name).not.toThrow()
      expect(result?.ok, name).toBe(false)
      if (result && !result.ok) {
        expect(result.error, name).toContain('verification.solvable')
      }
    }
  })

  it('P175-PRB-04: solution / 手 / セルの不正形はすべて { ok: false, error: 非空 } で弾く', () => {
    const move = { cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }
    const cases: [string, unknown][] = [
      ['solution 欠落', { solvable: 'verified' }],
      ['solution が空配列', { solvable: 'verified', solution: [] }],
      ['solution が配列でない', { solvable: 'verified', solution: 'x' }],
      [
        '手の cells が空',
        { solvable: 'verified', solution: [{ cells: [], col: 2, row: 9 }] },
      ],
      [
        '手の col が非整数',
        { solvable: 'verified', solution: [{ ...move, col: 1.5 }] },
      ],
      [
        '手の row が非整数',
        { solvable: 'verified', solution: [{ ...move, row: 9.5 }] },
      ],
      [
        'セル値 0',
        {
          solvable: 'verified',
          solution: [
            { cells: [{ value: 0, dCol: 0, dRow: 0 }], col: 2, row: 9 },
          ],
        },
      ],
      [
        'セル値 8',
        {
          solvable: 'verified',
          solution: [
            { cells: [{ value: 8, dCol: 0, dRow: 0 }], col: 2, row: 9 },
          ],
        },
      ],
      [
        'セルの dCol が非整数',
        {
          solvable: 'verified',
          solution: [
            { cells: [{ value: 7, dCol: 0.5, dRow: 0 }], col: 2, row: 9 },
          ],
        },
      ],
      ['verification 自体が文字列', 'verified'],
      ['verification 自体が null', null],
    ]
    for (const [name, verification] of cases) {
      const text = JSON.stringify({
        version: 1,
        id: 't',
        cols: 5,
        rows: 10,
        seed: 's',
        goal: { type: 'make777' },
        verification,
      })
      let result: ReturnType<typeof parseProblem> | undefined
      expect(() => {
        result = parseProblem(text)
      }, name).not.toThrow()
      expect(result?.ok, name).toBe(false)
      if (result && !result.ok) {
        expect(result.error.length, name).toBeGreaterThan(0)
      }
    }
  })

  it('P175-PRB-06: 顔としてありえない検証記録 (手数超過 / col・row 範囲外 / セル重複 / セル数超過) をフィールドを指す error で弾く', () => {
    const move = { cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }
    const cases: [string, Record<string, unknown>, unknown, string][] = [
      // [名前, goal, verification, error に含まれるべき語]
      [
        'scoreWithinMoves の maxMoves を超える手数',
        { type: 'scoreWithinMoves', targetScore: 100, maxMoves: 1 },
        { solvable: 'verified', solution: [move, move] },
        'solution',
      ],
      [
        'col が盤面の列範囲外 (大きすぎ)',
        { type: 'make777' },
        { solvable: 'verified', solution: [{ ...move, col: 5 }] },
        'col',
      ],
      [
        'col が負',
        { type: 'make777' },
        { solvable: 'verified', solution: [{ ...move, col: -1 }] },
        'col',
      ],
      [
        'row が盤面の行範囲外',
        { type: 'make777' },
        { solvable: 'verified', solution: [{ ...move, row: 10 }] },
        'row',
      ],
      [
        'row がはみ出し着地の下限 (-3) 未満',
        { type: 'make777' },
        { solvable: 'verified', solution: [{ ...move, row: -4 }] },
        'row',
      ],
      [
        '同一手内で (dCol, dRow) が重複',
        { type: 'make777' },
        {
          solvable: 'verified',
          solution: [
            {
              cells: [
                { value: 7, dCol: 0, dRow: 0 },
                { value: 7, dCol: 0, dRow: 0 },
              ],
              col: 2,
              row: 9,
            },
          ],
        },
        'cells',
      ],
      [
        'セル数が最大の合法ピース (3) を超える',
        { type: 'make777' },
        {
          solvable: 'verified',
          solution: [
            {
              cells: [
                { value: 1, dCol: 0, dRow: 0 },
                { value: 2, dCol: 1, dRow: 0 },
                { value: 3, dCol: 2, dRow: 0 },
                { value: 4, dCol: 3, dRow: 0 },
              ],
              col: 0,
              row: 9,
            },
          ],
        },
        'cells',
      ],
    ]
    for (const [name, goal, verification, needle] of cases) {
      const text = JSON.stringify({
        version: 1,
        id: 't',
        cols: 5,
        rows: 10,
        seed: 's',
        goal,
        verification,
      })
      let result: ReturnType<typeof parseProblem> | undefined
      expect(() => {
        result = parseProblem(text)
      }, name).not.toThrow()
      expect(result?.ok, name).toBe(false)
      if (result && !result.ok) {
        expect(result.error.length, name).toBeGreaterThan(0)
        expect(result.error, name).toContain(needle)
      }
    }
    // 境界内: はみ出し着地の row -1 は正当な記録として受理する。
    const okText = JSON.stringify({
      version: 1,
      id: 't',
      cols: 5,
      rows: 10,
      seed: 's',
      goal: { type: 'make777' },
      verification: {
        solvable: 'verified',
        solution: [{ ...move, row: -1 }],
      },
    })
    expect(parseProblem(okText).ok).toBe(true)
    // 境界ちょうど: row = -3 (= -MAX_PIECE_CELLS、はみ出し着地の
    // 下限そのもの) も正当な記録として受理する (上の -4 却下と対)。
    const lowerBoundText = JSON.stringify({
      version: 1,
      id: 't',
      cols: 5,
      rows: 10,
      seed: 's',
      goal: { type: 'make777' },
      verification: {
        solvable: 'verified',
        solution: [{ ...move, row: -3 }],
      },
    })
    expect(parseProblem(lowerBoundText).ok).toBe(true)
  })

  it('P175-PRB-05: 棋譜経由でも verification は往復し、makeProblemKifu は検証記録を深くコピーする', () => {
    const problem = verifiedProblem()
    const kifu = makeProblemKifu(problem, problem.verification!.solution)
    const parsed = parseProblem(serializeProblemKifu(kifu))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.verification).toEqual(problem.verification)
    }

    // 記録後に元の検証記録を書き換えても棋譜は変わらない。
    problem.verification!.solution[0].col = 99
    expect(kifu.problem.verification!.solution[0].col).toBe(2)
  })
})

describe('Issue #200: 帰属ゲート / シード盤面の清浄化 / 目標ラベル', () => {
  /** 文字列行配列 (5 列 × 10 行) を GameState へ変換する。 */
  function stateOf(rows: string[]): GameState {
    const state = createInitialGameState()
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const ch = rows[r][c]
        state.board[r][c] =
          ch === '.'
            ? null
            : (parseInt(ch, 10) as GameState['board'][number][number])
      }
    }
    return state
  }
  const key = (row: number, col: number): number => row * 5 + col

  it('P200-PRB-01 [REG]: 帰属ゲート — 開始時点で揃っていた 7 連続の消去は成功に数えず、開始後に形成された連続は数える', () => {
    // 最下段に横 777 が立っている盤面。
    const standing = stateOf([
      ...Array.from({ length: 9 }, () => '.....'),
      '777..',
    ])
    const initial = findSevenRunKeys(standing)
    const standingKey = sevenRunKey([key(9, 0), key(9, 1), key(9, 2)])
    expect(initial).toEqual(new Set([standingKey]))
    // 消去される連続のキーは開始スナップショットと一致する。
    expect(
      clearedSevenRunKeys(standing, new Set([key(9, 0), key(9, 1), key(9, 2)]))
    ).toEqual([standingKey])
    // ゲート: 同じセル位置の連続が消えても「新しい 777」ではない。
    expect(
      consumeSevenRunClears(
        standing,
        new Set([key(9, 0), key(9, 1), key(9, 2)]),
        initial
      ).credited
    ).toBe(false)

    // 開始後に形成された連続 (最下段 cols 2-4) はスナップショットに
    // 無いため、同じゲートを通る。
    const shifted = stateOf([
      ...Array.from({ length: 9 }, () => '.....'),
      '..777',
    ])
    expect(
      consumeSevenRunClears(
        shifted,
        new Set([key(9, 2), key(9, 3), key(9, 4)]),
        initial
      ).credited
    ).toBe(true)
    // スナップショットが空なら、立っていた連続でも当然に数える。
    expect(
      consumeSevenRunClears(
        standing,
        new Set([key(9, 0), key(9, 1), key(9, 2)]),
        new Set()
      ).credited
    ).toBe(true)
  })

  it('P200-PRB-02 [REG]: シード盤面コーパス (seed-0..seed-499) はすべて消去グループを持たない', () => {
    for (let i = 0; i < 500; i++) {
      const seed = `seed-${i}`
      const state = stateOf(generateSeededBoard(seed))
      expect(findClearGroups(state), seed).toEqual([])
    }
  })

  it('P200-PRB-03 [REG]: seed-178 は清浄化され、修正前の盤面 (最下段 77722) とは異なる', () => {
    const board = generateSeededBoard('seed-178')
    expect(findClearGroups(stateOf(board))).toEqual([])
    // 修正前の生成結果 (ベース c009ef5 で実測したリテラル)。
    const preFix = [
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.1...',
      '22212',
      '77722',
    ]
    expect(board).not.toEqual(preFix)
    // 決定的な結果そのものも固定する (Issue #361 で数字プールが
    // 1〜6 混合へ変わった後の生成結果。最下 4 行は
    // .11.. / .1235 / 31171 / 31135)。
    expect(board).toEqual([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.11..',
      '.1235',
      '31171',
      '31135',
    ])
  })

  it('P200-PRB-04 [PRES]: 生成の決定性 — 同じシードは常に同じ盤面で、配布列の消費に影響されない', () => {
    for (const seed of ['seed-178', 'seed-3', 'prb-seed', 'seed-499']) {
      const first = generateSeededBoard(seed)
      expect(generateSeededBoard(seed)).toEqual(first)
      // 配布列ストリームを引いても盤面ストリームは変わらない。
      const source = createPieceSource({ seed })
      source()
      source()
      expect(generateSeededBoard(seed)).toEqual(first)
    }
  })

  it('P200-PRB-05 [PRES]: シード盤面の不変条件 — 10 行 × 5 列、各列は下詰めで高さ 2〜4、7 は全体で 1〜3 個', () => {
    // 違反は文字列で集めて最後に一括で縛る (シードごとに expect を
    // 繰り返すと 500 件のコーパスでは実行時間が膨らむため)。
    const violations: string[] = []
    for (let i = 0; i < 500; i++) {
      const seed = `seed-${i}`
      const board = generateSeededBoard(seed)
      if (board.length !== 10) violations.push(`${seed}: rows=${board.length}`)
      let sevens = 0
      for (const row of board) {
        if (row.length !== 5) violations.push(`${seed}: row "${row}"`)
        for (const ch of row) {
          // Issue #361: 数字プールは 1〜6 の混合 + 7 (旧: 1・2・7 のみ)。
          if (!'1234567.'.includes(ch)) violations.push(`${seed}: char "${ch}"`)
          if (ch === '7') sevens++
        }
      }
      if (sevens < 1 || sevens > 3) violations.push(`${seed}: sevens=${sevens}`)
      for (let c = 0; c < 5; c++) {
        let height = 0
        let seenEmpty = false
        let contiguous = true
        for (let r = 9; r >= 0; r--) {
          if (board[r][c] === '.') {
            seenEmpty = true
          } else {
            // 空セルの下にブロックがある列は無い (下詰め)。
            if (seenEmpty) contiguous = false
            height++
          }
        }
        if (!contiguous) violations.push(`${seed}: col ${c} not contiguous`)
        if (height < 2 || height > 4)
          violations.push(`${seed}: col ${c} height=${height}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('P200-PRB-06 [PRES]: シード盤面 (seed-3 / seed-4) の決定的な生成結果を固定する', () => {
    // Issue #361 で数字プールが 1〜6 の混合へ変わり、生成器も構成的
    // 生成へ置き換わったため、全シードの盤面が従来 (1・2・7 のみ)
    // から変わった。リテラルは #361 後の生成器で実測したもので、
    // 生成方式の意図しないドリフトを検出するために固定する。
    expect(generateSeededBoard('seed-3')).toEqual([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.1...',
      '.3..3',
      '47176',
      '54712',
    ])
    expect(generateSeededBoard('seed-4')).toEqual([
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '.....',
      '332.7',
      '22454',
      '14411',
    ])
  })

  it('P200-PRB-08 [REG]: はみ出しセル同士の横連続は発明しない — 3 列のはみ出し縦連続だけが本物の連続の盤面では、開始スナップショットにある連続の消去は credited にならない (レビュー S1)', () => {
    // 3 列それぞれが、はみ出しセル (row −1) + 盤面 row 0・row 1 で
    // 縦の 7 連続を持つ盤面。本物の 7 連続はすべて開始時点の
    // スナップショット (findSevenRunKeys) に入っている。
    const state = createInitialGameState()
    for (const c of [0, 1, 2]) {
      state.board[0][c] = 7
      state.board[1][c] = 7
    }
    state.overflowCells = [0, 1, 2].map(c => ({
      value: 7 as const,
      col: c,
      row: -1,
    }))
    const pending = findSevenRunKeys(state)
    for (const c of [0, 1, 2]) {
      expect(pending).toContain(
        sevenRunKey([overflowPositionKey(c, -1), key(0, c), key(1, c)])
      )
    }

    // 全セルが消える消去イベント。検出される 7 連続キーはすべて
    // スナップショット側と一致し、それ以外のキーは現れない。
    const cleared = new Set<number>()
    for (const c of [0, 1, 2]) {
      cleared.add(overflowPositionKey(c, -1))
      cleared.add(key(0, c))
      cleared.add(key(1, c))
    }
    expect(new Set(clearedSevenRunKeys(state, cleared))).toEqual(pending)

    // 修正前は、はみ出しセル 3 個を横に並べた「発明された」横連続の
    // キーがスナップショットに無いため credited=true に化けていた。
    // 本物の連続はすべて開始前から存在したので、成功には数えない。
    const result = consumeSevenRunClears(state, cleared, pending)
    expect(result.credited).toBe(false)
    // 消えた連続はすべて消費され、未消費集合は空になる。
    expect(result.nextPending).toEqual(new Set())
  })

  it('P200-PRB-09 [REG]: はみ出し 7 が本物の縦連続を延長する場合、findSevenRunKeys と clearedSevenRunKeys は同一キーで一致する (レビュー S1)', () => {
    const state = createInitialGameState()
    state.board[0][2] = 7
    state.board[1][2] = 7
    state.overflowCells = [{ value: 7, col: 2, row: -1 }]
    const expectedKey = sevenRunKey([
      overflowPositionKey(2, -1),
      key(0, 2),
      key(1, 2),
    ])
    // スナップショット側: はみ出しを含む縦連続がちょうどこのキーで現れる。
    expect(findSevenRunKeys(state)).toEqual(new Set([expectedKey]))
    // 消去側: 全セルが消えるとき、同じキーがそのまま返る。
    const all = new Set([overflowPositionKey(2, -1), key(0, 2), key(1, 2)])
    expect(clearedSevenRunKeys(state, all)).toEqual([expectedKey])
    // 一部だけでは「消えた」ことにならない (両検出器で同じ意味論)。
    expect(clearedSevenRunKeys(state, new Set([key(0, 2), key(1, 2)]))).toEqual(
      []
    )
  })

  it('P200-PRB-10 [REG]: buildFallbackSeededBoard は不変条件を構成で満たし決定的である (レビュー S2)', () => {
    for (const [cols, rows] of [
      [5, 10],
      [4, 8],
      [6, 12],
    ] as const) {
      const grid = buildFallbackSeededBoard(cols, rows)
      expect(grid, `${cols}x${rows}`).toHaveLength(rows)
      for (const row of grid) expect(row).toHaveLength(cols)
      // 決定的: 2 回呼んでも同一盤面。
      expect(buildFallbackSeededBoard(cols, rows)).toEqual(grid)

      let sevens = 0
      for (let c = 0; c < cols; c++) {
        let height = 0
        for (let r = 0; r < rows; r++) {
          if (grid[r][c] === '7') sevens++
          if (grid[r][c] !== '.') height++
        }
        // 各列の高さは 2〜4 (行数でクランプ)。
        expect(height, `${cols}x${rows} col ${c}`).toBeGreaterThanOrEqual(2)
        expect(height, `${cols}x${rows} col ${c}`).toBeLessThanOrEqual(
          Math.min(4, rows)
        )
        // 浮きセルなし: 非空セルは下端から height 個だけに限る。
        for (let r = 0; r < rows; r++) {
          expect(grid[r][c] !== '.', `${cols}x${rows} (${r},${c})`).toBe(
            r >= rows - height
          )
        }
      }
      // 7 は全体で 1〜3 個。標準サイズ (5,10) ではちょうど 3 個。
      expect(sevens, `${cols}x${rows}`).toBeGreaterThanOrEqual(1)
      expect(sevens, `${cols}x${rows}`).toBeLessThanOrEqual(3)
      if (cols === 5 && rows === 10) expect(sevens).toBe(3)

      // 消去グループは存在しない。
      const state: GameState = {
        ...createInitialGameState(),
        cols,
        rows,
        board: grid.map(row =>
          row.map(ch =>
            ch === '.'
              ? null
              : (parseInt(ch, 10) as GameState['board'][number][number])
          )
        ),
      }
      expect(findClearGroups(state), `${cols}x${rows}`).toEqual([])
    }
  })

  it('P200-PRB-07: problemGoalLabel — 目標種別ごとの表示ラベルと null', () => {
    expect(problemGoalLabel({ type: 'make777' })).toBe('目標：777を作る')
    expect(problemGoalLabel({ type: 'clearTargets' })).toBe('目標：7を全部消す')
    expect(
      problemGoalLabel({
        type: 'scoreWithinMoves',
        targetScore: 500,
        maxMoves: 9,
      })
    ).toBe('目標：9手以内に500点')
    expect(problemGoalLabel(null)).toBeNull()
  })
})
