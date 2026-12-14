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
 *   実効上限はさらにノード予算で頭打ちになる (深さは展開した
 *   ノード数を超えられないため、`min(手数上限, ノード上限)` まで
 *   探索しても結論は変わらない)。配布ピースは深さごとに遅延生成
 *   するため、巨大な maxMoves でも事前に列を実体化しない。
 * - 決定的ゲート: シードが無く明示配布列が実効手数上限に満たない
 *   問題は、末尾の配布が Math.random 依存になり検証ラインが
 *   プレイヤーの受け取る列と一致しないため、探索せず unverified
 *   を返す。ソルバーは Math.random を一切消費しない (消費すると
 *   バックグラウンド検証がライブゲームの配布列をずらしてしまう)。
 *
 * [枝刈り]
 * - 盤面の正規直列化 (`encodeBoardRows`) と深さと make777 帰属
 *   ゲートの未消費集合 (下記) をキーに訪問済み局面をメモ化する。
 *   同じ深さで同じ盤面に同等以上のスコアで到達済みなら再展開
 *   しない (同じ深さでは次に来るピースも残り手数も同一なので、
 *   その到達が他方を支配する)。深さが違えば次に来るピースが
 *   異なり未来が変わるため、深さをまたいだ支配は成立しない —
 *   そのためキーには必ず深さを含める。未消費集合も未来を変える:
 *   同じ盤面でも未消費集合が小さい経路の方が帰属ゲートを通り
 *   やすく (厳密に許容的)、集合の異なる 2 経路は等価ではない。
 *   そのため未消費集合の正規エンコーディングもキーに含める
 *   (保守的だが健全: 等価でない局面を潰すことは決してない。
 *   未消費集合は経路に沿って縮小しかしないため、深さ上限と
 *   ノード予算による終了性は変わらない)。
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
  consumeSevenRunClears,
  createPieceSource,
  evaluateProblemGoal,
  findSevenRunKeys,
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
 * 正直な注意: 1 回の配置シミュレーションは原子的で中断できない
 * ため、時間予算はシミュレーションの間にのみ効く。単発の
 * シミュレーションが長い場合は、その 1 回分だけ予算を超えうる。
 */
export const SOLVER_MAX_MS = 3_000

/** 時間予算のチェック間隔 (展開数)。 */
export const SOLVER_TIME_CHECK_INTERVAL_NODES = 32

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

/**
 * 姿勢 (回転 0〜3 回) の重複を除いたセル集合一覧を返す。
 *
 * 重複判定の前に平行移動を正規化する (最小 dCol / 最小 dRow を
 * 0 に揃える。値はセルに付随したまま移動する)。回転だけでは
 * アンカーの取り方が違うだけで平行移動で重なる姿勢 (例: ドミノの
 * 180° 回転) が相異なる姿勢として残ってしまうためで、正規化後は
 * 平行移動で一致する姿勢は 1 つに畳まれる。アンカー列の列挙は
 * 正規化後のオフセット基準で行われ、記録される手もその基準に
 * なる (絶対配置の集合は変わらない)。
 */
