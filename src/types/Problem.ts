/**
 * 問題 (お題) の定義データ型 (Issue #169)。
 *
 * 問題 = 初期盤面 + 配布列 (シード or 明示列) + 目標条件。詰将棋型の
 * 「作られた問題」を、シードで決定論的に再現できる形で表す不変定義
 * (`*Definition`、規律2: 定義データと実行時状態 GameState の分離)。
 *
 * Issue #168 (棋譜) との整合: #168 の棋譜型は本コードベースに未着地のため、
 * 問題は「手が空の棋譜」として表現できる形に設計した。すなわち
 * {@link ProblemKifu} のヘッダがそのまま本定義であり、挑戦記録は
 * ヘッダ + 手リスト (`moves`) で表す。#168 着地時はヘッダのフィールドを
 * そのまま棋譜ヘッダへ写せる (version / seed / board / dealt / goal /
 * mode / versus / difficulty / garbage が対応する)。
 */
import type {
  BlockValue,
  GameDifficulty,
  GameMode,
  PieceShape,
} from './GameState'

/**
 * 問題の目標条件 (Issue #169)。
 *
 * - `make777`: 連続 7 の特別消去 (777 / 7777 / 77777) が成立した瞬間に
 *   成功で終了し、使用手数が記録になる (最短手を競う)。**問題単位の
 *   目標であり、通常モードに 777 終了ルールを戻すものではない**
 *   (Issue #148 でモード一般の 777 終了は廃止済み)。
 * - `clearTargets`: 盤面の 7 をすべて消したら成功 (形式 + プレイ可能)。
 * - `scoreWithinMoves`: `maxMoves` 手以内に `targetScore` 点以上で成功
 *   (形式 + プレイ可能)。手数超過で失敗。
 */
export type ProblemGoal =
  | { type: 'make777' }
  | { type: 'clearTargets' }
  | { type: 'scoreWithinMoves'; targetScore: number; maxMoves: number }

export const PROBLEM_GOAL_TYPES = [
  'make777',
  'clearTargets',
  'scoreWithinMoves',
] as const

/** 明示配布列の 1 ピース (形 + セル値の並び、形のセル順)。 */
export interface DealtPieceDefinition {
  shape: PieceShape
  values: BlockValue[]
}

/**
 * 問題定義 (不変)。
 *
 * - `board`: 初期盤面の文字列表記 (PuzzleDefinition と同じ規約:
 *   `.` = 空、`1`〜`7`、0 行目 = 最上段)。省略時はシードから決定的に
 *   生成する (`generateSeededBoard`)。シードも盤面も無い問題は不正。
 * - `seed`: 配布列・(盤面省略時の) 初期盤面・お邪魔値を決定する。
 * - `dealt`: 明示配布列。あれば先頭から順に配り、尽きたらシード RNG
 *   (シードが無ければ通常乱数) で補充する。
 * - `garbage`: お邪魔 ON/OFF。対戦問題では既定 OFF (並行して同じ問題を
 *   解く形式が自然なため)。シングルでは無効 (相手がいない)。
 *   通常 (問題でない) 対戦には影響しない (常に従来通り ON)。
 */
export interface ProblemDefinition {
  version: 1
  id: string
  title?: string
  cols: number
  rows: number
  board?: string[]
  seed?: string
  dealt?: DealtPieceDefinition[]
  goal: ProblemGoal
  /** ランのモード軸 (任意、既定はリンク形式の既定に同じく scoreAttack)。 */
  mode?: GameMode
  /** 対戦問題か (任意、既定 false)。 */
  versus?: boolean
  difficulty?: GameDifficulty
  /** お邪魔 ON/OFF (任意)。既定: 対戦問題は false、シングルは不問。 */
  garbage?: boolean
  /**
   * 解あり検証の記録 (任意、Issue #175)。ソルバーが模範解答を構成
   * できた問題にだけ付く。無い問題は「未検証」であり、従来形式の
   * 問題 (本フィールドを持たない) もそのまま読み込める (後方互換)。
   */
  verification?: ProblemVerification
}

/**
 * 解あり検証の記録 (Issue #175)。
 *
 * ソルバー (`src/game/problemSolver.ts`) が問題を実際に解いて模範解答を
 * 構成できた場合にだけ問題定義へ付く任意項目。状態は 2 つだけ:
 * 本フィールドがある = 「解あり検証済み」、無い = 「未検証」。
 * ソルバーが予算内に解を見つけられなかった場合はフィールドを付けない
 * (未検証のまま) — 「解なし」という結果は形式にも存在しない
 * (予算切れと本当の解なしは区別できないため、検証側は決して
 * 解なしを主張しない)。
 */
export interface ProblemVerification {
  /** 常に 'verified' (解あり検証済み)。未検証は本フィールド自体が無い。 */
  solvable: 'verified'
  /**
   * 模範解答の手列 (棋譜互換の {@link ProblemMove} 列)。
   * この手列を初期盤面へ順に適用すると目標が達成されることが、
   * ソルバーのシミュレーションで確認済みである。
   */
  solution: ProblemMove[]
}

/** 棋譜の 1 手: ロックされたピースの記録 (Issue #168 互換の最小形)。 */
export interface ProblemMove {
  /** ロック時のセル集合 (値 + アンカーからの相対オフセット、回転後の姿勢)。 */
  cells: { value: BlockValue; dCol: number; dRow: number }[]
  /** ロック時のアンカー列。 */
  col: number
  /** ロック時のアンカー行。 */
  row: number
}

/** 問題挑戦の結果 (棋譜の結果欄)。 */
export interface ProblemAttemptOutcome {
  success: boolean
  movesUsed: number
  score: number
}

/**
 * 問題挑戦の棋譜互換レコード (Issue #168 方向)。
 *
 * ヘッダ = 問題定義そのもの (手が空なら問題、 手があれば挑戦記録)。
 */
export interface ProblemKifu {
  version: 1
  kind: 'amanuma-problem-kifu'
  problem: ProblemDefinition
  moves: ProblemMove[]
  outcome?: ProblemAttemptOutcome
}
