/**
 * 全モード共通レジューム保存のシリアライズ / デシリアライズ
 * (純粋関数モジュール、Issue #372)。
 *
 * 形式はバージョンフィールド付きエンベロープ `{ v: 1, save: ResumeSave }`
 * を JSON 化し、`gameStateCodec` と同じ流儀で `encodeURIComponent` 済みの
 * URL セーフ文字列にする。`ResumeSave` はモード判別共用体で、スロット
 * (`amanuma:save:v1`、単一スロット) には常に「最後に遊んだモード」の
 * 1 件だけが入る。
 *
 * 検証の委譲 (二重実装禁止):
 * - GameState 本体は既存 `gameStateCodec` の `validateGameState`。
 * - ProblemDefinition は既存 `validateProblem` (`src/game/problem.ts`)。
 * - 棋譜スナップショット (`KifuRecorderSnapshot`) と問題の手リスト・
 *   カーソル・消費回数には、復元時の早送りループや再帰処理が異常な
 *   ペイロードで凍結しないよう、有界な構造チェック (件数上限・値域)
 *   を本モジュールで課す。
 * - 終端状態 (cleared / gameover) を含む保存は受理しない (終端は保存
 *   されない不変条件。手作りペイロードでも復元候補にしない)。
 *
 * 後方互換は作らない: 旧形式 (GameState エンベロープ) は本 codec では
 * 検証 NG になり、アダプタ (`saveStorage`) が読み捨ててスロットを
 * 空にする。URL `?state=` の GameState 経路は従来通り別形式で不変。
 */

import type { GameState, PieceShape } from '../types/GameState'
import type { ProblemDefinition, ProblemMove } from '../types/Problem'
import { isResumableStatus, validateGameState } from './gameStateCodec'
import { validateProblem } from '../game/problem'
import type {
  KifuGameHeader,
  KifuRecorderSnapshot,
  PendingMove,
} from '../kifu/recorder'
import type { KifuMove, KifuPiece } from '../kifu/types'

/** レジューム保存形式のバージョン (gameStateCodec の v3 とは別定数)。 */
export const RESUME_FORMAT_VERSION = 1 as const

/**
 * カーソル / 消費回数の上限 (Issue #372)。
 *
 * 復元時の早送りは回数ぶんループするため、異常に大きい値は復元ハング
 * になりうる。現実のランでは到達しえない十分大きな値を上限とし、
 * 超えるペイロードは全体を棄却する。
 */
export const RESUME_MAX_CURSOR = 100_000

/** 棋譜スナップショットのピース / 手の件数上限 (有界チェック用)。 */
const MAX_KIFU_PIECES_PER_PLAYER = 100_000
const MAX_KIFU_MOVES = 100_000
/** 問題の手リスト (lockedMoves) の件数上限。 */
const MAX_LOCKED_MOVES = 100_000
/** pendingSevenRunKeys の件数・キー長の上限。 */
const MAX_SEVEN_RUN_KEYS = 10_000
const MAX_SEVEN_RUN_KEY_LENGTH = 512
/** matchSeed の上限 (32bit)。 */
const MAX_MATCH_SEED = 4294967295

/** 問題ソースの消費回数 (配布列の早送り位置)。 */
export interface ResumeSourceCounts {
  pieceCalls: number
  garbageDraws: number
}

/** 対戦の共有ストリーム 4 消費者のカーソル (描画回数)。 */
export interface BattleCursors {
  p1Piece: number
  p2Piece: number
  p1Garbage: number
  p2Garbage: number
}

