/**
 * シーン管理 (Issue #21)。
 *
 * 全シーンは 1 枚の巨大「宇宙誌面」コンテナ (`world`) の中に配置される。
 * 各シーンは誌面上の **異なる絶対座標** に置かれ、`navigateTo(key)` で
 * カメラをその位置へ **即座に** 切り替える。
 *
 * 設計メモ:
 * - 画面切り替えにパン＆ズーム等の遷移アニメーションは付けない
 *   (kako の指示で撤去。旧実装は cubicInOut tween で 800ms かけて
 *   カメラを左右にパンしていた)。`navigateTo` は同期的にカメラを
 *   スナップし、解決済み Promise を返す。
 * - `viewport*` は Application の canvas サイズ。誌面 → 画面への変換に使う。
 * - 「カメラが向く座標」は誌面ローカル座標。`applyCamera()` で `world.x/y/scale` を計算する。
 */
import { Container } from 'pixi.js'

export interface SceneTransform {
  /** 誌面ローカル座標 (camera が指すべき中心)。 */
  x: number
  y: number
  /** ズーム倍率 (1.0 = 等倍)。 */
  scale: number
}

export type SceneKey =
  | 'title'
  | 'single'
  | 'battle'
  | 'result'
  | 'options'
  | 'replay'
  | 'howto'

export class SceneManager {
  /** 巨大誌面コンテナ。各シーンの親。 */
  readonly world: Container
  private currentKey: SceneKey = 'title'
  private camera: SceneTransform = { x: 0, y: 0, scale: 1 }
  private readonly transforms: Map<SceneKey, SceneTransform> = new Map()

  constructor(
    private viewportWidth: number,
    private viewportHeight: number
  ) {
    this.world = new Container()
    this.applyCamera()
  }

  /**
   * ビューポート寸法を変更し、現在のカメラで再配置する (Issue #75)。
   *
   * 縦持ちシングルプレイの縦レイアウトなど、ビュー寸法が動的に変わる
   * 場合に使う。カメラの誌面座標は変えず、画面中心への写像だけを
   * 新しい寸法で計算し直すため、シーン遷移状態は壊れない。
   */
  setViewport(viewportWidth: number, viewportHeight: number): void {
    this.viewportWidth = viewportWidth
    this.viewportHeight = viewportHeight
    this.applyCamera()
  }

  /** 各シーンの誌面上の絶対位置を登録する。 */
  registerScene(key: SceneKey, transform: SceneTransform): void {
    this.transforms.set(key, { ...transform })
  }

  /** 現在のシーンキー。 */
  get current(): SceneKey {
    return this.currentKey
  }

  /** 現在のカメラ状態 (テスト用にコピーを返す)。 */
  getCamera(): SceneTransform {
    return { ...this.camera }
  }

  /**
   * カメラを `key` の位置へ即座に切り替える (遷移アニメーションなし)。
   *
   * - 未登録の key ならカメラは動かさず即解決する (エラーは throw しない。
   *   呼び出し順 (registerScene → navigateTo) を守れば起きない)。
   * - 戻り値の Promise はカメラ切り替え完了後に解決する (即時なので
   *   呼び出し時点で切り替えは終わっている)。
   */
  navigateTo(key: SceneKey): Promise<void> {
    const target = this.transforms.get(key)
    this.currentKey = key
    if (target !== undefined) {
      this.camera = { ...target }
      this.applyCamera()
    }
    return Promise.resolve()
  }

  /**
   * 現在のカメラ状態から `world` の x/y/scale を再計算する。
   *
   * カメラ中心 (`camera.x`, `camera.y`) がビューポート中心に来るように
   * `world` を平行移動 + スケールする。
   *
   * ```
   * world.scale = camera.scale
   * world.x = viewportWidth/2 - camera.x * camera.scale
   * world.y = viewportHeight/2 - camera.y * camera.scale
   * ```
   */
  private applyCamera(): void {
    this.world.scale.set(this.camera.scale)
    this.world.x = this.viewportWidth / 2 - this.camera.x * this.camera.scale
    this.world.y = this.viewportHeight / 2 - this.camera.y * this.camera.scale
  }
}
