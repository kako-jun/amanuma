/**
 * 問題 (詰将棋型のお題) の純粋ロジック (Issue #169)。
 *
 * ── 設計メモ (docs 担当が docs/architecture.md / docs/rules.md へ展開する) ──
 *
 * [シードのカバー範囲]
 * シード (文字列) は目的別に分けた独立ストリームで使う。接尾辞を変えて
 * ハッシュし直すため、あるストリームの消費が別のストリームを乱さない
 * (お邪魔の発生タイミングで配布列がずれることはない):
 *   - `${seed}:board`  初期盤面 (盤面を明示しないシード問題のみ)
 *   - `${seed}:dealt`  配布列 (ピースの形と各セル値、Next キューを含む)
 *   - `${seed}:garbage` お邪魔値 (1..6)
 * 同じシード + 同じルール ⇒ 初期盤面・配布列・お邪魔列が再起動・別マシン
 * でも完全一致する。通常 (シードなし) 開始は従来通り Math.random で不変。
 *
 * [問題形式]
 * ProblemDefinition (src/types/Problem.ts) = 初期盤面 (文字列行配列 or
 * シード生成) + 配布列 (seed or 明示 dealt) + goal + セッション設定
 * (mode / battle / difficulty / garbage)。JSON で serializeProblem /
 * parseProblem が往復する (parse → serialize → parse で同一)。
 * Issue #168 の棋譜型は未着地のため、形式は「手が空の棋譜」として設計:
 * ProblemKifu のヘッダが問題定義そのもので、挑戦記録は moves を足すだけ。
 *
 * [目標タイプ]
 * プレイ可能: make777 (777 系の特別消去が成立した瞬間に成功)、
 * clearTargets (盤面の 7 全消しで成功)、scoreWithinMoves (手数以内に
 * 目標スコアで成功、手数超過で失敗)。いずれも **問題挑戦時のみ** の
 * 終了条件で、通常モード (タイムアタック / スコアアタック / 旧 puzzle
 * 相当) に 777 終了等は一切戻さない (Issue #148 の廃止を維持)。
 *
 * [URL パラメータ形式] (詳細は src/game/problemUrl.ts)
 *   ?problem=1&seed=<seed>&goal=make777|clearTargets|scoreWithinMoves
 *     &goalScore=<n>&goalMoves=<n>&mode=timeAttack|scoreAttack
 *     &players=single|battle&difficulty=easy|normal|hard&garbage=on|off
 * リンク開始はタイトルを経由せず直接開始する (通常起動は Issue #133
 * 通りタイトル着地のまま)。盤面明示の問題は URL に載らないため、
 * 問題テキスト取り込みが補完経路になる。
 *
 * [お邪魔 ON/OFF]
 * ProblemDefinition.garbage / URL の garbage が担う。対戦問題の既定は
 * OFF (同じ問題の並行解決)。OFF の間はお邪魔を一切送らない。
 * 通常対戦 (問題でない) は従来通り ON で不変。シングルでは不問。
 *
 * 本モジュールは PixiJS / DOM / Math.random (既定 RNG としてのみ) /
 * Date に依存しない純粋関数のみ。
 */
import type {
  BlockValue,
  BoardCell,
  GameState,
  QueuedPiece,
} from '../types/GameState'
import {
  createEmptyBoard,
  DEFAULT_COLS,
  DEFAULT_ROWS,
} from '../types/GameState'
import { t, type StringKey } from '../lib/i18n'
import { generatePiece, SHAPE_CELL_OFFSETS } from './piece'
import { generateStartBoard, SEEDED_START_BOARD_PARAMS } from './startBoard'
import { SEVEN_PROBABILITY, sevenProbabilityForClears } from './randomBlocks'
import { createSeededRng } from './seededRng'
import { countSevens, findClearGroups } from './board'
import type { PuzzleDefinition } from '../types/Puzzle'
import type {
  DealtPieceDefinition,
  ProblemAttemptOutcome,
  ProblemDefinition,
  ProblemGoal,
  ProblemKifu,
  ProblemMove,
  ProblemVerification,
} from '../types/Problem'

export type ProblemResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

// ---------------------------------------------------------------------------
// シード付き初期盤面
// ---------------------------------------------------------------------------

/**
 * シードから初期盤面 (文字列表記) を決定的に生成する。
 *
 * Issue #361 以降は開始盤面の構成的生成器 (`src/game/startBoard.ts`)
 * を使い、シード盤面用パラメータ (高さ 2〜4、数字プールは 1〜6 の
 * 混合 (1・2 やや厚め、5・6 軽め)、7 は 1〜3 個) で生成する。
 * 生成器は既成グループ (合計 7 / 777 連続) が無いことを構成で
 * 保証するため、通常は 1 回の生成で清浄な盤面が得られる。
 * 生成器が例外を投げた場合と、再抽選でも清浄にならなかった場合は
 * `buildFallbackSeededBoard` の決定的フォールバック盤面を返す
 * (本関数は throw しない)。
 * 盤面生成専用ストリーム (`${seed}:board`) を使うため、配布列の
 * 消費とは独立。
 */
/** シード盤面の再抽選の上限回数 (Issue #200)。 */
export const SEEDED_BOARD_MAX_ATTEMPTS = 100

