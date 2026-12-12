/**
 * ロックディレイ (着地から固定までの猶予) の純粋関数群 (Issue #141)。
 *
 * テトリス式: ピースが着地しても即座には固定せず、`LOCK_DELAY_MS` の
 * 猶予の間は左右移動・回転ができ、成功した移動・回転のたびにタイマーが
 * 全量へリセットされる (リセット回数に上限は無い — 粘ること自体が
 * 楽しさとして意図されている)。ピースが再び浮けば (移動・回転で支えを
 * 失えば) タイマーはキャンセルされ、再着地で最初から数え直す。
 *
 * 本モジュールは `GameState` と「残り時間 (プリミティブ)」だけに依存する
 * 純粋関数の置き場で、タイマーの保持自体は呼び出し側 (`PlayerBoard`) の
 * ランタイム状態とする (空中フェーズタイマー `airPhaseRemainingMs` と
 * 同じ扱い)。復元時は `PlayerBoard.initWithState` が
 * {@link lockDelayOnRestore} で導出し直すため、GameState の形式
 * (gameStateCodec) は変えない。
 */
import type { GameState } from '../types/GameState'
import { findLandingRow } from './board'

/**
 * 着地から固定までの猶予 [ms] (Issue #141)。
 *
 * テトリス系の標準的な長さ (500ms)。調整はこの 1 箇所だけで完結させる。
 */
export const LOCK_DELAY_MS = 500

/**
 * 落下ピースが着地しているか (着地行に到達しているか)。
 *
 * - mutate しない。
 * - 判定は従来の即時固定パスと同一: `findLandingRow` が求まることと、
 *   アンカー行が着地行以上であること。水中物理で row が振動して
 *   一時的に着地行を下回る場合は「浮いた」として扱う (タイマーは
 *   キャンセルされ、再着地で数え直す)。
 */
export function isPieceGrounded(state: GameState): boolean {
  const falling = state.fallingBlock
  if (falling === null) return false
  const landingRow = findLandingRow(state)
  return landingRow !== null && falling.row >= landingRow
}

/** {@link stepLockDelay} の 1 ステップ結果。 */
export interface LockDelayStep {
  /** ステップ後の残り時間 [ms]。タイマーが動いていなければ null。 */
  remainingMs: number | null
  /** このステップで着地した (タイマーが始動した) か。着地音はここで鳴らす。 */
  justGrounded: boolean
  /** 残り時間が尽き、かつ着地したままなら true。このとき固定する。 */
  expired: boolean
}

/**
 * ロックディレイのタイマーを 1 ステップ進める。
 *
 * - mutate しない (state は読むだけ。残り時間は引数 → 戻り値で受け渡す)。
 * - 落下ピースが無い / 浮いている場合はキャンセル (remainingMs = null)。
 * - 着地していてタイマーが未始動なら始動し `justGrounded` を返す。
 *   猶予は着地ステップから数えるため、始動ステップの `deltaMs` も
 *   残り時間から引く (残りは `LOCK_DELAY_MS - deltaMs`、0 未満には
 *   ならない)。始動ステップで残りが 0 になっても満了は次のステップで
 *   返す (`justGrounded` と `expired` は同じステップでは両立しない)。
 * - 始動済みなら `deltaMs` ぶん減らし、0 以下になったら `expired`。
 * - `deltaMs` が負・非有限の場合は 0 として扱う (異常系でタイマーが
 *   逆行・即時満了しないための防御)。
 */
export function stepLockDelay(
  state: GameState,
  remainingMs: number | null,
  deltaMs: number
): LockDelayStep {
  if (!isPieceGrounded(state)) {
    return { remainingMs: null, justGrounded: false, expired: false }
  }
  const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0
  if (remainingMs === null) {
    return {
      remainingMs: Math.max(LOCK_DELAY_MS - delta, 0),
      justGrounded: true,
      expired: false,
    }
  }
  const next = remainingMs - delta
  if (next <= 0) {
    return { remainingMs: null, justGrounded: false, expired: true }
  }
  return { remainingMs: next, justGrounded: false, expired: false }
}

/**
 * 接地中に成功した移動・回転の後のタイマー値 (Issue #141)。
 *
 * - タイマーが動いていなければ (未着地) そのまま null。着地の始動は
 *   {@link stepLockDelay} 側の責務で、入力側から先行して始めない。
 * - 動いていて、操作後も着地したままなら全量へリセット (上限なし)。
 * - 動いていて、操作で支えを失って浮いたならキャンセル (null)。
 *
 * mutate しない。
 */
export function refreshLockDelayOnAction(
  state: GameState,
  remainingMs: number | null
): number | null {
  if (remainingMs === null) return null
  return isPieceGrounded(state) ? LOCK_DELAY_MS : null
}

/**
 * 復元 (`initWithState`) 時のタイマー導出 (Issue #141)。
 *
 * 空中フェーズの復元 (Issue #71) と同じ「安全側」方針: 復元された
 * 落下ピースが既に着地しているなら、残り時間は分からないため全量で
 * 再開する (即固定はしない)。浮いている / ピースが無ければ null。
 * 呼び出し側 (`PlayerBoard`) は、非 null で復元された場合に着地
 * フィードバック (着地音・着地演出) が未発火であることも合わせて
 * 記録し、最初の接地フレームで 1 回だけ発火させる (始動済みタイマー
 * では `stepLockDelay` の `justGrounded` が立たないため)。
 * mutate しない。
 */
export function lockDelayOnRestore(state: GameState): number | null {
  return isPieceGrounded(state) ? LOCK_DELAY_MS : null
}
