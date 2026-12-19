/**
 * 対戦シーン (Issue #21)。
 *
 * 同一お題から開始する 2 つの `PlayerBoard` を横並びに配置する。
 * 各プレイヤーは独立に物理・連鎖・スポーンを進め、消去が発生したら
 * `consumePendingGarbage()` 経由で相手にお邪魔ブロックを送信する。
 *
 * MVP 仕様 (Issue #21):
 * - お邪魔送信レート: 1 手の合計スコアのしきい値ラダー (200 / 1000 /
 *   以降 +1000 ごと、PlayerBoard 側で
 *   手の完了時に決定、Issue #166 改定)。
 * - 勝敗判定: 相手が gameover になったら勝ち (Issue #83 で一本化)。
 *
 * 対戦の公平性 (Issue #147):
 * - 初期盤面は同一お題から構築するため両者で同一内容 (参照は独立)。
 * - 落下ピースの列とお邪魔の値は、マッチシードから作る共有列
 *   (`src/game/sharedSequence.ts`) を両盤面が消費者カーソルで引く。
 *   片方が速く進んでも相手の列はずれず、お邪魔列とピース列は互いに
 *   干渉しない。リスタートは同じマッチシードで列を巻き戻し、開始時と
 *   同じ列を配り直す。タイトルから新規に対戦を始める場合は
 *   `beginNewMatch()` が新しいシードを引き直す。
 * - Issue #372 で対戦も全モード共通レジュームの対象になった: 列の
 *   途中位置は消費者ごとのカーソル (描画回数) として保存され、復元時は
 *   `restoreMatchPosition` がストリームを reset して各消費者を保存回数
 *   だけ進める (列の値そのものはシードから再生成され、変わらない)。
 * - スコアは `runChain` が両盤面とも集計しており (GameState.score)、
 *   Issue #109 で各プレイヤーのニキシー管表示 (スコア + 差分) と
 *   共有の経過時間表示を追加した。
 *
 * 入力割り当て:
 * - キーボード: Issue #49 で 1 つのキーボードでの 2 人プレイ対応。
 *   P1 は WASD + QE、P2 は矢印キー + ',' / '.' を、KeyboardManager の
 *   バトル専用チャンネル経由で各盤面へ振り分ける (詳細は
 *   `attachInputs`)。共有ストリームからはポーズ / リスタート /
 *   キャンセルだけを受ける。
 * - タッチ: Issue #144 でローカル 2 人プレイ対応。画面中心を境界と
 *   するテリトリー (左 = P1 / 右 = P2) ごとに独立に分類され、
 *   各プレイヤーが自分の盤面を操作する (詳細は `attachInputs`)。
 *
 * 将来 (Phase 3 後):
 * - CPU AI / ネット対戦
 * - お邪魔バランス調整 (連鎖段数に応じた送信量)
 */
import type { Ticker } from 'pixi.js'
import { Container, Text } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import type {
  BattleKeyboardCommand,
  KeyboardCommand,
  KeyboardManager,
} from '../input/KeyboardManager'
import type { TouchCommand, TouchManager } from '../input/TouchManager'
import type { GameState } from '../types/GameState'
import { spawnNextBlock } from '../game/spawn'
import {
  createBattleSharedStreams,
  generateMatchSeed,
  resetBattleSharedStreams,
  type BattleSharedStreams,
  type TrackedConsumer,
} from '../game/sharedSequence'
import type { BattleCursors } from '../persistence/resumeCodec'
import { hasRemainingTargets, scoreGainForClear } from '../game/scoreDisplay'
import { countSevens } from '../game/board'
import { UI_P1, UI_P2 } from '../constants/colors'
import {
  BATTLE_NIXIE_SCALE,
  BATTLE_NIXIE_TIME_SCALE,
  VIEW_H,
  VIEW_W,
  battleLayout,
  battleNixieLayout,
  battleNixieScalesForStageScale,
  type BattleNixieScales,
} from './layout'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { PauseOverlay } from './PauseOverlay'
import { CLICKABLE_FONT_FAMILY } from './clickableStyle'
import { gameDifficultyOf, gameModeOf, isTimeAttack } from '../game/mode'
import { KifuRecorder, queuedPieceToKifu } from '../kifu/recorder'
import { encodeBoardRows } from '../kifu/boardCodec'
import type { KifuRecord } from '../kifu/types'
import type { SoundManager } from '../audio/SoundManager'

export interface BattleSceneCallbacks {
  /**
   * P1 が勝った直後に呼ばれる。
   *
   * 決着が問題終了 (`onProblemEnd`) 由来の場合、決着を決めた側の
   * outcome が引数で渡る (Issue #200 レビュー M1)。勝ち通知が
   * 連鎖静定まで遅延しても、確定時点の outcome がそのまま届く。
   * 問題由来でない決着では undefined。
   */
  onP1Win?: (outcome?: import('../types/Problem').ProblemAttemptOutcome) => void
  /** P2 が勝った直後に呼ばれる。引数の意味は `onP1Win` と同じ。 */
  onP2Win?: (outcome?: import('../types/Problem').ProblemAttemptOutcome) => void
  /**
   * タイムアタックで P1 が先にクリア (7 全消し) して勝った直後に
   * 呼ばれる (Issue #148)。未指定なら `onP1Win` で代替する。
   * 引数の意味は `onP1Win` と同じ。
   */
  onP1TimeAttackWin?: (
    outcome?: import('../types/Problem').ProblemAttemptOutcome
  ) => void
  /** タイムアタックで P2 が先にクリア (7 全消し) して勝った直後に呼ばれる。 */
  onP2TimeAttackWin?: (
    outcome?: import('../types/Problem').ProblemAttemptOutcome
  ) => void
  /**
   * 棋譜が遅延確定した際に呼ばれる (Issue #168 レビュー #3)。
   *
   * 決着時点でどちらかの盤面が連鎖シーケンスの途中だった場合、
   * `finishKifu` は即座にはレコードを返さず、両盤面の静定後に
   * 確定したレコードをここへ届ける (両盤面とも静定していた場合は
   * `finishKifu` が同期的に返すため、本コールバックは呼ばれない)。
   */
  onKifuRecord?: (record: KifuRecord) => void
  /**
   * 問題挑戦 (Issue #169) でどちらかが目標を達成 / 失敗したとき。
   * 勝敗確定 (成功側の勝ち / 失敗側の負け) とは別に、記録表示用に
   * 結果そのものも通知する。
   */
  onProblemEnd?: (
    side: 'p1' | 'p2',
    outcome: import('../types/Problem').ProblemAttemptOutcome
  ) => void
  /**
   * 1 手境界の通知 (Issue #372、レジューム保存用)。
   *
   * 両盤面いずれかの `onPieceSpawned` (棋譜の closePending →
   * recordSpawn の後段) で発火する公開フック。GameScene の
   * `onMoveBoundary` と同じ規則 (onPieceSpawned = 保存トリガ) で、
   * 保存側は両盤面のその時点の局面をまとめて保存する。
   */
  onMoveBoundary?: () => void
}

/**
 * R (restart) 用の state 供給源 (Issue #87)。GameScene の `RestartSource`
 * の対戦版で、両プレイヤー分の新規 state を 1 組で返す。
 *
 * state は 2 つとも **独立した参照** であること (`initWithStates` の注意と
 * 同じ)。構築に失敗したら null を返し、リスタートは行われない。
 * fallingBlock の補充は BattleScene 側の restart が行うため、build は
 * 未補充の state を返してよい。
 */
export interface BattleRestartSource {
  build(): { p1State: GameState; p2State: GameState } | null
}

// 引き分け (onDraw) は提供しない (Issue #60)。
// 各 PlayerBoard の gameover は `runChain(...).then(...)` という
// 非同期継続の中で「`state.status` を確定 → コールバック発火」を 1 継続内で
// 不可分に行う。2 つの盤面の継続は単一スレッドのイベントループ上で必ず逐次
// 実行されるため、先に走った継続が `settled` を立て、後続の handleEnd は
// no-op になる。「両者の status が確定済みだがどちらのコールバックも未発火」
// という瞬間は構造的に存在しない (= 先着 handleEnd 時点で相手は常に未終端)。
// したがって「同一フレーム同時終了」はこの設計では観測不能であり、onDraw を
// 残すと「決して発火しない分岐」を足す別種の dead code になる。引き分けを真に
// 表現するには status 確定とコールバックの分離 + ポーリングによる終了検知の
// 作り直しが必要で、本 Issue の範囲を超える。よって onDraw は撤去し、勝敗は
// 先着確定 (相手 gameover→自分勝ち) に統一する。
// Issue #83: スコア制への是正で cleared 終了自体が無くなったため、勝敗は
// 相手の gameover のみで決まる。