/** 盤面グリッド (文字列表記) を 1 回抽選する (RNG を消費する)。 */
function drawSeededBoard(
  rng: () => number,
  cols: number,
  rows: number
): string[][] {
  return generateStartBoard(rng, SEEDED_START_BOARD_PARAMS, { cols, rows }).map(
    row => row.split('')
  )
}

/**
 * 抽選を試み、生成器が例外を投げたら null を返す (Issue #361
 * レビュー should-2)。生成器 (`generateStartBoard`) は試行上限後に
 * throw しうるため、その例外をここで捕捉して呼び出し側の安全網
 * (フォールバック盤面) へつなぐ。例外の発生自体も RNG 列に依存する
 * ため決定的であり、同じシードは常に同じ結果になる。
 */
function tryDrawSeededBoard(
  rng: () => number,
  cols: number,
  rows: number
): string[][] | null {
  try {
    return drawSeededBoard(rng, cols, rows)
  } catch {
    return null
  }
}

/** グリッドに消去可能なグループ (合計 7 / 777 系) が 1 つでもあるか。 */
function gridHasClearableGroup(
  grid: string[][],
  cols: number,
  rows: number
): boolean {
  const board: BoardCell[][] = createEmptyBoard(rows, cols)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = grid[r][c]
      board[r][c] = ch === '.' ? null : (parseInt(ch, 10) as BlockValue)
    }
  }
  const probe: GameState = {
    cols,
    rows,
    board,
    fallingBlock: null,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
  return findClearGroups(probe).length > 0
}

/**
 * 再抽選上限後の最終フォールバック盤面 (Issue #200、レビュー S2)。
 *
 * 旧実装は抽選盤面のセルをその場で空白化する「修復」だったため、
 * 列の高さが 2 未満になったり 7 が 0 個になったり浮きブロックが
 * 残ったりと、docs/rules.md が述べるシード盤面の不変条件 (各列
 * 2〜4 個・下詰め、7 は 1〜3 個、消去グループ無し) を壊しうる。
 * 本関数は不変条件を **構成によって** 満たす盤面を
 * (cols, rows) から決定的に組み立てる (乱数は使わない):
 *
 * 1. 各列に高さ 2〜4 (列番号から決定的に決まる) の 2 を積む。
 *    値 2 だけの盤面は、縦横どちらの連続部分列の合計も偶数にしか
 *    ならないため、合計 7 グループも 7 連続も存在しない。
 * 2. 7 を決定的な候補順 (列の昇順・列内は下から) に 1 個ずつ置き、
 *    {@link findClearGroups} が空のままの場合だけ採用する。最大
 *    3 個まで置く。1 個目・2 個目は (合計が 7 を超えるか単独 7 に
 *    しかならず、7 連続は 3 個必要なので) 常に採用されるため、
 *    7 の個数は必ず 1〜3 個に収まる。
 * 3. 返す前に `findClearGroups` で再検証する。万一グループが
 *    残っていた場合は 7 を先頭の 1 個だけ残して他を 2 へ戻す
 *    (2 だけ + 7 が 1 個の盤面は上記の理由で常に清浄)。
 *
 * [新プール規則との関係 (Issue #361)]
 * 本フォールバックは生成器の数字プール (1〜6 の混合) には従わない。
 * 全 2 の土台は「合計が常に偶数になるため合計 7 グループが構成的に
 * 存在しない」という証明可能な清浄さのために選んであり、ここでの
 * 役割は分布の再現ではなく、不変条件 (既成グループ無し・7 は
 * 1〜3 個・各列 2〜4 個・下詰め) を構成で満たす最終手段である。
 * 通常経路 (生成器) が成功する限り到達しない。
 *
 * テストから直接呼べるよう export する。
 */
export function buildFallbackSeededBoard(
  cols: number,
  rows: number
): string[][] {
  const grid: string[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => '.')
  )
  const filled: { row: number; col: number }[] = []
  for (let c = 0; c < cols; c++) {
    const height = Math.min(rows, 2 + (c % 3)) // 2..4
    for (let i = 0; i < height; i++) {
      const row = rows - 1 - i
      grid[row][c] = '2'
      filled.push({ row, col: c })
    }
  }
  let placedSevens = 0
  for (const cell of filled) {
    if (placedSevens >= 3) break
    grid[cell.row][cell.col] = '7'
    if (gridHasClearableGroup(grid, cols, rows)) {
      grid[cell.row][cell.col] = '2'
    } else {
      placedSevens++
    }
  }
  // 最終検証 (構成上は到達しない安全網)。
  if (gridHasClearableGroup(grid, cols, rows)) {
    let keptSeven = false
    for (const cell of filled) {
      if (grid[cell.row][cell.col] !== '7') continue
      if (keptSeven) grid[cell.row][cell.col] = '2'
      keptSeven = true
    }
  }
  return grid
}

