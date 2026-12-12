/**
 * お邪魔ブロックの盤面配置 (純粋関数, Issue #168 で PlayerBoard から抽出)。
 *
 * 対戦で受け取った保留お邪魔をターン境界で盤面へ落とす配置規則は、
 * 実プレイ (`PlayerBoard.settlePendingGarbage`) と棋譜リプレイ
 * (`src/kifu/replay.ts`) で単一の実装を共有しなければならない
 * (配置がずれるとリプレイが実対戦を再現できなくなる)。そのため配置
 * ロジックはここに純粋関数として置き、PlayerBoard はこれを呼ぶだけにする。
 */
import type { BlockValue, GameState } from '../types/GameState'

/** お邪魔配置の結果。 */
export interface DropGarbageResult {
  /** 盤内に入ったお邪魔の値 (配置順)。 */
  placedValues: BlockValue[]
  /** 盤内に入らなかったお邪魔の値 (順序保持)。 */
  unplaced: BlockValue[]
}

/**
 * 渡されたキューの先頭から、列巡回で盤面へ落下させる (mutate する)。
 *
 * - 各お邪魔はキューのインデックス順に列 0, 1, 2, … を巡回して割り当て、
 *   その列のスタック最上部 (最も上にある占有セルの 1 つ上) に着地する。
 * - 自列にはみ出しセルが居る列は満杯扱いで配置しない。
 * - 着地行が盤面外 (row < 0) になる列には配置しない。
 * - 配置しなかった分は `unplaced` に順序を保って返す (呼び出し側が
 *   連鎖解決後に再試行する)。
 */
export function dropGarbageValues(
  state: GameState,
  queue: readonly BlockValue[]
): DropGarbageResult {
  const placedValues: BlockValue[] = []
  const unplaced: BlockValue[] = []
  queue.forEach((value, i) => {
    const col = i % state.cols
    // 自列にはみ出しが居る列は、row 0 の上に既に乗っているため満杯扱い。
    if ((state.overflowCells ?? []).some(o => o.col === col)) {
      unplaced.push(value)
      return
    }
    let topRow = -1
    for (let r = 0; r < state.rows; r++) {
      if (state.board[r][col] !== null) {
        topRow = r
        break
      }
    }
    const landingRow = topRow === -1 ? state.rows - 1 : topRow - 1
    if (landingRow < 0) {
      unplaced.push(value)
      return
    }
    state.board[landingRow][col] = value
    placedValues.push(value)
  })
  return { placedValues, unplaced }
}
