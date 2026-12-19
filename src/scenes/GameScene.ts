/**
 * シングルプレイ用のゲームシーン (Issue #21 で PlayerBoard 抽出後の薄いラッパ)。
 *
 * - 1 個の `PlayerBoard` を持ち、誌面 (= SceneManager の world) に
 *   配置できる `Container` (`board` 経由でアクセス) を提供する。
 * - Ticker は `attachTicker()` で外部から登録する。`SceneManager` の Ticker と
 *   統一して 1 ループにする狙い。
 * - 入力は `attachInputs(keyboard, touch)` で外部の Manager を受け取り、
 *   1 プレイヤー分のコマンドを `PlayerBoard` に流す。
 *
 * Issue #20 以前の API (`setRestartSource` / `initWithState`) は互換のため残す。
 */
import type { Application, Ticker } from 'pixi.js'
import type { GameState } from '../types/GameState'
import { PlayerBoard } from './PlayerBoard'
import type { KeyboardCommand, KeyboardManager } from '../input/KeyboardManager'
import type { TouchCommand, TouchManager } from '../input/TouchManager'
import { spawnNextBlock } from '../game/spawn'
import { gameDifficultyOf, gameModeOf, isTimeAttack } from '../game/mode'
import { KifuRecorder, queuedPieceToKifu } from '../kifu/recorder'
import { encodeBoardRows } from '../kifu/boardCodec'
import type { KifuRecord } from '../kifu/types'
import { hasRemainingTargets, scoreGainForClear } from '../game/scoreDisplay'
import { countSevens } from '../game/board'
import {
  SCORE_TOP_PX,
  scoreDisplayAnchor,
  singleBoardPosition,
  singleLayout,
  viewSizeForMode,
  type LayoutMode,
} from './layout'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { PauseOverlay } from './PauseOverlay'
import type { SoundManager } from '../audio/SoundManager'

export interface RestartSource {
  build(): GameState | null
}

/**
 * シングルプレイのシーン (誌面上のページ)。
 *
 * `board` (`PlayerBoard` = `Container` 派生) を外部に公開し、SceneManager の
 * world に `addChild(scene.board)` する想定。`SceneManager` 登場前の旧 main.ts
 * 互換のため、`Application` を受け取ったときは `app.stage` に board を直接
 * 追加し、Ticker / 入力も従来通り内部で attach する (= 後方互換モード)。
 */
