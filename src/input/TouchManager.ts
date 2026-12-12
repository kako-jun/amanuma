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
 *   - タップは下記の基準で分類する。
 *   - 2 本指のひねり (Issue #110): 2 点間ベクトルの累積角度変化が
 *     +45° を超えたら 'rotateRight'、-45° を下回ったら 'rotateLeft' を
 *     1 回発火し、基準を取り直す。ひねりの組は下記の通りテリトリー
 *     単位で作る。
 *   - 2 本指ドラッグ (Issue #142): 同じ組の重心の累積水平移動量が
 *     +50px を超えたら 'rotateRight'、-50px を下回ったら 'rotateLeft'
 *     を 1 回発火する。ひねりとドラッグのどちらが発火しても両方の
 *     累積をリセットし、基準 (角度・重心) を取り直す。判定は角度を
 *     先に評価し、1 回の更新で発火は最大 1 回。縦方向だけのドラッグは
 *     水平成分がほぼ 0 のため発火しない (横成分のみを数え、縦支配の
 *     打ち消しは単独スワイプと違って行わない)。
 *
 * タップ分類の基準 (Issue #84、左右は Issue #144 で変更):
 *   - 呼び出し側が `setTapSplitProvider` で、エリアごとの「落下
 *     ブロックの列ストリップ矩形」と「コンテナ (ビーカー) の中心」
 *     (どちらも canvas CSS px 座標系) を返す provider を設定する。
 *     分類はエリア単位に行い、優先順は次の通り。
 *     1. 列ストリップ内 (rect.startPx <= x <= rect.endPx): 上下
 *        ゾーンはブロック基準 (Issue #84)。
 *       - y < rect.topPx → 'hardDrop'
 *       - y > rect.bottomPx → 'drop'
 *       - 矩形内 (ブロック自身の上) → 移動しない (コマンドなし)
 *     2. ストリップ外: 左右はそのエリアのコンテナ中心
 *        (area.centerPx) を基準に判定する (Issue #144)。
 *       - x < centerPx → 'left'
 *       - x >= centerPx → 'right'
 *     上下ゾーンは列ストリップ内のみに存在する (誤爆防止の確定仕様)。
 *     ストリップ外のタップは上下位置によらず左右移動になる。
 *   - コンテナ中心は落下ブロックとは独立にレイアウトから決まるため、
 *     落下ブロックが無いエリアでも左右判定はコンテナ中心で行う
 *     (そのエリアの rect は null になり、ストリップゾーンだけが無い)。
 *     画面半分ルールへのフォールバックは、provider 全体が使えない
 *     場合 (provider が全く設定されていない / provider が null を
 *     返した / provider が例外を投げた) と、そのポインタのエリアが
 *     info に無い・利用不可 (centerPx が null・非有限値) の場合に、その
 *     ポインタについてだけ残る (他エリアの基準は借りない)。
 *     - x < (canvas.clientWidth / 2) → 'left'
 *     - else → 'right'
 *   - スワイプ判定は provider 評価より優先する (フォールバック時も同じ)。
 *   - タップは画面のどこでも有効な入力であり、コンテナの外側だから
 *     といって無効化はしない。
 *
 * コンテナ中心 (Issue #144):
 *   左右の基準は落下ブロックでも画面 (canvas) の中心でもなく、
 *   コンテナ = ビーカー (プレート写真) の中心である。算出は
 *   layout.ts の純粋関数 `containerCenterPx` が担う (プレート左端 =
 *   盤面左端 − プレート左はみ出し、中心 = 左端 + プレート幅 / 2 を
 *   canvas CSS px へスケール)。盤面中心とは一致しない。
 *
 * テリトリー (対戦, Issue #144):
 *   対戦は 1 画面のローカル 2 人プレイで、両プレイヤーが同時に
 *   タップする。provider 登録時にテリトリー数 2 を渡すと、画面中心
 *   (canvas CSS 幅 / 2) がテリトリー境界になる: pointerdown 位置が
 *   境界より左のポインタはエリア 0 (P1)、右はエリア 1 (P2) に属し、
 *   テリトリーはジェスチャ全体を通じて pointerdown 時点で固定する。
 *   各ポインタは独立に追跡・分類され、両テリトリーの同時タップは
 *   どちらも発火する。コマンドはエリア番号付きで通知され、受け手
 *   (VersusScene) がエリア → プレイヤーへ振り分ける。シングル
 *   (テリトリー数 1) では全ポインタがエリア 0 で、従来通り動く。
 *
 * ひねりとマルチタッチ (Issue #110 / #144):
 *   ひねりの組はテリトリー単位で作る (2 本指ドラッグ (Issue #142)
 *   の組も同じ)。同じテリトリーの 2 本目が
 *   押された時点で、その 2 本は単独分類をやめてひねり判定へ移る
 *   (進行中の単独ジェスチャ・長押しは打ち切る)。3 本目以降は同じ
 *   テリトリー内では分類を抑止される。別のテリトリーのポインタは
 *   互いに影響しない: 組にはならず、分類も抑止しない。組の指が
 *   離れて同じテリトリーに 2 本以上残れば残りの指で組を作り直し、
 *   1 本だけ残った指は単独ジェスチャへは復帰しない (全て離れる
 *   まで抑止が続く)。シングルではテリトリーが 1 つしかないため、
 *   従来のマルチタッチ挙動と等価になる。
 *
 * PointerEvent (pointerdown / pointermove / pointerup) を購読し、
 * touchstart / mousedown を統一して扱う。
 *
 * 判定アルゴリズム (pointerup 時、ポインタごと):
 *   - 縦移動 dy >= swipeThresholdPx かつ |dy| > |dx| → 'drop'
 *   - 縦移動 dy <= -swipeThresholdPx かつ |dy| > |dx| → 'hardDrop'
 *   - それ以外 (移動量が小さい or 横優勢) → 開始位置でタップ分類
 *     (そのポインタのテリトリーのエリア基準。上記参照)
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
 *     長押しはポインタ単位・テリトリー単位で独立に判定し、コマンド
 *     にはそのポインタのエリア番号が付く (Issue #144)。
 *   - provider の評価回数・タイミングに関する既存仕様 (分類ごとに
 *     1 回、up 時点の矩形で分類) を壊さないため、provider は
 *     pointerdown では呼ばない。長押し判定はタイマー経由でのみ
 *     provider を評価する (通常のタップ/スワイプはタイマー満了前に
 *     終わるため評価回数は従来通り pointerup の 1 回だけ)。
 *   - dropStart が発火したジェスチャでは、pointerup 時のタップ分類が
 *     'drop' になっても再発火しない (長押しで既に加速済みの区間に
 *     着地まで持続するラッチを重ねないため)。下スワイプとして分類
 *     された場合は従来通り 'drop' を発火する (スワイプは離散操作)。
 *   - 上ゾーンの長押しでは dropStart は発火しない。ハードドロップは
 *     従来通り pointerup で 1 回だけ発火し、長押しで連発しない。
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
 * コマンドハンドラ (Issue #144)。
 *
 * 第 2 引数はコマンドが発生したエリア (テリトリー) の番号。
 * シングルでは常に 0、対戦では 0 = P1 / 1 = P2。エリアを区別しない
 * 受け手は第 1 引数だけ見ればよい。
 */
export type TouchCommandHandler = (cmd: TouchCommand, areaIndex: number) => void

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

export interface TouchManagerOptions {
  /** 下スワイプ判定の最小縦距離 (px)。既定 50。 */
  swipeThresholdPx?: number
  /**
   * 長押しソフトドロップの開始までの押下時間 (ms, Issue #105)。
   * 既定 100。この時間だけ開始位置付近で押され続けると 'dropStart'。
   */
  dropHoldDelayMs?: number
}

/** 落下ブロックの列ストリップ矩形 (canvas CSS px 座標系, Issue #84)。 */
export interface TapStripRect {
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
 * 互換用の旧名 (Issue #84)。列ストリップ矩形そのものを指す。
 * @deprecated {@link TapStripRect} を使うこと。
 */
export type TapSplitRect = TapStripRect

/**
 * 1 エリア (プレイヤー) 分のタップ分類基準 (Issue #144)。
 *
 * rect はそのエリアの落下ブロックの列ストリップ矩形で、落下
 * ブロックが存在しない場合は null (その場合ストリップ内の上下
 * ゾーンは無く、左右判定だけが残る)。centerPx はそのエリアの
 * コンテナ (ビーカー) の中心で、落下ブロックの有無によらず
 * レイアウトから供給される。エリア自体が利用できない場合
 * (盤面サイズ未確定など) は centerPx を null とし、そのエリアの
 * ポインタは画面半分ルールで分類される (rect も無効になる)。
 */
export interface TapAreaSplit {
  /** 落下ブロックの列ストリップ矩形。無ければ null。 */
  rect: TapStripRect | null
  /** コンテナの中心 [px] (左右判定の基準)。エリア利用不可なら null。 */
  centerPx: number | null
}

/**
 * タップ分類の基準一式 (Issue #144)。
 *
 * areas はエリア番号順 (シングルは 1 件、対戦は P1 / P2 の 2 件)。
 */
export interface TapSplitInfo {
  areas: readonly TapAreaSplit[]
}

/**
 * タップ分類の基準 provider (Issue #84 / #144)。
 *
 * 引数は canvas の CSS 幅・高 [px]。エリアごとの分類基準
 * ({@link TapSplitInfo}) を返す。落下ブロックが無いエリアは
 * rect: null で返し、centerPx はエリアごとに返す。ただし中心が
 * 利用できないエリアは centerPx を null で返し、そのエリアは
 * 画面半分ルールにフォールバックする。provider 全体が
 * null を返したときと例外を投げたときは全ポインタが画面半分
 * ルールにフォールバックし、個別のエリアが areas に無い /
 * そのエリアの centerPx が null・非有限値 (利用不可) のときは、そのエリアの
 * ポインタだけが画面半分ルールにフォールバックする。分類のたび
 * (pointerup / 長押しタイマー満了時) に評価されるため、呼び出し側は
 * 最新状態を参照する closure を渡せばよい (pointerdown では呼ばない)。
 */
export type TapSplitProvider = (
  canvasWidthPx: number,
  canvasHeightPx: number
) => TapSplitInfo | null

/** ポインタのジェスチャ種別 (テリトリー内での役割)。 */
type PointerMode = 'single' | 'twist' | 'suppressed'

interface TrackedPointer {
  id: number
  startX: number
  startY: number
  currentX: number
  currentY: number
  /** pointerdown 時点で固定されたテリトリー (エリア番号)。 */
  areaIndex: number
  mode: PointerMode
  /** 長押しソフトドロップ中か (Issue #105)。dropStart 発火済みなら true。 */
  dropHold: boolean
  /** 長押し判定タイマー (Issue #105)。このポインタ専用。 */
  holdTimer: ReturnType<typeof setTimeout> | null
}

/** ひねり判定中の 2 本指の状態 (テリトリーごと, Issue #110 / #142 / #144)。 */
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

export class TouchManager {
  private readonly handlers: Set<TouchCommandHandler> = new Set()
  private canvas: HTMLCanvasElement | null = null
  /** 現在押下中の全ポインタ (pointerId → 状態、押下順)。 */
  private pointers = new Map<number, TrackedPointer>()
  /** テリトリーごとのひねり判定状態。2 本未満のテリトリーには無い。 */
  private twists = new Map<number, TwistPointers>()
  private tapSplitProvider: TapSplitProvider | null = null
  /** テリトリー数 (1 = シングル、2 = 対戦)。provider 登録時に決まる。 */
  private territoryCount: 1 | 2 = 1
  private readonly swipeThresholdPx: number
  private readonly dropHoldDelayMs: number
  /** blur 監視先の window (attach 中のみ, Issue #105)。 */
  private blurWindow: Window | null = null

  constructor(options: TouchManagerOptions = {}) {
    this.swipeThresholdPx = options.swipeThresholdPx ?? 50
    this.dropHoldDelayMs = options.dropHoldDelayMs ?? 100
  }

  // ---- ハンドラ群 ----

  private readonly onPointerDown = (event: Event): void => {
    const e = event as PointerEvent
    const rect = this.getRect()
    if (rect === null) return
    if (this.pointers.has(e.pointerId)) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const pointer: TrackedPointer = {
      id: e.pointerId,
      startX: x,
      startY: y,
      currentX: x,
      currentY: y,
      areaIndex: this.areaIndexFor(x, rect.width),
      mode: 'single',
      dropHold: false,
      holdTimer: null,
    }
    this.pointers.set(e.pointerId, pointer)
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
    // 同じテリトリーの先行ポインタがいるか (Issue #144: ひねりは
    // テリトリー単位。別テリトリーのポインタは数えない)。
    const siblings = this.pointersInArea(pointer.areaIndex).filter(
      p => p.id !== pointer.id
    )
    if (siblings.length === 0) {
      // 長押しソフトドロップの判定タイマーを開始する (Issue #105)。
      this.startHoldTimer(pointer)
      return
    }
    if (this.twists.has(pointer.areaIndex)) {
      // 既にひねりが進行中のテリトリーへの 3 本目以降は分類を抑止する。
      pointer.mode = 'suppressed'
      this.refreshTwistPair(pointer.areaIndex)
      return
    }
    // 同じテリトリーの 2 本目: 先行ポインタの単独ジェスチャ (長押し
    // 含む) を打ち切り、2 本でひねり判定へ移る (Issue #110)。
    const first = siblings[0]
    this.cancelSingleGesture(first)
    first.mode = 'twist'
    pointer.mode = 'twist'
    this.twists.set(pointer.areaIndex, {
      ids: [first.id, pointer.id],
      lastAngle: Math.atan2(y - first.currentY, x - first.currentX),
      cumulative: 0,
      lastCentroidX: (first.currentX + x) / 2,
      dragCumulative: 0,
    })
  }

  private readonly onPointerMove = (event: Event): void => {
    const e = event as PointerEvent
    const rect = this.getRect()
    if (rect === null) return
    const pointer = this.pointers.get(e.pointerId)
    if (pointer === undefined) return
    pointer.currentX = e.clientX - rect.left
    pointer.currentY = e.clientY - rect.top
    if (pointer.mode === 'twist') {
      this.updateTwist(pointer.areaIndex)
      return
    }
    if (pointer.mode !== 'single') return
    // 開始位置からスワイプ閾値以上動いたら「長押し」ではなく
    // スワイプ/ドラッグとして扱い、長押し判定を取り消す (Issue #105)。
    // dropStart 発火後の移動は取り消さない (離すまで加速が続く)。
    if (
      pointer.holdTimer !== null &&
      (Math.abs(pointer.currentX - pointer.startX) >= this.swipeThresholdPx ||
        Math.abs(pointer.currentY - pointer.startY) >= this.swipeThresholdPx)
    ) {
      this.clearHoldTimer(pointer)
    }
  }

  private readonly onPointerUp = (event: Event): void => {
    const e = event as PointerEvent
    const pointer = this.pointers.get(e.pointerId)
    if (pointer === undefined) return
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
    if (pointer.mode !== 'single') {
      // ひねり / 抑止中の pointerup は分類しない (Issue #110)。同じ
      // テリトリーに 2 本以上残れば組を作り直し、1 本だけ残った指は
      // 単独ジェスチャへ復帰させない。
      this.pointers.delete(e.pointerId)
      this.refreshTwistPair(pointer.areaIndex)
      return
    }
    this.clearHoldTimer(pointer)
    this.pointers.delete(e.pointerId)

    const dx = pointer.currentX - pointer.startX
    const dy = pointer.currentY - pointer.startY
    const wasDropHold = pointer.dropHold

    // 長押し中だった場合は先に加速を止める (Issue #105)。
    if (wasDropHold) this.dispatch('dropEnd', pointer.areaIndex)

    const cmd = this.classifyGesture(pointer, dx, dy)
    if (cmd === null) return
    // 長押しで加速済みのタップを、離した瞬間の 'drop' (着地まで持続する
    // ラッチ) として再発火しない。下スワイプの 'drop' は離散操作として
    // 従来通り発火する (Issue #105)。
    const isDownSwipe =
      dy >= this.swipeThresholdPx && Math.abs(dy) > Math.abs(dx)
    if (wasDropHold && cmd === 'drop' && !isDownSwipe) return
    this.dispatch(cmd, pointer.areaIndex)
  }

  private readonly onPointerCancel = (event: Event): void => {
    const e = event as PointerEvent
    const pointer = this.pointers.get(e.pointerId)
    if (pointer === undefined) return
    if (pointer.mode === 'single') {
      this.endSinglePointer(pointer)
      return
    }
    this.pointers.delete(e.pointerId)
    this.refreshTwistPair(pointer.areaIndex)
  }

  /**
   * ウィンドウのフォーカス喪失 (Issue #105)。
   *
   * blur 中は pointerup が届かないことがあり、長押し加速が付いたまま
   * 残るのを防ぐため、追跡中ポインタを全て打ち切る。
   */
  private readonly onWindowBlur = (): void => {
    this.endAllPointers()
  }

  /** テリトリーの境界でエリア番号を決める (pointerdown 時に固定)。 */
  private areaIndexFor(x: number, canvasWidthPx: number): number {
    if (this.territoryCount === 2) {
      return x < canvasWidthPx / 2 ? 0 : 1
    }
    return 0
  }

  /** 指定エリアで押下中のポインタを押下順に返す。 */
  private pointersInArea(areaIndex: number): TrackedPointer[] {
    return [...this.pointers.values()].filter(p => p.areaIndex === areaIndex)
  }

  /**
   * 単独ジェスチャを取り消す (ひねりへの移行時)。
   * 長押しタイマーを止め、長押し中なら 'dropEnd' を発火する。
   */
  private cancelSingleGesture(pointer: TrackedPointer): void {
    this.clearHoldTimer(pointer)
    if (pointer.dropHold) {
      pointer.dropHold = false
      this.dispatch('dropEnd', pointer.areaIndex)
    }
  }

  /**
   * 追跡中ポインタを打ち切る (Issue #105)。
   * 長押し中なら 'dropEnd' を発火してから追跡を解除する。
   */
  private endSinglePointer(pointer: TrackedPointer): void {
    this.cancelSingleGesture(pointer)
    this.pointers.delete(pointer.id)
  }

  /** 全ポインタを打ち切る (blur / detach 用)。 */
  private endAllPointers(): void {
    for (const pointer of [...this.pointers.values()]) {
      this.cancelSingleGesture(pointer)
    }
    this.pointers.clear()
    this.twists.clear()
  }

  /**
   * ひねりの組をそのテリトリーの残りポインタから作り直す
   * (Issue #110 / #144)。
   *
   * 指が離れて 2 本以上残ったときに呼ぶ。組の構成が変わった場合だけ
   * 基準角度を取り直し累積をリセットする。構成が同じなら (3 本目が
   * 加わっただけの場合) 累積と基準は保持し、進行中のひねりを捨て
   * ない (PR #127 レビュー)。1 本以下しか残らなければ組は解散し、
   * 残った指は 'suppressed' のまま単独ジェスチャへは復帰しない。
   */
  private refreshTwistPair(areaIndex: number): void {
    const candidates = this.pointersInArea(areaIndex).filter(
      p => p.mode === 'twist' || p.mode === 'suppressed'
    )
    if (candidates.length < 2) {
      this.twists.delete(areaIndex)
      for (const p of candidates) p.mode = 'suppressed'
      return
    }
    const pair: [number, number] = [candidates[0].id, candidates[1].id]
    candidates.forEach((p, i) => {
      p.mode = i < 2 ? 'twist' : 'suppressed'
    })
    const existing = this.twists.get(areaIndex)
    if (
      existing !== undefined &&
      existing.ids[0] === pair[0] &&
      existing.ids[1] === pair[1]
    ) {
      return
    }
    const a = candidates[0]
    const b = candidates[1]
    this.twists.set(areaIndex, {
      ids: pair,
      lastAngle: Math.atan2(b.currentY - a.currentY, b.currentX - a.currentX),
      cumulative: 0,
      // ドラッグ判定 (Issue #142) も角度と同じく、新しい組では基準
      // 重心を取り直し累積をリセットする。構成が同じ場合は上の
      // early-return で両方とも保持される。
      lastCentroidX: (a.currentX + b.currentX) / 2,
      dragCumulative: 0,
    })
  }

  /**
   * ひねりの角度変化と 2 本指ドラッグを進める (Issue #110 / #142、
   * テリトリー単位)。
   *
   * 2 点間ベクトルの角度の増分を累積し、+45° 超で 'rotateRight'
   * (画面上時計回り)、-45° 未満で 'rotateLeft' を 1 回発火して
   * 累積をリセットする (基準角度の取り直し)。発火にはその
   * テリトリーのエリア番号が付く。角度の増分は [-π, π] へ丸めて
   * ±180° 付近の巻き戻しを誤検出しない。
   *
   * ドラッグ (Issue #142) は 2 点の重心の水平移動量を累積し、
   * +50px 超で 'rotateRight'、-50px 未満で 'rotateLeft' を発火する。
   * 評価は角度を先に行い、どちらが発火しても両方の累積をリセット
   * するため、1 回の更新で発火は最大 1 回になる。組以外の指の move
   * では組の位置が変わらないため、角度にも重心にも寄与しない。
   */
  private updateTwist(areaIndex: number): void {
    const twist = this.twists.get(areaIndex)
    if (twist === undefined) return
    const a = this.pointers.get(twist.ids[0])
    const b = this.pointers.get(twist.ids[1])
    if (a === undefined || b === undefined) return
    const angle = Math.atan2(b.currentY - a.currentY, b.currentX - a.currentX)
    let delta = angle - twist.lastAngle
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    twist.lastAngle = angle
    twist.cumulative += delta
    const centroidX = (a.currentX + b.currentX) / 2
    twist.dragCumulative += centroidX - twist.lastCentroidX
    twist.lastCentroidX = centroidX
    if (twist.cumulative > TWIST_ROTATE_THRESHOLD_RAD) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateRight', areaIndex)
    } else if (twist.cumulative < -TWIST_ROTATE_THRESHOLD_RAD) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateLeft', areaIndex)
    } else if (twist.dragCumulative > TWIST_DRAG_THRESHOLD_PX) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateRight', areaIndex)
    } else if (twist.dragCumulative < -TWIST_DRAG_THRESHOLD_PX) {
      twist.cumulative = 0
      twist.dragCumulative = 0
      this.dispatch('rotateLeft', areaIndex)
    }
  }

  /** 登録ハンドラ全員へコマンドを通知する (スナップショットで反復)。 */
  private dispatch(cmd: TouchCommand, areaIndex: number): void {
    for (const h of [...this.handlers]) {
      h(cmd, areaIndex)
    }
  }

  /**
   * 長押しソフトドロップの判定タイマーを開始する (Issue #105)。
   *
   * 満了時点で同じポインタが開始位置付近に留まっていれば、開始位置を
   * タップ分類 (dx = dy = 0) し、'drop' ゾーンのときだけ 'dropStart'
   * を発火する。provider の評価はこのタイミングでのみ追加される
   * (pointerdown では呼ばない。既存仕様の評価回数を保つため)。
   * タイマーはポインタごとに独立する (Issue #144)。
   */
  private startHoldTimer(pointer: TrackedPointer): void {
    this.clearHoldTimer(pointer)
    pointer.holdTimer = setTimeout(() => {
      pointer.holdTimer = null
      if (this.pointers.get(pointer.id) !== pointer) return
      if (pointer.mode !== 'single' || pointer.dropHold) return
      // 開始位置から大きく動いていたら長押しではない (スワイプ途中)。
      if (
        Math.abs(pointer.currentX - pointer.startX) >= this.swipeThresholdPx ||
        Math.abs(pointer.currentY - pointer.startY) >= this.swipeThresholdPx
      ) {
        return
      }
      const cmd = this.classifyGesture(pointer, 0, 0)
      if (cmd !== 'drop') return
      pointer.dropHold = true
      this.dispatch('dropStart', pointer.areaIndex)
    }, this.dropHoldDelayMs)
  }

  private clearHoldTimer(pointer: TrackedPointer): void {
    if (pointer.holdTimer !== null) {
      clearTimeout(pointer.holdTimer)
      pointer.holdTimer = null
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
    // (Issue #105)。
    this.endAllPointers()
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
   * タップ分類の基準 provider を設定する (Issue #84 / #144)。
   *
   * シーン切り替え時に呼び出し側 (main.ts) が設定する。null を渡すと
   * provider を解除し、左右判定は画面半分ルールに戻る。null の場合は
   * 併せて追跡中の全ポインタの状態も破棄する (Issue #142 の領域
   * リセットと同じ漏れ防止: シーン切り替えの途中でジェスチャが
   * 残らないようにし、長押し中なら先に 'dropEnd' を発火する)。
   *
   * @param territoryCount テリトリー数。対戦 (画面中心で P1 / P2 に
   * 分割) では 2 を渡す。既定 1 (シングル: 全画面が 1 エリア)。
   */
  setTapSplitProvider(
    provider: TapSplitProvider | null,
    territoryCount: 1 | 2 = 1
  ): void {
    if (provider === null) this.endAllPointers()
    this.tapSplitProvider = provider
    this.territoryCount = provider === null ? 1 : territoryCount
  }

  onCommand(handler: TouchCommandHandler): () => void {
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
   * provider を 1 回評価する。
   *
   * provider 未設定 / null 返却 / 例外 / {@link TapSplitInfo} 形式で
   * ない返却のときは null を返す (呼び出し側が画面半分ルールに
   * フォールバックする)。provider は任意の拡張であり、その失敗で
   * 基本入力である左右移動を失わせてはならないため、例外は
   * null 返却として扱う。
   */
  private evaluateTapSplit(
    canvasWidthPx: number,
    canvasHeightPx: number
  ): TapSplitInfo | null {
    if (this.tapSplitProvider === null) return null
    let info: TapSplitInfo | null
    try {
      info = this.tapSplitProvider(canvasWidthPx, canvasHeightPx)
    } catch {
      return null
    }
    if (info === null || typeof info !== 'object' || !Array.isArray(info.areas))
      return null
    return info
  }

  /**
   * ジェスチャ分類 (ポインタ単位)。
   *
   * - 下スワイプ: dy >= threshold かつ |dy| > |dx| → 'drop'
   * - 上スワイプ: dy <= -threshold かつ |dy| > |dx| → 'hardDrop'
   *   (Issue #84 で追加。従来はコマンドなしだった方向)
   * - それ以外はタップとして開始位置で分類する (Issue #84 / #144):
   *   - そのポインタのテリトリーのエリア基準が provider から得られたら:
   *     列ストリップ内で矩形より上 → 'hardDrop'、下 → 'drop'、
   *     矩形内 → null (移動しない)。ストリップ外 (または落下ブロック
   *     無し) はそのエリアのコンテナ中心 (centerPx) より左 → 'left'、
   *     中心以上 → 'right'。
   *     上下ゾーンは列ストリップ内のみ (ストリップ外は上下によらず左右)。
   *   - provider 未設定 / null 返却時、および provider が例外を投げた
   *     場合は画面半分ルールにフォールバックする。そのポインタの
   *     エリアが info に無い / centerPx が null・非有限値 (利用不可)
   *     の場合も、そのポインタだけ同じくフォールバックする (他エリアの基準は
   *     借りず、ストリップゾーンも無い):
   *     x が左半分 (canvas 幅の半分未満) → 'left'、右半分 → 'right'
   *
   * canvas 幅が取れない場合 (rect 未取得) は null を返す。
   * provider の評価は本メソッド 1 回につき最大 1 回。
   */
  private classifyGesture(
    pointer: TrackedPointer,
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
    const info = this.evaluateTapSplit(rect.width, rect.height)
    if (info !== null) {
      // そのポインタのエリアだけを見る。他エリアの基準を借りない:
      // エリアが欠けている / 利用不可 (centerPx が null・非有限値) の
      // ポインタはこのまま下の画面半分ルールへ落ちる
      // (ストリップゾーンも無い)。
      const area = info.areas[pointer.areaIndex]
      if (
        area !== undefined &&
        area !== null &&
        area.centerPx !== null &&
        Number.isFinite(area.centerPx)
      ) {
        const strip = area.rect
        if (
          strip !== null &&
          pointer.startX >= strip.startPx &&
          pointer.startX <= strip.endPx
        ) {
          // 列ストリップ内: 上下ゾーンはここでのみ判定する (誤爆防止)。
          if (pointer.startY < strip.topPx) return 'hardDrop'
          if (pointer.startY > strip.bottomPx) return 'drop'
          return null
        }
        // ストリップ外の左右はそのエリアのコンテナ中心を基準にする
        // (Issue #144)。中心ちょうどは右扱いで、画面半分フォール
        // バックの境界規則と揃える。
        return pointer.startX < area.centerPx ? 'left' : 'right'
      }
    }
    const halfWidth = rect.width / 2
    return pointer.startX < halfWidth ? 'left' : 'right'
  }

  /** canvas の表示矩形を取得。canvas 未 attach なら null。 */
  private getRect(): DOMRect | null {
    if (this.canvas === null) return null
    return this.canvas.getBoundingClientRect()
  }
}
