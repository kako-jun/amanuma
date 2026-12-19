/**
 * プレイヤー単位の盤面 (Issue #21)。
 *
 * 旧 `GameScene` の「物理ステップ → 着水検知 → 連鎖 → スポーン」フローを
 * **1 プレイヤー分** のロジックに切り出したもの。シングル (`GameScene`) と
 * 対戦 (`BattleScene`) の両方で再利用するのが目的。
 *
 * 責務:
 * - GameState の保持と毎フレームの物理/連鎖進行
 * - レイアウト (BoardRenderer / WaterSurface / BubbleParticleSystem / BeakerFrame の
 *   生成・レイヤー配置・破棄) と各サブシステムの統括
 * - 演出 (波紋・泡・横揺れ) は `BoardEffects` に委譲し、意味のあるイベント
 *   (`onEnterWater` / `onLand` / `onClear`) を発火するだけにする (Issue #57 / #68)
 * - 連鎖時の clear 演出フックと、(対戦用) 消去数の通知
 * - 終端への遷移検知 (タイムアタックは 7 全消しで cleared、Issue #148。
 *   それ以外は水面ルールの gameover のみ、Issue #83)
 *
 * 外部 (`GameScene` / `BattleScene`) は次を行う:
 * - `update(deltaMS)` を毎フレーム呼ぶ
 * - `attachInputs` で 1 プレイヤー分の入力 (left/right/drop) を流す
 * - `onGameOver` / `onChain` でゲーム進行を観測する
 * - `destroy()` で後片付け
 *
 * `Container` を継承するのは BoardRenderer / WaterSurface / BubbleParticleSystem を
 * 1 つの座標系にまとめてシーン (= world ローカル) に置きやすくするため。
 */
import type { Ticker } from 'pixi.js'
import { Container } from 'pixi.js'
import type {
  BlockValue,
  FallingBlock,
  GameState,
  PieceCell,
  QueuedPiece,
} from '../types/GameState'
import { CELL_SIZE } from '../constants/colors'
import { BoardRenderer } from './BoardRenderer'
import { ChainPopup, CHAIN_POPUP_CENTER_Y_RATIO } from './ChainPopup'
import { CHAIN_POPUP_MIN_LEVEL } from '../game/chainPopup'
import { NextPanel } from './NextPanel'
import { BeakerFrame } from './effects/BeakerFrame'
import { BeakerPlate } from './effects/BeakerPlate'
import { BoardEffects } from './effects/BoardEffects'
import { BubbleParticleSystem } from './effects/BubbleParticleSystem'
import { CondensationSystem } from './effects/CondensationSystem'
import { SplashDropletSystem } from './effects/SplashDropletSystem'
import { WaterSurface } from './effects/WaterSurface'
import {
  freeFallVelocityAtRow,
  stepUnderwaterPhysics,
} from '../physics/UnderwaterPhysics'
import {
  canMoveFallingTo,
  countSevens,
  findLandingRow,
  lockFallingBlock,
  type LockedCell,
} from '../game/board'
import {
  garbageCountForMoveScore,
  runChain,
  scoreGainForClear,
  settleAfterLock,
  type ClearGroup,
} from '../game/ChainRunner'
import { dropGarbageValues, type GarbagePlacement } from '../game/garbage'
import {
  lockDelayOnRestore,
  refreshLockDelayOnAction,
  stepLockDelay,
} from '../game/lockDelay'
import { advanceElapsedMs, isTimeAttackCleared } from '../game/mode'
import {
  consumeSevenRunClears,
  evaluateProblemGoal,
  findSevenRunKeys,
} from '../game/problem'
import type {
  ProblemAttemptOutcome,
  ProblemGoal,
  ProblemMove,
} from '../types/Problem'
import {
  fallingCells,
  fallingLowestRow,
  inferPieceShape,
  pieceBottomCell,
  pieceMaxDCol,
  pieceMaxDRow,
  pieceMinDCol,
  pieceMinDRow,
  rotateFallingBlock,
  type RotateDirection,
} from '../game/piece'
import {
  AIR_PHASE_MS,
  SPAWN_ROW,
  WATER_ENTRY_ROW,
  enteredWater,
  hasEnteredWater,
  spawnColumn,
  spawnNextBlock,
} from '../game/spawn'
import { DROP_BOOST_VELOCITY, FAST_FALL_VELOCITY } from '../input/constants'
import type { PreviewPose } from '../game/nextAnimation'
import { NEXT_PANEL_GAP_PX, type BackdropContext } from './layout'
import type { SoundManager } from '../audio/SoundManager'

export interface PlayerBoardCallbacks {
  /**
   * 1 連鎖ステップで消去が発生した際に呼ばれる。
   * 引数は消去数 (= clearCells の戻り値ではなく positions.size。
   * 着水演出側で十分な精度。対戦のお邪魔送信に使う) と連鎖段と、
   * そのステップの消去グループ一覧 (Issue #166、スコア表示側が
   * 実加点と同じ `scoreGainForClear` を計算するために使う)。
   */
  onChain?: (
    clearedCount: number,
    chainLevel: number,
    groups: readonly ClearGroup[]
  ) => void
  /**
   * 1 手 (1 ロックから始まる連鎖シーケンス全体) が完了し、その手の
   * お邪魔送信量が `pendingGarbageOut` へ確定した直後に呼ばれる
   * (Issue #166 改定)。対戦側 (BattleScene) はここで
   * `consumePendingGarbage()` して相手へ転送する。シーケンスが
   * gameover / タイムアタック達成で終わる場合も、終了通知
   * (onGameOver / onTimeAttackComplete) より前に 1 回だけ呼ばれる。
   * state 差し替えで中断されたシーケンスでは呼ばれない (旧手の
   * お邪魔を新しい対局へ持ち越さない)。
   */
  onMoveComplete?: () => void
  /**
   * gameover (= 水面ルール: はみ出しブロックが連鎖確定後も残った) 遷移した
   * 直後に呼ばれる (対戦の敗北通知用)。
   */
  onGameOver?: () => void
  /**
   * タイムアタック (= お題ゲーム) で盤面の 7 をすべて消してクリアし、
   * ランが終了した直後に呼ばれる (Issue #148)。status は `'cleared'`
   * (終端) に確定済みで、経過時間は `state.elapsedMs` が結果になる。
   * シングルは結果表示、対戦はクリアした側の勝ちとして扱う。
   */
  onTimeAttackComplete?: () => void
  /**
   * ピースがロックされた瞬間に 1 回だけ呼ばれる (Issue #168、棋譜記録用)。
   *
   * 通常着地 (ロックディレイ満了) とハードドロップの両ロック経路から、
   * 連鎖シーケンスが始まる前に発火する。引数はロック時のアンカー列・
   * アンカー行 (固定に実際に使われた行) と、最終セル配置 (アンカー
   * 相対の値・オフセット)。lock が no-op だった場合は呼ばれない
   * (代わりに {@link PlayerBoardCallbacks.onNoOpLockSequence})。
   * 観測専用で、ゲームの挙動には一切影響しない。
   */
  onPieceLocked?: (
    cells: readonly PieceCell[],
    anchorCol: number,
    anchorRow: number
  ) => void
  /**
   * ロックが全体 no-op だったのに連鎖シーケンスが起動する際に呼ばれる
   * (Issue #168 レビュー #4、棋譜記録用)。
   *
   * lock が no-op (はみ出し重複での固定拒否) でも `startChainSequence`
   * は起動し、保留お邪魔の settle・消去・スコア・お邪魔送信が起こり
   * うる。その結果を棋譜に残すため、固定を試みたピース (固定され
   * なかった落下ブロックそのもの) のセル配置・アンカー列・試みた
   * アンカー行を、シーケンス開始前に 1 回通知する。観測専用。
   */
  onNoOpLockSequence?: (
    cells: readonly PieceCell[],
    anchorCol: number,
    anchorRow: number
  ) => void
  /**
   * 新しいピースがスポーンした直後に呼ばれる (Issue #168、棋譜記録用)。
   *
   * 初期化時の初期ピースと、連鎖シーケンス末尾の次ピーススポーンの
   * 両方で発火する。スポーンは「前の手の連鎖・お邪魔落下が全て終わった」
   * 境界でもあるため、観測側はこの発火で前の手を確定できる。
   */
  onPieceSpawned?: (piece: QueuedPiece) => void
  /**
   * 保留お邪魔がターン境界で盤面へ実際に落ちた際に呼ばれる
   * (Issue #168、棋譜記録用)。settle 試行 (配置 → 連鎖 → 再配置の
   * 1 周) ごとに 1 回発火し、引数はその試行で盤内に入った配置
   * (値 + 割り当て列、配置順)。盤内に入らなかった分は含まれない。
   * 試行の境界と列まで観測するのは、値の並びだけでは再生時に
   * 列割り当てが再現できないため (PR #171 レビュー round 3)。
   */
  onGarbageDropped?: (placements: readonly GarbagePlacement[]) => void
  /**
   * 問題挑戦 (Issue #169) の終了通知。目標達成 = 成功、目標の失敗条件
   * 成立 = 失敗で呼ばれ、status は 'cleared' (成功) / 'gameover' (失敗)
   * に確定済み。問題が設定されていない通常プレイでは呼ばれない
   * (通常モードに問題の終了条件は一切持ち込まない、Issue #148)。
   */
  onProblemEnd?: (outcome: ProblemAttemptOutcome) => void
}

/**
 * プレイヤー単位の盤面シーン。
 *
 * `addChild()` で BoardRenderer などを直接子に持つため、外部からの座標は
 * 「盤面の左上 = (0, 0)」を基準にすれば良い。
 */
export class PlayerBoard extends Container {
  private state: GameState | null = null
  private renderer: BoardRenderer | null = null
  private beaker: BeakerFrame | null = null
  /** 写実プレート (v2): 写真スプライト + コースティクス overlay。 */
  private plate: BeakerPlate | null = null
  /**
   * 演出統括 (Issue #57)。WaterSurface / BubbleParticleSystem を所有し、
   * spawn / land / clear のイベント発火と毎フレーム更新を引き受ける。
   * PlayerBoard 側から emitBubbles / splash / shake を直叩きしない。
   */
  private boardEffects: BoardEffects | null = null
  /**
   * ビーカー外側ガラスの結露 (Issue #82 第2期)。プレート前面より前に
   * 重ねる装飾レイヤーで、盤面ロジックとは無関係に自律で動く。
   * プレート写真が無い環境 (テスト等) では生成しない。
   */
  private condensation: CondensationSystem | null = null
  /** Next 表示 (Issue #68)。盤面右側に次の 2 つをラベルなしで出す (Issue #73)。 */
  private nextPanel: NextPanel | null = null
  /**
   * 連鎖ポップアップ (Issue #44)。2 連鎖以上で自盤面中央に出る
   * 一過性のニキシー提示。最前面に置くため initWithState で
   * 最後に addChild する。リプレイ (snapRenderer) では生成しない
   * (リプレイは読み取り専用表示で、進行は手数インジケータが担う)。
   */
  private chainPopup: ChainPopup | null = null
  /**
   * Next キュー進行シグナルを既に伝えた落下ブロック (Issue #103 レビュー
   * must-1)。
   *
   * キューが進んだかどうかはキューの値からは判別できない (`[v, v] →
   * [v, v]` のような同値進行がありうる) ため、update が「新しい
   * fallingBlock オブジェクトが現れた = spawnNextBlock が実際に
   * スポーンした」ことを検知して NextPanel.setQueue へ `advanced` で
   * 明示的に伝える。本フィールドはシグナル済みのブロックを記録し、
   * 同じブロックに対して二重にシグナルしない (毎フレームの setQueue で
   * アニメーションが再始動しないための保証)。initWithState で初期
   * ブロックにリセットするため、初期表示が進行と誤認されることもない。
   */
  private advanceSignalledFor: FallingBlock | null = null
  /**
   * 着水検知用: 前フレームのピース最下セルの行 (Issue #68 / #110)。
   * スポーン / 初期化のたびに現在行でリセットし、水面通過を一度だけ検知する。
   * 多セルピースではアンカー行ではなく最も下のセルの行で判定する。
   */
  private prevFallingRow: number | null = null
  /**
   * 着水スプラッシュを発火済みの落下ブロックの参照 (Issue #110 レビュー
   * round3)。着水判定は最下セルの行のエッジ検知だが、着水後に回転で
   * 最下セルが水面より上へ戻る (L/J の縦→平たい回転) と、再び跨いだ
   * ときに同じピースで二重に発火してしまう。そのため発火はピース
   * (オブジェクト参照) ごとに最大 1 回にラッチする。スポーンされる
   * ピースは毎回新しいオブジェクトなので、次のピースでは自然に
   * 再び発火できる (fast-fall ラッチの参照束縛と同じ考え方, Issue #105)。
   * initWithState でリセットする。
   */
  private enteredWaterBlock: FallingBlock | null = null
  /**
   * ロック直後の settle 対象セル (Issue #143)。
   *
   * `lockFallingBlock` が固定したセルの位置一覧を着地パス (update /
   * tryHardDrop) がここへ記録し、`runBoardChain` が連鎖開始前に消費して
   * `settleAfterLock` へ渡す。GameState には持たせない実行時情報
   * (codec 対象外) で、initWithState でリセットする。lock が no-op
   * だった場合は記録されず、settle も起きない。
   */
  private pendingSettleCells: LockedCell[] | null = null
  /**
   * 空中フェーズの残り時間 (ms, Issue #71)。
   *
   * GameState には持たせない。復元時は fallingBlock.row から導出する:
   * `row <= SPAWN_ROW` なら空中フェーズ (タイマーは全量リセット = 安全側)、
   * 水中 (`row > SPAWN_ROW`) なら落下フェーズ (残り 0)。これにより
   * gameStateCodec の形式を変えずに復元で壊れない。
   * 進行は update 内 (status='playing' かつ非連鎖時のみ呼ばれる経路) でのみ
   * 減らすため、ポーズ中・連鎖中は自然に止まる。
   */
  private airPhaseRemainingMs: number = 0
  /**
   * ロックディレイの残り時間 (ms, Issue #141)。
   *
   * 着地しても即固定せず、このタイマーが尽きるまで固定を遅らせる。
   * 進行・リセット・キャンセルの計算は純粋関数 (`src/game/lockDelay.ts`)
   * に委ね、ここでは「残り時間」と「対象ブロックの参照」の保持だけを行う。
   *
   * 空中フェーズタイマーと同じく GameState には持たせないランタイム状態。
   * 復元時は `initWithState` が `lockDelayOnRestore` で導出する (着地済み
   * なら全量で再開 = 安全側)。対象ブロック (`lockDelayBlock`) への束縛は
   * fast-fall ラッチ (Issue #105) と同じ考え方で、ブロックが差し替わったら
   * update 側の照合で持ち越しを解除するため、次のピースへタイマーが
   * 漏れることは構造的にない。
   */
  private lockDelayRemainingMs: number | null = null
  /** ロックディレイが対象とする落下ブロックの参照 (Issue #141)。 */
  private lockDelayBlock: FallingBlock | null = null
  /**
   * 復元で導出されたタイマーの着地フィードバックが未発火か (Issue #141)。
   *
   * `initWithState` で着地済みと導出されたピースは、タイマーが始動済みの
   * 状態で復元されるため `stepLockDelay` の `justGrounded` が立たない。
   * そのままだと着地音・着地演出が永久に発火しないため、復元時に本
   * フラグを立て、最初の接地 update で着地フィードバックを 1 回だけ
   * 発火させる (タイマー全量での再開 = 安全側、という復元方針と対)。
   */
  private lockDelayClickPending: boolean = false
  /**
   * fast-fall ラッチ (Issue #84)。tryDrop で立ち、着地・スポーン・
   * 初期化で解除される。立っている間は毎 update の物理ステップ前に
   * fallingBlock.velocity が FAST_FALL_VELOCITY を下回らないよう
   * 引き上げる。解除漏れがあると次のブロックが勝手に高速落下する
   * ため、解除箇所は着地パス (update / tryHardDrop) とスポーン継続、
   * initWithState に限定して管理する。
   *
   * Issue #105: ラッチは立てた時点の落下ブロック (`fastFallLatchBlock`)
   * に束縛する。update 側で現在の fallingBlock と参照が一致しない
   * ラッチは持ち越しとみなして解除するため、どの経路でブロックが
   * 差し替わっても次のブロックへは構造的に漏れない。
   */
  private fastFallLatched: boolean = false
  /**
   * ラッチが対象とする落下ブロックの参照 (Issue #105)。
   * tryDrop がラッチと対で記録する。null のままラッチが立っている
   * 場合は (外部からの直接セット等) 現在の落下ブロックを対象として
   * 引き継ぐ。
   */
  private fastFallLatchBlock: FallingBlock | null = null
  /**
   * 長押し fast-fall (Issue #105)。startFastFall で立ち、endFastFall
   * (ポインタを離す/キャンセル) か着地・スポーン・初期化で解除される。
   * ラッチと違い「押している間だけ」が意味論であり、対象ブロック
   * (`fastFallHeldBlock`) の参照が変わったら update 側で適用しない。
   */
  private fastFallHeld: boolean = false
  /** 長押し fast-fall が対象とする落下ブロックの参照 (Issue #105)。 */
  private fastFallHeldBlock: FallingBlock | null = null
  private isChaining: boolean = false
  /**
   * 現在 `isChaining` を所有している連鎖シーケンスの ID (Issue #87 レビュー S2)。
   *
   * `startChainSequence` が起動のたびに単調増加の ID を割り当てて記録し、
   * 継続側は「自分の ID が現在の所有者であるときだけ」フラグを落とす。
   * リスタートで state が差し替わった後に旧連鎖の継続が走っても、所有者は
   * 再初期化で 0 に戻っている (または新 state の連鎖が新しい ID で所有して
   * いる) ため、旧継続が新連鎖のフラグを誤って落とすことはない。
   */
  private chainSeq: number = 0
  /** 連鎖シーケンス ID の発番カウンタ (0 は「所有者なし」専用)。 */
  private chainSeqCounter: number = 0
  /**
   * 連鎖シーケンスの静定待ち (Issue #168 レビュー #3)。
   * `whenChainSequenceQuiescent` の解決待ちリストで、シーケンス終了
   * (endChainSequence) / 再初期化 / 破棄のいずれかで全て解決する。
   */
  private chainQuiescentWaiters: (() => void)[] = []
  /** 連鎖中に「あとで送るお邪魔」のキュー。対戦時に相手に伝えるための一時バッファ。 */
  private pendingGarbageOut: number = 0
  /**
   * 問題の目標 (Issue #169)。null の間は通常プレイで、777 系の特別消去が
   * 成立してもランは終わらない (Issue #148)。setProblemGoal で設定した
   * ときだけ、連鎖シーケンスの確定時点で目標評価を行う。
   */
  private problemGoal: ProblemGoal | null = null
  /** 現在の連鎖シーケンス中に 777 系特別消去が成立したか (Issue #169)。 */
  private problemSevenRunInSequence = false
  /**
   * make777 帰属ゲートの「未消費」集合 (Issue #200): ラン開始時点の
   * 盤面に既に存在していた 7 連続の正規キーのうち、まだ一度も
   * 消えていないもの。
   *
   * 開始時点で揃っている 777 はプレイヤーが作ったものではないため、
   * それがそのまま消えても成功に数えない。ただし消えた時点でその
   * キーは消費され、後で同じセル位置にプレイヤーが新たに形成した
   * 777 は成功に数える (規則と消費の遷移は純粋層の
   * `consumeSevenRunClears` が担う)。本集合はラン単位の状態で、
   * スナップショットは「目標が設定されている間の initWithState」と
   * 「state がある状態での setProblemGoal」で取り直し、その後は
   * ランの全シーケンスを通して消費が進む: 実運用 (main.ts) は
   * 目標設定 → initWithState の順だが、テスト等の逆順でも開始盤面を
   * 指すよう両経路で取る。リスタートは新しい state で
   * initWithState されるため、そのたびに新しい開始盤面で取り直される。
   */
  private problemPendingSevenRunKeys: Set<string> = new Set()

