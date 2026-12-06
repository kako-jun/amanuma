/**
 * プレイヤー単位の盤面 (Issue #21)。
 *
 * 旧 `GameScene` の「物理ステップ → 着水検知 → 連鎖 → スポーン」フローを
 * **1 プレイヤー分** のロジックに切り出したもの。シングル (`GameScene`) と
 * 対戦 (`VersusScene`) の両方で再利用するのが目的。
 *
 * 責務:
 * - GameState の保持と毎フレームの物理/連鎖進行
 * - レイアウト (BoardRenderer / WaterSurface / BubbleParticleSystem / BeakerFrame の
 *   生成・レイヤー配置・破棄) と各サブシステムの統括
 * - 演出 (波紋・泡・横揺れ) は `BoardEffects` に委譲し、意味のあるイベント
 *   (`onEnterWater` / `onLand` / `onClear`) を発火するだけにする (Issue #57 / #68)
 * - 連鎖時の clear 演出フックと、(対戦用) 消去数の通知
 * - cleared / gameover への遷移検知
 *
 * 外部 (`GameScene` / `VersusScene`) は次を行う:
 * - `update(deltaMS)` を毎フレーム呼ぶ
 * - `attachInputs` で 1 プレイヤー分の入力 (left/right/drop) を流す
 * - `onCleared` / `onGameOver` / `onChain` でゲーム進行を観測する
 * - `destroy()` で後片付け
 *
 * `Container` を継承するのは BoardRenderer / WaterSurface / BubbleParticleSystem を
 * 1 つの座標系にまとめてシーン (= world ローカル) に置きやすくするため。
 */
import type { Ticker } from 'pixi.js'
import { Container } from 'pixi.js'
import type { GameState } from '../types/GameState'
import { CELL_SIZE } from '../constants/colors'
import { BoardRenderer } from './BoardRenderer'
import { NextPanel } from './NextPanel'
import { BeakerFrame } from './effects/BeakerFrame'
import { BeakerPlate } from './effects/BeakerPlate'
import { BoardEffects } from './effects/BoardEffects'
import { BubbleParticleSystem } from './effects/BubbleParticleSystem'
import { WaterSurface } from './effects/WaterSurface'
import { stepUnderwaterPhysics } from '../physics/UnderwaterPhysics'
import {
  canMoveFallingTo,
  countSevens,
  findLandingRow,
  lockFallingBlock,
} from '../game/board'
import { runChain } from '../game/ChainRunner'
import {
  AIR_PHASE_MS,
  SPAWN_ROW,
  enteredWater,
  spawnNextBlock,
} from '../game/spawn'
import { DROP_BOOST_VELOCITY, FAST_FALL_VELOCITY } from '../input/constants'
import { NEXT_PANEL_GAP_PX, type BackdropContext } from './layout'
import type { SoundManager } from '../audio/SoundManager'