export function generateSeededBoard(
  seed: string,
  cols: number = DEFAULT_COLS,
  rows: number = DEFAULT_ROWS
): string[] {
  const rng = createSeededRng(`${seed}:board`)
  // Issue #200: 初期盤面に最初から消去可能なグループ (合計 7 /
  // 777 系) があると、最初のロックの連鎖がそれを巻き込んで消し、
  // make777 ではプレイヤーが作っていない 777 が成功に化けてしまう。
  // Issue #361 以降、抽選は構成的生成器が担い、既成グループの無い
  // 盤面だけを返すことが構成で保証される。以下の再抽選ループと
  // フォールバックは、生成器の保証が万一崩れた場合の安全網である。
  // 生成器が例外を投げた場合も同様にフォールバックへ切り替える
  // (レビュー should-2: 例外が安全網を迂回して `buildGameStateFromProblem`
  // の「throw しない」を破らないようにする)。いずれの経路でも
  // 決定的: 同じシードは常に同じ盤面。
  let grid = tryDrawSeededBoard(rng, cols, rows)
  if (grid === null) {
    return buildFallbackSeededBoard(cols, rows).map(r => r.join(''))
  }
  for (
    let attempt = 1;
    attempt < SEEDED_BOARD_MAX_ATTEMPTS &&
    gridHasClearableGroup(grid, cols, rows);
    attempt++
  ) {
    const next = tryDrawSeededBoard(rng, cols, rows)
    if (next === null) {
      grid = buildFallbackSeededBoard(cols, rows)
      break
    }
    grid = next
  }
  if (gridHasClearableGroup(grid, cols, rows)) {
    // 再抽選でも綺麗にならなかった場合の最終手段: 不変条件を
    // 構成によって満たす決定的なフォールバック盤面に差し替える
    // (レビュー S2。抽選盤面そのものは使わない)。
    grid = buildFallbackSeededBoard(cols, rows)
  }
  return grid.map(r => r.join(''))
}

// ---------------------------------------------------------------------------
// 配布列 (ピースソース)
// ---------------------------------------------------------------------------

/** 明示配布ピースを QueuedPiece へ変換する (検証済み前提)。 */
export function dealtPieceToQueued(dealt: DealtPieceDefinition): QueuedPiece {
  const offsets = SHAPE_CELL_OFFSETS[dealt.shape]
  return {
    shape: dealt.shape,
    cells: offsets.map((o, i) => ({
      value: dealt.values[i],
      dCol: o.dCol,
      dRow: o.dRow,
    })),
  }
}

/**
 * 問題の配布列を供給する関数を作る。
 *
 * 順序: 明示 dealt を先頭から順に配り、尽きたらシード RNG
 * (`${seed}:dealt`) の生成列、シードも無ければ通常乱数 (Math.random)
 * の生成列で補充する。同じ問題から 2 つのソースを作れば同一列が
 * 得られる (対戦の共有配布列、Issue #147 / #169)。
 *
 * 干ばつ防止 (Issue #360): `options.sevenProbabilityOf` は明示配布が
 * 尽きた後の生成列でのみ使われ、生成のたびに呼ばれてその時点の
 * 7 の確率を返す。明示配布 (dealt) ピースの値は一切変えない。
 * 未指定の場合は基本確率 (`SEVEN_PROBABILITY`) で生成する。
 * RNG の消費回数・順序は確率によらず従来と不変。
 */
export function createPieceSource(
  problem: Pick<ProblemDefinition, 'seed' | 'dealt'>,
  options?: { sevenProbabilityOf?: () => number }
): () => QueuedPiece {
  const explicit = (problem.dealt ?? []).map(dealtPieceToQueued)
  const rng =
    problem.seed !== undefined
      ? createSeededRng(`${problem.seed}:dealt`)
      : Math.random
  let index = 0
  return () => {
    if (index < explicit.length) return explicit[index++]
    index++
    return generatePiece(
      rng,
      options?.sevenProbabilityOf?.() ?? SEVEN_PROBABILITY
    )
  }
}

/** お邪魔値専用ストリーム (配布列とは独立、Issue #169)。 */
export function createGarbageRng(seed: string | undefined): () => number {
  return seed !== undefined ? createSeededRng(`${seed}:garbage`) : Math.random
}

// ---------------------------------------------------------------------------
// 777 系特別消去の検知
// ---------------------------------------------------------------------------

/**
 * 消去イベント (clearCells 直前の盤面 + 消去位置集合) が 777 系の
 * 特別消去を含むかを判定する (純粋、mutate しない)。
 *
 * 値 7 のセルが縦または横に 3 個以上連続して消去対象に含まれていれば
 * true。はみ出しセルは自列の縦連続に参加する (findClearablePositions
 * と同じ意味論で、盤面 row 0 の 7 とも連続する)。
 * 呼び出し側は runChain の onClear (消去直前) で本関数を使うこと:
 * 消去後では値が失われている。
 */
/**
 * 7 連続 1 件の正規キー (Issue #200)。セル位置キーの集合をソートして
 * 連結した文字列で、「同じセル位置の集合」かどうかを文字列比較で
 * 判定できるようにする。
 */
export function sevenRunKey(positions: Iterable<number>): string {
  return [...positions].sort((a, b) => a - b).join(',')
}

/**
 * 盤面に現に存在する 7 連続すべての正規キーを返す (純粋、Issue #200)。
 *
 * 検出の正本は {@link findClearGroups} の 7 連続グループであり、
 * ラン開始時点のスナップショット取得に使う。明示盤面の問題でも
 * シード盤面でも、開始時点で既に揃っている 777 はここに現れる。
 */
