/**
 * アプリのエントリーポイント (Issue #21 でシーン統合済み)。
 *
 * - 1 個の `Application` (PixiJS) を初期化
 * - 1 個の `KeyboardManager` を window に attach (全シーンで共有)
 * - `SceneManager` の world を stage に追加し、その中に Title / Single / Battle /
 *   Result / Options の 5 シーンを誌面ローカル座標で配置
 * - シーン遷移は `SceneManager.navigateTo()` で即時切り替え (遷移アニメーションなし)
 * - リザルト (Issue #150) は例外: 決着時にカメラはゲーム画面から動かさず、
 *   ResultScene をゲーム画面のページ上にオーバーレイとして重ねる
 *   (最後の盤面を残すため。詳細は `showResult` 参照)
 *
 * 入力フォワーディング:
 * - 「今アクティブなシーン」だけが KeyboardManager の onCommand を購読する。
 *   `setActiveScene(key)` で前の購読を解除し、新しいシーンの `attachInputs` を呼ぶ。
 */
import { Application, Container, Graphics, Sprite } from 'pixi.js'
import { getGameRoomTexture, loadPlates } from './assets/plates'
import { loadEffectTextures } from './assets/effects'
import { loadNixieTextures } from './assets/nixie'
import { GameScene } from './scenes/GameScene'
import { MoonlightRays } from './scenes/effects/MoonlightRays'
import { SceneManager, type SceneKey } from './scenes/SceneManager'
import {
  TitleScene,
  type RunSelection,
  type TitleAction,
} from './scenes/TitleScene'
import { BattleScene } from './scenes/BattleScene'
import { createBattleRestartSource } from './scenes/battleRestartSource'
import { ResultScene, type ResultKind } from './scenes/ResultScene'
import type { ResultInfoEntry } from './scenes/ResultInfoDisplay'
import { ReplayScene } from './scenes/ReplayScene'
import {
  RESULT_OVERLAY_DIM_ALPHA,
  boardVisibilityForScene,
  layoutSceneKeyForResult,
  resultOverlayBaseFor,
  type ResultOverlayBase,
} from './scenes/resultOverlay'
import { OptionsScene } from './scenes/OptionsScene'
import { HowToScene } from './scenes/HowToScene'
import { serializeKifuYaml } from './kifu/yaml'
import {
  downloadBlobFile,
  downloadTextFile,
  kifuFilename,
} from './kifu/download'
import { ReplayVideoRecorder } from './replay/videoRecorder'
import { NavigatorVideoShare } from './replay/videoShare'
import { simulateKifu } from './kifu/replay'
import { detectHighlights } from './kifu/highlights'
import { GifClipRecorder } from './replay/gifClipRecorder'
import { visibleFrameInStageSpace } from './replay/visibleFrame'
import type { KifuRecord } from './kifu/types'
import { KeyboardManager } from './input/KeyboardManager'
import { TouchManager } from './input/TouchManager'
import { createInitialGameState } from './types/GameState'
import type { GameState } from './types/GameState'
import {
  PuzzleRotation,
  buildGameStateFromPuzzle,
  listPuzzles,
} from './data/loadPuzzle'
import { chooseStartingPuzzle, gameModeOf } from './game/mode'
import type { PuzzleDefinition } from './types/Puzzle'
import {
  readGameStateFromUrl,
  loadResume,
  saveResume,
  clearResume,
  STATE_QUERY_PARAM,
} from './persistence/saveStorage'
import { isResumableStatus } from './persistence/gameStateCodec'
import {
  normalizeResumeSaveStatusesToPaused,
  type ResumeSave,
} from './persistence/resumeCodec'
import { planBootRestore, type BootPlan } from './persistence/bootPlan'
import { recordHighScore } from './persistence/highScore'
import { spawnNextBlock } from './game/spawn'
import {
  buildGameStateFromProblem,
  createGarbageRng,
  createPieceSource,
  makeProblemKifu,
  problemGoalLabelKey,
  serializeProblemKifu,
  type ProblemBuild,
} from './game/problem'
import { sevenProbabilityForClears } from './game/randomBlocks'
import {
  buildProblemUrl,
  isShareableProblemSession,
  parseProblemFromSearch,
  sessionFromProblem,
  type ProblemSession,
} from './game/problemUrl'
import type { ProblemDefinition } from './types/Problem'
import { verifyProblem } from './game/problemSolver'
import {
  initProblemPanel,
  problemPanelModeFor,
  type ProblemPanel,
} from './lib/problemPanel'
import { t } from './lib/i18n'
import {
  fallingCells,
  pieceMaxDCol,
  pieceMaxDRow,
  pieceMinDCol,
  pieceMinDRow,
} from './game/piece'
import { SoundManager } from './audio/SoundManager'
import { BackButton } from './scenes/BackButton'
import { CELL_SIZE, UI_BG } from './constants/colors'
import {
  VIEW_H,
  VIEW_W,
  backButtonPosition,
  containerCenterPx,
  fallingBlockTapRect,
  layoutModeForScene,
  layoutModeForWindow,
  singleLayout,
  singleNixieScaleMaxForMode,
  battleLayout,
  viewSizeForMode,
  type LayoutMode,
  type LayoutSceneKey,
} from './scenes/layout'
import {
  initFooterMeta,
  isFooterVisibleForScene,
  setFooterMetaVisible,
} from './lib/visit-counter'
import './index.css'

/**
 * 型レベルの一致表明 (Issue #75): `layout.ts` の `LayoutSceneKey` は、
 * layout.ts が `SceneManager` に依存しないよう意図的に分離した、
 * `SceneKey` と同じ値域のコピーである。どちらかにシーンを追加・削除
 * したら他方も同期すること。同期を忘れると `TypesEqual` が `false` に
 * なり、`ExpectTrue` がコンパイルエラーにする (型のみで、実行時コード
 * は生成しない)。両型を import しているここが表明の置き場所になる。
 */
type TypesEqual<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false
type ExpectTrue<T extends true> = T
export type SceneKeySyncCheck = ExpectTrue<TypesEqual<SceneKey, LayoutSceneKey>>

/** 誌面 (world) 上の各シーンの絶対座標。「宇宙に浮かぶ別ページ」感を出す。 */
const SCENE_TRANSFORMS = {
  title: { x: 400, y: 325, scale: 1 },
  single: { x: 1500, y: 325, scale: 1 },
  battle: { x: 2700, y: 325, scale: 1 },
  result: { x: 2000, y: 1200, scale: 1 },
  options: { x: 400, y: 1200, scale: 1 },
  replay: { x: 3200, y: 1200, scale: 1 },
  // あそびかた (Issue #365): 既存ページと重ならず、ビュー
  // (800×650 / 420×740) が隣接ページへ届かない空き座標。
  howto: { x: 1500, y: 1200, scale: 1 },
} as const

