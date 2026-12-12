/**
 * 棋譜レコーダ (Issue #168)。
 *
 * 実プレイの観測イベント (スポーン / ロック / 連鎖 / お邪魔) を集めて
 * {@link KifuRecord} を組み立てる純粋クラス。ゲーム本体には一切干渉
 * しない: 乱数は使わず、値はすべて「ゲームが既に決めた結果」を
 * 観測して記録するだけである。
 *
 * 着手の確定タイミング: 1 手はロックで始まり、次のピースのスポーン
 * (その手の連鎖・お邪魔落下が全て終わった後にしか起きない) か
 * 対戦終了で確定する。確定時に、その時点の累計スコアとの差分を
 * その手のスコアとして記録する。
 */
import type {
  BlockValue,
  GameDifficulty,
  GameMode,
  PieceCell,
  PieceShape,
  QueuedPiece,
} from '../types/GameState'
import { SHAPE_CELL_OFFSETS } from '../game/piece'
import {
  KIFU_FORMAT,
  KIFU_VERSION,
  type KifuCellTriple,
  type KifuMove,
  type KifuPiece,
  type KifuRecord,
  type KifuResult,
} from './types'

/** ピースのセル集合を棋譜のタプル形式へ変換する。 */
export function cellsToTriples(
  cells: readonly PieceCell[]
): KifuCellTriple[] {
  return cells.map(
    c => [c.value, c.dCol, c.dRow] as const
  ) as KifuCellTriple[]
}

/**
 * スポーン時のセル配置 (正規形) から形状を推定する。
 *
 * 落下ブロック (`FallingBlock`) は形状名を持たないため、スポーン時の
 * オフセット集合を `SHAPE_CELL_OFFSETS` と照合して復元する。照合でき
 * ない手構築ピースは `single` に倒す (形状は情報用途であり、再生は
 * セル配置そのものを使うため再生結果には影響しない)。
 */
export function inferPieceShape(cells: readonly PieceCell[]): PieceShape {
  const key = (list: readonly { dCol: number; dRow: number }[]): string =>
    list
      .map(c => `${c.dCol},${c.dRow}`)
      .sort()
      .join('|')
  const target = key(cells)
  for (const shape of Object.keys(SHAPE_CELL_OFFSETS) as PieceShape[]) {
    if (key(SHAPE_CELL_OFFSETS[shape]) === target) return shape
  }
  return 'single'
}

/** `QueuedPiece` を棋譜のピース表現へ変換する。 */
export function queuedPieceToKifu(piece: QueuedPiece): KifuPiece {
  return { shape: piece.shape, cells: cellsToTriples(piece.cells) }
}

/** 対戦開始時のヘッダ情報。 */
export interface KifuGameHeader {
  mode: GameMode
  difficulty: GameDifficulty
  versus: boolean
  cols: number
  rows: number
  initialBoards: string[][]
  /** 対戦日時 (ISO 8601)。省略時は現在時刻。 */
  playedAt?: string
}

/** 確定前の着手 (ロック済み・連鎖観測中)。 */
interface PendingMove {
  pieceIndex: number
  col: number
  cells: KifuCellTriple[]
  cleared: number
  chains: number
  scoreBefore: number
  garbageSent: number
  garbageDropped: BlockValue[]
}

export class KifuRecorder {
  private header: KifuGameHeader | null = null
  private pieces: KifuPiece[][] = []
  private moves: KifuMove[] = []
  private currentPieceIndex: number[] = []
  private pending: (PendingMove | null)[] = []
  private finished: KifuRecord | null = null

  /** 記録中かどうか (startGame 済みで finish 前)。 */
  get isRecording(): boolean {
    return this.header !== null && this.finished === null
  }

  /** 対戦開始。初期盤面はこの時点の局面から呼び出し側がエンコードして渡す。 */
  startGame(header: KifuGameHeader): void {
    const playerCount = header.versus ? 2 : 1
    this.header = { ...header, initialBoards: header.initialBoards.map(b => [...b]) }
    this.pieces = Array.from({ length: playerCount }, () => [])
    this.moves = []
    this.currentPieceIndex = Array.from({ length: playerCount }, () => -1)
    this.pending = Array.from({ length: playerCount }, () => null)
    this.finished = null
  }

