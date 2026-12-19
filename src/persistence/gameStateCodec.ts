/**
 * GameState のシリアライズ / デシリアライズ (純粋関数モジュール、Issue #56)。
 *
 * dev-doctrine 規律3・4: 本モジュールは DOM / localStorage / window に一切依存しない
 * 純粋コアである。永続化アダプタ (`saveStorage.ts`) はこの関数を薄く包むだけで、
 * 検証ロジックを再実装してはならない。
 *
 * シリアライズ形式はバージョンフィールド付きエンベロープ:
 *   `{ v: 3, state: GameState }` を JSON 化したもの。
 * 将来 GameState の形式が変わってもバージョンで弾けるようにしている。
 * Issue #68 で `nextBlock` (単一) を `nextBlocks` キューに変えたため
 * バージョンを 1 → 2 に上げた。v1 形式のセーブ / URL は破棄される
 * (deserialize で null になる)。
 * Issue #110 で Next キューが「値」から「ピース」になり、はみ出しが
 * 単一 `overflowBlock` から `overflowCells` リストに一般化されたため
 * バージョンを 2 → 3 に上げた。v2 形式は破棄せず、読み込み時に新形式へ
 * 移行する (数値キュー → 1 セルピース、単一はみ出し → row -1 の
 * はみ出しセル 1 個、cells を持たない fallingBlock → 1 セルピース)。
 * Issue #148 でモードが 2 値 (timeAttack / scoreAttack) に整理され、
 * 旧 `'puzzle'` モードは廃止された。形式バージョンは上げず、読み込み時に
 * `mode: 'puzzle'` を `'timeAttack'` へ移行する (追加・読み替えのみの
 * 非破壊変更のため。#133 の「つづきから」候補も本 codec を通るため、
 * 旧 puzzle セーブはそのまま timeAttack として再開できる)。
 *
 * Issue #159 でお邪魔由来マーク (`garbageCells` / `OverflowCell.garbage`)
 * を任意項目として追加した。形式の追加のみで破壊的変更ではないため
 * バージョンは 3 のまま据え置く: 旧形式 (マーク無し) は「お邪魔無し」
 * としてそのまま復元でき、マークを含む局面を旧バージョンが読む場合も
 * 未知フィールドとして無視される (色が通常色に戻るだけで局面は壊れない)。
 *
 * URL クエリ (`?state=...`) に載せる前提のため、出力は `encodeURIComponent` 済みの
 * URL セーフな文字列にする。`deserializeGameState` は対称に `decodeURIComponent` する。
 *
 * 検証パターンは `src/data/loadPuzzle.ts` の `buildGameStateFromPuzzle` に倣う:
 * - cols / rows が正の整数か
 * - board の行数が rows、各行長が cols と一致するか
 * - 各セルが null または BlockValue (1〜7) か
 * - nextBlocks (Next キュー) がピース × NEXT_QUEUE_LENGTH か (旧形式の数値要素は移行) / fallingBlock.value が BlockValue か
 * - fallingBlock の col / row / velocity が妥当か
 * - status が GameStatus のいずれかか
 * - score / chainCount が非負の有限数か
 * 不正なら throw せず null を返す。
 */

import type {
  BlockValue,
  BoardCell,
  FallingBlock,
  GameDifficulty,
  GameMode,
  GameState,
  GameStatus,
  OverflowCell,
  PieceCell,
  PieceShape,
  QueuedPiece,
} from '../types/GameState'
import { NEXT_QUEUE_LENGTH, SPAWN_ROW } from '../game/spawn'
import { SHAPE_CELL_OFFSETS, singleCellPiece } from '../game/piece'

/** 現行のシリアライズ形式バージョン。形式を破壊的に変えたら上げる。 */
export const GAME_STATE_FORMAT_VERSION = 3 as const

/** 移行して読み込める旧形式のバージョン (Issue #110)。 */
const LEGACY_FORMAT_VERSION = 2

