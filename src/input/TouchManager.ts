/**
 * タッチ / マウス入力マネージャ (Issue #20)。
 *
 * 親 Issue #10 の方針:
 *   - バーチャルパッドは採用しない (kako-jun 明示拒否)
 *   - 画面エリアに意味を持たせる
 *
 * ジェスチャとコマンドの対応 (Issue #84 で 4 方向化):
 *   - 下スワイプ (>= 50px、縦支配) → 'drop' (ソフトドロップ)
 *   - 上スワイプ (>= 50px、縦支配) → 'hardDrop' (ハードドロップ)
 *   - タップは落下ブロックの矩形を基準に分類する (下記)。
 *
 * タップ分類の基準 (Issue #84):
 *   - 既定は落下ブロック自体を基準にする。呼び出し側が
 *     `setTapSplitProvider` で落下ブロックの矩形 (canvas CSS px
 *     座標系) を返す provider を設定し、provider が非 null の矩形を
 *     返したタップはブロック基準で判定する。
 *     - x < rect.startPx → 'left'
 *     - x > rect.endPx → 'right'
 *     - 列ストリップ内 (startPx <= x <= endPx):
 *       - y < rect.topPx → 'hardDrop'
 *       - y > rect.bottomPx → 'drop'
 *       - 矩形内 (ブロック自身の上) → 移動しない (コマンドなし)
 *     上下ゾーンは列ストリップ内のみに存在する (誤爆防止の確定仕様)。
 *     ストリップ外のタップは上下位置によらず左右移動になる。
 *   - provider 未設定、または provider が null を返したとき (落下
 *     ブロックが存在しない場面) は、従来の画面 (canvas) 半分ルールに
 *     フォールバックする。provider が例外を投げた場合も同様に、
 *     provider が null を返したものとして半分ルールにフォールバック
 *     する (provider は任意の拡張であり、その失敗で基本入力である
 *     左右移動が失われてはならないため)。
 *     - x < (canvas.clientWidth / 2) → 'left'
 *     - else → 'right'
 *   - スワイプ判定は provider 評価より優先する (フォールバック時も同じ)。
 *
 * PointerEvent (pointerdown / pointermove / pointerup) を購読し、
 * touchstart / mousedown を統一して扱う。
 *
 * 判定アルゴリズム (pointerup 時):
 *   - 縦移動 dy >= swipeThresholdPx かつ |dy| > |dx| → 'drop'
 *   - 縦移動 dy <= -swipeThresholdPx かつ |dy| > |dx| → 'hardDrop'
 *   - それ以外 (移動量が小さい or 横優勢) → 開始位置でタップ分類
 *     (ブロック基準、無ければ画面半分ルール。上記参照)
 *
 * 注: pointerup を見て判定するため、長押しで指を離した時点で発火する。
 * ドラッグ中の予測発火はしない (誤動作回避)。
 */

export type TouchCommand = 'left' | 'right' | 'drop' | 'hardDrop'

export interface TouchManagerOptions {
  /** 下スワイプ判定の最小縦距離 (px)。既定 50。 */
  swipeThresholdPx?: number
}

/** 落下ブロックの矩形 (canvas CSS px 座標系, Issue #84)。 */
export interface TapSplitRect {
  /** ブロックの左端 [px]。 */
  startPx: number
  /** ブロックの右端 [px]。 */
  endPx: number
  /** ブロックの上端 [px]。空中フェーズでは負値になりうる。 */
  topPx: number
  /** ブロックの下端 [px]。 */
  bottomPx: number
}

/**
 * タップ分類の基準矩形 provider (Issue #84)。
 *
 * 引数は canvas の CSS 幅・高 [px]。落下ブロックが存在すればその矩形を
 * 返し、存在しなければ null を返す (null のときはタップが画面半分ルールに
 * フォールバックする)。provider が例外を投げた場合も、null を返した
 * ものとして画面半分ルールにフォールバックする。pointerup のたびに
 * 評価されるため、呼び出し側は最新状態を参照する closure を渡せばよい。
 */
export type TapSplitProvider = (
  canvasWidthPx: number,
  canvasHeightPx: number
) => TapSplitRect | null

interface ActivePointer {
  id: number
  startX: number
  startY: number
  currentX: number
  currentY: number
}

export class TouchManager {
  private readonly handlers: Set<(cmd: TouchCommand) => void> = new Set()
  private canvas: HTMLCanvasElement | null = null
  private active: ActivePointer | null = null
  private tapSplitProvider: TapSplitProvider | null = null
  private readonly swipeThresholdPx: number

  constructor(options: TouchManagerOptions = {}) {
    this.swipeThresholdPx = options.swipeThresholdPx ?? 50
  }

  // ---- ハンドラ群 ----

  private readonly onPointerDown = (event: Event): void => {
    const e = event as PointerEvent
    // 既に追跡中のポインタがあれば 2 本目以降は無視 (ピンチ等を解釈しない)。
    if (this.active !== null) return
    const rect = this.getRect()
    if (rect === null) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    this.active = {
      id: e.pointerId,
      startX: x,
      startY: y,
      currentX: x,
      currentY: y,
    }
    // canvas が pointer capture 対応してれば取得 (テスト環境では未定義の場合がある)。
    if (
      this.canvas !== null &&
      typeof this.canvas.setPointerCapture === 'function'
    ) {
      try {
        this.canvas.setPointerCapture(e.pointerId)
      } catch {
        // capture 不可な環境では無視。
      }
    }
  }