export class GameScene {
  readonly board: PlayerBoard
  /**
   * 一時停止オーバーレイ (Issue #43)。盤面 (PlayerBoard) の子として
   * 載せ、表示中は盤面の最前面でビュー全体を覆う。可視は盤面の
   * 現在 status から駆動する (`syncPauseOverlay`)。配置は盤面
   * ローカル座標でビュー中心へ合わせるため、`layoutPauseOverlay`
   * がレイアウト再計算のたびに引き直す。
   */
  readonly pauseOverlay: PauseOverlay
  private readonly app: Application | null
  private tickerFn: ((ticker: Ticker) => void) | null = null
  private restartSource: RestartSource | null = null
  private inputUnsubscribers: (() => void)[] = []
  private onExitToTitle: (() => void) | null = null
  /**
   * 棋譜レコーダ (Issue #168)。`initWithState` のたびに新しい対戦として
   * 記録を開始し、PlayerBoard の観測コールバックで着手を集める。
   * 記録は観測のみで、ゲームの挙動・タイミング・乱数消費には影響しない。
   */
  readonly kifuRecorder = new KifuRecorder()
  /**
   * 1 手境界の通知 (Issue #372、レジューム保存用)。
   *
   * PlayerBoard の `onPieceSpawned` (棋譜の closePending → recordSpawn の
   * 後段) で発火する公開フック。初期スポーンでも発火しうるが、保存側
   * (main.ts の persist) がアクティブシーンで判定するため、開始直後の
   * 未プレイ局面が候補になることはない。規則は一律
   * 「onPieceSpawned = 保存トリガ」で統一する。
   *
   * 順序契約 (Issue #372 レビュー NIT-1): 初期スポーンで保存されるか
   * どうかは本フック単体では決まらず、main 側の「initWithState →
   * setActiveScene の順序 + persist の activeSceneKey ガード」に依存
   * する (初期スポーンは initWithState の内側で、まだ旧シーンが
   * アクティブな間に発火するため persist が弾く)。この順序を変えると
   * 未プレイ局面が候補化しうるので、main 側の開始順序を変える場合は
   * 本契約も合わせて見直すこと。
   */
  onMoveBoundary: (() => void) | null = null
  /** ゲームオーバー通知 (Issue #21、ResultScene 遷移用)。 */
  onGameOver: (() => void) | null = null
  /** タイムアタックのクリア通知 (Issue #148、ResultScene 遷移用)。 */
  onTimeAttackComplete: (() => void) | null = null
  /** 問題挑戦の終了通知 (Issue #169)。 */
  onProblemEnd:
    | ((outcome: import('../types/Problem').ProblemAttemptOutcome) => void)
    | null = null
  /**
   * リスタート直前に最新の決定的ソース一式を引くプロバイダ (Issue #169)。
   * リスタート用の state 構築 (RestartSource.build) が新しい問題ビルドを
   * 作った場合、そのビルドのソースで盤面を再バインドするために使う
   * (レビュー MUST-1: リスタートは配布列だけでなくお邪魔 RNG も
   * 再構築した問題のものへ差し替える)。
   */
  private restartSourcesProvider:
    | (() => {
        pieceSource: (() => import('../types/GameState').QueuedPiece) | null
        garbageRng: (() => number) | null
      } | null)
    | null = null
  /**
   * 現在のランの決定的ソース一式 (Issue #169)。リスタート時の再バインドと
   * スポーン補充に使う。未設定 (通常ラン) は両方 null。
   */
  private spawnSources: {
    pieceSource: (() => import('../types/GameState').QueuedPiece) | null
    garbageRng: (() => number) | null
  } = { pieceSource: null, garbageRng: null }
  /**
   * プレイ中のスコア表示 (Issue #83 で plain text として導入、Issue #109
   * でニキシー管表示へ置き換え)。
   *
   * 盤面 (PlayerBoard) の子として world に載せ、ビュー右上に来るよう
   * 盤面ローカル座標で配置する。配置の引き直しは `layoutScoreDisplay`。
   * 合計スコア・差分・経過時間を 1 つの表示器コンポーネント
   * (`NixieScoreDisplay`) が担い、本クラスは state の score の追従と
   * 消去通知 (差分) の配線だけを行う。
   *
   * 表示器のモードは全ゲームモード共通で `full` (スコア + 差分 +
   * 経過時間) (Issue #148 の判断: 下記 `initWithState` 参照)。
   * タイムアタックでも時刻の駆動だけは表示器の内部時計ではなく
   * `state.elapsedMs` (結果・保存の正典) に同期する。
   */
  private scoreDisplay: NixieScoreDisplay
  /** 最後に表示へ渡したスコア。変化したフレームだけ渡す。 */
  private lastShownScore: number | null = null