/** レジューム保存 (モード判別共用体、Issue #372)。 */
export type ResumeSave =
  | {
      kind: 'single'
      state: GameState
      kifu: KifuRecorderSnapshot
    }
  | {
      kind: 'problemSingle'
      state: GameState
      problem: ProblemDefinition
      sources: ResumeSourceCounts
      kifu: KifuRecorderSnapshot
      lockedMoves: ProblemMove[]
      pendingSevenRunKeys: string[]
    }
  | {
      kind: 'battle'
      p1: GameState
      p2: GameState
      matchSeed: number
      cursors: BattleCursors
      kifu: KifuRecorderSnapshot
    }
  | {
      kind: 'problemBattle'
      p1: GameState
      p2: GameState
      problem: ProblemDefinition
      sources: { p1: ResumeSourceCounts; p2: ResumeSourceCounts }
      garbageEnabled: boolean
      kifu: KifuRecorderSnapshot
      lockedMoves: { p1: ProblemMove[]; p2: ProblemMove[] }
      pendingSevenRunKeys: { p1: string[]; p2: string[] }
    }

/** 永続化エンベロープ (JSON 化対象)。 */
interface ResumeEnvelope {
  v: number
  save: ResumeSave
}

/**
 * ResumeSave を URL セーフな文字列にシリアライズする。
 * 引数オブジェクトは mutate しない。
 */
export function serializeResumeSave(save: ResumeSave): string {
  const envelope: ResumeEnvelope = { v: RESUME_FORMAT_VERSION, save }
  return encodeURIComponent(JSON.stringify(envelope))
}

/**
 * 復元用に全 state の status を `paused` へ正規化する (Issue #372
 * レビュー MUST-1)。
 *
 * 保存される status は保存経路によって playing のこともある (1 手境界
 * 保存・visibility 保存) が、復元したランは常にポーズ状態で入り、P で
 * 再開するのが契約。保存時の正規化はしない (ライブ state を触らない
 * ため)。本関数は load / 起動プランで得た独立コピー (codec 往復または
 * URL 候補の新規オブジェクト) に対してだけ呼び、開始経路
 * (`initWithState` / `initWithStates`) より前に適用すること。
 */
export function normalizeResumeSaveStatusesToPaused(save: ResumeSave): void {
  switch (save.kind) {
    case 'single':
    case 'problemSingle':
      save.state.status = 'paused'
      break
    case 'battle':
    case 'problemBattle':
      save.p1.status = 'paused'
      save.p2.status = 'paused'
      break
  }
}

// ---------------------------------------------------------------------------
// 検証ヘルパー
// ---------------------------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

/** カーソル / 消費回数 (0 以上、上限以下、整数)。 */
function validateCursor(v: unknown): number | null {
  if (!isNonNegativeInt(v) || v > RESUME_MAX_CURSOR) return null
  return v
}

function validateSourceCounts(raw: unknown): ResumeSourceCounts | null {
  if (!isRecord(raw)) return null
  const pieceCalls = validateCursor(raw.pieceCalls)
  const garbageDraws = validateCursor(raw.garbageDraws)
  if (pieceCalls === null || garbageDraws === null) return null
  return { pieceCalls, garbageDraws }
}

/** GameState を検証し、再開可能なものだけ受理する。 */
function validateResumableState(raw: unknown): GameState | null {
  if (!isRecord(raw)) return null
  const state = validateGameState(raw)
  if (state === null) return null
  if (!isResumableStatus(state.status)) return null
  return state
}

const VALID_SHAPES: readonly PieceShape[] = [
  'single',
  'domino',
  'l',
  'j',
  'straight',
]

function isBlockValue(v: unknown): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7
}

/** セルタプル [値, dCol, dRow] の検証 (棋譜・手リスト共通)。 */
function isCellTriple(v: unknown): boolean {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    isBlockValue(v[0]) &&
    Number.isInteger(v[1]) &&
    (v[1] as number) >= -2 &&
    (v[1] as number) <= 2 &&
    Number.isInteger(v[2]) &&
    (v[2] as number) >= -2 &&
    (v[2] as number) <= 2
  )
}

function validateKifuPieces(raw: unknown): KifuPiece[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_KIFU_PIECES_PER_PLAYER) {
    return null
  }
  for (const piece of raw) {
    if (!isRecord(piece)) return null
    if (
      typeof piece.shape !== 'string' ||
      !VALID_SHAPES.includes(piece.shape as PieceShape)
    ) {
      return null
    }
    if (
      !Array.isArray(piece.cells) ||
      piece.cells.length < 1 ||
      piece.cells.length > 3 ||
      !piece.cells.every(isCellTriple)
    ) {
      return null
    }
  }
  return raw as KifuPiece[]
}

