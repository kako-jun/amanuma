/**
 * ゲームモード / 難易度の純粋ロジック (Issue #108)。
 *
 * 設計判断 (Issue #108、オーナー決定 2026-12-12):
 * - モード (`puzzle` / `timeAttack` / `scoreAttack`)、シングル/対戦、
 *   難易度 (`easy` / `normal` / `hard`) は直交する 3 軸であり、
 *   ラン設定は GameState のプリミティブフィールド (`mode` /
 *   `difficulty` / `elapsedMs`) として保持する。よって任意局面から
 *   `initWithState` / `initWithStates` で開始・再開でき、codec でも
 *   そのまま往復できる (定義データである PuzzleDefinition には
 *   可変のラン設定を入れない)。
 * - 777 達成の定義: 「7 のブロックが 3 つ以上連続する特別消去」を
 *   含む消去ステップが成立したこと。判定は既存の消去判定
 *   (`findClearablePositions`) が返した消去位置集合に対して行い、
 *   新しい消去ルールは作らない。ランは、そのステップの消去と重力
 *   解決が終わった直後 (次の連鎖ステップ・お邪魔 settle・水面判定・
 *   次スポーンのいずれよりも前) に終了する — ChainRunner の
 *   `shouldStopAfterStep` フックで実現する。
 * - 難易度の効果は「開始盤面プール」のみ: 開始盤面は選択した難易度に
 *   分類され、かつ用途 (single / versus) が一致するお題から選ぶ
 *   (Issue #53 の分類メタデータ)。落下速度・出現率など他のパラメータ
 *   は難易度で変えない (直交性の維持: 難易度を変えてもモードの
 *   終了条件・勝敗は変わらない)。
 * - スコアアタックの開始盤面も同じプールから選ぶ。お題の
 *   `targetBlocks` は全モードで情報用途のみであり、スコアアタックでは
 *   特に「ターゲットは存在しない」ものとして扱う (7 は通常ブロック
 *   として得点源になるだけ)。
 * - スコアアタック対戦の勝敗は既存対戦と同一 (先に水面ルールで
 *   トップアウトした側の負け)。スコア比較による決着は導入しない
 *   (P2 が自動落下の現行対戦ではスコア比較が勝敗形式として
 *   一貫しないため)。
 *
 * 本モジュールは PixiJS / DOM / Math.random / Date.now に依存しない
 * 純粋関数のみ (乱数は引数で注入する)。
 */
import {
  decodeOverflowPositionKey,
  isOverflowPositionKey,
  overflowCellsOf,
  overflowPositionKey,
} from './board'
import type { GameDifficulty, GameMode, GameState } from '../types/GameState'
import type { PuzzleDefinition, PuzzleMode } from '../types/Puzzle'

/** モード未指定 (旧 state) のときの既定モード。 */
export const DEFAULT_GAME_MODE: GameMode = 'puzzle'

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
 * 消去位置集合が 777 (7 の 3 つ以上連続の特別消去) を含むか。
 *
 * - mutate しない。`state` は消去**前**の盤面であること
 *   (ChainRunner の `onClear` は clearCells の直前に呼ばれるため、
 *   PlayerBoard はその時点で本関数を呼ぶ)。
 * - 縦・横どちらの連続でもよい。連続は消去位置集合の中で途切れない
 *   並びとして数える (消去されない 7 が間に入る並びは連続ではない)。
 * - はみ出しセル (キー `overflowPositionKey(col, row)`) は自列の
 *   自分の行 (row <= -1) として縦の連続に参加する (既存の消去判定と
 *   同じ扱い)。横の連続には参加しない。
 * - 合計 7 の通常消去に 7 が 1 個含まれるだけでは false
 *   (単独の 7 は特別消去ではない)。
 */
export function is777Clear(
  state: GameState,
  positions: ReadonlySet<number>
): boolean {
  if (positions.size < 3) return false
  const { cols } = state
  // key → 座標 (row, col)。はみ出しセルは (col, row) ごとに一意な
  // 負のキーで表され、row は -1 以下 (Issue #110 のエンコーディング)。
  const coordOf = (key: number): { row: number; col: number } => {
    if (isOverflowPositionKey(key)) return decodeOverflowPositionKey(key)
    return { row: Math.floor(key / cols), col: key % cols }
  }
  const keyOf = (row: number, col: number): number =>
    row < 0 ? overflowPositionKey(col, row) : row * cols + col
  const valueAt = (key: number): number | null => {
    if (isOverflowPositionKey(key)) {
      const { col, row } = decodeOverflowPositionKey(key)
      return (
        overflowCellsOf(state).find(o => o.col === col && o.row === row)
          ?.value ?? null
      )
    }
    const row = Math.floor(key / cols)
    const col = key % cols
    if (row < 0 || row >= state.rows || col < 0 || col >= cols) return null
    return state.board[row][col]
  }

  for (const key of positions) {
    if (valueAt(key) !== 7) continue
    const coord = coordOf(key)
    // 横方向と縦方向に、このセルから始まる連続を数える。
    for (const [dr, dc] of [
      [0, 1],
      [1, 0],
    ] as const) {
      // はみ出し (row < 0) は横方向の連続には参加しない (既存の
      // 消去判定と同じ: 横セグメントは盤面行だけ)。横方向は打ち切る。
      if (coord.row < 0 && dr === 0) continue
      let run = 0
      let r = coord.row
      let c = coord.col
      while (true) {
        // keyOf(r, c) = r * cols + c は範囲外の座標では単射でない:
        // 例えば (8, 5) のキーは (9, 0) と衝突し、横の連続が行境界を
        // 跨いでしまう。キーを計算する前に座標の範囲を必ず検証する
        // (横: col が [0, cols) 内、縦: row が盤面内。はみ出しの
        // 負の row は自列の縦方向でのみ有効で、row を増やしていくと
        // row 0 (盤面最上段) へ進む)。
        if (c < 0 || c >= cols) break
        if (r >= state.rows) break
        const k = keyOf(r, c)
        if (!positions.has(k) || valueAt(k) !== 7) break
        run++
        r += dr
        c += dc
      }
      if (run >= 3) return true
    }
  }
  return false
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
