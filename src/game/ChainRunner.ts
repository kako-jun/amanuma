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
  findClearGroups,
  type ClearGroup,
  type LockedCell,
} from './board'

export type { ClearGroup }

/** 連鎖 1 ステップごとのデフォルト待機時間 (ms)。 */
export const CHAIN_STEP_DELAY_MS = 250

/** 重力 1 セルごとのデフォルト待機時間 (ms) (Issue #107)。 */
export const GRAVITY_STEP_DELAY_MS = 50

export interface ChainResult {
  /** 連鎖中に消えたセルの総数。 */
  totalClears: number
  /** 連鎖段数 (1 = 単発、2 = 2 連鎖、...、0 = 何も消えなかった)。 */
  chainLevel: number
  /**
   * `shouldStop` により途中で打ち切られたか (Issue #200)。
   * true の場合、その時点までの消去・加点は確定しているが連鎖は
   * 完了していない。呼び出し側は完了した連鎖と区別して扱うこと
   * (例: リザルト凍結で打ち切られた連鎖は終了判定を行わない)。
   * 打ち切られなかった場合はフィールド自体が無い (従来形と同一)。
   */
  stopped?: boolean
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
   *   `findClearablePositions` が返したそのもの = `groups` の和集合)。
   * - `chainLevel`: 現在の連鎖段 (1 始まり、increment 後の値)。1 段目 = 単発、
   *   2 段目以降 = 連鎖。S13 で追加 (呼出側で `state.chainCount + 1` を推定する
   *   脆い実装を避けるため)。
   * - `groups`: このステップの消去グループ一覧 (Issue #166、`findClearGroups`
   *   の戻り値そのもの)。スコア表示側が実加点と同じ
   *   {@link scoreGainForClear} を計算するために使う。
   *
   * GameScene 側で各位置に水中爆発エフェクト (Issue #19) を発火するための通知フック。
   * コールバック内で state を破壊的に変更してはいけない (描画系の発火専用)。
   *
   * 何も消去がないステップ (ループ終了条件) では呼ばれない。
   */
  onClear?: (
    positions: Set<number>,
    chainLevel: number,
    groups: readonly ClearGroup[]
  ) => void
  /**
   * 中断判定 (任意、Issue #200)。`settleAfterLock` の `shouldStop`
   * と同じパターン: ループ先頭・各待機の後 (消去前・重力前・重力
   * ループ内) で評価し、true ならそれ以上消去・重力を進めずに
   * 打ち切る (戻り値の `stopped` が true になる)。リザルト表示用に
   * 盤面が凍結された場合 (Issue #150)、連鎖の残りが凍結後に
   * リザルト背面で進み続けないようにするために
   * `PlayerBoard.runBoardChain` が渡す。未指定なら最後まで解く
   * (従来通り)。
   */
  shouldStop?: () => boolean
  // Issue #148: タイムアタックの 777 達成で連鎖を打ち切る
  // shouldStopAfterStep は廃止された (777 は通常の消去として扱い、
  // クリア判定は連鎖完了後に PlayerBoard が行う)。
}

// ----------------------------------------------------------------------
// スコアリング (Issue #166 で全面改定、式の一本化は Issue #109 の原則を維持)
//
// 調整可能な数値はすべてこのブロックの名前付き定数に集約する。
// ----------------------------------------------------------------------

/**
 * スコア: 合計 7 グループの基本点の係数。
 * 基本点 = (使ったブロック数)² × 本係数 (2 個 = 80、3 個 = 180、
 * 4 個 = 320、5 個 = 500)。
 */
export const SCORE_GROUP_BASE_PER_BLOCK_SQUARED = 20

/**
 * スコア: 同時消しボーナスの係数。同じステップで G ≥ 2 グループが
 * 消えたら、そのステップのグループ基本点合計に
 * `(1 + 本係数 × (G − 1))` を掛ける (控えめなボーナス)。
 */
export const SCORE_SIMULTANEOUS_BONUS_PER_EXTRA_GROUP = 0.5

/** スコア: 7 連続 3 個 ("777") のグループ基本点 (通常の基本点を置き換える)。 */
export const SCORE_SEVEN_RUN_3 = 600
/** スコア: 7 連続 4 個 ("7777") のグループ基本点 (通常の基本点を置き換える)。 */
export const SCORE_SEVEN_RUN_4 = 2000
/**
 * スコア: 7 連続 5 個以上 ("77777") のグループ基本点 (通常の基本点を
 * 置き換える)。5 個以上はすべてこの最高区分で、長さでは増えない。
 */
export const SCORE_SEVEN_RUN_5_OR_MORE = 6000

