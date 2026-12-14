/**
 * 問題ソルバー (Issue #175) のユニットテスト。
 *
 * 対象: `src/game/problemSolver.ts` (`solveProblem` / `verifyProblem` /
 * `solverMoveLimit`)。
 *
 * - 既知解のある正典フィクスチャ (F1〜F4) で検証済みになること、
 *   模範解答が棋譜リプレイ (`simulateKifu`、Issue #168) でも目標を
 *   達成すること。
 * - 予算 (ノード数 / 時間 / 手数) の打ち切りがすべて unverified に
 *   なること。結果は 'verified' / 'unverified' の 2 状態だけで、
 *   「解なし」を返す・示唆することは決してない (用語規律)。
 * - 入力の問題定義・ライブ GameState を mutate しないこと。
 *
 * 盤面文字列: 5 列 × 10 行、0 行目 = 最上段、`.` = 空。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  SOLVER_DEFAULT_MAX_MOVES,
  SOLVER_MAX_MS,
  SOLVER_MAX_NODES,
  solveProblem,
  solverMoveLimit,
  verifyProblem,
  type SolveResult,
} from './problemSolver'
import { buildGameStateFromProblem, createPieceSource } from './problem'
import { scoreGainForClear } from './ChainRunner'
import { countSevens } from './board'
import { encodeBoardRows } from '../kifu/boardCodec'
import { simulateKifu } from '../kifu/replay'
import type { KifuRecord } from '../kifu/types'
import type { ProblemDefinition, ProblemMove } from '../types/Problem'

// ---------------------------------------------------------------------------
// 正典フィクスチャ
// ---------------------------------------------------------------------------

const EMPTY_ROWS_9 = Array.from({ length: 9 }, () => '.....')
const EMPTY_BOARD = Array.from({ length: 10 }, () => '.....')

function baseProblem(overrides: Partial<ProblemDefinition>): ProblemDefinition {
  return {
    version: 1,
    id: 'fx',
    cols: 5,
    rows: 10,
    goal: { type: 'make777' },
    ...overrides,
  }
}

/** F1: `77...` + 単体 7 を col 2 へ落とすと 777 (1 手、600 点)。 */
function fixtureF1(): ProblemDefinition {
  return baseProblem({
    id: 'fx-1',
    board: [...EMPTY_ROWS_9, '77...'],
    seed: 'fx-1',
    dealt: [{ shape: 'single', values: [7] }],
  })
}

/** F2: `7....` + 単体 7 が 2 個。最短解は 2 手。 */
function fixtureF2(): ProblemDefinition {
  return baseProblem({
    id: 'fx-2',
    board: [...EMPTY_ROWS_9, '7....'],
    seed: 'fx-2',
    dealt: [
      { shape: 'single', values: [7] },
      { shape: 'single', values: [7] },
    ],
  })
}

/** F3: F1 盤面 + scoreWithinMoves (600 点 / 1 手)。 */
function fixtureF3(): ProblemDefinition {
  return baseProblem({
    id: 'fx-3',
    board: [...EMPTY_ROWS_9, '77...'],
    seed: 'fx-3',
    dealt: [{ shape: 'single', values: [7] }],
    goal: { type: 'scoreWithinMoves', targetScore: 600, maxMoves: 1 },
  })
}

/** F4: 空盤面 + 単体 1 が 3 個 (7 はどこにも届かない)。 */
function fixtureF4(): ProblemDefinition {
  return baseProblem({
    id: 'fx-4',
    board: [...EMPTY_BOARD],
    dealt: [
      { shape: 'single', values: [1] },
      { shape: 'single', values: [1] },
      { shape: 'single', values: [1] },
    ],
  })
}

/** problem.test.ts の seedProblem() と同じ形のシードのみ問題。 */
function seedOnlyProblem(): ProblemDefinition {
  return {
    version: 1,
    id: 'seed-problem',
    cols: 5,
    rows: 10,
    seed: 'prb-seed',
    goal: { type: 'make777' },
  }
}

// ---------------------------------------------------------------------------
// 用語規律ヘルパー (P175-SLV-08)
// ---------------------------------------------------------------------------

/** 結果が 2 状態のどちらかであり、「解なし」を含まないことを固定する。 */
function assertTwoState(result: SolveResult): void {
  expect(['verified', 'unverified']).toContain(result.status)
  const scan = (value: unknown): void => {
    if (typeof value === 'string') expect(value).not.toBe('unsolvable')
    else if (Array.isArray(value)) value.forEach(scan)
    else if (typeof value === 'object' && value !== null)
      Object.values(value).forEach(scan)
  }
  scan(result)
  expect(JSON.stringify(result)).not.toContain('unsolvable')
}

// ---------------------------------------------------------------------------
// ProblemKifu → KifuRecord アダプタ (テストローカル、P175-SLV-02)
// ---------------------------------------------------------------------------

/**
 * ソルバーの模範解答を `simulateKifu` が消費する KifuRecord へ変換する。
 * ピース列は `createPieceSource` の先頭 N 個 (スポーン姿勢のタプル)、
 * 各手は記録値ゼロの KifuMove として並べる (照合は simulateKifu の
 * 再計算結果そのものを見るため verifyKifu は使わない)。
 */