export function findSevenRunKeys(state: GameState): Set<string> {
  const keys = new Set<string>()
  for (const group of findClearGroups(state)) {
    if (group.isSevenRun) keys.add(sevenRunKey(group.positions))
  }
  return keys
}

/**
 * 消去イベントで消える 7 連続すべての正規キーを返す (純粋)。
 *
 * 検知は {@link findSevenRunKeys} と同じく {@link findClearGroups} の
 * 7 連続グループそのものであり、検知ロジックは 1 実装に保たれる
 * (Issue #200 レビュー S1)。ある 7 連続グループは、その全セルが
 * 消去対象 (`positions`) に含まれるときに「消えた」と数える。
 * したがってはみ出しセルは `findClearGroups` の意味論通り自列の
 * 縦連続にのみ参加し、横連続には参加しない (負行での横連続を
 * 独自に再構成することはしない)。
 */
export function clearedSevenRunKeys(
  state: GameState,
  positions: ReadonlySet<number>
): string[] {
  const keys: string[] = []
  for (const group of findClearGroups(state)) {
    if (!group.isSevenRun) continue
    let fullyCleared = true
    for (const key of group.positions) {
      if (!positions.has(key)) {
        fullyCleared = false
        break
      }
    }
    if (fullyCleared) keys.push(sevenRunKey(group.positions))
  }
  return keys
}

export function hasSevenRunClear(
  state: GameState,
  positions: ReadonlySet<number>
): boolean {
  return clearedSevenRunKeys(state, positions).length > 0
}

/** {@link consumeSevenRunClears} の結果。 */
export interface SevenRunAttribution {
  /** この消去イベントでプレイヤーが作った 777 が 1 件でも消えたか。 */
  credited: boolean
  /**
   * 消費後の「未消費」集合 (新しい Set。入力は mutate しない)。
   * 消去された 7 連続のキーは、帰属の成否にかかわらずすべて除かれる。
   */
  nextPending: Set<string>
}

/**
 * make777 の帰属ゲート (Issue #200、純粋)。「消費 (consumption)」
 * 意味論:
 *
 * `pendingSevenRunKeys` はラン開始時点の盤面に既に存在していた
 * 7 連続のキーのうち、まだ一度も消えていないもの («未消費» の
 * 配布フォーメーション) の集合である。消去イベントに含まれる
 * 7 連続は、そのキーが未消費集合に無い場合にだけ「プレイヤーが
 * 作った 777」として成功に数える (開始後に形成された 777 —
 * 重力で連鎖 2 段目に揃う場合を含む — は常に対象)。
 *
 * そして消去された 7 連続のキーはすべて未消費集合から取り除く:
 * 配布フォーメーションは消えた時点で消費済みであり、その後
 * 同じセル位置にプレイヤーが新たに 777 を形成した場合は、
 * キーが一致しても正当に成功に数える (純粋な位置集合の同一性
 * だけで判定すると、この再形成が永久に弾かれてしまう)。
 * 既存の 777 が消えること自体は通常の特別消去 (スコア) として
 * 扱い、本関数は「ランを成功で終わらせるか」と未消費集合の
 * 遷移だけを担う。
 *
 * 初期集合は {@link findSevenRunKeys} でラン開始時に取る。
 * 実プレイ (PlayerBoard、ラン単位の状態) とソルバー
 * (problemSolver、探索ノード単位の状態) が本関数を共有し、
 * 規則を 1 実装に保つ。
 */
export function consumeSevenRunClears(
  state: GameState,
  positions: ReadonlySet<number>,
  pendingSevenRunKeys: ReadonlySet<string>
): SevenRunAttribution {
  const cleared = clearedSevenRunKeys(state, positions)
  const credited = cleared.some(key => !pendingSevenRunKeys.has(key))
  const nextPending = new Set(pendingSevenRunKeys)
  for (const key of cleared) nextPending.delete(key)
  return { credited, nextPending }
}

// ---------------------------------------------------------------------------
// 目標評価
// ---------------------------------------------------------------------------

export interface ProblemGoalEvaluationInput {
  goal: ProblemGoal
  /** この連鎖シーケンス中に 777 系特別消去が成立したか。 */
  sevenRunAchieved: boolean
  /** 確定盤面に残る 7 の個数。 */
  sevensRemaining: number
  /** シーケンス開始時点で盤面にあった 7 の個数 (空振り防止ゲート用)。 */
  sevensAtStart: number
  score: number
  movesUsed: number
}

/**
 * 確定盤面時点での目標評価 (純粋)。
 *
 * 'success' / 'failure' / null (継続中) を返す。make777 は
 * sevenRunAchieved が立った時点で成功 (呼び出し側は連鎖のどの段で
 * 成立しても、そのシーケンスの確定時点で成功終了させる)。
 * clearTargets は「最後の 7 が消えた」ときだけ成功 (最初から 7 が
 * 無い盤面は空振り成功にしない、Issue #148 のゲートと同じ考え方)。
 */
export function evaluateProblemGoal(
  input: ProblemGoalEvaluationInput
): 'success' | 'failure' | null {
  const { goal } = input
  switch (goal.type) {
    case 'make777':
      return input.sevenRunAchieved ? 'success' : null
    case 'clearTargets':
      return input.sevensAtStart > 0 && input.sevensRemaining === 0
        ? 'success'
        : null
    case 'scoreWithinMoves':
      if (input.score >= goal.targetScore && input.movesUsed <= goal.maxMoves)
        return 'success'
      if (input.movesUsed >= goal.maxMoves) return 'failure'
      return null
  }
}