  /** ラン開始時点の 7 連続スナップショットを取り直す (Issue #200)。 */
  private snapshotInitialSevenRuns(state: GameState): void {
    this.problemPendingSevenRunKeys =
      this.problemGoal !== null ? findSevenRunKeys(state) : new Set()
  }
  /**
   * 使用手数 (= ロックが成立したピース数、Issue #169 で問題用に導入、
   * Issue #176 で全ランの記録へ一般化)。
   *
   * これが手数の単一の真実である: 加算は {@link recordLockedMove} の
   * 1 箇所だけで、通常着地・ハードドロップの両ロック経路がそこを通る。
   * 棋譜レコーダ (Issue #168) の手リストや問題の手リストは同じ関数の
   * 副産物であり、表示側が数え直すことはない。値は `state.moves`
   * (GameState のプリミティブ) へも書き戻し、セーブ / 復元で往復する:
   * `initWithState` は `state.moves` から本値を復元するため、復元した
   * ランの表示は保存時点の手数から続き、0 へ戻ることはない
   * (Issue #176 以前のセーブはフィールド自体が無いため 0 から始まる)。
   */
  private movesUsed = 0
  /** 問題挑戦の手リスト (棋譜互換、Issue #168 / #169)。 */
  private lockedMoves: ProblemMove[] = []
  /**
   * スポーン補充のピースソース (Issue #169)。
   * シード付き・問題プレイでは決定的なソースを差し替え、通常プレイでは
   * 未設定 (従来通り Math.random 生成) のままにする。
   */
  private pieceSource: (() => import('../types/GameState').QueuedPiece) | null =
    null
  /**
   * 現在の 1 手 (連鎖シーケンス) の合計スコア (Issue #166 改定)。
   *
   * お邪魔送信量は「1 手の合計スコアが到達したしきい値の数」(ラダー:
   * 200 / 1000 / 以降 +1000 ごと、Issue #166 改定) で決まるため、
   * ステップごとに換算せず、シーケンス内の全ステップ (お邪魔 settle の
   * 連鎖を含む) の加点をここへ合計し、シーケンス完了時に 1 回だけ
   * {@link garbageCountForMoveScore} で換算して `pendingGarbageOut` へ
   * 確定させる。シーケンス開始時と `initWithState` でリセットする。
   */
  private moveScore: number = 0
  /**
   * 現在のシーケンスのお邪魔を既に確定・通知済みか (Issue #166 改定)。
   * 終了経路が複数ある (通常完了 / gameover / タイムアタック達成 /
   * settle 後の達成) ため、二重フラッシュを構造的に防ぐガード。
   */
  private moveGarbageFlushed: boolean = true
  /**
   * 受け取ったお邪魔の保留キュー (Issue #83、ぷよぷよ式)。
   *
   * `garbageReceived` は盤面へ即書き込みせず、値を確定したうえでここへ積む。
   * 保留中は盤面セルではないため、着地計算・連鎖判定・水面判定のいずれにも
   * 関与しない。実際に盤面へ落ちるのは、自分のブロックの連鎖解決後・
   * 次スポーン前のターン境界のみ (startChainSequence の継続内)。
   *
   * Issue #145: 回転の純粋検証 (`rotateFallingBlock`) が保留お邪魔との
   * 干渉を GameState から読むため、合算キュー (本キュー + settle 残分) を
   * `state.pendingGarbage` へ同期する ({@link syncPendingGarbage})。
   * モデル側の参照元は GameState 側で、本キューはその運用実体であり、
   * 両者は同じタイミングで更新されるため別の真実にはならない。
   * `initWithState` では state が保持分を持っていればそれを引き継ぎ
   * (codec 復元で壊れない)、無ければ空で始める。
   */
  private pendingGarbageIn: BlockValue[] = []
  /**
   * settle 中に盤内へ入り切らず再配置待ちになっている対象分 (Issue #83
   * レビュー N-1)。
   *
   * `settlePendingGarbage` は開始時点のスナップショットを `pendingGarbageIn`
   * から切り離すため、settle 中の `pendingGarbageIn` は新規到着分のみになる。
   * 未配置の残分はこちらに保持し、表示同期と `getPendingGarbageIn()` は
   * 「残分 + 新規到着分」の合算を返すよう統一する (残分を保持しないと、
   * 連鎖ステップの合間に `update()` の表示同期が残分を上書きで消してしまう)。
   * settle 終了時 (未配置分をキュー先頭へ戻した後) にクリアする。
   * `initWithState` でもリセットするため、state 差し替えで settle が中断
   * されても旧残分が新しい盤面へ残留しない。
   */
  private settleRemaining: BlockValue[] = []
  /**
   * リザルト表示中の凍結 (Issue #150)。対戦で勝敗が確定したとき、
   * BattleScene が両盤面へ立てるランタイムフラグ (GameState には
   * 持たせない)。勝者側の盤面は status が 'playing' のまま終端しない
   * ため、status だけでは落下が止まらない。凍結中は update が描画のみ
   * (終端 status と同じ経路) になり、入力 API も全て無効になる。
   * `initWithState` で解除される。
   */
  private frozenForResult: boolean = false

  /**
   * 音マネージャ (Issue #22)。任意注入。null の場合は音呼出を完全にスキップする。
   * テストや音不要のモードで PlayerBoard を使うために optional にしている。
   */
  private soundManager: SoundManager | null

  /**
   * 乱数生成器 (Issue #21 post-review S7)。
   *
   * `garbageReceived` で 1..6 のお邪魔色を決めるのに使う。既定は `Math.random` だが、
   * テストや決定論的シミュレーションのために差し替え可能にしている。
   * 対戦では BattleScene が共有お邪魔列の消費者を差し込む (Issue #147)。
   */
  private rng: () => number

  /**
   * 既定のお邪魔 RNG (コンストラクタで確定、Issue #169 レビュー SHOULD-3)。
   *
   * `setSeededSources` でシード付き RNG に差し替えた後、ソースを
   * クリアすると本値へ戻る。「既定」はコンストラクタ注入値であり、
   * 未注入なら `Math.random`。
   */
  private readonly defaultRng: () => number

  /**
   * スポーン用乱数生成器 (Issue #147)。
   *
   * 連鎖後の次ピース補充 (`spawnNextBlock`) で使う。既定は `Math.random`
   * で、シングルプレイの挙動は従来と変わらない。対戦では BattleScene が
   * 共有ピース列の消費者を差し込み、両プレイヤーに同じ列が配られる。
   * お邪魔用の `rng` とは別系統にし、一方の消費が他方をずらさない。
   * 既定値は構築時の参照捕捉ではなく呼び出し時の `Math.random` への
   * 委譲にする (Issue #169 の従来経路が呼び出し時点で `Math.random` を
   * 引いていたため、その観測可能性を保つ)。
   */
  private readonly spawnRng: () => number

  /**
   * 連鎖 1 ステップごとの待機時間 (ms) の上書き (任意注入)。
   *
   * 未指定なら `runChain` のデフォルト (`CHAIN_STEP_DELAY_MS`) のまま。
   * テストで実時間待ちに依存せず連鎖を即時完了させるためのフックで、
   * 本番経路 (GameScene / BattleScene の通常生成) では指定しない。
   */
  private readonly chainStepDelayMs: number | undefined

  /**
   * 棋譜リプレイ用のスナップ描画 (Issue #199)。
   *
   * true のとき、内蔵 BoardRenderer をスナップ表示 (バネ補間なし) で
   * 生成する。リプレイは {@link showReplayState} で独立した
   * スナップショットを差し替える読み取り専用表示であり、ライブの
   * 補間を持ち込むとステップごとに盤面全体が跳ねるため、生成時に
   * だけ切り替える。通常プレイでは未指定 (false) で従来通り。
   */
  private readonly snapRenderer: boolean

  constructor(
    private readonly callbacks: PlayerBoardCallbacks = {},
    soundManager: SoundManager | null = null,
    options: {
      rng?: () => number
      spawnRng?: () => number
      chainStepDelayMs?: number
      snapRenderer?: boolean
    } = {}
  ) {
    super()
    this.soundManager = soundManager
    this.defaultRng = options.rng ?? Math.random
    this.rng = this.defaultRng
    this.spawnRng = options.spawnRng ?? (() => Math.random())
    this.chainStepDelayMs = options.chainStepDelayMs
    this.snapRenderer = options.snapRenderer ?? false
  }

  /** SoundManager を後から差し替える。null で音呼出を無効化。 */
  setSoundManager(sm: SoundManager | null): void {
    this.soundManager = sm
  }

  /**
   * 問題の目標を設定する (Issue #169)。null で通常プレイに戻る。
   * initWithState は目標を保持する (リスタートでも同じ問題を続けるため、
   * 目標の差し替えは呼び出し側が本メソッドで明示する)。
   */
  setProblemGoal(goal: ProblemGoal | null): void {
    this.problemGoal = goal
    this.problemSevenRunInSequence = false
    // 目標設定が initWithState より後になる経路でも開始盤面の
    // スナップショットが取れるようにする (Issue #200)。
    if (this.state !== null) this.snapshotInitialSevenRuns(this.state)
  }

  /** 現在の問題目標 (未設定なら null)。 */
  getProblemGoal(): ProblemGoal | null {
    return this.problemGoal
  }

  /**
   * スポーン補充の決定的ソースを差し替える (Issue #169)。
   * シード付き配布列 (pieceSource) とお邪魔値 RNG をまとめて設定する。
   * 省略した要素は「未設定」として扱い、既定へ戻す: pieceSource は
   * null (補充は通常の乱数生成)、お邪魔 RNG は既定 RNG
   * (コンストラクタ注入値、未注入なら Math.random)。したがって
   * `setSeededSources({})` はシード付きソースの完全なクリアであり、
   * シード列が後続の通常プレイへ漏れることはない (レビュー SHOULD-3)。
   */
  setSeededSources(sources: {
    pieceSource?: () => import('../types/GameState').QueuedPiece
    garbageRng?: () => number
  }): void {
    this.pieceSource = sources.pieceSource ?? null
    this.rng = sources.garbageRng ?? this.defaultRng
  }

  /**
   * 使用手数 (Issue #169 / #176)。手数表示・リザルト表示・問題評価は
   * すべてここを読む (単一の真実、{@link movesUsed} 参照)。
   */
  getMovesUsed(): number {
    return this.movesUsed
  }

  /** 問題挑戦の手リスト (棋譜互換、コピー、Issue #169)。 */
  getLockedMoves(): ProblemMove[] {
    return this.lockedMoves.map(m => ({
      ...m,
      cells: m.cells.map(c => ({ ...c })),
    }))
  }

