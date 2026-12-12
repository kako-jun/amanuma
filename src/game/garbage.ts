/**
 * お邪魔ブロックの盤面配置 (純粋関数, Issue #168 で PlayerBoard から抽出)。
 *
 * 対戦で受け取った保留お邪魔をターン境界で盤面へ落とす配置規則は、
 * 実プレイ (`PlayerBoard.settlePendingGarbage`) と棋譜リプレイ
 * (`src/kifu/replay.ts`) で単一の実装を共有しなければならない
 * (配置がずれるとリプレイが実対戦を再現できなくなる)。そのため配置
 * ロジックはここに純粋関数として置き、PlayerBoard はこれを呼ぶだけにする。
 *
 * 1 個の配置 (列が決まった後の着地計算) は
 * {@link placeGarbageValueAtColumn} に一本化する: 実プレイはキューの
 * インデックスから列を割り当ててこれを呼び、棋譜リプレイは記録された
 * (値, 列) をそのままこれへ渡す。着地計算が 1 箇所しかないことで、
 * 記録された列への再配置が実プレイの配置と必ず一致する。
 */
import type { BlockValue, GameState } from '../types/GameState'
import { markGarbageBoardCell } from './board'

/** お邪魔 1 個の配置結果 (値と割り当てられた列)。 */
export interface GarbagePlacement {
  value: BlockValue
  col: number
}

/** お邪魔配置の結果。 */
export interface DropGarbageResult {
  /** 盤内に入ったお邪魔の値 (配置順)。 */
  placedValues: BlockValue[]
  /** 盤内に入ったお邪魔の配置 (値 + 列、配置順)。 */
  placements: GarbagePlacement[]
  /** 盤内に入らなかったお邪魔の値 (順序保持)。 */
  unplaced: BlockValue[]
}

/**
 * 値 1 個を指定列へ落下させる (mutate する)。配置できたら true。
 *
 * - その列のスタック最上部 (最も上にある占有セルの 1 つ上) に着地する。
 * - 自列にはみ出しセルが居る列は満杯扱いで配置しない。
 * - 着地行が盤面外 (row < 0) になる列には配置しない。
 */
export function placeGarbageValueAtColumn(
  state: GameState,
  value: BlockValue,
  col: number
): boolean {
  // 自列にはみ出しが居る列は、row 0 の上に既に乗っているため満杯扱い。
  if ((state.overflowCells ?? []).some(o => o.col === col)) {
    return false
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
    return false
  }
  state.board[landingRow][col] = value
  // お邪魔由来マーク (Issue #159): 盤面へ入ったお邪魔は値によらず
  // 灰色で描く。実プレイ・棋譜リプレイの双方が本関数を通るため、
  // マーク付けもここへ一本化する (マークは以後、重力・連鎖の移動に
  // 値と一緒に追随し、消去で一緒に消える — src/game/board.ts)。
  markGarbageBoardCell(state, landingRow, col)
  return true
}

/**
 * 渡されたキューの先頭から、列巡回で盤面へ落下させる (mutate する)。
 *
 * - 各お邪魔はキューのインデックス順に列 0, 1, 2, … を巡回して割り当て、
 *   その列のスタック最上部 (最も上にある占有セルの 1 つ上) に着地する。
 * - 配置しなかった分は `unplaced` に順序を保って返す (呼び出し側が
 *   連鎖解決後に再試行する)。
 */
export function dropGarbageValues(
  state: GameState,
  queue: readonly BlockValue[]
): DropGarbageResult {
  const placedValues: BlockValue[] = []
  const placements: GarbagePlacement[] = []
  const unplaced: BlockValue[] = []
  queue.forEach((value, i) => {
    const col = i % state.cols
    if (!placeGarbageValueAtColumn(state, value, col)) {
      unplaced.push(value)
      return
    }
    placedValues.push(value)
    placements.push({ value, col })
  })
  return { placedValues, placements, unplaced }
}