/**
 * 問題の目標と表示ラベルの辞書キー + パラメータの対応 (純粋、Issue #200)。
 *
 * 目標種別から辞書キーへの分岐は本関数が一本化する。呼び出し側
 * (main.ts の問題パネルハンドラ) は本関数の結果を現在の言語で
 * `t(key, params)` へ通して表示文字列を組み立てるため、目標表示も
 * 他のパネル文字列と同じく言語設定に追随する。目標が無ければ
 * (null) 表示自体が無いため null を返す。
 */
export function problemGoalLabelKey(
  goal: ProblemGoal | null
): { key: StringKey; params?: Record<string, number> } | null {
  if (goal === null) return null
  switch (goal.type) {
    case 'make777':
      return { key: 'goalMake777' }
    case 'clearTargets':
      return { key: 'goalClearTargets' }
    case 'scoreWithinMoves':
      return {
        key: 'goalScoreWithinMoves',
        params: { maxMoves: goal.maxMoves, targetScore: goal.targetScore },
      }
  }
}

/**
 * 問題の目標の表示ラベル (純粋、Issue #200)。
 *
 * プレイ中の問題パネルが現在の目標を示すための文字列。目標が
 * 無ければ (null) 表示自体が無いため null を返す。
 *
 * 本関数は日本語 (正本) の表示を返すもので、文言の正本は辞書
 * (src/lib/i18n.ts) である: {@link problemGoalLabelKey} の対応を
 * 言語 'ja' で引くことで導出するため、目標種別ごとの分岐と文言は
 * 言語追随側の表示と決してずれない。言語を切り替えたい表示は
 * 本関数ではなく `problemGoalLabelKey` + `t(...)` を使うこと。
 */
export function problemGoalLabel(goal: ProblemGoal | null): string | null {
  const label = problemGoalLabelKey(goal)
  if (label === null) return null
  return t(label.key, label.params, 'ja')
}

/** 問題でお邪魔を送るか (対戦問題の既定は OFF、Issue #169)。 */
export function isGarbageEnabled(problem: ProblemDefinition): boolean {
  if (!problem.battle) return false // シングルでは不問 (送り先が無い)
  return problem.garbage ?? false
}

// ---------------------------------------------------------------------------
// 検証・シリアライズ (往復可能、不正は throw せず error を返す)
// ---------------------------------------------------------------------------

const PIECE_SHAPES = ['single', 'domino', 'l', 'j', 'straight'] as const

function isBlockValue(v: unknown): v is BlockValue {
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 7
}

function validateGoal(raw: unknown): ProblemResult<ProblemGoal> {
  if (typeof raw !== 'object' || raw === null)
    return { ok: false, error: 'goal must be an object' }
  const g = raw as Record<string, unknown>
  if (g.type === 'make777') return { ok: true, value: { type: 'make777' } }
  if (g.type === 'clearTargets')
    return { ok: true, value: { type: 'clearTargets' } }
  if (g.type === 'scoreWithinMoves') {
    if (!Number.isInteger(g.targetScore) || (g.targetScore as number) <= 0)
      return { ok: false, error: 'goal.targetScore must be a positive integer' }
    if (!Number.isInteger(g.maxMoves) || (g.maxMoves as number) <= 0)
      return { ok: false, error: 'goal.maxMoves must be a positive integer' }
    return {
      ok: true,
      value: {
        type: 'scoreWithinMoves',
        targetScore: g.targetScore as number,
        maxMoves: g.maxMoves as number,
      },
    }
  }
  return { ok: false, error: `unknown goal type "${String(g.type)}"` }
}