  /** 任意の GameState で (再) 初期化する。 */
  initWithState(state: GameState): void {
    this.state = state
    // ラン開始時点の 7 連続スナップショット (Issue #200)。目標が
    // 設定されている間だけ意味を持ち、リスタートのたびに新しい
    // 開始盤面で取り直す。
    this.snapshotInitialSevenRuns(state)
    this.frozenForResult = false
    this.isChaining = false
    // 連鎖シーケンスの所有権も手放す (Issue #87 レビュー S2)。旧 state の
    // 連鎖継続が残っていても、その ID は二度と所有者にならない。
    this.chainSeq = 0
    // 旧局面の静定待ちもここで解決する (呼び出し側は同一性を確認する)。
    this.resolveChainQuiescentWaiters()
    this.clearFastFall()
    // 手数 (Issue #176): 復元した state が手数を持っていればその値から
    // 続ける (スコア・タイムアタックの elapsedMs と同じ「保存時点から
    // 再開」の規則)。無い / 不正な値は 0 (新規ラン・旧セーブ)。
    this.movesUsed =
      state.moves !== undefined &&
      Number.isInteger(state.moves) &&
      state.moves > 0
        ? state.moves
        : 0
    this.lockedMoves = []
    this.problemSevenRunInSequence = false
    this.pendingGarbageOut = 0
    // 進行中だった手のスコア蓄積も破棄する (Issue #166 改定: state
    // 差し替えで中断された手のお邪魔は新しい対局へ持ち越さない)。
    this.moveScore = 0
    this.moveGarbageFlushed = true
    // 保留お邪魔 (Issue #145): state が保持分を持っていれば (codec 復元等)
    // それを運用キューの初期値として引き継ぐ。無ければ従来通り空。
    this.pendingGarbageIn = [...(state.pendingGarbage ?? [])]
    // settle 中の残分もリセットする (state 差し替えで中断された settle の
    // 残分が新しい盤面に残留しないように)。
    this.settleRemaining = []
    // 空中フェーズの復元 (Issue #71): row <= SPAWN_ROW の fallingBlock は
    // 空中フェーズとしてタイマー全量で再開し、水中なら落下フェーズ。
    this.airPhaseRemainingMs =
      state.fallingBlock !== null && state.fallingBlock.row <= SPAWN_ROW
        ? AIR_PHASE_MS
        : 0
    // ロックディレイの復元 (Issue #141): 着地済みのピースは残り時間が
    // 分からないため全量で再開し (即固定しない安全側)、浮いていれば
    // タイマー無し。導出は純粋関数 lockDelayOnRestore に委ねる。
    this.lockDelayRemainingMs = lockDelayOnRestore(state)
    this.lockDelayBlock =
      this.lockDelayRemainingMs !== null ? state.fallingBlock : null
    this.lockDelayClickPending = this.lockDelayRemainingMs !== null

    if (this.renderer) {
      this.renderer.destroy({ children: true })
      this.renderer = null
    }
    if (this.boardEffects) {
      this.boardEffects.destroy({ children: true })
      this.boardEffects = null
    }
    if (this.beaker) {
      this.beaker.destroy({ children: true })
      this.beaker = null
    }
    if (this.plate) {
      this.plate.destroy()
      this.plate = null
    }
    if (this.condensation) {
      this.condensation.destroy({ children: true })
      this.condensation = null
    }
    if (this.chainPopup) {
      this.chainPopup.destroy({ children: true })
      this.chainPopup = null
    }

    const boardWidthPx = state.cols * CELL_SIZE
    const boardHeightPx = state.rows * CELL_SIZE

    // 写実プレート (v2)。写真の水域が盤面矩形に一致するよう配置済みの
    // スプライトを最背面に置く (未読み込み時は null で何も置かない)。
    const plate = new BeakerPlate(boardWidthPx, boardHeightPx)
    this.refractionAttached = false
    // 接地影 (Issue #79): 最背面に置き、ビーカーを地面に座らせる。
    const shadow = plate.getShadowSprite()
    if (shadow) this.addChild(shadow)
    const plateBack = plate.getBackSprite()
    if (plateBack) {
      this.addChild(plateBack)
      const plateMask = plate.getBackMask()
      if (plateMask) {
        this.addChild(plateMask)
        plateBack.mask = plateMask
      }
    }
    // 厚い底ガラス帯 (Issue #79): plate back の直後、ブロックより前に重ねる。
    const baseGlass = plate.getBaseGlassSprite()
    if (baseGlass) this.addChild(baseGlass)
    this.plate = plate

    // ビーカー (Issue #31)。盤面の前後にレイヤーを挟むため、
    // back → 盤面 → 水面 → 泡 → front の順で addChild する。
    const beaker = new BeakerFrame({
      boardWidth: boardWidthPx,
      boardHeight: boardHeightPx,
    })
    const beakerBack = beaker.getBackLayer()
    beakerBack.x = 0
    beakerBack.y = 0
    this.addChild(beakerBack)
    this.beaker = beaker

    const renderer = new BoardRenderer(state, {
      cellSize: CELL_SIZE,
      snap: this.snapRenderer,
    })
    // 盤面の左上 (0,0) に置く。配置 (中央寄せなど) は外部の親 Container に任せる。
    renderer.x = 0
    renderer.y = 0
    this.addChild(renderer)
    this.renderer = renderer
    this.syncPendingGarbage()

    // 演出レイヤー (水面 → 泡) は盤面の上、ビーカー前面の下に重ねる。
    // レイヤー配置 (addChild 順) は統括責務として PlayerBoard が持ち、
    // 「いつ・どの引数で発火するか」は BoardEffects に委譲する (Issue #57)。
    const water = new WaterSurface(boardWidthPx)
    water.x = 0
    water.y = 0
    this.addChild(water)

    const bubbles = new BubbleParticleSystem()
    bubbles.x = 0
    bubbles.y = 0
    this.addChild(bubbles)

    // 水滴しぶき (Issue #82): 着水時に水面より上へ跳ねる水滴専用レイヤー。
    // 泡レイヤーの直後 (ビーカー前面より下) に重ねる。
    const droplets = new SplashDropletSystem()
    droplets.x = 0
    droplets.y = 0
    this.addChild(droplets)

    this.boardEffects = new BoardEffects(
      water,
      bubbles,
      droplets,
      renderer,
      state.cols,
      { rows: state.rows }
    )

    // コースティクス (v2): 写真の光の網目をブロックの上に薄く流す。
    const caustics = plate.getCausticsOverlay()
    if (caustics) this.addChild(caustics)

    // ガラスの輪郭・ハイライトは最前面に。盤面・水面・泡の上に乗せる。
    const beakerFront = beaker.getFrontLayer()
    beakerFront.x = 0
    beakerFront.y = 0
    this.addChild(beakerFront)

    // 結露 (Issue #82 第2期): ビーカーの外側のガラス面 (観る側) に付く
    // ものなので、プレート前面・ガラス輪郭よりさらに前に重ねる。
    // 滴の置き場所はガラス余白・水面より上の帯・水域の前面ガラス
    // (前面は小さく薄く上限付き、Issue #94。CondensationSystem 側で保証)。
    // プレート写真が無い環境ではビーカー自体が無いので生成しない。
    if (plateBack) {
      const condensation = new CondensationSystem(boardWidthPx, boardHeightPx)
      condensation.x = 0
      condensation.y = 0
      this.addChild(condensation)
      this.condensation = condensation
    }

    // Next 表示 (Issue #68): 盤面の右外に次の 2 つをラベルなしで縦に並べる
    // (Issue #73)。対戦時は P1 のパネルが 2 盤面間の余白 (BATTLE_BOARD_GAP_PX = 124px、
    // layout.ts、Issue #317 で 96 → 124) の中に置かれる。
    if (this.nextPanel) {
      this.nextPanel.destroy({ children: true })
      this.nextPanel = null
    }
    const nextPanel = new NextPanel()
    nextPanel.x = boardWidthPx + NEXT_PANEL_GAP_PX
    nextPanel.y = 0
    // 飛行の到達点 (Issue #103): 落下ブロックの描画位置をパネル
    // ローカル座標へ変換して注入する。update が毎フレーム現在の
    // 描画位置で注入し直す (リターゲット、下記 update 参照)。
    nextPanel.setSpawnTarget(this.spawnTargetPose(state))
    // 初期ブロックはキュー進行ではないため、進行シグナルの記録も
    // ここで合わせておく (最初の update で誤って進行扱いしない)。
    this.advanceSignalledFor = state.fallingBlock
    nextPanel.setQueue(state.nextBlocks)
    this.addChild(nextPanel)
    this.nextPanel = nextPanel

    // 連鎖ポップアップ (Issue #44): 最前面に出すため最後に
    // addChild する。位置は盤面幅の中央 × 高さ 0.40
    // (CHAIN_POPUP_CENTER_Y_RATIO、盤面幾何は renderer と同じ
    // state.cols / rows × CELL_SIZE から導出)。再初期化のたびに
    // 作り直すため、リスタート直後に旧ポップアップの尾
    // (≈900ms) が残ることはない。リプレイ (snapRenderer) では
    // 生成しない。
    if (!this.snapRenderer) {
      const chainPopup = new ChainPopup(undefined, boardWidthPx)
      chainPopup.x = boardWidthPx / 2
      chainPopup.y = boardHeightPx * CHAIN_POPUP_CENTER_Y_RATIO
      this.addChild(chainPopup)
      this.chainPopup = chainPopup
    }

    // 着水検知 (Issue #68) の前回行を初期化する。復元された落下中ブロックが
    // 既に水中にある場合、ここを起点にすることで着水スプラッシュは出ない。
    // 着水ラッチ (enteredWaterBlock) も前盤面のピースを持ち越さないよう
    // ここでリセットする。
    this.enteredWaterBlock = null
    // ロック直後 settle の対象 (Issue #143) も前盤面のものを持ち越さない。
    this.pendingSettleCells = null
    this.prevFallingRow =
      state.fallingBlock !== null ? fallingLowestRow(state.fallingBlock) : null

    if (state.fallingBlock !== null) {
      this.soundManager?.playSfx('block-spawn')
      // 棋譜記録 (Issue #168): 初期ピースのスポーンを観測する。
      this.notifyPieceSpawned(state)
    }
  }

  /**
   * 棋譜リプレイ用の読み取り専用表示差し替え (Issue #199)。
   *
   * `initWithState` が構築したライブと同じ構成 (プレート / ビーカー /
   * BoardRenderer / 水面・泡の演出 / Next パネル) をそのまま再利用し、
   * 表示する局面だけを差し替える。`initWithState` をステップごとに
   * 呼び直す方式は、子コンポーネント一式の再構築でステップ切り替えが
   * 重くなるうえ、スポーン観測などの初期化副作用も伴うため採らない。
   *
   * 本メソッドは盤面を一切進行させない: 呼び出し側 (ReplayScene) は
   * 初期化直後に {@link freezeForResult} で凍結し、以後 `update` は
   * 描画のみの経路になる。Next パネルへはキュー進行シグナルを
   * 送らない (無関係な局面への差し替えとして即座に定位置へ置かれる)
   * ため、飛行アニメーションや落下ブロック描画抑止も起きない。
   * スナップ表示はコンストラクタの `snapRenderer` オプションが担う。
   */
  showReplayState(state: GameState): void {
    if (this.renderer === null || this.nextPanel === null) {
      this.initWithState(state)
      this.freezeForResult()
      // 本経路と同じく旧局面のポップアップを持ち越さない (Issue #44)。
      // initWithState が作り直すため通常は未表示だが、対称性のため明示する。
      this.chainPopup?.clear()
      // 初期局面のキューが短い (0 / 1 個) 場合、initWithState 内の
      // setQueue では表示されないため、ここで記録通りに直す。
      this.nextPanel?.setQueueExact(state.nextBlocks)
      return
    }
    this.state = state
    this.isChaining = false
    this.pendingSettleCells = null
    this.enteredWaterBlock = null
    // 局面差し替えで旧局面のポップアップを持ち越さない (Issue #44)。
    this.chainPopup?.clear()
    // Next の飛行シグナルは新しい fallingBlock の出現で判定されるため、
    // 差し替え先のブロックをシグナル済みとして記録し、次フレームの
    // update で進行と誤認されないようにする。
    this.advanceSignalledFor = state.fallingBlock
    this.prevFallingRow =
      state.fallingBlock !== null ? fallingLowestRow(state.fallingBlock) : null
    this.renderer.setState(state)
    // リプレイでは記録通りのキュー長 (0 / 1 個) もそのまま表示する:
    // setQueue は要素不足を弾いて前の局面を持ち越すため、専用の
    // setQueueExact を使う (Issue #199 レビュー should-1)。
    this.nextPanel.setQueueExact(state.nextBlocks)
    this.syncPendingGarbage()
  }

  /** 現在の state (参照)。 */
  getState(): GameState | null {
    return this.state
  }

  /**
   * スポーン観測の発火 (Issue #168)。現在の fallingBlock を
   * `QueuedPiece` として再構成して通知する。形状はスポーン時の
   * セル配置から推定する (`inferPieceShape`)。
   */
  private notifyPieceSpawned(state: GameState): void {
    if (!this.callbacks.onPieceSpawned) return
    const falling = state.fallingBlock
    if (falling === null) return
    const cells = fallingCells(falling).map(c => ({ ...c }))
    this.callbacks.onPieceSpawned({ shape: inferPieceShape(cells), cells })
  }

  /**
   * ロック観測の発火 (Issue #168)。ロック前の fallingBlock (アンカー
   * 位置) と固定されたセル一覧から、アンカー相対の最終セル配置を
   * 復元して通知する。
   */
  private notifyPieceLocked(
    fallingBefore: FallingBlock,
    locked: readonly LockedCell[]
  ): void {
    if (!this.callbacks.onPieceLocked) return
    const anchorRow = Math.round(fallingBefore.row)
    const cells: PieceCell[] = locked.map(lc => ({
      value: lc.value,
      dCol: lc.col - fallingBefore.col,
      dRow: lc.row - anchorRow,
    }))
    this.callbacks.onPieceLocked(cells, fallingBefore.col, anchorRow)
  }

  /**
   * ロック no-op 時の連鎖シーケンス開始の観測発火 (Issue #168
   * レビュー #4)。固定されなかった落下ブロックの現在配置を通知する。
   */
  private notifyNoOpLockSequence(falling: FallingBlock): void {
    if (!this.callbacks.onNoOpLockSequence) return
    const cells: PieceCell[] = fallingCells(falling).map(c => ({ ...c }))
    this.callbacks.onNoOpLockSequence(
      cells,
      falling.col,
      Math.round(falling.row)
    )
  }

  private refractionAttached = false

  /**
   * 背景コンテキストのパススルー (Issue #79)。
   * 屈折スプライト (+水域マスク) を plate back より前に差し込む。
   * コンテキスト未設定の経路では呼ばれず、屈折なしで従来通り動く。
   */
  setBackdropContext(context: BackdropContext): void {
    if (!this.plate) return
    this.plate.setBackdropContext(context)
    if (this.refractionAttached) return
    const sprite = this.plate.getRefractionSprite()
    const mask = this.plate.getRefractionMask()
    if (!sprite || !mask) return
    // plate back の直前に置く (接地影がある場合はその後ろ)。
    const back = this.plate.getBackSprite()
    const backIndex = back ? this.getChildIndex(back) : 0
    const index = Math.max(0, backIndex)
    this.addChildAt(sprite, index)
    this.addChildAt(mask, index + 1)
    sprite.mask = mask
    this.refractionAttached = true
  }

  /** 盤面サイズ (px)。外部 (BattleScene 等) の配置計算で使う。 */
  getBoardSize(): { width: number; height: number } {
    const state = this.state
    if (state === null) return { width: 0, height: 0 }
    return {
      width: state.cols * CELL_SIZE,
      height: state.rows * CELL_SIZE,
    }
  }