function distinctOrientations(piece: QueuedPiece): PieceCell[][] {
  const orientations: PieceCell[][] = []
  const seen = new Set<string>()
  let cells: PieceCell[] = piece.cells.map(c => ({ ...c }))
  for (let r = 0; r < 4; r++) {
    const minDCol = Math.min(...cells.map(c => c.dCol))
    const minDRow = Math.min(...cells.map(c => c.dRow))
    const normalized: PieceCell[] = cells.map(c => ({
      value: c.value,
      dCol: c.dCol - minDCol,
      dRow: c.dRow - minDRow,
    }))
    const key = normalized
      .map(c => `${c.value}:${c.dCol},${c.dRow}`)
      .sort()
      .join('|')
    if (!seen.has(key)) {
      seen.add(key)
      orientations.push(normalized)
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
  /**
   * make777 帰属ゲートの未消費集合 (Issue #200): このノードへ
   * 至る経路でまだ一度も消えていない、初期盤面由来の 7 連続
   * キー。経路ごとに異なるため盤面と一緒にノードが保持する。
   */
  pendingSevenRunKeys: ReadonlySet<string>
}

/** 配置シミュレーションの結果。 */
interface PlacementOutcome {
  kind: 'success' | 'continue'
  /** 着地したアンカー行 (模範解答の記録用、整数)。 */
  landingRow: number
  /** この配置の連鎖を通した後の未消費集合 (子ノードへ引き継ぐ)。 */
  nextPendingSevenRunKeys: ReadonlySet<string>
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
  movesUsed: number,
  pendingSevenRunKeys: ReadonlySet<string>
): Promise<PlacementOutcome | null> {
  // 目標ゲート (Issue #148 と同じ): ピース固定前の 7 の個数を取る。
  const sevensAtStart = countSevens(state)
  let sevenRunAchieved = false
  // 帰属ゲートの未消費集合 (Issue #200): この配置の連鎖の消去
  // イベントごとに消費が進むため、配置内でも in/out で引き継ぐ。
  let pendingAfter = pendingSevenRunKeys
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
      // 帰属ゲート (Issue #200): 実プレイ (PlayerBoard) と同じく、
      // 未消費の配布フォーメーションと同じセル位置の連続は成功に
      // 数えない。ただし消えた連続は消費され、後で同じ位置に
      // 再形成された 777 は成功に数える (共有の純粋関数で判定し、
      // 消費後の集合を次の消去イベント・子ノードへ引き継ぐ)。
      if (goal.type === 'make777') {
        const attribution = consumeSevenRunClears(
          state,
          positions,
          pendingAfter
        )
        pendingAfter = attribution.nextPending
        if (attribution.credited) sevenRunAchieved = true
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
  if (verdict === 'success')
    return {
      kind: 'success',
      landingRow,
      nextPendingSevenRunKeys: pendingAfter,
    }
  if (verdict === 'failure') return null
  // 水面ルール: はみ出しが残る局面は gameover のため分岐を打ち切る
  // (目標達成の判定は上記で先に済ませている — 実プレイと同じ順序)。
  if ((state.overflowCells?.length ?? 0) > 0) return null
  return { kind: 'continue', landingRow, nextPendingSevenRunKeys: pendingAfter }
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
  if (moveLimit <= 0) return { status: 'unverified', nodesExplored: 0 }

  // ノード予算が 0 以下では 1 展開もできないため、状態構築の前に
  // 早期 return する。これが無いと実効手数上限が 0 以下になって
  // 下の決定的ゲート (dealt.length < effectiveLimit) が発火せず、
  // シードなし・dealt 空の問題で buildGameStateFromProblem の
  // 初期キュー生成が Math.random を消費してしまう (結果は
  // unverified のままでも、「ソルバーは Math.random を一切
  // 消費しない」という不変条件が破れる)。
  if (maxNodes <= 0) return { status: 'unverified', nodesExplored: 0 }

  // 実効手数上限 (M2): BFS の深さは展開したノード数を超えられない
  // ため、深さをノード予算で頭打ちにしても結論は変わらない。
  // 巨大な maxMoves (例: 細工された scoreWithinMoves) でも、確保や
  // 生成が予算比例に収まる。
  const effectiveLimit = Math.min(moveLimit, maxNodes)

  // 決定的ゲート (M1): シードが無く、明示配布列が実効手数上限に
  // 満たない問題は配布列の末尾が Math.random 依存になる。その列で
  // 「検証」してもプレイヤーが実際に受け取るピースとは一致せず、
  // しかもソルバーが Math.random を消費するとライブゲームの配布列
  // までずれてしまう。状態構築・ピース生成の前に unverified で返す。
  if (
    problem.seed === undefined &&
    (problem.dealt?.length ?? 0) < effectiveLimit
  ) {
    return { status: 'unverified', nodesExplored: 0 }
  }

  // 初期状態の構築。シードなし問題で dealt が 1 個だけの場合、
  // buildGameStateFromProblem の初期キュー生成 (先頭 2 個) が
  // dealt を超えて Math.random を引いてしまうため、構築専用の
  // コピーでは dealt を末尾ピースの繰り返しで 2 個に水増しする。
  // 初期キューの中身は探索にも検証ラインにも使われない (配置は
  // 下記の自前ソースが決め、盤面キーも盤面 + はみ出しのみから作る)
  // ため、この水増しは検証結果に影響しない。元問題は mutate しない。
  // シード問題ではソースが独立インスタンス同士で干渉しない。
  const buildProblem: ProblemDefinition =
    problem.seed === undefined && problem.dealt?.length === 1
      ? { ...problem, dealt: [problem.dealt[0], problem.dealt[0]] }
      : problem
  const built = buildGameStateFromProblem(buildProblem)
  if (!built.ok) return { status: 'unverified', nodesExplored: 0 }

  // 配布列は深さごとに遅延生成する (M2): 深さ i のピースは、その
  // 深さを初めて展開するときにだけ引く。事前に実効手数上限ぶんを
  // 実体化しないため、巨大な maxMoves でも予算チェック前に
  // ハングしない (buildGameStateFromProblem のキュー消費とは独立の
  // 新規ソース: 同じ問題からは常に同じ列が得られる)。
  const source = createPieceSource(problem)
  const pieces: QueuedPiece[] = []
  const pieceAt = (depth: number): QueuedPiece => {
    while (pieces.length <= depth) pieces.push(source())
    return pieces[depth]
  }

  const startedAt = Date.now()
  let nodesExplored = 0
  const budgetExhausted = (): boolean =>
    nodesExplored >= maxNodes ||
    (nodesExplored % SOLVER_TIME_CHECK_INTERVAL_NODES === 0 &&
      Date.now() - startedAt >= maxMs)

  // 訪問済み: 「深さ/盤面/未消費集合」キー → その局面へ到達した
  // 最高スコア。未来は深さ (次に来るピース) と未消費集合 (帰属
  // ゲートの通りやすさ) に依存するため、支配はその両方が同じ
  // 場合にのみ成立する (ヘッダの [枝刈り] 参照)。
  const visited = new Map<string, number>()
  const initial = built.value.state
  // make777 の帰属ゲート用スナップショット (Issue #200): シミュレーション
  // 開始時点 (= 問題の初期盤面) に既に揃っていた 7 連続。これが
  // ルートノードの未消費集合になり、各経路で消費されながら
  // 子ノードへ引き継がれる (探索全体で 1 つの集合を使い回すと、
  // ある経路で配布フォーメーションが消えた後に同じ位置へ再形成
  // された 777 まで弾いてしまうため、ノード単位で保持する)。
  const initialSevenRunKeys = findSevenRunKeys(initial)
  // 未消費集合の正規エンコーディング (訪問キー用)。キーは位置キー
  // の文字列であり ';' を含まないため、結合が一意に復元できる。
  const pendingKey = (pending: ReadonlySet<string>): string =>
    [...pending].sort().join(';')
  const visitedKey = (
    depth: number,
    state: GameState,
    pending: ReadonlySet<string>
  ): string => `${depth}/${canonicalBoardKey(state)}#${pendingKey(pending)}`
  visited.set(visitedKey(0, initial, initialSevenRunKeys), initial.score)

  // BFS キューは shift() (O(n)) を避け、ヘッドインデックスで進める。
  const queue: SearchNode[] = [
    { state: initial, moves: [], pendingSevenRunKeys: initialSevenRunKeys },
  ]
  let queueHead = 0
  while (queueHead < queue.length) {
    const node = queue[queueHead++]
    const depth = node.moves.length
    if (depth >= effectiveLimit) continue
    const piece = pieceAt(depth)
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
          depth + 1,
          node.pendingSevenRunKeys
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
        const key = visitedKey(
          depth + 1,
          child,
          outcome.nextPendingSevenRunKeys
        )
        const seenScore = visited.get(key)
        if (seenScore !== undefined && seenScore >= child.score) {
          continue
        }
        visited.set(key, child.score)
        queue.push({
          state: child,
          moves: [...node.moves, move],
          pendingSevenRunKeys: outcome.nextPendingSevenRunKeys,
        })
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
  // 検証記録の solution はソルバー内部の手列と配列・要素の同一性を
  // 共有しない (棋譜側は makeProblemKifu が深くコピーする。問題側も
  // 同じく深くコピーし、片方の書き換えが他方へ波及しないようにする)。
  const verification: ProblemVerification = {
    solvable: 'verified',
    solution: solved.moves.map(m => ({
      ...m,
      cells: m.cells.map(c => ({ ...c })),
    })),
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