export class BattleScene extends Container {
  readonly p1: PlayerBoard
  readonly p2: PlayerBoard
  /**
   * 一時停止オーバーレイ (Issue #43)。対戦のポーズは全体で 1 つ
   * (両盤面が同時に切り替わる) ため、オーバーレイも盤面ごとでは
   * なくシーン全体を覆う 1 枚だけを最前面に持つ。可視は両盤面の
   * 現在 status から駆動する (`syncPauseOverlay`: どちらか一方でも
   * paused なら表示)。対戦ビューは常時横長 (800×650) のため、
   * 配置は生成時にその寸法で固定する。
   */
  readonly pauseOverlay: PauseOverlay
  /**
   * 各プレイヤーのニキシー管スコア表示 (Issue #109、スコア + 差分)。
   *
   * 対戦は盤面 2 つ + Next パネルで横幅いっぱいのため、シングルと同じ
   * 寸法の表示器は置けない。縮小版を置き、経過時間は
   * {@link timeDisplay} を対戦全体で共有する (配置計算は
   * `battleNixieLayout`: Issue #317 の追加指示以降、時間と P1 スコアは
   * 2 盤面の間隔帯、P2 スコアは右帯に置き、盤面のスポーン空域の上に
   * は何も懸けない)。識別色の帯で P1 緑 / P2 アンバー
   * を表示器側にも持たせる。
   */
  private readonly p1Display: NixieScoreDisplay
  private readonly p2Display: NixieScoreDisplay
  /** 対戦共有の経過時間表示 (Issue #109)。 */
  private readonly timeDisplay: NixieScoreDisplay
  /**
   * 現在適用中の対戦メーターのスケール一式 (Issue #314)。
   * 既定は従来の固定スケールで、`applyMeterScales` がウィンドウ形状と
   * ステージスケールに応じて引き直す。`initWithStates` はこの値で
   * `battleNixieLayout` を引くため、初期化のたびに現在値が保たれる。
   */
  private meterScales: BattleNixieScales = {
    score: BATTLE_NIXIE_SCALE,
    time: BATTLE_NIXIE_TIME_SCALE,
  }
  /**
   * 直近の `initWithStates` で使った盤面寸法 (Issue #314)。
   * `applyMeterScales` が表示器を再配置するときに必要で、初期化前は
   * null (その間はスケールの保存と描画倍率の適用だけを行う)。
   */
  private meterBoardSize: { width: number; height: number } | null = null
  private readonly p1Label: Text
  private readonly p2Label: Text
  private readonly callbacks: BattleSceneCallbacks
  /**
   * 棋譜レコーダ (Issue #168)。`initWithStates` のたびに新しい対戦として
   * 記録を開始する。記録は観測のみで、挙動には影響しない。
   */
  readonly kifuRecorder = new KifuRecorder()
  /**
   * 対戦の世代番号 (Issue #168 レビュー #3)。`initWithStates` のたびに
   * 進み、遅延確定中の棋譜が旧対戦のものなら破棄するために使う。
   */
  private kifuGameGeneration: number = 0
  /**
   * 静定待ちの棋譜確定 (Issue #168 レビュー #3)。プレイヤーごとに
   * 静定時点の盤面・スコア・経過時間を捕捉し、揃ったら確定する。
   */
  private pendingKifuFinish: {
    winner: 0 | 1
    kind: 'win' | 'timeAttack'
    generation: number
    captured: ({
      board: string[]
      score: number
      elapsedMs: number
    } | null)[]
  } | null = null
  /** 勝敗が確定したら true (以後の通知は抑止)。 */
  private settled: boolean = false
  /**
   * 勝ち通知の遅延発火用世代番号 (Issue #200 設計改訂)。決着時点で
   * どちらかの盤面が連鎖シーケンスの途中だった場合、勝ち通知
   * (onP1Win 等) は両盤面の静定まで遅延する。`initWithStates` の
   * たびに進み、遅延中の通知が新しい対戦へ漏れたら破棄するために
   * 使う (棋譜用の `kifuGameGeneration` とは独立のカウンタ)。
   */
  private winNotifyGeneration: number = 0
  /** シーン破棄済みか (Issue #200 設計改訂)。遅延中の勝ち通知を破棄する。 */
  private sceneDestroyed: boolean = false
  /** R (restart) 用の state 供給源 (Issue #87)。未注入なら R は無視。 */
  private restartSource: BattleRestartSource | null = null
  /**
   * お邪魔送信の ON/OFF (Issue #169)。通常対戦は常に ON (従来通り)。
   * 問題リンクの対戦は既定 OFF (同じ問題の並行解決) で、main が
   * setGarbageEnabled で切り替える。OFF の間は transferGarbage が
   * 一切送らない (スコア条件を満たしても送らない)。
   */
  private garbageEnabled = true
  /**
   * リスタート直前に最新の決定的ソース一式を引くプロバイダ (Issue #169)。
   * リスタートの build が新しい問題ビルドを作った場合、そのビルドの
   * ソースで両盤面を再バインドするために使う (レビュー MUST-1:
   * 配布列だけでなくお邪魔 RNG も再構築した問題のものへ差し替える)。
   */
  private restartSourcesProvider:
    | (() => {
        p1: {
          pieceSource: (() => import('../types/GameState').QueuedPiece) | null
          garbageRng: (() => number) | null
        } | null
        p2: {
          pieceSource: (() => import('../types/GameState').QueuedPiece) | null
          garbageRng: (() => number) | null
        } | null
      } | null)
    | null = null
  /**
   * 現在のランの決定的ソース一式 (Issue #169、プレイヤーごと)。
   * リスタート時の再バインドとスポーン補充に使う。未設定 (通常対戦)
   * は両方 null。
   */
  private p1SpawnSources: {
    pieceSource: (() => import('../types/GameState').QueuedPiece) | null
    garbageRng: (() => number) | null
  } = { pieceSource: null, garbageRng: null }
  private p2SpawnSources: {
    pieceSource: (() => import('../types/GameState').QueuedPiece) | null
    garbageRng: (() => number) | null
  } = { pieceSource: null, garbageRng: null }
  /**
   * 対戦の共有列 (Issue #147)。ピース列とお邪魔値列の 2 本の
   * サブストリームを持ち、各盤面には消費者 (専用カーソル付き rng) を
   * 1 本ずつ配る。消費者関数そのものは生成時に作って固定し、列の
   * 巻き戻し・差し替えはストリーム側の reset で行うため、盤面への
   * 配線は対戦中ずっと変わらない。
   */
  private readonly sharedStreams: BattleSharedStreams
  /**
   * 共有ストリームの消費者一式 (Issue #372)。
   *
   * カーソル (描画回数) を観測・前進できる TrackedConsumer として保持し、
   * レジューム保存・復元 (`getSharedCursors` / `restoreMatchPosition`)
   * の観測点にする。盤面へ渡す rng 関数は各消費者の draw の束縛で、
   * 配線は対戦中ずっと変わらない (巻き戻し・差し替えはストリーム側の
   * reset で行う)。
   */
  private readonly p1PieceConsumer: TrackedConsumer
  private readonly p2PieceConsumer: TrackedConsumer
  private readonly p1GarbageConsumer: TrackedConsumer
  private readonly p2GarbageConsumer: TrackedConsumer
  /** P1 用のピース列消費者 (初期スポーンと盤面内スポーンで共有)。 */
  private readonly p1PieceRng: () => number
  /** P2 用のピース列消費者。 */
  private readonly p2PieceRng: () => number
  /**
   * 現在のマッチシード (Issue #147)。リスタートはこのシードで列を
   * 巻き戻すため、同じ列が配り直される。新規対戦 (`beginNewMatch`)
   * では、オプションで固定されていない限り引き直す。
   */
  private matchSeed: number
  /** テスト等でシードが固定されているか (true なら引き直さない)。 */
  private readonly matchSeedPinned: boolean

