/**
 * 消去・連鎖の Promise チェーン実行 (Issue #18)。
 *
 * 旧 Phaser 版は `time.delayedCall(50ms)` でコールバック再帰していたが、
 * PixiJS 移植では `await delay(ms)` で素直なループにする。`runChain` 1 回の
 * 呼び出し中は state を mutate して消去・重力・再判定を繰り返し、消去が
 * なくなったら解決する。
 *
 * 各ステップの間に `stepDelayMs` の wait を挟むのは UI 側で
 * 着水エフェクト (Issue #17) / 水中爆発 (Issue #19) を後付けする際の
 * タイミング合わせのため。本 Issue では描画は変更しないので wait の効果は
 * 見えないが、後続 Issue ですぐ意味を持つ。
 *
 * 重力は一括適用ではなく `applyGravityStep` で 1 セルずつ段階的に適用し、
 * ステップ間に `gravityStepDelayMs` (デフォルト {@link GRAVITY_STEP_DELAY_MS})
 * の wait を挟む (Issue #107)。落下が目で追える速さになり、連鎖の
 * 成立過程も見えるようになる。
 */
import type { GameState } from '../types/GameState'
import { applyGravityStep, clearCells, findClearablePositions } from './board'

/** 連鎖 1 ステップごとのデフォルト待機時間 (ms)。 */
export const CHAIN_STEP_DELAY_MS = 250

/** 重力 1 セルごとのデフォルト待機時間 (ms) (Issue #107)。 */
export const GRAVITY_STEP_DELAY_MS = 50

export interface ChainResult {
  /** 連鎖中に消えたセルの総数。 */
  totalClears: number
  /** 連鎖段数 (1 = 単発、2 = 2 連鎖、...、0 = 何も消えなかった)。 */
  chainLevel: number
}

export interface RunChainOptions {
  /** 1 ステップごとの待機時間 (ms)。テスト時に 0 にするためのフック。 */
  stepDelayMs?: number
  /**
   * 重力 1 セルごとの待機時間 (ms) (Issue #107)。
   * テスト時に 0 にするためのフック。
   */
  gravityStepDelayMs?: number
  /**
   * 消去が発生する直前 (= clearCells 呼び出しの直前) に呼ばれるコールバック。
   *
   * 引数:
   * - `positions`: 消去対象セル位置の `Set<row * cols + col>` (= board の通り
   *   `findClearablePositions` が返したそのもの)。
   * - `chainLevel`: 現在の連鎖段 (1 始まり、increment 後の値)。1 段目 = 単発、
   *   2 段目以降 = 連鎖。S13 で追加 (呼出側で `state.chainCount + 1` を推定する
   *   脆い実装を避けるため)。
   *
   * GameScene 側で各位置に水中爆発エフェクト (Issue #19) を発火するための通知フック。
   * コールバック内で state を破壊的に変更してはいけない (描画系の発火専用)。
   *
   * 何も消去がないステップ (ループ終了条件) では呼ばれない。
   */
  onClear?: (positions: Set<number>, chainLevel: number) => void
  /**
   * 1 ステップの消去 + 重力解決が終わった直後に呼ばれ、true を返すと
   * そのステップで連鎖を打ち切る (Issue #108)。
   *
   * タイムアタックの 777 達成終了に使う: 達成したステップは最後まで
   * 解決し (消去・得点・重力は通常通り)、それ以降の連鎖ステップには
   * 進まない。引数はそのステップの消去位置と連鎖段。
   */
  shouldStopAfterStep?: (positions: Set<number>, chainLevel: number) => boolean
}

/** スコア: 消去 1 セルあたりの点数 (Issue #109 で式を一本化)。 */
export const SCORE_PER_CLEARED_BLOCK = 10
/** スコア: 連鎖 1 段あたりの点数 (Issue #109 で式を一本化)。 */
export const SCORE_PER_CHAIN_LEVEL = 50

/**
 * 1 消去ステップの加点 (純粋関数、Issue #109)。
 *
 * `runChain` の加点と、スコア表示側の差分表示 (`src/game/scoreDisplay.ts`)
 * は必ずこの式を共有する。式を別々に書くと表示だけずれる事故になるため、
 * 加点が必要な箇所はすべてここを通すこと。
 */
export function scoreGainForClear(
  clearedCount: number,
  chainLevel: number
): number {
  return (
    clearedCount * SCORE_PER_CLEARED_BLOCK + chainLevel * SCORE_PER_CHAIN_LEVEL
  )
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 着水確定後の処理: 消去 → 重力 → 再判定をループ。
 *
 * - state を mutate する (`state.board`, `state.score`, `state.chainCount`)。
 * - 連鎖段数を `state.chainCount` に書き込む。最終値は最後に成立した連鎖の段数。
 *   何も消えなければ 0 にリセット。
 * - スコアリングは旧スリーセブン準拠: `消去数 * 10 + 連鎖段数 * 50`。
 * - 各ステップ間で `stepDelayMs` 待機する (デフォルト {@link CHAIN_STEP_DELAY_MS})。
 * - 重力は `applyGravityStep` で 1 セルずつ適用し、ステップ間で
 *   `gravityStepDelayMs` 待機する (デフォルト {@link GRAVITY_STEP_DELAY_MS})。
 */
export async function runChain(
  state: GameState,
  opts: RunChainOptions = {}
): Promise<ChainResult> {
  const stepDelayMs = opts.stepDelayMs ?? CHAIN_STEP_DELAY_MS
  const gravityStepDelayMs = opts.gravityStepDelayMs ?? GRAVITY_STEP_DELAY_MS

  let chainLevel = 0
  let totalClears = 0

  // 連鎖外: chainCount は 0 から開始。最終的に消去なしなら 0 のまま。
  state.chainCount = 0

  while (true) {
    const positions = findClearablePositions(state)
    if (positions.size === 0) break

    chainLevel++

    // 消去の直前に 1 ステップ wait (= 着水エフェクト → 爆発の溜め)。
    await delay(stepDelayMs)

    // 消去直前に通知フック (#19): GameScene 側で位置情報を元に泡を発火する。
    // clearCells 後だと位置情報が失われるので必ずここで呼ぶ。
    // S13: chainLevel (increment 後の値 = 「現在の連鎖段」) も引数で渡す。
    opts.onClear?.(positions, chainLevel)

    const cleared = clearCells(state, positions)
    totalClears += cleared
    state.score += scoreGainForClear(cleared, chainLevel)
    state.chainCount = chainLevel

    // 重力の直前に 1 ステップ wait (= 爆発演出の見せ場)。
    await delay(stepDelayMs)

    // 重力は 1 セルずつ段階的に適用する (Issue #107)。ステップ間に
    // gravityStepDelayMs 待機し、動かなくなったステップの後には
    // 待機しない (次ループの再判定へすぐ進む)。
    while (applyGravityStep(state)) {
      await delay(gravityStepDelayMs)
    }

    // Issue #108: 打ち切り判定 (タイムアタックの 777 達成など)。
    // ステップの解決が完了したこの時点でだけ判定し、途中では止めない。
    if (opts.shouldStopAfterStep?.(positions, chainLevel)) break
  }

  return { totalClears, chainLevel }
}