  private readonly onPointerMove = (event: Event): void => {
    const e = event as PointerEvent
    if (this.active === null || this.active.id !== e.pointerId) return
    const rect = this.getRect()
    if (rect === null) return
    this.active.currentX = e.clientX - rect.left
    this.active.currentY = e.clientY - rect.top
  }

  private readonly onPointerUp = (event: Event): void => {
    const e = event as PointerEvent
    const active = this.active
    if (active === null || active.id !== e.pointerId) return
    // capture 解放 (失敗しても気にしない)。
    if (
      this.canvas !== null &&
      typeof this.canvas.releasePointerCapture === 'function'
    ) {
      try {
        this.canvas.releasePointerCapture(e.pointerId)
      } catch {
        // 無視。
      }
    }

    const dx = active.currentX - active.startX
    const dy = active.currentY - active.startY

    this.active = null

    const cmd = this.classifyGesture(active.startX, active.startY, dx, dy)
    if (cmd === null) return
    for (const h of [...this.handlers]) {
      h(cmd)
    }
  }

  private readonly onPointerCancel = (event: Event): void => {
    const e = event as PointerEvent
    if (this.active !== null && this.active.id === e.pointerId) {
      this.active = null
    }
  }

  // ---- public API ----

  attach(canvas: HTMLCanvasElement): void {
    if (this.canvas !== null) {
      this.detach()
    }
    this.canvas = canvas
    canvas.addEventListener('pointerdown', this.onPointerDown)
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
  }

  detach(): void {
    const canvas = this.canvas
    if (canvas === null) return
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerCancel)
    this.canvas = null
    this.active = null
  }

  /**
   * タップ分類の基準矩形 provider を設定する (Issue #84)。
   *
   * シーン切り替え時に呼び出し側 (main.ts) が設定する。null を渡すと
   * provider を解除し、左右判定は画面半分ルールに戻る。
   */
  setTapSplitProvider(provider: TapSplitProvider | null): void {
    this.tapSplitProvider = provider
  }

  onCommand(handler: (cmd: TouchCommand) => void): () => void {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  /** テスト用フック。 */
  get handlerCount(): number {
    return this.handlers.size
  }

  // ---- private ----

  /**
   * ジェスチャ分類。
   *
   * - 下スワイプ: dy >= threshold かつ |dy| > |dx| → 'drop'
   * - 上スワイプ: dy <= -threshold かつ |dy| > |dx| → 'hardDrop'
   *   (Issue #84 で追加。従来はコマンドなしだった方向)
   * - それ以外はタップとして開始位置で分類する (Issue #84):
   *   - provider が落下ブロックの矩形を返したらブロック基準:
   *     矩形より左 → 'left'、右 → 'right'、列ストリップ内で矩形より
   *     上 → 'hardDrop'、下 → 'drop'、矩形内 → null (移動しない)。
   *     上下ゾーンは列ストリップ内のみ (ストリップ外は上下によらず左右)。
   *   - provider 未設定 / null 返却時、および provider が例外を投げた
   *     場合は画面半分ルールにフォールバック:
   *     x が左半分 (canvas 幅の半分未満) → 'left'、右半分 → 'right'
   *
   * canvas 幅が取れない場合 (rect 未取得) は null を返す。
   */
  private classifyGesture(
    startX: number,
    startY: number,
    dx: number,
    dy: number
  ): TouchCommand | null {
    if (dy >= this.swipeThresholdPx && Math.abs(dy) > Math.abs(dx)) {
      return 'drop'
    }
    if (dy <= -this.swipeThresholdPx && Math.abs(dy) > Math.abs(dx)) {
      return 'hardDrop'
    }
    const rect = this.getRect()
    if (rect === null) return null
    if (this.tapSplitProvider !== null) {
      let blockRect: TapSplitRect | null = null
      try {
        blockRect = this.tapSplitProvider(rect.width, rect.height)
      } catch {
        // provider は任意の拡張なので、その例外で基本入力 (左右移動) を
        // 失わせない。例外は null 返却として扱い、下の半分ルールに落とす。
        blockRect = null
      }
      if (blockRect !== null) {
        if (startX < blockRect.startPx) return 'left'
        if (startX > blockRect.endPx) return 'right'
        // 列ストリップ内: 上下ゾーンはここでのみ判定する (誤爆防止)。
        if (startY < blockRect.topPx) return 'hardDrop'
        if (startY > blockRect.bottomPx) return 'drop'
        return null
      }
    }
    const halfWidth = rect.width / 2
    return startX < halfWidth ? 'left' : 'right'
  }

  /** canvas の表示矩形を取得。canvas 未 attach なら null。 */
  private getRect(): DOMRect | null {
    if (this.canvas === null) return null
    return this.canvas.getBoundingClientRect()
  }
}