  /**
   * Next パネル飛行の到達点 (パネルローカル座標、Issue #103)。
   *
   * 原則として、BoardRenderer が fallingBlock を実際に描く位置
   * ({@link BoardRenderer.fallingBlockDrawnPosition}: バネ追随後の
   * 左上座標に sin 横揺れ (±2.4px) を重ねたもの、一辺 CELL_SIZE) を
   * パネルローカルへ変換したものを使う (レビュー S-1)。論理位置
   * (col / row) から導くと、高速落下・ソフトドロップ時にバネが論理
   * 位置から遅れるぶん (実測で最大 ≈35px) と横揺れぶんが引き継ぎ時の
   * ジャンプとして残るため、描画位置そのものを到達点にする。
   * update が毎フレーム呼び直すことで、飛行中にプレイヤーが列を
   * 動かしても、ソフトドロップでブロックがスポーン行から降下しても、
   * 到達点が描画位置へ追随する (レビュー should-1、round 2 should-2)。
   * 到達点の変化は NextPanel 側で飛行区間のリベースとして処理され、
   * ポーズが単一フレームで跳ぶこともない (round 2 should-1)。
   *
   * ただし到達点は「最後に完了した draw 時点の描画位置」である:
   * 本関数はフレーム冒頭で、前フレーム末尾の renderer.update() が
   * 記録した位置を注入し、完了フレームではレンダラはそのフレームで
   * 新たにステップした位置に描く。そのため引き継ぎ時の残差はゼロ
   * ではなく、最終フレーム (群) におけるブロックの移動量以下に
   * 収まる (バネ遅れではなく最終フレーム (群) 分の移動で束縛される小さな
   * 差。高速落下が続く場合は y で ~10–19px 程度になりうる)。
   *
   * レンダラに描画位置がまだ無い場合 (スポーン直後で最初の draw の
   * 前など) は、従来通り論理位置 (無ければスポーン列・スポーン行)
   * から導くフォールバックを使う。補間状態は生成時に論理位置その
   * ものから始まるため y は最初の描画位置と一致するが、x は
   * フォールバックが純粋に論理的なのに対し最初の描画位置には
   * 横揺れが含まれるため、横揺れぶん (≤2.4px) だけ異なる。
   * 飛行は描画位置へ連続的にリベースされるため、切り替わりで
   * 目に見えるジャンプは出ない。
   */
  private spawnTargetPose(state: GameState): PreviewPose {
    const panelOffsetX = state.cols * CELL_SIZE + NEXT_PANEL_GAP_PX
    const falling = state.fallingBlock
    if (falling === null) {
      return {
        x: spawnColumn(state.cols) * CELL_SIZE - panelOffsetX,
        y: SPAWN_ROW * CELL_SIZE,
        size: CELL_SIZE,
        alpha: 1,
      }
    }
    // Issue #110: 到達点はピース全体の枠 (バウンディングボックスを収める
    // 正方形) で表す。NextPanel は枠内にバウンディングボックスを中央寄せ
    // して全セルを描くため、枠の位置は「アンカーセルの描画位置から、
    // バウンディングボックスの最小オフセットと中央寄せぶんを差し引いた
    // 位置」にする。これにより飛行プレビューの全セルが、実物の落下
    // ピースの全セルの描画位置へ一致して着地する。1 セルピースでは
    // 従来 (Issue #103) のポーズと完全に一致する。
    const cells = fallingCells(falling)
    const minDCol = pieceMinDCol(cells)
    const minDRow = pieceMinDRow(cells)
    const boxCols = pieceMaxDCol(cells) - minDCol + 1
    const boxRows = pieceMaxDRow(cells) - minDRow + 1
    const size = Math.max(boxCols, boxRows) * CELL_SIZE
    const drawn = this.renderer?.fallingBlockDrawnPosition ?? null
    // 描画位置が無い場合は論理位置 (アンカー) から導くフォールバック。
    const anchorX = drawn ? drawn.x : falling.col * CELL_SIZE
    const anchorY = drawn ? drawn.y : falling.row * CELL_SIZE
    return {
      x:
        anchorX +
        minDCol * CELL_SIZE -
        (size - boxCols * CELL_SIZE) / 2 -
        panelOffsetX,
      y: anchorY + minDRow * CELL_SIZE - (size - boxRows * CELL_SIZE) / 2,
      size,
      alpha: 1,
    }
  }

  /**
   * 飛行中に落下ブロックがロックされていたら、飛行と描画抑止を即座に
   * 終える (Issue #103 レビュー round 2 should-2)。
   *
   * ロックされたブロックは確定セルとして描かれ、確定セルは fallingBlock
   * 描画抑止の対象外であるため、飛行が続くとパネル側の飛行プレビューと
   * 同じブロックが二重に見えてしまう。ハードドロップ (tryHardDrop 内で
   * 同期的にロック) と通常着地 (update の物理ステップ内でロック) の
   * 双方の経路から、ロックを検知した同じ処理サイクルで呼ぶ。
   */
  private endFlightIfBlockLocked(): void {
    if (!this.nextPanel?.isFlightActive()) return
    if (this.state?.fallingBlock != null) return
    this.nextPanel.cancelFlight()
    this.renderer?.setFallingBlockSuppressed(false)
  }

  /**
   * 保留表示・観測用の合算キュー (Issue #83 レビュー N-1)。
   * settle 中は「未配置の対象残分 + 新規到着分」、通常時は新規到着分のみ
   * (= 残分は空) を返す。
   */
  private combinedPendingGarbage(): BlockValue[] {
    return [...this.settleRemaining, ...this.pendingGarbageIn]
  }

  /**
   * 保留お邪魔の合算キューをモデル (GameState) と描画へ同期する (Issue #145)。
   *
   * - `state.pendingGarbage`: 回転の純粋検証が読むモデル側の参照元。
   *   空のときはフィールド自体を持たせない (codec の往復同一性の慣例)。
   * - BoardRenderer: 表示専用コピー (従来通り)。
   *
   * 呼び出しタイミングは従来の表示同期と同一 (初期化・毎フレーム・
   * settle 中・受け取り時) で、運用キューが変わる経路はすべてここを
   * 通るため、モデル・描画・運用キューが食い違う瞬間は入力イベント
   * 単位では生じない。
   */
  private syncPendingGarbage(): void {
    const combined = this.combinedPendingGarbage()
    if (this.state !== null) {
      if (combined.length > 0) {
        this.state.pendingGarbage = [...combined]
      } else if (this.state.pendingGarbage !== undefined) {
        delete this.state.pendingGarbage
      }
    }
    this.renderer?.setPendingGarbage(combined)
  }

  /** 1 フレームぶんの更新。Ticker から呼ばれる。 */
  update(ticker: Ticker): void {
    // 保留お邪魔の表示同期 (Issue #83)。判定には関与しない描画専用データ。
    // settle 中も残分が表示から消えないよう合算で同期する。
    this.syncPendingGarbage()
    this.plate?.update(ticker.deltaMS)
    // 連鎖ポップアップ (Issue #44) は盤面の進行状態によらず
    // 毎フレーム進める (フェードの尾を終端・ポーズでも完走させる)。
    this.chainPopup?.update(ticker.deltaMS)
    this.condensation?.update(ticker.deltaMS)
    if (this.state) {
      // Next 表示の同期 (Issue #103)。キュー進行は値から推測せず、
      // 新しい fallingBlock の出現 (= spawnNextBlock が実際にスポーン
      // したこと) を検知して明示シグナルで伝える (レビュー must-1)。
      // あわせて飛行の到達点をレンダラの現在の描画位置で毎フレーム
      // 注入し直し、飛行中の左右移動・降下へ追随させる
      // (レビュー should-1 / S-1)。
      const falling = this.state.fallingBlock
      // シグナルはキューが完全なときだけ消費する (Issue #103 レビュー
      // round 2 nit-1)。setQueue は要素不足のキューを no-op で弾くため、
      // ここで先に記録してしまうと、そのスポーンのシグナルが黙って
      // 失われ二度と飛ばなくなる。キューが揃ったフレームで改めて
      // シグナルすれば、飛行は遅れてでも正しく始まる。
      const queueComplete =
        this.state.nextBlocks[0] !== undefined &&
        this.state.nextBlocks[1] !== undefined
      const advanced =
        falling !== null &&
        queueComplete &&
        falling !== this.advanceSignalledFor
      if (advanced) this.advanceSignalledFor = falling
      if (falling !== null) {
        this.nextPanel?.setSpawnTarget(this.spawnTargetPose(this.state))
      }
      this.nextPanel?.setQueue(this.state.nextBlocks, { advanced })
      // 前フレームまでにロックされていた場合の飛行終了 (ハードドロップは
      // tryHardDrop 内でも即時に終えるが、検知漏れのないようここでも見る)。
      this.endFlightIfBlockLocked()
    }
    // Next パネルのアニメーション駆動 (Issue #103)。飛行中は実物の
    // fallingBlock 描画を抑止し、パネル側の飛行プレビューと二重表示に
    // ならないようにする (抑止の解除 = 飛行完了と同フレームで起きる)。
    this.nextPanel?.update(ticker.deltaMS)
    this.renderer?.setFallingBlockSuppressed(
      this.nextPanel?.isFlightActive() ?? false
    )
    const state = this.state
    // 経過時間 (Issue #108): playing の間だけ加算する (ポーズ中・終端後は
    // 止まる)。加算規則は純粋関数 advanceElapsedMs に委ね、ここは
    // フレームの delta を渡すだけ。全モードで記録するが、結果として
    // 使うのはタイムアタックのみ。
    if (state !== null && state.status === 'playing' && !this.frozenForResult) {
      state.elapsedMs = advanceElapsedMs(state.elapsedMs ?? 0, ticker.deltaMS)
    }
    // 環境泡 (Issue #82 第2期) はプレイ中だけ新規発生させる。
    // ポーズ・終了後は既存の泡の上昇・消滅だけが続く。
    this.boardEffects?.setAmbientActive(
      state?.status === 'playing' && !this.frozenForResult
    )
    if (state === null) {
      this.renderer?.update()
      this.boardEffects?.update(ticker.deltaMS)
      return
    }

    // リザルト表示中の凍結 (Issue #150) は終端 status と同じ描画のみ経路。
    // 対戦の勝者盤面は status が 'playing' のままなので、この分岐が無いと
    // リザルトの裏で落下・連鎖・スポーンが進み続けてしまう。
    if (state.status !== 'playing' || this.frozenForResult) {
      this.renderer?.update()
      this.boardEffects?.update(ticker.deltaMS)
      return
    }

    if (!this.isChaining && state.fallingBlock !== null) {
      // 空中フェーズ (Issue #71): タイマーが残っている間は水中物理を適用せず
      // row は SPAWN_ROW に留まる (描画側の sine 揺れは従来通り)。
      // 左右移動 (tryMove) はこの間も有効。
      if (this.airPhaseRemainingMs > 0) {
        this.airPhaseRemainingMs -= ticker.deltaMS
        this.prevFallingRow = fallingLowestRow(state.fallingBlock)
        this.renderer?.update()
        this.boardEffects?.update(ticker.deltaMS)
        return
      }

      const prevRow =
        this.prevFallingRow ?? fallingLowestRow(state.fallingBlock)
      // fast-fall (Issue #84 ラッチ / Issue #105 長押し): 物理ステップ
      // 「前」に velocity を引き上げる。stepUnderwaterPhysics 自体
      // (着水クッション ENTRY_DRAG を含む) には手を入れない。
      // 適用可否は対象ブロックの参照で判定し、別ブロックへ持ち越された
      // 状態はここで解除する (Issue #105)。
      if (
        this.isFastFallActive(state.fallingBlock) &&
        state.fallingBlock.velocity < FAST_FALL_VELOCITY
      ) {
        state.fallingBlock.velocity = FAST_FALL_VELOCITY
      }
      stepUnderwaterPhysics(state, ticker.deltaMS)

      // 着水 (Issue #68 / #110): ピースの最も下のセルが水面 (board y=0) を
      // 跨いだ瞬間に一度だけスプラッシュを発火する。判定は純粋関数
      // enteredWater に最下セルの行を渡す。発火はピースごとに最大 1 回
      // (enteredWaterBlock ラッチ, Issue #110 レビュー round3): 着水後の
      // 回転で最下セルが水面より上へ戻って再び跨いでも二重発火しない。
      if (
        state.fallingBlock !== null &&
        this.enteredWaterBlock !== state.fallingBlock &&
        enteredWater(prevRow, fallingLowestRow(state.fallingBlock))
      ) {
        const falling = state.fallingBlock
        this.enteredWaterBlock = falling
        this.boardEffects?.onEnterWater(
          falling.col + pieceBottomCell(fallingCells(falling)).dCol
        )
        // 着水音 (Issue #131): 視覚スプラッシュと同じラッチ・同じ瞬間に
        // 鳴らす (ピースごとに 1 回だけ、復元直後の水中ブロックでは鳴らない)。
        this.soundManager?.playSfx('block-splash')
      }
      this.prevFallingRow =
        state.fallingBlock !== null
          ? fallingLowestRow(state.fallingBlock)
          : null

      // ロックディレイ (Issue #141): 着地しても即固定せず、タイマー
      // (LOCK_DELAY_MS) が尽きてから従来の固定パスへ進む。タイマーの
      // 進行・始動・満了・キャンセルの判定は純粋関数 stepLockDelay に
      // 委ね、ここでは残り時間と対象ブロック参照の保持、着地位置への
      // 静止、演出・音の発火、満了時の固定だけを行う。
      //
      // 対象ブロック束縛 (fast-fall ラッチ Issue #105 と同じ最終防衛線):
      // 残り時間が別ブロックのものなら持ち越しとみなして捨てる。
      if (
        this.lockDelayRemainingMs !== null &&
        this.lockDelayBlock !== state.fallingBlock
      ) {
        this.clearLockDelay()
      }
      const lockStep = stepLockDelay(
        state,
        this.lockDelayRemainingMs,
        ticker.deltaMS
      )
      this.lockDelayRemainingMs = lockStep.remainingMs
      if (lockStep.justGrounded) this.lockDelayBlock = state.fallingBlock
      const groundedNow =
        lockStep.justGrounded ||
        lockStep.expired ||
        lockStep.remainingMs !== null
      // 復元で着地済みと導出されたピースは justGrounded が立たないため、
      // 未発火フラグが残っていれば最初の接地 update を着地として扱う。
      // 浮いた (タイマーがキャンセルされた) 場合はフラグも捨てる。
      const touchdown =
        lockStep.justGrounded || (this.lockDelayClickPending && groundedNow)
      if (!groundedNow) this.lockDelayClickPending = false
      if (groundedNow && state.fallingBlock !== null) {
        // 着地中は着地行に静止させる。物理ステップが毎フレーム row を
        // 着地行より下へ進めようとするため、ここで位置と速度を確定し、
        // 猶予中のピースがめり込んだり速度を溜め込んだりしないように
        // する (支えを失って再落下するときは速度 0 から落ち直す)。
        const landingRow = findLandingRow(state)
        if (landingRow !== null) {
          state.fallingBlock.row = landingRow
          state.fallingBlock.velocity = 0
        }
        if (touchdown) {
          this.lockDelayClickPending = false
          this.lockDelayBlock = state.fallingBlock
          const landedFalling = state.fallingBlock
          const landedCol = landedFalling.col
          const bottomCell = pieceBottomCell(fallingCells(landedFalling))
          // 着地で fast-fall 状態 (ラッチ・長押し) を解除する
          // (Issue #84 / #105)。固定の瞬間ではなく着地の瞬間が解除点
          // になる (猶予中に速度下限を持ち越さないため)。
          this.clearFastFall()
          // 着地音 (block-land) と着地演出 (onLand) は Issue #141 で
          // 「着地の瞬間」に一本化した。旧仕様 (固定できた場合にだけ
          // 出す、Issue #71 レビュー N3) とは変わるが、クリック音は
          // 接地のフィードバックであり、固定の成否 (はみ出し重複での
          // lock no-op 等) を待つと猶予ぶん遅れて不自然になるため。
          // はみ出し着地 (最下セルが盤面より上, Issue #71) は水面より
          // 上で水に触れていないため、着水スプラッシュ (onLand) は
          // 従来通り出さない。多セルピースでは最下セルの着地位置を
          // 代表点にする (Issue #110)。
          const bottomRow = (landingRow ?? landedFalling.row) + bottomCell.dRow
          if (bottomRow >= 0) {
            this.boardEffects?.onLand(bottomRow, landedCol + bottomCell.dCol)
          }
          this.soundManager?.playSfx('block-land')
        }
        if (lockStep.expired) {
          // 固定は従来の lock パスそのまま (連鎖・着水/水面判定の
          // at-lock 意味論は変えない)。対戦のお邪魔 settle も従来通り
          // この固定後の連鎖シーケンス内でのみ起きるため、ターン境界の
          // 規則は保たれる (固定が LOCK_DELAY_MS ぶん遅れるだけ)。
          const expiringBlock = state.fallingBlock
          // クリア判定のゲート用 (Issue #148 レビュー S1): 固定される
          // 直前の 7 の個数を取る。countSevens は盤面 + はみ出しのみを
          // 数え落下ピースを含まないため、固定前に取れば「お題として
          // 最初から盤面にあった 7」だけが数えられ、固定したピース
          // 自身の 7 がゲートを武装させることはない。ロックディレイの
          // 猶予中は盤面が変化しない (連鎖も他の固定も走らない) ため、
          // 着地時ではなく実際の固定の直前に取るのが正しい意味論になる。
          const sevensAtSequenceStart = countSevens(state)
          // Issue #143: 固定されたセル一覧を settle 対象として記録する
          // (runBoardChain が連鎖開始前に消費する)。no-op 時は null で、
          // その場合は下記の通りタイマーを尽きた状態で保持して固定を
          // 再試行させるため、settle 対象もその再試行で改めて記録される。
          this.pendingSettleCells = lockFallingBlock(state)
          if (this.pendingSettleCells !== null) {
            // 問題の手数記録 (Issue #169): 実際に固定できた手だけを数える。
            this.recordLockedMove(expiringBlock, this.pendingSettleCells)
            // 棋譜記録 (Issue #168): 実際に固定できた場合だけロックを観測する。
            this.notifyPieceLocked(expiringBlock, this.pendingSettleCells)
          } else {
            // ロックが no-op でもこの後の連鎖シーケンスは起動し、
            // その結果 (settle / 消去 / スコア) も棋譜に残す必要が
            // あるため、シーケンスを 1 手として観測開始する (#4)。
            this.notifyNoOpLockSequence(expiringBlock)
          }
          if (
            state.fallingBlock !== null &&
            state.fallingBlock === expiringBlock
          ) {
            // lock が no-op だった (Issue #71: はみ出し位置が既存はみ出し
            // と重なる場合)。ピースは着地したままで、支えを失っても
            // 再着地してもいないため、タイマーを捨ててしまうと次の
            // update で justGrounded が再発し、着地音が二重に鳴って
            // 全量の猶予がもう一度課されてしまう。代わりにタイマーを
            // 尽きた状態 (残り 0・対象ブロック束縛は維持) で保持し、
            // 連鎖継続の後、次 update で着地音なし・追加の猶予なしに
            // 固定を再試行させる (残り 0 は次の step で即 expired になる)。
            this.lockDelayRemainingMs = 0
            this.lockDelayBlock = expiringBlock
            this.lockDelayClickPending = false
          } else {
            this.clearLockDelay()
          }
          // startChainSequence は lock が no-op でも起動する (現状維持)。
          // 既存はみ出しの解消 (沈み込み) や水面ルールでの gameover 確定は
          // この連鎖継続に依存しており、止めると自己回復が壊れるため。
          this.startChainSequence(sevensAtSequenceStart)
        }
      }
    }

    // 物理ステップ内でロックされた場合も、描画前に飛行を終える
    // (Issue #103 レビュー round 2 should-2)。
    this.endFlightIfBlockLocked()
    this.renderer?.update()
    this.boardEffects?.update(ticker.deltaMS)
  }

