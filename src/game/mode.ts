/**
 * ゲームモード / 難易度の純粋ロジック (Issue #108、Issue #148 で改訂)。
 *
 * 設計判断 (Issue #108 / #148、オーナー決定 2026-12-12):
 * - モードは 2 値 (`timeAttack` / `scoreAttack`)。モード、シングル/対戦、
 *   難易度 (`easy` / `normal` / `hard`) は直交する 3 軸であり、
 *   ラン設定は GameState のプリミティブフィールド (`mode` /
 *   `difficulty` / `elapsedMs`) として保持する。よって任意局面から
 *   `initWithState` / `initWithStates` で開始・再開でき、codec でも
 *   そのまま往復できる (定義データである PuzzleDefinition には
 *   可変のラン設定を入れない)。
 * - タイムアタック = お題のゲームそのもの (Issue #148): 最初から
 *   積まれているお題 (目標の 7) をすべて消してクリアする速さを競う。
 *   クリア判定は {@link isTimeAttackCleared}: 連鎖 (とお邪魔 settle) が
 *   解決し盤面が確定した時点で、盤面に残る 7 の個数 (`countSevens`、
 *   はみ出しセルを含む) が 0 であること。Issue #83 以前に存在した
 *   クリア判定と同じ方式で、判定タイミングも連鎖継続内・水面ルール
 *   (gameover) 判定より前である。シングルはクリアまでの経過時間が
 *   結果、対戦は先にクリアした側の勝ち。
 * - 「7 が 3 つ以上連続する特別消去 (777)」は通常のゲーム内
 *   メカニクスとして従来通り残る (消去判定 `findClearablePositions`
 *   側のルール)。Issue #108 にあった「777 成立でラン終了」のルールは
 *   Issue #148 で廃止した (判定関数 `is777Clear` と ChainRunner の
 *   打ち切りフックも撤去)。
 * - 難易度の効果は「開始盤面プール」のみ: 開始盤面は選択した難易度に
 *   分類され、かつ用途 (single / versus) が一致するお題から選ぶ
 *   (Issue #53 の分類メタデータ)。落下速度・出現率など他のパラメータ
 *   は難易度で変えない (直交性の維持: 難易度を変えてもモードの
 *   終了条件・勝敗は変わらない)。
 * - スコアアタックの開始盤面も同じプールから選ぶが、ターゲットは
 *   存在しないものとして扱う (クリア判定は行わず、7 は通常ブロック
 *   として得点源になるだけ)。終了は水面ルールのトップアウトのみ。
 * - スコアアタック対戦の勝敗は既存対戦と同一 (先に水面ルールで
 *   トップアウトした側の負け)。スコア比較による決着は導入しない
 *   (P2 が自動落下の現行対戦ではスコア比較が勝敗形式として
 *   一貫しないため)。
 *
 * 本モジュールは PixiJS / DOM / Math.random / Date.now に依存しない
 * 純粋関数のみ (乱数は引数で注入する)。
 */
import { countSevens } from './board'
import type { GameDifficulty, GameMode, GameState } from '../types/GameState'
import type { PuzzleDefinition, PuzzleMode } from '../types/Puzzle'

/**
 * モード未指定 (旧 state) のときの既定モード。
 * Issue #148 で `'puzzle'` を廃止し、タイムアタック (= お題ゲーム) を
 * 既定とした (旧 `'puzzle'` セーブの読み替えは codec 側で行う)。
 */
export const DEFAULT_GAME_MODE: GameMode = 'timeAttack'

/**
 * 難易度未指定のときの既定難易度。
 * 従来の初回体験 (ローテーション先頭 = tutorial-01、easy/single) を
 * 保つため `easy` を既定とする。
 */
export const DEFAULT_GAME_DIFFICULTY: GameDifficulty = 'easy'

/** state のモードを正規化して返す (未指定は既定値)。 */
export function gameModeOf(state: GameState): GameMode {
  return state.mode ?? DEFAULT_GAME_MODE
}

