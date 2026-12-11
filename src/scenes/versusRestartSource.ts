/**
 * 対戦リスタート用の state 供給源ファクトリ (Issue #87 レビュー S3)。
 *
 * `main.ts` の `startVersus` に閉じていた「現在のお題から独立した 2 つの
 * state を作り、どちらか失敗したらログして null を返す」ロジックを、
 * 単体テスト可能な小さな export 単位として切り出したもの。シングル側の
 * 供給源 (`GameScene` の `RestartSource.build`) が「1 回 build して失敗時
 * null」と対になるよう、こちらは「2 回 build してどちらか失敗したら
 * null」という契約にする。
 *
 * - `buildOne` は毎回新しい state を返すこと (2 つの state が参照を
 *   共有すると両盤面が同期して動いてしまうため、同一性は呼び出し側の
 *   契約として維持し、ここでは 2 回呼ぶことだけを保証する)。
 * - 失敗した build はそれぞれ `logError` に渡す (両方失敗したら 2 回)。
 *   片方でも失敗したら、成功した方の state も破棄して null を返す
 *   (半端な組でリスタートしない)。
 */
import type { GameState } from '../types/GameState'
import type { VersusRestartSource } from './VersusScene'

/** 1 プレイヤー分の state 構築結果 (`buildGameStateFromPuzzle` の戻り値と同型)。 */
export type BuildVersusStateResult =
  | { ok: true; state: GameState }
  | { ok: false; error: string }

export function createVersusRestartSource(
  buildOne: () => BuildVersusStateResult,
  logError: (error: string) => void = (error: string): void => {
    console.error('[amanuma] versus restart failed:', error)
  }
): VersusRestartSource {
  return {
    build: () => {
      const r1 = buildOne()
      const r2 = buildOne()
      let failed = false
      if (!r1.ok) {
        logError(r1.error)
        failed = true
      }
      if (!r2.ok) {
        logError(r2.error)
        failed = true
      }
      if (failed || !r1.ok || !r2.ok) return null
      return { p1State: r1.state, p2State: r2.state }
    },
  }
}