function validateGarbageDropped(raw: unknown, cols: number): boolean {
  if (!Array.isArray(raw)) return false
  for (const attempt of raw) {
    if (!Array.isArray(attempt)) return false
    for (const pair of attempt) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isBlockValue(pair[0]) ||
        !Number.isInteger(pair[1]) ||
        (pair[1] as number) < 0 ||
        (pair[1] as number) >= cols
      ) {
        return false
      }
    }
  }
  return true
}

function validateKifuMoves(
  raw: unknown,
  playerCount: number,
  pieces: KifuPiece[][],
  cols: number,
  rows: number
): KifuMove[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_KIFU_MOVES) return null
  for (const move of raw) {
    if (!isRecord(move)) return null
    if (
      !Number.isInteger(move.player) ||
      (move.player as number) < 0 ||
      (move.player as number) >= playerCount
    ) {
      return null
    }
    const playerPieces = pieces[move.player as number]
    if (
      !Number.isInteger(move.piece) ||
      (move.piece as number) < 0 ||
      (move.piece as number) >= playerPieces.length
    ) {
      return null
    }
    if (
      !Number.isInteger(move.col) ||
      (move.col as number) < 0 ||
      (move.col as number) >= cols
    ) {
      return null
    }
    if (
      !Number.isInteger(move.row) ||
      (move.row as number) < -10 ||
      (move.row as number) >= rows + 10
    ) {
      return null
    }
    if (
      !Array.isArray(move.cells) ||
      move.cells.length < 1 ||
      move.cells.length > 3 ||
      !move.cells.every(isCellTriple)
    ) {
      return null
    }
    if (
      !isNonNegativeInt(move.cleared) ||
      !isNonNegativeInt(move.chains) ||
      !isNonNegativeInt(move.score) ||
      !isNonNegativeInt(move.garbageSent)
    ) {
      return null
    }
    if (!validateGarbageDropped(move.garbageDropped, cols)) return null
  }
  return raw as KifuMove[]
}

function validateKifuHeader(
  raw: unknown,
  playerCount: number
): KifuGameHeader | null {
  if (!isRecord(raw)) return null
  if (raw.battle !== (playerCount === 2)) return null
  if (raw.mode !== 'timeAttack' && raw.mode !== 'scoreAttack') return null
  if (
    raw.difficulty !== 'easy' &&
    raw.difficulty !== 'normal' &&
    raw.difficulty !== 'hard'
  ) {
    return null
  }
  if (
    !Number.isInteger(raw.cols) ||
    (raw.cols as number) <= 0 ||
    (raw.cols as number) > 100 ||
    !Number.isInteger(raw.rows) ||
    (raw.rows as number) <= 0 ||
    (raw.rows as number) > 100
  ) {
    return null
  }
  if (
    !Array.isArray(raw.initialBoards) ||
    raw.initialBoards.length !== playerCount
  ) {
    return null
  }
  for (const board of raw.initialBoards) {
    if (!Array.isArray(board)) return null
    // 形状の交叉検証 (Issue #372 レビュー SHOULD-1): 行数は rows 以上
    // (はみ出し行が上に前置されうる。棋譜 YAML の parseBoards と同じ
    // 規則)、各行の長さは cols と一致しなければならない。
    if (board.length < (raw.rows as number)) return null
    for (const row of board) {
      if (typeof row !== 'string') return null
      if (row.length !== (raw.cols as number)) return null
    }
  }
  if (raw.playedAt !== undefined && typeof raw.playedAt !== 'string') {
    return null
  }
  return raw as unknown as KifuGameHeader
}

