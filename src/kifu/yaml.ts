/**
 * 棋譜 YAML のシリアライズ / パース (Issue #168)。
 *
 * YAML ライブラリには依存せず、棋譜形式 v1 の固定スキーマに必要な
 * ブロックスタイル YAML の最小サブセットだけを手実装する:
 *
 * - マップ: `key: value` / `key:` + インデントされたブロック
 * - リスト: `- value` / `- key: value` (マップの先頭キーを同行に書く)
 * - インライン配列: `[1, 2]` / `[[1, 0, 0], [2, 1, 0]]` / `[]`
 * - スカラー: 整数 / `true` / `false` / `null` / ダブルクォート文字列 /
 *   素の文字列 (英数字と `_-.` のみ)
 *
 * アンカー・エイリアス・フロー マップ・複数行文字列等は扱わない。
 * パーサは構造・型・バージョンを検証し、不正な入力では必ず
 * {@link KifuParseError} を throw する (部分的に受理したり
 * ハングしたりしない)。
 */
import type {
  BlockValue,
  GameDifficulty,
  GameMode,
  PieceShape,
} from '../types/GameState'
import {
  KIFU_FORMAT,
  KIFU_VERSION,
  type KifuCellTriple,
  type KifuGarbagePlacement,
  type KifuMove,
  type KifuPiece,
  type KifuRecord,
  type KifuResultKind,
} from './types'

/** 棋譜 YAML のパース / 検証失敗を表す専用エラー。 */
export class KifuParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KifuParseError'
  }
}

function fail(message: string): never {
  throw new KifuParseError(message)
}

// ----------------------------------------------------------------------
// エミッタ
// ----------------------------------------------------------------------

function inlineNumberArray(values: readonly number[]): string {
  return `[${values.join(', ')}]`
}

function inlineCells(cells: readonly KifuCellTriple[]): string {
  return `[${cells.map(c => `[${c[0]}, ${c[1]}, ${c[2]}]`).join(', ')}]`
}

function inlineGarbageDropped(
  attempts: readonly (readonly KifuGarbagePlacement[])[]
): string {
  const inner = attempts
    .map(attempt => `[${attempt.map(p => `[${p[0]}, ${p[1]}]`).join(', ')}]`)
    .join(', ')
  return `[${inner}]`
}

function quote(s: string): string {
  return JSON.stringify(s)
}

/**
 * 棋譜レコードを YAML 文字列へシリアライズする (正典形式)。
 * 出力は {@link parseKifuYaml} でそのまま読み戻せる。
 */
export function serializeKifuYaml(record: KifuRecord): string {
  const out: string[] = []
  out.push(`format: ${record.format}`)
  out.push(`version: ${record.version}`)
  out.push(`playedAt: ${quote(record.playedAt)}`)
  out.push(`mode: ${record.mode}`)
  out.push(`difficulty: ${record.difficulty}`)
  out.push(`versus: ${record.versus}`)
  out.push(`cols: ${record.cols}`)
  out.push(`rows: ${record.rows}`)

  const emitBoards = (label: string, boards: readonly string[][]): void => {
    out.push(`${label}:`)
    boards.forEach((board, player) => {
      out.push(`  - player: ${player}`)
      out.push(`    board:`)
      for (const row of board) out.push(`      - ${quote(row)}`)
    })
  }
  emitBoards('initialBoards', record.initialBoards)

  out.push('pieces:')
  record.pieces.forEach((list, player) => {
    out.push(`  - player: ${player}`)
    if (list.length === 0) {
      out.push('    list: []')
      return
    }
    out.push('    list:')
    for (const piece of list) {
      out.push(`      - shape: ${piece.shape}`)
      out.push(`        cells: ${inlineCells(piece.cells)}`)
    }
  })

  if (record.moves.length === 0) {
    out.push('moves: []')
  } else {
    out.push('moves:')
    for (const m of record.moves) {
      out.push(`  - player: ${m.player}`)
      out.push(`    piece: ${m.piece}`)
      out.push(`    col: ${m.col}`)
      out.push(`    row: ${m.row}`)
      out.push(`    cells: ${inlineCells(m.cells)}`)
      out.push(`    cleared: ${m.cleared}`)
      out.push(`    chains: ${m.chains}`)
      out.push(`    score: ${m.score}`)
      out.push(`    garbageSent: ${m.garbageSent}`)
      out.push(`    garbageDropped: ${inlineGarbageDropped(m.garbageDropped)}`)
    }
  }

  out.push('result:')
  out.push(`  kind: ${record.result.kind}`)
  out.push(
    `  winner: ${record.result.winner === null ? 'null' : record.result.winner}`
  )
  out.push(`  scores: ${inlineNumberArray(record.result.scores)}`)
  out.push(`  elapsedMs: ${record.result.elapsedMs}`)

  emitBoards('finalBoards', record.finalBoards)
  return out.join('\n') + '\n'
}

