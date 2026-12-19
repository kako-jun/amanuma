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
  GameDifficulty,
  GameMode,
  PieceCell,
  QueuedPiece,
} from '../types/GameState'
import { inferPieceShape } from '../game/piece'
import type { GarbagePlacement } from '../game/garbage'

export { inferPieceShape }
import {
  KIFU_FORMAT,
  KIFU_VERSION,
  type KifuCellTriple,
  type KifuGarbagePlacement,
  type KifuMove,
  type KifuPiece,
  type KifuRecord,
  type KifuResult,
} from './types'

/** ピースのセル集合を棋譜のタプル形式へ変換する。 */
export function cellsToTriples(cells: readonly PieceCell[]): KifuCellTriple[] {
  return cells.map(c => [c.value, c.dCol, c.dRow] as const) as KifuCellTriple[]
}

/** `QueuedPiece` を棋譜のピース表現へ変換する。 */
export function queuedPieceToKifu(piece: QueuedPiece): KifuPiece {
  return { shape: piece.shape, cells: cellsToTriples(piece.cells) }
}

/** 対戦開始時のヘッダ情報。 */
export interface KifuGameHeader {
  mode: GameMode
  difficulty: GameDifficulty
  battle: boolean
  cols: number
  rows: number
  initialBoards: string[][]
  /** 対戦日時 (ISO 8601)。省略時は現在時刻。 */
  playedAt?: string
}

/** 確定前の着手 (ロック済み・連鎖観測中)。 */
export interface PendingMove {
  pieceIndex: number
  col: number
  row: number
  cells: KifuCellTriple[]
  cleared: number
  chains: number
  scoreBefore: number
  garbageSent: number
  garbageDropped: KifuGarbagePlacement[][]
}

/**
 * レコーダの内部状態のスナップショット (Issue #372)。
 *
 * レジューム保存 (`src/persistence/resumeCodec.ts`) に載せるための
 * プレーンなデータ (関数・Set・循環を含まない)。棋譜ファイル形式
 * (version 1) とは無関係で、書き出される棋譜には一切現れない。
 * 検証 (構造・範囲) は resumeCodec 側が担う。
 */
export interface KifuRecorderSnapshot {
  header: KifuGameHeader | null
  pieces: KifuPiece[][]
  moves: KifuMove[]
  currentPieceIndex: number[]
  pending: (PendingMove | null)[]
  sealed: boolean[]
  finished: KifuRecord | null
}

/** 未開始レコーダのスナップショット (Issue #372)。 */
export function emptyKifuRecorderSnapshot(): KifuRecorderSnapshot {
  return {
    header: null,
    pieces: [],
    moves: [],
    currentPieceIndex: [],
    pending: [],
    sealed: [],
    finished: null,
  }
}

