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
import {
  applyGravityStep,
  applyLockedCellsGravityStep,
  clearCells,
  findClearablePositions,
  type LockedCell,
} from './board'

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

export interface SettleAfterLockOptions {
  /**
   * 重力 1 セルごとの待機時間 (ms) (Issue #107)。
   * `runChain` の `gravityStepDelayMs` と同じ値を使うこと。
   * テスト時に 0 にするためのフック。
   */
  gravityStepDelayMs?: number
  /**
   * 中断判定 (任意)。各重力ステップの直前に評価し、true ならそれ以上
   * セルを落とさずに打ち切る。リザルト表示用に盤面が凍結された場合
   * (Issue #150)、落下途中のセルが凍結後に動き続けないようにするために
   * `PlayerBoard.runBoardChain` が渡す。未指定なら最後まで落とし切る
   * (従来通り)。
   */
  shouldStop?: () => boolean
}

/**
 * ロック直後の settle: ロックしたピースのセルのうち接地していないものを
 * 1 セルずつ落として接地させる (Issue #143)。
 *
 * - mutate する (`state` と `cells` の row)。戻り値: 1 セルでも動いたか。
 * - 多セルピースはロックの瞬間に連結が解ける (Issue #143)。
 *   `lockFallingBlock` (Issue #110) はピース全体を剛体として固定するため、
 *   隙間の上に架かったセルは宙に浮いたまま盤面セルになる。本関数は
 *   そのセルだけを `applyLockedCellsGravityStep` の反復でセル単位に
 *   落とし切ってから返す。合計 7 の消去判定は接地したセルからだけ行う —
 *   落下途中のセルは本関数が完了するまで判定に一切参加しない
 *   (呼び出し側は本関数の完了後に初めて判定を始めること)。
 * - 対象はロックしたピースのセル (`cells` = `lockFallingBlock` の戻り値)
 *   だけに限定する。盤面全体へ `applyGravityStep` をかける方式は採らない:
 *   ロック前から盤面にあるセルは本関数の対象ではなく、それらに対する
 *   「判定 → 消去 → 重力」の順序は従来通り `runChain` が担う (盤面全体を
 *   先に落とし切ると、消去後の重力で初めて落ちるはずの既存セルまで
 *   判定前に落ちてしまい、連鎖の組み立てが変わってしまう)。
 * - ステップ間には `gravityStepDelayMs` (デフォルト
 *   {@link GRAVITY_STEP_DELAY_MS}) の wait を挟み、`runChain` 内の重力と
 *   同じ速さで落下が見えるようにする (Issue #107)。最初のステップで
 *   何も動かなければ wait は 1 回も入らない: 接地したセルだけのロック
 *   (1 セルピースの通常ロックを含む) では完全な no-op で、余分な
 *   遅延は発生しない。
 * - はみ出しセル (Issue #71 / #110) も対象に含むが、満杯列の上では
 *   支持が盤面最上段になるため動かず、はみ出しとして残る。水面ルールの
 *   判定材料 (はみ出し残存) は壊れない。自列に空きがある場合は
 *   `applyGravityStep` と同じ規則で 1 セルずつ沈む。
 *
 * 置き場所の判断 (Issue #143): settle は「ロックに付随する処理」であって
 * 連鎖解決 (`runChain`) 自体の契約は変えない。`runChain` は渡された盤面を
 * そのまま判定する単位であり、その順序は Issue #107 のステップ順序
 * テストが固定している。実運用で `runChain` を呼ぶのは
 * `PlayerBoard.runBoardChain` の 1 箇所だけ (対戦も VersusScene が
 * PlayerBoard 経由で呼ぶ。お邪魔 settle からの再呼び出しも同じ経路) で、
 * そちらがロック経路 (通常着地 / ハードドロップ) の共通入口になっている。
 * したがって `PlayerBoard.runBoardChain` が本関数を `runChain` の直前に
 * 実行することで、「判定は常に (ロックしたセルについては) 接地した
 * 盤面だけを見る」という不変条件が全ての実運用経路で成立する。
 * タイムアタックの 777 判定 (`mode.ts` の `is777Clear`) は `runChain` の
 * `onClear` が渡す消去位置を読むだけなので、settle 後の接地盤面に対する
 * 結果がそのまま渡り、意味は従来通り保たれる。
 */
export async function settleAfterLock(
  state: GameState,
  cells: readonly LockedCell[],
  opts: SettleAfterLockOptions = {}
): Promise<boolean> {
  const gravityStepDelayMs = opts.gravityStepDelayMs ?? GRAVITY_STEP_DELAY_MS
  let moved = false
  while (!(opts.shouldStop?.() ?? false)) {
    if (!applyLockedCellsGravityStep(state, cells)) break
    moved = true
    await delay(gravityStepDelayMs)
  }
  return moved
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
 * - 本関数は渡された盤面をそのまま判定する。ロック直後の浮いたセルを
 *   接地させる settle (Issue #143) は呼び出し側が本関数の前に
 *   {@link settleAfterLock} で済ませる前提 (実運用の呼び出しは
 *   `PlayerBoard.runBoardChain` のみで、そちらが常に行う)。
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
