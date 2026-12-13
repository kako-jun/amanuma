/**
 * アプリのエントリーポイント (Issue #21 でシーン統合済み)。
 *
 * - 1 個の `Application` (PixiJS) を初期化
 * - 1 個の `KeyboardManager` を window に attach (全シーンで共有)
 * - `SceneManager` の world を stage に追加し、その中に Title / Single / Versus /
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
import { VersusScene } from './scenes/VersusScene'
import { createVersusRestartSource } from './scenes/versusRestartSource'
import { ResultScene, type ResultKind } from './scenes/ResultScene'
import { ReplayScene } from './scenes/ReplayScene'
import {
  RESULT_OVERLAY_DIM_ALPHA,
  boardVisibilityForScene,
  layoutSceneKeyForResult,
  resultOverlayBaseFor,
  type ResultOverlayBase,
} from './scenes/resultOverlay'
import { OptionsScene } from './scenes/OptionsScene'
import { serializeKifuYaml } from './kifu/yaml'
import { downloadTextFile, kifuFilename } from './kifu/download'
import { simulateKifu } from './kifu/replay'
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
import { chooseStartingPuzzle, gameModeOf, isTimeAttack } from './game/mode'
import { versusScoreAttackDetailText } from './game/scoreDisplay'
import type { PuzzleDefinition } from './types/Puzzle'
import {
  readGameStateFromUrl,
  loadGameState,
  saveGameState,
  STATE_QUERY_PARAM,
} from './persistence/saveStorage'
import { isResumableStatus } from './persistence/gameStateCodec'
import { planBootRestore, type BootPlan } from './persistence/bootPlan'
import { spawnNextBlock } from './game/spawn'
import {
  buildGameStateFromProblem,
  makeProblemKifu,
  parseProblem,
  problemGoalLabelKey,
  serializeProblemKifu,
  type ProblemBuild,
} from './game/problem'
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
  singleLayout,
  versusLayout,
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
  versus: { x: 2700, y: 325, scale: 1 },
  result: { x: 2000, y: 1200, scale: 1 },
  options: { x: 400, y: 1200, scale: 1 },
  replay: { x: 3200, y: 1200, scale: 1 },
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
  // 1 つだけ置く。single / portrait / versus / result で見える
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
  // リザルトには「タイトルへ」、設定には「もどる」が既にあるため出さない)。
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
   * (startSingle / startVersus の内部) で消費する。開始経路の呼び出し
   * 元と遷移呼び出しの集合は静的ガード (Issue #146) が固定しているため、
   * 問題開始専用の遷移は足さず、ビルド済み state をここ経由で渡す。
   */
  let pendingProblemSingle: {
    build: ProblemBuild
    session: ProblemSession
  } | null = null
  let pendingProblemVersus: {
    p1: ProblemBuild
    p2: ProblemBuild
    session: ProblemSession
  } | null = null
  /**
   * 直近に構築した問題ビルドの決定的ソース一式 (リスタート再バインド用)。
   * 配布列だけでなくお邪魔 RNG も含む (Issue #169 レビュー MUST-1:
   * リスタートで盤面のライブソースを再構築した問題へ張り替えるため)。
   */
  let latestProblemSources: {
    pieceSource: () => GameState['nextBlocks'][number]
    garbageRng: () => number
  } | null = null
  let latestVersusSources: {
    p1: {
      pieceSource: () => GameState['nextBlocks'][number]
      garbageRng: () => number
    }
    p2: {
      pieceSource: () => GameState['nextBlocks'][number]
      garbageRng: () => number
    }
  } | null = null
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
    _kind: 'single' | 'versus',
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
    latestVersusSources = null
    gameScene.setProblemGoal(null)
    gameScene.setSeededSources({})
    gameScene.setRestartSourcesProvider(null)
    versusScene.setProblemGoal(null)
    versusScene.setGarbageEnabled(true)
    versusScene.setSeededSources({}, {})
    versusScene.setRestartSourcesProvider(null)
  }

  /**
   * このセッションの「つづきから」候補 (Issue #133)。起動時に復元候補
   * (URL `?state=` / localStorage セーブ) があれば捕捉して保持するが、
   * 自動では開始しない。タイトル画面で「つづきから」が明示的に選ばれた
   * ときだけ `startSingle(pendingContinue)` で再開し、消費したら
   * null に戻す (再開後の state はゲーム側で生き続けるため、同じ
   * オブジェクトを二重に差し出さない)。
   */
  let pendingContinue: GameState | null = null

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
  function beginRun(kind: 'single' | 'versus', selection: RunSelection): void {
    clearProblemSession()
    runSelection = { ...selection }
    runPuzzle = chooseStartingPuzzle(
      listPuzzles(),
      selection.difficulty,
      kind === 'versus',
      Math.random
    )
    if (kind === 'single') startSingle()
    else startVersus()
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
  // SceneManager の world に直接 PlayerBoard を入れる。
  // PlayerBoard 内部は盤面左上が (0,0)。center に置きたいので、シーン位置から
  // 盤面幅/高さの半分だけ左上にオフセットする (initWithState 後に再計算する)。
  sceneManager.world.addChild(gameScene.board)

  gameScene.onGameOver = (): void => {
    const state = gameScene.getState()
    // 棋譜 (Issue #168): 結果確定のこの時点で記録を確定させる。
    const kifu = gameScene.finishKifu()
    // リザルトの主表示は従来通り (タイムアタックは経過時間、それ以外は
    // スコア) とし、手数だけを全経路へ足す (Issue #176)。手数は
    // PlayerBoard の単一の真実 (getMovesUsed) から取る。なおリザルトは
    // 最終盤面の上に重なり、盤面側のニキシー管表示 (スコア・時間・
    // 手数) も透けて見えるため、スクリーンショットには 3 つが揃う。
    if (state && isTimeAttack(state)) {
      showResult({
        kind: 'gameover',
        elapsedMs: state.elapsedMs ?? 0,
        moves: gameScene.board.getMovesUsed(),
        kifu,
      })
    } else {
      showResult({
        kind: 'gameover',
        score: state?.score,
        moves: gameScene.board.getMovesUsed(),
        kifu,
      })
    }
  }
  gameScene.onTimeAttackComplete = (): void => {
    showResult({
      kind: 'timeAttack',
      elapsedMs: gameScene.getState()?.elapsedMs ?? 0,
      moves: gameScene.board.getMovesUsed(),
      kifu: gameScene.finishKifu(),
    })
  }
  // 問題挑戦の終了 (Issue #169): 手数が第一の指標。棋譜互換レコードも
  // ここで組み立てて保持する (Issue #168 方向)。
  gameScene.onProblemEnd = (outcome): void => {
    recordProblemKifu('single', gameScene.board.getLockedMoves(), outcome)
    showResult({
      kind: outcome.success ? 'timeAttack' : 'gameover',
      detailText: t('problemDetail', {
        moves: outcome.movesUsed,
        score: outcome.score,
      }),
      elapsedMs: gameScene.getState()?.elapsedMs ?? 0,
      // 問題ゲームも 1 回のゲームとして棋譜 (#168) を確定する: 問題の
      // 成否で status は終端 ('cleared' / 'gameover') に確定済みのため、
      // 通常の終了と同じく finishKifu で記録を閉じる (閉じないと記録が
      // 次の開始まで未確定のまま残る)。
      kifu: gameScene.finishKifu(),
    })
  }

  // --- Versus ---
  const versusScene = new VersusScene(
    {
      // トップアウト決着でも、タイムアタック対戦では勝者の経過時間を
      // 表示する (docs/rules.md)。勝者側の state でモードを判定する。
      onP1Win: (outcome) => {
        const state = versusScene.p1.getState()
        const kifu = versusScene.finishKifu(0, 'win')
        // 問題由来の決着では VersusScene が確定時点の outcome を
        // 運んでくる (Issue #200 レビュー M1)。それがあれば共有の
        // lastProblemOutcome より優先する (遅延中に相手側の結果で
        // 上書きされていても、決着側の手数 / スコアを表示する)。
        const problemOutcome = outcome ?? lastProblemOutcome
        if (problemOutcome !== null) {
          showResult({
            kind: 'win',
            detailText: t('problemDetail', {
              moves: problemOutcome.movesUsed,
              score: problemOutcome.score,
            }),
            kifu,
          })
        } else if (state && isTimeAttack(state)) {
          showResult({
            kind: 'win',
            elapsedMs: state.elapsedMs ?? 0,
            moves: versusScene.p1.getMovesUsed(),
            kifu,
          })
        } else {
          // 手数 (Issue #176): 対戦リザルトは両者の手数を併記する。
          showResult({
            kind: 'win',
            detailText: versusScoreAttackDetailText(
              versusScene.p1.getMovesUsed(),
              versusScene.p2.getMovesUsed()
            ),
            kifu,
          })
        }
      },
      onP2Win: (outcome) => {
        const state = versusScene.p2.getState()
        const kifu = versusScene.finishKifu(1, 'win')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        if (problemOutcome !== null) {
          showResult({
            kind: 'lose',
            detailText: t('problemDetail', {
              moves: problemOutcome.movesUsed,
              score: problemOutcome.score,
            }),
            kifu,
          })
        } else if (state && isTimeAttack(state)) {
          showResult({
            kind: 'lose',
            elapsedMs: state.elapsedMs ?? 0,
            moves: versusScene.p2.getMovesUsed(),
            kifu,
          })
        } else {
          showResult({
            kind: 'lose',
            detailText: versusScoreAttackDetailText(
              versusScene.p1.getMovesUsed(),
              versusScene.p2.getMovesUsed()
            ),
            kifu,
          })
        }
      },
      // 棋譜の遅延確定 (Issue #168 レビュー #3): 決着時に連鎖中だった
      // 盤面があると finishKifu は null を返し、静定後にここへ届く。
      // 表示中のリザルトへ棋譜行を後付けする。
      onKifuRecord: record => {
        if (resultScene && !resultScene.destroyed) {
          resultScene.setKifuActions(kifuActionsFor(record))
        }
      },
      // タイムアタック対戦 (Issue #148): 勝者の経過時間を表示する。
      // 問題対戦の成功も VersusScene.handleProblemEnd 経由でここへ届く
      // (Issue #169): その場合は onP*Win と同じく手数 detailText を出す
      // (棋譜はどちらの分岐でも finishKifu で確定する)。
      onP1TimeAttackWin: (outcome) => {
        const kifu = versusScene.finishKifu(0, 'timeAttack')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        if (problemOutcome !== null) {
          showResult({
            kind: 'win',
            detailText: t('problemDetail', {
              moves: problemOutcome.movesUsed,
              score: problemOutcome.score,
            }),
            kifu,
          })
        } else {
          showResult({
            kind: 'win',
            elapsedMs: versusScene.p1.getState()?.elapsedMs ?? 0,
            moves: versusScene.p1.getMovesUsed(),
            kifu,
          })
        }
      },
      onP2TimeAttackWin: (outcome) => {
        const kifu = versusScene.finishKifu(1, 'timeAttack')
        // onP1Win と同じく、運ばれてきた決着側 outcome を優先する
        // (Issue #200 レビュー M1)。
        const problemOutcome = outcome ?? lastProblemOutcome
        if (problemOutcome !== null) {
          showResult({
            kind: 'lose',
            detailText: t('problemDetail', {
              moves: problemOutcome.movesUsed,
              score: problemOutcome.score,
            }),
            kifu,
          })
        } else {
          showResult({
            kind: 'lose',
            elapsedMs: versusScene.p2.getState()?.elapsedMs ?? 0,
            moves: versusScene.p2.getMovesUsed(),
            kifu,
          })
        }
      },
      // 問題対戦の終了 (Issue #169): 勝敗は VersusScene 側の先着確定が
      // 担い、ここでは棋譜記録だけを行う (結果表示は勝敗コールバック側)。
      onProblemEnd: (side, outcome) => {
        recordProblemKifu(
          'versus',
          (side === 'p1' ? versusScene.p1 : versusScene.p2).getLockedMoves(),
          outcome
        )
        lastProblemOutcome = outcome
      },
    },
    sound
  )
  versusScene.x = SCENE_TRANSFORMS.versus.x
  versusScene.y = SCENE_TRANSFORMS.versus.y
  sceneManager.world.addChild(versusScene)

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

  // --- Replay (Issue #168, 棋譜再生) ---
  const replayScene = new ReplayScene({
    onExit: () => {
      setActiveScene('title')
      void sceneManager.navigateTo('title')
    },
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
    // 来るよう盤面ローカル座標を引き直す。
    gameScene.layoutScoreDisplay(viewW, layout.boardX, layout.boardY)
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
   * (setActiveScene) と、次の showResult の冒頭で呼ぶ。オーバーレイが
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
  sceneManager.registerScene('versus', SCENE_TRANSFORMS.versus)
  sceneManager.registerScene('result', SCENE_TRANSFORMS.result)
  sceneManager.registerScene('options', SCENE_TRANSFORMS.options)
  sceneManager.registerScene('replay', SCENE_TRANSFORMS.replay)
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
    versusScene.update(ticker)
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
  // パネルはタイトル画面の問題段での問題開始 (フォーム指定 / URL・
  // JSON の貼り付け) と、プレイ中のシード表示・コピー、共有リンクの
  // コピーを担う最小 UI (DOM)。起動直後はタイトルのメイン段なので
  // フォームは出さない。開始は全て URL 開始と同じ startProblem +
  // verifyStartedProblem の経路を通る (並行する開始経路は作らない)。
  problemPanel = initProblemPanel({
    // 人数行の読み取り専用表示用 (Issue #223)。
    getProblemPlayers: () => titleScene.getProblemPlayers(),
    onStartProblemForm: values => {
      // フォームの指定から URL 形式と等価の問題定義を組み立てる。
      // 既定値は URL 開始の既定と同一 (パネル側 PROBLEM_FORM_DEFAULTS)
      // なので、シードだけ入れた場合は旧シード開始と同じセッション
      // (5×10 / make777 / scoreAttack / シングル / easy) になる。
      let goal: ProblemDefinition['goal']
      if (values.goal === 'scoreWithinMoves') {
        if (
          !Number.isSafeInteger(values.goalScore) ||
          values.goalScore <= 0 ||
          !Number.isSafeInteger(values.goalMoves) ||
          values.goalMoves <= 0
        ) {
          console.error(
            '[amanuma] invalid problem form: goalScore and goalMoves must be positive integers'
          )
          return
        }
        goal = {
          type: 'scoreWithinMoves',
          targetScore: values.goalScore,
          maxMoves: values.goalMoves,
        }
      } else {
        goal = { type: values.goal }
      }
      const problem: ProblemDefinition = {
        version: 1,
        id: `problem-${values.seed}`,
        cols: 5,
        rows: 10,
        seed: values.seed,
        goal,
        mode: values.mode,
        // 人数はフォームの値ではなく、問題段 players フェーズの
        // 一級の選択 (Issue #223) が正本。貼り付け開始はこの値を
        // 使わず、貼られた指定の versus が優先される。
        versus: titleScene.getProblemPlayers() === 'versus',
        difficulty: values.difficulty,
        garbage: values.garbage,
      }
      startProblem(sessionFromProblem(problem))
      verifyStartedProblem(problem)
    },
    onStartPaste: (text: string) => {
      startProblemFromPaste(text)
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
      versusScene.p1.getState()?.seed ??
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

  // 最小限の保存トリガ: ページが非表示になる直前に、シングルプレイ中の
  // 現局面を localStorage に自動セーブする。入力体系・UI は変更しない。
  // must#1: 終端状態 (cleared / gameover) は保存しない。保存すると次回起動で
  // 復元され fallingBlock が落ちず操作不能に固まる。playing / paused のみ保存対象。
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return
      persistSingleRunIfResumable()
    })
  }

  // --------------------------------------------------------------------
  // シーン遷移ハンドラ
  // --------------------------------------------------------------------

  /**
   * シングルプレイ中の現局面を自動セーブと同じ条件で保存する (Issue #56)。
   *
   * 保存対象は再開可能な状態 (playing / paused) のみで、終端状態
   * (cleared / gameover) は保存しない (must#1: 保存すると次回起動で
   * 復元され操作不能に固まる)。ページが隠れる際の自動セーブと、
   * 戻るボタン / Esc でタイトルへ出る際の保存で共有する。
   */
  function persistSingleRunIfResumable(): void {
    // 問題セッション中は通常セーブスロットへ書かない (Issue #169
    // レビュー SHOULD-6)。問題ランは通常ランとして再開可能ではなく、
    // 書いてしまうと通常セーブを上書きしたうえ、codec が seed / goal を
    // 落とすため「つづきから」が問題局面を通常ランとして黙って再開
    // してしまう。本関数は visibilitychange の自動セーブと
    // exitGameToTitle の保存の共通経路なので、ここで止めれば全保存
    // サイトが止まる。
    if (currentProblemSession !== null) return
    const state = gameScene.getState()
    if (state !== null && isResumableStatus(state.status)) {
      saveGameState(state)
    }
  }

  /**
   * ゲーム画面からタイトルへ戻る (Issue #134)。
   *
   * 左上の戻るボタンと Esc (`cancel`) で共有する唯一の退出経路。
   * シングルプレイでは退出前に現局面を自動セーブと同じ条件で保存し、
   * プレイ中のランを黙って捨てない (保存先は Issue #133 の起動プランが
   * 読む単一スロット・同じ再開可能条件なので、次回起動時にタイトル画面の
   * 「つづきから」候補になる)。
   * 対戦にはセーブ機構が無い (セーブスロットはシングルの GameState 専用)
   * ため、従来の Esc と同じく保存せずに戻る (シングル側の既存セーブにも
   * 触らないので、状態が壊れたり混ざったりはしない)。
   */
  function exitGameToTitle(): void {
    if (activeSceneKey === 'single') persistSingleRunIfResumable()
    setActiveScene('title')
    void sceneManager.navigateTo('title')
  }

  function setActiveScene(key: SceneKey): void {
    activeUnsub?.()
    activeUnsub = null
    // リザルトオーバーレイはリザルト表示中だけ存在する (Issue #150)。
    // 別のシーンへ移る際に残すと、ゲーム画面へ戻ったときに決着済みの
    // リザルトが盤面の上に蘇ってしまうため、ここで一括して破棄する。
    if (key !== 'result') dismissResultOverlay()
    activeSceneKey = key
    // 戻るボタン (Issue #134) はゲーム画面でのみ表示する。
    backButton.visible = key === 'single' || key === 'versus'
    // ゲーム盤面の可視はここで一括制御する (Issue #146 の方針を
    // Issue #150 へ拡張)。シングル盤面は world に直接載るため、放置すると
    // タイトル画面のカメラに盤面 (や子のスコア表示器 NixieScoreDisplay)
    // が入り込む。表示器だけを隠す対症はせず、盤面コンテナ自体の可視を
    // ここで一括制御する (対戦も同じ: 表示器と両盤面は VersusScene
    // コンテナの子なので、コンテナで一括制御できる)。
    // リザルト表示中だけは、土台の盤面がリザルトの下に残って見える
    // (純粋判定は resultOverlay.ts の boardVisibilityForScene が唯一の
    // 決定源であり、'title' / 'options' 等では両盤面とも隠れる)。
    // 配置 (placeSingleBoard 等) は visible を触らないため、リサイズや
    // 再配置で隠れた盤面が非ゲーム画面に蘇ることはない。
    const boardVisibility = boardVisibilityForScene(key, resultBase)
    gameScene.board.visible = boardVisibility.single
    versusScene.visible = boardVisibility.versus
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
      case 'versus':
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
            board: typeof versusScene.p1,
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
          const p1Size = versusScene.p1.getBoardSize()
          const p2Size = versusScene.p2.getBoardSize()
          const size =
            p1Size.width !== 0 && p1Size.height !== 0 ? p1Size : p2Size
          if (size.width === 0 || size.height === 0) return null
          const layout = versusLayout(size.width, size.height)
          const p1 = areaFor(versusScene.p1, layout.p1BoardX, layout.boardY)
          const p2 = areaFor(versusScene.p2, layout.p2BoardX, layout.boardY)
          return { areas: [p1, p2] }
        }, 2)
        activeUnsub = versusScene.attachInputs(keyboard, touch, () => {
          // S5/S6: Esc でタイトルへ戻る (戻るボタンと同一経路、Issue #134)。
          exitGameToTitle()
        })
        sound.playBgm('bgm-versus', { fadeMs: 500 })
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
      case 'versus':
        startVersus()
        break
      case 'options':
        setActiveScene('options')
        void sceneManager.navigateTo('options')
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
    return planBootRestore(readGameStateFromUrl(), loadGameState())
  }

  /**
   * タイトル画面で「つづきから」が選ばれたときの再開 (Issue #133)。
   * 捕捉済みの候補をそのまま `startSingle(state)` の既存経路で再開する。
   * 消費した候補は破棄し、「つづきから」行も消す (再開後の state は
   * ゲーム側のライブな状態になるため、同じ参照を再び差し出さない)。
   */
  function resumePendingContinue(): void {
    if (pendingContinue === null) return
    const state = pendingContinue
    pendingContinue = null
    titleScene.setContinueAvailable(false)
    // 通常セーブの再開は通常開始と同じく問題セッションを持ち越さない
    // (Issue #169 レビュー MUST-2)。startSingle を直接呼ぶ本経路は
    // beginRun を経由しないため、ここで明示的にクリアしないと、同じ
    // ブラウザセッションで先に遊んだ問題の目標・シード付きソースが
    // 武装したまま通常ランが再開されてしまう。
    clearProblemSession()
    startSingle(state)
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
      ? ensureFalling(problemStart.build.state, problemStart.build.pieceSource)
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
        // (レビュー MUST-1)。
        if (problemStart !== null) {
          const reb = buildGameStateFromProblem(problemStart.session.problem)
          if (!reb.ok) {
            console.error('[amanuma] problem restart failed:', reb.error)
            return null
          }
          latestProblemSources = {
            pieceSource: reb.value.pieceSource,
            garbageRng: reb.value.garbageRng,
          }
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
   * 貼り付けテキストから問題を開始する (Issue #187)。
   *
   * 貼り付けは一級の入力: 問題 URL (全体・クエリ文字列・パラメータ列)
   * でも問題 JSON でも、そのまま貼って開始できる。解釈は既存の
   * パーサを再利用する — URL / クエリらしき入力は
   * parseProblemFromSearch、JSON は parseProblem。どちらでも解釈
   * できなければ開始しない (console.error のみ、従来のエラー経路と
   * 同じ)。問題パラメータを含むが不正なリンクは JSON へフォール
   * バックせず、そのままエラーにする。
   */
  function startProblemFromPaste(text: string): void {
    const trimmed = text.trim()
    if (trimmed.length === 0) return
    if (!trimmed.startsWith('{')) {
      // URL 全体からはクエリ部分を取り出す。クエリ文字列 / パラメータ
      // 列そのものはそのまま parseProblemFromSearch へ渡せる形にする。
      let search: string | null = null
      try {
        search = new URL(trimmed).search
      } catch {
        const q = trimmed.indexOf('?')
        if (q >= 0) search = trimmed.slice(q)
        else if (trimmed.includes('=')) search = `?${trimmed}`
      }
      if (search !== null) {
        const linked = parseProblemFromSearch(search)
        if (linked !== null) {
          if (!linked.ok) {
            console.error('[amanuma] invalid problem link:', linked.error)
            return
          }
          startProblem(linked.session)
          verifyStartedProblem(linked.session.problem)
          return
        }
      }
    }
    const parsed = parseProblem(trimmed)
    if (!parsed.ok) {
      console.error('[amanuma] invalid problem text:', parsed.error)
      return
    }
    startProblem(sessionFromProblem(parsed.value))
    verifyStartedProblem(parsed.value)
  }

  /**
   * 問題セッションを開始する (Issue #169)。
   *
   * リンク開始・問題段のフォーム開始・貼り付け開始の共通入口。
   * セッション設定は問題指定が完全に決めるため、選択段のモード /
   * 難易度は問題開始には適用されない (Issue #187)。
   * 対戦では両プレイヤーに独立した同一ビルド (同じ初期盤面・同じ
   * 配布列) を渡す (Issue #147 の一般化)。
   */
  function startProblem(session: ProblemSession): void {
    currentProblemSession = session
    lastProblemOutcome = null
    runSelection = { mode: session.mode, difficulty: session.difficulty }
    if (session.versus) startProblemVersus(session)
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
    latestProblemSources = {
      pieceSource: build.pieceSource,
      garbageRng: build.garbageRng,
    }
    gameScene.setProblemGoal(session.problem.goal)
    gameScene.setSeededSources({
      pieceSource: build.pieceSource,
      garbageRng: build.garbageRng,
    })
    gameScene.setRestartSourcesProvider(() => latestProblemSources)
    // 開始は既存経路 (onTitleAction → startSingle) に委ね、ビルド済みの
    // 問題 state は pendingProblemSingle 経由で startSingle が消費する
    // (開始元・遷移の集合を固定する Issue #146 の静的ガードに従う)。
    pendingProblemSingle = { build, session }
    onTitleAction('single')
  }

  function startProblemVersus(session: ProblemSession): void {
    const b1 = buildGameStateFromProblem(session.problem)
    const b2 = buildGameStateFromProblem(session.problem)
    if (!b1.ok || !b2.ok) {
      console.error(
        '[amanuma] failed to build problem:',
        !b1.ok ? b1.error : !b2.ok ? b2.error : ''
      )
      return
    }
    versusScene.setProblemGoal(session.problem.goal)
    versusScene.setGarbageEnabled(session.garbage)
    versusScene.setSeededSources(
      { pieceSource: b1.value.pieceSource, garbageRng: b1.value.garbageRng },
      { pieceSource: b2.value.pieceSource, garbageRng: b2.value.garbageRng }
    )
    latestVersusSources = {
      p1: {
        pieceSource: b1.value.pieceSource,
        garbageRng: b1.value.garbageRng,
      },
      p2: {
        pieceSource: b2.value.pieceSource,
        garbageRng: b2.value.garbageRng,
      },
    }
    versusScene.setRestartSourcesProvider(() => latestVersusSources)
    // 開始は既存経路 (onTitleAction → startVersus) に委ね、ビルド済みの
    // 2 つの問題 state は pendingProblemVersus 経由で startVersus が
    // 消費する (シングル側と同じ理由、Issue #146 の静的ガード)。
    pendingProblemVersus = { p1: b1.value, p2: b2.value, session }
    onTitleAction('versus')
  }

  function startVersus(): void {
    // 問題開始 (Issue #169) では、ビルド済みの同一問題 state の組を
    // pendingProblemVersus 経由で受け取る (両者とも独立参照で、初期
    // 盤面・配布列は同一)。通常開始は従来通り同一お題から 2 つ作る。
    const problemStart = pendingProblemVersus
    pendingProblemVersus = null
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
      spawnNextBlock(s1, Math.random, problemStart.p1.pieceSource)
      spawnNextBlock(s2, Math.random, problemStart.p2.pieceSource)
    } else {
      // Issue #147: 新規対戦では共有列のシードを引き直してから、両者の
      // 初期スポーンも共有ピース列で引く (両者同一内容になる)。スポーンの
      // 実体は VersusScene 側が持ち、main は順序 (引き直し → 補充 →
      // 初期化) だけを担う。問題開始 (Issue #169) はビルド済みの決定的
      // ソースで補充するため、この経路は通常開始専用に残す。
      versusScene.beginNewMatch()
      versusScene.spawnInitialBlocks(s1, s2)
    }
    versusScene.initWithStates(s1, s2)
    // VersusScene は (versus.x, versus.y) を「中心」と見做すよう自身の中で
    // 中央寄せしているので、シーン位置のままで OK。

    // R (restart) 用の再初期化ソース (Issue #87)。startSingle の
    // setRestartSource と対で、現在のお題から 2 つの独立した state を
    // 作り直す。どちらか失敗したら null を返し、リスタートは行われない
    // (シングル側 build の失敗時と同じ扱い)。fallingBlock の補充は
    // VersusScene.restart 側で行う。build の実体は単体テスト可能な
    // ファクトリ (versusRestartSource.ts) に切り出してある (レビュー S3)。
    if (problemStart) {
      // 問題のリスタート (Issue #169): 同じ問題を再構築する。2 回の
      // build のソースを順に集め、揃った時点でリスタート補充用に
      // 差し替える (VersusScene.restart は build 完了後にプロバイダを
      // 引くため、この順序で正しく伝わる)。
      const problem = problemStart.session.problem
      const pendingSources: {
        pieceSource: () => GameState['nextBlocks'][number]
        garbageRng: () => number
      }[] = []
      versusScene.setRestartSource(
        createVersusRestartSource(() => {
          const r = buildGameStateFromProblem(problem)
          if (!r.ok) return r
          pendingSources.push({
            pieceSource: r.value.pieceSource,
            garbageRng: r.value.garbageRng,
          })
          if (pendingSources.length === 2) {
            latestVersusSources = {
              p1: pendingSources[0],
              p2: pendingSources[1],
            }
            pendingSources.length = 0
          }
          return { ok: true, state: r.value.state }
        })
      )
    } else {
      versusScene.setRestartSource(
        createVersusRestartSource(() => buildStateFromCurrentPuzzle())
      )
    }

    setActiveScene('versus')
    void sceneManager.navigateTo('versus')
  }

  /** 棋譜リプレイ画面へ遷移する (Issue #168)。再生は非同期に再計算する。 */
  function showReplay(record: KifuRecord): void {
    void simulateKifu(record)
      .then(sim => {
        replayScene.setReplay(sim.initialStates, sim.snapshots)
        setActiveScene('replay')
        void sceneManager.navigateTo('replay')
      })
      .catch((e: unknown) => {
        console.error('[amanuma] kifu replay failed:', e)
      })
  }

  /** 棋譜レコードから ResultScene 用のアクション群を作る (Issue #168)。 */
  function kifuActionsFor(kifu: KifuRecord): {
    onKifuYaml: () => void
    onReplay: () => void
  } {
    return {
      onKifuYaml: () =>
        downloadTextFile(
          kifuFilename(kifu),
          serializeKifuYaml(kifu),
          'text/yaml;charset=utf-8'
        ),
      onReplay: () => showReplay(kifu),
    }
  }

  function showResult(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
    moves?: number
    kifu?: KifuRecord | null
    detailText?: string
  }): void {
    const kifu = opts.kifu ?? null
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
      detailText: opts.detailText,
      soundManager: sound,
      // 棋譜 (Issue #168): 記録がある結果だけダウンロード / リプレイ行を出す。
      ...(kifu !== null ? kifuActionsFor(kifu) : {}),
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
          startVersus()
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
    // 画面 (single / versus) のページに留まる (Issue #150)。
  }
}

void initFooterMeta()
void bootstrap()
