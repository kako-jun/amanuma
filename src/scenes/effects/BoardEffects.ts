/**
 * 盤面演出の統括 (Issue #57)。
 *
 * 旧 `PlayerBoard` が直接抱えていた「気泡 emit / 着水波紋 / 盤面シェイク」の
 * 発火責務を 1 モジュールに集約する。`PlayerBoard` は物理・連鎖・スポーン・入力の
 * 進行を司り、演出が要る局面では意味のあるイベント API
 * (`onEnterWater` / `onLand` / `onClear`) を呼ぶだけにする (規律3: 単一責務)。
 *
 * 責務:
 * - `WaterSurface` / `BubbleParticleSystem` / `SplashDropletSystem` (Issue #82)
 *   の所有・生成・破棄
 * - ゲームイベント (spawn / land / clear) → セル座標 → ピクセル座標変換 → 下位演出発火
 * - 盤面セルのシェイク発火 (`ShakeTarget` 経由で `BoardRenderer.shake` に委譲)
 * - 毎フレームの常駐アニメ更新 (`water.update()` / `bubbles.update(deltaMS)`)
 *
 * 設計判断 (docs/architecture.md「盤面演出の統括 (Issue #57)」):
 * - `BoardRenderer` は「盤面・ブロックの描画」という別責務なので BoardEffects は所有しない。
 *   シェイクだけが演出なので `ShakeTarget` インターフェース越しに `shake(row, col)` を委譲する。
 * - SFX (`SoundManager`) はゲームイベント音であり視覚演出層とは別概念のため BoardEffects に含めない
 *   (Issue #57 スコープ外。`PlayerBoard` が引き続き保持する)。
 * - 座標は本 Container ローカル (= 盤面左上 (0,0))。`WaterSurface` / `BubbleParticleSystem` は
 *   従来通り `PlayerBoard` の子レイヤー (盤面と同レイヤー) として addChild される。
 *
 * 注: 演出レイヤーの addChild 順 (盤面 → 水面 → 泡) は `PlayerBoard.initWithState` が
 * レイヤー統括の責務として制御する。BoardEffects は「いつ・どの引数で発火するか」のみを担う。
 */

import { CELL_SIZE } from '../../constants/colors'
import { OVERFLOW_POSITION_KEY } from '../../game/board'
import type { BubbleParticleSystem, RandomSource } from './BubbleParticleSystem'
import type { SplashDropletSystem } from './SplashDropletSystem'
import type { WaterSurface } from './WaterSurface'

/**
 * シェイク委譲先 (= `BoardRenderer`)。
 *
 * BoardEffects は盤面描画そのものは扱わないが、着水セルの横揺れだけは演出なので、
 * 描画レイヤーに対して `shake(row, col)` を投げるための最小インターフェースを受け取る。
 */
export interface ShakeTarget {
  shake(row: number, col: number): void
}

/** 着水 (水面通過) 時の波紋強度 (控えめ)。 */
const WATER_ENTRY_SPLASH_INTENSITY = 0.7
/** land 時の波紋強度 (強め)。 */
const LAND_SPLASH_INTENSITY = 1.0
/** 着水 (水面通過) 時の水滴個数 (Issue #82: 着水泡 3 個から置換)。 */
const WATER_ENTRY_DROPLET_COUNT = 8
/** land 時の泡個数。 */
const LAND_BUBBLE_COUNT = 4
/** clear 1 セルあたりの泡個数。 */
const CLEAR_BUBBLE_COUNT_PER_CELL = 4

/**
 * 環境泡 (Issue #82 第2期) の発生間隔 [ms]。何も起きていない時間にも
 * 水中に「気配」を出すための常駐エミッタ。2.5〜6 秒に 1 回と疎にし、
 * ゲームイベントの泡と混同されない密度に抑える。
 */
export const AMBIENT_BUBBLE_INTERVAL_MIN_MS = 2500
export const AMBIENT_BUBBLE_INTERVAL_MAX_MS = 6000
/** 環境泡 1 回あたりの発生個数の範囲 (1〜3 個)。 */
export const AMBIENT_BUBBLE_COUNT_MIN = 1
export const AMBIENT_BUBBLE_COUNT_MAX = 3