/** state の難易度を正規化して返す (未指定は既定値)。 */
export function gameDifficultyOf(state: GameState): GameDifficulty {
  return state.difficulty ?? DEFAULT_GAME_DIFFICULTY
}

/** その state がタイムアタックか。 */
export function isTimeAttack(state: GameState): boolean {
  return gameModeOf(state) === 'timeAttack'
}

/**
 * タイムアタック (= お題ゲーム) のクリア判定 (Issue #148)。
 *
 * 盤面に残る 7 の個数 (`countSevens`: 盤面セル + はみ出しセル。
 * 落下中・Next の 7 は数えない) が 0 ならクリア。スコアアタックでは
 * 常に false (ターゲットは存在せず、7 を消し切ってもランは続く)。
 *
 * 呼び出し側 (PlayerBoard) は、連鎖とお邪魔 settle が解決して盤面が
 * 確定した時点でだけ本関数を呼ぶこと (落下中・連鎖途中の盤面で
 * 判定しない)。加えて、その連鎖のトリガーとなったピースが固定
 * される前の時点で 7 が 1 個以上残っていたことも確認すること:
 * 7 が最初から無い盤面 (お題として成立していない局面) まで即
 * クリアにしてしまうと、「最後の 7 が消えた」というクリアの意味が
 * 崩れるため (PlayerBoard 側で固定直前の `countSevens` を保持して
 * ゲートする。固定後に取ると固定したピース自身の 7 がゲートを
 * 武装させてしまう)。
 */
export function isTimeAttackCleared(state: GameState): boolean {
  return isTimeAttack(state) && countSevens(state) === 0
}

/**
 * 経過時間の加算 (純粋)。非有限・負の delta は無視し、結果は
 * 非負の有限値に保つ。ポーズ中は呼び出し側が呼ばないことで時計が止まる。
 */
export function advanceElapsedMs(elapsedMs: number, deltaMs: number): number {
  const base = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return base
  return base + deltaMs
}

/**
 * 経過時間 [ms] を `M:SS.mmm` 形式に整形する (純粋)。
 * 負・非有限は 0 として扱う。時間 (時) 単位は使わず分を繰り上げる
 * (例: 3,661,001ms → "61:01.001")。
 */
export function formatElapsedMs(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : 0
  const minutes = Math.floor(total / 60000)
  const seconds = Math.floor((total % 60000) / 1000)
  const millis = total % 1000
  const ss = String(seconds).padStart(2, '0')
  const mmm = String(millis).padStart(3, '0')
  return `${minutes}:${ss}.${mmm}`
}

/**
 * ランの開始盤面を選ぶ (純粋、RNG 注入可能)。
 *
 * 選択プールはフォールバック付き:
 * 1. 難易度と用途 (single / versus) の両方が一致するお題
 * 2. (空なら) 難易度だけが一致するお題
 * 3. (空なら) 全お題
 *
 * プール内からは RNG で 1 件選ぶ (タイトルから開始するたびに
 * 開始盤面が変わる。リスタートは開始時に選んだお題を保持して
 * 再構築するため、同じ盤面でやり直せる — main.ts 参照)。
 * お題が 1 件も無い場合は null。
 */
export function chooseStartingPuzzle(
  puzzles: readonly PuzzleDefinition[],
  difficulty: GameDifficulty,
  versus: boolean,
  rng: () => number = Math.random
): PuzzleDefinition | null {
  if (puzzles.length === 0) return null
  const usage: PuzzleMode = versus ? 'versus' : 'single'
  const exact = puzzles.filter(
    p => p.difficulty === difficulty && p.mode === usage
  )
  const byDifficulty = puzzles.filter(p => p.difficulty === difficulty)
  const pool =
    exact.length > 0 ? exact : byDifficulty.length > 0 ? byDifficulty : puzzles
  const r = rng()
  const i = Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length)))
  return pool[i]
}
