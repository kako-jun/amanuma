/**
 * ビーカー (理科実験用ガラス容器) のシルエット描画 (Issue #31)。
 *
 * amanuma の盤面は四角い枠ではなく、ビーカー型のガラス容器の中で行う
 * 水中落ち物パズルである。本クラスは盤面 (BoardRenderer) の前後に
 * 「水中の青み overlay」「ガラスの輪郭・ハイライト」を描画する。
 *
 * レイヤー構成 (奥 → 手前):
 *   - back  : 水中の青み (盤面の下に置く)
 *   - 盤面 / 水面 / 泡 (本クラスの外側)
 *   - front : ガラスの輪郭・反射・口のリップ (盤面の上に置く)
 *
 * v2 ビジュアル以降: ガラス・水・光の質感は写実プレート
 * (`BeakerPlate` の写真スプライト) が担う。本クラスがベクタ描画で
 * 水の青みやガラス輪郭を描くと写真の上に「矩形の組み合わせ」が
 * 浮いてしまうため、back / front ともに意図的に何も描かない。
 * レイヤーの受け口 (getBackLayer / getFrontLayer) とライフサイクルは
 * 互換のため残してある。
 *
 * 形状は「口広・底細の台形」。`taperPx` で片側の細りを指定する。
 * 盤面 (boardWidth × boardHeight) のローカル座標系で描画する。
 * x: 0 .. boardWidth, y: 0 .. boardHeight が盤面。
 * y: -lipHeightPx .. 0 がビーカーの口のリップ部分。
 */

import { Graphics } from 'pixi.js'

export interface BeakerOptions {
  /** 内部の盤面幅 (px)。 */
  boardWidth: number
  /** 内部の盤面高さ (px)。 */
  boardHeight: number
  /** ガラスの厚み (px)。輪郭線の太さに使う。既定 6。 */
  wallThickness?: number
  /** 底にかけて細くする量 (片側 px)。既定 6。 */
  taperPx?: number
  /** 口のリップが盤面より外に張り出す量 (片側 px)。既定 12。 */
  lipExtensionPx?: number
  /** リップの高さ (px)。既定 8。 */
  lipHeightPx?: number
}

const DEFAULT_WALL_THICKNESS = 6
const DEFAULT_TAPER_PX = 6
const DEFAULT_LIP_EXTENSION_PX = 12
const DEFAULT_LIP_HEIGHT_PX = 8

/**
 * ビーカーシルエット。`back` / `front` の 2 つの Graphics を保持する。
 *
 * N20: 以前は `Container` を継承していたが、自身を表示木に挿入することはなく、
 * `back` / `front` を **独立した Graphics として親 (PlayerBoard) が直接 addChild する**
 * 設計だったため、Container 継承は無意味でかつ二重 destroy の罠を生んでいた。
 * 本クラスは「2 枚の Graphics を生成・描画・破棄する純粋なホルダ」とし、
 * PIXI の表示木からは独立させる (plain class)。
 *
 * BoardRenderer / WaterSurface / BubbleParticleSystem を間に挟むためのレイヤー順
 * 制御は引き続き呼び出し側 (PlayerBoard) の責務。
 */
export class BeakerFrame {
  private readonly back: Graphics
  private readonly front: Graphics
  private readonly opts: Required<BeakerOptions>
  /** PIXI 互換の `children` プロパティ (内部木は持たないので常に空)。テスト後方互換用。 */
  readonly children: ReadonlyArray<never> = []

  constructor(opts: BeakerOptions) {
    this.opts = {
      boardWidth: opts.boardWidth,
      boardHeight: opts.boardHeight,
      wallThickness: opts.wallThickness ?? DEFAULT_WALL_THICKNESS,
      taperPx: opts.taperPx ?? DEFAULT_TAPER_PX,
      lipExtensionPx: opts.lipExtensionPx ?? DEFAULT_LIP_EXTENSION_PX,
      lipHeightPx: opts.lipHeightPx ?? DEFAULT_LIP_HEIGHT_PX,
    }
    this.back = new Graphics()
    this.front = new Graphics()
    this.drawBack()
    this.drawFront()
  }

  /** 後ろレイヤー (水中の青み overlay)。BoardRenderer の下に置く。 */
  getBackLayer(): Graphics {
    return this.back
  }

  /** 前レイヤー (ガラスの輪郭・ハイライト)。BoardRenderer の上に置く。 */
  getFrontLayer(): Graphics {
    return this.front
  }

  /** 設定値の取得 (テスト・デバッグ用)。 */
  getOptions(): Readonly<Required<BeakerOptions>> {
    return this.opts
  }

  /**
   * 2 枚の Graphics を destroy する (N20)。
   *
   * 旧 API (Container 派生時) は `destroy({ children: true })` の形で呼ばれていたが、
   * plain class になった本実装では引数は無視する (互換のため受け取りだけする)。
   * back / front は親 (PlayerBoard) の表示木から `removeChild` 相当で外れた後、
   * 本メソッドで明示破棄する。
   */
  destroy(_options?: unknown): void {
    void _options
    if (!this.back.destroyed) this.back.destroy()
    if (!this.front.destroyed) this.front.destroy()
  }

  // ----------------------------------------------------------------------
  // private
  // ----------------------------------------------------------------------

  /**
   * 水中の青み overlay を `back` に描画する。
   *
   * 台形 (上辺 = boardWidth、下辺 = boardWidth - taperPx*2) を Cyan で
   * 薄く塗り、上下に追加の rect を重ねて擬似的に上→明・下→暗の gradient を出す。
   */
  private drawBack(): void {
    // v2: 水の色・深さは写実プレートが担う。ベクタの青み帯は描かない。
    this.back.clear()
  }

  /**
   * ガラスの輪郭・口のリップ・ハイライト・影を `front` に描画する。
   */
  private drawFront(): void {
    // v2: ガラスの輪郭・反射は写実プレート側の写真が持っている。
    // ここでベクタ輪郭を重ねると写真とずれた「作り物の枠」が浮くため描かない。
    this.front.clear()
  }
}