export interface PlayerBoardCallbacks {
  /**
   * 1 連鎖ステップで消去が発生した際に呼ばれる。
   * 引数は消去数 (= clearCells の戻り値ではなく positions.size。
   * 着水演出側で十分な精度。対戦のお邪魔送信に使う)。
   */
  onChain?: (clearedCount: number, chainLevel: number) => void
  /** 残 7 が 0 になり cleared 遷移した直後に呼ばれる。 */
  onCleared?: () => void
  /**
   * gameover (= 水面ルール: はみ出しブロックが連鎖確定後も残った) 遷移した
   * 直後に呼ばれる (対戦の敗北通知用)。
   */
  onGameOver?: () => void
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
  /** Next 表示 (Issue #68)。盤面右側に次の 2 つをラベルなしで出す (Issue #73)。 */
  private nextPanel: NextPanel | null = null
  /**
   * 着水検知用: 前フレームの fallingBlock.row (Issue #68)。
   * スポーン / 初期化のたびに現在行でリセットし、水面通過を一度だけ検知する。
   */
  private prevFallingRow: number | null = null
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
   * fast-fall ラッチ (Issue #84)。tryDrop で立ち、着地・スポーン・
   * 初期化で解除される。立っている間は毎 update の物理ステップ前に
   * fallingBlock.velocity が FAST_FALL_VELOCITY を下回らないよう
   * 引き上げる。解除漏れがあると次のブロックが勝手に高速落下する
   * ため、解除箇所は着地パス (update / tryHardDrop) とスポーン継続、
   * initWithState に限定して管理する。
   */
  private fastFallLatched: boolean = false
  private isChaining: boolean = false
  /** 連鎖中に「あとで送るお邪魔」のキュー。対戦時に相手に伝えるための一時バッファ。 */
  private pendingGarbageOut: number = 0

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
   */
  private readonly rng: () => number

  constructor(
    private readonly callbacks: PlayerBoardCallbacks = {},
    soundManager: SoundManager | null = null,
    options: { rng?: () => number } = {}
  ) {
    super()
    this.soundManager = soundManager
    this.rng = options.rng ?? Math.random
  }

  /** SoundManager を後から差し替える。null で音呼出を無効化。 */
  setSoundManager(sm: SoundManager | null): void {
    this.soundManager = sm
  }

  /** 任意の GameState で (再) 初期化する。 */
  initWithState(state: GameState): void {
    this.state = state
    this.isChaining = false
    this.fastFallLatched = false
    this.pendingGarbageOut = 0
    // 空中フェーズの復元 (Issue #71): row <= SPAWN_ROW の fallingBlock は
    // 空中フェーズとしてタイマー全量で再開し、水中なら落下フェーズ。
    this.airPhaseRemainingMs =
      state.fallingBlock !== null && state.fallingBlock.row <= SPAWN_ROW
        ? AIR_PHASE_MS
        : 0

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

    const renderer = new BoardRenderer(state, { cellSize: CELL_SIZE })
    // 盤面の左上 (0,0) に置く。配置 (中央寄せなど) は外部の親 Container に任せる。
    renderer.x = 0
    renderer.y = 0
    this.addChild(renderer)
    this.renderer = renderer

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

    this.boardEffects = new BoardEffects(water, bubbles, renderer, state.cols)

    // コースティクス (v2): 写真の光の網目をブロックの上に薄く流す。
    const caustics = plate.getCausticsOverlay()
    if (caustics) this.addChild(caustics)

    // ガラスの輪郭・ハイライトは最前面に。盤面・水面・泡の上に乗せる。
    const beakerFront = beaker.getFrontLayer()
    beakerFront.x = 0
    beakerFront.y = 0
    this.addChild(beakerFront)

    // Next 表示 (Issue #68): 盤面の右外に次の 2 つをラベルなしで縦に並べる
    // (Issue #73)。対戦時は P1 のパネルが 2 盤面間の余白 (VERSUS_BOARD_GAP_PX = 96px、
    // layout.ts) の中に置かれる。
    if (this.nextPanel) {
      this.nextPanel.destroy({ children: true })
      this.nextPanel = null
    }
    const nextPanel = new NextPanel()
    nextPanel.x = boardWidthPx + NEXT_PANEL_GAP_PX
    nextPanel.y = 0
    nextPanel.setQueue(state.nextBlocks)
    this.addChild(nextPanel)
    this.nextPanel = nextPanel

    // 着水検知 (Issue #68) の前回行を初期化する。復元された落下中ブロックが
    // 既に水中にある場合、ここを起点にすることで着水スプラッシュは出ない。
    this.prevFallingRow = state.fallingBlock?.row ?? null

    if (state.fallingBlock !== null) {
      this.soundManager?.playSfx('block-spawn')
    }
  }

  /** 現在の state (参照)。 */
  getState(): GameState | null {
    return this.state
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

  /** 盤面サイズ (px)。外部 (VersusScene 等) の配置計算で使う。 */
  getBoardSize(): { width: number; height: number } {
    const state = this.state
    if (state === null) return { width: 0, height: 0 }
    return {
      width: state.cols * CELL_SIZE,
      height: state.rows * CELL_SIZE,
    }
  }

  /** 1 フレームぶんの更新。Ticker から呼ばれる。 */
  update(ticker: Ticker): void {
    this.plate?.update(ticker.deltaMS)
    if (this.state) this.nextPanel?.setQueue(this.state.nextBlocks)
    const state = this.state
    if (state === null) {
      this.renderer?.update()
      this.boardEffects?.update(ticker.deltaMS)
      return
    }

    if (state.status !== 'playing') {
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
        this.prevFallingRow = state.fallingBlock.row
        this.renderer?.update()
        this.boardEffects?.update(ticker.deltaMS)
        return
      }

      const prevRow = this.prevFallingRow ?? state.fallingBlock.row
      // fast-fall ラッチ (Issue #84): 物理ステップ「前」に velocity を
      // 引き上げる。stepUnderwaterPhysics 自体 (着水クッション
      // ENTRY_DRAG を含む) には手を入れない。
      if (
        this.fastFallLatched &&
        state.fallingBlock.velocity < FAST_FALL_VELOCITY
      ) {
        state.fallingBlock.velocity = FAST_FALL_VELOCITY
      }
      stepUnderwaterPhysics(state, ticker.deltaMS)

      // 着水 (Issue #68): ブロック中心が水面 (board y=0) を跨いだ瞬間に
      // 一度だけスプラッシュを発火する。判定は純粋関数 enteredWater。
      if (
        state.fallingBlock !== null &&
        enteredWater(prevRow, state.fallingBlock.row)
      ) {
        this.boardEffects?.onEnterWater(state.fallingBlock.col)
      }
      this.prevFallingRow = state.fallingBlock?.row ?? null

      const landingRow = findLandingRow(state)
      if (
        landingRow !== null &&
        state.fallingBlock !== null &&
        state.fallingBlock.row >= landingRow
      ) {
        const landedCol = state.fallingBlock.col
        state.fallingBlock.row = landingRow
        // 着地で fast-fall ラッチを解除する (Issue #84)。
        this.fastFallLatched = false
        lockFallingBlock(state)
        // lock の成否は fallingBlock の有無の変化で判定する (Issue #71
        // レビュー N3)。既にはみ出しがある状態で別の満杯列に着地すると
        // lockFallingBlock は no-op になり fallingBlock が残る。その場合、
        // 固定されていないのに着地音・着水演出を出すのは不正確なので、
        // block-land SFX と onLand は実際に固定できた場合にだけ出す。
        const locked = state.fallingBlock === null
        if (locked) {
          // はみ出し着地 (landingRow = -1, Issue #71) は水面より上で水に
          // 触れていないため、着水スプラッシュ (onLand) は出さない。
          if (landingRow >= 0) {
            this.boardEffects?.onLand(landingRow, landedCol)
          }
          this.soundManager?.playSfx('block-land')
        }
        // startChainSequence は lock が no-op でも起動する (現状維持)。
        // 既存はみ出しの解消 (沈み込み) や水面ルールでの gameover 確定は
        // この連鎖継続に依存しており、止めると自己回復が壊れるため。
        this.startChainSequence()
      }
    }

    this.renderer?.update()
    this.boardEffects?.update(ticker.deltaMS)
  }

  /**
   * 着水後の連鎖を起動 (mutate)。
   * 連鎖完了後にクリア判定 → 次ブロックスポーン。
   */
  private startChainSequence(): void {
    const state = this.state
    if (state === null) return

    this.isChaining = true
    void runChain(state, {
      // S13: ChainRunner が chainLevel (increment 後の値) を渡してくれる。
      // 旧実装の `state.chainCount + 1` 推定 (clearCells 前は chainCount が未更新)
      // は脆かったため、引数で受け取る方式に統一。
      onClear: (positions, chainLevel) => {
        // 相変化ゴースト (Issue #64 must#1): 消去位置は ChainRunner が
        // 既に知っているので、Renderer にはフレーム差分で推測させず
        // ここで明示的に渡す。onClear は clearCells の直前に呼ばれるため、
        // Renderer 側は対象セルの値・描画位置をまだ確定できる。
        this.renderer?.notifyCleared(positions)
        this.boardEffects?.onClear(positions)
        const cleared = positions.size
        this.callbacks.onChain?.(cleared, chainLevel)
        // お邪魔送信 MVP: floor(clearedCount / 3)。
        this.pendingGarbageOut += Math.floor(cleared / 3)
        // 音 (Issue #22):
        //   - 各消去ステップで block-clear。
        //   - 2 連鎖目以降は chain-up を重ねる (盛り上げ用)。
        this.soundManager?.playSfx('block-clear')
        if (chainLevel >= 2) this.soundManager?.playSfx('chain-up')
      },
    }).then(() => {
      if (this.state !== state) {
        this.isChaining = false
        return
      }

      // 終端 status (cleared / gameover) の確定はこの runChain 継続内でのみ行う。
      // VersusScene の settled 先着不変条件 (引き分け不在・Issue #60) がこれに
      // 依存しているため、同期的な gameover パス等を足すときは onDraw 撤去判断を
      // 再検討すること。
      if (countSevens(state) === 0) {
        state.status = 'cleared'
        this.isChaining = false
        this.soundManager?.playSfx('puzzle-cleared')
        this.callbacks.onCleared?.()
        return
      }

      // 水面ルール (Issue #71): 連鎖が全て解決し盤面が確定した時点で、
      // はみ出しブロックが残っていれば gameover。連鎖で自列の下が消えて
      // 盤面内へ沈み込んでいれば (overflowBlock が解消していれば) 続行する。
      if (state.overflowBlock) {
        state.status = 'gameover'
        this.isChaining = false
        this.soundManager?.playSfx('game-over')
        this.callbacks.onGameOver?.()
        return
      }

      // スポーンは空中へ常に行う (スポーン不能による gameover は廃止)。
      // fallingBlock が残っている異常系でのみ false になりうるが、その場合は
      // スポーンせず通常ループへ戻す (終端 status はここでは確定しない)。
      if (!spawnNextBlock(state)) {
        this.isChaining = false
        return
      }
      // スポーンはビーカー上空で起きるため、ここでは波紋・泡は出さない
      // (着水は水面通過時に onEnterWater で発火する, Issue #68)。
      // 着水検知の前回行は新しいブロックのスポーン行でリセットする。
      this.prevFallingRow = state.fallingBlock?.row ?? null
      // 新ブロックへ fast-fall ラッチを持ち越さない (Issue #84)。
      this.fastFallLatched = false
      // 新ブロックは空中フェーズから始まる (Issue #71)。
      this.airPhaseRemainingMs = AIR_PHASE_MS
      this.soundManager?.playSfx('block-spawn')
      this.isChaining = false
    })
  }

  // ----------------------------------------------------------------------
  // 入力 API (左右移動・ドロップ)
  // ----------------------------------------------------------------------

  /** 左右移動。封じ条件 (status / 連鎖) は内部で見る。 */
  tryMove(deltaCol: number): void {
    const state = this.state
    if (state === null) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    const newCol = falling.col + deltaCol
    if (!canMoveFallingTo(state, newCol)) return
    falling.col = newCol
  }

  /**
   * ↓ ソフトドロップ (高速落下)。fast-fall ラッチを立てる (Issue #84)。
   *
   * 空中フェーズ中 (Issue #71) はフェーズを即時終了して落下を開始する
   * (既存の「高速落下」操作の意味を空中でも維持する解釈。新規操作の追加
   * ではない)。即時応答として従来の一発ブーストも併用し、さらに
   * fast-fall ラッチを立てる: ラッチ中は着地 (または次のスポーン) まで
   * 毎 update の物理ステップ前に velocity が FAST_FALL_VELOCITY を
   * 下回らないよう引き上げられる。一発ブーストだけでは水中抗力で
   * 終端速度へすぐ減衰し体感が鈍かったための作り替え (Issue #84)。
   *
   * キーボード ↓ もタッチの下スワイプ / 下タップも同じ tryDrop を通る
   * ため、入力経路によらず同じ体感になる。
   */
  tryDrop(): void {
    const state = this.state
    if (state === null) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    const falling = state.fallingBlock
    if (falling === null) return
    if (this.airPhaseRemainingMs > 0) this.airPhaseRemainingMs = 0
    falling.velocity += DROP_BOOST_VELOCITY
    this.fastFallLatched = true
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
   *   - startChainSequence は lock が no-op でも起動する (通常パスと
   *     同じ現行規則。終端 status の確定は従来通り連鎖継続内のみ)。
   *   - fast-fall ラッチは着地で解除する。
   */
  tryHardDrop(): void {
    const state = this.state
    if (state === null) return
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
    const prevRow = falling.row
    const landedCol = falling.col
    // 着水スプラッシュ: update の enteredWater 判定を「現在 row →
    // 着地行」に対して適用する。
    if (enteredWater(prevRow, landingRow) && landingRow >= 0) {
      this.boardEffects?.onEnterWater(landedCol)
    }
    falling.row = landingRow
    // 着地で fast-fall ラッチを解除する (Issue #84)。
    this.fastFallLatched = false
    lockFallingBlock(state)
    const locked = state.fallingBlock === null
    if (locked) {
      // はみ出し着地 (landingRow = -1) は通常パスと同様 onLand を出さない。
      if (landingRow >= 0) {
        this.boardEffects?.onLand(landingRow, landedCol)
      }
      this.soundManager?.playSfx('block-land')
    }
    // 着水検知の前回行を通常パスと矛盾しないよう同期する (lock 成功時は
    // スポーン継続が新ブロックの行で上書きする。no-op 時は着地行が
    // 次フレームの prevRow になり、着水の誤発火・不発火を防ぐ)。
    this.prevFallingRow = state.fallingBlock?.row ?? null
    this.startChainSequence()
  }

  /** P: playing ↔ paused 切替。cleared / gameover では無視。 */
  togglePause(): void {
    const state = this.state
    if (state === null) return
    if (state.status === 'playing') state.status = 'paused'
    else if (state.status === 'paused') state.status = 'playing'
  }

  // ----------------------------------------------------------------------
  // 対戦用 (お邪魔ブロックのやり取り)
  // ----------------------------------------------------------------------

  /**
   * 1 連鎖完結後に「これだけ相手に送る」量を消費して返す。
   *
   * 呼び出し側 (`VersusScene`) は本値を相手の `garbageReceived(n)` に流し込む。
   */
  consumePendingGarbage(): number {
    const n = this.pendingGarbageOut
    this.pendingGarbageOut = 0
    return n
  }

  /**
   * 相手から送られたお邪魔ブロックを受け取る (MVP)。
   *
   * MVP 仕様 (Issue #21):
   * - 最上段から下に向かって null セルを探し、ランダム値 1..6 のブロックを最大 `count` 個入れる。
   * - 上が詰まったらそこで打ち切り (gameover にはしない、本実装では妥協)。
   * - 連鎖中・cleared/gameover では消費せず捨てる (本 Issue では簡易化)。
   *
   * バランスは後続 Issue で調整する。
   */
  garbageReceived(count: number): void {
    const state = this.state
    if (state === null) return
    if (state.status !== 'playing') return
    if (this.isChaining) return
    if (count <= 0) return

    const { cols, rows, board } = state
    let placed = 0
    // 上から走査して null セルに詰める (上から積まれる絵)。
    outer: for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (board[r][c] === null) {
          // 1..6 の中からランダム (お邪魔は 7 にはならない、テンポを崩さない範囲)。
          // S7: RNG は DI 可能 (this.rng)。既定は Math.random。
          const v = (Math.floor(this.rng() * 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6
          board[r][c] = v
          placed++
          if (placed >= count) break outer
        }
      }
    }
  }

  /** PIXI の destroy をオーバーライドして state を解放する。 */
  override destroy(options?: Parameters<Container['destroy']>[0]): void {
    this.boardEffects?.destroy(options)
    this.plate?.destroy()
    super.destroy(options)
    this.state = null
    this.renderer = null
    this.boardEffects = null
    this.beaker = null
    this.plate = null
    this.nextPanel = null
  }
}
