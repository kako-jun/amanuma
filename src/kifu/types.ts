/**
 * 棋譜 (対戦記録) の型定義 (Issue #168)。
 *
 * 棋譜は「1 回の対戦を後から再生・検証できる形で残す」ための記録であり、
 * セーブ/継続用の codec (`src/persistence/gameStateCodec.ts`) とは目的が
 * 異なる別形式である (codec は再開用の局面スナップショット、棋譜は
 * 初期局面 + 全着手の時系列)。形式の詳細仕様は `docs/kifu.md` を参照。
 *
 * 本モジュール以下 `src/kifu/` は原則として PixiJS / DOM に依存しない
 * 純粋モジュールとして保つ (例外はダウンロード用の薄いヘルパーのみ)。
 */
import type {
  BlockValue,
  GameDifficulty,
  GameMode,
  PieceShape,
} from '../types/GameState'

/** 棋譜フォーマットの識別子 (YAML の `format` フィールド)。 */
export const KIFU_FORMAT = 'amanuma-kifu'
/** 棋譜フォーマットのバージョン (YAML の `version` フィールド)。 */
export const KIFU_VERSION = 1

/**
 * セル 1 個の記録表現: `[値, アンカー列からのオフセット, アンカー行からのオフセット]`。
 *
 * `PieceCell` ({value, dCol, dRow}) と同じ情報だが、YAML 上で
 * `[[6, 0, 0], [1, 1, 0]]` のように簡潔に書けるタプル形式を正典とする。
 */
export type KifuCellTriple = readonly [BlockValue, number, number]

/**
 * お邪魔 1 個の配置記録: `[値, 割り当てられた列]`。
 *
 * セルのタプルと同じく、YAML 上で簡潔に書けるタプル形式を正典とする。
 * 列まで記録するのは、実プレイの列割り当て (キューのインデックス順の
 * 列巡回) が「配置できなかった値」を読み飛ばすため、値の並びだけでは
 * 再生時に別の列へ落ちてしまうからである (PR #171 レビュー round 3)。
 */
export type KifuGarbagePlacement = readonly [BlockValue, number]

/** 配られたピース 1 個の記録。スポーン時の向き (正規形) で保持する。 */
export interface KifuPiece {
  shape: PieceShape
  cells: KifuCellTriple[]
}

/** 着手 1 手の記録。 */
export interface KifuMove {
  /** 着手したプレイヤー (0 始まり)。 */
  player: number
  /** そのプレイヤーの `pieces` リストへのインデックス (スポーン順)。 */
  piece: number
  /** ロック時のアンカー列。 */
  col: number
  /**
   * ロック時のアンカー行 (実際に固定に使われた行)。
   *
   * 再生はスポーン位置からの着地再計算ではなくこの行へ直接置く:
   * 横移動で張り出しの下の空洞へ滑り込ませたロックは、スポーンから
   * の再計算 (Issue #149 の位置依存の着地規則) では再現できないため。
   * ロックが no-op だった手 (後述) では、固定を試みたアンカー行。
   */
  row: number
  /** ロック時の最終セル配置 (向きを含む)。アンカー相対のタプル列。 */
  cells: KifuCellTriple[]
  /** この手の連鎖シーケンス全体 (お邪魔由来の連鎖を含む) で消えたセル総数。 */
  cleared: number
  /** この手で到達した最大連鎖段数 (消去が無ければ 0)。 */
  chains: number
  /** この手で得たスコア (加点分のみ)。 */
  score: number
  /** 対戦: この手で相手へ送ったお邪魔の個数。シングルでは 0。 */
  garbageSent: number
  /**
   * 対戦: この手のターン境界で自分の盤面へ落ちたお邪魔の配置。
   *
   * settle 試行 (配置 → 連鎖 → 未配置分の再配置、の 1 周) ごとの
   * リストであり、各試行は配置順の `[値, 列]` ペアの並び。試行の
   * 境界と列の両方を保持しないと、配置できなかった値がある手で
   * 再生の列割り当てが実プレイとずれる。シングル / 落下が無ければ
   * 空配列。盤内に入らなかった値は含まれない (後で配置された手に
   * 記録される)。
   */
  garbageDropped: KifuGarbagePlacement[][]
}

/** 対戦結果の種別。規約は `docs/kifu.md` 参照。 */
export type KifuResultKind = 'gameover' | 'win' | 'lose' | 'timeAttack'

/** 対戦結果の記録。 */
export interface KifuResult {
  kind: KifuResultKind
  /** 勝者のプレイヤーインデックス。シングルでは null。 */
  winner: number | null
  /** プレイヤーごとの最終スコア。 */
  scores: number[]
  /** 対戦の経過時間 [ms]。対戦では両盤面の最大値。 */
  elapsedMs: number
}

/** 棋譜レコード全体 (形式 v1)。 */
export interface KifuRecord {
  format: typeof KIFU_FORMAT
  version: typeof KIFU_VERSION
  /** 対戦日時 (ISO 8601)。情報用途のみで、再生には使わない。 */
  playedAt: string
  mode: GameMode
  difficulty: GameDifficulty
  versus: boolean
  /** 盤面の列数 / 行数 (はみ出し行を含まない論理寸法)。 */
  cols: number
  rows: number
  /**
   * プレイヤーごとの初期盤面 (文字列行配列)。
   * エンコーディングは `src/kifu/boardCodec.ts` 参照: `.` = 空、
   * `1`〜`7` = 値、0 行目 = 最上段。はみ出しセルがある場合は盤面行の
   * 上に余分な行として前置される。
   */
  initialBoards: string[][]
  /** プレイヤーごとに配られたピース (スポーン順)。 */
  pieces: KifuPiece[][]
  /** 全着手 (実際の着手順)。 */
  moves: KifuMove[]
  result: KifuResult
  /** プレイヤーごとの最終盤面 (`initialBoards` と同じエンコーディング)。 */
  finalBoards: string[][]
}