/**
 * 連鎖倍率 (純粋関数、Issue #166): 段数 n に対して n(n+1)/2。
 * L1 = ×1、L2 = ×3、L3 = ×6、L4 = ×10、L5 = ×15。同時消しボーナス
 * より連鎖が明確に得になるよう、スコアの主軸はこの倍率が担う。
 * 1 未満・非有限の段数は ×0 として扱う (実運用では段数は 1 以上)。
 */
export function chainMultiplierForLevel(chainLevel: number): number {
  if (!Number.isFinite(chainLevel) || chainLevel < 1) return 0
  const n = Math.floor(chainLevel)
  return (n * (n + 1)) / 2
}

/**
 * 同時消し倍率 (純粋関数、Issue #166): グループ数 G に対して
 * G ≤ 1 なら ×1、G ≥ 2 なら ×(1 + 0.5 × (G − 1))。
 */
export function simultaneousMultiplierForGroupCount(
  groupCount: number
): number {
  if (!Number.isFinite(groupCount) || groupCount <= 1) return 1
  return (
    1 + SCORE_SIMULTANEOUS_BONUS_PER_EXTRA_GROUP * (Math.floor(groupCount) - 1)
  )
}

/**
 * 7 連続の長さに対する置き換え基本点 (純粋関数、Issue #166)。
 * 3 → 600、4 → 2000、5 以上 → 6000。3 未満・非有限は null
 * (7 連続グループではない)。
 */
export function sevenRunScoreForLength(runLength: number): number | null {
  if (!Number.isFinite(runLength) || runLength < 3) return null
  if (runLength === 3) return SCORE_SEVEN_RUN_3
  if (runLength === 4) return SCORE_SEVEN_RUN_4
  return SCORE_SEVEN_RUN_5_OR_MORE
}

/**
 * グループ 1 件の基本点 (純粋関数、Issue #166)。
 *
 * - 7 連続グループ: {@link sevenRunScoreForLength} で通常の基本点を
 *   置き換える (長さが不正な場合は通常計算へフォールバックする防御)。
 * - 合計 7 グループ: (ブロック数)² × {@link SCORE_GROUP_BASE_PER_BLOCK_SQUARED}。
 * - お邪魔由来のブロックは通常ブロックと区別しない (由来は見ない、
 *   Issue #159 / #166)。
 */
export function groupBaseScore(group: ClearGroup): number {
  if (group.isSevenRun && group.sevenRunLength !== null) {
    const replaced = sevenRunScoreForLength(group.sevenRunLength)
    if (replaced !== null) return replaced
  }
  return (
    group.blockCount * group.blockCount * SCORE_GROUP_BASE_PER_BLOCK_SQUARED
  )
}

/**
 * 1 消去ステップの加点 (純粋関数、Issue #109 の一本化 + Issue #166 の式)。
 *
 * 加点 = (各グループの基本点の合計)
 *      × 同時消し倍率 (グループ数 G)
 *      × 連鎖倍率 (段数 n の n(n+1)/2)。
 *
 * `runChain` の加点と、スコア表示側の差分表示 (`src/game/scoreDisplay.ts`
 * 経由で再エクスポート) は必ずこの関数を共有する。式を別々に書くと
 * 表示だけずれる事故になるため、加点が必要な箇所はすべてここを通すこと。
 * グループが無ければ加点は 0。
 */
export function scoreGainForClear(
  groups: readonly ClearGroup[],
  chainLevel: number
): number {
  if (groups.length === 0) return 0
  const baseTotal = groups.reduce((sum, g) => sum + groupBaseScore(g), 0)
  const gain =
    baseTotal *
    simultaneousMultiplierForGroupCount(groups.length) *
    chainMultiplierForLevel(chainLevel)
  // 倍率は 0.5 刻み・基本点は 20 の倍数 (7 連続は 200 の倍数) のため
  // 数学的には常に整数になるが、浮動小数の誤差を丸めて整数で返す。
  return Math.round(gain)
}

/**
 * スコア: お邪魔送信量のしきい値ラダー (Issue #166 改定、kako 決定
 * 2026-12-12)。1 手 (1 ロックから始まる連鎖シーケンス全体) の合計
 * スコアが到達したしきい値の数が、相手へ送るお邪魔の個数になる。
 * 連鎖段数や消去数からは決まらない。しきい値は:
 * 1 個目 = {@link GARBAGE_FIRST_THRESHOLD}、2 個目 =
 * {@link GARBAGE_SECOND_THRESHOLD}、3 個目以降は
 * {@link GARBAGE_THRESHOLD_STEP} ごと (2000, 3000, ...)。
 * (当初の「floor(合計 / 1000)」案は kako の修正でラダーに置き換わった:
 * 1000 到達は 2 個目であり、最初のハードルはもっと低くする。)
 */
export const GARBAGE_FIRST_THRESHOLD = 200
/** スコア: お邪魔 2 個目のしきい値 (Issue #166 改定)。 */
export const GARBAGE_SECOND_THRESHOLD = 1000
/** スコア: お邪魔 3 個目以降のしきい値間隔 (Issue #166 改定)。 */
export const GARBAGE_THRESHOLD_STEP = 1000