/**
 * fallingBlock.row の下限。スポーン時のアンカー行は
 * `SPAWN_ROW - pieceMaxDRow` で、最も背の高いピース (縦向き直線 3 セル、
 * 回転後を含む) では SPAWN_ROW - 2 まで下がりうる (Issue #110)。
 */
const MIN_FALLING_ROW = SPAWN_ROW - 2

const VALID_SHAPES: readonly PieceShape[] = [
  'single',
  'domino',
  'l',
  'j',
  'straight',
]

/** 永続化エンベロープ (JSON 化対象)。 */
interface GameStateEnvelope {
  v: number
  state: GameState
}

const VALID_STATUSES: readonly GameStatus[] = [
  'playing',
  'paused',
  'cleared',
  'gameover',
]

/**
 * その status から「続きを遊べる」か (= 復元・自動セーブの対象として妥当か) を判定する純粋述語。
 *
 * `'playing'` / `'paused'` は中断局面として再開可能なので true。
 * `'cleared'` / `'gameover'` は終端状態であり、復元しても fallingBlock が落ちず
 * onGameOver も再発火しないため操作不能に固まる (Issue #56 の must#1)。
 * よって false を返し、呼び出し側 (自動セーブ・復元起動) が終端を除外できるようにする。
 *
 * DOM / localStorage / window に一切依存しない純粋関数。
 */
export function isResumableStatus(status: GameStatus): boolean {
  return status === 'playing' || status === 'paused'
}

/**
 * 復元候補 (URL 由来・localStorage 由来) から実際に復元起動すべき GameState を選ぶ純粋関数。
 *
 * 優先順位と棄却ルール (Issue #56):
 * 1. URL `?state=` 候補を最優先する。ただし終端状態 (`isResumableStatus` false) なら採用しない。
 * 2. URL 候補が無い / 終端で棄却された場合は localStorage 候補にフォールバックする。
 *    こちらも終端状態なら採用しない。
 * 3. どちらも採用不可なら null を返し、呼び出し側は通常のお題ロードへ進む。
 *
 * 終端状態 (cleared / gameover) を復元するとゲームが操作不能に固まるため、
 * URL 経由で終端が来ても安全に弾く (must#1)。I/O を含まないので単体テストできる。
 *
 * @param urlState URL クエリから読んだ候補 (不在なら null)。
 * @param localState localStorage から読んだ候補 (不在なら null)。
 * @returns 復元起動に使う GameState、または採用候補が無ければ null。
 */
export function pickResumableState(
  urlState: GameState | null,
  localState: GameState | null
): GameState | null {
  if (urlState !== null && isResumableStatus(urlState.status)) return urlState
  if (localState !== null && isResumableStatus(localState.status))
    return localState
  return null
}

/** 値が BlockValue (1〜7 の整数) か。 */
function isBlockValue(v: unknown): v is BlockValue {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7
}

/** 値が BoardCell (null または BlockValue) か。 */
function isBoardCell(v: unknown): v is BoardCell {
  return v === null || isBlockValue(v)
}

/**
 * ピースのセル集合を検証する (Issue #110)。
 *
 * - 1〜3 セル、各セルは BlockValue と整数オフセット (-2〜2)
 * - アンカーセル (0, 0) をちょうど 1 つ含み、オフセットの重複が無い
 * 妥当なら正規化したセル配列、そうでなければ null。
 */
function validatePieceCells(raw: unknown): PieceCell[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 3) return null
  const cells: PieceCell[] = []
  const seen = new Set<string>()
  let anchors = 0
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') return null
    const cell = entry as Record<string, unknown>
    if (!isBlockValue(cell.value)) return null
    if (
      !Number.isInteger(cell.dCol) ||
      (cell.dCol as number) < -2 ||
      (cell.dCol as number) > 2
    ) {
      return null
    }
    if (
      !Number.isInteger(cell.dRow) ||
      (cell.dRow as number) < -2 ||
      (cell.dRow as number) > 2
    ) {
      return null
    }
    const key = `${cell.dCol},${cell.dRow}`
    if (seen.has(key)) return null
    seen.add(key)
    if (cell.dCol === 0 && cell.dRow === 0) anchors++
    cells.push({
      value: cell.value,
      dCol: cell.dCol as number,
      dRow: cell.dRow as number,
    })
  }
  if (anchors !== 1) return null
  return cells
}

