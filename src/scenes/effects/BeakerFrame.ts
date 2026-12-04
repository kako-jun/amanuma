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
 * 【意図的な no-op (Issue #64 nit#3)】`drawBack` / `drawFront` が空なのは
 * 未実装や消し忘れではない。API 互換のための deliberate な no-op であり、
 * ここにベクタ描画を足すと上記の通り写真と競合する。同様に
 * `wallThickness` / `taperPx` / `lipExtensionPx` / `lipHeightPx` の各
 * オプションも互換のため保持しているだけで、現在の描画には一切使わない
 * (本番の呼び出し側 PlayerBoard は boardWidth / boardHeight しか渡さない。
 * 既存テストが getOptions のデフォルト/保持を固定しているため削除せず残す)。
 *
 * 座標系は盤面 (boardWidth × boardHeight) のローカル座標。
 * x: 0 .. boardWidth, y: 0 .. boardHeight が盤面。
 */

import { Graphics } from 'pixi.js'

export interface BeakerOptions {
  /** 内部の盤面幅 (px)。 */
  boardWidth: number
  /** 内部の盤面高さ (px)。 */
  boardHeight: number
  /** ガラスの厚み (px)。互換のため保持するのみで描画には使わない。既定 6。 */
  wallThickness?: number
  /** 底にかけて細くする量 (片側 px)。互換のため保持するのみで描画には使わない。既定 6。 */
  taperPx?: number
  /** 口のリップが盤面より外に張り出す量 (片側 px)。互換のため保持するのみで描画には使わない。既定 12。 */
  lipExtensionPx?: number
  /** リップの高さ (px)。互換のため保持するのみで描画には使わない。既定 8。 */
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
   * 後ろレイヤーを描画する — 意図的な no-op (Issue #64 nit#3)。
   *
   * v1 では水中の青み overlay (台形 + gradient) を描いていたが、v2 以降は
   * 水の色・深さは写実プレートが担う。ここにベクタの青み帯を戻すと写真の
   * 上に矩形の組み合わせが浮くため、clear() だけを行い何も描かない。
   * メソッド自体はレイヤー生成フロー (constructor) の互換のため残す。
   */
  private drawBack(): void {
    this.back.clear()
  }

  /**
   * 前レイヤーを描画する — 意図的な no-op (Issue #64 nit#3)。
   *
   * ガラスの輪郭・反射は写実プレート側の写真が持っている。ここでベクタ
   * 輪郭を重ねると写真とずれた「作り物の枠」が浮くため描かない。
   * drawBack と同じく、互換のための deliberate な no-op。
   */
  private drawFront(): void {
    this.front.clear()
  }
}