  constructor(
    callbacks: BattleSceneCallbacks = {},
    soundManager: SoundManager | null = null,
    options: { chainStepDelayMs?: number; matchSeed?: number } = {}
  ) {
    super()
    this.callbacks = callbacks
    this.matchSeedPinned = options.matchSeed !== undefined
    this.matchSeed = options.matchSeed ?? generateMatchSeed()
    this.sharedStreams = createBattleSharedStreams(this.matchSeed)
    this.p1PieceConsumer = this.sharedStreams.piece.createTrackedConsumer()
    this.p2PieceConsumer = this.sharedStreams.piece.createTrackedConsumer()
    this.p1GarbageConsumer = this.sharedStreams.garbage.createTrackedConsumer()
    this.p2GarbageConsumer = this.sharedStreams.garbage.createTrackedConsumer()
    this.p1PieceRng = () => this.p1PieceConsumer.draw()
    this.p2PieceRng = () => this.p2PieceConsumer.draw()
    const p1GarbageRng = () => this.p1GarbageConsumer.draw()
    const p2GarbageRng = () => this.p2GarbageConsumer.draw()

    // P1 (緑) / P2 (アンバー) のラベル。DESIGN.md 4.5 Player Indicators。
    // Issue #228 最終掃討: プレイヤー識別ラベルは操作要素ではないが、
    // 素の Inter のまま残さず共有ゴシック書体 (CLICKABLE_FONT_FAMILY)
    // へ寄せる (ニキシー管に P のグリフは無いため数字表示の系統には
    // 入らない)。サイズ・色は従来通り。
    this.p1Label = new Text({
      text: 'P1',
      style: {
        fontFamily: CLICKABLE_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '700',
        fill: UI_P1, // p1-color (緑)
      },
    })
    this.p1Label.x = 0
    this.p1Label.y = -28
    this.addChild(this.p1Label)

    this.p2Label = new Text({
      text: 'P2',
      style: {
        fontFamily: CLICKABLE_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '700',
        fill: UI_P2, // p2-color (アンバー)
      },
    })
    this.p2Label.y = -28
    this.addChild(this.p2Label)

    // ニキシー管表示 (Issue #109)。仮配置で、initWithStates で
    // battleNixieLayout の位置へ置き直す。
    this.p1Display = new NixieScoreDisplay({
      mode: 'score',
      scale: BATTLE_NIXIE_SCALE,
      accentColor: UI_P1,
    })
    this.p2Display = new NixieScoreDisplay({
      mode: 'score',
      scale: BATTLE_NIXIE_SCALE,
      accentColor: UI_P2,
    })
    this.timeDisplay = new NixieScoreDisplay({
      mode: 'time',
      scale: BATTLE_NIXIE_TIME_SCALE,
    })
    this.addChild(this.p1Display)
    this.addChild(this.p2Display)
    this.addChild(this.timeDisplay)

    // chainStepDelayMs は両盤面へそのまま貫通させる (テスト用 DI。
    // 未指定なら PlayerBoard 側のデフォルトのまま)。
    // onChain では差分表示への通知も行う (Issue #109): 加点の式は
    // ChainRunner と共有の `scoreGainForClear` で、実加点と一致する。
    // お邪魔転送は onChain (ステップごと) では行わない (Issue #166
    // 改定): 送信量は 1 手の合計スコアで決まるため、手の完了通知
    // (onMoveComplete) でまとめて転送する。
    this.p1 = new PlayerBoard(
      {
        onChain: (clearedCount, chainLevel, groups) => {
          this.p1Display.notifyGain(scoreGainForClear(groups, chainLevel))
          // 連鎖表示 (Issue #42): GameScene と同じく段数を即座に渡す。
          this.p1Display.setChainCount(chainLevel)
          // 棋譜記録 (Issue #168): 消去ステップを観測中の手へ集計する。
          this.kifuRecorder.recordChainStep(0, clearedCount, chainLevel)
        },
        // 棋譜記録 (Issue #168): お邪魔送信は Issue #166 改定で
        // ステップごとではなく手の完了時 (onMoveComplete) にまとめて
        // 転送されるため、実際に相手へ送った個数 (transferGarbage の
        // 消費分) はここで観測する。pending の手はまだ確定していない
        // (次のスポーンで確定する) ため、その手の garbageSent へ積める。
        onMoveComplete: () => {
          const sent = this.transferGarbage(this.p1, this.p2)
          this.kifuRecorder.recordGarbageSent(0, sent)
        },
        onGameOver: () => this.handleEnd('p1'),
        // タイムアタック対戦 (Issue #148): 先にクリアした側の勝ち。
        onTimeAttackComplete: () => this.handleTimeAttackWin('p1'),
        onPieceLocked: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            0,
            anchorCol,
            anchorRow,
            cells,
            this.p1.getState()?.score ?? 0
          )
          // 手数表示 (Issue #176): GameScene と同じく、ロック成立直後の
          // 観測時点で自盤面の表示器へ即座に渡す (1 手遅れ防止)。
          this.p1Display.setMoves(
            this.p1.getMovesUsed(),
            this.movesLimitFor(this.p1)
          )
        },
        onNoOpLockSequence: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            0,
            anchorCol,
            anchorRow,
            cells,
            this.p1.getState()?.score ?? 0
          )
        },
        onPieceSpawned: piece => {
          this.kifuRecorder.closePending(0, this.p1.getState()?.score ?? 0)
          this.kifuRecorder.recordSpawn(0, queuedPieceToKifu(piece))
          // 1 手境界フック (Issue #372): 棋譜配線の後に発火させる。
          this.callbacks.onMoveBoundary?.()
        },
        onGarbageDropped: placements => {
          this.kifuRecorder.recordGarbageDropped(0, placements)
        },
        onProblemEnd: outcome => this.handleProblemEnd('p1', outcome),
      },
      soundManager,
      {
        chainStepDelayMs: options.chainStepDelayMs,
        // Issue #147: ピース列・お邪魔値列とも共有列の消費者を配る。
        rng: p1GarbageRng,
        spawnRng: this.p1PieceRng,
      }
    )
    this.p2 = new PlayerBoard(
      {
        onChain: (clearedCount, chainLevel, groups) => {
          this.p2Display.notifyGain(scoreGainForClear(groups, chainLevel))
          this.p2Display.setChainCount(chainLevel)
          this.kifuRecorder.recordChainStep(1, clearedCount, chainLevel)
        },
        onMoveComplete: () => {
          const sent = this.transferGarbage(this.p2, this.p1)
          this.kifuRecorder.recordGarbageSent(1, sent)
        },
        onGameOver: () => this.handleEnd('p2'),
        onTimeAttackComplete: () => this.handleTimeAttackWin('p2'),
        onPieceLocked: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            1,
            anchorCol,
            anchorRow,
            cells,
            this.p2.getState()?.score ?? 0
          )
          this.p2Display.setMoves(
            this.p2.getMovesUsed(),
            this.movesLimitFor(this.p2)
          )
        },
        onNoOpLockSequence: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            1,
            anchorCol,
            anchorRow,
            cells,
            this.p2.getState()?.score ?? 0
          )
        },
        onPieceSpawned: piece => {
          this.kifuRecorder.closePending(1, this.p2.getState()?.score ?? 0)
          this.kifuRecorder.recordSpawn(1, queuedPieceToKifu(piece))
          // 1 手境界フック (Issue #372): 棋譜配線の後に発火させる。
          this.callbacks.onMoveBoundary?.()
        },
        onGarbageDropped: placements => {
          this.kifuRecorder.recordGarbageDropped(1, placements)
        },
        onProblemEnd: outcome => this.handleProblemEnd('p2', outcome),
      },
      soundManager,
      {
        chainStepDelayMs: options.chainStepDelayMs,
        rng: p2GarbageRng,
        spawnRng: this.p2PieceRng,
      }
    )

    // 仮配置 (initWithStates で再配置する)。
    this.p1.x = 0
    this.p1.y = 0
    this.p2.x = 300
    this.p2.y = 0
    this.addChild(this.p1)
    this.addChild(this.p2)

    // 一時停止オーバーレイ (Issue #43): 両盤面・表示器の後ろに
    // addChild してシーン最前面に固定する。本シーンの原点はビュー
    // 中心で、対戦ビューは常時横長のため、配置は生成時に
    // 横長ビュー寸法で決まる (PauseOverlay の原点もビュー中心)。
    this.pauseOverlay = new PauseOverlay()
    this.pauseOverlay.layout(VIEW_W, VIEW_H, 'landscape')
    this.addChild(this.pauseOverlay)
  }

  /** 現在のマッチシード (Issue #147)。テスト・観測用。 */
  getMatchSeed(): number {
    return this.matchSeed
  }

  /** 勝敗が確定済みか (Issue #372: 終端判定の観測点)。 */
  isSettled(): boolean {
    return this.settled
  }

  /**
   * 共有ストリーム 4 消費者の現在カーソル (描画回数、Issue #372)。
   *
   * レジューム保存の観測点。初期スポーン (spawnInitialBlocks) の消費も
   * 含む実描画回数そのものである。
   */
  getSharedCursors(): BattleCursors {
    return {
      p1Piece: this.p1PieceConsumer.cursor(),
      p2Piece: this.p2PieceConsumer.cursor(),
      p1Garbage: this.p1GarbageConsumer.cursor(),
      p2Garbage: this.p2GarbageConsumer.cursor(),
    }
  }

  /**
   * レジューム復元専用の入口 (Issue #372): マッチシードを指定して
   * 共有ストリームを reset し、各消費者を保存カーソルだけ進める。
   *
   * reset は全消費者のカーソルを 0 へ戻すため、本メソッドを複数回
   * 呼んでも最終カーソルは保存値ちょうどになる (二重適用で進め過ぎ
   * ない)。局面の初期化 (`initWithStates`) は呼び出し側が本メソッドの
   * 後に行うこと。復元した対戦は settled=false で入り直す
   * (`initWithStates` が解除する)。
   */
  restoreMatchPosition(matchSeed: number, cursors: BattleCursors): void {
    this.matchSeed = matchSeed >>> 0
    resetBattleSharedStreams(this.sharedStreams, this.matchSeed)
    this.p1PieceConsumer.advance(cursors.p1Piece)
    this.p2PieceConsumer.advance(cursors.p2Piece)
    this.p1GarbageConsumer.advance(cursors.p1Garbage)
    this.p2GarbageConsumer.advance(cursors.p2Garbage)
  }

  /**
   * 新規の対戦を開始する前に共有列を引き直す (Issue #147)。
   *
   * シードがオプションで固定されていない限り新しいマッチシードを
   * 1 つ引き、ピース列・お邪魔値列の両方をその列の先頭へ巻き戻す
   * (全消費者のカーソルも 0 に戻る)。タイトル / リザルトからの新規
   * 開始 (`main.ts` の `startBattle`) が、初期スポーンの前に呼ぶ。
   * R リスタートは本メソッドではなく同じシードでの巻き戻しを使う
   * (`restart` 参照) ため、開始時と同じ列がそのまま配り直される。
   */
  beginNewMatch(): void {
    if (!this.matchSeedPinned) {
      this.matchSeed = generateMatchSeed()
    }
    resetBattleSharedStreams(this.sharedStreams, this.matchSeed)
  }

  /**
   * 両 state へ最初の fallingBlock を共有ピース列から補充する
   * (Issue #147)。
   *
   * 各盤面の消費者で引くため、両者の最初のピースと Next キューの
   * 補充分は同一内容になり、カーソルはそのまま各盤面のスポーン用
   * rng (同じ消費者) へ引き継がれる。`initWithStates` の前に呼ぶ
   * こと (初期化側が fallingBlock を見て空中フェーズを決めるため)。
   */
  spawnInitialBlocks(p1State: GameState, p2State: GameState): void {
    spawnNextBlock(p1State, this.p1PieceRng)
    spawnNextBlock(p2State, this.p2PieceRng)
  }

  /**
   * 両プレイヤーを同じお題で初期化する。
   *
   * 注意: state は 2 つとも **独立した参照** であること。
   * 同一参照を渡すと両者の盤面が同期して動いてしまう。
   * 呼び出し側 (`main.ts`) は `buildGameStateFromPuzzle` を 2 回呼ぶか、
   * 構造化クローンで複製する。
   */
  initWithStates(p1State: GameState, p2State: GameState): void {
    this.settled = false
    // 再初期化されたインスタンスは破棄済みではない (Issue #200
    // レビュー N1)。destroy() 済みフラグが残ると、以後の遅延中の
    // 勝ち通知がすべて破棄されてしまうため、ここで解除する。
    this.sceneDestroyed = false
    // 新しい対戦: 前の対戦の遅延中の勝ち通知は破棄する (Issue #200)。
    this.winNotifyGeneration++
    // 新しい対戦: 前の対戦の遅延確定は破棄する (レコーダも下で開始し直す)。
    this.kifuGameGeneration++
    this.pendingKifuFinish = null
    // 棋譜記録 (Issue #168): 両盤面の初期化 (初期ピースのスポーン観測が
    // その中で発火する) より前に、新しい対戦として記録を開始する。
    // モード / 難易度は P1 の state を正とする (両盤面は同一ラン設定で
    // 構築されるのが通常経路)。
    this.kifuRecorder.startGame({
      mode: gameModeOf(p1State),
      difficulty: gameDifficultyOf(p1State),
      battle: true,
      cols: p1State.cols,
      rows: p1State.rows,
      initialBoards: [encodeBoardRows(p1State), encodeBoardRows(p2State)],
    })
    this.p1.initWithState(p1State)
    this.p2.initWithState(p2State)

    const { width: boardW, height: boardH } = this.p1.getBoardSize()
    // 配置は layout.ts の battleLayout (Issue #75 方針4): 2 盤面の間隔を
    // 広げ、P2 の Next パネルの張り出し込みのコンテンツ全体を中央寄せ
    // する。本シーンの原点は画面中心なので、ビュー左上原点の座標を
    // 中心原点に変換する。縦はシングルと共有ジオメトリの下端アンカー。
    // ラベルは盤面上端の 28px 上に追従する。
    const layout = battleLayout(boardW, boardH)
    this.p1.x = layout.p1BoardX - VIEW_W / 2
    this.p2.x = layout.p2BoardX - VIEW_W / 2
    const boardY = layout.boardY - layout.viewH / 2
    this.p1.y = boardY
    this.p2.y = boardY

    // 屈折 (Issue #79): 両盤面にビュー原点から背景コンテキストを配線する。
    this.p1.setBackdropContext({
      boardViewX: layout.p1BoardX,
      boardViewY: layout.boardY,
      viewW: layout.viewW,
      viewH: layout.viewH,
    })
    this.p2.setBackdropContext({
      boardViewX: layout.p2BoardX,
      boardViewY: layout.boardY,
      viewW: layout.viewW,
      viewH: layout.viewH,
    })

    // ラベルは各盤面の左上に。
    this.p1Label.x = this.p1.x
    this.p2Label.x = this.p2.x
    this.p1Label.y = boardY - 28
    this.p2Label.y = boardY - 28

    // ニキシー管表示 (Issue #109): 配置は battleNixieLayout (ビュー左上
    // 原点) で計算し、本シーンの中心原点へ変換する。経過時間の起点は
    // タイムアタック以外では GameScene と同じく初期化時点
    // (initWithStates) とし、リスタート (restart → initWithStates)
    // でも 0 から始まる。タイムアタック (Issue #108) では各盤面の
    // `state.elapsedMs` が正典のため、reset の直後に両盤面の最大値へ
    // 同期し、復元したランは保存時点の経過時間から表示される。
    // Issue #314: 盤面寸法を控え、現在適用中のメータースケールで
    // 配置する (applyMeterScales の再配置が同じ寸法・スケールを使う)。
    this.meterBoardSize = { width: boardW, height: boardH }
    const nixie = battleNixieLayout(boardW, boardH, this.meterScales)
    this.p1Display.x = nixie.p1Score.x - VIEW_W / 2
    this.p1Display.y = nixie.p1Score.y - VIEW_H / 2
    this.p2Display.x = nixie.p2Score.x - VIEW_W / 2
    this.p2Display.y = nixie.p2Score.y - VIEW_H / 2
    this.timeDisplay.x = nixie.time.x - VIEW_W / 2
    this.timeDisplay.y = nixie.time.y - VIEW_H / 2
    this.p1Display.reset()
    this.p2Display.reset()
    this.timeDisplay.reset()
    if (isTimeAttack(p1State) || isTimeAttack(p2State)) {
      this.timeDisplay.setElapsedMs(
        Math.max(p1State.elapsedMs ?? 0, p2State.elapsedMs ?? 0)
      )
    }
    this.p1Display.setScore(p1State.score)
    this.p2Display.setScore(p2State.score)
    this.p1Display.setMoves(this.p1.getMovesUsed(), this.movesLimitFor(this.p1))
    this.p2Display.setMoves(this.p2.getMovesUsed(), this.movesLimitFor(this.p2))
    // 補助行 (Issue #42): 初期表示も各プレイヤー自身の値で出す。
    this.p1Display.setChainCount(p1State.chainCount)
    this.p2Display.setChainCount(p2State.chainCount)
    this.p1Display.setRemainingTargets(this.remainingTargetsFor(this.p1))
    this.p2Display.setRemainingTargets(this.remainingTargetsFor(this.p2))
    // 一時停止オーバーレイ (Issue #43): 初期化した両盤面の現在
    // status へ即座に同期する (どちらかが 'paused' で始まる局面
    // でも最初から表示される)。
    this.syncPauseOverlay()
  }

  /**
   * 対戦メーターのスケールをウィンドウ形状へ適用する (Issue #314)。
   *
   * 対戦は縦長ウィンドウでも横長ビューのままのため、縦長スマートフォン
   * ではステージスケールが下がり、固定スケールで構築した表示器の
   * グリフが二重縮小でかすれる。純粋関数
   * `battleNixieScalesForStageScale` が決めたスケールを保存し、各表示器へ
   * 構築時スケールに対する描画倍率として適用し、盤面寸法が既知なら
   * `battleNixieLayout` で配置も引き直す (ビュー左上原点 → 本シーンの
   * 中心原点への変換は `initWithStates` と同じ)。
   *
   * `initWithStates` の前に呼んでも安全で (その間はスケールの保存と
   * 描画倍率の適用だけを行い、再配置は初期化時に現在値で引かれる)、
   * 繰り返し呼んでも同じ結果になる (冪等)。
   */
  applyMeterScales(stageScale: number, portraitWindow: boolean): void {
    const next = battleNixieScalesForStageScale(stageScale, portraitWindow)
    this.meterScales = next
    this.p1Display.setRenderScale(next.score / BATTLE_NIXIE_SCALE)
    this.p2Display.setRenderScale(next.score / BATTLE_NIXIE_SCALE)
    this.timeDisplay.setRenderScale(next.time / BATTLE_NIXIE_TIME_SCALE)
    if (this.meterBoardSize !== null) {
      const nixie = battleNixieLayout(
        this.meterBoardSize.width,
        this.meterBoardSize.height,
        next
      )
      this.p1Display.x = nixie.p1Score.x - VIEW_W / 2
      this.p1Display.y = nixie.p1Score.y - VIEW_H / 2
      this.p2Display.x = nixie.p2Score.x - VIEW_W / 2
      this.p2Display.y = nixie.p2Score.y - VIEW_H / 2
      this.timeDisplay.x = nixie.time.x - VIEW_W / 2
      this.timeDisplay.y = nixie.time.y - VIEW_H / 2
    }
  }

  /**
   * その盤面の残ターゲット数 (Issue #42)。ターゲットが存在しない
   * ランでは null (表示器は行を消す)。判定は GameScene と同じ
   * `hasRemainingTargets` (タイムアタック、および clearTargets 問題
   * のみ) で、個数はその盤面自身の `countSevens`。
   */
  private remainingTargetsFor(board: PlayerBoard): number | null {
    const state = board.getState()
    if (state === null) return null
    return hasRemainingTargets(
      isTimeAttack(state),
      board.getProblemGoal()?.type ?? null
    )
      ? countSevens(state)
      : null
  }

  /** 手数上限 (Issue #169 の scoreWithinMoves 問題のときだけ、他は null)。 */
  private movesLimitFor(board: PlayerBoard): number | null {
    const goal = board.getProblemGoal()
    return goal !== null && goal.type === 'scoreWithinMoves'
      ? goal.maxMoves
      : null
  }

  /**
   * どちらかの盤面がタイムアタックか (Issue #108)。
   *
   * 盤面ごとにモードは独立であり得る (再開時の不一致な組も許容する)
   * ため、共有の経過時間表示は「どちらか一方でもタイムアタックなら
   * state 駆動」に倒す。
   */
  private isTimeAttackBattle(): boolean {
    const p1State = this.p1.getState()
    const p2State = this.p2.getState()
    return (
      (p1State !== null && isTimeAttack(p1State)) ||
      (p2State !== null && isTimeAttack(p2State))
    )
  }

  /**
   * 棋譜を確定して返す (Issue #168)。結果表示のタイミングで main.ts が
   * 勝者と結果種別を渡して呼ぶ。結果の規約 (docs/kifu.md): 対戦では
   * kind は勝敗の決まり方 (`win` = 相手のトップアウト、
   * `timeAttack` = 777 先着達成) を表し、勝者は `winner` に記録する。
   * 経過時間は両盤面の最大値。
   *
   * 確定のタイミング (レビュー #3): 決着時点でどちらかの盤面が連鎖
   * シーケンスの途中なら、その盤面の記録は静定するまで確定できない
   * (途中の盤面・スコアで確定すると再生と一致しない)。その場合は
   * null を返し、両盤面が静定した時点でプレイヤーごとに盤面・
   * スコアを捕捉して確定し、`onKifuRecord` で届ける。記録の終端は
   * 「決着したシーケンスが静定した時点」であり、静定後に始まった
   * 新しい手は記録に含めない (レコーダの封緘で保証する)。
   * 両盤面とも静定していれば従来通り同期的に確定して返す。
   */
  finishKifu(winner: 0 | 1, kind: 'win' | 'timeAttack'): KifuRecord | null {
    const s1 = this.p1.getState()
    const s2 = this.p2.getState()
    if (s1 === null || s2 === null || !this.kifuRecorder.isRecording) {
      return null
    }
    if (this.pendingKifuFinish !== null) return null
    if (!this.p1.isChainSequenceActive && !this.p2.isChainSequenceActive) {
      // 決着手 → 相手の手の順に封緘してから確定する (Issue #200
      // 設計改訂)。勝ち通知が両盤面の静定まで遅延されるようになった
      // ため、本メソッドが静定後に呼ばれた時点では両プレイヤーの
      // 最終手が未確定のまま残っている。レコーダの finish は
      // プレイヤー順に未確定の手を閉じるため、そのままでは決着後に
      // 完了した相手の手が決着手より前に並び、再生側の「決着後の手」
      // 判定 (実プレイではお邪魔がフラッシュされないため
      // garbageSent = 0) と食い違って検証が壊れる。遅延確定パス
      // (captureKifuPlayer) が静定順に封緘するのと同じ完了順序を、
      // ここでも決着を起こした側を先に封緘することで再現する。
      // 決着を起こした側: トップアウト決着 (win) では敗者、
      // タイムアタック決着では勝者。
      const decider = kind === 'win' ? (winner === 0 ? 1 : 0) : winner
      const other = decider === 0 ? 1 : 0
      const states = [s1, s2] as const
      this.kifuRecorder.sealPlayer(decider, states[decider].score)
      this.kifuRecorder.sealPlayer(other, states[other].score)
      return this.buildKifuRecord(winner, kind, [
        {
          board: encodeBoardRows(s1),
          score: s1.score,
          elapsedMs: s1.elapsedMs ?? 0,
        },
        {
          board: encodeBoardRows(s2),
          score: s2.score,
          elapsedMs: s2.elapsedMs ?? 0,
        },
      ])
    }
    // 遅延確定: 静定している側は今この時点の局面で封緘・捕捉し
    // (この後に新しい手を始めても記録へ混入しない)、連鎖中の側は
    // 静定を待ってから封緘・捕捉する。
    const pending: NonNullable<BattleScene['pendingKifuFinish']> = {
      winner,
      kind,
      generation: this.kifuGameGeneration,
      captured: [null, null],
    }
    this.pendingKifuFinish = pending
    const boards = [this.p1, this.p2] as const
    for (const player of [0, 1] as const) {
      const board = boards[player]
      if (board.isChainSequenceActive) {
        void board.whenChainSequenceQuiescent().then(() => {
          this.captureKifuPlayer(pending, player)
        })
      } else {
        this.captureKifuPlayer(pending, player)
      }
    }
    return null
  }

  /**
   * 静定したプレイヤーの局面を捕捉し、レコーダのそのプレイヤーを
   * 封緘する (Issue #168 レビュー #3)。両プレイヤー分が揃ったら
   * レコードを確定して `onKifuRecord` へ届ける。
   */
  private captureKifuPlayer(
    pending: NonNullable<BattleScene['pendingKifuFinish']>,
    player: 0 | 1
  ): void {
    if (
      this.pendingKifuFinish !== pending ||
      pending.generation !== this.kifuGameGeneration ||
      !this.kifuRecorder.isRecording
    ) {
      return
    }
    const board = player === 0 ? this.p1 : this.p2
    const state = board.getState()
    if (state === null) return
    // 世代が変わっていたら whenChainSequenceQuiescent が再初期化で
    // 解決されたケースであり、上記ガードで既に弾かれている。
    this.kifuRecorder.sealPlayer(player, state.score)
    pending.captured[player] = {
      board: encodeBoardRows(state),
      score: state.score,
      elapsedMs: state.elapsedMs ?? 0,
    }
    const [c1, c2] = pending.captured
    if (c1 === null || c2 === null) return
    this.pendingKifuFinish = null
    const record = this.buildKifuRecord(pending.winner, pending.kind, [c1, c2])
    if (record !== null) this.callbacks.onKifuRecord?.(record)
  }

  /** 捕捉済みの両盤面スナップショットから棋譜レコードを確定する。 */
  private buildKifuRecord(
    winner: 0 | 1,
    kind: 'win' | 'timeAttack',
    captured: [
      { board: string[]; score: number; elapsedMs: number },
      { board: string[]; score: number; elapsedMs: number },
    ]
  ): KifuRecord {
    return this.kifuRecorder.finish(
      {
        kind,
        winner,
        scores: [captured[0].score, captured[1].score],
        elapsedMs: Math.max(captured[0].elapsedMs, captured[1].elapsedMs),
      },
      [captured[0].board, captured[1].board]
    )
  }

  /** R (restart) 用の state 供給源を差し替える (Issue #87)。null で無効化。 */
  setRestartSource(source: BattleRestartSource | null): void {
    this.restartSource = source
  }

  /** リスタート用ソース一式のプロバイダを設定する (Issue #169)。 */
  setRestartSourcesProvider(
    provider:
      | (() => {
          p1: {
            pieceSource: (() => import('../types/GameState').QueuedPiece) | null
            garbageRng: (() => number) | null
          } | null
          p2: {
            pieceSource: (() => import('../types/GameState').QueuedPiece) | null
            garbageRng: (() => number) | null
          } | null
        } | null)
      | null
  ): void {
    this.restartSourcesProvider = provider
  }

  /** お邪魔送信の ON/OFF を切り替える (Issue #169、問題対戦用)。 */
  setGarbageEnabled(enabled: boolean): void {
    this.garbageEnabled = enabled
  }

  /** 現在のお邪魔送信 ON/OFF (Issue #372: レジューム保存の観測点)。 */
  getGarbageEnabled(): boolean {
    return this.garbageEnabled
  }

  /** 問題目標を両盤面へ設定する (Issue #169)。null で通常対戦に戻る。 */
  setProblemGoal(goal: import('../types/Problem').ProblemGoal | null): void {
    this.p1.setProblemGoal(goal)
    this.p2.setProblemGoal(goal)
  }

  /**
   * 両盤面へ決定的ソースを設定する (Issue #169)。
   * ソースはプレイヤーごとに独立インスタンスを渡すこと (同じシードから
   * 作った 2 つのソースが同一列を返すため、両者は同じ配布列になる)。
   */
  setSeededSources(
    p1: {
      pieceSource?: () => import('../types/GameState').QueuedPiece
      garbageRng?: () => number
    },
    p2: {
      pieceSource?: () => import('../types/GameState').QueuedPiece
      garbageRng?: () => number
    }
  ): void {
    this.p1.setSeededSources(p1)
    this.p2.setSeededSources(p2)
    this.p1SpawnSources = {
      pieceSource: p1.pieceSource ?? null,
      garbageRng: p1.garbageRng ?? null,
    }
    this.p2SpawnSources = {
      pieceSource: p2.pieceSource ?? null,
      garbageRng: p2.garbageRng ?? null,
    }
  }

  /**
   * 一時停止オーバーレイの可視を両盤面の現在 status へ同期する
   * (Issue #43)。対戦のポーズは両盤面同時トグルが通常経路だが、
   * 復元や片側だけの切替でも表示が漏れないよう「どちらか一方でも
   * paused なら表示」に倒す。キーハンドラではなく status 駆動。
   */
  private syncPauseOverlay(): void {
    this.pauseOverlay.setPaused(
      this.p1.getState()?.status === 'paused' ||
        this.p2.getState()?.status === 'paused'
    )
  }

  /**
   * 各盤面を、進行中なら一時停止する (Issue #342: タイトルへの
   * 退出 = 中断)。各盤面の pauseIfPlaying へ委譲するため、既に
   * paused の盤面が再開側へ倒れることはなく、混合状態 (片方だけ
   * paused 等) では playing 側だけが止まる。対戦にはセーブ機構が
   * 無い (スロットはシングル専用) ため、ここで行うのは進行と音の
   * 停止だけであり、保存は呼び出し側でも行わない。
   */
  pauseIfPlaying(): void {
    this.p1.pauseIfPlaying()
    this.p2.pauseIfPlaying()
    this.syncPauseOverlay()
  }

  /** 1 フレームぶんの更新。両プレイヤーを進める。 */
  update(ticker: Ticker): void {
    this.p1.update(ticker)
    this.p2.update(ticker)
    // 一時停止オーバーレイ (Issue #43): 毎フレーム status へ同期し、
    // P トグルの直後から表示が追従する。
    this.syncPauseOverlay()
    // スコア表示の追従 (Issue #109)。setScore は変化時のみ再描画する。
    const p1Score = this.p1.getState()?.score
    if (p1Score !== undefined) this.p1Display.setScore(p1Score)
    const p2Score = this.p2.getState()?.score
    if (p2Score !== undefined) this.p2Display.setScore(p2Score)
    // 手数 (Issue #176): 各プレイヤーの表示は自盤面の手数に追従する
    // (共有の経過時間表示は従来通り 1 つだけ、手数は持たない)。
    this.p1Display.setMoves(this.p1.getMovesUsed(), this.movesLimitFor(this.p1))
    this.p2Display.setMoves(this.p2.getMovesUsed(), this.movesLimitFor(this.p2))
    // 補助行 (Issue #42): 連鎖・残ターゲットも各プレイヤー自身の
    // 盤面へ毎フレーム追従させる (共有の経過時間表示は従来通り
    // 補助行を持たない)。
    const p1State = this.p1.getState()
    if (p1State) this.p1Display.setChainCount(p1State.chainCount)
    const p2State = this.p2.getState()
    if (p2State) this.p2Display.setChainCount(p2State.chainCount)
    this.p1Display.setRemainingTargets(this.remainingTargetsFor(this.p1))
    this.p2Display.setRemainingTargets(this.remainingTargetsFor(this.p2))
    // 差分のフェードは各表示器の内部時計で進める (経過時間は持たない)。
    this.p1Display.update(ticker.deltaMS, false)
    this.p2Display.update(ticker.deltaMS, false)
    if (this.isTimeAttackBattle()) {
      // タイムアタック (Issue #108): 共有表示は各盤面の
      // `state.elapsedMs` (PlayerBoard が playing の間だけ加算する正典値)
      // の最大値へ毎フレーム同期する。片方の盤面が終端してその
      // elapsedMs が凍結しても、もう一方がプレイ中なら最大値はそちらに
      // 追随する。表示器の内部時計は進めない (running = false、二重加算
      // の防止。シングルの GameScene と同じ方式)。
      this.timeDisplay.setElapsedMs(
        Math.max(
          this.p1.getState()?.elapsedMs ?? 0,
          this.p2.getState()?.elapsedMs ?? 0
        )
      )
      this.timeDisplay.update(ticker.deltaMS, false)
      return
    }
    // 共有の経過時間は、勝敗が未確定でどちらかの盤面がプレイ中の間
    // だけ進む (両盤面ポーズ中・決着後は止まる)。
    const running =
      !this.settled &&
      (this.p1.getState()?.status === 'playing' ||
        this.p2.getState()?.status === 'playing')
    this.timeDisplay.update(ticker.deltaMS, running)
  }

  /**
   * KeyboardManager / TouchManager の購読。
   *
   * キーボードは Issue #49 で 1 つのキーボードでの 2 人プレイ対応に
   * なった: 盤面操作は KeyboardManager のバトル専用チャンネルからだけ
   * 受け、P1 は WASD (移動 / 落下) + QE (回転)、P2 は矢印キー
   * (移動 / 落下) + ',' / '.' (回転) で、プレイヤーごとに自分の盤面を
   * 操作する。共有ストリームからは togglePause (両盤面) / restart /
   * cancel だけを扱い、共有側の盤面操作コマンド (矢印キーの left 等) は
   * 対戦では使わない (矢印キーはバトルチャンネルで P2 のもの)。
   * タッチは Issue #144 でローカル 2 人プレイ対応になった: TouchManager
   * が画面中心を境界とするテリトリー (エリア 0 = P1 / エリア 1 = P2)
   * 付きでコマンドを通知し、ここでエリアに対応するプレイヤーの盤面へ
   * 振り分ける。両テリトリーの同時タップは独立に届く。
   *
   * S5/S6: Esc (`cancel`) はゲーム中タイトルへ戻すフックを叩く。
   * N22: TouchManager も任意で受け取り、タッチを盤面操作に通せるようにする。
   *
   * @param keyboard キーボード入力 Manager。
   * @param touch 任意の TouchManager。null で無効化。
   * @param onExitToTitle Esc でタイトルへ戻すコールバック。未指定なら Esc は無視。
   */
  attachInputs(
    keyboard: KeyboardManager,
    touch?: TouchManager | null,
    onExitToTitle?: () => void
  ): () => void {
    const unsubs: (() => void)[] = []
    // 共有ストリームからは対戦全体に関わる操作だけを受ける
    // (Issue #49)。盤面操作は下のバトル専用チャンネルが担うため、
    // 共有側の left / right / dropStart / dropEnd / hardDrop / rotateLeft /
    // rotateRight / select4 等はここでは扱わない (矢印キーを共有側と
    // バトル側で二重に割り当てないため)。
    const keyHandler = (cmd: KeyboardCommand): void => {
      switch (cmd) {
        case 'togglePause':
          this.p1.togglePause()
          this.p2.togglePause()
          break
        case 'restart':
          this.restart()
          break
        case 'cancel':
          onExitToTitle?.()
          break
        default:
          break
      }
    }
    unsubs.push(keyboard.onCommand(keyHandler))
    // バトル専用チャンネル (Issue #49): プレイヤーごとに自分の盤面へ
    // 振り分ける。タッチと同じ tryMove / startFastFall / endFastFall /
    // tryHardDrop / tryRotate を使う。
    const battleKeyHandler = (cmd: BattleKeyboardCommand): void => {
      const board = cmd.player === 2 ? this.p2 : this.p1
      switch (cmd.command) {
        case 'left':
          board.tryMove(-1)
          break
        case 'right':
          board.tryMove(+1)
          break
        case 'dropStart':
          // ↓ 系キー押下中だけ加速 (Issue #363 で一本化)。
          board.startFastFall()
          break
        case 'dropEnd':
          board.endFastFall()
          break
        case 'hardDrop':
          board.tryHardDrop()
          break
        case 'rotateLeft':
          board.tryRotate('left')
          break
        case 'rotateRight':
          board.tryRotate('right')
          break
      }
    }
    unsubs.push(keyboard.onBattleCommand(battleKeyHandler))
    if (touch) {
      // タッチはエリア (テリトリー) に対応するプレイヤーへ振り分ける
      // (Issue #144)。エリア 0 = P1、エリア 1 = P2。
      const touchHandler = (cmd: TouchCommand, areaIndex: number): void => {
        const board = areaIndex === 1 ? this.p2 : this.p1
        switch (cmd) {
          case 'left':
            board.tryMove(-1)
            break
          case 'right':
            board.tryMove(+1)
            break
          case 'dropStart':
            // ブロック下の長押し: 押している間だけ加速 (Issue #105 / #363)。
            board.startFastFall()
            break
          case 'dropEnd':
            board.endFastFall()
            break
          case 'hardDrop':
            board.tryHardDrop()
            break
          case 'rotateLeft':
            board.tryRotate('left')
            break
          case 'rotateRight':
            board.tryRotate('right')
            break
        }
      }
      unsubs.push(touch.onCommand(touchHandler))
    }
    let unsubscribed = false
    return (): void => {
      if (unsubscribed) return
      unsubscribed = true
      // シーン切替は TouchManager.detach を経由しないため、両プレイヤーの
      // 長押し fast-fall は購読解除の時点で終わらせる (Issue #105
      // レビュー S2、Issue #144 で P2 のタッチ長押しも対象になった)。
      // 繰り返し呼んでも安全なよう 1 回だけ実行する。
      this.p1.endFastFall()
      this.p2.endFastFall()
      for (const u of unsubs) u()
    }
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  /**
   * R: 現在のお題で対戦を最初からやり直す (Issue #87)。
   *
   * GameScene.restart と同じ型: 供給源が無ければ no-op、build が null を
   * 返しても no-op。成功時は両 state に fallingBlock を補充してから
   * `initWithStates` で再初期化する。再初期化で両盤面・送受信お邪魔の
   * 保留 (PlayerBoard.initWithState がリセット) と `settled` がすべて
   * 初期状態に戻る = 新規の対戦開始と等価。再初期化時点で旧盤面の連鎖が
   * 走っていても、その継続の副作用は PlayerBoard 側の state 同一性
   * ガードで抑止される (Issue #87 レビュー M1)。
   * 共有列は同じマッチシードで巻き戻すため、配布列も開始時と同一に
   * なる (Issue #147。新規開始のシード引き直しとは異なる)。
   */
  private restart(): void {
    const source = this.restartSource
    if (source === null) return
    const next = source.build()
    if (next === null) return
    // 両盤面のライブソースを再構築したランへ再バインドする
    // (Issue #169 レビュー MUST-1、GameScene.restart と同じ規則)。
    // build が新しい問題ビルドを作った場合はプロバイダ経由でその
    // 新鮮なソース一式 (配布列 + お邪魔 RNG) を引き、両盤面へ設定
    // し直す。これを欠くと以降のスポーン補充とお邪魔値が前ランの
    // ソースの続きから出てしまい、シード付きランが再現しなくなる。
    // 通常対戦では両方 null になり、盤面は既定 (コンストラクタ注入値、
    // 対戦では共有列の消費者) へ戻る。
    const provided = this.restartSourcesProvider?.() ?? null
    const p1Sources =
      provided !== null && provided.p1 !== null
        ? provided.p1
        : this.p1SpawnSources
    const p2Sources =
      provided !== null && provided.p2 !== null
        ? provided.p2
        : this.p2SpawnSources
    if (provided !== null) {
      this.p1SpawnSources = p1Sources
      this.p2SpawnSources = p2Sources
    }
    this.p1.setSeededSources({
      pieceSource: p1Sources.pieceSource ?? undefined,
      garbageRng: p1Sources.garbageRng ?? undefined,
    })
    this.p2.setSeededSources({
      pieceSource: p2Sources.pieceSource ?? undefined,
      garbageRng: p2Sources.garbageRng ?? undefined,
    })
    // Issue #147: スポーンより先に共有列を同じマッチシードで巻き戻す。
    // これで両盤面の消費者カーソルが 0 に戻り、リスタートの最初の
    // スポーンから対戦開始時と同一の列が配り直される。巻き戻しは
    // build 成功後にだけ行う (失敗したリスタートで進行中の列を
    // 壊さない)。問題対戦 (Issue #169) では盤面のソースが上の
    // 再バインドで決定的ソースへ差し替わっており、共有列の消費者は
    // 使われないため、巻き戻しは問題の再現性に影響しない。
    resetBattleSharedStreams(this.sharedStreams, this.matchSeed)
    // スポーン処理は src/game/spawn.ts に一本化 (Issue #68)。スポーンは
    // 空中へ常に行うため、リスタート直後も無条件に補充できる
    // (GameScene.restart と同じ扱い)。決定的ソース (pieceSource) が
    // 設定されている問題対戦ではそちらが優先され (spawn.ts の契約)、
    // 通常対戦では各盤面のスポーン用 rng と同じ消費者で引くため、
    // カーソルは盤面側へそのまま引き継がれる。
    spawnNextBlock(
      next.p1State,
      this.p1PieceRng,
      p1Sources.pieceSource ?? undefined
    )
    spawnNextBlock(
      next.p2State,
      this.p2PieceRng,
      p2Sources.pieceSource ?? undefined
    )
    this.initWithStates(next.p1State, next.p2State)
  }

  /**
   * `from` が溜めたお邪魔を `to` に流す。
   * Issue #166 改定: 送信量は 1 手の合計スコアから決まるため、転送は
   * ステップごとではなく手の完了時 (PlayerBoard の onMoveComplete) に
   * まとめて 1 回だけ行う。
   */
  private transferGarbage(from: PlayerBoard, to: PlayerBoard): number {
    const n = from.consumePendingGarbage()
    // お邪魔 OFF (Issue #169 の問題対戦) では、溜まった分を消費だけして
    // 一切送らない (並行解決への干渉を構造的に無くす)。棋譜記録
    // (Issue #168) へ返す送信数は 0 (送っていないため)。
    if (!this.garbageEnabled) return 0
    if (n > 0) to.garbageReceived(n)
    return n
  }

  /**
   * 問題挑戦の終了を勝敗へ変換する (Issue #169)。
   * 成功した側の勝ち (タイムアタッククリアと同じ先着確定)、
   * 失敗した側の負け (gameover と同じ先着確定)。
   */
  private handleProblemEnd(
    side: 'p1' | 'p2',
    outcome: import('../types/Problem').ProblemAttemptOutcome
  ): void {
    this.callbacks.onProblemEnd?.(side, outcome)
    // 決着を決めた outcome は確定したこの時点で捕捉し、勝ち通知まで
    // そのまま運ぶ (Issue #200 レビュー M1)。遅延中に相手盤面が
    // 自身の onProblemEnd を発火しても、通知が運ぶのは決着側の
    // outcome でなければならない。
    if (outcome.success) this.handleTimeAttackWin(side, outcome)
    else this.handleEnd(side, outcome)
  }

  /**
   * 片方の gameover を受けて勝敗を確定する (Issue #83: 勝敗は相手の
   * gameover のみで決まる)。
   *
   * - gameover になった側の相手が勝ち。
   *
   * 既に確定済みなら no-op。引き分けは扱わない (Issue #60。`BattleSceneCallbacks`
   * 付近のコメント参照: 2 盤面の終了通知はイベントループ上で必ず逐次発火するため
   * 先着で勝者が確定し、同時終了は構造的に観測できない)。
   */
  private handleEnd(
    side: 'p1' | 'p2',
    outcome?: import('../types/Problem').ProblemAttemptOutcome
  ): void {
    if (this.settled) return
    this.settled = true
    // リザルト表示中も両盤面を残すため、勝者側もその場で凍結する
    // (Issue #150)。敗者側は既に終端 status だが、対で凍結しておく。
    this.freezeBothBoardsForResult()
    const winner = side === 'p1' ? 'p2' : 'p1'
    this.notifyWinWhenQuiescent(winner, 'win', outcome)
  }

  /**
   * タイムアタックの先着クリアで勝敗を確定する (Issue #148)。
   *
   * gameover の先着確定と同じく、2 盤面の終了通知はイベントループ上で
   * 逐次発火するため先着で勝者が確定し、同時クリアは観測できない
   * (Issue #60 の不変条件と同じ)。スコアアタック対戦は本経路を使わず、
   * 従来通り相手の gameover のみで決まる。
   */
  private handleTimeAttackWin(
    winner: 'p1' | 'p2',
    outcome?: import('../types/Problem').ProblemAttemptOutcome
  ): void {
    if (this.settled) return
    this.settled = true
    // gameover 決着と同じく、両盤面を凍結してから勝ちを通知する (Issue #150)。
    this.freezeBothBoardsForResult()
    this.notifyWinWhenQuiescent(winner, 'timeAttack', outcome)
  }

  /**
   * 勝ち通知を両盤面の連鎖シーケンス静定後に発火する (Issue #200
   * 設計改訂: 「決着の確定」と「結果の表示」の分離)。
   *
   * 決着の確定 (settled + 両盤面の凍結) は呼び出し側で即時に行われ、
   * 入力・落下・新規シーケンスはその場で止まる。ただし実行中の連鎖
   * シーケンスは現在の手の原子的な解決として最後まで完走する
   * (Issue #150。連鎖の進捗はデータとして記録されず棋譜の再生で
   * 再導出されるため、途中で打ち切ると棋譜検証が壊れる、Issue #168)。
   * したがって勝ち通知 (= リザルト表示) だけを両盤面の静定まで
   * 遅延させ、リザルトの背面ではどちらの盤面も二度と変化しない
   * ことを保証する。両盤面とも既に静定していれば従来通り同期的に
   * 発火する (通常ケースのタイミングは変えない)。
   *
   * 遅延中に新しい対戦へ差し替わった (`initWithStates` で世代が
   * 進んだ) 場合や、シーンが破棄された場合は通知を破棄し、新しい
   * 対戦やタイトル画面へ発火しない。なお問題終了の通知
   * (`callbacks.onProblemEnd`、棋譜記録) は本遅延の対象ではなく、
   * 従来通り即時に発火する。
   *
   * 問題由来の決着では、決着を決めた outcome を確定時点で捕捉し、
   * 勝ち通知の引数としてそのまま運ぶ (Issue #200 レビュー M1)。
   * 遅延中に相手盤面が自身の `onProblemEnd` を発火しても、勝ち
   * 通知が受け取るのは決着側の outcome であり、main.ts 側の共有
   * 状態の後勝ちで結果表示が化けることはない (保証は「捕捉した
   * outcome が届くこと」であって、共有状態の読み順ではない)。
   */
  private notifyWinWhenQuiescent(
    winner: 'p1' | 'p2',
    kind: 'win' | 'timeAttack',
    outcome?: import('../types/Problem').ProblemAttemptOutcome
  ): void {
    const fire = (): void => {
      if (kind === 'timeAttack') {
        if (winner === 'p1') {
          ;(this.callbacks.onP1TimeAttackWin ?? this.callbacks.onP1Win)?.(
            outcome
          )
        } else {
          ;(this.callbacks.onP2TimeAttackWin ?? this.callbacks.onP2Win)?.(
            outcome
          )
        }
      } else if (winner === 'p1') {
        this.callbacks.onP1Win?.(outcome)
      } else {
        this.callbacks.onP2Win?.(outcome)
      }
    }
    if (!this.p1.isChainSequenceActive && !this.p2.isChainSequenceActive) {
      fire()
      return
    }
    const generation = this.winNotifyGeneration
    void Promise.all([
      this.p1.whenChainSequenceQuiescent(),
      this.p2.whenChainSequenceQuiescent(),
    ]).then(() => {
      // 世代が進んだ = 対戦が差し替わった。再初期化でも静定 Promise
      // は解決されるため、ここで世代と破棄を確認して破棄する。
      if (this.sceneDestroyed) return
      if (generation !== this.winNotifyGeneration) return
      fire()
    })
  }

  /**
   * 勝敗確定時に両盤面をリザルト表示用に凍結する (Issue #150)。
   *
   * リザルトは盤面の上に重ねて表示され、両盤面とも最後の盤面として
   * 残る。敗者は終端 status で既に止まっているが、勝者は 'playing' の
   * ままなので、凍結しないとリザルトの裏で落下が続いてしまう。
   * 凍結の実体は PlayerBoard 側のランタイムフラグで、リスタート
   * (`initWithStates`) で解除される。
   */
  private freezeBothBoardsForResult(): void {
    this.p1.freezeForResult()
    this.p2.freezeForResult()
  }

  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    // 遅延中の勝ち通知は破棄する (タイトル画面等へ発火しない)。
    this.sceneDestroyed = true
    super.destroy(options ?? { children: true })
  }
}
