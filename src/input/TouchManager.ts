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
 *   - 2 本指のひねり (Issue #110): 2 点間ベクトルの累積角度変化が
 *     +45° を超えたら 'rotateRight'、-45° を下回ったら 'rotateLeft' を
 *     1 回発火し、基準を取り直す。2 本指の間は単独タッチのタップ /
 *     スワイプ分類を抑止し、残りの指も全て離れるまで単独ジェスチャへ
 *     復帰させない。
 *   - 2 本指ドラッグも同じ 2 本指ジェスチャの一部 (Issue #142):
 *     2 本指の組の重心の水平移動量を累積し、+50px を超えたら
 *     'rotateRight'、-50px を下回ったら 'rotateLeft' を 1 回発火する。
 *     ひねりとドラッグのどちらが発火しても、両方の累積をリセットし
 *     基準 (角度・重心) を現在位置で取り直す。判定は角度を先に評価し、
 *     1 回の更新で発火は最大 1 回。縦方向だけのドラッグは水平成分が
 *     ほぼ 0 のため発火しない (横成分のみを数え、縦支配の打ち消しは
 *     単独スワイプと違って行わない)。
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
 * 注: 通常コマンドは pointerup を見て判定するため、指を離した時点で
 * 発火する。ドラッグ中の予測発火はしない (誤動作回避)。
 *
 * 長押しソフトドロップ (Issue #105):
 *   - ブロックより下のゾーンを押したままにすると「押している間だけ
 *     加速」しなければならないが、pointerup 判定だけでは押下中は何も
 *     起きず、離した瞬間に 1 回だけ 'drop' が発火して着地まで加速が
 *     持続してしまう (ラッチ式 tryDrop のため)。これが Issue #105 の
 *     「長押し加速が効かない」現象。
 *   - 対策として、pointerdown から `dropHoldDelayMs` の間、開始位置から
 *     スワイプ閾値以上動かずに押され続けた場合に限り、開始位置を
 *     タップ分類 (dx = dy = 0) して 'drop' ゾーンなら 'dropStart' を
 *     発火し、ポインタ終了 (up / cancel / blur / detach) で 'dropEnd'
 *     を発火する対コマンドにする。受け手 (PlayerBoard) は dropStart /
 *     dropEnd の間だけ、その落下ブロックに対して高速落下を適用する。
 *   - provider の評価回数・タイミングに関する既存仕様 (pointerup ごとに
 *     1 回、up 時点の矩形で分類) を壊さないため、provider は pointerdown
 *     では呼ばない。長押し判定はタイマー経由でのみ provider を評価する
 *     (通常のタップ/スワイプはタイマー満了前に終わるため評価回数は
 *     従来通り pointerup の 1 回だけ)。
 *   - dropStart が発火したジェスチャでは、pointerup 時のタップ分類が
 *     'drop' になっても再発火しない (長押しで既に加速済みの区間に
 *     着地まで持続するラッチを重ねないため)。下スワイプとして分類
 *     された場合は従来通り 'drop' を発火する (スワイプは離散操作)。
 *   - 上ゾーンの長押しでは dropStart は発火しない。ハードドロップは
 *     従来通り pointerup で 1 回だけ発火し、長押しで連発しない。
 *
 * 領域 (リージョン) 分割 (Issue #142、対戦のローカル 2 人プレイ):
 *   - `setRegionResolver` で「押下位置 → 領域 id」の解決関数を設定すると、
 *     ポインタは押下時に領域へ固定され、以後そのポインタの move / up /
 *     cancel は押下時の領域のまま処理される (途中で境界を跨いでも
 *     変わらない)。
 *   - ジェスチャ状態 (単独ポインタ、マルチタッチ、ひねり、長押し
 *     タイマー) は領域ごとに独立したコンテキストで保持する。そのため
 *     2 本指の組は同一領域内でのみ成立し、別領域のポインタ同士が組に
 *     なることはない。異なる領域の単独ジェスチャは同時並行で進む。
 *   - コマンドは `handler(cmd, regionId)` の形で通知される。領域を
 *     使わない呼び出し側は第 2 引数を無視すれば従来通り動く。
 *   - resolver 未設定 / resolver が null を返す / resolver が例外を
 *     投げる場合は既定領域 (`DEFAULT_TOUCH_REGION`) に倒す (provider と
 *     同じフェイルセーフ方針: 解決関数の失敗で基本入力を失わせない)。
 *   - タップ分類 provider も領域ごとに登録できる
 *     (`setTapSplitProviderForRegion`)。`setTapSplitProvider` は既定
 *     領域の provider を設定する従来 API のまま。
 *   - `setRegionResolver(null)` は全領域の状態 (コンテキスト、ポインタ
 *     割り当て、領域別 provider) をリセットする。シーン切り替え時の
 *     漏れ防止用で、長押し中の領域には 'dropEnd' を発火してから消す
 *     (blur と同じ扱い)。
 */

export type TouchCommand =
  | 'left'
  | 'right'
  | 'drop'
  | 'hardDrop'
  | 'dropStart'
  | 'dropEnd'
  | 'rotateLeft'
  | 'rotateRight'

/**
 * 2 本指ひねりの回転発火閾値 [rad] (Issue #110)。
 * 2 点間ベクトルの累積角度変化が ±45° を超えたら、その方向へ 1 回転
 * 発火し、基準角度を取り直す。
 */
export const TWIST_ROTATE_THRESHOLD_RAD = Math.PI / 4

/**
 * 2 本指ドラッグの回転発火閾値 [px] (Issue #142)。
 * 2 本指の組の重心の累積水平移動量が ±50px を超えたら、その方向へ
 * 1 回転発火し、基準重心を取り直す。
 */
export const TWIST_DRAG_THRESHOLD_PX = 50

/** 領域 resolver が未設定 / 解決不能なときに使う既定の領域 id。 */
export const DEFAULT_TOUCH_REGION = 'default'

/**
 * 押下位置から領域 id を解決する関数 (Issue #142)。
 *
 * 引数は canvas CSS px 座標系の押下位置と canvas の CSS 幅・高。
 * 領域 id を返せばその領域、null を返せば既定領域に倒す。例外を
 * 投げた場合も既定領域として扱う。
 */
export type TouchRegionResolver = (
  x: number,
  y: number,
  canvasWidthPx: number,
  canvasHeightPx: number
) => string | null

export interface TouchManagerOptions {
  /** 下スワイプ判定の最小縦距離 (px)。既定 50。 */
  swipeThresholdPx?: number
  /**
   * 長押しソフトドロップの開始までの押下時間 (ms, Issue #105)。
   * 既定 100。この時間だけ開始位置付近で押され続けると 'dropStart'。
   */
  dropHoldDelayMs?: number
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
 * 評価されるため、呼び出し側は最新状態を参照する closure を渡せばよい
 * (Issue #105 以降は長押し判定のタイマー満了時にも評価されうる)。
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
  /** 長押しソフトドロップ中か (Issue #105)。dropStart 発火済みなら true。 */
  dropHold: boolean
}

/** ひねり判定中の 2 本指の現在位置 (canvas 座標系, Issue #110)。 */
interface TwistPointers {
  /** ひねりの組をなす 2 本の pointerId (押下順)。 */
  ids: [number, number]
  /** 直近に観測した 2 点間ベクトルの角度 [rad]。 */
  lastAngle: number
  /** 基準角度からの累積角度変化 [rad] (画面座標系で + が時計回り)。 */
  cumulative: number
  /** 直近に観測した 2 点の重心の x 座標 [px] (Issue #142)。 */
  lastCentroidX: number
  /** 基準重心からの累積水平移動量 [px] (Issue #142)。+ が右方向。 */
  dragCumulative: number
}

/**
 * 領域ごとのジェスチャ状態 (Issue #142)。
 *
 * 従来は TouchManager 全体で 1 組だけ持っていた状態を、領域ごとに
 * 切り分けたもの。領域を跨いだポインタ同士は互いに影響しない。
 */
interface RegionContext {
  active: ActivePointer | null
  /**
   * マルチタッチ中か (Issue #110)。2 本目が押された時点から、全ポインタが
   * 離れるまで true。この間は単独タッチのタップ/スワイプ分類を抑止する。
   */
  multiTouch: boolean
  /** 現在押下中の全ポインタの現在位置 (マルチタッチ追跡用, Issue #110)。 */
  downPointers: Map<number, { x: number; y: number }>
  /** 2 本指ひねりの判定状態 (Issue #110)。2 本未満では null。 */
  twist: TwistPointers | null
  /** 長押し判定タイマー (Issue #105)。押下中のみ存在する。 */
  holdTimer: ReturnType<typeof setTimeout> | null
}

function createRegionContext(): RegionContext {
  return {
    active: null,
    multiTouch: false,
    downPointers: new Map(),
    twist: null,
    holdTimer: null,
  }
}

export class TouchManager {
  private readonly handlers: Set<
    (cmd: TouchCommand, regionId: string) => void
  > = new Set()
  private canvas: HTMLCanvasElement | null = null
  /** 領域 id → ジェスチャ状態 (遅延生成, Issue #142)。 */
  private readonly contexts = new Map<string, RegionContext>()
  /** pointerId → 押下時に固定された領域 id (Issue #142)。 */
  private readonly pointerRegions = new Map<number, string>()
  /** 領域 id → タップ分類 provider (Issue #142)。 */
  private readonly tapSplitProviders = new Map<string, TapSplitProvider>()
  private regionResolver: TouchRegionResolver | null = null
  private readonly swipeThresholdPx: number
  private readonly dropHoldDelayMs: number
  /** blur 監視先の window (attach 中のみ, Issue #105)。 */
  private blurWindow: Window | null = null

  constructor(options: TouchManagerOptions = {}) {
    this.swipeThresholdPx = options.swipeThresholdPx ?? 50
    this.dropHoldDelayMs = options.dropHoldDelayMs ?? 100
  }

  // ---- 領域まわり ----

  /** 領域のコンテキストを取得する (無ければ作る)。 */
  private contextFor(regionId: string): RegionContext {
    let ctx = this.contexts.get(regionId)
    if (ctx === undefined) {
      ctx = createRegionContext()
      this.contexts.set(regionId, ctx)
    }
    return ctx
  }

  /**
   * 押下位置から領域 id を解決する (Issue #142)。
   * resolver 未設定 / null 返却 / 例外のいずれでも既定領域に倒す。
   */
  private resolveRegion(x: number, y: number, rect: DOMRect): string {
    if (this.regionResolver === null) return DEFAULT_TOUCH_REGION
    try {
      return (
        this.regionResolver(x, y, rect.width, rect.height) ??
        DEFAULT_TOUCH_REGION
      )
    } catch {
      // resolver は任意の拡張なので、その例外で基本入力を失わせない。
      return DEFAULT_TOUCH_REGION
    }
  }

  /**
   * 全領域のジェスチャ状態を破棄する (Issue #142)。
   * 長押し中の領域には先に 'dropEnd' を発火し、加速を残さない
   * (Issue #105 の blur / detach と同じ扱い)。provider は消さない。
   */
  private clearAllContexts(): void {
    for (const [regionId, ctx] of [...this.contexts]) {
      this.endActivePointer(ctx, regionId)
    }
    this.contexts.clear()
    this.pointerRegions.clear()
  }

  // ---- ハンドラ群 ----

  private readonly onPointerDown = (event: Event): void => {
    const e = event as PointerEvent
    const rect = this.getRect()
    if (rect === null) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    // 領域は押下時に固定し、ポインタが生きている間は変えない (Issue #142)。
    const regionId = this.resolveRegion(x, y, rect)
    this.pointerRegions.set(e.pointerId, regionId)
    const ctx = this.contextFor(regionId)
    // マルチタッチ追跡 (Issue #110): 押下中のポインタは全て記録する。
    ctx.downPointers.set(e.pointerId, { x, y })
    if (ctx.downPointers.size >= 2) {
      // 2 本目以降: 単独タッチの分類を抑止し、ひねり判定へ移る。
      // 進行中の単独ジェスチャ (長押し含む) はここで打ち切る。
      if (ctx.active !== null) this.endActivePointer(ctx, regionId)
      ctx.multiTouch = true
      this.refreshTwistPair(ctx)
      return
    }
    if (ctx.multiTouch) return
    // 既に追跡中のポインタがあれば単独ジェスチャとしては扱わない。
    if (ctx.active !== null) return
    ctx.active = {
      id: e.pointerId,
      startX: x,
      startY: y,
      currentX: x,
      currentY: y,
      dropHold: false,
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
    // 長押しソフトドロップの判定タイマーを開始する (Issue #105)。
    this.startHoldTimer(ctx, regionId, e.pointerId)
  }

  private readonly onPointerMove = (event: Event): void => {
    const e = event as PointerEvent
    const regionId = this.pointerRegions.get(e.pointerId)
    if (regionId === undefined) return
    const ctx = this.contexts.get(regionId)
    if (ctx === undefined) return
    const rect = this.getRect()
    if (rect === null) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    // マルチタッチ中はひねり判定だけを進める (Issue #110)。
    if (ctx.downPointers.has(e.pointerId)) {
      ctx.downPointers.set(e.pointerId, { x, y })
      if (ctx.multiTouch) {
        this.updateTwist(ctx, regionId)
        return
      }
    }
    if (ctx.active === null || ctx.active.id !== e.pointerId) return
    ctx.active.currentX = x
    ctx.active.currentY = y
    // 開始位置からスワイプ閾値以上動いたら「長押し」ではなく
    // スワイプ/ドラッグとして扱い、長押し判定を取り消す (Issue #105)。
    // dropStart 発火後の移動は取り消さない (離すまで加速が続く)。
    if (
      ctx.holdTimer !== null &&
      (Math.abs(ctx.active.currentX - ctx.active.startX) >=
        this.swipeThresholdPx ||
        Math.abs(ctx.active.currentY - ctx.active.startY) >=
          this.swipeThresholdPx)
    ) {
      this.clearHoldTimer(ctx)
    }
  }

  private readonly onPointerUp = (event: Event): void => {
    const e = event as PointerEvent
    const regionId = this.pointerRegions.get(e.pointerId)
    if (regionId === undefined) return
    const ctx = this.contexts.get(regionId)
    if (ctx === undefined) {
      this.pointerRegions.delete(e.pointerId)
      return
    }
    // pointerup はそのポインタの終端なので、領域割り当てはここで外す。
    this.pointerRegions.delete(e.pointerId)
    // マルチタッチ中の pointerup は分類しない (Issue #110)。残りの
    // ポインタも単独ジェスチャには復帰させず、全て離れたら通常へ戻る。
    const wasMultiTouch = ctx.multiTouch
    if (ctx.downPointers.has(e.pointerId)) {
      ctx.downPointers.delete(e.pointerId)
      // 2 本以上残る場合は組を作り直す (PR #127 レビュー): 組の指が
      // 離れても残りの指同士でひねりを継続できるようにするため。
      // refreshTwistPair は組の構成が同じなら累積を保持する。
      if (ctx.downPointers.size >= 2) {
        this.refreshTwistPair(ctx)
      } else {
        ctx.twist = null
      }
      if (ctx.downPointers.size === 0) ctx.multiTouch = false
    }
    if (wasMultiTouch) return
    const active = ctx.active
    if (active === null || active.id !== e.pointerId) return
    this.clearHoldTimer(ctx)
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
    const wasDropHold = active.dropHold

    ctx.active = null

    // 長押し中だった場合は先に加速を止める (Issue #105)。
    if (wasDropHold) this.dispatch('dropEnd', regionId)

    const cmd = this.classifyGesture(
      regionId,
      active.startX,
      active.startY,
      dx,
      dy
    )
    if (cmd === null) return
    // 長押しで加速済みのタップを、離した瞬間の 'drop' (着地まで持続する
    // ラッチ) として再発火しない。下スワイプの 'drop' は離散操作として
    // 従来通り発火する (Issue #105)。
    const isDownSwipe =
      dy >= this.swipeThresholdPx && Math.abs(dy) > Math.abs(dx)
    if (wasDropHold && cmd === 'drop' && !isDownSwipe) return
    this.dispatch(cmd, regionId)
  }

  private readonly onPointerCancel = (event: Event): void => {
    const e = event as PointerEvent
    const regionId = this.pointerRegions.get(e.pointerId)
    if (regionId === undefined) return
    const ctx = this.contexts.get(regionId)
    this.pointerRegions.delete(e.pointerId)
    if (ctx === undefined) return
    if (ctx.downPointers.has(e.pointerId)) {
      ctx.downPointers.delete(e.pointerId)
      // pointerup と同じく、2 本以上残れば組を作り直す (PR #127 レビュー)。
      if (ctx.downPointers.size >= 2) {
        this.refreshTwistPair(ctx)
      } else {
        ctx.twist = null
      }
      if (ctx.downPointers.size === 0) ctx.multiTouch = false
    }
    if (ctx.active !== null && ctx.active.id === e.pointerId) {
      this.endActivePointer(ctx, regionId)
    }
  }

  /**
   * ウィンドウのフォーカス喪失 (Issue #105)。
   *
   * blur 中は pointerup が届かないことがあり、長押し加速が付いたまま
   * 残るのを防ぐため、追跡中ポインタを pointercancel と同等に打ち切る。
   * 領域分割 (Issue #142) 後は全領域のコンテキストを破棄する。
   */
  private readonly onWindowBlur = (): void => {
    this.clearAllContexts()
  }

  /**
   * ひねりの組 (押下順の最初の 2 本) を現在位置から作り直す (Issue #110)。
   *
   * 2 本目以降の押下時と、指が離れて 2 本以上残ったときに呼ばれる。
   * 組の構成が変わった場合だけ基準角度を取り直し累積をリセットする。
   * 構成が同じなら (3 本目が加わっただけの場合) 累積と基準は保持し、
   * 進行中のひねりを捨てない (PR #127 レビュー)。逆に、組の指が離れて
   * 別の指が組に入った場合は、旧組の累積を持ち越さず新しい組の現在
   * 角度を基準に取り直す (陳腐化した組のまま updateTwist が永久に
   * early-return するデッドゾーンの解消)。
   */
  private refreshTwistPair(ctx: RegionContext): void {
    const ids = [...ctx.downPointers.keys()]
    if (ids.length < 2) {
      ctx.twist = null
      return
    }
    const pair: [number, number] = [ids[0], ids[1]]
    if (
      ctx.twist !== null &&
      ctx.twist.ids[0] === pair[0] &&
      ctx.twist.ids[1] === pair[1]
    ) {
      return
    }
    const a = ctx.downPointers.get(pair[0])!
    const b = ctx.downPointers.get(pair[1])!
    ctx.twist = {
      ids: pair,
      lastAngle: Math.atan2(b.y - a.y, b.x - a.x),
      cumulative: 0,
      // ドラッグ判定 (Issue #142) も角度と同じく、新しい組では基準
      // 重心を取り直し累積をリセットする。構成が同じ場合は上の
      // early-return で両方とも保持される。
      lastCentroidX: (a.x + b.x) / 2,
      dragCumulative: 0,
    }
  }

  /**
   * ひねりの角度変化と 2 本指ドラッグを進める (Issue #110 / #142)。
   *
   * 2 点間ベクトルの角度の増分を累積し、+45° 超で 'rotateRight'
   * (画面上時計回り)、-45° 未満で 'rotateLeft' を 1 回発火して
   * 累積をリセットする (基準角度の取り直し)。角度の増分は
   * [-π, π] へ丸めて ±180° 付近の巻き戻しを誤検出しない。
   *
   * ドラッグ (Issue #142) は 2 点の重心の水平移動量を累積し、
   * +50px 超で 'rotateRight'、-50px 未満で 'rotateLeft' を発火する。
   * 評価は角度を先に行い、どちらが発火しても両方の累積をリセットし
   * 基準 (角度・重心) を現在位置で取り直すため、1 回の更新で発火は
   * 最大 1 回になる。組以外の指の move では組の位置が変わらないため、
   * 角度にも重心にも寄与しない。
   */
  private updateTwist(ctx: RegionContext, regionId: string): void {
    const twist = ctx.twist
    if (twist === null) return
    const a = ctx.downPointers.get(twist.ids[0])
    const b = ctx.downPointers.get(twist.ids[1])
    if (a === undefined || b === undefined) return
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    let delta = angle - twist.lastAngle
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    twist.lastAngle = angle
    twist.cumulative += delta
    const centroidX = (a.x + b.x) / 2
    twist.dragCumulative += centroidX - twist.lastCentroidX
    twist.lastCentroidX = centroidX
    if (twist.cumulative > TWIST_ROTATE_THRESHOLD_RAD) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateRight', regionId)
    } else if (twist.cumulative < -TWIST_ROTATE_THRESHOLD_RAD) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateLeft', regionId)
    } else if (twist.dragCumulative > TWIST_DRAG_THRESHOLD_PX) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateRight', regionId)
    } else if (twist.dragCumulative < -TWIST_DRAG_THRESHOLD_PX) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateLeft', regionId)
    }
  }

  /** 登録ハンドラ全員へコマンドを通知する (スナップショットで反復)。 */
  private dispatch(cmd: TouchCommand, regionId: string): void {
    for (const h of [...this.handlers]) {
      h(cmd, regionId)
    }
  }

  /**
   * 追跡中ポインタを打ち切る (Issue #105)。
   * 長押し中なら 'dropEnd' を発火してから追跡を解除する。
   */
  private endActivePointer(ctx: RegionContext, regionId: string): void {
    this.clearHoldTimer(ctx)
    const wasDropHold = ctx.active?.dropHold ?? false
    ctx.active = null
    if (wasDropHold) this.dispatch('dropEnd', regionId)
  }

  /**
   * 長押しソフトドロップの判定タイマーを開始する (Issue #105)。
   *
   * 満了時点で同じポインタが開始位置付近に留まっていれば、開始位置を
   * タップ分類 (dx = dy = 0) し、'drop' ゾーンのときだけ 'dropStart'
   * を発火する。provider の評価はこのタイミングでのみ追加される
   * (pointerdown では呼ばない。既存仕様の評価回数を保つため)。
   */
  private startHoldTimer(
    ctx: RegionContext,
    regionId: string,
    pointerId: number
  ): void {
    this.clearHoldTimer(ctx)
    ctx.holdTimer = setTimeout(() => {
      ctx.holdTimer = null
      const active = ctx.active
      if (active === null || active.id !== pointerId) return
      if (active.dropHold) return
      // 開始位置から大きく動いていたら長押しではない (スワイプ途中)。
      if (
        Math.abs(active.currentX - active.startX) >= this.swipeThresholdPx ||
        Math.abs(active.currentY - active.startY) >= this.swipeThresholdPx
      ) {
        return
      }
      const cmd = this.classifyGesture(
        regionId,
        active.startX,
        active.startY,
        0,
        0
      )
      if (cmd !== 'drop') return
      active.dropHold = true
      this.dispatch('dropStart', regionId)
    }, this.dropHoldDelayMs)
  }

  private clearHoldTimer(ctx: RegionContext): void {
    if (ctx.holdTimer !== null) {
      clearTimeout(ctx.holdTimer)
      ctx.holdTimer = null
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
    // フォーカス喪失で長押し加速が残らないよう blur も監視する
    // (Issue #105)。window が取れない環境では監視なしで従来通り動く。
    const win = canvas.ownerDocument?.defaultView ?? null
    if (win !== null && typeof win.addEventListener === 'function') {
      win.addEventListener('blur', this.onWindowBlur)
      this.blurWindow = win
    }
  }

  detach(): void {
    const canvas = this.canvas
    if (canvas === null) return
    // detach 時点で長押し中なら先に 'dropEnd' を発火し、加速を残さない
    // (Issue #105)。全領域のコンテキストを破棄する (Issue #142)。
    this.clearAllContexts()
    canvas.removeEventListener('pointerdown', this.onPointerDown)
    canvas.removeEventListener('pointermove', this.onPointerMove)
    canvas.removeEventListener('pointerup', this.onPointerUp)
    canvas.removeEventListener('pointercancel', this.onPointerCancel)
    if (this.blurWindow !== null) {
      this.blurWindow.removeEventListener('blur', this.onWindowBlur)
      this.blurWindow = null
    }
    this.canvas = null
  }

  /**
   * 領域 resolver を設定する (Issue #142)。
   *
   * シーン切り替え時に呼び出し側 (main.ts) が設定する。null を渡すと
   * resolver を解除するだけでなく、全領域の状態 (コンテキスト、
   * ポインタ割り当て、領域別 provider) をリセットし、以後すべての
   * ポインタは既定領域で処理される。リセット時、長押し中の領域には
   * 'dropEnd' を発火してから状態を消す (blur と同じ扱い)。
   */
  setRegionResolver(resolver: TouchRegionResolver | null): void {
    this.regionResolver = resolver
    if (resolver === null) {
      this.clearAllContexts()
      this.tapSplitProviders.clear()
    }
  }

  /**
   * タップ分類の基準矩形 provider を設定する (Issue #84)。
   *
   * シーン切り替え時に呼び出し側 (main.ts) が設定する。null を渡すと
   * provider を解除し、左右判定は画面半分ルールに戻る。
   * 既定領域 (`DEFAULT_TOUCH_REGION`) の provider を設定する従来 API で、
   * 実体は `setTapSplitProviderForRegion` への委譲。
   */
  setTapSplitProvider(provider: TapSplitProvider | null): void {
    this.setTapSplitProviderForRegion(DEFAULT_TOUCH_REGION, provider)
  }

  /**
   * 領域ごとのタップ分類 provider を設定する (Issue #142)。
   *
   * その領域のジェスチャのタップ分類はこの provider で行い、provider が
   * 無い領域は従来通り provider 未設定として扱う (画面半分ルールへの
   * フォールバック。半分ルールの式自体は従来と変えない)。null を渡すと
   * その領域の provider を解除する。
   */
  setTapSplitProviderForRegion(
    regionId: string,
    provider: TapSplitProvider | null
  ): void {
    if (provider === null) {
      this.tapSplitProviders.delete(regionId)
    } else {
      this.tapSplitProviders.set(regionId, provider)
    }
  }

  onCommand(
    handler: (cmd: TouchCommand, regionId: string) => void
  ): () => void {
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
   * provider はジェスチャの領域に登録されたものを使う (Issue #142)。
   * canvas 幅が取れない場合 (rect 未取得) は null を返す。
   */
  private classifyGesture(
    regionId: string,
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
    const provider = this.tapSplitProviders.get(regionId) ?? null
    if (provider !== null) {
      let blockRect: TapSplitRect | null = null
      try {
        blockRect = provider(rect.width, rect.height)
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