async function bootstrap(): Promise<void> {
  const container = document.getElementById('root')
  if (!container) {
    throw new Error('Mount element #root not found in index.html')
  }

  const app = new Application()
  await app.init({
    width: VIEW_W,
    height: VIEW_H,
    background: UI_BG,
    antialias: true,
    resolution: window.devicePixelRatio,
    autoDensity: true,
  })
  container.appendChild(app.canvas)

  // 写実プレート (v2) をシーン生成前に読み込む。
  // ゲーム盤面プレート (Issue #111: 縦長 game-room.jpg / 横長
  // game-room-wide.jpg の水彩の実験室) はステージ最背面に全面 (cover)
  // で敷き、ゲーム画面共通の「場所」にする (真っ黒な虚空に浮かせない)。
  // 向きの切り替えは refreshLayout() が layoutMode で行う。タイトル画面
  // だけは専用プレート (title-room.jpg / title-room-wide.jpg) を
  // TitleScene 側で全面に持つ (Issue #112 / #111)。設定画面の背景は
  // 従来通り env-room.jpg を OptionsScene 側で持つ。
  await loadPlates()
  // エフェクトアートワーク (Issue #82: ヒビ/発光/泡/水滴) も装飾レイヤー。
  // 失敗した点は null のままで、利用側はその要素を描かないだけ。
  await loadEffectTextures()
  // ニキシー管スコア表示のアートワーク (Issue #109) も装飾レイヤー。
  // 失敗した点は null のままで、表示側は plain text へフォールバックする。
  await loadNixieTextures()
  // backdrop はゲーム盤面プレートのどちらか 1 点でも読み込めていれば
  // 作る (Issue #111)。getter は向き指定に対してもう一方の向きへ
  // フォールバックするため、ここでは初期向き (横長) で引けば十分で、
  // 実際に表示するテクスチャは refreshLayout() が毎回選び直す。
  const initialGameTex = getGameRoomTexture('landscape')
  let backdrop: Sprite | null = null
  if (initialGameTex) {
    backdrop = new Sprite(initialGameTex)
    backdrop.anchor.set(0.5)
    app.stage.addChild(backdrop)
  }
  // 月明かり (Issue #82 第2期、別プロジェクトから移植): 環境プレートの真上、
  // シーン (world) より下の背景レイヤー。全シーン共通の背景経路に
  // 1 つだけ置く。single / portrait / battle / result で見える
  // (title と options は各シーン自身の環境スプライトに隠れる。時計は
  // 動き続ける)。ビュー寸法は refreshLayout() が設定する。
  const moonlight = new MoonlightRays()
  app.stage.addChild(moonlight)
  // 現在のレイアウト状態 (Issue #75)。ビュー寸法はモードで変わる:
  // 横長は従来の 800×650、縦持ちシングルプレイ時のみ縦フレーム
  // (420×740) になる。実際の再配置は refreshLayout() が担い、
  // SceneManager 生成後に定義して初期実行する (下記)。

  // ---------------------------------------------------------------------
  // 入力 Manager (全シーン共有)
  // ---------------------------------------------------------------------
  const keyboard = new KeyboardManager()
  keyboard.attach(window)
  const touch = new TouchManager()
  if (app.canvas instanceof HTMLCanvasElement) {
    touch.attach(app.canvas)
  }

  // ---------------------------------------------------------------------
  // SoundManager (Issue #22)
  // ---------------------------------------------------------------------
  // - 1 個だけ生成し、各シーンに任意注入で渡す。
  // - 起動時に localStorage からミュート状態を復元。
  // - 初回 pointerdown / keydown で `unlock()` を呼ぶ (AudioContext を resume)。
  // - アセット未配置時は 404 警告のみで silent (落ちない)。
  const sound = new SoundManager()
  sound.loadPersisted()

  let unlocked = false
  const unlockOnce = (): void => {
    if (unlocked) return
    unlocked = true
    sound.unlock()
    // BGM はタイトルから流したいので、unlock 後に再試行ループから抜けるよう
    // 既に playBgm('bgm-title') を呼んでおく (下の bootstrap 末尾)。
    window.removeEventListener('pointerdown', unlockOnce)
    window.removeEventListener('keydown', unlockOnce)
    window.removeEventListener('touchstart', unlockOnce)
  }
  window.addEventListener('pointerdown', unlockOnce, { once: false })
  window.addEventListener('keydown', unlockOnce, { once: false })
  window.addEventListener('touchstart', unlockOnce, { once: false })

  // M キー (mute toggle) はシーン非依存で受ける。
  // 個別シーンの onCommand に並列して購読しても、Set ベースなので両方発火する。
  keyboard.onCommand(cmd => {
    if (cmd === 'mute') sound.toggleMute()
  })

  // ---------------------------------------------------------------------
  // SceneManager + シーン群
  // ---------------------------------------------------------------------
  const sceneManager = new SceneManager(VIEW_W, VIEW_H)
  app.stage.addChild(sceneManager.world)

  // 戻るボタンは canvas 左上に固定 (world ではなく stage 直下、Issue #134)。
  // world の外 (stage 直下) なのでシーンの誌面座標に影響されず、表示位置は
  // ビュー左上で固定する。表示するのはゲーム画面 (シングル / 対戦) のみで、
  // 可視切り替えは setActiveScene が行う (タイトル画面自身には出さない。
  // リザルトとリプレイには各シーン自身の「タイトルへ」(左上、BackButton
  // 扱い、Issue #235)、設定には「もどる」が既にあるため出さない)。
  // 右上の MuteButton オーバーレイは Issue #134 で撤去した (音の ON/OFF は
  // 設定画面のサウンド行と M キーが担う)。
  const backButton = new BackButton(() => exitGameToTitle())
  const backPos = backButtonPosition()
  backButton.x = backPos.x
  backButton.y = backPos.y
  backButton.visible = false
  app.stage.addChild(backButton)

  const rotation = new PuzzleRotation()

  let activeUnsub: (() => void) | null = null
  let resultScene: ResultScene | null = null
  /**
   * リザルトオーバーレイ (Issue #150)。決着時に土台のゲーム画面の
   * ページ上へ載せるコンテナで、暗転 (Graphics) + ResultScene を子に
   * 持つ。土台 (`resultBase`) は決着時点のアクティブシーンで決まる。
   * リザルト以外のシーンへ移るときに `dismissResultOverlay` で破棄する
   * ため、タイトル画面に盤面とリザルトが同時に漏れることはない。
   * 例外はリプレイ (Issue #343): リプレイへ移る間もオーバーレイは
   * 土台ページに保持し、リプレイから離脱すると同じ ResultScene へ
   * 戻る (結果の往復保持)。
   */
  let resultOverlay: Container | null = null
  let resultDim: Graphics | null = null
  let resultBase: ResultOverlayBase | null = null

  /**
   * 現在のラン設定 (Issue #108)。タイトル画面の選択段で決まり、
   * 開始・リスタートを通じて保持される。モードと難易度は直交する
   * 軸として別々に保持し、片方を変えても他方は変わらない。
   * 開始盤面 (`runPuzzle`) は開始時に難易度プールから 1 件選び、
   * リスタートでは同じ盤面を同じ設定で再構築する (R キーの意味を
   * 「同じランをやり直す」に保つ)。
   */
  let runSelection: RunSelection = { mode: 'timeAttack', difficulty: 'easy' }
  let runPuzzle: PuzzleDefinition | null = null

  /**
   * 現在の問題セッション (Issue #169)。リンク開始・問題取り込み・
   * シード開始でのみセットされ、通常開始 (beginRun) でクリアされる。
   * リスタートはこのセッションを同じ設定で再構築する。
   */
  let currentProblemSession: ProblemSession | null = null
  /** 直近の問題挑戦の結果 (対戦の結果表示で手数を出すため)。 */
  let lastProblemOutcome:
    | import('./types/Problem').ProblemAttemptOutcome
    | null = null
  /**
   * 開始待ちの問題ビルド (Issue #169)。問題開始は既存の開始経路
   * (startSingle / startBattle の内部) で消費する。開始経路の呼び出し
   * 元と遷移呼び出しの集合は静的ガード (Issue #146) が固定しているため、
   * 問題開始専用の遷移は足さず、ビルド済み state をここ経由で渡す。
   */
  let pendingProblemSingle: {
    build: ProblemBuild
    session: ProblemSession
  } | null = null
  let pendingProblemBattle: {
    p1: ProblemBuild
    p2: ProblemBuild
    session: ProblemSession
  } | null = null
  /**
   * 消費回数を計数する問題ソース一式 (Issue #372)。
   *
   * pieceSource / garbageRng は不透明なクロージャのため、レジューム保存
   * に必要な消費回数は差し込み側で計数ラッパを被せて保持する。計数は
   * 初期キュー生成の 2 回・回復スポーン・ensureFalling 経由の消費も含む
   * 全呼び出しが対象で、ラッパ経由でしかソースを渡さないことで漏れを
   * 防ぐ。リスタート再バインド (Issue #169 レビュー MUST-1) の保持も
   * 兼ねる。
   */
  interface TrackedProblemSources {
    pieceSource: () => GameState['nextBlocks'][number]
    garbageRng: () => number
    counts: { pieceCalls: number; garbageDraws: number }
  }

  /** 生ソースへ計数ラッパを被せる (初期消費回数は呼び出し側が合わせる)。 */
  function trackProblemSources(
    raw: {
      pieceSource: () => GameState['nextBlocks'][number]
      garbageRng: () => number
    },
    initial: { pieceCalls: number; garbageDraws: number }
  ): TrackedProblemSources {
    const counts = {
      pieceCalls: initial.pieceCalls,
      garbageDraws: initial.garbageDraws,
    }
    return {
      counts,
      pieceSource: () => {
        counts.pieceCalls += 1
        return raw.pieceSource()
      },
      garbageRng: () => {
        counts.garbageDraws += 1
        return raw.garbageRng()
      },
    }
  }

  /**
   * 復元した問題ラン用のソースを再構築する (Issue #372)。
   *
   * `createPieceSource` を復元 state の `clearsSinceSeven` に束ねて新規
   * 生成し、保存した消費回数だけ早送り (結果は破棄) してから計数
   * ラッパを被せる。`generatePiece` の RNG 消費回数は確率非依存
   * (形 1 回 + セルごとに 1 回) のため、早送りで列の位置は未中断ランと
   * 完全一致する。お邪魔 RNG も同じ方式。
   *
   * 制限: シードなし問題 (board + dealt のみ) の生成区間は Math.random
   * のため、早送り一致は原理的に不可能である。保存・復元自体は行い、
   * 盤面・手数・スコア・目標は正しく戻るが、生成区間の列は再現されない
   * (docs/rules.md / docs/architecture.md にも明記)。
   */
  function buildRestoredProblemSources(
    problem: ProblemDefinition,
    state: GameState,
    counts: { pieceCalls: number; garbageDraws: number }
  ): TrackedProblemSources {
    const raw = {
      pieceSource: createPieceSource(problem, {
        sevenProbabilityOf: () =>
          sevenProbabilityForClears(state.clearsSinceSeven ?? 0),
      }),
      garbageRng: createGarbageRng(problem.seed),
    }
    for (let i = 0; i < counts.pieceCalls; i++) raw.pieceSource()
    for (let i = 0; i < counts.garbageDraws; i++) raw.garbageRng()
    return trackProblemSources(raw, counts)
  }

  /**
   * 直近に構築した問題ビルドの決定的ソース一式 (リスタート再バインド用)。
   * 配布列だけでなくお邪魔 RNG も含む (Issue #169 レビュー MUST-1:
   * リスタートで盤面のライブソースを再構築した問題へ張り替えるため)。
   * Issue #372 以降は計数ラッパ付きで保持し、消費回数がレジューム保存の
   * 正本になる。
   */
  let latestProblemSources: TrackedProblemSources | null = null
  let latestBattleSources: {
    p1: TrackedProblemSources
    p2: TrackedProblemSources
  } | null = null
  /**
   * 現在のシングル / 対戦問題ランの問題定義 (Issue #372)。
   * リスタート再構築とレジューム復元で、開始経路 (pendingProblem*) を
   * 経由しない場合にも同じ問題を指せるように保持する。
   */
  let singleProblemDef: ProblemDefinition | null = null
  let battleProblemDef: ProblemDefinition | null = null
  /** 問題パネル (Issue #169 の DOM オーバーレイ)。 */
  let problemPanel: ProblemPanel | null = null

  /**
   * 問題パネルの表示モードを現在のシーンとタイトル画面の段へ
   * 同期する (Issue #169 / #187)。
   *
   * 問題開始フォームは、タイトル画面の問題段が開いているときだけ
   * 出す (メイン段・選択段では出さない)。問題プレイ中はシード表示、
   * それ以外は非表示。判定そのものは純粋関数 `problemPanelModeFor`
   * (lib/problemPanel) に委ね、ここでは現在の状態を渡して適用するだけ。
   */
  function syncProblemPanelMode(): void {
    if (problemPanel === null) return
    problemPanel.setMode(
      problemPanelModeFor(
        activeSceneKey,
        titleScene.getStage(),
        currentProblemSession !== null,
        titleScene.getProblemPhase()
      )
    )
  }

  /** 問題挑戦の棋譜互換レコードを組み立てて保持・記録する (Issue #169)。 */
  function recordProblemKifu(
    _kind: 'single' | 'battle',
    moves: import('./types/Problem').ProblemMove[],
    outcome: import('./types/Problem').ProblemAttemptOutcome
  ): void {
    if (currentProblemSession === null) return
    const kifu = makeProblemKifu(currentProblemSession.problem, moves, outcome)
    // 記録の正本は棋譜テキスト。現時点ではコンソールへ残し、#168 の
    // エクスポート UI 着地時にこの組み立てをそのまま使う。
    console.info('[amanuma] problem kifu:', serializeProblemKifu(kifu))
  }

  /**
   * 開始した問題の解あり検証 (Issue #175)。
   *
   * 検証記録を持たない問題は、開始をブロックせず裏でソルバーを
   * 1 回だけ走らせる。解が見つかればセッションの問題へ検証記録
   * (模範解答つき) を差し替え、パネルの「解あり検証済み」表示を
   * 更新する。見つからなければ未検証のまま何もしない
   * (解なしとは決して表示しない)。
   */
  /** 検証が進行中の問題 (同一オブジェクトへの並行起動を防ぐ)。 */
  const problemsVerifying = new Set<ProblemDefinition>()

  function verifyStartedProblem(problem: ProblemDefinition): void {
    if (problem.verification !== undefined) return
    // 同じ問題オブジェクトの検証が既に走っていれば並行起動しない。
    if (problemsVerifying.has(problem)) return
    problemsVerifying.add(problem)
    void verifyProblem(problem)
      .then(result => {
        if (result.status !== 'verified') return
        // 検証中に別セッションへ移っていたら差し替えない。
        if (currentProblemSession?.problem !== problem) return
        currentProblemSession.problem = result.problem
        console.info(
          '[amanuma] problem verified solvable (Issue #175):',
          result.problem.id,
          `${result.kifu.moves.length} moves`
        )
        problemPanel?.refresh()
      })
      .catch(() => {
        // 検証の失敗は静かに未検証のままにする (解なしとは表示しない)。
      })
      .finally(() => {
        problemsVerifying.delete(problem)
      })
  }

  /** 通常開始では問題セッションを持ち越さない (Issue #169)。 */
  function clearProblemSession(): void {
    currentProblemSession = null
    lastProblemOutcome = null
    latestProblemSources = null
    latestBattleSources = null
    singleProblemDef = null
    battleProblemDef = null
    gameScene.setProblemGoal(null)
    gameScene.setSeededSources({})
    gameScene.setRestartSourcesProvider(null)
    battleScene.setProblemGoal(null)
    battleScene.setGarbageEnabled(true)
    battleScene.setSeededSources({}, {})
    battleScene.setRestartSourcesProvider(null)
  }

  /**
   * このセッションの「つづきから」候補 (Issue #133 / #372)。起動時に
   * 復元候補 (URL `?state=` / localStorage レジュームスロット) があれば
   * 捕捉して保持するが、自動では開始しない。タイトル画面で
   * 「つづきから」が明示的に選ばれたときだけ候補の kind ごとに再開し、
   * 消費したら null に戻す (再開後の state はゲーム側で生き続けるため、
   * 同じオブジェクトを二重に差し出さない)。候補はモード表示を持たず、
   * 行は従来通り「つづきから」のみ (Issue #372)。
   */
  let pendingContinue: ResumeSave | null = null

  /** レジュームスロットを消去し、候補も落とす (Issue #372)。 */
  function clearResumeSlot(): void {
    clearResume()
    if (pendingContinue !== null) {
      pendingContinue = null
      titleScene.setContinueAvailable(false)
    }
  }

  /**
   * 現在のラン (お題 + ラン設定) から GameState を作る。
   * 失敗時は空盤面にフォールバック (呼び出し側)。
   * 最初の fallingBlock 未設定なら Next ベースで補充する。
   */
  function buildStateFromCurrentPuzzle(): ReturnType<
    typeof buildGameStateFromPuzzle
  > {
    return buildGameStateFromPuzzle(runPuzzle ?? rotation.current(), {
      mode: runSelection.mode,
      difficulty: runSelection.difficulty,
    })
  }

  /** タイトルで開始が確定したときのラン設定と開始盤面を確定する。 */
  function beginRun(kind: 'single' | 'battle', selection: RunSelection): void {
    // 新規ラン開始では旧レジュームスロットを消去する (Issue #372)。
    // 再開経由の startSingle / startBattle 自体では消去しない。
    clearResumeSlot()
    clearProblemSession()
    runSelection = { ...selection }
    runPuzzle = chooseStartingPuzzle(
      listPuzzles(),
      selection.difficulty,
      kind === 'battle',
      Math.random
    )
    if (kind === 'single') startSingle()
    else startBattle()
  }
  /**
   * fallingBlock 未設定の state に Next ベースで 1 個補充する (破壊的)。
   * 既に fallingBlock があればそのまま返す (= 復元時の中断局面を保つ)。
   *
   * should#3 / immutable 規約の例外: ここで破壊的 mutate しても安全。引数の state は
   * `buildGameStateFromPuzzle` か `deserializeGameState` が新規生成した別オブジェクトで、
   * 復元経路 (deserialize) でも往復ごとに参照非共有な fresh オブジェクトが渡るため、
   * 外部の共有 state を書き換える恐れがない (GameState.ts の immutable 規約に抵触しない)。
   */
  function ensureFalling(
    state: GameState,
    pieceSource?: () => GameState['nextBlocks'][number]
  ): GameState {
    // スポーン処理は src/game/spawn.ts に一本化 (Issue #68)。
    // スポーンは空中へ常に行うため、初期化・復元時も無条件に補充できる
    // (Issue #71 でスポーン不能の概念自体を廃止し、水面ルールに一本化)。
    // Issue #169: 問題プレイでは決定的なピースソースで補充する。
    spawnNextBlock(state, Math.random, pieceSource)
    return state
  }
  function ensureFallingState(): ReturnType<typeof createInitialGameState> {
    const r = buildStateFromCurrentPuzzle()
    const state = r.ok ? r.state : createInitialGameState()
    if (!r.ok) console.error('[amanuma] failed to load puzzle:', r.error)
    return ensureFalling(state)
  }

  // --- Title ---
  const titleScene = new TitleScene(
    action => onTitleAction(action),
    sound,
    (kind, selection) => beginRun(kind, selection),
    () => resumePendingContinue(),
    // 段が変わったら問題パネルの表示を同期する (Issue #187)。
    () => syncProblemPanelMode()
  )
  // SceneManager 座標系: title は (400, 325) に置く。
  titleScene.x = SCENE_TRANSFORMS.title.x
  titleScene.y = SCENE_TRANSFORMS.title.y
  sceneManager.world.addChild(titleScene)

  // --- Single (GameScene, 統合モード: app=null) ---
  const gameScene = new GameScene(null, sound)
  // 1 手境界ごとのレジューム保存 (Issue #372)。全モード共通の persist
  // 入口へ配線する (対戦は BattleScene の callbacks.onMoveBoundary)。
  gameScene.onMoveBoundary = () => {
    persistCurrentRun()
  }
  // SceneManager の world に直接 PlayerBoard を入れる。
  // PlayerBoard 内部は盤面左上が (0,0)。center に置きたいので、シーン位置から
  // 盤面幅/高さの半分だけ左上にオフセットする (initWithState 後に再計算する)。
  sceneManager.world.addChild(gameScene.board)

  gameScene.onGameOver = (): void => {
    const state = gameScene.getState()
    // ハイスコア (Issue #45): 記録対象はシングルのスコアアタックの
    // ゲームオーバーのみ。ガードが 2 重なのは、問題ランがこの経路へ
    // 流れうるためである: 問題のトップアウトは PlayerBoard の
    // finishRunIfDecided が問題評価で成否を確定できない場合
    // (make777 / clearTargets で未達成のまま水面ルールに触れた場合)
    // は onProblemEnd ではなく水面ルールの onGameOver で終わる
    // (startChainSequence の水面判定)。そのためモード判定
    // (state.mode は問題ランでも session.mode を引き継ぐ) だけでは
    // 問題ランを排除できず、問題セッションの有無
    // (currentProblemSession) と盤面の問題目標
    // (board.getProblemGoal) の両方で塞ぐ。タイムアタックの完了は
    // onTimeAttackComplete、対戦は BattleScene 側の経路であり、
    // どちらもここへは来ない。
    const bestUpdated =
      state !== null &&
      currentProblemSession === null &&
      gameScene.board.getProblemGoal() === null &&
      gameModeOf(state) === 'scoreAttack'
        ? recordHighScore(state.score)
        : false
    // 棋譜 (Issue #168): 結果確定のこの時点で記録を確定させる。
    const kifu = gameScene.finishKifu()
    // 手数は PlayerBoard の単一の真実 (getMovesUsed) から取る。
    // 情報ブロック (Issue #228): 全種別で TIME / SCORE / MOVES を
    // 統一レイアウト・ニキシー表示で出すため、3 項目を構造化して渡す
    // (旧来の「主表示は時間かスコアか」の出し分けとスラッシュ複合行
    // は廃止)。
    showResult({
      kind: 'gameover',
      info: {
        players: [
          {
            elapsedMs: state?.elapsedMs ?? null,
            score: state?.score ?? null,
            moves: gameScene.board.getMovesUsed(),
          },
        ],
      },
      kifu,
      bestUpdated,
    })
  }
  gameScene.onTimeAttackComplete = (): void => {
    const state = gameScene.getState()
    showResult({
      kind: 'timeAttack',
      info: {
        players: [
          {
            elapsedMs: state?.elapsedMs ?? 0,
            score: state?.score ?? null,
            moves: gameScene.board.getMovesUsed(),
          },
        ],
      },
      kifu: gameScene.finishKifu(),
    })
  }
  // 問題挑戦の終了 (Issue #169): 手数が第一の指標。棋譜互換レコードも
  // ここで組み立てて保持する (Issue #168 方向)。
  gameScene.onProblemEnd = (outcome): void => {
    recordProblemKifu('single', gameScene.board.getLockedMoves(), outcome)
    showResult({
      kind: outcome.success ? 'timeAttack' : 'gameover',
      info: {
        players: [
          {
            elapsedMs: gameScene.getState()?.elapsedMs ?? null,
            score: outcome.score,
            moves: outcome.movesUsed,
          },
        ],
      },
      // 問題ゲームも 1 回のゲームとして棋譜 (#168) を確定する: 問題の
      // 成否で status は終端 ('cleared' / 'gameover') に確定済みのため、
      // 通常の終了と同じく finishKifu で記録を閉じる (閉じないと記録が
      // 次の開始まで未確定のまま残る)。
      kifu: gameScene.finishKifu(),
    })
  }

  /**
   * 対戦リザルトの情報ブロック (Issue #228)。両プレイヤーの
   * TIME / SCORE / MOVES を同じ構造で渡し、ResultScene が左右対称の
   * ブロックとして出す。問題由来の決着では、決着側の手数 / スコアは
   * 確定時点の outcome で上書きする (盤面側の現在値より優先、
   * Issue #200 レビュー M1 の方針を情報ブロックへ引き継ぐ)。
   */
  function battleResultInfo(
    problemOutcome: import('./types/Problem').ProblemAttemptOutcome | null,
    winnerIndex: 0 | 1
  ): { players: ResultInfoEntry[] } {
    const players: ResultInfoEntry[] = ([0, 1] as const).map(i => {
      const board = i === 0 ? battleScene.p1 : battleScene.p2
      const st = board.getState()
      return {
        elapsedMs: st?.elapsedMs ?? null,
        score: st?.score ?? null,
        moves: board.getMovesUsed(),
      }
    })
    if (problemOutcome !== null) {
      players[winnerIndex] = {
        elapsedMs: players[winnerIndex].elapsedMs,
        score: problemOutcome.score,
        moves: problemOutcome.movesUsed,
      }
    }
    return { players }
  }

  // --- Battle ---
  const battleScene = new BattleScene(
    {
      // トップアウト決着でも、タイムアタック対戦では勝者の経過時間を
      // 表示する (docs/rules.md)。勝者側の state でモードを判定する。
      onP1Win: outcome => {
        const state = battleScene.p1.getState()
        const kifu = battleScene.finishKifu(0, 'win')
        // 問題由来の決着では BattleScene が確定時点の outcome を
        // 運んでくる (Issue #200 レビュー M1)。それがあれば共有の
        // lastProblemOutcome より優先する (遅延中に相手側の結果で
        // 上書きされていても、決着側の手数 / スコアを表示する)。
        const problemOutcome = outcome ?? lastProblemOutcome
        void state
        showResult({
          kind: 'win',
          info: battleResultInfo(problemOutcome, 0),
          kifu,
        })
      },
      onP2Win: outcome => {
        const state = battleScene.p2.getState()
        const kifu = battleScene.finishKifu(1, 'win')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        void state
        showResult({
          kind: 'lose',
          info: battleResultInfo(problemOutcome, 1),
          kifu,
        })
      },
      // 棋譜の遅延確定 (Issue #168 レビュー #3): 決着時に連鎖中だった
      // 盤面があると finishKifu は null を返し、静定後にここへ届く。
      // 表示中のリザルトへリプレイ再生行を後付けする。
      onKifuRecord: record => {
        if (resultScene && !resultScene.destroyed) {
          resultScene.setKifuActions(resultKifuActionsFor(record))
        }
      },
      // 1 手境界ごとのレジューム保存 (Issue #372)。両盤面どちらの
      // スポーンでも、全モード共通の persist 入口が両盤面分を保存する。
      onMoveBoundary: () => {
        persistCurrentRun()
      },
      // タイムアタック対戦 (Issue #148): 情報ブロックには両者の
      // TIME / SCORE / MOVES が統一レイアウトで出る (Issue #228)。
      // 問題対戦の成功も BattleScene.handleProblemEnd 経由でここへ届く
      // (Issue #169): その場合は決着側 outcome の手数 / スコアを
      // 情報ブロックへ優先反映する (棋譜はどちらの分岐でも
      // finishKifu で確定する)。
      onP1TimeAttackWin: outcome => {
        const kifu = battleScene.finishKifu(0, 'timeAttack')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        showResult({
          kind: 'win',
          info: battleResultInfo(problemOutcome, 0),
          kifu,
        })
      },
      onP2TimeAttackWin: outcome => {
        const kifu = battleScene.finishKifu(1, 'timeAttack')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        showResult({
          kind: 'lose',
          info: battleResultInfo(problemOutcome, 1),
          kifu,
        })
      },
      // 問題対戦の終了 (Issue #169): 勝敗は BattleScene 側の先着確定が
      // 担い、ここでは棋譜記録だけを行う (結果表示は勝敗コールバック側)。
      onProblemEnd: (side, outcome) => {
        recordProblemKifu(
          'battle',
          (side === 'p1' ? battleScene.p1 : battleScene.p2).getLockedMoves(),
          outcome
        )
        lastProblemOutcome = outcome
      },
    },
    sound
  )
  battleScene.x = SCENE_TRANSFORMS.battle.x
  battleScene.y = SCENE_TRANSFORMS.battle.y
  sceneManager.world.addChild(battleScene)

  // --- Options (Issue #85) ---
  const optionsScene = new OptionsScene({
    soundManager: sound,
    onBack: () => {
      setActiveScene('title')
      void sceneManager.navigateTo('title')
    },
  })
  optionsScene.x = SCENE_TRANSFORMS.options.x
  optionsScene.y = SCENE_TRANSFORMS.options.y
  sceneManager.world.addChild(optionsScene)

  // --- HowTo (Issue #365、あそびかた画面) ---
  const howtoScene = new HowToScene({
    soundManager: sound,
    onBack: () => {
      setActiveScene('title')
      void sceneManager.navigateTo('title')
    },
  })
  howtoScene.x = SCENE_TRANSFORMS.howto.x
  howtoScene.y = SCENE_TRANSFORMS.howto.y
  sceneManager.world.addChild(howtoScene)

  // --- Replay (Issue #168, 棋譜再生) ---
  // ハイライトクリップの GIF レコーダ (Issue #346): フレームは
  // Pixi の extract で取り出す (WebGL canvas の drawImage は
  // preserveDrawingBuffer なしでは空になるため、app の canvas を
  // 直接読まない)。extract の戻り (ICanvas) が HTMLCanvasElement
  // でない環境ではキャプチャ失敗として null を返す。
  // 切り出し範囲は画面に見えているビュー領域ちょうどに制限する:
  // frame を渡さないと stage のローカル境界全体 (誌面上の全シーンを
  // 含む) が切り出され、全ページのタイル状コラージュになるため、
  // renderer の screen を stage の worldTransform の逆変換で stage
  // ローカル座標へ写した矩形を frame に渡す (visibleFrame.ts)。
  // stage の変換は refreshLayout が一様スケールだけを設定するので、
  // この矩形は実質 (0, 0, viewW, viewH) になる。
  const clipRecorder = new GifClipRecorder({
    captureFrame: () => {
      try {
        const { screen } = app.renderer
        const frame = visibleFrameInStageSpace(
          screen.width,
          screen.height,
          app.stage.worldTransform
        )
        const canvas = app.renderer.extract.canvas({
          target: app.stage,
          frame,
        })
        return canvas instanceof HTMLCanvasElement ? canvas : null
      } catch {
        return null
      }
    },
  })
  // 動画録画 (Issue #345、Issue #352 で自動エンコード化): canvas の
  // 映像 + SoundManager の SE タップ (効果音のみ、BGM は接続しない)
  // を MediaRecorder で録る。リプレイを開くとエンコードが自動で
  // 始まり、完了した Blob は即ダウンロードせず ReplayScene が
  // 保持する (ready 状態)。ready の動画行は、共有できる環境では
  // Web Share API のファイル共有 (NavigatorVideoShare)、できない
  // 環境ではダウンロードが導線になる。未対応環境では ReplayScene
  // 側が動画行自体を出さない。
  const replayVideoRecorder = new ReplayVideoRecorder({
    getCanvas: () =>
      app.canvas instanceof HTMLCanvasElement ? app.canvas : null,
    getAudioStream: () => sound.beginSeRecording(),
    releaseAudioStream: () => sound.endSeRecording(),
    // 完了した Blob はシーンへ渡して保持させる (Issue #352)。
    // 世代番号も同伴させ、シーン側の世代ガード (現在の録画
    // セッションからの完了だけを受け入れる) に使う。
    // replayScene はこの直後に生成されるため、完了 callback が
    // 実際に呼ばれる時点 (録画停止の完了時) には代入済みである。
    onComplete: (blob, filename, sessionId) =>
      replayScene.acceptEncodedVideo(blob, filename, sessionId),
    // エラーのログはここ (生成側の配線) が担う。シーン側の後始末
    // (受け入れ世代の無効化と idle 復帰、Issue #352 レビュー S1)
    // は、レコーダのエラー購読 (onRecordingError) 経由で
    // ReplayScene 自身が購読して行う。
    onError: error =>
      console.error('[amanuma] replay video recording failed:', error),
  })
  const replayScene = new ReplayScene({
    // 離脱先はタイトルではなく、この対局の結果画面 (Issue #343)。
    onExit: () => exitReplayToResult(),
    // リプレイ再生 SE (Issue #345): 共有 SoundManager を渡す。
    soundManager: sound,
    videoRecorder: replayVideoRecorder,
    // 完成動画の共有 (主導線) とダウンロード (フォールバック、
    // Issue #352)。ダウンロードは棋譜と同じアンカー方式の Blob 版。
    videoShare: new NavigatorVideoShare(),
    onDownloadVideo: (blob, filename) => downloadBlobFile(filename, blob),
    clipRecorder,
  })
  replayScene.x = SCENE_TRANSFORMS.replay.x
  replayScene.y = SCENE_TRANSFORMS.replay.y
  sceneManager.world.addChild(replayScene)

  // ---------------------------------------------------------------------
  // レイアウト再計算 (Issue #75 / #85)
  // ---------------------------------------------------------------------
  // ビュー寸法は「ウィンドウが縦長」かつ「portrait レイアウトを持つ
  // シーン (シングル / タイトル / 設定 / リザルト) がアクティブ」の
  // ときだけ縦フレーム (portrait) になり、それ以外 (対戦、および
  // 横長ウィンドウ) は従来の横長ビューのまま。対戦の縦レイアウトは
  // 対象外で、縦長ウィンドウでも横長表示 (レターボックス) を維持する。
  // タイトル / 設定の内部配置はシーンごとに独立に決まるため、
  // refreshLayout のたびに各シーン自身のゲーティングで再適用する。
  // 再計算は配置の再計算のみで、GameState には一切触らないため、
  // リサイズ / 回転の途中でゲーム状態は壊れない。
  let layoutMode: LayoutMode = 'landscape'
  let viewW = VIEW_W
  let viewH = VIEW_H
  let activeSceneKey: SceneKey = 'title'

  /** シングル盤面を現在のレイアウトで single ページ内に再配置する。 */
  function placeSingleBoard(): void {
    const { width: bw, height: bh } = gameScene.board.getBoardSize()
    if (bw === 0 || bh === 0) return
    const layout = singleLayout(layoutMode, bw, bh)
    gameScene.board.x = SCENE_TRANSFORMS.single.x - viewW / 2 + layout.boardX
    gameScene.board.y = SCENE_TRANSFORMS.single.y - viewH / 2 + layout.boardY
    // スコア表示 (Issue #83): 盤面の子なので、再配置のたびにビュー右上に
    // 来るよう盤面ローカル座標を引き直す。スケール上限は現在の
    // レイアウトモードで決める (Issue #317: 縦長シングルだけ 0.85、
    // スポーン空域との非重なりのため。横長は 1)。
    gameScene.layoutScoreDisplay(
      viewW,
      layout.boardX,
      layout.boardY,
      singleNixieScaleMaxForMode(layoutMode)
    )
    // 一時停止オーバーレイ (Issue #43): 盤面の子としてビュー全体を
    // 覆うため、再配置のたびにビュー中心へ引き直す。
    gameScene.layoutPauseOverlay(layoutMode, layout.boardX, layout.boardY)
    // 屈折 (Issue #79): リサイズ毎に盤面のビュー原点を配線し直す。
    gameScene.board.setBackdropContext({
      boardViewX: layout.boardX,
      boardViewY: layout.boardY,
      viewW,
      viewH,
    })
  }

  /** ウィンドウ寸法とアクティブシーンからビュー寸法と配置を再計算する。 */
  function refreshLayout(): void {
    // リザルト表示中はビューも土台のゲーム画面のままなので、レイアウト
    // モードは土台シーン基準で判定する (Issue #150、純粋関数は
    // resultOverlay.ts)。特に縦長ウィンドウの対戦は横長ビューのまま
    // でなければ両盤面が収まらない。
    layoutMode = layoutModeForScene(
      window.innerWidth,
      window.innerHeight,
      layoutSceneKeyForResult(activeSceneKey, resultBase) as LayoutSceneKey
    )
    // 問題パネルのゲームモードの向き別サイズ (Issue #252) は CSS の
    // @media (orientation) ではなくゲームのレイアウトモードで決める
    // (レビュー S1: 正方形ウィンドウや縦長ウィンドウでの対戦では
    // ウィンドウの向きとゲームの向きが食い違う)。refreshLayout は
    // リサイズと全シーン遷移 (setActiveScene 末尾) の両方から呼ばれる
    // ため、ここで同期すればパネル側のクラスが古くならない。
    // パネル未生成 (初回 refreshLayout) の間は problemPanel が null。
    problemPanel?.setViewOrientation(layoutMode)
    const size = viewSizeForMode(layoutMode)
    viewW = size.width
    viewH = size.height

    const viewAspect = viewW / viewH
    const windowAspect = window.innerWidth / window.innerHeight
    const displayH =
      windowAspect > viewAspect
        ? Math.floor(window.innerHeight)
        : Math.floor(window.innerWidth / viewAspect)
    const displayW = Math.floor(displayH * viewAspect)
    app.renderer.resize(displayW, displayH)
    app.stage.scale.set(displayW / viewW)
    app.canvas.style.width = `${displayW}px`
    app.canvas.style.height = `${displayH}px`

    sceneManager.setViewport(viewW, viewH)
    moonlight.setViewSize(viewW, viewH)

    if (backdrop) {
      // ゲーム盤面プレートはレイアウトモード (ビューの向き) で切り替える
      // (Issue #111)。シングル縦長では縦長プレート、シングル横長と対戦
      // (常時横長ビュー) では横長プレートになる。指定向きが読み込めて
      // いない場合は getter がもう一方の向きを返すため、cover の寸法は
      // 実際に選ばれたテクスチャから取る。
      const gameTex = getGameRoomTexture(layoutMode)
      if (gameTex) {
        if (backdrop.texture !== gameTex) backdrop.texture = gameTex
        const coverScale = Math.max(
          viewW / gameTex.width,
          viewH / gameTex.height
        )
        backdrop.scale.set(coverScale)
        backdrop.x = viewW / 2
        backdrop.y = viewH / 2
      }
    }
    placeSingleBoard()
    // 対戦メーターの縦長補正 (Issue #314): 対戦ビューは常時 800×650 の
    // 横長なので、そのステージスケールはアクティブシーンのビュー寸法
    // ではなく min(winW / VIEW_W, winH / VIEW_H) で決まる。縦長
    // ウィンドウかどうかもウィンドウ寸法そのもので判定する
    // (layoutMode はシングル等の portrait 判定と混ざるため使わない)。
    battleScene.applyMeterScales(
      Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H),
      layoutModeForWindow(window.innerWidth, window.innerHeight) === 'portrait'
    )
    // タイトル / 設定はシーンごとに独立にレイアウトが決まる (Issue #85):
    // アクティブでない間も自シーンのゲーティングで決まるビュー寸法で
    // 配置し直しておくことで、遷移した瞬間に正しい構図で表示される。
    // Issue #99 でモード渡しから寸法渡し (全面表示＋オーバーレイ単一
    // 機構) へ移行した: ゲーティング (layoutModeForScene) で自シーンの
    // モードを求め、そのモードのビュー寸法を applyLayout へ渡す。
    const titleViewSize = viewSizeForMode(
      layoutModeForScene(window.innerWidth, window.innerHeight, 'title')
    )
    titleScene.applyLayout(titleViewSize.width, titleViewSize.height)
    const optionsViewSize = viewSizeForMode(
      layoutModeForScene(window.innerWidth, window.innerHeight, 'options')
    )
    optionsScene.applyLayout(optionsViewSize.width, optionsViewSize.height)
    // あそびかたも同じ流儀 (Issue #365): 自シーンのゲーティングで
    // 決まるビュー寸法で配置し直す。
    const howtoViewSize = viewSizeForMode(
      layoutModeForScene(window.innerWidth, window.innerHeight, 'howto')
    )
    howtoScene.applyLayout(howtoViewSize.width, howtoViewSize.height)
    // リザルトも再配置する (Issue #97 / #150)。ResultScene は
    // showResult のたびに作り直されるため、存在するときだけ適用する。
    // モードは土台シーン基準の layoutMode をそのまま使う: 土台が
    // シングルなら従来のリザルト判定 (portrait 対象) と一致し、土台が
    // 対戦なら横長ビューの構図で両盤面の上に重なる。
    resultScene?.applyLayout(layoutMode)
    layoutResultOverlay()
  }

  /**
   * リザルトオーバーレイを土台シーンのページ位置へ置き、暗転を現在の
   * ビュー寸法で描き直す (Issue #150)。
   *
   * オーバーレイは誌面上の土台ページ中心に置かれる (カメラはゲーム
   * 画面に留まったままなので、ページ中心 = ビュー中心になる)。暗転は
   * ビュー全体を覆う矩形で、リサイズのたびに描き直す。色は DESIGN.md
   * の bg トークン (UI_BG、純黒ではない) を薄く敷く (§6 Overlays)。
   */
  function layoutResultOverlay(): void {
    if (resultOverlay === null || resultBase === null) return
    const transform = SCENE_TRANSFORMS[resultBase]
    resultOverlay.x = transform.x
    resultOverlay.y = transform.y
    if (resultDim !== null) {
      resultDim.clear()
      resultDim
        .rect(-viewW / 2, -viewH / 2, viewW, viewH)
        .fill({ color: UI_BG, alpha: RESULT_OVERLAY_DIM_ALPHA })
    }
  }

  /**
   * リザルトオーバーレイを破棄する (Issue #150)。
   *
   * ResultScene はオーバーレイコンテナの子なので、コンテナごと
   * 破棄すれば暗転と一緒に片付く。リザルト以外のシーンへの遷移
   * (setActiveScene、ただしリプレイへの遷移は Issue #343 の往復
   * 保持のため除く) と、次の showResult の冒頭で呼ぶ。オーバーレイが
   * 無いときは何もしない。
   */
  function dismissResultOverlay(): void {
    if (resultOverlay !== null && !resultOverlay.destroyed) {
      resultOverlay.destroy({ children: true })
    }
    resultOverlay = null
    resultDim = null
    resultScene = null
    resultBase = null
  }
  refreshLayout()
  window.addEventListener('resize', refreshLayout)

  // SceneManager に登録。
  sceneManager.registerScene('title', SCENE_TRANSFORMS.title)
  sceneManager.registerScene('single', SCENE_TRANSFORMS.single)
  sceneManager.registerScene('battle', SCENE_TRANSFORMS.battle)
  sceneManager.registerScene('result', SCENE_TRANSFORMS.result)
  sceneManager.registerScene('options', SCENE_TRANSFORMS.options)
  sceneManager.registerScene('replay', SCENE_TRANSFORMS.replay)
  sceneManager.registerScene('howto', SCENE_TRANSFORMS.howto)
  // 初期カメラは title にスナップ。
  void sceneManager.navigateTo('title')
  setActiveScene('title')

  // 1 個の Ticker で全部を回す。
  app.ticker.add(ticker => {
    // titleScene はタイトル画面が非アクティブでも毎フレーム更新する
    // (意図的, Issue #64 question#1): hover 下線のフェードを画面外でも
    // 進め続け、タイトルへ戻った瞬間に動きがリセットされて見えない
    // ようにするため。止めないこと。
    titleScene.update(ticker.deltaMS)
    gameScene.update(ticker)
    battleScene.update(ticker)
    // 棋譜リプレイ (Issue #168): アクティブな間だけ自動送りを進める。
    if (activeSceneKey === 'replay') replayScene.update(ticker.deltaMS)
    // リザルト (Issue #197): オーバーレイが存在する間だけ、入力猶予
    // 期間の終了を監視させ、猶予明けにボタンが通常表示へ戻るようにする。
    if (resultScene && !resultScene.destroyed) resultScene.update()
    // 月明かりはシーン・ゲーム状態と無関係に自律で進める (背景演出)。
    moonlight.update(ticker.deltaMS)
  })

  // --------------------------------------------------------------------
  // 起動プラン + 自動セーブ (Issue #56 / #133)
  // --------------------------------------------------------------------
  // Issue #133: 起動・リロードは復元候補の有無にかかわらず必ずタイトル
  // 画面に着地する (上の title スナップのまま)。URL クエリ `?state=` /
  // localStorage セーブの復元候補は自動開始せず、このセッションの
  // 「つづきから」候補として捕捉し、タイトル画面で明示的に選ばれた
  // ときだけ再開する。候補が無効 / 不在 / 終端状態なら候補自体が無く、
  // 「つづきから」行は表示されない。
  const bootPlan = resolveBootPlan()
  pendingContinue = bootPlan.pendingContinue
  titleScene.setContinueAvailable(pendingContinue !== null)
  // should#2 / question#5 (Issue #56 の rationale を #133 でも維持):
  // URL `?state=` 由来の候補を捕捉したら、その param だけ除去して以降は
  // localStorage を正本にする。これをしないと共有 URL が毎リロード
  // 優先され続け、その間の localStorage 進捗を握り潰してしまう。
  // #133 で変わるのは「捕捉 = 自動開始」ではなく「捕捉 = つづきから候補」
  // という点だけであり、param 除去の扱いは従来通り。
  if (bootPlan.continueFromUrl) stripStateQueryParam()

  // --------------------------------------------------------------------
  // 問題パネルとリンク開始 (Issue #169、入口は Issue #187 で問題段へ)
  // --------------------------------------------------------------------
  // パネルはタイトル画面の問題段での問題開始 (単一エディタ、
  // Issue #267) と、プレイ中のシード表示・コピー、共有リンクの
  // コピーを担う最小 UI (DOM)。起動直後はタイトルのメイン段なので
  // エディタは出さない。開始は全て URL 開始と同じ startProblem +
  // verifyStartedProblem の経路を通る (並行する開始経路は作らない)。
  problemPanel = initProblemPanel({
    // フォーム入場時の battle 初期化用 (Issue #223 / #267)。
    getProblemPlayers: () => titleScene.getProblemPlayers(),
    onStartProblem: problem => {
      startProblem(sessionFromProblem(problem))
      verifyStartedProblem(problem)
    },
    // 共有リンクで完全に表現できる (純シード) 問題のときだけリンクを
    // 作る (Issue #169 レビュー SHOULD-5)。盤面 / 明示配布列つきの
    // 問題はリンク化できないため null を返し、パネル側もボタンを隠す。
    getShareUrl: () =>
      currentProblemSession !== null &&
      isShareableProblemSession(currentProblemSession)
        ? buildProblemUrl(window.location.href, currentProblemSession)
        : null,
    getSeed: () =>
      currentProblemSession?.problem.seed ??
      gameScene.getState()?.seed ??
      battleScene.p1.getState()?.seed ??
      null,
    // 解あり検証済み (Issue #175) の問題だけマーカーを出す。
    // 未検証は null (無表示) で、「解なし」の表示は存在しない。
    getVerificationLabel: () =>
      currentProblemSession?.problem.verification !== undefined
        ? t('verifiedLabel')
        : null,
    // 現在の問題の目標表示 (Issue #200)。目標種別から辞書キーへの
    // 対応は純粋関数 problemGoalLabelKey が決め、文言は辞書から
    // 現在の言語で引く (パネルは言語変更時に apply() でハンドラを
    // 読み直すため、目標表示も言語設定に追随する)。セッションが
    // 無ければ無表示。
    getGoalLabel: () => {
      const label = problemGoalLabelKey(
        currentProblemSession?.problem.goal ?? null
      )
      return label === null ? null : t(label.key, label.params)
    },
  })
  syncProblemPanelMode()

  // リンク開始 (Issue #169): 問題パラメータがある URL はタイトル画面を
  // 経由せず、そのまま問題を開始する (セッションはパラメータが完全に
  // 決める)。パラメータが無い通常起動は Issue #133 通りタイトル着地で、
  // 本ブロックは何もしない。不正なリンクは開始せずタイトルに留まる。
  const problemLink =
    typeof window !== 'undefined' && window.location
      ? parseProblemFromSearch(window.location.search)
      : null
  if (problemLink !== null) {
    if (problemLink.ok) {
      stripProblemQueryParams()
      startProblem(problemLink.session)
      verifyStartedProblem(problemLink.session.problem)
    } else {
      console.error('[amanuma] invalid problem link:', problemLink.error)
    }
  }

  // 保存トリガ (Issue #372): ページが非表示になる直前と、ページが
  // 破棄される直前 (pagehide) に、全モード共通の persist 入口で現局面を
  // レジュームスロットへ保存する。1 手境界ごとの保存 (onMoveBoundary)
  // と合わせて「どのモードでも絶対にレジューム」を担保する。
  // must#1: 終端状態 (cleared / gameover / 対戦決着) は保存せず、
  // persist 側のガードがスロットを clear に倒す。
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return
      persistCurrentRun()
    })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      persistCurrentRun()
    })
  }

  // --------------------------------------------------------------------
  // シーン遷移ハンドラ
  // --------------------------------------------------------------------

  /**
   * アクティブなモードの現ランを ResumeSave として構築する (Issue #372)。
   *
   * 保存対象は再開可能な状態 (playing / paused) のみ。終端 (cleared /
   * gameover / 問題成否確定 / 対戦決着) を検出したら保存せず、スロット
   * を clear に倒して null を返す (must#1 の全モード拡張)。ゲーム画面
   * 以外 (タイトル / リザルト等) では何もしない (候補は保持される)。
   * 問題セッション中も保存する (Issue #169 の全停止ガードは #372 で
   * 撤廃: 問題は problem 付きの variant として保存され、通常ランとして
   * 黙って再開されることはない)。
   */
  function buildCurrentResumeSave(): ResumeSave | null {
    if (activeSceneKey === 'single') {
      const state = gameScene.getState()
      if (state === null) return null
      if (!isResumableStatus(state.status)) {
        clearResumeSlot()
        return null
      }
      if (currentProblemSession !== null && latestProblemSources !== null) {
        return {
          kind: 'problemSingle',
          state,
          problem: currentProblemSession.problem,
          sources: { ...latestProblemSources.counts },
          kifu: gameScene.kifuRecorder.snapshot(),
          lockedMoves: gameScene.board.getLockedMoves(),
          pendingSevenRunKeys: gameScene.board.getPendingSevenRunKeys(),
        }
      }
      return {
        kind: 'single',
        state,
        kifu: gameScene.kifuRecorder.snapshot(),
      }
    }
    if (activeSceneKey === 'battle') {
      const p1 = battleScene.p1.getState()
      const p2 = battleScene.p2.getState()
      if (p1 === null || p2 === null) return null
      // 対戦決着は勝者側の status が playing のまま終端しないため、
      // status 判定に加えて settled でも判定する (Issue #372)。
      if (
        battleScene.isSettled() ||
        !isResumableStatus(p1.status) ||
        !isResumableStatus(p2.status)
      ) {
        clearResumeSlot()
        return null
      }
      if (currentProblemSession !== null && latestBattleSources !== null) {
        return {
          kind: 'problemBattle',
          p1,
          p2,
          problem: currentProblemSession.problem,
          sources: {
            p1: { ...latestBattleSources.p1.counts },
            p2: { ...latestBattleSources.p2.counts },
          },
          garbageEnabled: battleScene.getGarbageEnabled(),
          kifu: battleScene.kifuRecorder.snapshot(),
          lockedMoves: {
            p1: battleScene.p1.getLockedMoves(),
            p2: battleScene.p2.getLockedMoves(),
          },
          pendingSevenRunKeys: {
            p1: battleScene.p1.getPendingSevenRunKeys(),
            p2: battleScene.p2.getPendingSevenRunKeys(),
          },
        }
      }
      return {
        kind: 'battle',
        p1,
        p2,
        matchSeed: battleScene.getMatchSeed(),
        cursors: battleScene.getSharedCursors(),
        kifu: battleScene.kifuRecorder.snapshot(),
      }
    }
    return null
  }

  /**
   * 全モード共通のレジューム保存入口 (Issue #372)。
   *
   * 保存サイトは {single 境界, battle 境界, visibilitychange, pagehide,
   * exitGameToTitle} の 5 つに限られ、全て本関数を通る。保存できたら
   * スロットを読み戻した独立したオブジェクトで「つづきから」候補を
   * 差し替える (Issue #342 の作法を全モードへ拡張)。終端検出時は
   * buildCurrentResumeSave 側がスロットと候補を clear する。
   *
   * @returns 保存した内容 (読み戻し)。保存しなかった場合は null。
   */
  function persistCurrentRun(): ResumeSave | null {
    const save = buildCurrentResumeSave()
    if (save === null) return null
    if (!saveResume(save)) return null
    const restored = loadResume()
    pendingContinue = restored
    titleScene.setContinueAvailable(restored !== null)
    return restored
  }

  /**
   * ゲーム画面からタイトルへ戻る (Issue #134 / #342)。
   *
   * 左上の戻るボタンと Esc (`cancel`) で共有する唯一の退出経路。
   * 退出は「破棄」ではなく「中断」である (Issue #342): タイトルへ
   * 移る前に進行中のランを一時停止し、進行と音 (SE) を止める。
   * 単一 ticker は非アクティブなシーンの update も呼び続けるため、
   * paused の間 PlayerBoard.update は描画のみになり物理・着水は
   * 進まない。非同期で進行中の連鎖・settle は、status を見る中断
   * 判定でステップ境界で打ち切られ、それ以降の消去・SE 発火・次
   * スポーンは起きない (Issue #342 再レビュー M-1)。中断した局面は
   * fallingBlock=null のまま保存されうるが、再開時はポーズ解除
   * (togglePause) の回復スポーンで次ブロックが補充される。
   * 既に paused のランは再開側へ倒さない (pauseIfPlaying)。
   * 中断したランは全モード共通の persist (Issue #372) でレジューム
   * スロットへ保存され、保存内容で「つづきから」候補が差し替わって
   * 同セッションのタイトルにも行が出る (Issue #133 では候補化は
   * 起動時に限られていた)。再開は候補消費の経路に従い、paused
   * 局面として復元される (ポーズ表示から P で再開する既存作法)。
   * Issue #372 で保存は対戦・問題セッションにも拡大された: 退出した
   * モードそのものが候補になり、再入場はそのモードへの復帰になる。
   */
  function exitGameToTitle(): void {
    if (activeSceneKey === 'single') {
      gameScene.pauseIfPlaying()
      persistCurrentRun()
    } else if (activeSceneKey === 'battle') {
      battleScene.pauseIfPlaying()
      persistCurrentRun()
    }
    setActiveScene('title')
    void sceneManager.navigateTo('title')
  }

  /**
   * リプレイ画面からこの対局の結果画面へ戻る (Issue #343)。
   *
   * リプレイ突入時に結果オーバーレイは破棄されず土台ページに残って
   * いるため (setActiveScene の破棄対象から 'replay' を外した)、
   * カメラを土台ページへ戻し、アクティブシーンを 'result' へ戻せば
   * 同じ ResultScene インスタンスに復帰する。スコア・内訳・レコードは
   * 同一インスタンスが保持したままで、入力猶予も表示開始時点のものが
   * 既に明けているため再発しない (行の有効状態は ResultScene.update が
   * inputActive を維持する)。結果が保持されていない異常系 (オーバー
   * レイが既に破棄されている) ではタイトルへフォールバックする。
   */
  function exitReplayToResult(): void {
    if (
      resultScene !== null &&
      !resultScene.destroyed &&
      resultOverlay !== null &&
      resultBase !== null
    ) {
      const base = resultBase
      setActiveScene('result')
      void sceneManager.navigateTo(base)
    } else {
      setActiveScene('title')
      void sceneManager.navigateTo('title')
    }
  }

  function setActiveScene(key: SceneKey): void {
    activeUnsub?.()
    activeUnsub = null
    // リザルトオーバーレイはリザルト表示中だけ存在する (Issue #150)。
    // 別のシーンへ移る際に残すと、ゲーム画面へ戻ったときに決着済みの
    // リザルトが盤面の上に蘇ってしまうため、ここで一括して破棄する。
    // 例外はリプレイへの遷移 (Issue #343): オーバーレイは土台ページに
    // 残したままカメラだけリプレイページへ移り、リプレイ離脱時に
    // 同じ ResultScene へ戻る。リプレイ滞在中に他のシーンへ移る場合は
    // その遷移 (key が 'result' でも 'replay' でもない) で破棄される。
    if (key !== 'result' && key !== 'replay') dismissResultOverlay()
    activeSceneKey = key
    // 戻るボタン (Issue #134) はゲーム画面でのみ表示する。
    backButton.visible = key === 'single' || key === 'battle'
    // ゲーム盤面の可視はここで一括制御する (Issue #146 の方針を
    // Issue #150 へ拡張)。シングル盤面は world に直接載るため、放置すると
    // タイトル画面のカメラに盤面 (や子のスコア表示器 NixieScoreDisplay)
    // が入り込む。表示器だけを隠す対症はせず、盤面コンテナ自体の可視を
    // ここで一括制御する (対戦も同じ: 表示器と両盤面は BattleScene
    // コンテナの子なので、コンテナで一括制御できる)。
    // リザルト表示中だけは、土台の盤面がリザルトの下に残って見える
    // (純粋判定は resultOverlay.ts の boardVisibilityForScene が唯一の
    // 決定源であり、'title' / 'options' 等では両盤面とも隠れる)。
    // 配置 (placeSingleBoard 等) は visible を触らないため、リサイズや
    // 再配置で隠れた盤面が非ゲーム画面に蘇ることはない。
    const boardVisibility = boardVisibilityForScene(key, resultBase)
    gameScene.board.visible = boardVisibility.single
    battleScene.visible = boardVisibility.battle
    // フッター (カウンタ / バージョン) はタイトル画面だけに表示する
    // (Issue #132)。全てのシーン遷移がここを通るので、表示切替も
    // ここに集約する (起動時の 'title' 呼び出しで初期状態も決まる)。
    setFooterMetaVisible(isFooterVisibleForScene(key))
    // 問題パネル (Issue #169 / #187): 問題開始フォームはタイトル画面の
    // 問題段のときだけ、問題プレイ中はシード表示、それ以外 (通常
    // プレイ等) では出さない。判定は syncProblemPanelMode に集約する
    // (タイトル内の段変更も TitleScene の onStageChange 経由で同じ
    // 関数へ届く)。
    syncProblemPanelMode()
    switch (key) {
      case 'title':
        touch.setTapSplitProvider(null)
        // 設定画面で言語が変わっていたら、タイトルへ戻るこの遷移で
        // メニュー画像セットへ反映する (Issue #183)。全てのタイトル
        // 遷移がここを通るため、設定以外からの復帰でも安全に呼べる
        // (変わっていなければ TitleScene 側で no-op)。
        titleScene.refreshLanguage()
        // 問題段のまま戻ってきた場合はフェーズを人数選択へ戻す
        // (Issue #223)。段と選択済み人数は保持され、フェーズが
        // 変われば onStageChange 経由でパネル表示も同期し直される。
        titleScene.resetProblemPhaseOnEnter()
        activeUnsub = titleScene.attachInputs(keyboard)
        sound.playBgm('bgm-title', { fadeMs: 500 })
        break
      case 'single':
        // タップ分類の上下ゾーンは落下ブロック基準 (Issue #84)、左右は
        // コンテナ (ビーカー) の中心基準にする (Issue #144)。コンテナ
        // 中心は落下ブロックとは独立にレイアウトから決まるため、
        // fallingBlock が無くても provider は中心を返し、左右判定は
        // 画面半分ルールに落ちない (rect だけが null になる)。
        // provider は pointerup 時に評価される closure なので、
        // layoutMode / viewW は placeSingleBoard と同じ可変変数を参照し、
        // リサイズ・レイアウトモード変更に自動で追従する。
        touch.setTapSplitProvider((canvasCssWidthPx, canvasCssHeightPx) => {
          const { width: boardW, height: boardH } =
            gameScene.board.getBoardSize()
          if (boardW === 0 || boardH === 0) return null
          const layout = singleLayout(layoutMode, boardW, boardH)
          const falling = gameScene.board.getState()?.fallingBlock ?? null
          const cells = falling === null ? null : fallingCells(falling)
          return {
            areas: [
              {
                rect:
                  falling === null || cells === null
                    ? null
                    : fallingBlockTapRect({
                        boardViewXPx: layout.boardX,
                        boardViewYPx: layout.boardY,
                        col: falling.col + pieceMinDCol(cells),
                        row: falling.row + pieceMinDRow(cells),
                        colSpan: pieceMaxDCol(cells) - pieceMinDCol(cells) + 1,
                        rowSpan: pieceMaxDRow(cells) - pieceMinDRow(cells) + 1,
                        cellSizePx: CELL_SIZE,
                        viewWPx: viewW,
                        viewHPx: viewH,
                        canvasCssWidthPx,
                        canvasCssHeightPx,
                      }),
                centerPx: containerCenterPx({
                  boardViewXPx: layout.boardX,
                  boardWidthPx: boardW,
                  viewWPx: viewW,
                  canvasCssWidthPx,
                }),
              },
            ],
          }
        })
        activeUnsub = gameScene.attachInputs(keyboard, touch, () => {
          // S5/S6: Esc でタイトルへ戻る (戻るボタンと同一経路、Issue #134)。
          exitGameToTitle()
        })
        sound.playBgm('bgm-game', { fadeMs: 500 })
        break
      case 'battle':
        // 対戦は 1 画面のローカル 2 人プレイ (Issue #144): 画面中心を
        // 境界に、左テリトリー = P1 / 右テリトリー = P2 として両者が
        // 同時にタップできる。provider は両盤面分 (P1 / P2 の順) の
        // 分類基準を返し、テリトリー数 2 を併せて登録する。各エリアの
        // 上下ゾーンはそのプレイヤーの落下ブロック基準 (Issue #84)、
        // 左右はそのプレイヤーのコンテナ (ビーカー) 中心基準。
        // コンテナ中心はレイアウトから常に供給されるため、片方に
        // fallingBlock が無くてもその側の左右判定は成立する
        // (rect だけが null になる)。盤面サイズが未確定 (0) の盤面は
        // そのエリアだけを利用不可 (centerPx: null) として返し、
        // 健全な側の分類は維持する (provider 全体は落とさない)。
        // 対戦は横長ビュー専用なので viewW は VIEW_W 固定。
        touch.setTapSplitProvider((canvasCssWidthPx, canvasCssHeightPx) => {
          const areaFor = (
            board: typeof battleScene.p1,
            boardViewXPx: number,
            boardViewYPx: number
          ) => {
            const { width: boardW, height: boardH } = board.getBoardSize()
            // サイズ未確定のエリアは利用不可として返す: このエリアの
            // ポインタは TouchManager 側で画面半分ルールに落ちる。
            if (boardW === 0 || boardH === 0) {
              return { rect: null, centerPx: null }
            }
            const falling = board.getState()?.fallingBlock ?? null
            const cells = falling === null ? null : fallingCells(falling)
            return {
              rect:
                falling === null || cells === null
                  ? null
                  : fallingBlockTapRect({
                      boardViewXPx,
                      boardViewYPx,
                      col: falling.col + pieceMinDCol(cells),
                      row: falling.row + pieceMinDRow(cells),
                      colSpan: pieceMaxDCol(cells) - pieceMinDCol(cells) + 1,
                      rowSpan: pieceMaxDRow(cells) - pieceMinDRow(cells) + 1,
                      cellSizePx: CELL_SIZE,
                      viewWPx: VIEW_W,
                      viewHPx: VIEW_H,
                      canvasCssWidthPx,
                      canvasCssHeightPx,
                    }),
              centerPx: containerCenterPx({
                boardViewXPx,
                boardWidthPx: boardW,
                viewWPx: VIEW_W,
                canvasCssWidthPx,
              }),
            }
          }
          // レイアウトは両盤面共通の寸法から求める。片方のサイズが
          // 未確定なら健全な方を使い、両方とも未確定のときだけ
          // provider 全体を null にする (画面半分ルール)。
          const p1Size = battleScene.p1.getBoardSize()
          const p2Size = battleScene.p2.getBoardSize()
          const size =
            p1Size.width !== 0 && p1Size.height !== 0 ? p1Size : p2Size
          if (size.width === 0 || size.height === 0) return null
          const layout = battleLayout(size.width, size.height)
          const p1 = areaFor(battleScene.p1, layout.p1BoardX, layout.boardY)
          const p2 = areaFor(battleScene.p2, layout.p2BoardX, layout.boardY)
          return { areas: [p1, p2] }
        }, 2)
        activeUnsub = battleScene.attachInputs(keyboard, touch, () => {
          // S5/S6: Esc でタイトルへ戻る (戻るボタンと同一経路、Issue #134)。
          exitGameToTitle()
        })
        sound.playBgm('bgm-battle', { fadeMs: 500 })
        break
      case 'result':
        touch.setTapSplitProvider(null)
        if (resultScene) activeUnsub = resultScene.attachInputs(keyboard)
        // result は短い曲なのでループしない。
        sound.playBgm('bgm-result', { fadeMs: 500, loop: false })
        break
      case 'options':
        touch.setTapSplitProvider(null)
        activeUnsub = optionsScene.attachInputs(keyboard)
        // BGM は切り替えない (タイトルの bgm-title をそのまま鳴らし続ける)。
        break
      case 'howto':
        touch.setTapSplitProvider(null)
        activeUnsub = howtoScene.attachInputs(keyboard)
        // BGM は切り替えない (タイトルの bgm-title をそのまま鳴らし続ける)。
        break
      case 'replay':
        touch.setTapSplitProvider(null)
        activeUnsub = replayScene.attachInputs(keyboard)
        // BGM は切り替えない (リザルトの bgm-result をそのまま鳴らし続ける)。
        break
    }
    // シーンが変わると縦レイアウトの適用可否も変わるため再計算する
    // (Issue #75 / #85 / #97: portrait はシングル / タイトル / 設定 /
    // リザルト。対戦のみ対象外)。
    refreshLayout()
  }

  function onTitleAction(action: TitleAction): void {
    switch (action) {
      case 'single':
        startSingle()
        break
      case 'battle':
        startBattle()
        break
      case 'options':
        setActiveScene('options')
        void sceneManager.navigateTo('options')
        break
      case 'howto':
        setActiveScene('howto')
        void sceneManager.navigateTo('howto')
        break
      case 'continue':
        // 「つづきから」(Issue #133)。通常は TitleScene の onContinue
        // 経路で届くが、onSelect 経由で届いても新規開始にはせず
        // 保留候補の再開として扱う。
        resumePendingContinue()
        break
    }
  }

  /**
   * 起動プランを解決する (Issue #56 / #133)。I/O (URL / localStorage の
   * 読み取り) を担う薄いラッパで、優先順位・終端棄却・プラン決定の
   * 判定そのものは純粋関数の `planBootRestore` (persistence/bootPlan.ts)
   * に委ねる。
   *
   * 優先順位: URL クエリ `?state=` → localStorage セーブスロット。
   * 終端状態 (cleared / gameover) は採用しない (must#1)。検証も永続化層に委ねている。
   * 採用された候補は自動開始せず、BootPlan.pendingContinue として
   * 「つづきから」候補になる (Issue #133)。
   */
  function resolveBootPlan(): BootPlan {
    return planBootRestore(readGameStateFromUrl(), loadResume())
  }

  /**
   * 対戦レジュームの開始 (Issue #372)。
   *
   * 通常対戦は `restoreMatchPosition` で共有ストリームの位置を先に
   * 再現してから局面を初期化する (初期化中のスポーン観測がカーソルを
   * 進めないよう、順序は「位置復元 → initWithStates → 棋譜 restore」)。
   * 問題対戦は共有ストリームではなくプレイヤーごとの問題ソースで列を
   * 再現するため位置復元は行わない (呼び出し側が initWithStates より
   * 前に setSeededSources 等を済ませる)。リスタートソースは通常対戦 /
   * 問題対戦それぞれ開始時と同じものを設定する。
   */
  function startBattleResume(
    save: Extract<ResumeSave, { kind: 'battle' | 'problemBattle' }>
  ): void {
    if (save.kind === 'battle') {
      battleScene.restoreMatchPosition(save.matchSeed, save.cursors)
    }
    battleScene.initWithStates(save.p1, save.p2)
    if (save.kifu.header !== null) {
      battleScene.kifuRecorder.restore(save.kifu)
    }
    installBattleRestartSource(
      save.kind === 'problemBattle' ? save.problem : null
    )
    setActiveScene('battle')
    void sceneManager.navigateTo('battle')
  }

  /**
   * タイトル画面で「つづきから」が選ばれたときの再開 (Issue #133 / #372)。
   *
   * 候補の kind ごとに開始経路へ分岐する。消費した候補は破棄し、
   * 「つづきから」行も消す。非 problem 系では問題セッションを
   * clear する (Issue #169 レビュー MUST-2: beginRun を経由しないため、
   * ここで明示しないと先に遊んだ問題の目標・ソースが武装したまま
   * 通常ランが再開されてしまう)。problem 系ではセッションを
   * `sessionFromProblem` で再構築してから開始経路へ入る。いずれも
   * 開始は既存の startSingle / 対戦開始経路への委譲であり、復元した
   * ランはポーズ状態で入り P で再開する (既存作法)。
   */
  function resumePendingContinue(): void {
    if (pendingContinue === null) return
    const save = pendingContinue
    pendingContinue = null
    titleScene.setContinueAvailable(false)
    // 復元は常にポーズ状態で入る (Issue #372 レビュー MUST-1): 保存時の
    // status は経路により playing のことがあるため、開始経路
    // (initWithState / initWithStates) に渡す前に全 kind (対戦は両盤面)
    // を paused へ正規化する。URL `?state=` 候補も single として同じ
    // 経路を通るためここで一緒に正規化される。save は load / 起動プラン
    // で得た独立コピーなので mutate は安全 (保存時の正規化はしない)。
    normalizeResumeSaveStatusesToPaused(save)
    switch (save.kind) {
      case 'single': {
        clearProblemSession()
        startSingle(save.state)
        // 棋譜 (Issue #372): initWithState が開始した記録へ保存時点の
        // スナップショットを復元し、対局開始からの全手を引き継ぐ。
        // URL 候補 (未開始スナップショット) では開始した記録を保つ。
        if (save.kifu.header !== null) {
          gameScene.kifuRecorder.restore(save.kifu)
        }
        break
      }
      case 'problemSingle': {
        const session = sessionFromProblem(save.problem)
        currentProblemSession = session
        lastProblemOutcome = null
        runSelection = { mode: session.mode, difficulty: session.difficulty }
        singleProblemDef = save.problem
        battleProblemDef = null
        const tracked = buildRestoredProblemSources(
          save.problem,
          save.state,
          save.sources
        )
        latestProblemSources = tracked
        gameScene.setProblemGoal(save.problem.goal)
        gameScene.setSeededSources(tracked)
        gameScene.setRestartSourcesProvider(() => latestProblemSources)
        // fallingBlock=null の中断局面は、startSingle の ensureFalling が
        // Math.random で補充しないよう、復元ソースで先にスポーンして
        // から開始する (Issue #372、順序が契約)。
        if (save.state.fallingBlock === null) {
          spawnNextBlock(save.state, Math.random, tracked.pieceSource)
        }
        startSingle(save.state)
        // initWithState が初期化した問題進行へ保存分を当てる (順序必須)。
        gameScene.board.restoreProblemProgress({
          lockedMoves: save.lockedMoves,
          pendingSevenRunKeys: save.pendingSevenRunKeys,
        })
        if (save.kifu.header !== null) {
          gameScene.kifuRecorder.restore(save.kifu)
        }
        problemPanel?.refresh()
        break
      }
      case 'battle': {
        clearProblemSession()
        startBattleResume(save)
        break
      }
      case 'problemBattle': {
        const session = sessionFromProblem(save.problem)
        currentProblemSession = session
        lastProblemOutcome = null
        runSelection = { mode: session.mode, difficulty: session.difficulty }
        battleProblemDef = save.problem
        singleProblemDef = null
        const t1 = buildRestoredProblemSources(
          save.problem,
          save.p1,
          save.sources.p1
        )
        const t2 = buildRestoredProblemSources(
          save.problem,
          save.p2,
          save.sources.p2
        )
        latestBattleSources = { p1: t1, p2: t2 }
        battleScene.setProblemGoal(save.problem.goal)
        battleScene.setGarbageEnabled(save.garbageEnabled)
        battleScene.setSeededSources(t1, t2)
        battleScene.setRestartSourcesProvider(() => latestBattleSources)
        startBattleResume(save)
        battleScene.p1.restoreProblemProgress({
          lockedMoves: save.lockedMoves.p1,
          pendingSevenRunKeys: save.pendingSevenRunKeys.p1,
        })
        battleScene.p2.restoreProblemProgress({
          lockedMoves: save.lockedMoves.p2,
          pendingSevenRunKeys: save.pendingSevenRunKeys.p2,
        })
        problemPanel?.refresh()
        break
      }
    }
  }

  /**
   * URL から `?state=` パラメータだけを除去する (他のクエリは保持)。
   * history / location 不在環境 (テスト / SSR) でも落ちないよう typeof ガードする。
   * 復元成功時 (URL 由来) のみ呼ぶ。
   */
  function stripStateQueryParam(): void {
    if (typeof window === 'undefined' || typeof history === 'undefined') return
    if (!window.location || typeof history.replaceState !== 'function') return
    try {
      const url = new URL(window.location.href)
      if (!url.searchParams.has(STATE_QUERY_PARAM)) return
      url.searchParams.delete(STATE_QUERY_PARAM)
      history.replaceState(history.state, '', url.toString())
    } catch {
      /* 不正 URL 等は握りつぶす (復元自体は成功済み) */
    }
  }

  /** URL から問題リンクのパラメータだけを除去する (Issue #169)。 */
  function stripProblemQueryParams(): void {
    if (typeof window === 'undefined' || typeof history === 'undefined') return
    if (!window.location || typeof history.replaceState !== 'function') return
    try {
      const url = new URL(window.location.href)
      const keys = [
        'problem',
        'seed',
        'goal',
        'goalScore',
        'goalMoves',
        'mode',
        'players',
        'difficulty',
        'garbage',
      ]
      let removed = false
      for (const k of keys) {
        if (url.searchParams.has(k)) {
          url.searchParams.delete(k)
          removed = true
        }
      }
      if (removed) history.replaceState(history.state, '', url.toString())
    } catch {
      /* 不正 URL 等は握りつぶす (開始自体は成功済み) */
    }
  }

  /**
   * @param restoreState 復元起動する GameState (Issue #56)。省略時は現在のお題から構築。
   */
  function startSingle(restoreState?: GameState): void {
    // 復元 state があればそれを優先。fallingBlock 未設定なら Next で補充する点は
    // 通常起動と同じ扱いにする。
    // Issue #108: 復元 state がラン設定を持つ場合はそれを引き継ぎ、
    // R リスタートでも同じモード/難易度で再構築されるようにする
    // (開始盤面は復元元が不明なため現在のお題にフォールバック)。
    const problemStart = pendingProblemSingle
    pendingProblemSingle = null
    if (restoreState) {
      runSelection = {
        // Issue #148: 復元 state のモードは gameModeOf で正規化する
        // (未指定は timeAttack。旧 'puzzle' セーブは codec の読み込み時に
        // timeAttack へ移行済みのため、ここでも同じ結果になる)。
        mode: gameModeOf(restoreState),
        difficulty: restoreState.difficulty ?? 'easy',
      }
    }
    const state = problemStart
      ? ensureFalling(
          problemStart.build.state,
          // 補充の消費も計数対象 (Issue #372): 生の build ソースではなく
          // startProblemSingle が保持した計数ラッパ経由で引く。
          latestProblemSources?.pieceSource ?? problemStart.build.pieceSource
        )
      : restoreState
        ? ensureFalling(restoreState)
        : ensureFallingState()
    gameScene.initWithState(state)
    // SceneManager 統合モード: board を single ページ内に配置する。
    // 配置は layout.ts の純粋関数 (Issue #75) でビュー左上原点に計算し、
    // ページ中心原点の誌面座標へ変換する (placeSingleBoard)。
    // この時点ではまだ title がアクティブで横長モードのことがあるが、
    // 直後の setActiveScene('single') → refreshLayout() で縦持ち時は
    // 縦レイアウトに再配置される。
    placeSingleBoard()

    gameScene.setRestartSource({
      build: () => {
        // 問題開始 (Issue #169) では同じ問題を再構築してやり直す。
        // 再構築したビルドのソース一式 (配布列 + お邪魔 RNG) を
        // latestProblemSources へ差し替え、GameScene.restart が
        // プロバイダ経由で盤面のライブソースを再バインドする
        // (レビュー MUST-1)。問題定義は開始経路の problemStart か、
        // レジューム復元が保持した singleProblemDef (Issue #372) から取る。
        const problemDef = problemStart?.session.problem ?? singleProblemDef
        if (problemDef !== null) {
          const reb = buildGameStateFromProblem(problemDef)
          if (!reb.ok) {
            console.error('[amanuma] problem restart failed:', reb.error)
            return null
          }
          // 初期キュー生成で 2 回消費済みの状態から計数を合わせる。
          latestProblemSources = trackProblemSources(reb.value, {
            pieceCalls: 2,
            garbageDraws: 0,
          })
          return reb.value.state
        }
        const r = buildStateFromCurrentPuzzle()
        if (!r.ok) {
          console.error('[amanuma] restart failed:', r.error)
          return null
        }
        return r.state
      },
    })

    setActiveScene('single')
    void sceneManager.navigateTo('single')
  }

  /**
   * 問題セッションを開始する (Issue #169)。
   *
   * リンク開始・問題段のエディタ開始の共通入口。
   * セッション設定は問題指定が完全に決めるため、選択段のモード /
   * 難易度は問題開始には適用されない (Issue #187)。
   * 対戦では両プレイヤーに独立した同一ビルド (同じ初期盤面・同じ
   * 配布列) を渡す (Issue #147 の一般化)。
   */
  function startProblem(session: ProblemSession): void {
    // 新規ラン開始では旧レジュームスロットを消去する (Issue #372)。
    clearResumeSlot()
    currentProblemSession = session
    lastProblemOutcome = null
    runSelection = { mode: session.mode, difficulty: session.difficulty }
    if (session.battle) startProblemBattle(session)
    else startProblemSingle(session)
    problemPanel?.refresh()
  }

  function startProblemSingle(session: ProblemSession): void {
    const built = buildGameStateFromProblem(session.problem)
    if (!built.ok) {
      console.error('[amanuma] failed to build problem:', built.error)
      return
    }
    const build: ProblemBuild = built.value
    singleProblemDef = session.problem
    // 初期キュー生成で 2 回消費済みの状態から計数を合わせる (Issue #372)。
    const tracked = trackProblemSources(build, {
      pieceCalls: 2,
      garbageDraws: 0,
    })
    latestProblemSources = tracked
    gameScene.setProblemGoal(session.problem.goal)
    gameScene.setSeededSources(tracked)
    gameScene.setRestartSourcesProvider(() => latestProblemSources)
    // 開始は既存経路 (onTitleAction → startSingle) に委ね、ビルド済みの
    // 問題 state は pendingProblemSingle 経由で startSingle が消費する
    // (開始元・遷移の集合を固定する Issue #146 の静的ガードに従う)。
    pendingProblemSingle = { build, session }
    onTitleAction('single')
  }

  function startProblemBattle(session: ProblemSession): void {
    const b1 = buildGameStateFromProblem(session.problem)
    const b2 = buildGameStateFromProblem(session.problem)
    if (!b1.ok || !b2.ok) {
      console.error(
        '[amanuma] failed to build problem:',
        !b1.ok ? b1.error : !b2.ok ? b2.error : ''
      )
      return
    }
    battleProblemDef = session.problem
    battleScene.setProblemGoal(session.problem.goal)
    battleScene.setGarbageEnabled(session.garbage)
    // 初期キュー生成で各 2 回消費済みの状態から計数を合わせる (Issue #372)。
    const t1 = trackProblemSources(b1.value, {
      pieceCalls: 2,
      garbageDraws: 0,
    })
    const t2 = trackProblemSources(b2.value, {
      pieceCalls: 2,
      garbageDraws: 0,
    })
    battleScene.setSeededSources(t1, t2)
    latestBattleSources = { p1: t1, p2: t2 }
    battleScene.setRestartSourcesProvider(() => latestBattleSources)
    // 開始は既存経路 (onTitleAction → startBattle) に委ね、ビルド済みの
    // 2 つの問題 state は pendingProblemBattle 経由で startBattle が
    // 消費する (シングル側と同じ理由、Issue #146 の静的ガード)。
    pendingProblemBattle = { p1: b1.value, p2: b2.value, session }
    onTitleAction('battle')
  }

  function startBattle(): void {
    // 問題開始 (Issue #169) では、ビルド済みの同一問題 state の組を
    // pendingProblemBattle 経由で受け取る (両者とも独立参照で、初期
    // 盤面・配布列は同一)。通常開始は従来通り同一お題から 2 つ作る。
    const problemStart = pendingProblemBattle
    pendingProblemBattle = null
    // 同一お題から 2 つの独立した state を作る。問題開始ではビルド
    // 済みの組を使うため、お題ビルドは作らない (Issue #169 レビュー
    // NIT-9: 作って捨てる無駄を避ける)。
    let s1: GameState
    let s2: GameState
    if (problemStart) {
      s1 = problemStart.p1.state
      s2 = problemStart.p2.state
    } else {
      const r1 = buildStateFromCurrentPuzzle()
      const r2 = buildStateFromCurrentPuzzle()
      s1 = r1.ok ? r1.state : createInitialGameState()
      s2 = r2.ok ? r2.state : createInitialGameState()
    }
    // どちらも fallingBlock 未設定なら Next で補充。
    // should#3 / immutable 規約の例外: s1/s2 は buildGameStateFromPuzzle か
    // createInitialGameState がここで新規生成した別オブジェクトなので、破壊的 mutate
    // しても外部の共有 state を書き換えない (GameState.ts の immutable 規約に抵触しない)。
    if (problemStart) {
      // 補充の消費も計数対象 (Issue #372): 計数ラッパ経由で引く。
      spawnNextBlock(
        s1,
        Math.random,
        latestBattleSources?.p1.pieceSource ?? problemStart.p1.pieceSource
      )
      spawnNextBlock(
        s2,
        Math.random,
        latestBattleSources?.p2.pieceSource ?? problemStart.p2.pieceSource
      )
    } else {
      // Issue #147: 新規対戦では共有列のシードを引き直してから、両者の
      // 初期スポーンも共有ピース列で引く (両者同一内容になる)。スポーンの
      // 実体は BattleScene 側が持ち、main は順序 (引き直し → 補充 →
      // 初期化) だけを担う。問題開始 (Issue #169) はビルド済みの決定的
      // ソースで補充するため、この経路は通常開始専用に残す。
      battleScene.beginNewMatch()
      battleScene.spawnInitialBlocks(s1, s2)
    }
    battleScene.initWithStates(s1, s2)
    // BattleScene は (battle.x, battle.y) を「中心」と見做すよう自身の中で
    // 中央寄せしているので、シーン位置のままで OK。

    // R (restart) 用の再初期化ソース (Issue #87)。実体は
    // installBattleRestartSource に集約し、レジューム復元
    // (startBattleResume) と共有する。
    installBattleRestartSource(
      problemStart?.session.problem ?? battleProblemDef
    )

    setActiveScene('battle')
    void sceneManager.navigateTo('battle')
  }

  /**
   * 対戦のリスタート用再初期化ソースを設定する (Issue #87 / #372)。
   *
   * startSingle の setRestartSource と対で、現在のお題から 2 つの
   * 独立した state を作り直す。どちらか失敗したら null を返し、
   * リスタートは行われない (シングル側 build の失敗時と同じ扱い)。
   * fallingBlock の補充は BattleScene.restart 側で行う。build の実体は
   * 単体テスト可能なファクトリ (battleRestartSource.ts) に切り出して
   * ある (レビュー S3)。
   *
   * 問題対戦 (Issue #169) では同じ問題を再構築する: 2 回の build の
   * ソースを順に集め、揃った時点でリスタート補充用に差し替える
   * (BattleScene.restart は build 完了後にプロバイダを引くため、この
   * 順序で正しく伝わる)。再構築したソースは計数ラッパ付きで保持し、
   * リスタート後の消費回数も新しいランとして数え直す (Issue #372)。
   */
  function installBattleRestartSource(problem: ProblemDefinition | null): void {
    if (problem !== null) {
      const pendingSources: TrackedProblemSources[] = []
      battleScene.setRestartSource(
        createBattleRestartSource(() => {
          const r = buildGameStateFromProblem(problem)
          if (!r.ok) return r
          pendingSources.push(
            trackProblemSources(r.value, { pieceCalls: 2, garbageDraws: 0 })
          )
          if (pendingSources.length === 2) {
            latestBattleSources = {
              p1: pendingSources[0],
              p2: pendingSources[1],
            }
            pendingSources.length = 0
          }
          return { ok: true, state: r.value.state }
        })
      )
    } else {
      battleScene.setRestartSource(
        createBattleRestartSource(() => buildStateFromCurrentPuzzle())
      )
    }
  }

  /** 棋譜リプレイ画面へ遷移する (Issue #168)。再生は非同期に再計算する。 */
  function showReplay(record: KifuRecord): void {
    void simulateKifu(record)
      .then(sim => {
        // Issue #318 / #343: 棋譜ダウンロードはリプレイ画面に一本化
        // されているため、この対局のダウンロードハンドラを渡す。
        replayScene.setReplay(
          sim.initialStates,
          sim.snapshots,
          replayKifuActionsFor(record).onKifuYaml,
          // Issue #345: 再生 SE の発音マッピング用に再計算結果も渡す。
          sim.computedOutcomes,
          // Issue #346: ハイライト一覧 (検出結果) を extras で渡す。
          { highlights: detectHighlights(record, sim) }
        )
        setActiveScene('replay')
        void sceneManager.navigateTo('replay')
      })
      .catch((e: unknown) => {
        console.error('[amanuma] kifu replay failed:', e)
      })
  }

  /**
   * 棋譜レコードから結果画面用 (リプレイ再生のみ) のアクションを
   * 作る (Issue #168、Issue #343 で棋譜ダウンロードと分離)。
   */
  function resultKifuActionsFor(kifu: KifuRecord): {
    onReplay: () => void
  } {
    return {
      onReplay: () => showReplay(kifu),
    }
  }

  /**
   * 棋譜レコードからリプレイ画面用 (棋譜ダウンロードのみ) の
   * アクションを作る (Issue #168 / #318、Issue #343 で結果画面用と分離)。
   */
  function replayKifuActionsFor(kifu: KifuRecord): {
    onKifuYaml: () => void
  } {
    return {
      onKifuYaml: () =>
        downloadTextFile(
          kifuFilename(kifu),
          serializeKifuYaml(kifu),
          'text/yaml;charset=utf-8'
        ),
    }
  }

  function showResult(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
    moves?: number
    kifu?: KifuRecord | null
    /** 情報ブロックの構造化データ (Issue #228)。 */
    info?: { players: ResultInfoEntry[] }
    /** ハイスコアを更新した結果か (Issue #45)。 */
    bestUpdated?: boolean
  }): void {
    const kifu = opts.kifu ?? null
    // 終端の確定 (Issue #372): 結果表示の時点でレジュームスロットを
    // clear し、「つづきから」候補を落とす (オーバーレイ生成より前に
    // 実行し、再入時も再度走る)。
    clearResumeSlot()
    // 仕組みの選択 (Issue #150): ResultScene の内容 (見出し / スコア /
    // 経過時間 / 「もう一度」「タイトルへ」、Issue #97 のレイアウト) は
    // そのまま再利用し、提示だけを変える。SceneManager の別ページへ
    // カメラを動かす (navigateTo('result')) のではなく、土台のゲーム
    // 画面のページ上に暗転 + ResultScene のオーバーレイコンテナを載せ、
    // アクティブシーンだけを 'result' へ切り替える (入力購読・BGM・
    // 戻るボタン非表示は従来の 'result' 経路がそのまま担う)。これにより
    // 最後の盤面が画面に残り続け、遷移はプレイヤーの明示操作
    // (もう一度 / タイトルへ) のときにだけ起きる。タイマー等による
    // 自動遷移は無い (ResultScene の入力猶予も従来通り)。
    // 再入 (既にリザルト表示中の showResult) では土台を保つ (Issue #150
    // レビュー S1): dismissResultOverlay が resultBase を null へ戻し、
    // activeSceneKey は 'result' のため resultOverlayBaseFor は 'single'
    // へ倒れてしまい、対戦のリザルトがシングル盤面の上に付け替わって
    // しまう。破棄より前に前回の土台を控え、再入時はそれを優先する。
    const previousBase = activeSceneKey === 'result' ? resultBase : null
    dismissResultOverlay()
    const base = previousBase ?? resultOverlayBaseFor(activeSceneKey)
    resultBase = base
    resultScene = new ResultScene({
      kind: opts.kind,
      score: opts.score,
      elapsedMs: opts.elapsedMs,
      moves: opts.moves,
      info: opts.info,
      bestUpdated: opts.bestUpdated,
      soundManager: sound,
      // 棋譜 (Issue #168): 記録がある結果だけリプレイ再生行を出す
      // (棋譜ダウンロードは Issue #343 でリプレイ画面に一本化)。
      ...(kifu !== null ? resultKifuActionsFor(kifu) : {}),
      onRestart: () => {
        // 問題セッション中は同じ問題を再構築してやり直す (Issue #169)。
        if (currentProblemSession !== null) {
          startProblem(currentProblemSession)
          return
        }
        // 直前のモードを判定する: cleared/gameover ならシングル、win/lose なら対戦。
        // 注 (Issue #83): 'cleared' はスコア制への是正で現行ルールからは
        // 発生しないが、GameStatus / ResultKind の 'cleared' 温存 (将来の
        // パズルモード用 + codec 互換) と同じ方針で、この分岐も意図的に残す。
        if (
          opts.kind === 'cleared' ||
          opts.kind === 'gameover' ||
          opts.kind === 'timeAttack'
        ) {
          startSingle()
        } else {
          startBattle()
        }
      },
      onTitle: () => {
        setActiveScene('title')
        void sceneManager.navigateTo('title')
      },
    })
    const overlay = new Container()
    const dim = new Graphics()
    overlay.addChild(dim)
    overlay.addChild(resultScene)
    resultOverlay = overlay
    resultDim = dim
    sceneManager.world.addChild(overlay)

    // オーバーレイの配置と ResultScene のレイアウトは、直後の
    // setActiveScene('result') → refreshLayout() が土台シーン基準で
    // 適用する (layoutResultOverlay / applyLayout)。
    setActiveScene('result')
    // カメラは動かさない: navigateTo('result') は呼ばず、土台のゲーム
    // 画面 (single / battle) のページに留まる (Issue #150)。
  }
}

void initFooterMeta()
void bootstrap()