/** 問題定義を検証し、正規化したコピーを返す。 */
export function validateProblem(
  raw: unknown
): ProblemResult<ProblemDefinition> {
  if (typeof raw !== 'object' || raw === null)
    return { ok: false, error: 'problem must be an object' }
  const p = raw as Record<string, unknown>
  if (p.version !== undefined && p.version !== 1)
    return {
      ok: false,
      error: `unsupported problem version "${String(p.version)}"`,
    }
  if (typeof p.id !== 'string' || p.id.length === 0)
    return { ok: false, error: 'problem.id must be a non-empty string' }
  const cols = p.cols === undefined ? DEFAULT_COLS : p.cols
  const rows = p.rows === undefined ? DEFAULT_ROWS : p.rows
  if (!Number.isInteger(cols) || (cols as number) <= 0)
    return { ok: false, error: 'problem.cols must be a positive integer' }
  if (!Number.isInteger(rows) || (rows as number) <= 0)
    return { ok: false, error: 'problem.rows must be a positive integer' }
  if (p.title !== undefined && typeof p.title !== 'string')
    return { ok: false, error: 'problem.title must be a string' }
  if (
    p.seed !== undefined &&
    (typeof p.seed !== 'string' || p.seed.length === 0)
  )
    return { ok: false, error: 'problem.seed must be a non-empty string' }
  if (p.board !== undefined) {
    if (!Array.isArray(p.board) || p.board.length !== rows)
      return { ok: false, error: `problem.board must have ${rows} rows` }
    for (let r = 0; r < (p.board as unknown[]).length; r++) {
      const rowStr = (p.board as unknown[])[r]
      if (typeof rowStr !== 'string' || rowStr.length !== cols)
        return {
          ok: false,
          error: `problem.board[${r}] must be a string of length ${cols}`,
        }
      for (const ch of rowStr) {
        if (ch !== '.' && (ch < '1' || ch > '7'))
          return {
            ok: false,
            error: `problem.board[${r}] has invalid char "${ch}"`,
          }
      }
    }
  }
  if (p.board === undefined && p.seed === undefined)
    return { ok: false, error: 'problem needs a board or a seed' }
  let dealt: DealtPieceDefinition[] | undefined
  if (p.dealt !== undefined) {
    if (!Array.isArray(p.dealt))
      return { ok: false, error: 'problem.dealt must be an array' }
    dealt = []
    for (let i = 0; i < p.dealt.length; i++) {
      const d = p.dealt[i] as Record<string, unknown>
      if (
        typeof d !== 'object' ||
        d === null ||
        !(PIECE_SHAPES as readonly string[]).includes(d.shape as string) ||
        !Array.isArray(d.values)
      )
        return { ok: false, error: `problem.dealt[${i}] is invalid` }
      const shape = d.shape as DealtPieceDefinition['shape']
      const expected = SHAPE_CELL_OFFSETS[shape].length
      if (
        d.values.length !== expected ||
        !(d.values as unknown[]).every(isBlockValue)
      )
        return {
          ok: false,
          error: `problem.dealt[${i}].values must be ${expected} block values (1..7)`,
        }
      dealt.push({ shape, values: [...(d.values as BlockValue[])] })
    }
  }
  const goal = validateGoal(p.goal)
  if (!goal.ok) return goal
  if (
    p.mode !== undefined &&
    p.mode !== 'timeAttack' &&
    p.mode !== 'scoreAttack'
  )
    return { ok: false, error: `invalid mode "${String(p.mode)}"` }
  if (
    p.difficulty !== undefined &&
    p.difficulty !== 'easy' &&
    p.difficulty !== 'normal' &&
    p.difficulty !== 'hard'
  )
    return { ok: false, error: `invalid difficulty "${String(p.difficulty)}"` }
  if (p.battle !== undefined && typeof p.battle !== 'boolean')
    return { ok: false, error: 'problem.battle must be a boolean' }
  if (p.garbage !== undefined && typeof p.garbage !== 'boolean')
    return { ok: false, error: 'problem.garbage must be a boolean' }
  // 解あり検証の記録 (Issue #175): 任意項目。検証済みマーカーは
  // ソルバーが構成した模範解答を伴う場合にだけ受理する。
  let verification: ProblemVerification | undefined
  if (p.verification !== undefined) {
    const v = validateVerification(p.verification, {
      goal: goal.value,
      cols: cols as number,
      rows: rows as number,
    })
    if (!v.ok) return v
    verification = v.value
  }

  const problem: ProblemDefinition = {
    version: 1,
    id: p.id,
    cols: cols as number,
    rows: rows as number,
    goal: goal.value,
  }
  if (p.title !== undefined) problem.title = p.title as string
  if (p.board !== undefined) problem.board = [...(p.board as string[])]
  if (p.seed !== undefined) problem.seed = p.seed as string
  if (dealt !== undefined) problem.dealt = dealt
  if (p.mode !== undefined) problem.mode = p.mode as ProblemDefinition['mode']
  if (p.battle !== undefined) problem.battle = p.battle as boolean
  if (p.difficulty !== undefined)
    problem.difficulty = p.difficulty as ProblemDefinition['difficulty']
  if (p.garbage !== undefined) problem.garbage = p.garbage as boolean
  if (verification !== undefined) problem.verification = verification
  return { ok: true, value: problem }
}

/**
 * 合法ピースの最大セル数 (形状定義 `SHAPE_CELL_OFFSETS` から導出)。
 *
 * 現在の形状は最大 3 セル (l / j / straight)。検証記録の手が
 * 持ちうるセル数の上限であり、着地行の下限 (はみ出し着地で
 * アンカーが盤面の上に来る深さ) の根拠にもなる。
 */
const MAX_PIECE_CELLS = Math.max(
  ...Object.values(SHAPE_CELL_OFFSETS).map(offsets => offsets.length)
)

/**
 * 解あり検証の記録 (Issue #175) を検証し、正規化したコピーを返す。
 *
 * 受理するのは `solvable: 'verified'` + 模範解答の手列だけ。
 * それ以外の状態値 (例えば解なしを主張する値) は形式として存在
 * しないため、不正として弾く。手列には顔としてありえない記録も
 * 弾く境界チェックを課す:
 * - scoreWithinMoves では手数が目標の maxMoves を超えない。
 * - col は盤面の列範囲内。
 * - row はアンカーの着地行。着地は盤面最上段の上に最大でピースの
 *   高さぶんはみ出して固定されうる (満杯列への着地では row が
 *   負になる。実測例: はみ出しセルを残す解で row = -1) ため、
 *   下限は -MAX_PIECE_CELLS、上限は rows 未満とする。
 * - 1 手のセル数は最大の合法ピース以下で、(dCol, dRow) の重複は無い。
 */