// ----------------------------------------------------------------------
// サブセットパーサ (汎用部)
// ----------------------------------------------------------------------

interface Line {
  indent: number
  text: string
}

function toLines(text: string): Line[] {
  const lines: Line[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') continue
    const indent = raw.length - raw.trimStart().length
    if (raw.slice(0, indent).includes('\t'))
      fail('tab indentation is not allowed')
    lines.push({ indent, text: raw.trim() })
  }
  return lines
}

/**
 * インライン配列の最大ネスト深さ。これを超える入力は
 * {@link KifuParseError} で拒否する (深さ無制限の再帰で
 * RangeError (スタック溢れ) を漏らさないため)。棋譜で実際に
 * 現れるのは cells の 2 段までで、余裕を持たせた上限。
 */
const MAX_INLINE_DEPTH = 32

/** インライン値 ([...] / スカラー) をパースする。 */
function parseInline(text: string, depth = 0): unknown {
  if (depth > MAX_INLINE_DEPTH) fail('inline array nesting too deep')
  const t = text.trim()
  if (t.startsWith('[')) {
    if (!t.endsWith(']')) fail(`malformed inline array: ${text}`)
    const inner = t.slice(1, -1).trim()
    if (inner === '') return []
    const parts: string[] = []
    let bracketDepth = 0
    let inString = false
    let start = 0
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i]
      if (inString) {
        if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '[') bracketDepth++
      else if (ch === ']') bracketDepth--
      else if (ch === ',' && bracketDepth === 0) {
        parts.push(inner.slice(start, i))
        start = i + 1
      }
    }
    parts.push(inner.slice(start))
    return parts.map(p => parseInline(p, depth + 1))
  }
  if (t.startsWith('"')) {
    try {
      const v: unknown = JSON.parse(t)
      if (typeof v !== 'string') fail(`malformed string: ${text}`)
      return v
    } catch (e) {
      if (e instanceof KifuParseError) throw e
      fail(`malformed string: ${text}`)
    }
  }
  if (t === 'null') return null
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^-?\d+$/.test(t)) return parseInt(t, 10)
  if (/^[A-Za-z0-9_.-]+$/.test(t)) return t
  fail(`unsupported scalar: ${text}`)
}

/**
 * ブロック構造の最大ネスト深さ。parseInline と同じく、行数に比例して
 * 深くなる再帰で RangeError を漏らさないための上限 (棋譜で実際に
 * 現れるのは 4 段程度)。
 */
const MAX_BLOCK_DEPTH = 32

class BlockParser {
  private pos = 0
  constructor(private readonly lines: Line[]) {}

  parseDocument(): unknown {
    if (this.lines.length === 0) fail('empty document')
    const value = this.parseBlock(this.lines[0].indent, 0)
    if (this.pos < this.lines.length) {
      fail(`unexpected content at line: ${this.lines[this.pos].text}`)
    }
    return value
  }

  private parseBlock(indent: number, depth: number): unknown {
    if (depth > MAX_BLOCK_DEPTH) fail('block nesting too deep')
    const first = this.lines[this.pos]
    if (!first || first.indent !== indent) fail('invalid indentation')
    if (first.text.startsWith('- ') || first.text === '-') {
      return this.parseList(indent, depth)
    }
    return this.parseMap(indent, depth)
  }