/**
 * Next キューの 1 要素を検証する (Issue #110)。
 *
 * 現行形式はピースオブジェクト `{ shape, cells }`。旧形式 (v2) の
 * 数値要素は 1 セルピースへ移行する。
 */
function validateQueuedPiece(raw: unknown): QueuedPiece | null {
  if (isBlockValue(raw)) return singleCellPiece(raw)
  if (raw === null || typeof raw !== 'object') return null
  const piece = raw as Record<string, unknown>
  if (
    typeof piece.shape !== 'string' ||
    !VALID_SHAPES.includes(piece.shape as PieceShape)
  ) {
    return null
  }
  const cells = validatePieceCells(piece.cells)
  if (cells === null) return null
  // セル数は形状の定義と一致すること (single=1 / domino=2 / 3 セル形状=3)。
  if (cells.length !== SHAPE_CELL_OFFSETS[piece.shape as PieceShape].length) {
    return null
  }
  return { shape: piece.shape as PieceShape, cells }
}

/**
 * GameState を URL セーフな文字列にシリアライズする。
 *
 * @param state プレーンな GameState (PixiJS オブジェクトや関数を含まないこと)。
 * @returns `encodeURIComponent` 済みの JSON 文字列。URL クエリ・localStorage の双方で使える。
 */
export function serializeGameState(state: GameState): string {
  const envelope: GameStateEnvelope = {
    v: GAME_STATE_FORMAT_VERSION,
    state,
  }
  return encodeURIComponent(JSON.stringify(envelope))
}

/**
 * シリアライズ済み文字列を GameState に復元する。
 *
 * `serializeGameState` の出力 (encodeURIComponent 済み) を渡す前提。なお
 * `decodeURIComponent` は `{` `}` `"` といった JSON 記号をエスケープ対象とせず
 * 素通しするため、encode していない生 JSON エンベロープも decode 成功経路で
 * そのまま受理される。`decodeURIComponent` 自体が throw するのは不正な `%`
 * シーケンスを含むときだけで、その場合は生入力を JSON.parse 試行する保険を置く。
 *
 * 検証に通らない入力 (parse 失敗 / バージョン不一致 / 盤面寸法不整合 /
 * 不正なセル値 / 不正な status 等) では throw せず null を返す。
 *
 * @returns 妥当な GameState、または検証に通らなければ null。
 */
export function deserializeGameState(input: string): GameState | null {
  if (typeof input !== 'string' || input.length === 0) return null

  // 1) URL デコード → JSON parse。どちらの失敗も null に丸める。
  let raw: unknown
  try {
    let decoded: string
    try {
      decoded = decodeURIComponent(input)
    } catch {
      // decodeURIComponent が throw するのは不正な % シーケンスのときのみ。
      // その場合は生入力をそのまま JSON.parse 試行する (記号は素通しなので
      // 正常な生 JSON は上の decode 経路で既に受理されている)。
      decoded = input
    }
    raw = JSON.parse(decoded)
  } catch {
    return null
  }

  // 2) エンベロープ構造とバージョン検証。
  // v2 (旧形式) は検証・移行して受理する (Issue #110)。
  if (raw === null || typeof raw !== 'object') return null
  const env = raw as Record<string, unknown>
  if (env.v !== GAME_STATE_FORMAT_VERSION && env.v !== LEGACY_FORMAT_VERSION) {
    return null
  }
  if (env.state === null || typeof env.state !== 'object') return null

  // 3) GameState 本体の検証。
  return validateGameState(env.state as Record<string, unknown>)
}