function validatePendingMove(
  raw: unknown,
  playerPieces: KifuPiece[],
  cols: number,
  rows: number
): PendingMove | null {
  if (!isRecord(raw)) return null
  if (
    !Number.isInteger(raw.pieceIndex) ||
    (raw.pieceIndex as number) < 0 ||
    (raw.pieceIndex as number) >= playerPieces.length
  ) {
    return null
  }
  if (
    !Number.isInteger(raw.col) ||
    (raw.col as number) < 0 ||
    (raw.col as number) >= cols ||
    !Number.isInteger(raw.row) ||
    (raw.row as number) < -10 ||
    (raw.row as number) >= rows + 10
  ) {
    return null
  }
  if (
    !Array.isArray(raw.cells) ||
    raw.cells.length < 1 ||
    raw.cells.length > 3 ||
    !raw.cells.every(isCellTriple)
  ) {
    return null
  }
  if (
    !isNonNegativeInt(raw.cleared) ||
    !isNonNegativeInt(raw.chains) ||
    !isNonNegativeInt(raw.scoreBefore) ||
    !isNonNegativeInt(raw.garbageSent)
  ) {
    return null
  }
  if (!validateGarbageDropped(raw.garbageDropped, cols)) return null
  return raw as unknown as PendingMove
}

/**
 * 棋譜スナップショットの有界な構造検証。
 *
 * レコーダ本体の不変条件 (header と pieces の整合、インデックス範囲)
 * と一致させる。妥当なら検証済みオブジェクト (入力の参照をそのまま
 * 含む。呼び出し側の restore が深いコピーを行う)、不正なら null。
 *
 * 交叉検証 (Issue #372 レビュー SHOULD-1): 終了済みレコーダの
 * snapshot (`finished !== null`) はレジューム保存には載らないため
 * 棄却する (KifuRecorder 単体の snapshot/restore 往復とは別問題)。
 * また header の cols/rows は保存対象の全 state の cols/rows と
 * 一致しなければならない。
 *
 * @param expectedBattle 保存 variant が対戦かどうか (プレイヤー数)。
 * @param states 保存対象の state 群 (header 寸法との交叉検証用)。
 */
function validateKifuSnapshot(
  raw: unknown,
  expectedBattle: boolean,
  states: readonly Pick<GameState, 'cols' | 'rows'>[]
): KifuRecorderSnapshot | null {
  if (!isRecord(raw)) return null
  const playerCount = expectedBattle ? 2 : 1
  const headerRaw = raw.header
  if (headerRaw === null || headerRaw === undefined) {
    // 未開始レコーダ: 他の全フィールドが空でなければならない。
    if (headerRaw !== null) return null
    if (
      !Array.isArray(raw.pieces) ||
      raw.pieces.length !== 0 ||
      !Array.isArray(raw.moves) ||
      raw.moves.length !== 0 ||
      !Array.isArray(raw.currentPieceIndex) ||
      raw.currentPieceIndex.length !== 0 ||
      !Array.isArray(raw.pending) ||
      raw.pending.length !== 0 ||
      !Array.isArray(raw.sealed) ||
      raw.sealed.length !== 0 ||
      raw.finished !== null
    ) {
      return null
    }
    return raw as unknown as KifuRecorderSnapshot
  }
  const header = validateKifuHeader(headerRaw, playerCount)
  if (header === null) return null
  // header 寸法と各 state 寸法の交叉検証 (SHOULD-1)。対戦では p1 / p2
  // 両方と照らすため、片側だけ別寸法の組み合わせもここで落ちる。
  for (const state of states) {
    if (header.cols !== state.cols || header.rows !== state.rows) {
      return null
    }
  }
  const cols = header.cols
  const rows = header.rows
  if (!Array.isArray(raw.pieces) || raw.pieces.length !== playerCount) {
    return null
  }
  const pieces: KifuPiece[][] = []
  for (const list of raw.pieces) {
    const validated = validateKifuPieces(list)
    if (validated === null) return null
    pieces.push(validated)
  }
  const moves = validateKifuMoves(raw.moves, playerCount, pieces, cols, rows)
  if (moves === null) return null
  if (
    !Array.isArray(raw.currentPieceIndex) ||
    raw.currentPieceIndex.length !== playerCount
  ) {
    return null
  }
  for (let p = 0; p < playerCount; p++) {
    const idx = raw.currentPieceIndex[p]
    if (
      !Number.isInteger(idx) ||
      (idx as number) < -1 ||
      (idx as number) >= pieces[p].length
    ) {
      return null
    }
  }
  if (!Array.isArray(raw.pending) || raw.pending.length !== playerCount) {
    return null
  }
  for (let p = 0; p < playerCount; p++) {
    const pending = raw.pending[p]
    if (pending === null) continue
    if (validatePendingMove(pending, pieces[p], cols, rows) === null) {
      return null
    }
  }
  if (!Array.isArray(raw.sealed) || raw.sealed.length !== playerCount) {
    return null
  }
  for (const s of raw.sealed) {
    if (typeof s !== 'boolean') return null
  }
  // 終了済み snapshot は受理しない (SHOULD-1、codec 側の受理条件)。
  if (raw.finished !== null) return null
  return raw as unknown as KifuRecorderSnapshot
}