export class BoardEffects {
  private readonly water: WaterSurface
  private readonly bubbles: BubbleParticleSystem
  private readonly droplets: SplashDropletSystem
  private readonly shakeTarget: ShakeTarget
  /** clear イベントで key (= row*cols+col) を (row, col) に戻すための列数。 */
  private readonly cols: number
  /** 盤面の行数。環境泡の発生位置 (水底近く) の導出に使う。 */
  private readonly rows: number
  /** 環境泡スケジューラ専用の rng (泡パーティクル側の rng とは独立)。 */
  private readonly ambientRng: RandomSource
  /** 次の環境泡までの残り時間 [ms]。 */
  private ambientTimerMs: number
  /**
   * 環境泡を出してよいか (プレイ中のみ true)。
   * `PlayerBoard` が毎フレーム state.status から設定する。既定は false:
   * 明示的にプレイ中と伝えられた盤面だけが環境泡を出す (安全側)。
   */
  private ambientActive = false

  /**
   * @param water     水面演出 (PlayerBoard が生成・addChild 済みのものを渡す)。
   * @param bubbles   泡演出 (同上)。
   * @param droplets  水滴しぶき演出 (同上、Issue #82)。
   * @param shakeTarget セルシェイクの委譲先 (= BoardRenderer)。
   * @param cols      盤面の列数。clear positions の key 復元に使う。
   * @param options   rows: 盤面の行数 (環境泡の発生位置用)。
   *                  ambientRng: 環境泡スケジューラの rng (テスト用に注入可)。
   */
  constructor(
    water: WaterSurface,
    bubbles: BubbleParticleSystem,
    droplets: SplashDropletSystem,
    shakeTarget: ShakeTarget,
    cols: number,
    options: { rows?: number; ambientRng?: RandomSource } = {}
  ) {
    this.water = water
    this.bubbles = bubbles
    this.droplets = droplets
    this.shakeTarget = shakeTarget
    this.cols = cols
    this.rows = options.rows ?? 0
    this.ambientRng = options.ambientRng ?? Math.random
    this.ambientTimerMs = this.nextAmbientIntervalMs()
  }

  /** 環境泡の有効/無効を切り替える (PlayerBoard がプレイ状態から毎フレーム設定)。 */
  setAmbientActive(active: boolean): void {
    this.ambientActive = active
  }

  /** 環境泡が有効か (テスト用)。 */
  get isAmbientActive(): boolean {
    return this.ambientActive
  }

  /**
   * 常駐アニメ更新。Ticker から毎フレーム呼ぶ。
   * `state.status` に関わらず水面・泡・水滴の更新は続ける
   * (PlayerBoard 側の判断と一致)。環境泡の新規発生だけは
   * プレイ中 (`setAmbientActive(true)`) の間だけ行う。
   */
  update(deltaMS: number): void {
    this.water.update()
    this.bubbles.update(deltaMS)
    this.droplets.update(deltaMS)
    this.updateAmbient(deltaMS)
  }

  /**
   * 環境泡スケジューラ用の単位抽選。`pickEffectTexture` と同じ防御:
   * 非有限値は中央値 0.5 に落とし、有限値も [0, 1] にクランプする
   * (rng が 1.0 を返しても範囲外の間隔・個数にならないように)。
   */
  private drawAmbientUnit(): number {
    const r = this.ambientRng()
    if (!Number.isFinite(r)) return 0.5
    return Math.min(1, Math.max(0, r))
  }

  /** 次の環境泡までの間隔を抽選する [ms]。 */
  private nextAmbientIntervalMs(): number {
    return (
      AMBIENT_BUBBLE_INTERVAL_MIN_MS +
      this.drawAmbientUnit() *
        (AMBIENT_BUBBLE_INTERVAL_MAX_MS - AMBIENT_BUBBLE_INTERVAL_MIN_MS)
    )
  }

  /**
   * 環境泡スケジューラ (Issue #82 第2期)。
   * プレイ中のみタイマーを進め、満了したらランダムな列の水底近く
   * (最下行の中心) から 1〜3 個の小さな泡を出す。泡の上昇・水面での
   * 消滅は `BubbleParticleSystem` の水中専用ルールにそのまま従う。
   */
  private updateAmbient(deltaMS: number): void {
    if (!this.ambientActive) return
    if (this.rows <= 0 || this.cols <= 0) return
    if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
    this.ambientTimerMs -= deltaMS
    if (this.ambientTimerMs > 0) return
    this.ambientTimerMs = this.nextAmbientIntervalMs()
    const col = Math.min(
      this.cols - 1,
      Math.max(0, Math.floor(this.drawAmbientUnit() * this.cols))
    )
    // 個数は抽選後に [MIN, MAX] へ明示クランプする (単位抽選が 1.0 の
    // とき floor で MAX+1 になるため、抽選側の防御だけでは足りない)。
    const count = Math.min(
      AMBIENT_BUBBLE_COUNT_MAX,
      Math.max(
        AMBIENT_BUBBLE_COUNT_MIN,
        AMBIENT_BUBBLE_COUNT_MIN +
          Math.floor(
            this.drawAmbientUnit() *
              (AMBIENT_BUBBLE_COUNT_MAX - AMBIENT_BUBBLE_COUNT_MIN + 1)
          )
      )
    )
    this.bubbles.emitBubbles({
      x: col * CELL_SIZE + CELL_SIZE / 2,
      y: this.rows * CELL_SIZE - CELL_SIZE / 2,
      kind: 'ambient',
      count,
    })
  }

