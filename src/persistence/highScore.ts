/**
 * ハイスコアの永続化 (Issue #45)。
 *
 * 記録対象はシングルのスコアアタックのスコアのみ (Issue #45 の
 * 実装計画): スコアアタックはスコアで競うモードであり、タイム
 * アタックの第一の指標はタイム、問題は問題ごとの目標、バトルは
 * 2 人の勝敗であるため、単一の BEST に混ぜると値の意味が壊れる。
 * 記録の判定と呼び出しは main.ts のシングルゲームオーバー経路が
 * 担い、本モジュールは保存と読み取りだけを担う。
 *
 * 永続化は localStorage キー `amanuma_highscore` (Issue #45 が
 * 指定したキーであり、他のキーのコロン形式へは寄せない)、値は
 * スコアの 10 進文字列。`src/lib/language.ts` と同じ流儀で、
 * 未設定・不正値・localStorage が使えない環境では既定値へ倒し、
 * 例外は決して投げない。
 */

/** localStorage キー (Issue #45 指定の verbatim)。 */
export const HIGH_SCORE_STORAGE_KEY = 'amanuma_highscore'

/** 記録が無い / 読めないときの既定値。 */
const DEFAULT_HIGH_SCORE = 0

/**
 * 現在のハイスコアを読む。
 * 未設定・数値として解釈できない値・負値・非有限値は 0 として読む。
 */
export function getHighScore(): number {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_HIGH_SCORE
    const v = localStorage.getItem(HIGH_SCORE_STORAGE_KEY)
    if (v === null) return DEFAULT_HIGH_SCORE
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_HIGH_SCORE
  } catch {
    return DEFAULT_HIGH_SCORE
  }
}

/**
 * スコアをハイスコアとして記録する。
 *
 * 保存済みの値を厳密に超えたときだけ書き込み、更新したら true を
 * 返す。非有限・負のスコアは決して更新しない。localStorage が
 * 使えない環境では書き込みが成立しないため false を返す
 * (更新していないのに true を返さない)。
 */
export function recordHighScore(score: number): boolean {
  if (!Number.isFinite(score) || score < 0) return false
  if (score <= getHighScore()) return false
  try {
    if (typeof localStorage === 'undefined') return false
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, String(score))
  } catch {
    return false
  }
  return true
}