/** 問題の手リスト (lockedMoves) の検証。 */
function validateLockedMoves(
  raw: unknown,
  cols: number,
  rows: number
): ProblemMove[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_LOCKED_MOVES) return null
  for (const move of raw) {
    if (!isRecord(move)) return null
    if (
      !Array.isArray(move.cells) ||
      move.cells.length < 1 ||
      move.cells.length > 3
    ) {
      return null
    }
    for (const cell of move.cells) {
      if (!isRecord(cell)) return null
      if (
        !isBlockValue(cell.value) ||
        !Number.isInteger(cell.dCol) ||
        (cell.dCol as number) < -2 ||
        (cell.dCol as number) > 2 ||
        !Number.isInteger(cell.dRow) ||
        (cell.dRow as number) < -2 ||
        (cell.dRow as number) > 2
      ) {
        return null
      }
    }
    if (
      !Number.isInteger(move.col) ||
      (move.col as number) < 0 ||
      (move.col as number) >= cols ||
      !Number.isInteger(move.row) ||
      (move.row as number) < -10 ||
      (move.row as number) >= rows + 10
    ) {
      return null
    }
  }
  return raw as ProblemMove[]
}

/** pendingSevenRunKeys の検証 (重複は集合として排除する)。 */
function validateSevenRunKeys(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_SEVEN_RUN_KEYS) return null
  const seen = new Set<string>()
  for (const key of raw) {
    if (typeof key !== 'string' || key.length > MAX_SEVEN_RUN_KEY_LENGTH) {
      return null
    }
    seen.add(key)
  }
  return [...seen]
}

/** ProblemDefinition を検証し、盤面寸法が state と一致するものだけ受理する。 */
function validateProblemForState(
  raw: unknown,
  state: GameState
): ProblemDefinition | null {
  const result = validateProblem(raw)
  if (!result.ok) return null
  if (result.value.cols !== state.cols || result.value.rows !== state.rows) {
    return null
  }
  return result.value
}

// ---------------------------------------------------------------------------
// デシリアライズ
// ---------------------------------------------------------------------------

/**
 * シリアライズ済み文字列を ResumeSave に復元する。
 *
 * 検証に通らない入力 (parse 失敗 / バージョン不一致 / 未知の kind /
 * 本体検証 NG / 終端 state の混入 / 上限超過等) では throw せず null を
 * 返す。I/O は持たない (スロットの空化はアダプタの責務)。
 */