  /**
   * ロックが成立したピースを手として記録する (Issue #169)。
   * 手数と棋譜互換の手リストをここで一元管理し、通常着地・ハード
   * ドロップの両経路から同じ形で残るようにする。
   */
  private recordLockedMove(
    falling: FallingBlock,
    lockedCells: LockedCell[]
  ): void {
    this.movesUsed++
    // GameState へ書き戻す (Issue #176): 自動セーブがこの state を
    // そのまま codec で往復させるため、書き戻した時点で手数が保存・
    // 復元の対象になる。表示の更新は呼び出し側シーンが本関数の直後に
    // 発火する onPieceLocked 観測と毎フレームの追従で同じ値を見る。
    if (this.state !== null) this.state.moves = this.movesUsed
    void lockedCells
    this.lockedMoves.push({
      cells: fallingCells(falling).map(c => ({
        value: c.value,
        dCol: c.dCol,
        dRow: c.dRow,
      })),
      col: falling.col,
      row: Math.round(falling.row),
    })
  }

  /**
   * 問題目標の評価と終了確定 (Issue #169)。
   *
   * 連鎖シーケンスの確定時点 (自分の連鎖後 / お邪魔 settle 後) で
   * 純粋関数 evaluateProblemGoal に委ねて評価し、成功なら 'cleared'、
   * 失敗なら 'gameover' で終了させる。水面ルール・次スポーンより
   * 前に呼ぶこと (目標達成が優先)。問題が未設定なら常に false で、
   * 通常モードの終了条件には一切影響しない (Issue #148)。
   */
  private finishProblemIfDecided(
    state: GameState,
    seq: number,
    sevensAtSequenceStart: number
  ): boolean {
    if (this.problemGoal === null) return false
    const verdict = evaluateProblemGoal({
      goal: this.problemGoal,
      sevenRunAchieved: this.problemSevenRunInSequence,
      sevensRemaining: countSevens(state),
      sevensAtStart: sevensAtSequenceStart,
      score: state.score,
      movesUsed: this.movesUsed,
    })
    if (verdict === null) return false
    const success = verdict === 'success'
    // 問題の成否で手が終わる場合も、この手のお邪魔は終了通知
    // (onProblemEnd) より前に確定させる (Issue #166 改定: 他の終了
    // 経路と同じく、終わった手の分を 1 回だけ送る)。
    this.flushMoveGarbage()
    state.status = success ? 'cleared' : 'gameover'
    this.endChainSequence(seq)
    if (success) this.soundManager?.playSfx('puzzle-cleared')
    else this.soundManager?.playSfx('game-over')
    this.callbacks.onProblemEnd?.({
      success,
      movesUsed: this.movesUsed,
      score: state.score,
    })
    return true
  }

  /**
   * 盤面の連鎖を 1 回解決する (mutate)。現在のブロック分と、ターン境界で
   * 落としたお邪魔分で共用する。
   *
   * Issue #143: ロックで固定されたセルが記録されている場合、`runChain`
   * の前に `settleAfterLock` を実行し、接地していないセルをセル単位で
   * 落とし切る (ピースの連結はロックの瞬間に解ける)。これにより消去
   * 判定は、ロックしたセルについては常に接地した盤面だけを見て、
   * 落下途中のセルは接地するまで判定されない。本メソッドは実運用で
   * `runChain` を呼ぶ唯一の経路 (通常着地・ハードドロップの両ロック
   * 経路は `startChainSequence` 経由でここへ来る。対戦も BattleScene
   * が PlayerBoard 経由。お邪魔 settle からの再呼び出しもここ) なので、
   * ここで settle すれば全経路で不変条件が成立する。記録は最初の
   * 呼び出しで消費する: お邪魔経路の再呼び出しでは対象が無く、settle
   * は起きない (お邪魔はスタックの上に接地して置かれるため元々不要。
   * 理由の詳細は `settleAfterLock` の JSDoc 参照)。
   */
  /**
   * settle と連鎖シーケンス継続側の中断判定 (Issue #342 再レビュー M-1)。
   *
   * リザルト凍結 (Issue #150) または対象 state 自身が paused のとき
   * true。判定が state 捕捉である点が重要: リスタート等で state が
   * 差し替わった場合、旧 state の status は 'playing' のままなので
   * 旧連鎖は QA83-33 の契約通り旧 state の上で完走し、副作用だけが
   * 同一性ガードで抑止される。止まるのは「同一 state のまま paused
   * 化された」場合だけである。
   * なお連鎖本体 (runChain) の中断判定は paused のみで、凍結は
   * 含めない (runBoardChain の shouldStop コメント参照)。
   */
  private chainShouldStop(state: GameState): boolean {
    return this.frozenForResult || state.status === 'paused'
  }

  /**
   * 対象 state が paused か (Issue #342 M-1)。継続側では status の
   * 型絞り込みが await を跨いで残り、直接比較が型エラーになる
   * 箇所があるため、メソッド経由で読む。
   */
  private isPaused(state: GameState): boolean {
    return state.status === 'paused'
  }

  private async runBoardChain(state: GameState): Promise<void> {
    const settleCells = this.pendingSettleCells
    this.pendingSettleCells = null
    if (settleCells !== null && settleCells.length > 0) {
      // 重力ステップ間の待機は runChain 側と同じ DI に追随させる
      // (未指定なら settleAfterLock / runChain 側のデフォルト
      // GRAVITY_STEP_DELAY_MS)。
      await settleAfterLock(state, settleCells, {
        gravityStepDelayMs: this.chainStepDelayMs,
        // リザルト凍結 (Issue #150) やポーズ (Issue #342 M-1) が settle の
        // 待機中に立ったら、それ以上セルを落とさない。凍結盤面は update が
        // 描画のみ経路になるのと同じく、決着時点の盤面を保つのが意図で
        // あり、落下途中のセルが凍結後に動き続けるのはその意図に反する。
        // ポーズも同じ: 中断した局面はその場で止まるのが #342 の意味論。
        shouldStop: () => this.chainShouldStop(state),
      })
      // settle 中に state が差し替わっても、旧 state に対する連鎖は
      // 従来通り旧 state の上で完走させる (QA83-33 の契約)。新 state への
      // 副作用の漏れは onClear の同一性ガードと startChainSequence の
      // 継続側チェックが既に抑止しているため、ここで打ち切らない。
      // ただし凍結・ポーズで settle が打ち切られた場合は例外: 接地し切って
      // いない盤面で消去判定を始めると Issue #143 の不変条件 (判定は接地
      // した盤面だけを見る) が崩れるため、連鎖自体を開始しない。継続側
      // (startChainSequence) の凍結・ポーズチェックがシーケンスを終了させる。
      if (this.chainShouldStop(state)) return
    }
    return runChain(state, {
      // テスト用 DI (未指定なら runChain 側のデフォルト CHAIN_STEP_DELAY_MS)。
      stepDelayMs: this.chainStepDelayMs,
      // Issue #107: 重力ステップ間の待機も同じ DI に追随させる。未指定なら
      // runChain 側のデフォルト (GRAVITY_STEP_DELAY_MS) のまま。
      gravityStepDelayMs: this.chainStepDelayMs,
      // 中断判定 (Issue #342 再レビュー M-1): ポーズ (タイトル退出の
      // pauseIfPlaying / P キーの togglePause のどちらでも) で、連鎖を
      // ステップ境界で打ち切る。status は捕捉した state 自身を見る:
      // state 差し替え (QA83-33) では旧 state の status は 'playing'
      // のままなので、旧連鎖は従来通り完走する。
      // リザルト凍結 (frozenForResult) はここには含めない: 凍結中に
      // 進行中だった連鎖は完走し、継続側の凍結チェックで settle・
      // 次スポーンへ進まないのが Issue #150 の設計であり、対戦の
      // 棋譜は「勝者の連鎖が完走した静定局面」で検証される契約
      // (PR #171 #3) がそれに依存する。凍結で止まるのは settle
      // (settleAfterLock 側の shouldStop) と継続側だけであり、
      // M-1 の症状 (同一 state のまま paused 化) とは別経路。
      shouldStop: () => state.status === 'paused',
      // S13: ChainRunner が chainLevel (increment 後の値) を渡してくれる。
      // 旧実装の `state.chainCount + 1` 推定 (clearCells 前は chainCount が未更新)
      // は脆かったため、引数で受け取る方式に統一。
      onClear: (positions, chainLevel, groups) => {
        // 再初期化ガード (Issue #87 レビュー M1): この連鎖が走っている間に
        // リスタート等で state が差し替わっていたら、このステップの副作用
        // (描画・エフェクト・音・お邪魔加算・onChain 通知) はすべて
        // 抑止する。さもないと旧連鎖の消去が新しい盤面の renderer や
        // 相手盤面へのお邪魔転送に漏れてしまう。state の同一性で判定する
        // ため、シングルプレイ側の (見た目だけの) 漏れも同時に防げる。
        if (this.state !== state) return
        // 相変化ゴースト (Issue #64 must#1): 消去位置は ChainRunner が
        // 既に知っているので、Renderer にはフレーム差分で推測させず
        // ここで明示的に渡す。onClear は clearCells の直前に呼ばれるため、
        // Renderer 側は対象セルの値・描画位置をまだ確定できる。
        // 問題目標 make777 の検知 (Issue #169): 消去直前の盤面で、
        // 消去対象に 777 系の特別消去が含まれるかを実際の消去
        // イベントから判定する。問題が設定されていない通常プレイ
        // では何もしない (777 でランは終わらない、Issue #148)。
        if (this.problemGoal?.type === 'make777') {
          // 帰属ゲート (Issue #200): 未消費の配布フォーメーションと
          // 同じセル位置の連続は成功に数えない。消えた連続は消費
          // されるため、後で同じ位置に再形成された 777 は成功に
          // 数える。プレイヤーが作った 777 だけが
          // problemSevenRunInSequence を立てる。
          const attribution = consumeSevenRunClears(
            state,
            positions,
            this.problemPendingSevenRunKeys
          )
          this.problemPendingSevenRunKeys = attribution.nextPending
          if (attribution.credited) {
            this.problemSevenRunInSequence = true
          }
        }
        this.renderer?.notifyCleared(positions)
        this.boardEffects?.onClear(positions)
        const cleared = positions.size
        // お邪魔送信 (Issue #166 改定): ステップごとに換算せず、この
        // ステップの加点を「1 手の合計スコア」へ積むだけにする。換算
        // (しきい値ラダー) と相手への転送は連鎖シーケンス完了時に
        // 1 回だけ行う (flushMoveGarbage 参照)。旧ルール (ステップごと
        // floor(消去数 / 3) を onChain 前に加算し即時転送する方式、
        // Issue #83) は廃止 — 合計してから換算するため、最終ステップ分が
        // 漏れることも、ステップごとに換算して合計がずれることもない。
        // 加点は runChain が state.score へ加えるのと同じ
        // scoreGainForClear(groups, chainLevel) で計算する (一本化)。
        this.moveScore += scoreGainForClear(groups, chainLevel)
        this.callbacks.onChain?.(cleared, chainLevel, groups)
        // 音 (Issue #22):
        //   - 各消去ステップで block-clear。
        //   - 2 連鎖目以降は chain-up を重ねる (盛り上げ用)。
        this.soundManager?.playSfx('block-clear')
        if (chainLevel >= 2) this.soundManager?.playSfx('chain-up')
        // 連鎖ポップアップ (Issue #44): chain-up 音と同じ条件
        // (2 連鎖以上) で自盤面中央へ出す。再トリガーは段の
        // 差し替え + 時間軸リスタート (再パルス) になる。
        if (chainLevel >= CHAIN_POPUP_MIN_LEVEL) {
          this.chainPopup?.show(chainLevel)
        }
      },
    }).then(result => {
      // 干ばつ防止 (Issue #360): 連鎖シーケンスが完了するたび、その手で
      // 実際に消えたブロック総数をカウンタへ加算する。ここは
      // startChainSequence の継続 (次スポーン spawnNextBlockWithEffects
      // を含む後段処理) より前に必ず通るため、次スポーンの生成確率は
      // 加算後のカウンタで決まる。お邪魔 settle 内の連鎖も本メソッドを
      // 通るため、その消去分も同じく加算される。ポーズ等で shouldStop に
      // より打ち切られた連鎖でも、runChain が返した実際に消えた分
      // (totalClears) は加算する (消えた事実は変わらないため)。
      // リプレイ再生は showReplayState のスナップショット表示専用で
      // 本メソッドを通らない (棋譜の再シミュレーションは src/kifu/ の
      // 純粋関数側) ため、ここでの加算がリプレイ表示の状態を作ることはない。
      state.clearsSinceSeven =
        (state.clearsSinceSeven ?? 0) + result.totalClears
    })
  }

