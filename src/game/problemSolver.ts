/**
 * 問題ソルバー: 解あり検証 (Issue #175)。
 *
 * シード問題 (Issue #169) はシード + 目標を置くだけで、手数制限内に
 * 目標が達成可能かは誰も保証していなかった。本モジュールは問題を
 * 実際に 1 回解くことで「解けること」を構成的に保証する:
 * 解が見つかれば、その手列がそのまま模範解答 (棋譜互換
 * {@link ProblemMove} 列) になり、問題は「解あり検証済み」になる。
 *
 * [用語規律] 結果は 2 状態だけ: 'verified' (解あり検証済み) と
 * 'unverified' (未検証)。予算内に解が見つからなかった場合は
 * unverified であり、「解なし」を返す・示唆することは決してない
 * (探索の打ち切りと本当の解なしは区別できないため)。
 *
 * [シミュレーションの一本化] 1 手の適用は棋譜リプレイ
 * (`simulateKifu`、Issue #168) と実プレイが共有する純粋関数の列
 * そのものを使う: 着地計算 (`findLandingRow`) → ロック
 * (`lockFallingBlock`) → ロック直後 settle (`settleAfterLock`) →
 * 連鎖 (`runChain`)。待機時間はすべて 0。ソルバーは自分のコピー
 * 上でのみシミュレーションし、ライブの GameState を一切触らない。
 * お邪魔はシングル問題の検証では発生しないため扱わない
 * (対戦問題も P1 側の単独解決として検証する)。
 *
 * [探索の範囲] 幅優先探索 (最短の解を先に返す)。
 * - 1 手 = 配布列の次の 1 ピースを 1 回置くこと。
 * - 配置候補は「スポーン姿勢から右回転 0〜3 回の姿勢 × アンカー列」
 *   の落下配置のみ (着地行は `findLandingRow` が決める)。落下中の
 *   横移動で張り出しの下へ滑り込ませる配置は探索範囲に含めない
 *   — その種の解しか持たない問題は unverified になるだけで、
 *   誤った検証済みには決してならない。
 * - 手数上限: `scoreWithinMoves` は目標の `maxMoves`、それ以外の
 *   目標は {@link SOLVER_DEFAULT_MAX_MOVES} (オプションで上書き可)。
 *
 * [枝刈り]
 * - 盤面の正規直列化 (`encodeBoardRows`) をキーに訪問済み局面を
 *   メモ化する。同じ盤面に「より少ない手数かつ同等以上のスコア」
 *   で到達済みなら再展開しない (到達済みの方が常に少なくとも
 *   同じだけ有望)。幅優先なので初回到達が最小手数である。
 * - ロックできない配置 (固定が全体 no-op になる配置) は候補から
 *   除外する。
 * - 連鎖解決後にはみ出しセルが残る分岐は水面ルールで gameover の
 *   ため打ち切る。ただし目標達成の判定は実プレイと同じく水面
 *   ルールより先に行う (その手で達成していれば解として採用)。
 *
 * [予算] 探索は {@link SOLVER_MAX_NODES} (展開した配置シミュレーション
 * 数) と {@link SOLVER_MAX_MS} (経過時間) の二重の上限で打ち切る。
 * どちらを超えても結果は unverified。値の根拠は各定数のコメント参照。
 * テスト・著者ツール向けにオプションで上書きできるが、既定値が
 * 製品側の契約である。
 */
import type { GameState, PieceCell, QueuedPiece } from '../types/GameState'
import { countSevens, findLandingRow, lockFallingBlock } from './board'
import { runChain, settleAfterLock } from './ChainRunner'
import {
  buildGameStateFromProblem,
  createPieceSource,
  evaluateProblemGoal,
  hasSevenRunClear,
  makeProblemKifu,
} from './problem'
import { anchorCellValue, pieceMaxDRow, rotateCells } from './piece'
import { SPAWN_ROW } from './spawn'
import { encodeBoardRows } from '../kifu/boardCodec'
import type {
  ProblemDefinition,
  ProblemKifu,
  ProblemMove,
  ProblemVerification,
} from '../types/Problem'