  /**
   * ブロックが水面 (board y=0) を通過して着水したとき (Issue #68)。
   *
   * スポーン自体はビーカー上空 (board y<0) で起きるため、スポーン時点では
   * 波紋も水滴も出さない。ブロック中心が水面を跨いだ瞬間にここが呼ばれ、
   * 着水として初めて発火する (旧 onSpawn のスプラッシュをこのタイミングに
   * 移したもので、二重発火にはならない)。
   * - 控えめな波紋 (intensity 0.7)。
   * - 水滴しぶき 8 個 (水面 y=0 から上へ跳ね、重力で戻る、Issue #82)。
   *   旧実装の「着水泡 3 個」は泡が水面より上へ昇って見える物理的に
   *   おかしい絵になっていたため廃止した。泡は水中イベント専用。
   */
  onEnterWater(col: number): void {
    const xPx = col * CELL_SIZE + CELL_SIZE / 2
    this.water.splash(xPx, WATER_ENTRY_SPLASH_INTENSITY)
    this.droplets.emitDroplets({
      x: xPx,
      y: 0,
      count: WATER_ENTRY_DROPLET_COUNT,
    })
  }

  /**
   * ブロックが盤面下部 (積層) に着水したとき。
   * - 強めの波紋 (intensity 1.0)。
   * - land 泡 4 個 (着水セル中心から)。
   * - 着水セルの横揺れ。
   */
  onLand(row: number, col: number): void {
    const xPx = col * CELL_SIZE + CELL_SIZE / 2
    const yPx = row * CELL_SIZE + CELL_SIZE / 2
    this.water.splash(xPx, LAND_SPLASH_INTENSITY)
    this.bubbles.emitBubbles({
      x: xPx,
      y: yPx,
      kind: 'land',
      count: LAND_BUBBLE_COUNT,
    })
    this.shakeTarget.shake(row, col)
  }

  /**
   * 所有する演出サブシステム (水面・泡) を破棄する。
   *
   * `PlayerBoard.destroy` から呼ばれる。`WaterSurface` / `BubbleParticleSystem` は
   * PlayerBoard の子に addChild されているが、所有権 (生成・破棄) は BoardEffects に
   * あるため、破棄もここで明示的に行う (Issue #57)。PIXI の child destroy は
   * removeFromParent するため、続く `super.destroy` の children カスケードと二重破棄に
   * ならない。`shakeTarget` (= BoardRenderer) は所有物ではないので破棄しない。
   */
  destroy(
    options?:
      | boolean
      | { children?: boolean; texture?: boolean; textureSource?: boolean }
  ): void {
    this.water.destroy(options)
    this.bubbles.destroy(options)
    this.droplets.destroy(options)
  }

  /**
   * 連鎖 1 ステップで消去が発生したとき。
   * - 消去対象セル (`positions`: key = row*cols+col) ごとに clear 泡 4 個。
   */
  onClear(positions: Set<number>): void {
    for (const key of positions) {
      // はみ出しブロック (Issue #71) は盤面外キー
      // (OVERFLOW_POSITION_KEY) で通知され、(row, col) へ復元できない。
      // 相変化ゴーストは BoardRenderer 側が正しい位置で生成するため、
      // ここでは泡を出さない。
      if (key === OVERFLOW_POSITION_KEY) continue
      const row = Math.floor(key / this.cols)
      const col = key % this.cols
      const xPx = col * CELL_SIZE + CELL_SIZE / 2
      const yPx = row * CELL_SIZE + CELL_SIZE / 2
      this.bubbles.emitBubbles({
        x: xPx,
        y: yPx,
        kind: 'clear',
        count: CLEAR_BUBBLE_COUNT_PER_CELL,
      })
    }
  }
}