  /** ピースのスポーンを記録する (そのプレイヤーの次の着手の対象になる)。 */
  recordSpawn(player: number, piece: KifuPiece): void {
    if (!this.isRecording) return
    const list = this.pieces[player]
    if (!list) return
    list.push({ shape: piece.shape, cells: piece.cells.map(c => [...c] as unknown as KifuCellTriple) })
    this.currentPieceIndex[player] = list.length - 1
  }

  /**
   * ロックを記録し、その手の観測を開始する。
   * `scoreBefore` は連鎖開始前の累計スコア (呼び出し側が渡す)。
   */
  recordLock(
    player: number,
    col: number,
    cells: readonly PieceCell[],
    scoreBefore: number
  ): void {
    if (!this.isRecording) return
    // 前の手が未確定のままなら、その手はここまでの観測で確定させる
    // (通常はスポーン / 終了で確定済みのため到達しない防御経路)。
    this.closePending(player, scoreBefore)
    this.pending[player] = {
      pieceIndex: Math.max(0, this.currentPieceIndex[player] ?? 0),
      col,
      cells: cellsToTriples(cells),
      cleared: 0,
      chains: 0,
      scoreBefore,
      garbageSent: 0,
      garbageDropped: [],
    }
  }

  /** 連鎖 1 ステップの消去を観測する (お邪魔由来の連鎖も同じ手に集計)。 */
  recordChainStep(player: number, clearedCount: number, chainLevel: number): void {
    const p = this.pending[player]
    if (!p) return
    p.cleared += clearedCount
    if (chainLevel > p.chains) p.chains = chainLevel
  }

  /** 相手へ送ったお邪魔の個数を観測する。 */
  recordGarbageSent(player: number, count: number): void {
    const p = this.pending[player]
    if (!p || count <= 0) return
    p.garbageSent += count
  }

  /** 自分の盤面へ落ちたお邪魔の値を観測する (ターン境界)。 */
  recordGarbageDropped(player: number, values: readonly BlockValue[]): void {
    const p = this.pending[player]
    if (!p) return
    p.garbageDropped.push(...values)
  }

  /**
   * 観測中の手を確定する。`currentScore` はその時点の累計スコアで、
   * その手のスコアは `currentScore - ロック前のスコア` になる。
   * 観測中の手が無ければ何もしない。
   */
  closePending(player: number, currentScore: number): void {
    const p = this.pending[player]
    if (!p) return
    this.pending[player] = null
    this.moves.push({
      player,
      piece: p.pieceIndex,
      col: p.col,
      cells: p.cells,
      cleared: p.cleared,
      chains: p.chains,
      score: Math.max(0, currentScore - p.scoreBefore),
      garbageSent: p.garbageSent,
      garbageDropped: [...p.garbageDropped],
    })
  }

  /**
   * 対戦を終了し、棋譜レコードを返す。全プレイヤーの観測中の手は
   * `result.scores` を現在スコアとして確定する。
   */
  finish(result: KifuResult, finalBoards: string[][]): KifuRecord {
    if (this.finished) return this.finished
    const header = this.header
    if (!header) {
      throw new Error('KifuRecorder.finish called before startGame')
    }
    for (let player = 0; player < this.pieces.length; player++) {
      this.closePending(player, result.scores[player] ?? 0)
    }
    // 着手順の保証: 対戦では両プレイヤーの手が実時間順に push されるが、
    // closePending の遅延確定で順序が前後しうる。記録は観測順を正とし、
    // ここでは並べ替えしない (再生は記録順に適用するため)。
    this.finished = {
      format: KIFU_FORMAT,
      version: KIFU_VERSION,
      playedAt: header.playedAt ?? new Date().toISOString(),
      mode: header.mode,
      difficulty: header.difficulty,
      versus: header.versus,
      cols: header.cols,
      rows: header.rows,
      initialBoards: header.initialBoards,
      pieces: this.pieces,
      moves: this.moves,
      result: { ...result, scores: [...result.scores] },
      finalBoards: finalBoards.map(b => [...b]),
    }
    return this.finished
  }

  /** 終了済みレコード (未終了なら null)。 */
  get finishedRecord(): KifuRecord | null {
    return this.finished
  }
}