/**
 * 1 手の合計スコアからお邪魔送信量を決める (純粋関数、Issue #166 改定)。
 *
 * 到達したしきい値の数: 200 未満 → 0、200〜999 → 1、1000〜1999 → 2、
 * 以降 1000 ごとに +1 (例: 2000 → 3、6000 → 7)。負・非有限のスコアは
 * 0 個として扱う (防御)。呼び出し側 (PlayerBoard) は連鎖シーケンスの
 * 全ステップの加点を合計してから本関数を 1 回だけ適用すること —
 * ステップごとに適用すると合計が合わなくなる。
 */
export function garbageCountForMoveScore(moveScore: number): number {
  if (!Number.isFinite(moveScore) || moveScore < GARBAGE_FIRST_THRESHOLD) {
    return 0
  }
  if (moveScore < GARBAGE_SECOND_THRESHOLD) return 1
  // 2 個目 (SECOND) 到達済み。以降は STEP ごとに +1。
  return (
    2 +
    Math.floor((moveScore - GARBAGE_SECOND_THRESHOLD) / GARBAGE_THRESHOLD_STEP)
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
 * タイムアタックのクリア判定 (Issue #148) は、settle 後の接地盤面に
 * 対して `runChain` が連鎖を実行した後、`PlayerBoard` が
 * `isTimeAttackCleared` で盤面に残る 7 の有無を見て行う。777 の消去は
 * 通常の消去として扱われ、それ自体ではクリアにならない。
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
 * - スコアリングは Issue #166 の式 ({@link scoreGainForClear}):
 *   グループ基本点の合計 × 同時消し倍率 × 連鎖倍率 (n(n+1)/2)。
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
  let stopped = false
  const shouldStop = (): boolean => opts.shouldStop?.() ?? false

  // 連鎖外: chainCount は 0 から開始。最終的に消去なしなら 0 のまま。
  state.chainCount = 0

  while (true) {
    // Issue #166: 検出はグループ単位が正本。平坦な位置集合はその和集合で、
    // 従来の消費者 (onClear / clearCells) へは
    // 従来通り位置集合を渡す。
    const groups = findClearGroups(state)
    if (groups.length === 0) break
    // 中断判定 (Issue #200): 消去グループが残っている場合にだけ
    // 評価する。グループが尽きた時点で連鎖は完了しており、その
    // 後に凍結されても「完了した連鎖」として扱う (呼び出し側の
    // 終了判定は通常通り行われる。同時達成の意味論 TD108-VS-05)。
    if (shouldStop()) {
      stopped = true
      break
    }
    const positions = new Set<number>()
    for (const group of groups) {
      for (const key of group.positions) positions.add(key)
    }

    chainLevel++

    // 消去の直前に 1 ステップ wait (= 着水エフェクト → 爆発の溜め)。
    await delay(stepDelayMs)

    // 待機中に凍結されたら、この段の消去自体を始めない (Issue #200)。
    if (shouldStop()) {
      stopped = true
      chainLevel--
      break
    }

    // 消去直前に通知フック (#19): GameScene 側で位置情報を元に泡を発火する。
    // clearCells 後だと位置情報が失われるので必ずここで呼ぶ。
    // S13: chainLevel (increment 後の値 = 「現在の連鎖段」) も引数で渡す。
    // Issue #166: groups も渡し、表示側が実加点と同じ式で差分を計算できる
    // ようにする。
    opts.onClear?.(positions, chainLevel, groups)

    const cleared = clearCells(state, positions)
    totalClears += cleared
    state.score += scoreGainForClear(groups, chainLevel)
    state.chainCount = chainLevel

    // 重力の直前に 1 ステップ wait (= 爆発演出の見せ場)。
    await delay(stepDelayMs)

    // 待機中に凍結されたら重力へ進まない (Issue #200)。
    if (shouldStop()) {
      stopped = true
      break
    }

    // 重力は 1 セルずつ段階的に適用する (Issue #107)。ステップ間に
    // gravityStepDelayMs 待機し、動かなくなったステップの後には
    // 待機しない (次ループの再判定へすぐ進む)。凍結されたら
    // 重力の途中でも打ち切る (Issue #200)。
    while (applyGravityStep(state)) {
      if (shouldStop()) {
        stopped = true
        break
      }
      await delay(gravityStepDelayMs)
      if (shouldStop()) {
        stopped = true
        break
      }
    }
    if (stopped) break
  }

  // stopped は打ち切られた場合だけ付ける (完了した連鎖の戻り値は
  // 従来と完全に同じ形に保ち、既存の消費者の等価判定を壊さない)。
  const result: ChainResult = { totalClears, chainLevel }
  if (stopped) result.stopped = true
  return result
}