/**
 * ソルバーの予算: 展開 (配置シミュレーション) 数の上限。
 *
 * 1 展開は盤面コピー + 連鎖解決まで含むため、5×10 盤面でも
 * サブミリ秒〜数ミリ秒かかる。20,000 展開は時間上限
 * ({@link SOLVER_MAX_MS}) と併せて「著者が問題を取り込んだ場面で
 * 数秒以内に結論が出る」規模に収めるための値。これを超える問題は
 * 未検証のまま残る (解なしではない)。
 */
export const SOLVER_MAX_NODES = 20_000

/**
 * ソルバーの予算: 経過時間の上限 [ms]。
 *
 * ノード上限だけでは、連鎖の長い局面が連続した場合に体感時間が
 * 伸びるため、時間でも打ち切る。3 秒は問題パネルでの取り込み時
 * 検証が UI を実質ブロックしない範囲として選んだ。
 * 時間計測は {@link SOLVER_TIME_CHECK_INTERVAL_NODES} 展開ごとに
 * 行い、計測自体のオーバーヘッドを無視できる量に抑える。
 */
export const SOLVER_MAX_MS = 3_000

/** 時間予算のチェック間隔 (展開数)。 */
export const SOLVER_TIME_CHECK_INTERVAL_NODES = 256

/**
 * 手数上限を持たない目標 (make777 / clearTargets) に対する
 * ソルバーの既定手数上限。
 *
 * 詰将棋型の問題は短手数で解けることが前提であり、10 手は
 * 配布列の分岐 (姿勢 × 列で最大 20 通り/手) に対して予算内
 * (ノード上限) で現実的に探索できる深さとして選んだ。
 * scoreWithinMoves は目標自身の maxMoves が常に優先される。
 */
export const SOLVER_DEFAULT_MAX_MOVES = 10

export interface SolverOptions {
  /** 手数上限の上書き (scoreWithinMoves では目標の maxMoves が優先)。 */
  maxMoves?: number
  /** 展開数上限の上書き (既定 {@link SOLVER_MAX_NODES})。 */
  maxNodes?: number
  /** 経過時間上限 [ms] の上書き (既定 {@link SOLVER_MAX_MS})。 */
  maxMs?: number
}

/** ソルバーの結果。解なしという結果は存在しない (用語規律参照)。 */
export type SolveResult =
  | {
      status: 'verified'
      /** 模範解答の手列 (棋譜互換)。初期盤面へ順に適用すると目標達成。 */
      moves: ProblemMove[]
      /** 模範解答を通したときの最終スコア (シミュレーション実測)。 */
      score: number
      /** 展開した配置シミュレーション数。 */
      nodesExplored: number
    }
  | {
      status: 'unverified'
      /** 展開した配置シミュレーション数。 */
      nodesExplored: number
    }

/** 問題の手数上限を決める (目標の maxMoves > オプション > 既定)。 */
export function solverMoveLimit(
  problem: ProblemDefinition,
  options: SolverOptions = {}
): number {
  if (problem.goal.type === 'scoreWithinMoves') return problem.goal.maxMoves
  return options.maxMoves ?? SOLVER_DEFAULT_MAX_MOVES
}

/** 姿勢 (回転 0〜3 回) の重複を除いたセル集合一覧を返す。 */
function distinctOrientations(piece: QueuedPiece): PieceCell[][] {
  const orientations: PieceCell[][] = []
  const seen = new Set<string>()
  let cells: PieceCell[] = piece.cells.map(c => ({ ...c }))
  for (let r = 0; r < 4; r++) {
    const key = cells
      .map(c => `${c.value}:${c.dCol},${c.dRow}`)
      .sort()
      .join('|')
    if (!seen.has(key)) {
      seen.add(key)
      orientations.push(cells)
    }
    cells = rotateCells(cells, 'right')
  }
  return orientations
}

/** 盤面の正規直列化 (メモ化キー)。はみ出しセルも含む。 */
function canonicalBoardKey(state: GameState): string {
  return encodeBoardRows(state).join('/')
}