export function deserializeResumeSave(input: string): ResumeSave | null {
  if (typeof input !== 'string' || input.length === 0) return null
  let raw: unknown
  try {
    let decoded: string
    try {
      decoded = decodeURIComponent(input)
    } catch {
      decoded = input
    }
    raw = JSON.parse(decoded)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  if (raw.v !== RESUME_FORMAT_VERSION) return null
  if (!isRecord(raw.save)) return null
  const save = raw.save

  switch (save.kind) {
    case 'single': {
      const state = validateResumableState(save.state)
      if (state === null) return null
      const kifu = validateKifuSnapshot(save.kifu, false, [state])
      if (kifu === null) return null
      return { kind: 'single', state, kifu }
    }
    case 'problemSingle': {
      const state = validateResumableState(save.state)
      if (state === null) return null
      const problem = validateProblemForState(save.problem, state)
      if (problem === null) return null
      const sources = validateSourceCounts(save.sources)
      if (sources === null) return null
      const kifu = validateKifuSnapshot(save.kifu, false, [state])
      if (kifu === null) return null
      const lockedMoves = validateLockedMoves(
        save.lockedMoves,
        state.cols,
        state.rows
      )
      if (lockedMoves === null) return null
      const pendingSevenRunKeys = validateSevenRunKeys(save.pendingSevenRunKeys)
      if (pendingSevenRunKeys === null) return null
      return {
        kind: 'problemSingle',
        state,
        problem,
        sources,
        kifu,
        lockedMoves,
        pendingSevenRunKeys,
      }
    }
    case 'battle': {
      const p1 = validateResumableState(save.p1)
      const p2 = validateResumableState(save.p2)
      if (p1 === null || p2 === null) return null
      if (
        !Number.isInteger(save.matchSeed) ||
        (save.matchSeed as number) < 0 ||
        (save.matchSeed as number) > MAX_MATCH_SEED
      ) {
        return null
      }
      if (!isRecord(save.cursors)) return null
      const p1Piece = validateCursor(save.cursors.p1Piece)
      const p2Piece = validateCursor(save.cursors.p2Piece)
      const p1Garbage = validateCursor(save.cursors.p1Garbage)
      const p2Garbage = validateCursor(save.cursors.p2Garbage)
      if (
        p1Piece === null ||
        p2Piece === null ||
        p1Garbage === null ||
        p2Garbage === null
      ) {
        return null
      }
      if (p1.cols !== p2.cols || p1.rows !== p2.rows) return null
      const kifu = validateKifuSnapshot(save.kifu, true, [p1, p2])
      if (kifu === null) return null
      return {
        kind: 'battle',
        p1,
        p2,
        matchSeed: save.matchSeed as number,
        cursors: { p1Piece, p2Piece, p1Garbage, p2Garbage },
        kifu,
      }
    }
    case 'problemBattle': {
      const p1 = validateResumableState(save.p1)
      const p2 = validateResumableState(save.p2)
      if (p1 === null || p2 === null) return null
      const problem = validateProblemForState(save.problem, p1)
      if (problem === null) return null
      if (p2.cols !== problem.cols || p2.rows !== problem.rows) return null
      if (!isRecord(save.sources)) return null
      const s1 = validateSourceCounts(save.sources.p1)
      const s2 = validateSourceCounts(save.sources.p2)
      if (s1 === null || s2 === null) return null
      if (typeof save.garbageEnabled !== 'boolean') return null
      if (p1.cols !== p2.cols || p1.rows !== p2.rows) return null
      const kifu = validateKifuSnapshot(save.kifu, true, [p1, p2])
      if (kifu === null) return null
      if (!isRecord(save.lockedMoves)) return null
      const lm1 = validateLockedMoves(save.lockedMoves.p1, p1.cols, p1.rows)
      const lm2 = validateLockedMoves(save.lockedMoves.p2, p2.cols, p2.rows)
      if (lm1 === null || lm2 === null) return null
      if (!isRecord(save.pendingSevenRunKeys)) return null
      const keys1 = validateSevenRunKeys(save.pendingSevenRunKeys.p1)
      const keys2 = validateSevenRunKeys(save.pendingSevenRunKeys.p2)
      if (keys1 === null || keys2 === null) return null
      return {
        kind: 'problemBattle',
        p1,
        p2,
        problem,
        sources: { p1: s1, p2: s2 },
        garbageEnabled: save.garbageEnabled,
        kifu,
        lockedMoves: { p1: lm1, p2: lm2 },
        pendingSevenRunKeys: { p1: keys1, p2: keys2 },
      }
    }
    default:
      return null
  }
}