function problemMovesToKifuRecord(
  problem: ProblemDefinition,
  moves: ProblemMove[]
): KifuRecord {
  const source = createPieceSource(problem)
  const pieces = moves.map(() => {
    const piece = source()
    return {
      shape: piece.shape,
      cells: piece.cells.map(c => [c.value, c.dCol, c.dRow] as const),
    }
  })
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt: '2026-12-12T00:00:00.000Z',
    mode: problem.mode ?? 'scoreAttack',
    difficulty: problem.difficulty ?? 'easy',
    battle: false,
    cols: problem.cols,
    rows: problem.rows,
    initialBoards: [problem.board!],
    pieces: [pieces],
    moves: moves.map((m, i) => ({
      player: 0,
      piece: i,
      col: m.col,
      row: m.row,
      cells: m.cells.map(c => [c.value, c.dCol, c.dRow] as const),
      cleared: 0,
      chains: 0,
      score: 0,
      garbageSent: 0,
      garbageDropped: [],
    })),
    result: { kind: 'win', winner: null, scores: [0], elapsedMs: 0 },
    finalBoards: [problem.board!],
  }
}

describe('solveProblem: 既知解フィクスチャ (Issue #175)', () => {
  it('P175-SLV-01: F1 は 1 手 (col 2) で検証済みになり、スコア 600', async () => {
    const result = await solveProblem(fixtureF1())
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    expect(result.moves[0].col).toBe(2)
    expect(result.score).toBe(600)
    expect(result.nodesExplored).toBeGreaterThanOrEqual(1)
  })

  it('P175-SLV-02: F1 の模範解答は simulateKifu のリプレイでも目標を達成する', async () => {
    const problem = fixtureF1()
    const result = await solveProblem(problem)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    const sim = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(sim.finalStates[0].score).toBe(result.score)
    expect(sim.finalStates[0].score).toBe(600)
    expect(countSevens(sim.finalStates[0])).toBe(0)
    expect(sim.computedOutcomes[0].cleared).toBeGreaterThanOrEqual(3)
  })

  it('P175-SLV-03: F2 は最短 2 手で検証済み (BFS)、リプレイは 2 手目で初めて目標到達', async () => {
    const problem = fixtureF2()
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(2)
    const full = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(full.finalStates[0].score).toBe(600)
    expect(countSevens(full.finalStates[0])).toBe(0)
    // 1 手だけでは 7 が 2 個残り、目標には届かない。
    const truncated = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves.slice(0, 1))
    )
    expect(countSevens(truncated.finalStates[0])).toBe(2)
    expect(truncated.finalStates[0].score).toBe(0)
  })

  it('P175-SLV-04: F1 盤面 + clearTargets 目標も 1 手で検証済み', async () => {
    const problem = baseProblem({
      id: 'fx-1ct',
      board: [...EMPTY_ROWS_9, '77...'],
      seed: 'fx-1',
      dealt: [{ shape: 'single', values: [7] }],
      goal: { type: 'clearTargets' },
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    const sim = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(countSevens(sim.finalStates[0])).toBe(0)
  })

  it('P175-SLV-26: dealt が手数上限より短くてもシードの続きで 1 手解が検証済みになる', async () => {
    // フィクスチャ規則: dealt 長 < 実効手数上限のフィクスチャは
    // 必ずシードを持ち、末尾の配布が決定的であること。
    const problem = baseProblem({
      id: 'fx-26',
      board: [...EMPTY_ROWS_9, '77...'],
      seed: 'fx-26',
      dealt: [{ shape: 'single', values: [7] }],
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    expect(result.score).toBe(600)
  })

  it('P175-SLV-30: battle + garbage の問題も同じ 1 手解で検証済みになる', async () => {
    const battleProblem = baseProblem({
      id: 'fx-1vs',
      board: [...EMPTY_ROWS_9, '77...'],
      seed: 'fx-1',
      dealt: [{ shape: 'single', values: [7] }],
      battle: true,
      garbage: true,
    })
    const single = await solveProblem(fixtureF1())
    const result = await solveProblem(battleProblem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    expect(single.status).toBe('verified')
    if (result.status !== 'verified' || single.status !== 'verified') return
    expect(result.moves).toEqual(single.moves)
    expect(result.score).toBe(600)
  })
})

describe('verifyProblem のパッケージング (Issue #175)', () => {
  it('P175-SLV-05: 検証記録つき問題と模範解答の棋譜互換レコードを返す', async () => {
    const result = await verifyProblem(fixtureF1())
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.problem.verification).toEqual({
      solvable: 'verified',
      solution: result.kifu.moves,
    })
    expect(result.kifu.kind).toBe('amanuma-problem-kifu')
    expect(result.kifu.outcome).toEqual({
      success: true,
      movesUsed: 1,
      score: 600,
    })
    // 棋譜ヘッダの問題にも同じ検証記録が載る。
    expect(result.kifu.problem.verification).toEqual(
      result.problem.verification
    )
    expect(result.kifu.moves).toHaveLength(1)
  })

  it('P175-SLV-19: verifyProblem は新しいオブジェクトを返し、検証記録は棋譜側と独立', async () => {
    const input = fixtureF1()
    const result = await verifyProblem(input)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.problem).not.toBe(input)
    expect(result.problem.board).not.toBe(input.board)
    expect(result.problem.dealt).not.toBe(input.dealt)
    expect(result.problem.dealt![0]).not.toBe(input.dealt![0])
    expect(result.problem.dealt![0].values).not.toBe(input.dealt![0].values)
    expect(result.problem.goal).not.toBe(input.goal)
    // 返した問題の検証記録を書き換えても、棋譜側の記録と入力は無事。
    result.problem.verification!.solution[0].col = 99
    expect(result.kifu.problem.verification!.solution[0].col).toBe(2)
    expect(input.verification).toBeUndefined()
  })

  it('P175-SLV-37: 検証記録の solution は棋譜側の手列と配列・要素の同一性を共有しない (N4)', async () => {
    const result = await verifyProblem(fixtureF1())
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    const solution = result.problem.verification!.solution
    // 配列としても要素としても、棋譜側 (moves / ヘッダの問題側の
    // 検証記録) とは別オブジェクトであること。
    expect(solution).not.toBe(result.kifu.moves)
    expect(solution).not.toBe(result.kifu.problem.verification!.solution)
    expect(solution[0]).not.toBe(result.kifu.moves[0])
    expect(solution[0].cells).not.toBe(result.kifu.moves[0].cells)
    expect(solution[0].cells[0]).not.toBe(result.kifu.moves[0].cells[0])
    // 問題側の solution を書き換えても棋譜側は無事。
    solution[0].col = 99
    solution[0].cells[0].value = 1
    expect(result.kifu.moves[0].col).toBe(2)
    expect(result.kifu.moves[0].cells[0].value).toBe(7)
    expect(result.kifu.problem.verification!.solution[0].col).toBe(2)
  })

  it('P175-SLV-32: verifyProblem を 2 回呼ぶと問題・棋譜とも深く一致する', async () => {
    const a = await verifyProblem(fixtureF1())
    const b = await verifyProblem(fixtureF1())
    expect(a.status).toBe('verified')
    expect(b.status).toBe('verified')
    if (a.status !== 'verified' || b.status !== 'verified') return
    expect(b.problem).toEqual(a.problem)
    expect(b.kifu).toEqual(a.kifu)
  })
})

describe('決定的ゲート・遅延生成・深さ別枝刈り (Issue #175 レビュー M1/M2/S1)', () => {
  it('P175-SLV-33: シードなしで dealt が手数上限に満たない問題は探索せず unverified (nodesExplored 0)', async () => {
    // F1 と同じ盤面・配布だがシードが無い。実効手数上限は既定 10
    // で dealt は 1 個しかないため、末尾の配布は Math.random 依存に
    // なる。ゲートが無ければ 1 手目の dealt だけで「検証済み」に
    // なってしまう (プレイヤーが受け取る列と無関係な検証になる)。
    const problem = baseProblem({
      id: 'fx-33',
      board: [...EMPTY_ROWS_9, '77...'],
      dealt: [{ shape: 'single', values: [7] }],
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
  })

  it('P175-SLV-34: solveProblem は Math.random を一切消費しない (シード問題 / dealt 完備問題 / dealt 1 個のキュー水増し経路)', async () => {
    let calls = 0
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      calls++
      throw new Error('Math.random must not be consumed by the solver')
    })
    try {
      // (a) シード問題: 配布列はシード RNG の独立インスタンスから。
      const seeded = await solveProblem(fixtureF1())
      expect(seeded.status).toBe('verified')
      // (b) dealt が手数上限を完全に覆う問題 (シードなし)。
      const dealtFull = await solveProblem(fixtureF4(), { maxMoves: 3 })
      expect(dealtFull.status).toBe('unverified')
      // (c) シードなし dealt 1 個 + 手数上限 1: 初期キューの 2 枠目が
      // dealt を超えて Math.random を引く経路。構築専用コピーの
      // 水増しで決定的に保たれ、解も検証済みになる。
      const single = await solveProblem(
        baseProblem({
          id: 'fx-34',
          board: [...EMPTY_ROWS_9, '77...'],
          dealt: [{ shape: 'single', values: [7] }],
        }),
        { maxMoves: 1 }
      )
      expect(single.status).toBe('verified')
      expect(calls).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('P175-SLV-38: シードなし dealt 空 + maxNodes:0 でも Math.random を消費せず unverified (退化予算の早期 return)', async () => {
    // 回帰: maxNodes <= 0 では実効手数上限が 0 になり決定的ゲート
    // (dealt.length < effectiveLimit) が発火しないため、早期 return
    // が無いと buildGameStateFromProblem の初期キュー生成が
    // Math.random を引いてしまう (probe: seedless + dealt: [] で
    // 4 回)。予算 0 以下では状態構築自体を行わないことで塞ぐ。
    let calls = 0
    const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
      calls++
      throw new Error('Math.random must not be consumed by the solver')
    })
    try {
      const problem = baseProblem({
        id: 'fx-38',
        board: [...EMPTY_ROWS_9, '77...'],
        dealt: [],
      })
      const result = await solveProblem(problem, { maxNodes: 0 })
      assertTwoState(result)
      expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
      expect(calls).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('P175-SLV-35: 巨大な maxMoves でも予算が即座に bind する (遅延生成 + 実効上限のクランプ)', async () => {
    // maxMoves 2,000,000 を事前に実体化すると予算チェック前に
    // ハングする。実効上限は min(maxMoves, maxNodes) = 1 に
    // クランプされ、ピースは深さごとに遅延生成される。
    // 決定的ゲートも実効上限で判定するため dealt 1 個で足りる。
    const problem = baseProblem({
      id: 'fx-35',
      board: [...EMPTY_BOARD],
      dealt: [{ shape: 'single', values: [1] }],
      goal: {
        type: 'scoreWithinMoves',
        targetScore: 100,
        maxMoves: 2_000_000,
      },
    })
    const startedAt = Date.now()
    const result = await solveProblem(problem, { maxNodes: 1, maxMs: 1 })
    const elapsed = Date.now() - startedAt
    assertTwoState(result)
    expect(result.status).toBe('unverified')
    expect(result.nodesExplored).toBeLessThanOrEqual(1)
    expect(elapsed).toBeLessThan(1_000)
  })

  it('P175-SLV-36: 同じ盤面への異なる深さでの到達は枝刈りされない (nodesExplored で固定)', async () => {
    // このフィクスチャでは、同じ盤面に異なる深さで (次に来る
    // ピースが異なる状態で) 到達する経路が実際に発生する。
    // 盤面だけをキーにした旧メモ化では、浅い深さへの到達が
    // 深い深さへの到達を (スコア条件つきで) 支配してしまい、
    // 展開数が 194 に減る (旧実装に計測を入れて深さ跨ぎの
    // 枝刈りが 7 件起きることを実測で確認済み)。
    // 深さをキーに含める修正後は、深さが違えば再展開されるため
    // 218 展開になる。ピースの値はすべて相異なる (ドミノ [4,1] /
    // L [1,4,1] の回転は平行移動正規化 (N5) でも畳まれない) ため、
    // この差は深さ別枝刈りだけに帰属する。
    const problem: ProblemDefinition = {
      version: 1,
      id: 'fx-36',
      cols: 3,
      rows: 6,
      board: ['261', '461', '23.', '.64', '316', '.6.'],
      dealt: [
        { shape: 'domino', values: [4, 1] },
        { shape: 'single', values: [1] },
        { shape: 'l', values: [1, 4, 1] },
      ],
      goal: { type: 'make777' },
    }
    const result = await solveProblem(problem, {
      maxMoves: 3,
      maxNodes: 3000,
    })
    assertTwoState(result)
    expect(result.status).toBe('unverified')
    expect(result.nodesExplored).toBe(218)
  })
})

describe('予算と打ち切り (Issue #175)', () => {
  it('P175-SLV-09: 予算定数を固定する', () => {
    expect(SOLVER_MAX_NODES).toBe(20_000)
    expect(SOLVER_MAX_MS).toBe(3_000)
    expect(SOLVER_DEFAULT_MAX_MOVES).toBe(10)
  })

  it('P175-SLV-06: F2 を maxMoves:1 で解くと unverified の形だけを返す', async () => {
    const result = await solveProblem(fixtureF2(), { maxMoves: 1 })
    assertTwoState(result)
    expect(result.status).toBe('unverified')
    expect(result.nodesExplored).toBeGreaterThan(0)
    expect(result).not.toHaveProperty('moves')
    expect(result).not.toHaveProperty('score')
    expect(JSON.stringify(result)).not.toContain('unsolvable')
  })

  it('P175-SLV-07: maxMoves:0 は throw せず nodesExplored 0 の unverified', async () => {
    const result = await solveProblem(fixtureF1(), { maxMoves: 0 })
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
  })

  it('P175-SLV-10: maxNodes:0 は nodesExplored 0 の unverified', async () => {
    const result = await solveProblem(fixtureF2(), { maxNodes: 0 })
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
  })

  it('P175-SLV-11: maxNodes:1 はちょうど 1 展開で打ち切る', async () => {
    const result = await solveProblem(fixtureF2(), { maxNodes: 1 })
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 1 })
  })

  it('P175-SLV-12: maxMs:0 は即座に unverified を返し、3 秒は待たない', async () => {
    const startedAt = Date.now()
    const result = await solveProblem(fixtureF2(), { maxMs: 0 })
    const elapsed = Date.now() - startedAt
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
    expect(elapsed).toBeLessThan(2_000)
  })

  it('P175-SLV-13: シードのみ問題は maxNodes:50 でノード予算が先に bind する', async () => {
    // 実測で確認済み: 50 展開では解に届かず、ノード予算が打ち切る
    // (時間チェックは 32 展開ごとだが、50 展開は 3 秒に届かない)。
    const result = await solveProblem(seedOnlyProblem(), { maxNodes: 50 })
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 50 })
  })

  it('P175-SLV-14: 予算で打ち切った後に同じ問題を既定予算で解くと解ける (共有状態なし)', async () => {
    const problem = fixtureF2()
    const cut = await solveProblem(problem, { maxNodes: 1 })
    expect(cut).toEqual({ status: 'unverified', nodesExplored: 1 })
    const full = await solveProblem(problem)
    const fresh = await solveProblem(fixtureF2())
    expect(full.status).toBe('verified')
    expect(fresh.status).toBe('verified')
    if (full.status !== 'verified' || fresh.status !== 'verified') return
    expect(full.moves).toEqual(fresh.moves)
    expect(full.moves).toHaveLength(2)
  })

  it('P175-SLV-15: F4 は探索空間の全数え上げで unverified (nodesExplored = 105)', async () => {
    // 手計算: 単体ピースは姿勢 1 通り × アンカー列 5 通り。
    // - 深さ 1: 5 展開。空盤面への配置はすべて相異なる盤面になる。
    // - 深さ 2: 5 局面 × 5 = 25 展開。到達盤面は「同列に縦積み 5 通り」
    //   +「最下段に 2 列 C(5,2) = 10 通り」の 15 局面 (重複到達は
    //   訪問済みメモで再展開しないが、シミュレーション自体は数える)。
    // - 深さ 3: 15 局面 × 5 = 75 展開。
    // 合計 5 + 25 + 75 = 105 でキューが尽きる (予算 20,000 未満 =
    // 打ち切りではなく全数え上げによる未検証)。
    const result = await solveProblem(fixtureF4(), { maxMoves: 3 })
    assertTwoState(result)
    expect(result.status).toBe('unverified')
    expect(result.nodesExplored).toBeLessThan(SOLVER_MAX_NODES)
    expect(result.nodesExplored).toBe(105)
  })

  it('P175-SLV-31: 決定性 — 同じ問題を 2 回解くと結果全体が深く一致する', async () => {
    const a = await solveProblem(fixtureF2())
    const b = await solveProblem(fixtureF2())
    expect(b).toEqual(a)
    // シードのみ問題: 120 展開は 3 秒の時間予算に届かない規模
    // なので、時間予算は結果に影響せずノード予算だけが bind する。
    const s1 = await solveProblem(seedOnlyProblem(), { maxNodes: 120 })
    const s2 = await solveProblem(seedOnlyProblem(), { maxNodes: 120 })
    assertTwoState(s1)
    expect(s2).toEqual(s1)
  })
})

describe('目標タイプごとの検証 (Issue #175)', () => {
  it('P175-SLV-16: clearTargets で消せない 7 は unverified', async () => {
    const problem = baseProblem({
      id: 'fx-16',
      board: [...EMPTY_ROWS_9, '7....'],
      dealt: [
        { shape: 'single', values: [1] },
        { shape: 'single', values: [1] },
      ],
      goal: { type: 'clearTargets' },
    })
    const result = await solveProblem(problem, { maxMoves: 2 })
    assertTwoState(result)
    expect(result.status).toBe('unverified')
  })

  it('P175-SLV-17: F3 の targetScore を 601 に上げると 1 手では届かず unverified', async () => {
    const problem = baseProblem({
      id: 'fx-3b',
      board: [...EMPTY_ROWS_9, '77...'],
      seed: 'fx-3',
      dealt: [{ shape: 'single', values: [7] }],
      goal: { type: 'scoreWithinMoves', targetScore: 601, maxMoves: 1 },
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('unverified')
  })

  it('P175-SLV-23: 2 手のスコア累積 (80 + 600 = 680) で検証済みになる', async () => {
    // 1 手目: 単体 3 を col 2 へ → 最下段が 7,7,3,4 になり 3+4=7 の
    // 合計消去 (2 ブロック)。scoreGainForClear の式で 80 点を確認。
    const firstClear = scoreGainForClear(
      [
        {
          positions: new Set([0, 1]),
          blockCount: 2,
          isSevenRun: false,
          sevenRunLength: null,
        },
      ],
      1
    )
    expect(firstClear).toBe(80)
    // 2 手目: 単体 7 で 777 (600 点)。合計 680 は 1 手の最大 600 を
    // 厳密に上回るため、累積でなければ届かない。
    // (P175-SLV-27: この累積ラインが返ることが、スコア支配による
    // 枝刈りを経ても高スコア側の到達が残る固定になる。)
    const problem = baseProblem({
      id: 'fx-23',
      board: [...EMPTY_ROWS_9, '77.4.'],
      dealt: [
        { shape: 'single', values: [3] },
        { shape: 'single', values: [7] },
      ],
      goal: { type: 'scoreWithinMoves', targetScore: 680, maxMoves: 2 },
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.score).toBe(680)
    expect(result.moves).toHaveLength(2)
  })

  it('P175-SLV-25: 現在の意味論の固定 — (a) 7 の無い盤面の clearTargets は空振り成功しない / (b) 立っている 777 は 1 手で消えても make777 は成立しない (Issue #200 で反転)', async () => {
    const noSevens = baseProblem({
      id: 'fx-25a',
      board: [...EMPTY_BOARD],
      dealt: [{ shape: 'single', values: [1] }],
      goal: { type: 'clearTargets' },
    })
    const a = await solveProblem(noSevens, { maxMoves: 1 })
    assertTwoState(a)
    expect(a.status).toBe('unverified')

    // (b) Issue #200 で反転: 立っている 777 はプレイヤーが作ったもの
    // ではないため、何か 1 手置いて連鎖解決でそれが消えても (スコア
    // 600 は付くが) make777 の成功には数えない。配布は単体 1 のみで、
    // 他に 777 を作る材料も無いため未検証になる。修正前はこの局面が
    // 1 手で verified になっていた (早期終了バグのソルバー側の顔)。
    const standing = baseProblem({
      id: 'fx-25b',
      board: [...EMPTY_ROWS_9, '777..'],
      seed: 'fx-25b',
      dealt: [{ shape: 'single', values: [1] }],
    })
    const b = await solveProblem(standing)
    assertTwoState(b)
    expect(b.status).toBe('unverified')
    expect(b).not.toHaveProperty('moves')
    expect(b).not.toHaveProperty('score')
    // 既定予算 (3 秒) まで探索し切る局面のため、テストのタイムアウトは
    // 長めに取る (並行実行時の負荷で壁時計が膨らむ)。
  }, 20_000)
})

describe('solverMoveLimit の優先順位 (Issue #175)', () => {
  it('P175-SLV-21: 手数上限の行列 (目標 > オプション > 既定)', () => {
    const make777 = fixtureF1()
    const clearTargets = baseProblem({
      id: 'fx-21ct',
      board: [...EMPTY_ROWS_9, '7....'],
      goal: { type: 'clearTargets' },
    })
    const scoreGoal = baseProblem({
      id: 'fx-21s',
      board: [...EMPTY_ROWS_9, '7....'],
      goal: { type: 'scoreWithinMoves', targetScore: 100, maxMoves: 4 },
    })
    // (a) make777 + オプションなし → 既定 10
    expect(solverMoveLimit(make777)).toBe(10)
    // (b) make777 + {maxMoves:3} → 3
    expect(solverMoveLimit(make777, { maxMoves: 3 })).toBe(3)
    // (c) clearTargets + {maxMoves:2} → 2
    expect(solverMoveLimit(clearTargets, { maxMoves: 2 })).toBe(2)
    // (d) scoreWithinMoves (maxMoves:4) + オプションなし → 4
    expect(solverMoveLimit(scoreGoal)).toBe(4)
    // (e) scoreWithinMoves + {maxMoves:9} → 目標の 4 が勝つ
    expect(solverMoveLimit(scoreGoal, { maxMoves: 9 })).toBe(4)
    // (f) scoreWithinMoves + {maxMoves:1} → 目標の 4 が勝つ
    expect(solverMoveLimit(scoreGoal, { maxMoves: 1 })).toBe(4)
  })

  it('P175-SLV-22: 振る舞いでも目標の maxMoves がオプションに勝つ', async () => {
    // F2 の盤面・配布に scoreWithinMoves (600 点 / 1 手) を付け、
    // オプションで 10 手まで許しても 1 手では 600 点に届かない。
    const capped = baseProblem({
      id: 'fx-22',
      board: [...EMPTY_ROWS_9, '7....'],
      seed: 'fx-2',
      dealt: [
        { shape: 'single', values: [7] },
        { shape: 'single', values: [7] },
      ],
      goal: { type: 'scoreWithinMoves', targetScore: 600, maxMoves: 1 },
    })
    const a = await solveProblem(capped, { maxMoves: 10 })
    assertTwoState(a)
    expect(a.status).toBe('unverified')
    // 逆向き: F3 に {maxMoves:0} を渡しても目標の 1 手で検証済み。
    const b = await solveProblem(fixtureF3(), { maxMoves: 0 })
    assertTwoState(b)
    expect(b.status).toBe('verified')
    if (b.status !== 'verified') return
    expect(b.score).toBe(600)
  })

  it('P175-SLV-03b: F3 は 1 手ちょうどで 600 点に届き検証済み', async () => {
    const result = await solveProblem(fixtureF3())
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    expect(result.score).toBe(600)
  })
})

describe('回転の重複排除と nodesExplored (Issue #175)', () => {
  it('P175-SLV-24: 空盤面 1 手の展開数は姿勢の相異数 × 列数に一致する', async () => {
    // distinctOrientations は重複判定の前に平行移動を正規化する
    // (最小 dCol / dRow を 0 に揃える。値はセルに付随する) ため、
    // 平行移動で重なる姿勢は同一視される (N5)。
    // ドミノ [2,2]: 180° 回転は平行移動で元の姿勢に一致し、値も
    // 同じため畳まれる。残るのは横向き (列数 4) + 縦向き (列数 5)
    // = 9。
    // ドミノ [2,3]: 値が異なるため 4 姿勢すべて相異なる:
    // 横 [2,3] 4 + 縦 (2 の下に 3) 5 + 横 [3,2] 4 + 縦 (3 の下に 2) 5
    // = 18。
    const cases: [ProblemDefinition['dealt'], number][] = [
      [[{ shape: 'single', values: [1] }], 5],
      [[{ shape: 'domino', values: [2, 2] }], 9],
      [[{ shape: 'domino', values: [2, 3] }], 18],
    ]
    for (const [dealt, expected] of cases) {
      const problem = baseProblem({
        id: 'fx-24',
        board: [...EMPTY_BOARD],
        dealt,
      })
      const result = await solveProblem(problem, { maxMoves: 1 })
      assertTwoState(result)
      expect(result.status).toBe('unverified')
      expect(result.nodesExplored).toBe(expected)
    }
  })
})

describe('はみ出し (水面) の扱い (Issue #175)', () => {
  it('P175-SLV-28a: 満杯の列への配置は throw せず、分岐が打ち切られて unverified', async () => {
    const board = Array.from({ length: 10 }, () => '6....')
    const problem = baseProblem({
      id: 'fx-28a',
      board,
      dealt: [{ shape: 'single', values: [1] }],
    })
    const result = await solveProblem(problem, { maxMoves: 1 })
    assertTwoState(result)
    expect(result.status).toBe('unverified')
  })

  it('P175-SLV-28b: 目標達成は水面ルールより先に判定される (はみ出しセルが残る手でも検証済み)', async () => {
    // col 0: 7,7 の下に 6 が 8 個 / col 1: 6 が 10 個 (満杯)。
    // ドミノ [7,6] を横向きに col 0 へ落とすと両セルとも盤面の上
    // (row -1) に固定される: 7 は col 0 の 7,7 と縦 777 を作って
    // 消えるが、6 は満杯の col 1 の上に残り、合計 7 の部分列も
    // 作らない (6 の列) ため、はみ出しセルとして本当に残る。
    // それでも目標達成が先に判定され、解として採用される。
    const board = Array.from({ length: 10 }, (_, r) =>
      r < 2 ? '76...' : '66...'
    )
    const problem = baseProblem({
      id: 'fx-28b',
      board,
      dealt: [{ shape: 'domino', values: [7, 6] }],
    })
    const result = await solveProblem(problem, { maxMoves: 1 })
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    expect(result.moves[0].row).toBe(-1)
    // リプレイの最終局面にもはみ出しセルが残っていることを確認する。
    const sim = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(sim.finalStates[0].overflowCells).toEqual([
      { value: 6, col: 1, row: -1 },
    ])
    expect(sim.finalStates[0].score).toBe(result.score)
  })
})

describe('非破壊性 (Issue #175)', () => {
  it('P175-SLV-18: solveProblem / verifyProblem は入力の問題定義を mutate しない', async () => {
    const problem = fixtureF1()
    const snapshot = JSON.parse(JSON.stringify(problem)) as ProblemDefinition
    await solveProblem(problem)
    expect(problem).toEqual(snapshot)
    await verifyProblem(problem)
    expect(problem).toEqual(snapshot)

    // 既に検証記録を持つ入力でも、その記録は触られない。
    const verified = await verifyProblem(fixtureF1())
    expect(verified.status).toBe('verified')
    if (verified.status !== 'verified') return
    const withRecord = verified.problem
    const snapshot2 = JSON.parse(
      JSON.stringify(withRecord)
    ) as ProblemDefinition
    await solveProblem(withRecord)
    await verifyProblem(withRecord)
    expect(withRecord).toEqual(snapshot2)
  })

  it('P175-SLV-20: solveProblem はライブ GameState (盤面・スコア・キュー) を触らない', async () => {
    const problem = fixtureF1()
    const built = buildGameStateFromProblem(problem)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const { state } = built.value
    const boardBefore = encodeBoardRows(state)
    const scoreBefore = state.score
    const nextBefore = structuredClone(state.nextBlocks)
    await solveProblem(problem)
    expect(encodeBoardRows(state)).toEqual(boardBefore)
    expect(state.score).toBe(scoreBefore)
    expect(state.nextBlocks).toEqual(nextBefore)
  })

  it('P175-SLV-29: 構築できない問題 (盤面もシードも無い) は throw せず unverified', async () => {
    const broken = {
      version: 1,
      id: 'x',
      cols: 5,
      rows: 10,
      goal: { type: 'make777' },
    } as ProblemDefinition
    const result = await solveProblem(broken)
    assertTwoState(result)
    expect(result).toEqual({ status: 'unverified', nodesExplored: 0 })
  })

  it('P175-SLV-08: このファイルで得る結果はすべて 2 状態のみで「解なし」を含まない', async () => {
    const results: SolveResult[] = [
      await solveProblem(fixtureF1()),
      await solveProblem(fixtureF2(), { maxMoves: 1 }),
      await solveProblem(fixtureF4(), { maxMoves: 3 }),
      await solveProblem(seedOnlyProblem(), { maxNodes: 10 }),
    ]
    for (const result of results) assertTwoState(result)
    const verified = await verifyProblem(fixtureF1())
    expect(['verified', 'unverified']).toContain(verified.status)
    expect(JSON.stringify(verified)).not.toContain('unsolvable')
  })
})

describe('Issue #200: ソルバーの帰属ゲート同等性', () => {
  const EMPTY_ROWS_8 = Array.from({ length: 8 }, () => '.....')

  it('P200-SLV-01 [REG]: 立っている 777 の問題は verifyProblem でも未検証で、検証記録は作られない (P175-SLV-25(b) のパッケージング側)', async () => {
    // P175-SLV-25(b) は solveProblem レベルで同じ局面を固定する。
    // ここでは verifyProblem 経由でも検証記録・棋譜が一切作られない
    // ことを固定する。
    const standing = baseProblem({
      id: 'fx-25b',
      board: [...EMPTY_ROWS_9, '777..'],
      seed: 'fx-25b',
      dealt: [{ shape: 'single', values: [1] }],
    })
    const result = await verifyProblem(standing)
    assertTwoState(result as SolveResult)
    expect(result.status).toBe('unverified')
    expect(result).not.toHaveProperty('problem')
    expect(result).not.toHaveProperty('kifu')
    // P175-SLV-25(b) と同じく既定予算まで探索し切る局面。
  }, 20_000)

  it('P200-SLV-03 [PRES]: 重力で位置がずれた 777 はプレイヤーの達成として 1 手で検証済みになり、リプレイでも一致する', async () => {
    // 設計フィクスチャ (row8 '777..' / row9 '223..') は、row8 の 777
    // 自体が消去グループとして 1 段目に 223 と同時消しされてしまう
    // (実測: (600+180)×1.5 = 1170、帰属ゲートで不成立) ため、「1 段目
    // の消去で 7 が落ちて新しい位置で揃う」局面にはならない。そこで
    // 縦型のずらし局面に替える: col2 の 7,7 と最下段の 7 の間に
    // 2+2+3 (180 点) のグループがあり、1 段目でそれが消えると 7 が
    // 落ちて縦 777 が新しい位置集合で揃い、2 段目で消える。
    // 期待値 (1 手 / 180 + 600×3 = 1980) は設計通り。
    const problem = baseProblem({
      id: 'fx-200-shift',
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..7..',
        '..7..',
        '..223',
        '..7..',
      ],
      seed: 'fx-200-shift',
      dealt: [{ shape: 'single', values: [1] }],
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(1)
    expect(result.score).toBe(1980)
    // リプレイ同等性 (P175-SLV-02 と同じ経路): 最終スコアが一致する。
    const sim = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(sim.finalStates[0].score).toBe(1980)
    expect(countSevens(sim.finalStates[0])).toBe(0)
  })

  it('P200-SLV-04 [REG]: 1 手目で立っていた 777 が消え (600 点は付くが不成立)、2 手目に別の位置で作った 777 で検証済みになる', async () => {
    // 設計フィクスチャ (row8 '77...' / row9 '777..') では、2 手目の
    // 777 が開始時点の連続と全く同じセル位置集合 (最下段 cols 0-2)
    // に再形成されるため、位置キーで判定する帰属ゲートに弾かれて
    // 未検証になる (実測)。そこで row8 の 77 を cols 2-3 に置き、
    // 2 手目の連続が最下段 cols 2-4 (新しい位置集合) に形成される
    // 局面に替える。期待値 (2 手 / 600 + 600 = 1200) は設計通り。
    const problem = baseProblem({
      id: 'fx-200-4',
      board: [...EMPTY_ROWS_8, '..77.', '777..'],
      seed: 'fx-200-4',
      dealt: [
        { shape: 'single', values: [1] },
        { shape: 'single', values: [7] },
      ],
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(2)
    expect(result.score).toBe(1200)
  })

  it('P200-SLV-05 [REG]: 1 手目で配布された 777 が消えた後、同じ位置に新しく作った 777 は消費意味論で帰属し検証済みになる', async () => {
    // 消費意味論 (consumeSevenRunClears) の固定: 1 手目で最下段の
    // 配布 777 が消えると、その位置キーは pending 集合から消費
    // (除去) される。2 手目に row8 の 77 が落ちて単体 7 と合わさり、
    // 全く同じ位置集合 (最下段 cols 0-2) に新しい 777 が形成されると、
    // それは未消費のためプレイヤーの達成として数えられる。
    // 位置同一性ゲート (消費なしの旧実装) では 2 手目の連続が開始時
    // の連続と同じ位置集合であることを理由に弾かれ、このケースは
    // 未検証になって失敗する (P200-SLV-04 の旧フィクスチャで実測済み)。
    const problem = baseProblem({
      id: 'fx-200-5',
      board: [...EMPTY_ROWS_8, '77...', '777..'],
      seed: 'fx-200-5',
      dealt: [
        { shape: 'single', values: [1] },
        { shape: 'single', values: [7] },
      ],
    })
    const result = await solveProblem(problem)
    assertTwoState(result)
    expect(result.status).toBe('verified')
    if (result.status !== 'verified') return
    expect(result.moves).toHaveLength(2)
    // 600 (配布連続の消去: スコアは付くが帰属しない) + 600
    // (プレイヤーが再形成した 777) = 1200。
    expect(result.score).toBe(1200)
    // リプレイ同等性 (P200-SLV-03 と同じ経路): 最終スコアが一致する。
    const sim = await simulateKifu(
      problemMovesToKifuRecord(problem, result.moves)
    )
    expect(sim.finalStates[0].score).toBe(1200)
    expect(countSevens(sim.finalStates[0])).toBe(0)
  })
})