interface SearchNode {
  state: GameState
  moves: ProblemMove[]
}

/** 配置シミュレーションの結果。 */
interface PlacementOutcome {
  kind: 'success' | 'continue'
  /** 着地したアンカー行 (模範解答の記録用、整数)。 */
  landingRow: number
}

/**
 * 1 配置をシミュレーションする。
 *
 * 棋譜リプレイ (`applyRecordedMove`) と同じ手順で、ソルバーの
 * コピー局面を mutate する。ロックできなかった配置・目標失敗が
 * 確定した配置・水面ルールで gameover になる配置は null
 * (分岐として無効)。
 */
async function simulatePlacement(
  state: GameState,
  cells: PieceCell[],
  col: number,
  goal: ProblemDefinition['goal'],
  movesUsed: number
): Promise<PlacementOutcome | null> {
  // 目標ゲート (Issue #148 と同じ): ピース固定前の 7 の個数を取る。
  const sevensAtStart = countSevens(state)
  let sevenRunAchieved = false
  state.fallingBlock = {
    value: anchorCellValue(cells),
    col,
    row: SPAWN_ROW - pieceMaxDRow(cells),
    velocity: 0,
    cells: cells.map(c => ({ ...c })),
  }
  const landingRow = findLandingRow(state)
  if (landingRow === null) return null
  state.fallingBlock.row = landingRow
  const lockedCells = lockFallingBlock(state)
  if (lockedCells === null) return null
  await settleAfterLock(state, lockedCells, { gravityStepDelayMs: 0 })
  await runChain(state, {
    stepDelayMs: 0,
    gravityStepDelayMs: 0,
    onClear: positions => {
      if (goal.type === 'make777' && hasSevenRunClear(state, positions)) {
        sevenRunAchieved = true
      }
    },
  })
  const verdict = evaluateProblemGoal({
    goal,
    sevenRunAchieved,
    sevensRemaining: countSevens(state),
    sevensAtStart,
    score: state.score,
    movesUsed,
  })
  if (verdict === 'success') return { kind: 'success', landingRow }
  if (verdict === 'failure') return null
  // 水面ルール: はみ出しが残る局面は gameover のため分岐を打ち切る
  // (目標達成の判定は上記で先に済ませている — 実プレイと同じ順序)。
  if ((state.overflowCells?.length ?? 0) > 0) return null
  return { kind: 'continue', landingRow }
}

/**
 * 問題を解いて解あり検証を試みる (純粋シミュレーション、非同期)。
 *
 * ライブの GameState には触れず、入力の問題定義も mutate しない。
 * 予算 (ノード数 / 時間 / 手数) 内に解が見つからなければ
 * `{ status: 'unverified' }` を返す。
 */