  private parseList(indent: number, depth: number): unknown[] {
    const list: unknown[] = []
    while (this.pos < this.lines.length) {
      const line = this.lines[this.pos]
      if (line.indent !== indent || !line.text.startsWith('-')) break
      const rest = line.text.slice(1).trim()
      if (rest === '') {
        this.pos++
        const next = this.lines[this.pos]
        if (!next || next.indent <= indent) fail('empty list item')
        list.push(this.parseBlock(next.indent, depth + 1))
      } else if (/^[A-Za-z][A-Za-z0-9]*:/.test(rest)) {
        // `- key: value` 形式: この行を仮想的にインデント +2 のマップ行
        // として扱い、後続の同レベル行と合わせてマップとして読む。
        this.lines[this.pos] = { indent: indent + 2, text: rest }
        list.push(this.parseMap(indent + 2, depth + 1))
      } else {
        list.push(parseInline(rest))
        this.pos++
      }
    }
    return list
  }

  private parseMap(indent: number, depth: number): Record<string, unknown> {
    const map: Record<string, unknown> = {}
    while (this.pos < this.lines.length) {
      const line = this.lines[this.pos]
      if (line.indent !== indent || line.text.startsWith('-')) break
      const m = /^([A-Za-z][A-Za-z0-9]*):(?:\s+(.*))?$/.exec(line.text)
      if (!m) fail(`malformed mapping line: ${line.text}`)
      const key = m[1]
      // `key in map` はプロトタイプ継承で 'constructor' 等の初出キーを
      // 重複と誤認するため、own プロパティで判定する (未知キーの
      // accept-and-drop 契約を守る)。
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        fail(`duplicate key: ${key}`)
      }
      const rest = m[2]
      this.pos++
      if (rest === undefined || rest === '') {
        const next = this.lines[this.pos]
        if (!next || next.indent <= indent)
          fail(`missing value for key: ${key}`)
        map[key] = this.parseBlock(next.indent, depth + 1)
      } else {
        map[key] = parseInline(rest)
      }
    }
    return map
  }
}

// ----------------------------------------------------------------------
// スキーマ検証
// ----------------------------------------------------------------------

function asRecord(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    fail(`${what} must be a mapping`)
  }
  return v as Record<string, unknown>
}

function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) fail(`${what} must be a list`)
  return v
}

function asInt(v: unknown, what: string, min?: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    fail(`${what} must be an integer`)
  }
  if (min !== undefined && v < min) fail(`${what} must be >= ${min}`)
  return v
}

function asString(v: unknown, what: string): string {
  if (typeof v !== 'string') fail(`${what} must be a string`)
  return v
}

function asBool(v: unknown, what: string): boolean {
  if (typeof v !== 'boolean') fail(`${what} must be a boolean`)
  return v
}

const GAME_MODES: readonly GameMode[] = ['timeAttack', 'scoreAttack']
/**
 * 廃止された旧モード名 (Issue #148)。セーブ codec と同じ方針で、
 * 形式バージョンは上げず、読み込み時に `'timeAttack'` へ移行する
 * (Issue #148 以前に書かれた棋譜もそのまま読み・再生できる)。
 */
const LEGACY_PUZZLE_MODE = 'puzzle'
const DIFFICULTIES: readonly GameDifficulty[] = ['easy', 'normal', 'hard']
const PIECE_SHAPES: readonly PieceShape[] = [
  'single',
  'domino',
  'l',
  'j',
  'straight',
]
const RESULT_KINDS: readonly KifuResultKind[] = [
  'gameover',
  'win',
  'lose',
  'timeAttack',
]

function parseCells(v: unknown, what: string): KifuCellTriple[] {
  return asArray(v, what).map((triple, i) => {
    const t = asArray(triple, `${what}[${i}]`)
    if (t.length !== 3) fail(`${what}[${i}] must have exactly 3 elements`)
    const value = asInt(t[0], `${what}[${i}][0]`, 1)
    if (value > 7) fail(`${what}[${i}][0] must be <= 7`)
    return [
      value as BlockValue,
      asInt(t[1], `${what}[${i}][1]`),
      asInt(t[2], `${what}[${i}][2]`),
    ] as const
  })
}