function validateVerification(
  raw: unknown,
  context: { goal: ProblemGoal; cols: number; rows: number }
): ProblemResult<ProblemVerification> {
  if (typeof raw !== 'object' || raw === null)
    return { ok: false, error: 'problem.verification must be an object' }
  const v = raw as Record<string, unknown>
  if (v.solvable !== 'verified')
    return {
      ok: false,
      error: 'problem.verification.solvable must be "verified"',
    }
  if (!Array.isArray(v.solution) || v.solution.length === 0)
    return {
      ok: false,
      error: 'problem.verification.solution must be a non-empty array',
    }
  if (
    context.goal.type === 'scoreWithinMoves' &&
    v.solution.length > context.goal.maxMoves
  )
    return {
      ok: false,
      error: `problem.verification.solution must have at most ${context.goal.maxMoves} moves for goal.maxMoves`,
    }
  const solution: ProblemMove[] = []
  for (let i = 0; i < v.solution.length; i++) {
    const m = v.solution[i] as Record<string, unknown>
    if (
      typeof m !== 'object' ||
      m === null ||
      !Array.isArray(m.cells) ||
      m.cells.length === 0 ||
      !Number.isInteger(m.col) ||
      !Number.isInteger(m.row)
    )
      return {
        ok: false,
        error: `problem.verification.solution[${i}] is invalid`,
      }
    if ((m.col as number) < 0 || (m.col as number) >= context.cols)
      return {
        ok: false,
        error: `problem.verification.solution[${i}].col must be in [0, ${context.cols})`,
      }
    if (
      (m.row as number) < -MAX_PIECE_CELLS ||
      (m.row as number) >= context.rows
    )
      return {
        ok: false,
        error: `problem.verification.solution[${i}].row must be in [${-MAX_PIECE_CELLS}, ${context.rows})`,
      }
    if (m.cells.length > MAX_PIECE_CELLS)
      return {
        ok: false,
        error: `problem.verification.solution[${i}].cells must have at most ${MAX_PIECE_CELLS} cells`,
      }
    const cells: ProblemMove['cells'] = []
    const seenOffsets = new Set<string>()
    for (const c of m.cells as Record<string, unknown>[]) {
      if (
        typeof c !== 'object' ||
        c === null ||
        !isBlockValue(c.value) ||
        !Number.isInteger(c.dCol) ||
        !Number.isInteger(c.dRow)
      )
        return {
          ok: false,
          error: `problem.verification.solution[${i}] has an invalid cell`,
        }
      const offsetKey = `${c.dCol as number},${c.dRow as number}`
      if (seenOffsets.has(offsetKey))
        return {
          ok: false,
          error: `problem.verification.solution[${i}].cells has a duplicate offset (${offsetKey})`,
        }
      seenOffsets.add(offsetKey)
      cells.push({
        value: c.value as BlockValue,
        dCol: c.dCol as number,
        dRow: c.dRow as number,
      })
    }
    solution.push({
      cells,
      col: m.col as number,
      row: m.row as number,
    })
  }
  return { ok: true, value: { solvable: 'verified', solution } }
}

/** 問題定義を JSON テキストへ直列化する (フィールド順は固定)。 */
export function serializeProblem(problem: ProblemDefinition): string {
  const ordered: Record<string, unknown> = {
    version: 1,
    id: problem.id,
  }
  if (problem.title !== undefined) ordered.title = problem.title
  ordered.cols = problem.cols
  ordered.rows = problem.rows
  if (problem.board !== undefined) ordered.board = problem.board
  if (problem.seed !== undefined) ordered.seed = problem.seed
  if (problem.dealt !== undefined) ordered.dealt = problem.dealt
  ordered.goal = problem.goal
  if (problem.mode !== undefined) ordered.mode = problem.mode
  if (problem.battle !== undefined) ordered.battle = problem.battle
  if (problem.difficulty !== undefined) ordered.difficulty = problem.difficulty
  if (problem.garbage !== undefined) ordered.garbage = problem.garbage
  if (problem.verification !== undefined)
    ordered.verification = problem.verification
  return JSON.stringify(ordered, null, 2)
}

/**
 * 問題テキスト (JSON) をパースする。不正入力は throw せず
 * `{ ok: false, error }` を返す (クラッシュさせない)。
 */
export function parseProblem(text: string): ProblemResult<ProblemDefinition> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'problem text is not valid JSON' }
  }
  // 棋譜形式 (ヘッダ + 手) で渡された場合はヘッダを取り出す。
  if (
    typeof raw === 'object' &&
    raw !== null &&
    (raw as Record<string, unknown>).kind === 'amanuma-problem-kifu'
  ) {
    raw = (raw as Record<string, unknown>).problem
  }
  return validateProblem(raw)
}

// ---------------------------------------------------------------------------
// 問題 → GameState
// ---------------------------------------------------------------------------

export interface ProblemBuild {
  state: GameState
  /** 配布列の続き (初期キュー生成で消費済みのソースをそのまま使う)。 */
  pieceSource: () => QueuedPiece
  /** お邪魔値専用 RNG (シード時は決定的)。 */
  garbageRng: () => number
}