export async function solveProblem(
  problem: ProblemDefinition,
  options: SolverOptions = {}
): Promise<SolveResult> {
  const maxNodes = options.maxNodes ?? SOLVER_MAX_NODES
  const maxMs = options.maxMs ?? SOLVER_MAX_MS
  const moveLimit = solverMoveLimit(problem, options)
  const built = buildGameStateFromProblem(problem)
  if (!built.ok || moveLimit <= 0)
    return { status: 'unverified', nodesExplored: 0 }

  // 配布列は先頭から moveLimit 手ぶんを決定的に用意する
  // (buildGameStateFromProblem のキュー消費とは独立の新規ソース:
  // 同じ問題からは常に同じ列が得られる)。
  const source = createPieceSource(problem)
  const pieces: QueuedPiece[] = []
  for (let i = 0; i < moveLimit; i++) pieces.push(source())

  const startedAt = Date.now()
  let nodesExplored = 0
  const budgetExhausted = (): boolean =>
    nodesExplored >= maxNodes ||
    (nodesExplored % SOLVER_TIME_CHECK_INTERVAL_NODES === 0 &&
      Date.now() - startedAt >= maxMs)

  // 訪問済み: 盤面キー → その盤面へ到達した最小手数と、そのときの
  // 最高スコア。到達済みより (手数が多く、スコアも上回らない)
  // 局面は再展開しない。
  const visited = new Map<string, { movesUsed: number; score: number }>()
  const initial = built.value.state
  visited.set(canonicalBoardKey(initial), {
    movesUsed: 0,
    score: initial.score,
  })

  const queue: SearchNode[] = [{ state: initial, moves: [] }]
  while (queue.length > 0) {
    const node = queue.shift()!
    const depth = node.moves.length
    if (depth >= moveLimit) continue
    const piece = pieces[depth]
    for (const cells of distinctOrientations(piece)) {
      // -0 を +0 へ正規化する (rotateCells と同じ理由: 深い等価判定で
      // 区別され、棋譜の往復一致が崩れる)。
      const minCol = -Math.min(...cells.map(c => c.dCol)) + 0
      const maxCol = node.state.cols - 1 - Math.max(...cells.map(c => c.dCol))
      for (let col = minCol; col <= maxCol; col++) {
        if (budgetExhausted()) {
          return { status: 'unverified', nodesExplored }
        }
        nodesExplored++
        const child = structuredClone(node.state)
        const outcome = await simulatePlacement(
          child,
          cells,
          col,
          problem.goal,
          depth + 1
        )
        if (outcome === null) continue
        const move: ProblemMove = {
          cells: cells.map(c => ({
            value: c.value,
            dCol: c.dCol,
            dRow: c.dRow,
          })),
          col,
          row: outcome.landingRow,
        }
        if (outcome.kind === 'success') {
          return {
            status: 'verified',
            moves: [...node.moves, move],
            score: child.score,
            nodesExplored,
          }
        }
        const key = canonicalBoardKey(child)
        const seen = visited.get(key)
        if (
          seen !== undefined &&
          seen.movesUsed <= depth + 1 &&
          seen.score >= child.score
        ) {
          continue
        }
        visited.set(key, { movesUsed: depth + 1, score: child.score })
        queue.push({ state: child, moves: [...node.moves, move] })
      }
    }
  }
  return { status: 'unverified', nodesExplored }
}

/** 検証エントリポイントの結果。 */
export type ProblemVerificationResult =
  | {
      status: 'verified'
      /** 検証記録を付けた問題定義のコピー (入力は mutate しない)。 */
      problem: ProblemDefinition
      /** 模範解答を手列に持つ棋譜互換レコード。 */
      kifu: ProblemKifu
      nodesExplored: number
    }
  | { status: 'unverified'; nodesExplored: number }

/**
 * 問題の解あり検証エントリポイント (Issue #175)。
 *
 * ソルバーを実行し、解が見つかれば検証記録
 * ({@link ProblemVerification}) を付けた問題定義のコピーと、
 * 模範解答の棋譜互換レコードを返す。見つからなければ
 * `{ status: 'unverified' }` (問題は未検証のまま)。
 */
export async function verifyProblem(
  problem: ProblemDefinition,
  options: SolverOptions = {}
): Promise<ProblemVerificationResult> {
  const solved = await solveProblem(problem, options)
  if (solved.status !== 'verified') {
    return { status: 'unverified', nodesExplored: solved.nodesExplored }
  }
  const verification: ProblemVerification = {
    solvable: 'verified',
    solution: solved.moves,
  }
  const verifiedProblem: ProblemDefinition = {
    ...problem,
    goal: { ...problem.goal },
    verification,
  }
  if (problem.board !== undefined) verifiedProblem.board = [...problem.board]
  if (problem.dealt !== undefined) {
    verifiedProblem.dealt = problem.dealt.map(d => ({
      shape: d.shape,
      values: [...d.values],
    }))
  }
  const kifu = makeProblemKifu(verifiedProblem, solved.moves, {
    success: true,
    movesUsed: solved.moves.length,
    score: solved.score,
  })
  return {
    status: 'verified',
    problem: verifiedProblem,
    kifu,
    nodesExplored: solved.nodesExplored,
  }
}