  /**
   * @param app `Application` を渡すと旧 API 互換モード (Ticker と stage 追加を自動でやる)。
   *            null を渡すと外部統合モード (Ticker / 入力 / 追加は呼び出し側の責任)。
   */
  constructor(
    app: Application | null = null,
    soundManager: SoundManager | null = null
  ) {
    this.app = app
    this.scoreDisplay = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    this.board = new PlayerBoard(
      {
        onGameOver: () => this.onGameOver?.(),
        onTimeAttackComplete: () => this.onTimeAttackComplete?.(),
        onProblemEnd: outcome => this.onProblemEnd?.(outcome),
        // 差分表示 (Issue #109): 消去ステップごとに、その段の加点を
        // 表示器へ通知する。加点の式は ChainRunner と共有の
        // `scoreGainForClear` (scoreDisplay.ts 経由で再エクスポート)。
        // PlayerBoard の onChain は runChain の onClear 内 (= score が
        // 加算されるのと同じステップ) で呼ばれるため、差分は実加点と
        // 必ず一致する。表示器はモード切替で差し替わることがあるため、
        // 参照は呼び出し時点の `this.scoreDisplay` で解決する。
        onChain: (clearedCount, chainLevel, groups) => {
          this.scoreDisplay.notifyGain(scoreGainForClear(groups, chainLevel))
          // 連鎖表示 (Issue #42): 消去ステップの段数を即座に渡す
          // (state.chainCount への書き込みはこの通知の直後であり、
          // 毎フレームの refreshScoreDisplay の追従と二重化するが、
          // setChainCount は変化時のみ再描画するため無駄はない)。
          this.scoreDisplay.setChainCount(chainLevel)
          // 棋譜記録 (Issue #168): 消去ステップを観測中の手へ集計する。
          this.kifuRecorder.recordChainStep(0, clearedCount, chainLevel)
        },
        // 棋譜記録 (Issue #168): ロック / スポーン / お邪魔落下の観測。
        onPieceLocked: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            0,
            anchorCol,
            anchorRow,
            cells,
            this.board.getState()?.score ?? 0
          )
          // 手数表示 (Issue #176): ロック成立の記録 (recordLockedMove) は
          // 本コールバックより前に PlayerBoard 内で済んでいるため、
          // ここで表示へ渡すと手数はロックしたその瞬間に進む
          // (毎フレームの refreshScoreDisplay による追従と二重化するが、
          // setMoves は変化時のみ再描画するため無駄はない)。
          this.scoreDisplay.setMoves(
            this.board.getMovesUsed(),
            this.movesLimit()
          )
        },
        // ロック no-op の連鎖シーケンスも 1 手として記録する (#4)。
        onNoOpLockSequence: (cells, anchorCol, anchorRow) => {
          this.kifuRecorder.recordLock(
            0,
            anchorCol,
            anchorRow,
            cells,
            this.board.getState()?.score ?? 0
          )
        },
        onPieceSpawned: piece => {
          // スポーンは前の手の全解決が終わった境界: 前の手を現在スコアで
          // 確定してから、新しいピースを記録する。
          this.kifuRecorder.closePending(0, this.board.getState()?.score ?? 0)
          this.kifuRecorder.recordSpawn(0, queuedPieceToKifu(piece))
          // 1 手境界フック (Issue #372): 棋譜配線の後に発火させる
          // (保存される棋譜スナップショットが確定した手を含むため)。
          this.onMoveBoundary?.()
        },
        onGarbageDropped: placements => {
          this.kifuRecorder.recordGarbageDropped(0, placements)
        },
      },
      soundManager
    )
    this.board.addChild(this.scoreDisplay)
    // 一時停止オーバーレイ (Issue #43): 盤面の子として載せる。
    // 非表示の間は重なり順を主張せず、表示する瞬間に
    // `syncPauseOverlay` が最前面へ載せ直す (スコア表示が通常時の
    // 最前面である QA109-35 の不変条件と両立させるため)。
    this.pauseOverlay = new PauseOverlay()
    this.board.addChild(this.pauseOverlay)
    if (app !== null) {
      app.stage.addChild(this.board)
    }
  }

  /**
   * 一時停止オーバーレイを現在のビューで配置し直す (Issue #43)。
   *
   * オーバーレイの原点はビュー中心 (PauseOverlay の座標系) で、
   * 盤面ローカル座標では (ビュー中心 − 盤面のビュー原点) になる。
   * main.ts 統合モードでは `placeSingleBoard` が盤面を動かすたびに
   * `layoutScoreDisplay` と並んで呼ばれ、横長 / 縦長どちらのビュー
   * でもビュー全体を覆う。ビュー寸法はモードから導く
   * (`viewSizeForMode`)。
   */
  layoutPauseOverlay(
    mode: LayoutMode,
    boardViewX: number,
    boardViewY: number
  ): void {
    const { width: viewW, height: viewH } = viewSizeForMode(mode)
    this.pauseOverlay.x = viewW / 2 - boardViewX
    this.pauseOverlay.y = viewH / 2 - boardViewY
    this.pauseOverlay.layout(viewW, viewH, mode)
  }

  /**
   * 一時停止オーバーレイの可視を盤面の現在 status へ同期する
   * (Issue #43)。キーハンドラではなく status 駆動にすることで、
   * 'paused' で復元された局面でも初期化直後から表示される。
   */
  private syncPauseOverlay(): void {
    const paused = this.board.getState()?.status === 'paused'
    if (paused) {
      // 本メソッドは毎フレーム呼ばれるため、ポーズ中は毎フレーム
      // addChild し直す (Issue #43): addChild し直すと末尾
      // (= 最前面) へ移動するので、既に最前面のときは実質 no-op で、
      // 最前面であることを保ち続ける。
      this.board.addChild(this.pauseOverlay)
    } else {
      // 再開 / 非ポーズ時はスコア表示を最前面へ戻す (Issue #43):
      // ポーズ中にオーバーレイが末尾へ移動したままでは、隠れた
      // オーバーレイが最後の子として残り QA109-35 の不変条件
      // (非表示時はスコア表示が盤面の最後の子) を破る。
      // initWithState と同じ作法でスコア表示を addChild し直して
      // 末尾へ戻す。オーバーレイは盤面の子のまま残る (親子関係は
      // 変えない)。既にスコア表示が最後の子のときは触らない。
      const children = this.board.children
      if (children[children.length - 1] !== this.scoreDisplay) {
        this.board.addChild(this.scoreDisplay)
      }
    }
    this.pauseOverlay.setPaused(paused)
  }

  /**
   * スコア表示をビュー右上に配置し直す (Issue #83)。
   *
   * 盤面のビュー座標 (レイアウト再計算の結果) を受け取り、盤面ローカル
   * 座標へ変換する。main.ts 統合モードでは `placeSingleBoard` が盤面を
   * 動かすたびに呼ばれ、横長 / 縦長どちらのビューでも右上を保つ。
   * 右端はビュー右端から `SCORE_RIGHT_CLEARANCE_PX` の余白を空けた位置に
   * なる (`scoreDisplayAnchor` 参照)。Next パネルは盤面右横・盤面上端付近で、
   * ビュー右上隅のスコアとは重ならない。
   *
   * 表示器は上端 (SCORE_TOP_PX) から盤面上端までの帯に全体が収まら
   * なければならない (Issue #109)。ユニットの自然高さが帯を超える
   * 場合は、帯にちょうど収まるスケールへ縮小してから置く
   * (`scoreDisplayFitScale` / `NixieScoreDisplay.fitToBandHeight`)。
   * Issue #241 の台座撤去で自然高さは 71px になり、Issue #42 の
   * 補助行で 94px になったが、現在のビューでは landscape (帯
   * ≈95.8px) / portrait とも帯が十分に広く、帯フィット自体は 1 の
   * ままになる。ただし portrait では Issue #317 の追加指示で
   * スポーン空域との非重なりのため、呼び出し側 (main.ts の
   * `placeSingleBoard`) が `maxScale` に 0.85
   * (`singleNixieScaleMaxForMode`) を渡し、実効スケールはそちらで
   * 抑えられる。本メソッドの既定は 1 で、もう 1 つの呼び出し
   * (app.screen 経路) は従来通り上限なし。
   */
  layoutScoreDisplay(
    viewWidthPx: number,
    boardViewX: number,
    boardViewY: number,
    maxScale = 1
  ): void {
    const pos = scoreDisplayAnchor(viewWidthPx, boardViewX, boardViewY)
    // 帯 = 盤面上端 (boardViewY) − 表示上端 (SCORE_TOP_PX)。
    this.scoreDisplay.fitToBandHeight(boardViewY - SCORE_TOP_PX, maxScale)
    // アンカーは表示器の右上。コンポーネントの原点は左上なので、
    // ユニット幅だけ左へずらす (寸法は nixieUnitLayout が決める。
    // unitWidth は帯フィット適用後の実効幅)。
    this.scoreDisplay.x = pos.x - this.scoreDisplay.unitWidth
    this.scoreDisplay.y = pos.y
  }

  /** 手数上限 (Issue #169 の scoreWithinMoves 問題のときだけ、他は null)。 */
  private movesLimit(): number | null {
    const goal = this.board.getProblemGoal()
    return goal !== null && goal.type === 'scoreWithinMoves'
      ? goal.maxMoves
      : null
  }

  /**
   * 表示を現在の state に追従させる (変化時のみ渡す)。
   *
   * 両モードとも `state.score` を表示器へ渡す (Issue #109 / #148)。
   * タイムアタック (Issue #108 / #148) ではそれに加えて
   * `state.elapsedMs` を表示器へ同期する — 表示器の内部時計ではなく、
   * PlayerBoard が加算し ResultScene が結果として使う正典値をそのまま
   * 出す (復元したランでも保存時点の経過時間から表示される)。
   * スコアアタックの経過時間は表示器の内部時計が持つ (従来通り)。
   */
  private refreshScoreDisplay(): void {
    const state = this.board.getState()
    if (state === null) return
    if (isTimeAttack(state)) {
      this.scoreDisplay.setElapsedMs(state.elapsedMs ?? 0)
    }
    // 手数 (Issue #176): 毎フレーム追従させることで、復元・初期化など
    // ロック観測を通らない経路でも表示が単一の真実 (PlayerBoard の
    // 手数) に一致する。変化時のみ再描画されるため毎フレーム呼んでよい。
    this.scoreDisplay.setMoves(this.board.getMovesUsed(), this.movesLimit())
    // 補助行 (Issue #42): 連鎖段数は state.chainCount (ChainRunner が
    // 書き込む単一の真実) へ毎フレーム追従させる。残ターゲット数は
    // ターゲットが存在するラン (タイムアタック、および clearTargets
    // 問題 — 判定は hasRemainingTargets が PlayerBoard の決着分岐と
    // 一致させる) でのみ countSevens を渡し、それ以外は null で消す。
    this.scoreDisplay.setChainCount(state.chainCount)
    this.scoreDisplay.setRemainingTargets(
      hasRemainingTargets(
        isTimeAttack(state),
        this.board.getProblemGoal()?.type ?? null
      )
        ? countSevens(state)
        : null
    )
    const score = state.score
    if (score === this.lastShownScore) return
    this.lastShownScore = score
    this.scoreDisplay.setScore(score)
  }

  setRestartSource(source: RestartSource | null): void {
    this.restartSource = source
  }

  /** 問題目標と決定的ソースを盤面へ委譲する (Issue #169)。 */
  setProblemGoal(goal: import('../types/Problem').ProblemGoal | null): void {
    this.board.setProblemGoal(goal)
  }

  /** リスタート用ソース一式のプロバイダを設定する (Issue #169)。 */
  setRestartSourcesProvider(
    provider:
      | (() => {
          pieceSource: (() => import('../types/GameState').QueuedPiece) | null
          garbageRng: (() => number) | null
        } | null)
      | null
  ): void {
    this.restartSourcesProvider = provider
  }

  /** シード付きソースを盤面へ委譲し、リスタート用にも保持する (Issue #169)。 */
  setSeededSources(sources: {
    pieceSource?: () => import('../types/GameState').QueuedPiece
    garbageRng?: () => number
  }): void {
    this.spawnSources = {
      pieceSource: sources.pieceSource ?? null,
      garbageRng: sources.garbageRng ?? null,
    }
    this.board.setSeededSources(sources)
  }

  /**
   * 任意の GameState で初期化する。
   *
   * 旧 API 互換モード (`app` あり) では PlayerBoard を再配置し、
   * 横は `Application.screen` に対して中央寄せ、縦はビーカー下寄せ
   * (Issue #75: プレート底面基準の下端アンカー、`src/scenes/layout.ts`)。
   * 外部統合モードでは PlayerBoard 自身の (0,0) を起点に置くだけで、
   * 親 (誌面 Container) 側で配置を決める。
   */
  initWithState(state: GameState): void {
    // 棋譜記録 (Issue #168): 盤面初期化 (初期ピースのスポーン観測が
    // その中で発火する) より前に、新しい対戦として記録を開始する。
    this.kifuRecorder.startGame({
      mode: gameModeOf(state),
      difficulty: gameDifficultyOf(state),
      battle: false,
      cols: state.cols,
      rows: state.rows,
      initialBoards: [encodeBoardRows(state)],
    })
    this.board.initWithState(state)
    // 表示器のモード (Issue #108 × #109、Issue #148 で見直し):
    // タイムアタックは #108 では `time` モード (経過時間のみ) に
    // 強制していたが、#148 でタイムアタックが「スコアも付くお題
    // ゲーム」そのものになったため、旧お題モードと同じ `full`
    // (スコア + 差分 + 経過時間) に統一する。クリアタイムは
    // リザルト画面で表示する。表示器は生成時から `full` 固定で、
    // ここでの載せ替えは無い。
    // スコア表示を最前面に固定する (Issue #83 レビュー nit): 表示器は
    // コンストラクタで盤面の最初の子として追加されるが、initWithState が
    // プレートや盤面描画などの子を後から追加するため、そのままだと背面に
    // 埋もれる。addChild し直すと末尾 (= 最前面) へ移動するので、盤面の
    // セットアップが終わったここで意図を固定する。
    this.board.addChild(this.scoreDisplay)
    // 復元した 'paused' 局面でも初期化直後からオーバーレイが出る
    // よう、現在 status へ即座に同期する (Issue #43)。
    this.syncPauseOverlay()
    // スコア表示は新しい state の値から出し直す (Issue #83)。
    this.lastShownScore = null
    // 経過時間の起点 (Issue #109): スコアアタックでは「開始」は
    // initWithState の呼び出し時点とし、表示器の内部時計は 0 から始まる
    // (R リスタートも復元起動もこの経路を通る)。タイムアタック
    // (Issue #108) では reset の直後に refreshScoreDisplay が
    // `state.elapsedMs` を同期するため、復元したランは保存時点の
    // 経過時間から表示される (結果の正典が GameState 側にあるため)。
    this.scoreDisplay.reset()
    this.refreshScoreDisplay()

    if (this.app === null) {
      // 外部統合モード: 既定は横長レイアウトで置き、main.ts の
      // レイアウト再計算 (placeSingleBoard) が実ビューで引き直す。
      const { width, height } = this.board.getBoardSize()
      const layout = singleLayout('landscape', width, height)
      this.layoutScoreDisplay(layout.viewW, layout.boardX, layout.boardY)
      this.layoutPauseOverlay('landscape', layout.boardX, layout.boardY)
    }

    if (this.app !== null) {
      // 旧 API: 横中央寄せ + 縦下端アンカー (Issue #75)。
      const { width, height } = this.board.getBoardSize()
      const pos = singleBoardPosition(
        this.app.screen.width,
        this.app.screen.height,
        width,
        height
      )
      this.board.x = pos.x
      this.board.y = pos.y
      // スコア表示 (Issue #83): 旧互換モードでもビュー右上に置く。
      this.layoutScoreDisplay(this.app.screen.width, pos.x, pos.y)
      // 一時停止オーバーレイ (Issue #43): 旧互換モードは横長前提
      // (singleBoardPosition と同じ) でビュー中心へ置く。
      this.layoutPauseOverlay('landscape', pos.x, pos.y)
      // 屈折 (Issue #79): 旧互換モードでも盤面のビュー原点から配線する。
      this.board.setBackdropContext({
        boardViewX: pos.x,
        boardViewY: pos.y,
        viewW: this.app.screen.width,
        viewH: this.app.screen.height,
      })

      // Ticker は最初の一度だけ登録。
      if (!this.tickerFn) {
        this.tickerFn = (ticker: Ticker): void => {
          // 互換モードではこの内部 Ticker が唯一の進行経路なので、
          // update 経由にし、スコア表示の追従 (refreshScoreDisplay) も
          // 外部統合モードと揃える。外部から update を併用すると
          // 二重に進むのでしないこと (update の注意書き参照)。
          this.update(ticker)
        }
        this.app.ticker.add(this.tickerFn)
      }
    }
  }

  /** 現在の state (デバッグ・テスト用、参照を返す)。 */
  getState(): GameState | null {
    return this.board.getState()
  }

  /**
   * 進行中なら一時停止する (Issue #342: タイトルへの退出 = 中断)。
   *
   * 盤面の pauseIfPlaying へ委譲し、ポーズ表示も即座に現在 status へ
   * 同期する。既に paused の局面はそのまま (再開側へ倒さない)。
   */
  pauseIfPlaying(): void {
    this.board.pauseIfPlaying()
    this.syncPauseOverlay()
  }

  /**
   * 棋譜を確定して返す (Issue #168)。結果表示のタイミングで main.ts が
   * 呼ぶ。未開始 / 終端でない局面では null。
   * 結果の規約: シングルでは kind は `gameover` (水面ルール) か
   * `timeAttack` (777 達成)、winner は null (docs/kifu.md 参照)。
   */
  finishKifu(): KifuRecord | null {
    const state = this.board.getState()
    if (state === null || !this.kifuRecorder.isRecording) return null
    if (state.status !== 'gameover' && state.status !== 'cleared') return null
    return this.kifuRecorder.finish(
      {
        kind: state.status === 'cleared' ? 'timeAttack' : 'gameover',
        winner: null,
        scores: [state.score],
        elapsedMs: state.elapsedMs ?? 0,
      },
      [encodeBoardRows(state)]
    )
  }

  /**
   * SceneManager 統合モード用: 外部からの Ticker で 1 フレーム進める。
   * 旧 API 互換モードでは内部 Ticker と二重に進めないこと。
   */
  update(ticker: Ticker): void {
    this.board.update(ticker)
    this.refreshScoreDisplay()
    // 一時停止オーバーレイ (Issue #43): 毎フレーム status へ同期し、
    // P トグルの直後から表示が追従する (setPaused は visible の
    // 代入のみで、変化が無いフレームでは実質 no-op)。
    this.syncPauseOverlay()
    // 経過時間はプレイ中 (status === 'playing') だけ進む。ポーズ中は
    // 盤面の物理と同じく止まる (Issue #109)。
    // タイムアタック (Issue #108 / #148) では表示器の時刻は
    // `state.elapsedMs` 駆動 (board.update で加算され、
    // refreshScoreDisplay が同期する) なので、表示器の内部時計は
    // 進めない (二重加算の防止)。表示モードが `full` でも同じ。
    const state = this.board.getState()
    const drivenByState = state !== null && isTimeAttack(state)
    this.scoreDisplay.update(
      ticker.deltaMS,
      state?.status === 'playing' && !drivenByState
    )
  }

  /**
   * KeyboardManager / TouchManager のコマンドを subscribe する。
   * Issue #21: 入力は外部で 1 個共有する設計に変更。Manager 自体の attach/detach は
   * 呼び出し側の責任で、本メソッドは `onCommand` の購読だけを行う。
   *
   * 戻り値: unsubscribe 関数。
   */
  /**
   * 入力 Manager を購読する。
   *
   * @param keyboard キーボード入力 (null で無効化)。
   * @param touch タッチ入力 (省略可、null で無効化)。
   * @param onExitToTitle Esc (`cancel` コマンド) でタイトルに戻すコールバック (S5/S6)。
   *                     未指定なら Esc はゲーム中は無視される (既定の挙動)。
   */
  attachInputs(
    keyboard: KeyboardManager | null,
    touch?: TouchManager | null,
    onExitToTitle?: () => void
  ): () => void {
    this.onExitToTitle = onExitToTitle ?? null
    const unsubs: (() => void)[] = []
    if (keyboard) {
      unsubs.push(keyboard.onCommand(cmd => this.handleKeyboard(cmd)))
    }
    if (touch) {
      unsubs.push(touch.onCommand(cmd => this.handleTouch(cmd)))
    }
    let unsubscribed = false
    const unsubAll = (): void => {
      if (unsubscribed) return
      unsubscribed = true
      // シーン切替 (Esc 等) は TouchManager.detach を経由しないため、
      // 長押し中なら購読解除の時点で fast-fall を終わらせる (Issue #105
      // レビュー S2)。繰り返し呼んでも安全なよう 1 回だけ実行する。
      this.board.endFastFall()
      for (const u of unsubs) u()
    }
    this.inputUnsubscribers.push(unsubAll)
    return unsubAll
  }

  /**
   * シーンを破棄する。
   * 互換モードでは Ticker / 入力 / Container を全部クリーンアップする。
   */
  destroy(): void {
    if (this.app !== null && this.tickerFn) {
      this.app.ticker.remove(this.tickerFn)
      this.tickerFn = null
    }
    for (const unsub of this.inputUnsubscribers) unsub()
    this.inputUnsubscribers = []
    if (!this.board.destroyed) {
      this.board.destroy({ children: true })
    }
  }

  // ----------------------------------------------------------------------
  // 入力ハンドリング (PlayerBoard へ転送)
  // ----------------------------------------------------------------------

  private handleKeyboard(cmd: KeyboardCommand): void {
    switch (cmd) {
      // select4 は数字キー 4 (Issue #187 で select へ付け替え)。ゲーム中は
      // 従来の空間マッピング通り左移動として解釈する (Issue #84)。
      case 'left':
      case 'select4':
        this.board.tryMove(-1)
        break
      case 'right':
        this.board.tryMove(+1)
        break
      case 'dropStart':
        // ↓ 系キー押下中だけ加速 (Issue #363 で一本化)。
        this.board.startFastFall()
        break
      case 'dropEnd':
        this.board.endFastFall()
        break
      case 'hardDrop':
        this.board.tryHardDrop()
        break
      case 'rotateLeft':
        this.board.tryRotate('left')
        break
      case 'rotateRight':
        this.board.tryRotate('right')
        break
      case 'togglePause':
        this.board.togglePause()
        break
      case 'restart':
        this.restart()
        break
      case 'cancel':
        // S5/S6: Esc でタイトルへ戻る。onExitToTitle 未注入時のみ無視。
        this.onExitToTitle?.()
        break
      default:
        // select1 / select2 / confirm はゲーム中は無視。
        break
    }
  }

  private handleTouch(cmd: TouchCommand): void {
    switch (cmd) {
      case 'left':
        this.board.tryMove(-1)
        break
      case 'right':
        this.board.tryMove(+1)
        break
      case 'dropStart':
        // ブロック下の長押し: 押している間だけ加速 (Issue #105 / #363)。
        this.board.startFastFall()
        break
      case 'dropEnd':
        this.board.endFastFall()
        break
      case 'hardDrop':
        this.board.tryHardDrop()
        break
      case 'rotateLeft':
        this.board.tryRotate('left')
        break
      case 'rotateRight':
        this.board.tryRotate('right')
        break
    }
  }

  /**
   * R: 現在のお題で再スタート (タイトル画面実装後は別ソースに差し替え可)。
   */
  private restart(): void {
    const source = this.restartSource
    if (source === null) return
    const nextState = source.build()
    if (nextState === null) return
    // 盤面のライブソースを再構築したランへ再バインドする (Issue #169
    // レビュー MUST-1)。build が新しい問題ビルドを作った場合は
    // プロバイダ経由でその新鮮なソース一式 (配布列 + お邪魔 RNG) を
    // 引き、盤面へ設定し直す。これを欠くと、リスタート直後の 1 回の
    // スポーンだけ新ソースで、以降のスポーン補充とお邪魔値が前ランの
    // ソースの続き (消費済み位置) から出てしまい、シード付きランが
    // 再現しなくなる。通常ランでは両方 null になり、盤面は既定
    // (Math.random) へ戻る。
    const provided = this.restartSourcesProvider?.() ?? null
    const pieceSource =
      provided !== null ? provided.pieceSource : this.spawnSources.pieceSource
    const garbageRng =
      provided !== null ? provided.garbageRng : this.spawnSources.garbageRng
    if (provided !== null) {
      this.spawnSources = { pieceSource, garbageRng }
    }
    this.board.setSeededSources({
      pieceSource: pieceSource ?? undefined,
      garbageRng: garbageRng ?? undefined,
    })
    // スポーン処理は src/game/spawn.ts に一本化 (Issue #68)。
    // スポーンは空中へ常に行うため、リスタート直後も無条件に補充できる
    // (Issue #71 でスポーン不能の概念自体を廃止し、水面ルールに一本化)。
    spawnNextBlock(nextState, Math.random, pieceSource ?? undefined)
    this.initWithState(nextState)
  }
}