/**
 * 問題定義から開始 GameState を構築する (検証付き、throw しない)。
 *
 * 初期キューは配布列の先頭 2 ピース。スポーン時の補充も同じ
 * pieceSource が担うため、配布列は切れ目なく続く。
 */
export function buildGameStateFromProblem(
  problem: ProblemDefinition
): ProblemResult<ProblemBuild> {
  const validated = validateProblem(problem)
  if (!validated.ok) return validated
  const def = validated.value
  const boardRows =
    def.board ?? generateSeededBoard(def.seed!, def.cols, def.rows)
  const board: BoardCell[][] = createEmptyBoard(def.rows, def.cols)
  for (let r = 0; r < def.rows; r++) {
    for (let c = 0; c < def.cols; c++) {
      const ch = boardRows[r][c]
      board[r][c] = ch === '.' ? null : (parseInt(ch, 10) as BlockValue)
    }
  }
  // 干ばつ防止 (Issue #360): state を先に作り (nextBlocks は仮)、
  // 自 state のカウンタを読む確率プロバイダを配線してからソースを
  // 生成し、初期キュー 2 個を配って state.nextBlocks にセットする。
  // state の初期カウンタは未設定 (= 0 = 基本確率) のため、初期キューは
  // 従来通り基本確率で生成される。
  const state: GameState = {
    cols: def.cols,
    rows: def.rows,
    board,
    fallingBlock: null,
    nextBlocks: [],
    score: 0,
    chainCount: 0,
    status: 'playing',
    mode: def.mode ?? 'scoreAttack',
    difficulty: def.difficulty ?? 'easy',
    elapsedMs: 0,
    seed: def.seed,
  }
  const pieceSource = createPieceSource(def, {
    sevenProbabilityOf: () =>
      sevenProbabilityForClears(state.clearsSinceSeven ?? 0),
  })
  state.nextBlocks = [pieceSource(), pieceSource()]
  return {
    ok: true,
    value: { state, pieceSource, garbageRng: createGarbageRng(def.seed) },
  }
}

// ---------------------------------------------------------------------------
// 既存お題 (#53) → 問題形式
// ---------------------------------------------------------------------------

/**
 * 既存お題 (PuzzleDefinition、Issue #53) を問題形式へ変換する。
 *
 * 盤面はそのまま、nextBlocks は 1 セルピースの明示配布列になり、
 * 目標は既定で clearTargets (お題の 7 全消し = タイムアタックの
 * クリア条件そのもの)。全件のデータ移行ではなく変換機構のみ。
 */
export function problemFromPuzzle(
  puzzle: PuzzleDefinition,
  goal: ProblemGoal = { type: 'clearTargets' }
): ProblemDefinition {
  const problem: ProblemDefinition = {
    version: 1,
    id: `puzzle-${puzzle.id}`,
    title: puzzle.title,
    cols: puzzle.cols,
    rows: puzzle.rows,
    board: [...puzzle.board],
    goal,
    mode: 'timeAttack',
    battle: puzzle.mode === 'battle',
  }
  if (puzzle.nextBlocks !== undefined) {
    problem.dealt = puzzle.nextBlocks.map(v => ({
      shape: 'single' as const,
      values: [v],
    }))
  }
  if (puzzle.difficulty !== undefined) problem.difficulty = puzzle.difficulty
  return problem
}

// ---------------------------------------------------------------------------
// 棋譜互換レコード (Issue #168 方向)
// ---------------------------------------------------------------------------

/** 挑戦記録を棋譜互換レコードとして組み立てる (純粋)。 */
export function makeProblemKifu(
  problem: ProblemDefinition,
  moves: readonly ProblemMove[],
  outcome?: ProblemAttemptOutcome
): ProblemKifu {
  // ヘッダ (問題定義) も moves / outcome と同じく防御コピーする
  // (Issue #169 レビュー NIT-8): 参照のまま保持すると、呼び出し側が
  // 後から問題定義を書き換えたときに記録済みの棋譜まで書き換わって
  // しまう。board / dealt / goal の入れ子もコピーする。
  const problemCopy: ProblemDefinition = {
    ...problem,
    goal: { ...problem.goal },
  }
  if (problem.board !== undefined) problemCopy.board = [...problem.board]
  if (problem.dealt !== undefined) {
    problemCopy.dealt = problem.dealt.map(d => ({
      shape: d.shape,
      values: [...d.values],
    }))
  }
  if (problem.verification !== undefined) {
    problemCopy.verification = {
      solvable: problem.verification.solvable,
      solution: problem.verification.solution.map(m => ({
        ...m,
        cells: m.cells.map(c => ({ ...c })),
      })),
    }
  }
  const kifu: ProblemKifu = {
    version: 1,
    kind: 'amanuma-problem-kifu',
    problem: problemCopy,
    moves: moves.map(m => ({
      ...m,
      cells: m.cells.map(c => ({ ...c })),
    })),
  }
  if (outcome !== undefined) kifu.outcome = { ...outcome }
  return kifu
}

/** 棋譜互換レコードを JSON テキストへ直列化する。 */
export function serializeProblemKifu(kifu: ProblemKifu): string {
  return JSON.stringify(kifu, null, 2)
}

/** 盤面に残る 7 の個数 (clearTargets 評価の入力、再エクスポート的便宜)。 */
export function problemSevensRemaining(state: GameState): number {
  return countSevens(state)
}