/** プレーンなデータの深いコピー (スナップショットの独立性のため)。 */
function deepClonePlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export class KifuRecorder {
  private header: KifuGameHeader | null = null
  private pieces: KifuPiece[][] = []
  private moves: KifuMove[] = []
  private currentPieceIndex: number[] = []
  private pending: (PendingMove | null)[] = []
  /**
   * 封緘済みプレイヤー (Issue #168 レビュー #3)。対戦の決着時に、記録の
   * 終端境界 (決着した連鎖シーケンスの静定時点) でプレイヤーごとに
   * 封緘する。以後の観測イベントはそのプレイヤーについては無視され、
   * 境界より後に始まった新しい手が記録へ混入しない。
   */
  private sealed: boolean[] = []
  private finished: KifuRecord | null = null

  /** 記録中かどうか (startGame 済みで finish 前)。 */
  get isRecording(): boolean {
    return this.header !== null && this.finished === null
  }

  /** 対戦開始。初期盤面はこの時点の局面から呼び出し側がエンコードして渡す。 */
  startGame(header: KifuGameHeader): void {
    const playerCount = header.battle ? 2 : 1
    this.header = {
      ...header,
      initialBoards: header.initialBoards.map(b => [...b]),
    }
    this.pieces = Array.from({ length: playerCount }, () => [])
    this.moves = []
    this.currentPieceIndex = Array.from({ length: playerCount }, () => -1)
    this.pending = Array.from({ length: playerCount }, () => null)
    this.sealed = Array.from({ length: playerCount }, () => false)
    this.finished = null
  }

  /** ピースのスポーンを記録する (そのプレイヤーの次の着手の対象になる)。 */
  recordSpawn(player: number, piece: KifuPiece): void {
    if (!this.isRecording || this.sealed[player]) return
    const list = this.pieces[player]
    if (!list) return
    list.push({
      shape: piece.shape,
      cells: piece.cells.map(c => [...c] as unknown as KifuCellTriple),
    })
    this.currentPieceIndex[player] = list.length - 1
  }

  /**
   * ロックを記録し、その手の観測を開始する。
   * `scoreBefore` は連鎖開始前の累計スコア (呼び出し側が渡す)。
   * `anchorRow` は固定に実際に使われたアンカー行 (ロックしたセルの
   * うちアンカーオフセット (0, 0) のセルの行)。
   *
   * ロックが no-op だった連鎖シーケンスについても、同じピースの
   * セル配置・列・試みたアンカー行で本メソッドを呼び、シーケンスの
   * 結果 (消去・スコア・お邪魔) を 1 手として記録する (docs/kifu.md)。
   */
  recordLock(
    player: number,
    col: number,
    anchorRow: number,
    cells: readonly PieceCell[],
    scoreBefore: number
  ): void {
    if (!this.isRecording || this.sealed[player]) return
    // 前の手が未確定のままなら、その手はここまでの観測で確定させる
    // (通常はスポーン / 終了で確定済みのため到達しない防御経路)。
    this.closePending(player, scoreBefore)
    this.pending[player] = {
      pieceIndex: Math.max(0, this.currentPieceIndex[player] ?? 0),
      col,
      row: anchorRow,
      cells: cellsToTriples(cells),
      cleared: 0,
      chains: 0,
      scoreBefore,
      garbageSent: 0,
      garbageDropped: [],
    }
  }

  /** 連鎖 1 ステップの消去を観測する (お邪魔由来の連鎖も同じ手に集計)。 */
  recordChainStep(
    player: number,
    clearedCount: number,
    chainLevel: number
  ): void {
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

  /**
   * 自分の盤面へ落ちたお邪魔を観測する (ターン境界)。
   *
   * settle 試行ごとに 1 回呼ばれ、その試行で配置された (値, 列) の
   * 並びを 1 試行分としてそのまま積む。試行の境界と列を落とすと、
   * 配置できなかった値がある手で再生が実プレイとずれるため、
   * 値だけに潰してはいけない (PR #171 レビュー round 3)。
   */
  recordGarbageDropped(
    player: number,
    placements: readonly GarbagePlacement[]
  ): void {
    const p = this.pending[player]
    if (!p || placements.length === 0) return
    p.garbageDropped.push(
      placements.map(
        pl => [pl.value, pl.col] as unknown as KifuGarbagePlacement
      )
    )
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
      row: p.row,
      cells: p.cells,
      cleared: p.cleared,
      chains: p.chains,
      score: Math.max(0, currentScore - p.scoreBefore),
      garbageSent: p.garbageSent,
      garbageDropped: p.garbageDropped.map(attempt => [...attempt]),
    })
  }

  /**
   * プレイヤーを封緘する (Issue #168 レビュー #3): 観測中の手は
   * `currentScore` で確定し、以後そのプレイヤーの観測イベントは
   * すべて無視する。対戦の記録終端は「決着時点」ではなく「決着した
   * 連鎖シーケンスが静定した時点」であり、静定したプレイヤーから
   * 順に封緘することで、静定後に始まった新しい手が記録へ混入しない。
   * 既に封緘済みなら何もしない。
   */
  sealPlayer(player: number, currentScore: number): void {
    if (!this.isRecording || this.sealed[player]) return
    this.closePending(player, currentScore)
    this.sealed[player] = true
  }

  /** プレイヤーが封緘済みか。 */
  isSealed(player: number): boolean {
    return this.sealed[player] ?? false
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
      battle: header.battle,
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

  /**
   * 内部状態のスナップショットを取る (Issue #372)。
   *
   * 戻り値は深いコピーであり、取得後にレコーダを進めても、また
   * スナップショット側を書き換えても、互いに影響しない。
   */
  snapshot(): KifuRecorderSnapshot {
    return deepClonePlain({
      header: this.header,
      pieces: this.pieces,
      moves: this.moves,
      currentPieceIndex: this.currentPieceIndex,
      pending: this.pending,
      sealed: this.sealed,
      finished: this.finished,
    })
  }

  /**
   * スナップショットから内部状態を復元する (Issue #372)。
   *
   * 引数は深いコピーして取り込むため、復元後に引数側を書き換えても
   * レコーダには影響しない。検証済みのスナップショットを渡すこと
   * (resumeCodec が構造・範囲を検証する)。
   */
  restore(snapshot: KifuRecorderSnapshot): void {
    const copy = deepClonePlain(snapshot)
    this.header = copy.header
    this.pieces = copy.pieces
    this.moves = copy.moves
    this.currentPieceIndex = copy.currentPieceIndex
    this.pending = copy.pending
    this.sealed = copy.sealed
    this.finished = copy.finished
  }
}