/**
 * プレーンオブジェクトが妥当な GameState か検証し、妥当なら正規化した GameState を返す。
 * 不正なら null。`buildGameStateFromPuzzle` の検証パターンに倣う。
 *
 * Issue #372: レジューム用 codec (`resumeCodec.ts`) が GameState 本体の
 * 検証を本関数へ委ねるため export する (検証ロジックの二重実装禁止)。
 */
export function validateGameState(
  obj: Record<string, unknown>
): GameState | null {
  const {
    cols,
    rows,
    board,
    fallingBlock,
    overflowBlock,
    overflowCells,
    pendingGarbage,
    garbageCells,
    nextBlocks,
    score,
    chainCount,
    status,
    mode,
    difficulty,
    elapsedMs,
    moves,
    clearsSinceSeven,
  } = obj

  // cols / rows: 正の整数。
  if (!Number.isInteger(cols) || (cols as number) <= 0) return null
  if (!Number.isInteger(rows) || (rows as number) <= 0) return null
  const colsN = cols as number
  const rowsN = rows as number

  // board: rows × cols の BoardCell 二次元配列。
  if (!Array.isArray(board) || board.length !== rowsN) return null
  const validatedBoard: BoardCell[][] = []
  for (let r = 0; r < rowsN; r++) {
    const row = board[r]
    if (!Array.isArray(row) || row.length !== colsN) return null
    const validatedRow: BoardCell[] = []
    for (let c = 0; c < colsN; c++) {
      const cell = row[c]
      if (!isBoardCell(cell)) return null
      validatedRow.push(cell)
    }
    validatedBoard.push(validatedRow)
  }

  // nextBlocks: Next キュー (Issue #68 / #110)。NEXT_QUEUE_LENGTH 個の
  // ピース配列。旧形式の数値要素は 1 セルピースへ移行する。
  if (!Array.isArray(nextBlocks) || nextBlocks.length !== NEXT_QUEUE_LENGTH)
    return null
  const validatedNextBlocks: QueuedPiece[] = []
  for (const v of nextBlocks) {
    const piece = validateQueuedPiece(v)
    if (piece === null) return null
    validatedNextBlocks.push(piece)
  }

  // fallingBlock: null または妥当な FallingBlock。
  let validatedFalling: FallingBlock | null = null
  if (fallingBlock !== null) {
    if (typeof fallingBlock !== 'object') return null
    const fb = fallingBlock as Record<string, unknown>
    if (!isBlockValue(fb.value)) return null
    // col: 整数かつ 0..cols-1。
    if (
      !Number.isInteger(fb.col) ||
      (fb.col as number) < 0 ||
      (fb.col as number) >= colsN
    ) {
      return null
    }
    // row: 有限の数 (浮力で浮動小数になりうる) かつ妥当範囲。
    // 下限は最も背の高いピースのスポーン時アンカー行 (MIN_FALLING_ROW)。
    if (
      typeof fb.row !== 'number' ||
      !Number.isFinite(fb.row) ||
      fb.row < MIN_FALLING_ROW ||
      fb.row >= rowsN
    ) {
      return null
    }
    // velocity: 有限の数。
    if (typeof fb.velocity !== 'number' || !Number.isFinite(fb.velocity)) {
      return null
    }
    // cells (Issue #110): 任意項目。無い場合 (旧形式) はアンカーセルのみの
    // 1 セルピースとして解釈される (fallingCells の防御) ため、往復同一性を
    // 保つようフィールド自体は持たせない。ある場合は検証し、アンカー
    // セルの値を `value` の正とする。
    let cells: PieceCell[] | undefined
    if (fb.cells !== undefined) {
      const validatedCells = validatePieceCells(fb.cells)
      if (validatedCells === null) return null
      cells = validatedCells
    }
    // 全セルの絶対位置も検証する (PR #127 レビュー)。col とオフセットを
    // 個別に見るだけでは、col 0 + dCol -2 のような「壁の外にセルを持つ
    // ピース」が通り、着地計算 (findLandingRow) が null を返し続けて
    // 二度と着地できないソフトロック局面を復元できてしまう。行も
    // アンカー行と同じ範囲 (MIN_FALLING_ROW 以上 rows 未満) で各セルを
    // 見る: スポーン行は SPAWN_ROW - maxDRow で、回転後の最上セルでも
    // MIN_FALLING_ROW を下回らず、最下セルは着地行の制約で rows 未満に
    // 収まるため、正規の局面は全てこの範囲に入る。
    const effectiveCells: readonly PieceCell[] = cells ?? [
      { value: fb.value, dCol: 0, dRow: 0 },
    ]
    for (const cell of effectiveCells) {
      const absCol = (fb.col as number) + cell.dCol
      if (absCol < 0 || absCol >= colsN) return null
      const absRow = (fb.row as number) + cell.dRow
      if (absRow < MIN_FALLING_ROW || absRow >= rowsN) return null
    }
    validatedFalling = {
      value: cells
        ? cells.find(c => c.dCol === 0 && c.dRow === 0)!.value
        : fb.value,
      col: fb.col as number,
      row: fb.row,
      velocity: fb.velocity,
      ...(cells ? { cells } : {}),
    }
  }

  // はみ出しセル (Issue #71 / #110): 任意項目。無いなら「はみ出し無し」。
  // 現行形式は `overflowCells` 配列 (各要素は value / col 0..cols-1 /
  // row -1 以下の整数、(col, row) の重複なし)。旧形式の単一
  // `overflowBlock` オブジェクトは row -1 のはみ出しセル 1 個へ移行する。
  // 検証に通った場合のみ復元結果に含める (無い状態の往復同一性を保つため、
  // 空のときはフィールド自体を持たせない)。
  // 優先順位 (PR #127 レビュー): overflowCells と overflowBlock の両方を
  // 持つペイロードでは overflowCells が勝ち、overflowBlock は無視される
  // (下の else if に落ちない)。正規の v2 セーブは overflowCells を
  // 持ちえないため、else if に来るのは v2 の overflowBlock 単独のとき
  // だけであり、混在は手作りペイロードでしか起きない (テスト CDC-15
  // で固定)。
  const validatedOverflow: OverflowCell[] = []
  if (overflowCells !== undefined && overflowCells !== null) {
    if (!Array.isArray(overflowCells)) return null
    // 件数の上限 (PR #127 レビュー): はみ出しは重力で自列に詰め直される
    // ため、正規の局面では 1 列あたり盤面の行数を超えることはなく、
    // 全体でも cols * rows 個が上限になる。無制限に受理すると、後段の
    // findClearablePositions が最深のはみ出し行から走査を始めて
    // 異常な件数・行で凍結しうる (下の row 下限と対の防御)。
    if (overflowCells.length > colsN * rowsN) return null
    const seen = new Set<string>()
    for (const entry of overflowCells) {
      if (entry === null || typeof entry !== 'object') return null
      const oc = entry as Record<string, unknown>
      if (!isBlockValue(oc.value)) return null
      if (
        !Number.isInteger(oc.col) ||
        (oc.col as number) < 0 ||
        (oc.col as number) >= colsN
      ) {
        return null
      }
      // row の下限 (PR #127 レビュー): 正規のはみ出し行は -rows 以上
      // (1 列に積めるのは盤面行数までで、重力の詰め直しでもそれ以下には
      // ならない)。row = -1e8 のようなペイロードを受理すると
      // findClearablePositions がその行から rows まで走査して凍結する
      // ため、盤面に結びついた下限で弾く。
      if (
        !Number.isInteger(oc.row) ||
        (oc.row as number) > -1 ||
        (oc.row as number) < -rowsN
      ) {
        return null
      }
      const key = `${oc.col},${oc.row}`
      if (seen.has(key)) return null
      seen.add(key)
      // お邪魔由来マーク (Issue #159): 任意項目。ある場合は boolean で
      // なければ棄却し、true のときだけ復元結果に含める (false は
      // 「マーク無し」と同一視して往復同一性を保つ)。
      if (oc.garbage !== undefined && typeof oc.garbage !== 'boolean') {
        return null
      }
      validatedOverflow.push({
        value: oc.value,
        col: oc.col as number,
        row: oc.row as number,
        ...(oc.garbage === true ? { garbage: true } : {}),
      })
    }
  } else if (overflowBlock !== undefined && overflowBlock !== null) {
    if (typeof overflowBlock !== 'object') return null
    const ob = overflowBlock as Record<string, unknown>
    if (!isBlockValue(ob.value)) return null
    if (
      !Number.isInteger(ob.col) ||
      (ob.col as number) < 0 ||
      (ob.col as number) >= colsN
    ) {
      return null
    }
    validatedOverflow.push({
      value: ob.value,
      col: ob.col as number,
      row: -1,
    })
  }

  // 保留中のお邪魔 (Issue #145): 任意項目。無い場合は「保留なし」。
  // ある場合は BlockValue の配列でなければならない (値の並びが回転検証の
  // 占有位置を決めるため、不正な要素は全体を棄却する)。明示的な null は
  // ラン設定フィールドと同じく「無い」とは扱わず不正値として棄却する。
  // 件数の上限は overflowCells と同じく cols * rows (それを超える保留は
  // 正規の局面ではありえないため、全体を棄却する)。
  // 検証に通った場合のみ復元結果に含め、空のときはフィールド自体を
  // 持たせない (はみ出しと同じ往復同一性の慣例)。
  const validatedPendingGarbage: BlockValue[] = []
  if (pendingGarbage !== undefined) {
    if (!Array.isArray(pendingGarbage)) return null
    if (pendingGarbage.length > colsN * rowsN) return null
    for (const v of pendingGarbage) {
      if (!isBlockValue(v)) return null
      validatedPendingGarbage.push(v)
    }
  }

  // お邪魔由来マーク (Issue #159): 任意項目。無い場合は「マーク無し」
  // (Issue #159 以前のセーブは全てこちら — 後方互換)。ある場合は盤面と
  // 同寸法 (rows × cols) の boolean 二次元配列でなければ棄却する。
  // 復元結果には true が 1 つでもある場合のみ含める (全 false の
  // グリッドは「マーク無し」と同一視し、往復同一性を保つ)。
  // 空セル (board が null) への true マークは意味的に矛盾するため棄却
  // する (PR #167 レビュー nit): マークは実在するセルの属性であり、
  // 対応するセルが無いマークは「マーク無し」と等価な表現ではない。
  // 正規化 (落として受理) するのは全 false グリッドや
  // OverflowCell.garbage: false のような等価な別表現だけであり、
  // 寸法不整合・型違い・はみ出しの重複など他の意味的不整合と同じく、
  // 矛盾したマークはセーブ全体を棄却する。
  let validatedGarbage: boolean[][] | null = null
  if (garbageCells !== undefined && garbageCells !== null) {
    if (!Array.isArray(garbageCells) || garbageCells.length !== rowsN) {
      return null
    }
    validatedGarbage = []
    let anyGarbage = false
    for (let r = 0; r < rowsN; r++) {
      const grow = garbageCells[r]
      if (!Array.isArray(grow) || grow.length !== colsN) return null
      const validatedGrow: boolean[] = []
      for (let c = 0; c < colsN; c++) {
        if (typeof grow[c] !== 'boolean') return null
        if (grow[c]) {
          if (validatedBoard[r][c] === null) return null
          anyGarbage = true
        }
        validatedGrow.push(grow[c])
      }
      validatedGarbage.push(validatedGrow)
    }
    if (!anyGarbage) validatedGarbage = null
  }

  // score / chainCount: 非負の有限数。
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0)
    return null
  if (
    typeof chainCount !== 'number' ||
    !Number.isFinite(chainCount) ||
    chainCount < 0
  ) {
    return null
  }

  // status: GameStatus のいずれか。
  if (
    typeof status !== 'string' ||
    !VALID_STATUSES.includes(status as GameStatus)
  ) {
    return null
  }

  // ラン設定 (Issue #108): mode / difficulty / elapsedMs は任意項目。
  // 無い場合はフィールド自体を持たせない (往復同一性を保つ)。ある場合は
  // 妥当な値でなければ全体を棄却する (不正なモードのまま復元すると
  // 終了条件が変わってしまうため)。なお明示的な null は「無い」とは
  // 扱わず不正値として棄却する — null を「無し」として受け入れるのは
  // はみ出し系フィールド (overflowCells / 旧 overflowBlock) のみであり、
  // ラン設定 3 フィールドとは方針が異なる (TD108-SER-02 で固定)。
  const VALID_MODES: readonly GameMode[] = ['timeAttack', 'scoreAttack']
  const VALID_DIFFICULTIES: readonly GameDifficulty[] = [
    'easy',
    'normal',
    'hard',
  ]
  // Issue #148: 旧 `'puzzle'` は検証では受理し、下の復元時に
  // `'timeAttack'` へ読み替える (移行読み込み)。それ以外の不正値は
  // 従来通り全体を棄却する。
  if (
    mode !== undefined &&
    mode !== 'puzzle' &&
    (typeof mode !== 'string' || !VALID_MODES.includes(mode as GameMode))
  ) {
    return null
  }
  if (
    difficulty !== undefined &&
    (typeof difficulty !== 'string' ||
      !VALID_DIFFICULTIES.includes(difficulty as GameDifficulty))
  ) {
    return null
  }
  if (
    elapsedMs !== undefined &&
    (typeof elapsedMs !== 'number' ||
      !Number.isFinite(elapsedMs) ||
      elapsedMs < 0)
  ) {
    return null
  }
  // 使用手数 (Issue #176): 任意項目。無い場合はフィールド自体を
  // 持たせない (往復同一性)。ある場合は非負の整数でなければ棄却する
  // (手数はロック回数であり、小数・負値は局面としてありえない)。
  // 明示的な null は elapsedMs 等のラン設定と同じく不正値として棄却する。
  if (
    moves !== undefined &&
    (typeof moves !== 'number' || !Number.isInteger(moves) || moves < 0)
  ) {
    return null
  }
  // 干ばつカウンタ (Issue #360): 任意項目。moves と同じ扱いで、無い
  // 場合はフィールド自体を持たせない (往復同一性)。ある場合は非負の
  // 整数でなければ棄却する (カウンタは消去数の累積であり、小数・
  // 負値は局面としてありえない)。明示的な null も moves と同じく
  // 不正値として棄却する。
  if (
    clearsSinceSeven !== undefined &&
    (typeof clearsSinceSeven !== 'number' ||
      !Number.isInteger(clearsSinceSeven) ||
      clearsSinceSeven < 0)
  ) {
    return null
  }

  const restored: GameState = {
    cols: colsN,
    rows: rowsN,
    board: validatedBoard,
    fallingBlock: validatedFalling,
    nextBlocks: validatedNextBlocks,
    score,
    chainCount,
    status: status as GameStatus,
  }
  if (validatedOverflow.length > 0) restored.overflowCells = validatedOverflow
  if (validatedPendingGarbage.length > 0) {
    restored.pendingGarbage = validatedPendingGarbage
  }
  if (validatedGarbage !== null) restored.garbageCells = validatedGarbage
  if (mode !== undefined) {
    // Issue #148 移行: 旧 'puzzle' セーブは timeAttack として復元する。
    restored.mode = mode === 'puzzle' ? 'timeAttack' : (mode as GameMode)
  }
  if (difficulty !== undefined) {
    restored.difficulty = difficulty as GameDifficulty
  }
  if (elapsedMs !== undefined) restored.elapsedMs = elapsedMs as number
  if (moves !== undefined) restored.moves = moves as number
  if (clearsSinceSeven !== undefined) {
    restored.clearsSinceSeven = clearsSinceSeven as number
  }
  return restored
}