function parseBoards(
  v: unknown,
  what: string,
  playerCount: number,
  cols: number,
  minRows: number
): string[][] {
  const entries = asArray(v, what)
  if (entries.length !== playerCount) {
    fail(`${what} must have ${playerCount} entries`)
  }
  return entries.map((entry, i) => {
    const rec = asRecord(entry, `${what}[${i}]`)
    if (asInt(rec.player, `${what}[${i}].player`, 0) !== i) {
      fail(`${what}[${i}].player must be ${i}`)
    }
    const board = asArray(rec.board, `${what}[${i}].board`).map((row, r) =>
      asString(row, `${what}[${i}].board[${r}]`)
    )
    if (board.length < minRows) {
      fail(`${what}[${i}].board must have at least ${minRows} rows`)
    }
    for (const row of board) {
      if (row.length !== cols || !/^[.1-7]+$/.test(row)) {
        fail(`${what}[${i}].board has an invalid row: ${row}`)
      }
    }
    return board
  })
}

/**
 * 棋譜 YAML 文字列をパースして検証済みの {@link KifuRecord} を返す。
 * 不正な入力では {@link KifuParseError} を throw する。
 */
export function parseKifuYaml(text: string): KifuRecord {
  const doc = asRecord(new BlockParser(toLines(text)).parseDocument(), 'root')

  if (doc.format !== KIFU_FORMAT) fail(`format must be ${KIFU_FORMAT}`)
  if (doc.version !== KIFU_VERSION) {
    fail(`unsupported version: ${String(doc.version)}`)
  }
  const rawMode = asString(doc.mode, 'mode')
  // Issue #148 移行: 旧 'puzzle' 棋譜は timeAttack として読み替える。
  const mode = (
    rawMode === LEGACY_PUZZLE_MODE ? 'timeAttack' : rawMode
  ) as GameMode
  if (!GAME_MODES.includes(mode)) fail(`invalid mode: ${rawMode}`)
  const difficulty = asString(doc.difficulty, 'difficulty') as GameDifficulty
  if (!DIFFICULTIES.includes(difficulty)) {
    fail(`invalid difficulty: ${difficulty}`)
  }
  const versus = asBool(doc.versus, 'versus')
  const playerCount = versus ? 2 : 1
  const cols = asInt(doc.cols, 'cols', 1)
  const rows = asInt(doc.rows, 'rows', 1)
  const playedAt = asString(doc.playedAt, 'playedAt')
  // レコーダが実際に書く ISO 8601 UTC 形式 (Date#toISOString 相当:
  // ミリ秒付き・Z 終端) だけを受理する。'2026-12-12' のような緩い
  // 形式は Date.parse では通るが、ファイル名生成 (download.ts) が
  // 完全な桁レイアウトを前提とするため、ここで弾く。
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(playedAt) ||
    Number.isNaN(Date.parse(playedAt))
  ) {
    fail('playedAt must be an ISO 8601 UTC timestamp')
  }

  const initialBoards = parseBoards(
    doc.initialBoards,
    'initialBoards',
    playerCount,
    cols,
    rows
  )

  const pieces: KifuPiece[][] = asArray(doc.pieces, 'pieces').map(
    (entry, i) => {
      const rec = asRecord(entry, `pieces[${i}]`)
      if (asInt(rec.player, `pieces[${i}].player`, 0) !== i) {
        fail(`pieces[${i}].player must be ${i}`)
      }
      return asArray(rec.list, `pieces[${i}].list`).map((p, j) => {
        const pr = asRecord(p, `pieces[${i}].list[${j}]`)
        const shape = asString(
          pr.shape,
          `pieces[${i}].list[${j}].shape`
        ) as PieceShape
        if (!PIECE_SHAPES.includes(shape)) fail(`invalid shape: ${shape}`)
        const cells = parseCells(pr.cells, `pieces[${i}].list[${j}].cells`)
        if (cells.length === 0) fail('piece cells must not be empty')
        return { shape, cells }
      })
    }
  )
  if (pieces.length !== playerCount) {
    fail(`pieces must have ${playerCount} entries`)
  }

  const moves: KifuMove[] = asArray(doc.moves, 'moves').map((m, i) => {
    const rec = asRecord(m, `moves[${i}]`)
    const player = asInt(rec.player, `moves[${i}].player`, 0)
    if (player >= playerCount) fail(`moves[${i}].player out of range`)
    const piece = asInt(rec.piece, `moves[${i}].piece`, 0)
    if (piece >= pieces[player].length) {
      fail(`moves[${i}].piece out of range`)
    }
    // garbageDropped は他の着手フィールドと同様に必須 (レコーダ /
    // エミッタは常時書き出す。シングルでも空配列で書かれる)。
    // 形は settle 試行ごとの [値, 列] ペアのリスト。値はお邪魔の
    // 範囲 (1〜6)、列は盤面内 (0 <= col < cols) を検証する。
    const garbageDropped: KifuGarbagePlacement[][] = asArray(
      rec.garbageDropped,
      `moves[${i}].garbageDropped`
    ).map((attemptRaw, a) => {
      const attempt = asArray(attemptRaw, `moves[${i}].garbageDropped[${a}]`)
      return attempt.map((pairRaw, j) => {
        const pair = asArray(pairRaw, `moves[${i}].garbageDropped[${a}][${j}]`)
        if (pair.length !== 2) {
          fail(
            `moves[${i}].garbageDropped[${a}][${j}] must be a [value, col] pair`
          )
        }
        const gv = asInt(
          pair[0],
          `moves[${i}].garbageDropped[${a}][${j}][0]`,
          1
        )
        if (gv > 6) fail('garbage values must be <= 6')
        const col = asInt(
          pair[1],
          `moves[${i}].garbageDropped[${a}][${j}][1]`,
          0
        )
        if (col >= cols) {
          fail(`moves[${i}].garbageDropped[${a}][${j}][1] must be < cols`)
        }
        return [gv as BlockValue, col] as KifuGarbagePlacement
      })
    })
    return {
      player,
      piece,
      col: asInt(rec.col, `moves[${i}].col`),
      row: asInt(rec.row, `moves[${i}].row`),
      cells: parseCells(rec.cells, `moves[${i}].cells`),
      cleared: asInt(rec.cleared, `moves[${i}].cleared`, 0),
      chains: asInt(rec.chains, `moves[${i}].chains`, 0),
      score: asInt(rec.score, `moves[${i}].score`, 0),
      garbageSent: asInt(rec.garbageSent, `moves[${i}].garbageSent`, 0),
      garbageDropped,
    }
  })

  const resultRec = asRecord(doc.result, 'result')
  const kind = asString(resultRec.kind, 'result.kind') as KifuResultKind
  if (!RESULT_KINDS.includes(kind)) fail(`invalid result kind: ${kind}`)
  const winnerRaw = resultRec.winner
  const winner =
    winnerRaw === null ? null : asInt(winnerRaw, 'result.winner', 0)
  if (winner !== null && winner >= playerCount) {
    fail('result.winner out of range')
  }
  const scores = asArray(resultRec.scores, 'result.scores').map((s, i) =>
    asInt(s, `result.scores[${i}]`, 0)
  )
  if (scores.length !== playerCount) {
    fail(`result.scores must have ${playerCount} entries`)
  }

  const finalBoards = parseBoards(
    doc.finalBoards,
    'finalBoards',
    playerCount,
    cols,
    rows
  )

  return {
    format: KIFU_FORMAT,
    version: KIFU_VERSION,
    playedAt,
    mode,
    difficulty,
    versus,
    cols,
    rows,
    initialBoards,
    pieces,
    moves,
    result: {
      kind,
      winner,
      scores,
      elapsedMs: asInt(resultRec.elapsedMs, 'result.elapsedMs', 0),
    },
    finalBoards,
  }
}