  /**
   * 保留お邪魔を盤面へ落下させ、連鎖が起きれば解決する (Issue #83)。
   *
   * - 各お邪魔はキューの順に、列 0, 1, 2, … を巡回して 1 個ずつ割り当て、
   *   その列のスタック最上部 (最も上にある占有セルの 1 つ上) に着地する。
   * - 割り当て列が満杯 (row 0 占有、または自列にはみ出しが居る) で盤内に
   *   入らないお邪魔は未配置として保留キューに残す。
   * - 盤内に入ったお邪魔で連鎖が起きれば解決し、重力で空きができれば
   *   未配置分を再配置する。配置が 1 個も進まなければ打ち切る (有界ループ:
   *   配置試行は「対象総数 + 1」回まで)。
   *
   * 対象は開始時点の保留分のみ (スナップショット)。連鎖解決中の
   * `garbageReceived` で新規に到着した分は今回の対象に含めず、保留キュー
   * に残して次のターン境界へ持ち越す。新規到着分は一度も配置試行されて
   * いないため、未配置には数えない (数えると、到着タイミングだけで
   * 何もできないうちに gameover が確定してしまう)。
   *
   * 戻り値: 対象 (スナップショット分) のうち、配置を試行したが盤内に
   * 入らなかったお邪魔の個数。settle 中の新規到着分は含まない。
   */
  private async settlePendingGarbage(state: GameState): Promise<number> {
    // スナップショット: 開始時点の保留分を対象として切り離し、以降の
    // 新規到着は保留キュー側に積まれるようにする。
    const snapshot = this.pendingGarbageIn
    this.pendingGarbageIn = []
    // 未配置の残分は settleRemaining に保持し、表示同期と
    // getPendingGarbageIn() が合算を返すようにする (レビュー N-1)。
    this.settleRemaining = snapshot
    let remaining = snapshot
    const maxAttempts = snapshot.length + 1
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (remaining.length === 0) break
      const result = this.dropPendingGarbage(state, remaining)
      remaining = result.unplaced
      this.settleRemaining = remaining
      // 保留表示は「未配置の対象分 + 新規到着分」の合算で同期する。
      this.syncPendingGarbage()
      if (result.placed === 0) break
      // お邪魔自身も通常セルとして連鎖に参加する。連鎖・重力で空きが
      // できれば、次イテレーションで未配置分を再配置する。
      await this.runBoardChain(state)
      if (this.state !== state) break
      // リザルト凍結 (Issue #150 レビュー M1): settle 内の連鎖の解決中に
      // 凍結されたら、次イテレーションで未配置分を凍結盤面へ置かない。
      // 残分は下の合流処理で保留キューへ戻り、シーケンス継続側
      // (startChainSequence) の凍結チェックがシーケンスを終える。
      // ポーズ (Issue #342 M-1) も同じ: 中断した局面へお邪魔を置かない。
      if (this.chainShouldStop(state)) break
    }
    if (this.state === state) {
      // 未配置の対象分は新規到着分より受け取りが先なので、キューの
      // 先頭側へ戻して受け取り順を保つ。マージ完了後に残分をクリアする。
      this.pendingGarbageIn = [...remaining, ...this.pendingGarbageIn]
      this.settleRemaining = []
      this.syncPendingGarbage()
    }
    // state が差し替わって中断した場合は initWithState が残分をリセット
    // 済みのため、ここでは触らない (新しい盤面の settle 残分を消さない)。
    return remaining.length
  }

  /**
   * 渡されたキューの先頭から、列巡回で盤面へ落下させる (mutate)。
   * 戻り値: 盤内に入った個数と、入らなかった分 (順序保持)。
   */
  private dropPendingGarbage(
    state: GameState,
    queue: readonly BlockValue[]
  ): { placed: number; unplaced: BlockValue[] } {
    // 配置規則の実体は純粋関数 `dropGarbageValues` (src/game/garbage.ts)
    // に一本化されている (棋譜リプレイと共有するため, Issue #168)。
    // お邪魔由来マーク (Issue #159) も共有関数内の配置処理が付ける
    // ため、実プレイ・リプレイで値とマークが必ず一致する。
    const result = dropGarbageValues(state, queue)
    // 棋譜記録 (Issue #168): この試行で盤内に入った配置 (値 + 列) を
    // 試行単位で観測する。
    if (result.placements.length > 0) {
      this.callbacks.onGarbageDropped?.(result.placements)
    }
    return { placed: result.placedValues.length, unplaced: result.unplaced }
  }

  /**
   * 連鎖シーケンスの終了処理 (Issue #87 レビュー S2)。
   *
   * `seq` が現在の所有者のときだけ `isChaining` を落とす。旧シーケンスの
   * 継続が、再初期化後の新しいシーケンスのフラグを落とすことはない。
   */
  private endChainSequence(seq: number): void {
    if (this.chainSeq !== seq) return
    this.chainSeq = 0
    this.isChaining = false
    this.resolveChainQuiescentWaiters()
  }

  /** 連鎖シーケンスが現在走っているか (Issue #168 レビュー #3)。 */
  get isChainSequenceActive(): boolean {
    return this.isChaining
  }

  /**
   * 現在の連鎖シーケンスが静定する (isChaining が落ちる) まで待つ
   * Promise (Issue #168 レビュー #3)。走っていなければ即解決する。
   * 再初期化・破棄でも解決する (局面自体が差し替わるため、呼び出し側は
   * 解決後に局面の同一性を再確認すること)。
   */
  whenChainSequenceQuiescent(): Promise<void> {
    if (!this.isChaining) return Promise.resolve()
    return new Promise<void>(resolve => {
      this.chainQuiescentWaiters.push(resolve)
    })
  }

  private resolveChainQuiescentWaiters(): void {
    const waiters = this.chainQuiescentWaiters
    this.chainQuiescentWaiters = []
    for (const resolve of waiters) resolve()
  }

  /**
   * 着水後の連鎖を起動 (mutate)。
   * 連鎖完了 → (終了判定: 問題目標があれば問題評価、無ければ
   * タイムアタックのクリア判定) → 保留お邪魔の落下・連鎖
   * 解決 → (同終了判定) → 確定盤面での水面ルール判定
   * → 次ブロックスポーン。
   */
  /**
   * 連鎖シーケンス確定時点の終了判定の振り分け (Issue #169 レビュー
   * SHOULD-4 で確定した規則)。
   *
   * 問題目標が設定されている盤面では、問題評価 (`finishProblemIfDecided`)
   * だけが終了判定者になる: タイムアタックモードの問題ランでも、
   * 盤面の 7 全消しはタイムアタッククリアとしてランを終わらせず、
   * 問題の成否 (onProblemEnd / 棋譜記録) でだけ終わる。問題目標が
   * 無い盤面では従来通りタイムアタック判定のみが働く。残る終了条件は
   * 水面ルールの gameover のみで、これは呼び出し側が本判定の後に見る。
   *
   * Issue #166 改定との統合: 終了が確定する経路では、この手のお邪魔を
   * 終了通知より前にちょうど 1 回だけフラッシュする。問題経路は
   * `finishProblemIfDecided` が成否確定後に、タイムアタック経路は
   * `tryFinishTimeAttack` がクリア確定時に、それぞれ内側でフラッシュ
   * する (終了しない場合はどちらもフラッシュしない)。
   */
  private finishRunIfDecided(
    state: GameState,
    seq: number,
    sevensAtSequenceStart: number
  ): boolean {
    if (this.problemGoal !== null) {
      return this.finishProblemIfDecided(state, seq, sevensAtSequenceStart)
    }
    return this.tryFinishTimeAttack(state, seq, sevensAtSequenceStart)
  }

  /**
   * タイムアタック (= お題ゲーム) のクリアでランを終了させる
   * (Issue #148)。盤面の 7 がすべて消えていれば status を終端
   * (`'cleared'`) に確定し true を返す。判定は純粋関数
   * `isTimeAttackCleared` に委ねる。
   * 水面判定・次スポーンより前に呼ぶこと (クリアが水面ルールより
   * 優先される — 同じ連鎖で両方が起きてもクリアの勝ち/記録として
   * 終了する。Issue #83 以前のクリア判定と同じ優先順位)。
   */
  private finishTimeAttackIfCleared(
    state: GameState,
    seq: number,
    sevensAtSequenceStart: number
  ): boolean {
    // トリガーとなったピースが固定される前の時点で 7 が無かった
    // 盤面はクリアにしない (isTimeAttackCleared のコメント参照:
    // 最後の 7 が消えた瞬間がクリアであり、最初から無いのは
    // お題として成立していない)。
    if (sevensAtSequenceStart <= 0) return false
    if (!isTimeAttackCleared(state)) return false
    state.status = 'cleared'
    this.endChainSequence(seq)
    this.soundManager?.playSfx('puzzle-cleared')
    this.callbacks.onTimeAttackComplete?.()
    return true
  }

  /**
   * タイムアタックのクリアでこのシーケンスを終了できるか試みる
   * (Issue #148 / #166、レビュー nit の構造対策)。
   *
   * クリア条件を満たすときだけ、この手のお邪魔を先にフラッシュして
   * から {@link finishTimeAttackIfCleared} で終了させ、true を返す。
   * フラッシュは終了通知 (onTimeAttackComplete) より前・クリア経路
   * でのみ・ちょうど 1 回だけ、という順序と回数をここに閉じ込める。
   *
   * クリアで終了しなかった場合は false を返し、呼び出し側は通常の
   * シーケンス終了経路へフォールスルーする (そちらで必ず
   * `endChainSequence` が実行されるため、`isChaining` が立ったままに
   * なる経路は存在しない)。現行では finishTimeAttackIfCleared は
   * ここで確認した 2 条件を同期的に再判定するだけなので、ガードを
   * 通過した後に false を返すことはないが、将来その契約が変わっても
   * 安全なよう、戻り値で分岐する形にしておく。万一フラッシュ後に
   * false で戻った場合も、後段の `flushMoveGarbage` は
   * `moveGarbageFlushed` ガードで no-op になるため二重送信には
   * ならない。
   */
  private tryFinishTimeAttack(
    state: GameState,
    seq: number,
    sevensAtSequenceStart: number
  ): boolean {
    if (sevensAtSequenceStart <= 0) return false
    if (!isTimeAttackCleared(state)) return false
    this.flushMoveGarbage()
    return this.finishTimeAttackIfCleared(state, seq, sevensAtSequenceStart)
  }

  /**
   * 1 手のお邪魔送信量を確定し、対戦側へ通知する (Issue #166 改定)。
   *
   * - 換算は {@link garbageCountForMoveScore} (しきい値ラダー) を 1 回だけ。
   *   `moveScore` にはシーケンス内の全ステップ (初期連鎖 + お邪魔
   *   settle の連鎖) の加点が合計済みのため、最終ステップ分も漏れない。
   * - 確定量は `pendingGarbageOut` へ積み、直後に `onMoveComplete` を
   *   1 回だけ発火する (BattleScene が consume して相手へ転送する)。
   * - 二重呼び出しは `moveGarbageFlushed` ガードで no-op。終了経路
   *   (通常完了 / gameover / タイムアタック達成 / 問題の成否確定) の
   *   すべてが本メソッドを経由するため、どの経路でもちょうど 1 回
   *   だけ確定する。
   * - state 差し替えで中断された場合は呼ばない (呼び出し側が
   *   {@link discardMoveScore} で破棄する)。
   */
  private flushMoveGarbage(): void {
    if (this.moveGarbageFlushed) return
    this.moveGarbageFlushed = true
    const n = garbageCountForMoveScore(this.moveScore)
    this.moveScore = 0
    if (n > 0) this.pendingGarbageOut += n
    this.callbacks.onMoveComplete?.()
  }

  /**
   * 進行中の手のスコア蓄積を、送信せずに破棄する (state 差し替え時)。
   *
   * `seq` のシーケンスが現在の所有者である (または所有者が居ない) とき
   * だけ破棄する。旧シーケンスの継続が、新しい state で始まった新
   * シーケンスの蓄積を巻き込んで消さないためのガード (chainSeq の
   * 所有権モデル、Issue #87 レビュー S2 と同じ考え方)。
   */
  private discardMoveScore(seq?: number): void {
    if (seq !== undefined && this.chainSeq !== seq && this.chainSeq !== 0) {
      return
    }
    this.moveScore = 0
    this.moveGarbageFlushed = true
  }

  /**
   * 次ブロックをスポーンし、スポーンに伴う副作用 (着水検知リセット /
   * fast-fall・ロックディレイ解除 / 空中フェーズ開始 / スポーン SE /
   * 棋譜記録) を一括で行う。
   *
   * 連鎖シーケンスの通常完了 (startChainSequence の継続) と、ポーズ
   * 解除時の回復スポーン (togglePause、Issue #342 M-1) で共有する。
   *
   * @returns スポーンできたら true。既に fallingBlock がある場合のみ
   *   何もせず false。
   */
  private spawnNextBlockWithEffects(state: GameState): boolean {
    if (!spawnNextBlock(state, this.spawnRng, this.pieceSource ?? undefined)) {
      return false
    }
    // スポーンはビーカー上空で起きるため、ここでは波紋・泡は出さない
    // (着水は水面通過時に onEnterWater で発火する, Issue #68)。
    // 着水検知の前回行は新しいピースの最下セルのスポーン行でリセットする。
    this.prevFallingRow =
      state.fallingBlock !== null ? fallingLowestRow(state.fallingBlock) : null
    // 新ブロックへ fast-fall 状態を持ち越さない (Issue #84 / #105)。
    this.clearFastFall()
    // 新ブロックへロックディレイを持ち越さない (Issue #141)。
    this.clearLockDelay()
    // 新ブロックは空中フェーズから始まる (Issue #71)。
    this.airPhaseRemainingMs = AIR_PHASE_MS
    this.soundManager?.playSfx('block-spawn')
    // 棋譜記録 (Issue #168): 次ピースのスポーンを観測する。連鎖継続から
    // 呼ばれた時点で、前の手の連鎖・お邪魔落下は全て終わっている。
    this.notifyPieceSpawned(state)
    return true
  }

  /**
   * @param sevensAtSequenceStart クリア判定のゲート用: トリガーと
   * なったピースが固定される直前に呼び出し側 (着地パス / ハード
   * ドロップ) が取った残り 7 の個数。固定後に取ると、固定した
   * ピース自身の 7 がゲートを武装させてしまい、そのピースの 7 が
   * 同連鎖で全て消えただけで (お題の 7 が最初から無い盤面でも)
   * クリアと誤判定する (Issue #148 レビュー S1)。countSevens は
   * 盤面 + はみ出しのみを数え落下ピースを含まないため、固定前に
   * 取ればお題として最初からあった 7 だけが数えられる。連鎖・
   * settle の消去でしか 7 は減らないため、ゲートが 1 以上で
   * 終了時に 0 なら「このシーケンスで最後の 7 が消えた」と言える。
   */
  private startChainSequence(sevensAtSequenceStart: number): void {
    const state = this.state
    if (state === null) return
    this.problemSevenRunInSequence = false
    // 新しい手の開始 (Issue #166 改定): スコア蓄積とフラッシュ済み
    // ガードをリセットする。
    this.moveScore = 0
    this.moveGarbageFlushed = false

    const seq = ++this.chainSeqCounter
    this.chainSeq = seq
    this.isChaining = true
    void this.runBoardChain(state)
      .then(async () => {
        if (this.state !== state) {
          // 中断された手のお邪魔は送らない (新しい対局へ持ち越さない)。
          this.discardMoveScore(seq)
          this.endChainSequence(seq)
          return
        }

        // ポーズによる中断 (Issue #342 再レビュー M-1): 連鎖はステップ
        // 境界で打ち切られた。終了判定・お邪魔 settle・水面判定・次
        // スポーンは一切行わず、シーケンスをここで終える。局面は
        // fallingBlock=null のまま paused で保存されうるが、次ブロック
        // はポーズ解除 (togglePause) の回復スポーンで補充されるため
        // ソフトロックしない。中断した手のお邪魔は state 差し替え時と
        // 同じく送らない (discardMoveScore)。既に完了したステップの
        // 消去・加点は state に残る。
        if (this.isPaused(state)) {
          this.discardMoveScore(seq)
          this.endChainSequence(seq)
          return
        }

        // 終了判定 (Issue #148 / #169 レビュー SHOULD-4 で確定した規則):
        // 問題目標が設定されている間は問題評価だけが終了判定者であり、
        // タイムアタックのクリア判定はランを終わらせない。目標が無い
        // 間は従来通りタイムアタック判定のみが働く。どちらの場合も
        // お邪魔 settle や水面判定より優先する。終了が確定する場合は
        // この手のお邪魔を終了通知より前に確定させる (Issue #166
        // 改定: 終わった手の分も相手へ送る。フラッシュは
        // finishRunIfDecided の内側で行う)。
        if (this.finishRunIfDecided(state, seq, sevensAtSequenceStart)) {
          return
        }

        // リザルト表示中の凍結 (Issue #150): 対戦で相手側の決着により
        // 凍結された盤面は、進行中だった連鎖の継続で settle・水面判定・
        // 次スポーンへ進まない (最終盤面は決着時点のまま保つ)。ただし
        // 自盤面のクリア確定 (上の finishTimeAttackIfCleared) は
        // 凍結より優先する: 同時達成でも自盤面の status は 'cleared' に
        // 確定し、勝敗通知だけが BattleScene の先着で抑止される
        // (TD108-VS-05)。決着を起こした側自身の継続は、コールバック
        // 発火 (= 凍結) より前に終端分岐へ入るため、ここの検査には
        // 掛からない。
        if (this.frozenForResult) {
          this.endChainSequence(seq)
          return
        }

        // ターン境界 (Issue #83): 現在のブロックの連鎖解決後・次スポーン前に、
        // 保留お邪魔を盤面へ落下させ、その連鎖まで解決する。保留中のお邪魔は
        // ここに来るまで盤面セルではないため、着地・連鎖・水面の各判定には
        // 一切関与しない。
        const unplaced = await this.settlePendingGarbage(state)
        if (this.state !== state) {
          this.discardMoveScore(seq)
          this.endChainSequence(seq)
          return
        }
        // settle 中に対戦の決着で凍結された場合も同様に打ち切る (Issue #150)。
        if (this.frozenForResult) {
          this.endChainSequence(seq)
          return
        }
        // settle 中にポーズされた場合も打ち切る (Issue #342 M-1)。
        // 次スポーンはポーズ解除時の回復スポーンが担う (上の初回連鎖の
        // 中断と同じ扱い)。
        if (this.isPaused(state)) {
          this.discardMoveScore(seq)
          this.endChainSequence(seq)
          return
        }

        // お邪魔由来の連鎖で終了条件が成立した場合も同じ判定者で
        // 終了する (Issue #148 / #169、上の finishRunIfDecided と同じ規則)。
        // settle の連鎖の加点も moveScore に合計済みのため、終了が
        // 確定すれば手全体 (初期連鎖 + settle 連鎖) のお邪魔を終了
        // 通知より前に 1 回で送れる (Issue #166 改定)。
        if (this.finishRunIfDecided(state, seq, sevensAtSequenceStart)) {
          return
        }

        // 終端 status (cleared / gameover) の確定はこの連鎖継続内でのみ行う。
        // BattleScene の settled 先着不変条件 (引き分け不在・Issue #60) がこれに
        // 依存しているため、同期的な gameover パス等を足すときは onDraw 撤去判断を
        // 再検討すること。
        // Issue #83 / #148: スコアアタックでは合計 7 の消去は得点にのみ
        // 効き、7 を全消ししてもゲームは終わらない。タイムアタックの
        // クリアは上の分岐が担い、ここまで来たランの終了条件は下の
        // 水面ルールのみ。

        // 水面ルール (Issue #71 + #83): お邪魔の落下・連鎖解決まで全て終わり
        // 盤面が確定した時点で判定する。はみ出しブロックが残っているか、
        // 盤内に入り切らなかった未配置のお邪魔が残っていれば gameover。
        // 連鎖で自列の下が消えて盤面内へ沈み込んでいれば (overflowCells が
        // 解消していれば) 続行する。お邪魔由来の連鎖で現在ブロックのはみ出しが
        // 沈み込む救済も、この確定盤面での判定に含まれる。
        if ((state.overflowCells?.length ?? 0) > 0 || unplaced > 0) {
          // gameover で手が終わる場合も、この手のお邪魔は失わない
          // (Issue #166 改定: 終了通知より前にフラッシュする)。
          this.flushMoveGarbage()
          state.status = 'gameover'
          this.endChainSequence(seq)
          this.soundManager?.playSfx('game-over')
          this.callbacks.onGameOver?.()
          return
        }

        // 通常完了: 次スポーンの前にこの手のお邪魔を確定・転送する。
        this.flushMoveGarbage()

        // スポーンは空中へ常に行う (スポーン不能による gameover は廃止)。
        // fallingBlock が残っている異常系でのみ false になりうるが、その場合は
        // スポーンせず通常ループへ戻す (終端 status はここでは確定しない)。
        if (!this.spawnNextBlockWithEffects(state)) {
          this.endChainSequence(seq)
          return
        }
        this.endChainSequence(seq)
      })
      .catch(() => {
        // runChain は通常 reject しない。万一の例外でも連鎖中フラグを
        // 残して盤面を固まらせない (終端 status は確定しない)。
        // 例外で中断した手のスコア蓄積は送らずに破棄する。
        this.discardMoveScore(seq)
        this.endChainSequence(seq)
      })
  }

  // ----------------------------------------------------------------------
  // 入力 API (左右移動・ドロップ)
  // ----------------------------------------------------------------------

  /** 左右移動。封じ条件 (status / 連鎖) は内部で見る。 */
  tryMove(deltaCol: number): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    const newCol = falling.col + deltaCol
    if (!canMoveFallingTo(state, newCol)) return
    falling.col = newCol
    // ロックディレイ (Issue #141): 接地中の成功した移動はタイマーを
    // リセットする。移動で支えを失った場合はキャンセルされる。
    this.refreshLockDelayAfterAction()
  }

  /**
   * 現在の落下ブロックが着水済みか (Issue #174)。
   *
   * 着水スプラッシュのラッチ (`enteredWaterBlock`) が対象ブロックを
   * 指していれば着水済み。ラッチは復元時にリセットされるため、復元
   * された水中ブロックについては位置からの述語 (`hasEnteredWater`)
   * でも判定する (復元直後の水中ブロックでも fast-fall できる)。
   */
  private hasFallingEnteredWater(falling: FallingBlock): boolean {
    return this.enteredWaterBlock === falling || hasEnteredWater(falling)
  }

  /**
   * ↓ ソフトドロップ (高速落下)。fast-fall ラッチを立てる (Issue #84)。
   *
   * 即時応答として従来の一発ブーストも併用し、さらに fast-fall ラッチ
   * を立てる: ラッチ中は着地 (または次のスポーン) まで毎 update の
   * 物理ステップ前に velocity が FAST_FALL_VELOCITY を下回らないよう
   * 引き上げられる。一発ブーストだけでは水中抗力で終端速度へすぐ
   * 減衰し体感が鈍かったための作り替え (Issue #84)。
   *
   * Issue #174: 着水前 (空中フェーズ中と、水面より上の落下中) は完全な
   * no-op とする。かつては空中フェーズを即時終了して落下を始めていた
   * が、意図しない誤爆が多かったため廃止した。空中での押下は破棄され、
   * ラッチも残らない (着水後に改めて押す必要がある)。着水の判定は
   * `hasFallingEnteredWater` で行うため、復元された水中ブロックは
   * 即座に fast-fall できる。ハードドロップ (↑) は従来通り空中でも
   * 有効で、空中フェーズを終わらせるのはハードドロップだけである。
   *
   * キーボード ↓ もタッチの下スワイプ / 下タップも同じ tryDrop を通る
   * ため、入力経路によらず同じ体感になる。
   *
   * Issue #105: ラッチは対象ブロックの参照 (`fastFallLatchBlock`) と
   * 対で記録し、そのブロックにだけ適用する。次ブロックへの持ち越しは
   * update 側の参照照合で構造的に防ぐ。
   */
  tryDrop(): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    if (!this.hasFallingEnteredWater(falling)) return
    falling.velocity += DROP_BOOST_VELOCITY
    this.fastFallLatched = true
    this.fastFallLatchBlock = falling
  }

  /**
   * 長押しソフトドロップの開始 (Issue #105)。
   *
   * タッチの「ブロックより下を押している間だけ加速」専用の入口。
   * tryDrop のラッチと違い、加速は endFastFall が呼ばれるまで (=
   * ポインタを離すまで) の間だけ続き、離せば同じブロックが通常速度に
   * 戻る。対象は開始時点の落下ブロックに束縛され、着地・スポーン・
   * 初期化でも解除されるため、次ブロックへは漏れない。
   *
   * 即時ブーストは行わない (次の update で速度下限が即座に効くため、
   * 体感の遅延は 1 フレーム以内)。
   *
   * Issue #174: tryDrop と同じく、着水前は完全な no-op とする。空中で
   * 押し始めて保持したまま着水しても加速は始まらない (押下そのものが
   * 破棄されるため、着水後に押し直す必要がある)。
   */
  startFastFall(): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    if (!this.hasFallingEnteredWater(falling)) return
    this.fastFallHeld = true
    this.fastFallHeldBlock = falling
  }

  /**
   * 長押しソフトドロップの終了 (Issue #105)。
   *
   * ポインタを離した/キャンセルされた時点で呼ばれる。どの状態から
   * 呼ばれても安全な no-op になりうるよう、ガードは設けない
   * (凍結中だけは例外: `freezeForResult` が fast-fall 状態を解除済み
   * なので、早期 return でも解除漏れにはならず、落下ブロックの
   * velocity を凍結後に触らないことを構造的に保証する)。
   *
   * 速度の戻し方は区間で異なる:
   * - 水中: 速度そのものは触らない。水中物理の粘性抵抗が終端速度へ
   *   自然に減衰させる。
   * - 空中 (対象ブロックがまだ落下中で `row < WATER_ENTRY_ROW`):
   *   空中区間には抵抗が無く速度は自然減衰しないため、離した時点で
   *   そのままにすると fast-fall 速度 (12 row/s) に張り付いたまま
   *   着水してしまう。そこで、スポーン位置から静止で自由落下した場合に
   *   現在の row で到達する速度 (`freeFallVelocityAtRow`) へ明示的に
   *   クランプして通常速度へ戻す。
   */
  endFastFall(): void {
    if (this.frozenForResult) return
    const falling = this.state?.fallingBlock ?? null
    if (
      this.fastFallHeld &&
      falling !== null &&
      this.fastFallHeldBlock === falling &&
      falling.row < WATER_ENTRY_ROW
    ) {
      falling.velocity = Math.min(
        falling.velocity,
        freeFallVelocityAtRow(falling.row)
      )
    }
    this.fastFallHeld = false
    this.fastFallHeldBlock = null
  }

  /** ロックディレイのタイマーと対象ブロック参照を解除する (Issue #141)。 */
  private clearLockDelay(): void {
    this.lockDelayRemainingMs = null
    this.lockDelayBlock = null
    this.lockDelayClickPending = false
  }

  /**
   * 接地中に成功した移動・回転の後のタイマー調整 (Issue #141)。
   *
   * 計算は純粋関数 refreshLockDelayOnAction に委ねる: 接地したままなら
   * 全量リセット (上限なし)、支えを失って浮いたらキャンセル。タイマーが
   * 動いていない (未着地) ときは何もしない — 着地の始動と着地音は
   * update 側の stepLockDelay が担う。
   */
  private refreshLockDelayAfterAction(): void {
    const state = this.state
    if (state === null || this.lockDelayRemainingMs === null) return
    this.lockDelayRemainingMs = refreshLockDelayOnAction(
      state,
      this.lockDelayRemainingMs
    )
    if (this.lockDelayRemainingMs === null) {
      this.lockDelayBlock = null
      this.lockDelayClickPending = false
    }
  }

  /** fast-fall 状態 (ラッチ・長押し) を対象ブロック参照ごと全て解除する。 */
  private clearFastFall(): void {
    this.fastFallLatched = false
    this.fastFallLatchBlock = null
    this.fastFallHeld = false
    this.fastFallHeldBlock = null
  }

  /**
   * 現在の落下ブロックに fast-fall の速度下限を適用すべきか (Issue #105)。
   *
   * - 長押し: 対象参照が一致するときだけ true。食い違っていたら
   *   持ち越しとみなして長押し状態も解除する (ラッチと同じ最終防衛線)。
   * - ラッチ: 対象参照が一致するときだけ true。対象参照が未記録
   *   (null) のまま立っている場合は現在のブロックを引き継ぐ。別ブロック
   *   の参照が残っていたら持ち越しとみなしてラッチを解除し false
   *   (どの解除経路を取りこぼしても次ブロックへ漏らさないための
   *   最終防衛線)。
   */
  private isFastFallActive(falling: FallingBlock): boolean {
    if (this.fastFallHeld) {
      if (this.fastFallHeldBlock === falling) {
        return true
      }
      // 長押し対象が現在のブロックと食い違う = 解除経路の取りこぼし。
      // ラッチ側と同じく、持ち越し状態はここで掃除して残さない
      // (Issue #105 レビュー N1)。
      this.fastFallHeld = false
      this.fastFallHeldBlock = null
    }
    if (!this.fastFallLatched) return false
    if (this.fastFallLatchBlock === null) {
      this.fastFallLatchBlock = falling
      return true
    }
    if (this.fastFallLatchBlock === falling) return true
    this.fastFallLatched = false
    this.fastFallLatchBlock = null
    return false
  }

  /**
   * ハードドロップ (Issue #84)。落下ブロックを着地行まで瞬間移動させ、
   * あとは通常着地パス (update 内) と同一の結果にする。
   *
   * 「移動だけが瞬間」で、着水スプラッシュ・着地演出・音・連鎖起動の
   * 規則は通常着地と揃える:
   *   - 現在 row → 着地行で水面を跨ぎ、着地行が盤面内 (>= 0) の場合のみ
   *     onEnterWater を 1 回発火する (既に水中なら発火しない。着地行が
   *     -1 = はみ出しでも発火しない)。
   *   - lockFallingBlock が実際に固定した場合 (fallingBlock が消えた
   *     場合) のみ、着地行 >= 0 で onLand と block-land SFX を出す
   *     (通常パスの「lock が no-op のとき演出・音を出さない」規則)。
   *     ただしロックディレイ中のピースは着地の瞬間に発火済みのため、
   *     ここでは再発火しない (Issue #141 レビュー)。
   *   - startChainSequence は lock が no-op でも起動する (通常パスと
   *     同じ現行規則。終端 status の確定は従来通り連鎖継続内のみ)。
   *   - fast-fall ラッチは着地で解除する。
   */
  tryHardDrop(): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    // 着地行が求まらない場合は完全に no-op (空中フェーズも消費しない、
    // ラッチ・prevFallingRow も触らない)。副作用は着地が確定してから。
    const landingRow = findLandingRow(state)
    if (landingRow === null) return
    // 空中フェーズ中なら終了させる (落下を経ずに直接着地する)。
    if (this.airPhaseRemainingMs > 0) this.airPhaseRemainingMs = 0
    const bottomCell = pieceBottomCell(fallingCells(falling))
    const prevLowestRow = fallingLowestRow(falling)
    const landedCol = falling.col
    const bottomRow = landingRow + bottomCell.dRow
    // 着水スプラッシュ: update の enteredWater 判定を「現在の最下セル行 →
    // 着地時の最下セル行」に対して適用する (Issue #110)。update 側と
    // 同じくピースごとのラッチ (enteredWaterBlock) を共有し、既に着水
    // 済みのピースでは再発火しない (Issue #110 レビュー round3)。
    if (
      this.enteredWaterBlock !== falling &&
      enteredWater(prevLowestRow, bottomRow) &&
      bottomRow >= 0
    ) {
      this.enteredWaterBlock = falling
      this.boardEffects?.onEnterWater(landedCol + bottomCell.dCol)
      // 着水音 (Issue #131): update 側と同じくラッチ共有で 1 回だけ鳴らす。
      this.soundManager?.playSfx('block-splash')
    }
    falling.row = landingRow
    // 着地で fast-fall 状態 (ラッチ・長押し) を解除する (Issue #84 / #105)。
    this.clearFastFall()
    // ロックディレイ (Issue #141) 中のピースは、タイマー始動時 (着地の
    // 瞬間) に着地音・着地演出を既に発火済みである。そのピースをここで
    // 固定しても着地フィードバックを二重に出さない。ただし復元で導出
    // されたタイマーは着地フィードバックが未発火 (lockDelayClickPending)
    // なので、その場合は従来通りここで発火する。
    const touchdownFeedbackFired =
      this.lockDelayRemainingMs !== null &&
      this.lockDelayBlock === falling &&
      !this.lockDelayClickPending
    // ハードドロップはロックディレイ (Issue #141) を経由せず即固定する。
    // 接地中でタイマーが回っているピースへのハードドロップも同様で、
    // タイマーはここで破棄する (固定後のピースに残さない)。
    this.clearLockDelay()
    // クリア判定のゲート用 (Issue #148 レビュー S1): 通常着地パスと
    // 同じく、固定される直前の 7 の個数を取る (countSevens は落下
    // ピースを含まないため、お題として最初からあった 7 だけが数えられる)。
    const sevensAtSequenceStart = countSevens(state)
    // Issue #143: 通常着地パスと同じく、固定されたセルを settle 対象に記録。
    this.pendingSettleCells = lockFallingBlock(state)
    if (this.pendingSettleCells !== null) {
      // 問題の手数記録 (Issue #169): 実際に固定できた手だけを数える。
      this.recordLockedMove(falling, this.pendingSettleCells)
      // 棋譜記録 (Issue #168): 実際に固定できた場合だけロックを観測する。
      this.notifyPieceLocked(falling, this.pendingSettleCells)
    } else {
      // ロック no-op でも連鎖シーケンスは起動する (通常パスと同じく
      // その結果を棋譜に残す、#4)。
      this.notifyNoOpLockSequence(falling)
    }
    const locked = state.fallingBlock === null
    if (locked && !touchdownFeedbackFired) {
      // はみ出し着地 (最下セルが盤面より上) は通常パスと同様 onLand を出さない。
      if (bottomRow >= 0) {
        this.boardEffects?.onLand(bottomRow, landedCol + bottomCell.dCol)
      }
      this.soundManager?.playSfx('block-land')
    }
    // 着水検知の前回行を通常パスと矛盾しないよう同期する (lock 成功時は
    // スポーン継続が新ピースの行で上書きする。no-op 時は着地行が
    // 次フレームの prevRow になり、着水の誤発火・不発火を防ぐ)。
    this.prevFallingRow =
      state.fallingBlock !== null ? fallingLowestRow(state.fallingBlock) : null
    this.startChainSequence(sevensAtSequenceStart)
    // 飛行中のハードドロップは、その場で飛行と描画抑止を終える
    // (Issue #103 レビュー round 2 should-2)。ロックされたブロックは
    // 確定セルとして描かれるため、飛行プレビューとの二重表示を防ぐ。
    // lock が no-op の場合は fallingBlock が残るため何も起きない。
    this.endFlightIfBlockLocked()
  }

  /**
   * 回転 (Issue #110)。Z = 左回転 / X = 右回転、タッチは 2 本指ひねり。
   *
   * 回転自体は純粋関数 `rotateFallingBlock` (src/game/piece.ts) に委譲し、
   * ここでは入力封じ (status / 連鎖) だけを見る。空中フェーズ・落下
   * フェーズの両方で有効で、回転しても空中フェーズのタイマーは
   * リセットしない。
   *
   * Issue #145: 空中フェーズかどうかはフェーズの所有者であるここが
   * `inAirPhase` として明示的に渡す (純粋関数側はタイマーを持たない)。
   * 空中フェーズでは沈水ルール (回転結果のセル中心が水面下になる姿勢は
   * 不可) が効く。保留お邪魔との干渉は GameState.pendingGarbage を
   * 検証側が読むため、ここで渡すものはない。
   */
  tryRotate(direction: RotateDirection): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    if (state.fallingBlock === null) return
    // ロックディレイ (Issue #141): 接地中の成功した回転はタイマーを
    // リセットする。回転で支えを失った場合はキャンセルされる。
    // 回転に失敗した場合はタイマーに触れない。検証 (#145 の保留お邪魔
    // 干渉・沈水ルール) は成功した回転にだけ後段の効果が付くのと対で、
    // 棄却された回転はアニメーション (描画側はセル集合の変化からのみ
    // 検知する) も状態変化も生まない。
    // なお通常フローでは沈水ルールとロックディレイが同時に効くことは
    // ない: ディレイは接地後にのみ始動し、update は空中フェーズ中は
    // 早期 return してタイマーを進めず、ハードドロップは空中タイマーを
    // 0 にするため、接地中の回転で inAirPhase が true になることはない
    // (保留お邪魔干渉は効く)。例外は復元時のみで、initWithState は空中
    // タイマーを row <= SPAWN_ROW から、ロックディレイを接地判定から
    // 独立に導出するため、スポーン行で接地した復元局面では両方が立ち
    // うる。それでも update の早期 return でディレイは進まず、その回転
    // に沈水ルールが効くのも妥当なため、実害はない。
    if (
      rotateFallingBlock(state, direction, {
        inAirPhase: this.airPhaseRemainingMs > 0,
      })
    ) {
      this.refreshLockDelayAfterAction()
    }
  }

  /**
   * リザルト表示用に盤面を凍結する (Issue #150)。
   *
   * 対戦の勝敗確定時に BattleScene が両盤面へ呼ぶ。status は書き換え
   * ない (勝者の 'playing' を終端扱いにすると結果表示や経過時間の
   * 意味が変わるため、凍結はランタイムフラグで表す)。fast-fall 状態は
   * その場で解除し、以後 update は描画のみ、入力 API は全て no-op に
   * なる。お邪魔の授受 (`garbageReceived` / `consumePendingGarbage`) と
   * `endFastFall` も同じく凍結中はゲーム状態を変えない。解除は
   * `initWithState` (リスタート / 新規開始) でのみ行う。
   */
  freezeForResult(): void {
    this.frozenForResult = true
    this.clearFastFall()
  }

  /**
   * P: playing ↔ paused 切替。終端状態 (gameover 等) では無視。
   *
   * ポーズ中の連鎖の扱い (Issue #342 再レビュー M-1 で決定): 連鎖は
   * pauseIfPlaying でも本トグルでも、status が paused になった時点で
   * ステップ境界で打ち切られる (runChain の shouldStop が status を
   * 見るため、退出専用の別フラグは設けない — 保存・復元されるのは
   * status であり、フラグ方式では復元局面で連鎖側と不整合になる)。
   * 打ち切りで次ブロック未スポーン (fallingBlock=null) のまま paused
   * になった局面は、再開 (paused → playing) のここで回復スポーン
   * しないと誰もスポーンせずソフトロックする。そのため再開時に
   * 「連鎖シーケンスが走っておらず fallingBlock が無い」場合だけ
   * 次ブロックを補充する。連鎖継続中 (isChaining) は継続側が通常
   * 完了経路でスポーンするため触らない (継続側がポーズを観測した
   * 場合はシーケンス終了済みで isChaining が落ちている)。
   * 連鎖の残り (未消去のグループや宙に残ったセル) は盤面に残り、
   * 再開後の次のロックで始まる連鎖が改めて判定する。
   */
  togglePause(): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status === 'playing') {
      state.status = 'paused'
    } else if (state.status === 'paused') {
      state.status = 'playing'
      if (!this.isChaining && state.fallingBlock === null) {
        this.spawnNextBlockWithEffects(state)
      }
    }
  }

  /**
   * 進行中 (playing) のときだけ paused にする (Issue #342)。
   *
   * タイトルへの退出を「中断」にするための一方向の停止で、
   * togglePause と違い再開側へは倒れない (既に paused の局面を
   * 退出で誤って再開させない)。終端状態・リザルト凍結中は
   * togglePause と同じく触らない。paused の間 update は描画のみに
   * なる。非同期で進行中の連鎖・settle は status を見る中断判定
   * (chainShouldStop) でステップ境界で打ち切られ、それ以降の
   * 消去・SE 発火・次スポーンは起きない (Issue #342 再レビュー
   * M-1)。中断した局面の回復は togglePause の回復スポーンが担う。
   */
  pauseIfPlaying(): void {
    const state = this.state
    if (state === null) return
    if (this.frozenForResult) return
    if (state.status === 'playing') state.status = 'paused'
  }

  // ----------------------------------------------------------------------
  // 対戦用 (お邪魔ブロックのやり取り)
  // ----------------------------------------------------------------------

  /**
   * 現在までに溜まった「相手に送るお邪魔」の量を消費して返す。
   *
   * 保留量は 1 手 (連鎖シーケンス) の完了時に、その手の合計スコアから
   * しきい値ラダーで 1 回だけ確定する (Issue #166 改定、
   * flushMoveGarbage 参照)。呼び出し側 (`BattleScene` の
   * transferGarbage) は `onMoveComplete` の発火の中で本メソッドを呼び、
   * 手の分をまとめて相手の `garbageReceived(n)` へ流し込む。
   */
  consumePendingGarbage(): number {
    // リザルト表示中の凍結 (Issue #150): 凍結した盤面の保留量は
    // 排出 (クリア) しない。戻り値は 0 にする — 唯一の呼び出し側
    // (`BattleScene.transferGarbage`) は戻り値を「今すぐ相手へ流す量」
    // として使うため、実量を返すと凍結後も転送が試みられてしまう。
    // 0 なら転送自体が起きず、保留量も凍結時点のまま保持される
    // (解除は initWithState のリセットのみ)。
    if (this.frozenForResult) return 0
    const n = this.pendingGarbageOut
    this.pendingGarbageOut = 0
    return n
  }

  /**
   * 保留中のお邪魔 (値の並び、受け取り順)。表示・テスト観測用。
   * settle 中は未配置の対象残分も保留の一部として先頭側に含める
   * (「残分 + 新規到着分」の合算、Issue #83 レビュー N-1)。
   */
  getPendingGarbageIn(): readonly BlockValue[] {
    return this.combinedPendingGarbage()
  }

  /**
   * 相手から送られたお邪魔ブロックを受け取る (Issue #83、保留キュー化)。
   *
   * - 盤面へは即書き込みせず、保留キュー (`pendingGarbageIn`) に積むだけ。
   *   値 (1..6) は受け取り時に `this.rng` で確定して保持し、保留表示と
   *   実際の落下で同じ値を使う。お邪魔は 7 にはならない。
   * - 受け取り条件は「state があり、status が終端 (gameover / cleared) で
   *   なく、リザルト凍結中でないこと」のみ。連鎖中・ポーズ中でも破棄せず
   *   キューに入れる。凍結中 (Issue #150) は勝者側の status が 'playing'
   *   のままなので、終端条件だけでは決着後の最終盤面が変わってしまう。
   * - 保留中のお邪魔は盤面セルではないため、着地計算・連鎖判定・水面判定
   *   には一切関与しない。盤面へ落ちるのは自分のターンの境界
   *   (連鎖解決後・次スポーン前) のみで、その確定盤面でのみ水面判定する。
   */
  garbageReceived(count: number): void {
    const state = this.state
    if (state === null) return
    // リザルト表示中の凍結 (Issue #150): 勝者側は status が 'playing'
    // のまま凍結されるため、終端チェックだけでは決着後の到着分が
    // 保留キューへ積まれ、保留表示まで変わってしまう。凍結中は
    // 他の入力 API と同様に完全な no-op にする。
    if (this.frozenForResult) return
    if (state.status === 'gameover' || state.status === 'cleared') return
    if (count <= 0) return

    for (let i = 0; i < count; i++) {
      // 1..6 の中からランダム (お邪魔は 7 にはならない、テンポを崩さない範囲)。
      // S7: RNG は DI 可能 (this.rng)。既定は Math.random。
      const v = (Math.floor(this.rng() * 6) + 1) as BlockValue
      this.pendingGarbageIn.push(v)
    }
    // settle 中の到着でも残分が表示から消えないよう合算で同期する。
    this.syncPendingGarbage()
  }

  /** PIXI の destroy をオーバーライドして state を解放する。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.clearFastFall()
    this.clearLockDelay()
    this.boardEffects?.destroy(options)
    this.plate?.destroy()
    this.condensation?.destroy(options)
    super.destroy(options)
    this.state = null
    this.advanceSignalledFor = null
    this.chainSeq = 0
    this.isChaining = false
    this.resolveChainQuiescentWaiters()
    this.settleRemaining = []
    this.renderer = null
    this.boardEffects = null
    this.beaker = null
    this.plate = null
    this.condensation = null
    this.nextPanel = null
    this.chainPopup = null
  }
}
