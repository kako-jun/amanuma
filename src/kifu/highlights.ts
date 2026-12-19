/**
 * リプレイのハイライト検出 (Issue #346)。
 *
 * 再演結果 (`simulateKifu` の `KifuSimulation`) と棋譜レコードから、
 * 見どころの場面を純粋関数で導出する。乱数・現在時刻は使わない:
 * 同じ棋譜からは常に同じ一覧が得られる (決定性)。
 *
 * 定義はすべてゲーム自身の概念から導く (各定数のコメント参照):
 * 大きな連鎖 / セブンラン / ピンチ脱出の 3 種類。
 */
import { CHAIN_POPUP_MIN_LEVEL } from '../game/chainPopup'
import type { KifuSimulation } from './replay'
import type { KifuRecord } from './types'

/**
 * 「大きな連鎖」とする最小の連鎖段数 (Issue #346)。
 *
 * 根拠: 連鎖ポップアップの特別扱いは `CHAIN_POPUP_MIN_LEVEL = 2`
 * 段から始まる。その一段上を「大きな連鎖」とする。
 */
export const HIGHLIGHT_CHAIN_MIN_LEVEL = CHAIN_POPUP_MIN_LEVEL + 1

/** ハイライトの種類。 */
export type ReplayHighlightKind = 'chain' | 'sevenRun' | 'pinch'

/** ハイライト 1 件。 */
export interface ReplayHighlight {
  kind: ReplayHighlightKind
  /** 着手インデックス (0 始まり、記録順)。 */
  moveIndex: number
  /** その手の直後のステップ番号 (= moveIndex + 1)。 */
  stepIndex: number
  /** その手を打ったプレイヤー (0 始まり)。 */
  player: number
  /** 連鎖ハイライトの段数 (kind === 'chain' のときのみ)。 */
  chainLevel?: number
  /** セブンランハイライトの長さ (kind === 'sevenRun' のときのみ)。 */
  sevenRunLength?: number
  /**
   * ハイライト時刻 [ms]。リプレイ再生タイムライン上の位置として
   * `stepIndex × HIGHLIGHT_STEP_INTERVAL_MS` で定義する (導出の
   * 理由は {@link HIGHLIGHT_STEP_INTERVAL_MS} 参照)。
   */
  elapsedMs: number
}

/**
 * セブンランの長さに対する表示ラベル (純粋関数、Issue #346)。
 *
 * スコアの `sevenRunScoreForLength` の区分と同じ: 長さ 3 → `777`、
 * 4 → `7777`、5 以上 → `77777`。3 未満はセブンランではないため
 * 最小区分 (3 個) へ倒す防御はせず、長さぶんの `7` をそのまま返す
 * (0 は空文字、負値も `Math.max(0, …)` で空文字。呼び出し側は
 * sevenRunLengths 由来の 3 以上の値だけを渡す)。
 */
export function sevenRunLabel(runLength: number): string {
  const len =
    runLength >= 5 ? 5 : runLength === 4 ? 4 : runLength === 3 ? 3 : runLength
  return '7'.repeat(Math.max(0, len))
}

/**
 * 棋譜と再演結果からハイライト一覧を導出する (純粋関数、Issue #346)。
 *
 * - 大きな連鎖: その手の最大連鎖段数 (`computedOutcomes[i].chains`)
 *   が {@link HIGHLIGHT_CHAIN_MIN_LEVEL} 以上。
 * - セブンラン: その手の `moveDetails[i].sevenRunLengths` が非空なら、
 *   その最大値で 1 件。
 * - ピンチ脱出: その手で消去が発生し (`dangerBeforeClear !== null`)、
 *   かつ最初の消去直前の盤面が危険: はみ出しセルが 1 個以上
 *   (水面 y=0 より上 = 敗北条件そのものの一歩手前)、または盤面の
 *   最上段 (row 0 = 水面の直下) まで積み上がっている。
 * - 対戦ではその手を打ったプレイヤーの盤面・詳細だけで判定する
 *   (moveDetails / computedOutcomes は手単位であり、その手の
 *   プレイヤーの局面に対する値しか入っていないため自然にそうなる)。
 * - 並びは moveIndex 昇順、同手内は chain → sevenRun → pinch の順
 *   (決定的)。
 */
/**
 * ハイライト時刻のステップ間隔 [ms] (Issue #346 計画変更)。
 *
 * 棋譜形式には手ごとの実時間が記録されておらず、再演スナップ
 * ショットの `elapsedMs` は常に 0 だった (現行 PR の一覧が全件
 * 0:00 表示になる実測で判明)。そこでハイライト時刻は実時間では
 * なく **リプレイ再生タイムライン上の位置** として定義し直す:
 * `stepIndex × 800ms`。自動再生でその場面が現れる位置そのもので
 * あり、#345 の全編動画 (同じステップ駆動) のタイムラインとも
 * 一致する。
 *
 * 本値は ReplayScene の `REPLAY_STEP_INTERVAL_MS` と一致させる
 * べき値である (リプレイの自動送り間隔が変わったらこちらも
 * 合わせる)。
 */
export const HIGHLIGHT_STEP_INTERVAL_MS = 800

export function detectHighlights(
  record: KifuRecord,
  sim: KifuSimulation
): ReplayHighlight[] {
  const highlights: ReplayHighlight[] = []
  for (let i = 0; i < record.moves.length; i++) {
    const move = record.moves[i]
    const outcome = sim.computedOutcomes[i]
    const detail = sim.moveDetails[i]
    if (!outcome || !detail) continue
    const stepIndex = i + 1
    const base = {
      moveIndex: i,
      stepIndex,
      player: move.player,
      elapsedMs: stepIndex * HIGHLIGHT_STEP_INTERVAL_MS,
    }
    if (outcome.chains >= HIGHLIGHT_CHAIN_MIN_LEVEL) {
      highlights.push({ ...base, kind: 'chain', chainLevel: outcome.chains })
    }
    if (detail.sevenRunLengths.length > 0) {
      highlights.push({
        ...base,
        kind: 'sevenRun',
        sevenRunLength: Math.max(...detail.sevenRunLengths),
      })
    }
    const danger = detail.dangerBeforeClear
    if (
      danger !== null &&
      (danger.overflowCount >= 1 || danger.topmostRow === 0)
    ) {
      highlights.push({ ...base, kind: 'pinch' })
    }
  }
  return highlights
}
