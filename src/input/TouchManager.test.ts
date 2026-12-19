/**
 * TouchManager のユニットテスト (Issue #20)。
 *
 * jsdom 環境で PointerEvent を発火させ、タップ位置とスワイプ距離からの
 * コマンド分類を検証する。
 *
 * canvas の `getBoundingClientRect` は jsdom 既定で {x:0,y:0,width:0,height:0}
 * を返すため、テスト用に上書きする。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TouchManager,
  TWIST_DRAG_THRESHOLD_PX,
  type TapSplitInfo,
  type TapStripRect,
  type TouchCommand,
} from './TouchManager'

describe('TouchManager', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  /** canvas を 400x600 に「見せる」モックの DOMRect を返す。 */
  function mockRect(
    el: HTMLElement,
    width: number = 400,
    height: number = 600
  ): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    options: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: options.pointerId ?? 1,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
    })
    canvas.dispatchEvent(ev)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('左半分のタップ → left', () => {
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(received).toEqual(['left'])
  })

  it('右半分のタップ → right', () => {
    fire('pointerdown', { clientX: 300, clientY: 100 })
    fire('pointerup', { clientX: 300, clientY: 100 })
    expect(received).toEqual(['right'])
  })

  it('中央 (= width/2 ちょうど) は右扱い', () => {
    fire('pointerdown', { clientX: 200, clientY: 100 })
    fire('pointerup', { clientX: 200, clientY: 100 })
    expect(received).toEqual(['right'])
  })

  it('下方向へ大きくドラッグしてもスワイプにならず、開始位置 (100,100) のタップ分類 → left (Issue #363)', () => {
    fire('pointerdown', { clientX: 100, clientY: 100 })
    fire('pointermove', { clientX: 100, clientY: 200 })
    fire('pointerup', { clientX: 100, clientY: 200 })
    expect(received).toEqual(['left'])
  })

  it('縦移動 < 50px はタップ扱い', () => {
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointermove', { clientX: 50, clientY: 140 })
    fire('pointerup', { clientX: 50, clientY: 140 })
    expect(received).toEqual(['left'])
  })

  it('上方向へ大きくドラッグしてもスワイプにならず、開始位置 (50,400) のタップ分類 → left で hardDrop は出ない (Issue #363)', () => {
    fire('pointerdown', { clientX: 50, clientY: 400 })
    fire('pointermove', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    // provider 未設定のため開始位置は画面半分ルールで left。
    // 上スワイプの hardDrop は Issue #363 で撤去済み。
    expect(received).toEqual(['left'])
    expect(received).not.toContain('hardDrop')
  })

  it('横優勢のスワイプは drop にならない (タップ扱いで開始位置の左右で判定)', () => {
    // dx=200 > dy=80。dy は 50 以上だが横優勢。
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointermove', { clientX: 250, clientY: 180 })
    fire('pointerup', { clientX: 250, clientY: 180 })
    // タップ扱い (left)。
    expect(received).toEqual(['left'])
  })

  it('右側で下方向へ大きくドラッグしても、開始位置 (350,100) のタップ分類 → right (Issue #363)', () => {
    fire('pointerdown', { clientX: 350, clientY: 100 })
    fire('pointermove', { clientX: 350, clientY: 250 })
    fire('pointerup', { clientX: 350, clientY: 250 })
    expect(received).toEqual(['right'])
  })

  it('holdCancelThresholdPx をカスタマイズできる (長押し取り消し境界として, Issue #363)', async () => {
    // 下ゾーン (ストリップ内・矩形より下) を押して dy=100 動かしても、
    // カスタム閾値 200 では長押しは取り消されず dropStart が出る。
    // 既定閾値 50 では同じ動きで取り消され dropStart は出ない。
    const info: TapSplitInfo = {
      areas: [
        {
          rect: { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 },
          centerPx: 200,
        },
      ],
    }
    const wait = (ms: number): Promise<void> =>
      new Promise(resolve => setTimeout(resolve, ms))
    manager.detach()

    const custom = new TouchManager({
      holdCancelThresholdPx: 200,
      dropHoldDelayMs: 10,
    })
    const gotCustom: TouchCommand[] = []
    custom.onCommand(cmd => gotCustom.push(cmd))
    custom.attach(canvas)
    custom.setTapSplitProvider(() => info)
    fire('pointerdown', { clientX: 184, clientY: 300 })
    fire('pointermove', { clientX: 184, clientY: 400 })
    await wait(40)
    expect(gotCustom).toEqual(['dropStart'])
    fire('pointerup', { clientX: 184, clientY: 400 })
    expect(gotCustom).toEqual(['dropStart', 'dropEnd'])
    custom.detach()

    const standard = new TouchManager({ dropHoldDelayMs: 10 })
    const gotDefault: TouchCommand[] = []
    standard.onCommand(cmd => gotDefault.push(cmd))
    standard.attach(canvas)
    standard.setTapSplitProvider(() => info)
    fire('pointerdown', { clientX: 184, clientY: 300 })
    fire('pointermove', { clientX: 184, clientY: 400 })
    await wait(40)
    expect(gotDefault).toEqual([])
    fire('pointerup', { clientX: 184, clientY: 400 })
    expect(gotDefault).toEqual([])
    standard.detach()
  })

  it('2 本目のポインタが押されたら単独タッチの分類は抑止される (Issue #110)', () => {
    fire('pointerdown', { pointerId: 1, clientX: 50, clientY: 100 })
    fire('pointerdown', { pointerId: 2, clientX: 350, clientY: 100 })
    // 2 本指の間はタップ/スワイプとして解釈しない (ひねり専用)。
    fire('pointerup', { pointerId: 1, clientX: 50, clientY: 100 })
    expect(received).toEqual([])
    // 残りの 1 本も単独ジェスチャへは復帰しない。
    fire('pointerup', { pointerId: 2, clientX: 350, clientY: 100 })
    expect(received).toEqual([])
    // 全て離れた後は通常の単独タッチに戻る。
    fire('pointerdown', { pointerId: 3, clientX: 50, clientY: 100 })
    fire('pointerup', { pointerId: 3, clientX: 50, clientY: 100 })
    expect(received).toEqual(['left'])
  })

  it('pointercancel で追跡解除、その後の up は無視', () => {
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointercancel', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(received).toEqual([])
  })

  it('detach 後はイベントを購読しない', () => {
    manager.detach()
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(received).toEqual([])
  })

  it('onCommand の戻り値で unsubscribe できる', () => {
    const extra: TouchCommand[] = []
    const unsub = manager.onCommand(cmd => extra.push(cmd))
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(extra).toEqual(['left'])
    unsub()
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(extra).toEqual(['left']) // 増えない
  })

  it('attach を 2 回呼んでも重複しない', () => {
    manager.attach(canvas)
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    expect(received).toEqual(['left'])
  })

  it('handlerCount にハンドラ数が反映される', () => {
    const m = new TouchManager()
    expect(m.handlerCount).toBe(0)
    const unsub = m.onCommand(() => {})
    expect(m.handlerCount).toBe(1)
    unsub()
    expect(m.handlerCount).toBe(0)
  })
})

/**
 * ブロック矩形基準のタップ分類 (Issue #84)。
 *
 * 基準 rect は { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
 * (幅 48 の列ストリップ)、canvas は 400×600。分類は開始位置 (pointerdown
 * 座標) で行われる。
 * - ストリップ外 → 上下位置によらず、エリアの中心 (fixture では
 *   centerPx = 200) を基準に left / right (Issue #144)
 * - ストリップ内 → 矩形より上 hardDrop / 矩形内は無発火。下ゾーンは
 *   長押し判定にのみ使う内部分類で、単発タップでは発火しない
 *   (Issue #363: 下ゾーン単発の `drop` と上下スワイプは撤去済み)
 * - provider 未設定 / null / 例外 → 画面半分ルールへフォールバック
 */
describe('TouchManager のブロック基準タップ分類 (Issue #84)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  // Issue #144: provider は { areas: [{ rect, centerPx }] } を返す。
  // この describe の中心は 200 (canvas 半分と同値) に置く: 既存テストの
  // 期待値は「ストリップ外は中心基準」の中心 = 200 として読み替えられる
  // (中心が効く判別は #144 専用 describe で中心をずらして固定する)。
  const CENTER_PX = 200
  const INFO: TapSplitInfo = { areas: [{ rect: RECT, centerPx: CENTER_PX }] }
  const infoFor = (rect: TapStripRect): TapSplitInfo => ({
    areas: [{ rect, centerPx: CENTER_PX }],
  })

  function mockRect(el: HTMLElement, width = 400, height = 600): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    options: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: options.pointerId ?? 1,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
    })
    canvas.dispatchEvent(ev)
  }

  /**
   * down → move → up の 1 ジェスチャ。
   * TouchManager は移動量を pointermove で追跡した現在位置から取る
   * (pointerup 自身の座標は使わない) ため、move を挟むのが実ジェスチャの形。
   */
  function gesture(x1: number, y1: number, x2: number, y2: number): void {
    fire('pointerdown', { clientX: x1, clientY: y1 })
    fire('pointermove', { clientX: x2, clientY: y2 })
    fire('pointerup', { clientX: x2, clientY: y2 })
  }

  function tap(x: number, y: number): void {
    gesture(x, y, x, y)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    manager.setTapSplitProvider(() => INFO)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TM-01: dy=49 (閾値未満) はタップ扱いで開始位置の分類 (left) になる', () => {
    gesture(100, 300, 100, 349)
    expect(received).toEqual(['left'])
  })

  it('TM-02: dy=-49 (上方向だが閾値未満) はタップ扱いで開始位置の分類 (left) になる', () => {
    gesture(100, 300, 100, 251)
    expect(received).toEqual(['left'])
  })

  it('TM-03: dy=-50 (-50 ちょうどでもスワイプにならない境界) はタップ扱いで開始位置の分類 (left) になる (Issue #363)', () => {
    gesture(100, 300, 100, 250)
    expect(received).toEqual(['left'])
  })

  it('TM-04: dy=-51 でもスワイプにならず開始位置の分類 (left) になる (Issue #363)', () => {
    gesture(100, 300, 100, 249)
    expect(received).toEqual(['left'])
  })

  it('TM-05: dy=-60, dx=-60 (|dy|=|dx| で縦支配でない) はタップ扱いで開始位置の分類 (left) になる', () => {
    gesture(100, 300, 40, 240)
    expect(received).toEqual(['left'])
  })

  it('TM-06: dy=-60, dx=-59 (縦支配でも) スワイプにならず開始位置の分類 (left) になる (Issue #363)', () => {
    gesture(100, 300, 41, 240)
    expect(received).toEqual(['left'])
  })

  it('TM-07: ストリップ外左の遥か下タップ → left (drop に誤爆しない)', () => {
    tap(100, 590)
    expect(received).toEqual(['left'])
  })

  it('TM-08: ストリップ外左の遥か上タップ → left (hardDrop に誤爆しない)', () => {
    tap(100, 10)
    expect(received).toEqual(['left'])
  })

  it('TM-09: ストリップ外右の下タップ → right (drop に誤爆しない)', () => {
    tap(300, 590)
    expect(received).toEqual(['right'])
  })

  it('TM-10: ストリップ外右の上タップ → right (hardDrop に誤爆しない)', () => {
    tap(300, 10)
    expect(received).toEqual(['right'])
  })

  it('TM-11: ストリップ内で矩形の真下タップ → 無発火 (下ゾーン単発タップでは何も起きない, Issue #363)', () => {
    tap(184, 300)
    expect(received).toEqual([])
  })

  it('TM-12: ストリップ内で矩形の真上タップ → hardDrop', () => {
    tap(184, 100)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-13: ストリップ内で矩形内タップ → 無発火', () => {
    tap(184, 224)
    expect(received).toEqual([])
  })

  it('TM-14: x = startPx-1 (159) は矩形内 y でも left (左右の境界はブロック端ではなくエリア中心 200, Issue #144 で再ラベル)', () => {
    tap(159, 224)
    expect(received).toEqual(['left'])
  })

  it('TM-15: x = startPx (160) ちょうどはストリップ内で矩形内 y → 無発火', () => {
    tap(160, 224)
    expect(received).toEqual([])
  })

  it('TM-16: x = endPx (208) ちょうどはストリップ内で矩形内 y → 無発火', () => {
    tap(208, 224)
    expect(received).toEqual([])
  })

  it('TM-17: x = endPx+1 (209) は矩形内 y でも right (209 >= 中心 200 のため。境界はブロック端ではない, Issue #144 で再ラベル)', () => {
    tap(209, 224)
    expect(received).toEqual(['right'])
  })

  it('TM-18: y = topPx-1 (199) はストリップ内で hardDrop', () => {
    tap(184, 199)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-19: y = topPx (200) ちょうどは矩形内 → 無発火', () => {
    tap(184, 200)
    expect(received).toEqual([])
  })

  it('TM-20: y = bottomPx (248) ちょうどは矩形内 → 無発火', () => {
    tap(184, 248)
    expect(received).toEqual([])
  })

  it('TM-21: y = bottomPx+1 (249) はストリップ内の下ゾーン → 無発火 (Issue #363)', () => {
    tap(184, 249)
    expect(received).toEqual([])
  })

  it('TM-22: 角 (startPx, topPx) ちょうどは矩形内 → 無発火', () => {
    tap(160, 200)
    expect(received).toEqual([])
  })

  it('TM-23a: provider が null を返すと半分ルールで左タップ → left', () => {
    manager.setTapSplitProvider(() => null)
    tap(100, 100)
    expect(received).toEqual(['left'])
  })

  it('TM-23b: provider が null を返すと半分ルールで右タップ → right', () => {
    manager.setTapSplitProvider(() => null)
    tap(300, 100)
    expect(received).toEqual(['right'])
  })

  it('TM-24: provider が例外を投げても伝播せず半分ルールで left が発火する', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    expect(() => tap(100, 100)).not.toThrow()
    expect(received).toEqual(['left'])
  })

  it('TM-25: provider が例外を投げても下方向ドラッグは開始位置のフォールバック分類 → left (Issue #363)', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    gesture(100, 100, 100, 200)
    expect(received).toEqual(['left'])
  })

  it('TM-26: provider が例外を投げても上方向ドラッグは開始位置のフォールバック分類 → left (Issue #363)', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    gesture(100, 300, 100, 200)
    expect(received).toEqual(['left'])
  })

  it('TM-27: 縦ドラッグでも provider は pointerup 時に 1 回呼ばれ開始位置で分類される (Issue #363)', () => {
    const provider = vi.fn(() => INFO)
    manager.setTapSplitProvider(provider)
    gesture(100, 100, 100, 200)
    expect(received).toEqual(['left'])
    expect(provider).toHaveBeenCalledTimes(1)
  })

  it('TM-28: 上方向の縦ドラッグでも provider は pointerup 時に 1 回呼ばれ開始位置で分類される (Issue #363)', () => {
    const provider = vi.fn(() => INFO)
    manager.setTapSplitProvider(provider)
    gesture(100, 300, 100, 200)
    expect(received).toEqual(['left'])
    expect(provider).toHaveBeenCalledTimes(1)
  })

  it('TM-29: provider の引数は (canvas 幅 400, 高さ 600)', () => {
    const provider = vi.fn(() => INFO)
    manager.setTapSplitProvider(provider)
    tap(100, 100)
    expect(provider).toHaveBeenCalledTimes(1)
    expect(provider).toHaveBeenCalledWith(400, 600)
  })

  it('TM-30: provider は pointerup ごとに 1 回だけ呼ばれる (down/move では 0 回、2 タップで計 2 回)', () => {
    const provider = vi.fn(() => INFO)
    manager.setTapSplitProvider(provider)
    fire('pointerdown', { clientX: 100, clientY: 100 })
    fire('pointermove', { clientX: 100, clientY: 110 })
    expect(provider).not.toHaveBeenCalled()
    fire('pointerup', { clientX: 100, clientY: 110 })
    expect(provider).toHaveBeenCalledTimes(1)
    tap(100, 100)
    expect(provider).toHaveBeenCalledTimes(2)
  })

  it('TM-31: down 後に provider の返す矩形を差し替えると up 時点の矩形で分類される', () => {
    let current = INFO
    manager.setTapSplitProvider(() => current)
    // down 時点の基準では (184, 224) はストリップ内・矩形内 = 無発火のはず。
    fire('pointerdown', { clientX: 184, clientY: 224 })
    // up の前に基準を差し替える: 新ストリップは x=300..348 で、184 は
    // ストリップ外。左右はブロック端ではなくエリア中心 (200) 基準に
    // なるため、184 < 200 で left (Issue #144 で TM-31 を再ラベル)。
    current = infoFor({ startPx: 300, endPx: 348, topPx: 200, bottomPx: 248 })
    fire('pointerup', { clientX: 184, clientY: 224 })
    expect(received).toEqual(['left'])
  })

  it('TM-32: setTapSplitProvider(null) 後は半分ルールに戻る', () => {
    manager.setTapSplitProvider(null)
    // provider があれば hardDrop になる位置 (ストリップ内・矩形より上)。
    tap(184, 100)
    expect(received).toEqual(['left'])
  })

  it('TM-33: provider を A から B へ差し替えると B の基準 (ストリップ + 中心) が使われる (Issue #144 で再ピン)', () => {
    // B: ストリップ x=300..348、中心 200。
    manager.setTapSplitProvider(() =>
      infoFor({ startPx: 300, endPx: 348, topPx: 200, bottomPx: 248 })
    )
    // B が効いている判別: B のストリップ内・矩形より上 → hardDrop
    // (A のままならストリップ外で中心基準の right になる位置)。
    tap(324, 100)
    expect(received).toEqual(['hardDrop'])
    // (250, 224): B のストリップ外なので、B の中心 200 基準で
    // 250 >= 200 → right (旧仕様の「B の矩形左端 300 より左 = left」
    // ではない。左右の境界は矩形端ではなく中心, Issue #144)。
    tap(250, 224)
    expect(received).toEqual(['hardDrop', 'right'])
  })

  it('TM-34: topPx/bottomPx が負の矩形 (landscape 空中) ではストリップ内 y=0 は下ゾーン単発 → 無発火 (Issue #363)', () => {
    manager.setTapSplitProvider(() =>
      infoFor({ startPx: 160, endPx: 208, topPx: -96, bottomPx: -48 })
    )
    tap(184, 0)
    expect(received).toEqual([])
  })

  it('TM-35a: topPx=7 の矩形で y=6 → hardDrop', () => {
    manager.setTapSplitProvider(() =>
      infoFor({ startPx: 160, endPx: 208, topPx: 7, bottomPx: 55 })
    )
    tap(184, 6)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-35b: topPx=7 の矩形で y=7 ちょうど → 無発火', () => {
    manager.setTapSplitProvider(() =>
      infoFor({ startPx: 160, endPx: 208, topPx: 7, bottomPx: 55 })
    )
    tap(184, 7)
    expect(received).toEqual([])
  })

  it('TM-36: 矩形内タップ (無発火) の後に通常タップが正常発火する (active 残留なし)', () => {
    tap(184, 224)
    expect(received).toEqual([])
    tap(100, 100)
    expect(received).toEqual(['left'])
  })

  it('TM363-01: 開始位置優先のゾーン跨ぎドラッグ — 上ゾーン開始→下ゾーン終了の大移動でも hardDrop、下ゾーン開始→上への大移動でも無発火 (Issue #363)', () => {
    // 開始位置が上ゾーン (ストリップ内・矩形より上) なら、終了位置が
    // 下ゾーンでも開始位置で分類され hardDrop。
    gesture(184, 100, 184, 400)
    expect(received).toEqual(['hardDrop'])
    // 開始位置が下ゾーンなら、上へ大きく動いても単発タップ扱いで無発火
    // (長押しタイマー満了前に離している)。
    gesture(184, 300, 184, 50)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-37: 同一ジェスチャの pointerup 再送で二重発火しない', () => {
    fire('pointerdown', { clientX: 100, clientY: 100 })
    fire('pointerup', { clientX: 100, clientY: 100 })
    fire('pointerup', { clientX: 100, clientY: 100 })
    expect(received).toEqual(['left'])
  })

  it('TM-FB1: provider 未設定の半分ルール境界 x=199 → left', () => {
    manager.setTapSplitProvider(null)
    tap(199, 100)
    expect(received).toEqual(['left'])
  })

  it('TM-FB2: provider 未設定の半分ルール境界 x=201 → right', () => {
    manager.setTapSplitProvider(null)
    tap(201, 100)
    expect(received).toEqual(['right'])
  })
})

/**
 * 長押しソフトドロップ (Issue #105)。
 *
 * ブロックより下のゾーンを `dropHoldDelayMs` (既定 100ms) 以上、開始位置
 * からスワイプ閾値未満の移動で押し続けると 'dropStart' が発火し、
 * ポインタ終了 (up / cancel / blur / detach) で 'dropEnd' が対で発火する。
 * provider は pointerdown では呼ばれず、タイマー満了時と pointerup 時に
 * だけ評価される。fake timers はこの describe 内に閉じて使う (既存の
 * 実タイマー前提テストへ影響させない)。
 */
describe('TouchManager の長押しソフトドロップ (Issue #105)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  // Issue #144: provider の新形式。中心 200 はこの describe の分類では
  // 判別に効かない (長押し判定はストリップ内ゾーンか左右のみ)。
  const INFO: TapSplitInfo = { areas: [{ rect: RECT, centerPx: 200 }] }
  const infoFor = (rect: TapStripRect): TapSplitInfo => ({
    areas: [{ rect, centerPx: 200 }],
  })
  /** ストリップ内・矩形より下 = 'drop' ゾーン。 */
  const BELOW = { x: 184, y: 300 }
  /** ストリップ内・矩形より上 = 'hardDrop' ゾーン。 */
  const ABOVE = { x: 184, y: 100 }

  function mockRect(el: HTMLElement, width = 400, height = 600): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    options: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: options.pointerId ?? 1,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
    })
    canvas.dispatchEvent(ev)
  }

  function down(p: { x: number; y: number }, pointerId = 1): void {
    fire('pointerdown', { pointerId, clientX: p.x, clientY: p.y })
  }
  function up(p: { x: number; y: number }, pointerId = 1): void {
    fire('pointerup', { pointerId, clientX: p.x, clientY: p.y })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    manager.setTapSplitProvider(() => INFO)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
    vi.useRealTimers()
  })

  it('TM105-01: 下ゾーンを 99ms で離すと何も出ない (drop も start/end もなし, Issue #363)', () => {
    down(BELOW)
    vi.advanceTimersByTime(99)
    up(BELOW)
    expect(received).toEqual([])
  })

  it('TM105-02: 下ゾーンで ちょうど 100ms 押し続けると dropStart が 1 回だけ発火し、追加で待っても増えない', () => {
    down(BELOW)
    vi.advanceTimersByTime(100)
    expect(received).toEqual(['dropStart'])
    vi.advanceTimersByTime(1000)
    expect(received).toEqual(['dropStart'])
  })

  it('TM105-03: dropHoldDelayMs を 250 にすると 100ms では発火せず 250ms で dropStart', () => {
    manager.detach()
    manager = new TouchManager({ dropHoldDelayMs: 250 })
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    manager.setTapSplitProvider(() => INFO)

    down(BELOW)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([])
    vi.advanceTimersByTime(150)
    expect(received).toEqual(['dropStart'])
  })

  it('TM105-04: 150ms 長押しして離すと dropStart → dropEnd で、末尾の drop は再発火しない', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    up(BELOW)
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-05: 長押し中の pointercancel で dropEnd が出て、その後の up は無視される', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    fire('pointercancel', { clientX: BELOW.x, clientY: BELOW.y })
    expect(received).toEqual(['dropStart', 'dropEnd'])
    up(BELOW)
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-06: 長押し中の window blur で dropEnd が出て、その後の up は無視される', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    window.dispatchEvent(new Event('blur'))
    expect(received).toEqual(['dropStart', 'dropEnd'])
    up(BELOW)
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-07: 長押し中の detach で dropEnd が 1 回だけ出て、detach 後の up / blur は無発火', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    manager.detach()
    expect(received).toEqual(['dropStart', 'dropEnd'])
    up(BELOW)
    window.dispatchEvent(new Event('blur'))
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-08: 100ms 前に dy=49 動いても長押しは維持され、100ms で dropStart、離して dropEnd', () => {
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 49 })
    vi.advanceTimersByTime(100)
    expect(received).toEqual(['dropStart'])
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 49 })
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-09: 100ms 前に dy=50 動くと長押しは取り消され、離した時点でも何も出ない (取消し境界は存続, Issue #363)', () => {
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 50 })
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 50 })
    expect(received).toEqual([])
  })

  it('TM105-10: 100ms 前に dx=50 動くと dropStart / dropEnd は出ず、離した時点も下ゾーン単発で無発火 (Issue #363)', () => {
    // 横移動もタップ扱いで開始位置で分類されるが、下ゾーン開始の
    // 単発タップは Issue #363 で無発火になった。ここで固定するのは
    // 「長押し対コマンドが一切出ない」ことと「取消し後も無発火」なこと。
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x + 50, clientY: BELOW.y })
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    fire('pointerup', { clientX: BELOW.x + 50, clientY: BELOW.y })
    expect(received).toEqual([])
  })

  it('TM105-11: dropStart 発火後の移動は長押しを取り消さず、離した時点は dropStart/dropEnd のみ (追加の単発発火なし, Issue #363)', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    expect(received).toEqual(['dropStart'])
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-12: タイマー満了前の純粋な下方向ドラッグは無発火で、その後待っても start/end は出ない (Issue #363)', () => {
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    expect(received).toEqual([])
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
  })

  it('TM105-13: 上ゾーンを 1000ms 長押ししても保持中は何も出ず、離した時点で hardDrop が 1 回だけ出る', () => {
    down(ABOVE)
    vi.advanceTimersByTime(1000)
    expect(received).toEqual([])
    up(ABOVE)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM105-14: 上ゾーンのクイックタップは hardDrop 1 回で、その後待ってもタイマーは漏れない', () => {
    down(ABOVE)
    up(ABOVE)
    expect(received).toEqual(['hardDrop'])
    vi.advanceTimersByTime(500)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM105-15: 矩形内とストリップ外の長押しでは dropStart は出ず、離した時点の既存コマンドだけが出る', () => {
    // 矩形内 (無発火ゾーン)。
    down({ x: 184, y: 224 })
    vi.advanceTimersByTime(500)
    up({ x: 184, y: 224 })
    expect(received).toEqual([])
    // ストリップ外・左 (上下位置によらず left)。
    down({ x: 100, y: 590 })
    vi.advanceTimersByTime(500)
    up({ x: 100, y: 590 })
    expect(received).toEqual(['left'])
    // ストリップ外・右 (上下位置によらず right)。
    down({ x: 300, y: 10 })
    vi.advanceTimersByTime(500)
    up({ x: 300, y: 10 })
    expect(received).toEqual(['left', 'right'])
  })

  it('TM105-16: provider 評価回数 — クイックタップは up 時の 1 回、長押しはタイマー満了時 + up 時の 2 回、down 時は 0 回', () => {
    const provider = vi.fn(() => INFO)
    manager.setTapSplitProvider(provider)

    down(BELOW)
    expect(provider).not.toHaveBeenCalled()
    up(BELOW)
    expect(provider).toHaveBeenCalledTimes(1)

    provider.mockClear()
    down(BELOW)
    expect(provider).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(provider).toHaveBeenCalledTimes(1)
    up(BELOW)
    expect(provider).toHaveBeenCalledTimes(2)
  })

  it('TM105-17: 長押し判定はタイマー満了時点の矩形で分類される (down 後に矩形が差し替わると dropStart は出ない)', () => {
    let current = INFO
    manager.setTapSplitProvider(() => current)
    down(BELOW)
    // 満了前に矩形を差し替える: (184, 300) は新矩形より上 = hardDrop ゾーン。
    current = infoFor({ startPx: 160, endPx: 208, topPx: 400, bottomPx: 448 })
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    up(BELOW)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM105-18: 2 本目のポインタは進行中の長押しを打ち切る (start/end は 1 組だけ、Issue #110)', () => {
    // Issue #110: 2 本指はひねり専用になり、単独ジェスチャは抑止される。
    // 長押し開始「前」に 2 本目が来たら長押しは始まらず、開始「後」に
    // 来たらその時点で dropEnd を出して打ち切る (加速を残さない)。
    down(BELOW, 1)
    vi.advanceTimersByTime(100)
    expect(received).toEqual(['dropStart'])
    down({ x: 100, y: 100 }, 2)
    expect(received).toEqual(['dropStart', 'dropEnd'])
    up({ x: 100, y: 100 }, 2)
    expect(received).toEqual(['dropStart', 'dropEnd'])
    up(BELOW, 1)
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })

  it('TM105-19: 空中フェーズの負矩形 (topPx:-96, bottomPx:-48) でも y=0 の長押しで dropStart / dropEnd が出る', () => {
    manager.setTapSplitProvider(() =>
      infoFor({ startPx: 160, endPx: 208, topPx: -96, bottomPx: -48 })
    )
    down({ x: 184, y: 0 })
    vi.advanceTimersByTime(150)
    expect(received).toEqual(['dropStart'])
    up({ x: 184, y: 0 })
    expect(received).toEqual(['dropStart', 'dropEnd'])
  })
})

/**
 * 2 本指ひねりの回転判定 (Issue #110)。
 *
 * ひねりは「2 点間ベクトルの角度」の累積変化で判定する:
 * - 累積が +45° を超えたら rotateRight、-45° を下回ったら rotateLeft を
 *   1 回発火し、累積はリセットされる (連続ひねりで繰り返し発火)。
 * - ちょうど ±45° では発火しない (厳密に超えたときだけ)。
 * - 角度は [-π, π] へ丸めて累積するため、±180° の巻き戻しを回転と
 *   誤検出しない。
 * - ひねりの指を離した後の残りの指は、単独ジェスチャへ復帰しない。
 *
 * 配置: pointer1 を (100, 300) に固定し、pointer2 を半径 100 の円弧上で
 * 角度指定して動かす。画面座標 (y 下向き) では正の角度変化が時計回り。
 */
describe('TouchManager の 2 本指ひねり (Issue #110)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  function mockRect(el: HTMLElement): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  const P1 = { x: 100, y: 300 }
  /** pointer1 を中心に半径 100・角度 deg (画面座標で時計回りが正) の点。 */
  function arc(deg: number): { x: number; y: number } {
    const rad = (deg * Math.PI) / 180
    return {
      x: P1.x + 100 * Math.cos(rad),
      y: P1.y + 100 * Math.sin(rad),
    }
  }

  /** ひねり開始 (2 本指を置く)。pointer2 は角度 0° の位置。 */
  function startTwist(): void {
    fire('pointerdown', 1, P1.x, P1.y)
    const start = arc(0)
    fire('pointerdown', 2, start.x, start.y)
  }

  /** pointer2 を指定角度まで小刻みに動かす。 */
  function moveP2To(deg: number): void {
    const p = arc(deg)
    fire('pointermove', 2, p.x, p.y)
  }

  function releaseAll(): void {
    fire('pointerup', 2, P1.x, P1.y)
    fire('pointerup', 1, P1.x, P1.y)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TW-1: pointer2 を合計 +50° 回すと rotateRight がちょうど 1 回だけ出る', () => {
    startTwist()
    for (const deg of [10, 20, 30, 40, 50]) moveP2To(deg)
    expect(received).toEqual(['rotateRight'])
    // 指を離してもタップ / スワイプ等の追加コマンドは出ない。
    releaseAll()
    expect(received).toEqual(['rotateRight'])
  })

  it('TW-2: pointer2 を合計 -50° 回すと rotateLeft がちょうど 1 回だけ出る', () => {
    startTwist()
    for (const deg of [-10, -20, -30, -40, -50]) moveP2To(deg)
    expect(received).toEqual(['rotateLeft'])
    releaseAll()
    expect(received).toEqual(['rotateLeft'])
  })

  it('TW-3: 累積ちょうど +45° では発火せず、+1° 追加で rotateRight が 1 回出る', () => {
    startTwist()
    // 相対ベクトル (100, 100) = ちょうど 45°。閾値は「超えたら」なので不発。
    fire('pointermove', 2, P1.x + 100, P1.y + 100)
    expect(received).toEqual([])
    moveP2To(46)
    expect(received).toEqual(['rotateRight'])
    releaseAll()
  })

  it('TW-4: 発火ごとに累積がリセットされ、残りの角度は次の発火へ持ち越される', () => {
    startTwist()
    moveP2To(20)
    moveP2To(40)
    expect(received).toEqual([])
    // 3 歩目で累積 60° > 45° → 1 回目が発火し、累積は 0 に戻る。
    moveP2To(60)
    expect(received).toEqual(['rotateRight'])
    // +30° だけでは 2 回目は出ない。
    moveP2To(90)
    expect(received).toEqual(['rotateRight'])
    // さらに +20° で累積 50° → 2 回目。
    moveP2To(110)
    expect(received).toEqual(['rotateRight', 'rotateRight'])
    releaseAll()
  })

  it('TW-5: pointer2 だけの円弧移動でも、下向き弧は rotateRight・上向き弧は rotateLeft', () => {
    // pointer1 は静止したまま、pointer2 が下向き (画面時計回り) に弧を描く。
    startTwist()
    for (const deg of [15, 30, 45, 60]) moveP2To(deg)
    expect(received).toEqual(['rotateRight'])
    releaseAll()

    received = []
    // 上向き (反時計回り) の弧。
    startTwist()
    for (const deg of [-15, -30, -45, -60]) moveP2To(deg)
    expect(received).toEqual(['rotateLeft'])
    releaseAll()
  })

  it('TW-6: ±180° の巻き戻しを跨ぐ微小回転 (+2° 相当) では発火しない', () => {
    // pointer2 は約 179° から出発し、-x 軸を跨いで約 -179° へ小刻みに
    // 動く。真の回転は +2° 程度で、角度の不連続を回転と誤検出しない。
    fire('pointerdown', 1, P1.x, P1.y)
    const start = arc(179)
    fire('pointerdown', 2, start.x, start.y)
    for (const deg of [179.7, -179.6, -179.2, -178.8]) moveP2To(deg)
    expect(received).toEqual([])
    releaseAll()
    expect(received).toEqual([])
  })

  it('TW-7: ひねりの片指を離した後の残りの指では何も発火せず、その後の単独タップは通常通り', () => {
    startTwist()
    moveP2To(20) // 閾値未満 (発火なし)。
    fire('pointerup', 2, P1.x, P1.y)
    // 残りの指を動かして離しても、タップ / スワイプ / 回転は出ない。
    fire('pointermove', 1, 150, 350)
    fire('pointerup', 1, 150, 350)
    expect(received).toEqual([])
    // 全て離れた後の通常の単独タップは復帰する。
    fire('pointerdown', 3, 50, 100)
    fire('pointerup', 3, 50, 100)
    expect(received).toEqual(['left'])
  })

  it('TW-8: ひねりの片指が pointercancel でも TW-7 と同じく残りの指は無発火', () => {
    startTwist()
    moveP2To(20)
    fire('pointercancel', 2, P1.x, P1.y)
    fire('pointermove', 1, 150, 350)
    fire('pointerup', 1, 150, 350)
    expect(received).toEqual([])
    fire('pointerdown', 3, 50, 100)
    fire('pointerup', 3, 50, 100)
    expect(received).toEqual(['left'])
  })

  it('TW-9: 3 本指で組の指が離れても、残り 2 本でひねりを継続でき回転が発火する (PR #127 レビュー)', () => {
    // pointer3 は pointer1 から見て角度 -45°・半径 200√2 の位置。
    const P3 = { x: 300, y: 100 }
    const R3 = Math.hypot(P3.x - P1.x, P3.y - P1.y)
    function arc3(deg: number): { x: number; y: number } {
      const rad = (deg * Math.PI) / 180
      return {
        x: P1.x + R3 * Math.cos(rad),
        y: P1.y + R3 * Math.sin(rad),
      }
    }
    startTwist()
    // 旧組 (1, 2) で +30° まで進める (未発火)。
    moveP2To(30)
    expect(received).toEqual([])
    // 3 本目を置いてから、組の指である pointer2 を離す。
    // 組は (1, 3) へ作り直され、基準はその時点の角度 (-45°) で、
    // 旧組の累積 +30° は持ち越されない。
    fire('pointerdown', 3, P3.x, P3.y)
    fire('pointerup', 2, P1.x, P1.y)
    // 新組で +30° (累積 30°) では発火しない。
    for (const deg of [-35, -25, -15]) {
      const p = arc3(deg)
      fire('pointermove', 3, p.x, p.y)
    }
    expect(received).toEqual([])
    // さらに +21° で累積 51° > 45° → rotateRight が発火する。
    // (旧実装では組が pointer2 を指したまま陳腐化し、残りの指では
    // 永遠に回転できなかった。)
    for (const deg of [-5, 6]) {
      const p = arc3(deg)
      fire('pointermove', 3, p.x, p.y)
    }
    expect(received).toEqual(['rotateRight'])
    fire('pointerup', 3, P1.x, P1.y)
    fire('pointerup', 1, P1.x, P1.y)
    expect(received).toEqual(['rotateRight'])
  })

  it('TW-10: ひねりの途中で 3 本目が加わっても、組が同じなら累積は保持される (PR #127 レビュー)', () => {
    startTwist()
    // 組 (1, 2) で +30° まで進める (未発火)。
    moveP2To(30)
    expect(received).toEqual([])
    // 3 本目が加わる。組 (1, 2) の構成は変わらないため、累積 30° は
    // 保持される (旧実装は pointerdown のたびに組を作り直して累積を
    // リセットしていた)。
    fire('pointerdown', 3, 300, 100)
    // +20° 追加で累積 50° > 45° → rotateRight がちょうど 1 回。
    moveP2To(40)
    moveP2To(50)
    expect(received).toEqual(['rotateRight'])
    fire('pointerup', 3, 300, 100)
    fire('pointerup', 2, P1.x, P1.y)
    fire('pointerup', 1, P1.x, P1.y)
    expect(received).toEqual(['rotateRight'])
  })
})

/**
 * コンテナ中心基準のタップ分類 (Issue #144)。
 *
 * 左右判定の基準は落下ブロックの端でも canvas の中心でもなく、エリアの
 * コンテナ中心 (provider の centerPx)。ストリップ (列) は上下ゾーン
 * (ブロック基準) だけを決め、左右には一切関与しないことを、中心と
 * ストリップ位置を独立に動かして固定する。canvas は 400×600。
 */
describe('TouchManager のコンテナ中心タップ分類 (Issue #144)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]
  let info: TapSplitInfo

  const STRIP_LEFT: TapStripRect = {
    startPx: 40,
    endPx: 88,
    topPx: 200,
    bottomPx: 248,
  }
  const STRIP_RIGHT: TapStripRect = {
    startPx: 312,
    endPx: 360,
    topPx: 200,
    bottomPx: 248,
  }
  const split = (rect: TapStripRect | null, centerPx = 200): TapSplitInfo => ({
    areas: [{ rect, centerPx }],
  })

  function mockRect(el: HTMLElement, width = 400, height = 600): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    options: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: options.pointerId ?? 1,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
    })
    canvas.dispatchEvent(ev)
  }

  function tap(x: number, y: number): void {
    fire('pointerdown', { clientX: x, clientY: y })
    fire('pointermove', { clientX: x, clientY: y })
    fire('pointerup', { clientX: x, clientY: y })
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    info = split(STRIP_LEFT)
    manager.setTapSplitProvider(() => info)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TM144-01: 方向安定性 — ストリップが左端→右端へ動いても、中心 (200) 固定なら同じタップの左右は変わらない', () => {
    info = split(STRIP_LEFT)
    tap(150, 100)
    tap(250, 100)
    info = split(STRIP_RIGHT)
    tap(150, 100)
    tap(250, 100)
    expect(received).toEqual(['left', 'right', 'left', 'right'])
  })

  it('TM144-02: down→up 間に provider の中心が差し替わると、up 時点の中心で分類される', () => {
    info = split(null, 200)
    fire('pointerdown', { clientX: 150, clientY: 100 })
    // down 時点の中心 200 では left になる位置。中心を 120 へ差し替える。
    info = split(null, 120)
    fire('pointerup', { clientX: 150, clientY: 100 })
    expect(received).toEqual(['right'])
  })

  it('TM144-03: 列×側マトリクス (判別子) — ストリップ左端 {40..88} でも x=150 は中心より左で left (旧ブロック基準なら right)', () => {
    info = split(STRIP_LEFT)
    tap(150, 100)
    expect(received).toEqual(['left'])
  })

  it('TM144-04: 列×側マトリクス (判別子) — ストリップ右端 {312..360} でも x=250 は中心より右で right (旧ブロック基準なら left)', () => {
    info = split(STRIP_RIGHT)
    tap(250, 100)
    expect(received).toEqual(['right'])
  })

  it('TM144-05: 中心を跨ぐストリップ {176..224} の対照 — ストリップ外は中心基準、ストリップ内・矩形内は無発火', () => {
    info = split({ startPx: 176, endPx: 224, topPx: 200, bottomPx: 248 })
    tap(150, 100)
    tap(250, 100)
    tap(200, 224)
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-06: 変位したストリップ {312..360} の上下ゾーン — (336,100) hardDrop / (336,300) 下ゾーン単発で無発火 / (336,224) 無発火 (Issue #363)', () => {
    info = split(STRIP_RIGHT)
    tap(336, 100)
    tap(336, 300)
    tap(336, 224)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM144-07: 変位したストリップ {40..88} の上下ゾーン — (64,100) hardDrop / (64,300) 下ゾーン単発で無発火 / (64,224) 無発火 (Issue #363)', () => {
    info = split(STRIP_LEFT)
    tap(64, 100)
    tap(64, 300)
    tap(64, 224)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM144-08: 中心境界 — x=199 → left、x=200 (=中心) → right、x=201 → right (ストリップは 200 を覆わない)', () => {
    info = split(STRIP_LEFT)
    tap(199, 100)
    tap(200, 100)
    tap(201, 100)
    expect(received).toEqual(['left', 'right', 'right'])
  })

  it('TM144-09: 小数の中心 200.5 — x=200 → left、x=201 → right', () => {
    info = split(null, 200.5)
    tap(200, 100)
    tap(201, 100)
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-10: ストリップが中心に勝つ — ストリップ {160..208}・中心 200 でも、ストリップ内は上下ゾーンが優先される', () => {
    info = split({ startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 })
    tap(205, 100)
    tap(205, 300)
    tap(205, 224)
    tap(195, 100)
    tap(195, 300)
    // 下ゾーン (y=300) の単発タップは Issue #363 で無発火。
    expect(received).toEqual(['hardDrop', 'hardDrop'])
  })

  it('TM144-11: 中心を覆う広いストリップ {176..272} では (250,224) は right ではなく無発火 (ストリップ内・矩形内)', () => {
    info = split({ startPx: 176, endPx: 272, topPx: 200, bottomPx: 248 })
    tap(250, 224)
    expect(received).toEqual([])
  })

  it('TM144-12: 落下ブロック無し (rect null) でも中心は供給され、(150,100) left / (250,100) right', () => {
    info = split(null, 200)
    tap(150, 100)
    tap(250, 100)
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-13: フォールバック — provider 未設定では画面半分ルール (x=199 left / x=200 right)', () => {
    manager.setTapSplitProvider(null)
    tap(199, 100)
    tap(200, 100)
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-14: フォールバック — provider が例外を投げても伝播せず画面半分ルールで分類される', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    expect(() => tap(100, 100)).not.toThrow()
    expect(received).toEqual(['left'])
  })

  it('TM144-15: フォールバック — provider が null を返すと画面半分ルールで分類される', () => {
    manager.setTapSplitProvider(() => null)
    tap(300, 100)
    expect(received).toEqual(['right'])
  })

  it('TM144-16: 開始位置が支配する — down (190,100) から閾値未満で (210,110) へ流れても開始位置で left', () => {
    info = split(null, 200)
    fire('pointerdown', { clientX: 190, clientY: 100 })
    fire('pointermove', { clientX: 210, clientY: 110 })
    fire('pointerup', { clientX: 210, clientY: 110 })
    expect(received).toEqual(['left'])
  })

  it('TM144-17: 旧形式 (単一矩形) の返却は読み替えず画面半分ルールに落ちる (互換シム廃止)', () => {
    // エリア分割前の単一矩形をそのまま返しても TapSplitInfo として
    // 受け付けない。ストリップ {40..88} の上下ゾーンではなく、
    // 画面半分ルール (x < 200 → left) で分類される。
    const legacy = STRIP_LEFT as unknown as TapSplitInfo
    manager.setTapSplitProvider(() => legacy)
    tap(64, 100)
    tap(64, 300)
    expect(received).toEqual(['left', 'left'])
  })

  it('TM144-18: provider が undefined を返しても伝播せず画面半分ルールで分類される', () => {
    manager.setTapSplitProvider(
      () => undefined as unknown as TapSplitInfo | null
    )
    expect(() => tap(100, 100)).not.toThrow()
    expect(() => tap(300, 100)).not.toThrow()
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-19: provider が { areas: [null] } を返しても伝播せず、そのポインタは画面半分ルールで分類される', () => {
    manager.setTapSplitProvider(
      () => ({ areas: [null] }) as unknown as TapSplitInfo
    )
    expect(() => tap(100, 100)).not.toThrow()
    expect(() => tap(300, 100)).not.toThrow()
    expect(received).toEqual(['left', 'right'])
  })

  it('TM144-20: centerPx が NaN のエリアは利用不可として画面半分ルールに落ち、ストリップ内でも上下ゾーンにならない', () => {
    info = split(STRIP_LEFT, NaN)
    // ストリップ {40..88} 内・矩形より上 / 下でも hardDrop / drop には
    // ならず、画面半分ルール (x < 200 → left) で分類される。
    tap(64, 100)
    tap(64, 300)
    tap(250, 100)
    expect(received).toEqual(['left', 'left', 'right'])
  })
})

/**
 * 対戦テリトリーのタップ分類 (Issue #144)。
 *
 * territoryCount = 2: テリトリーは pointerdown の x と canvas 半分 (200)
 * で固定され (左 = エリア 0 / P1、右 = エリア 1 / P2)、分類はエリア
 * ごとの中心 (area0 = 100、area1 = 300) とストリップで行う。コマンドは
 * (cmd, areaIndex) で記録する。canvas は 400×600。
 */
describe('TouchManager の対戦テリトリー分類 (Issue #144)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: [TouchCommand, number][]
  let info: TapSplitInfo

  const STRIP_P1: TapStripRect = {
    startPx: 40,
    endPx: 88,
    topPx: 200,
    bottomPx: 248,
  }
  const STRIP_P2: TapStripRect = {
    startPx: 312,
    endPx: 360,
    topPx: 200,
    bottomPx: 248,
  }
  const battleInfo = (
    rect0: TapStripRect | null,
    rect1: TapStripRect | null
  ): TapSplitInfo => ({
    areas: [
      { rect: rect0, centerPx: 100 },
      { rect: rect1, centerPx: 300 },
    ],
  })

  function mockRect(el: HTMLElement, width = 400, height = 600): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  function tap(pointerId: number, x: number, y: number): void {
    fire('pointerdown', pointerId, x, y)
    fire('pointerup', pointerId, x, y)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand((cmd, areaIndex) => received.push([cmd, areaIndex]))
    manager.attach(canvas)
    info = battleInfo(null, null)
    manager.setTapSplitProvider(() => info, 2)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TM144V-01: 各エリアの中心基準 — (120,100) → (right,0)、(80,100) → (left,0)、(280,100) → (left,1)、(320,100) → (right,1)', () => {
    tap(1, 120, 100)
    tap(1, 80, 100)
    tap(1, 280, 100)
    tap(1, 320, 100)
    expect(received).toEqual([
      ['right', 0],
      ['left', 0],
      ['left', 1],
      ['right', 1],
    ])
  })

  it('TM144V-02: コンテナ外のタップも無効化されない — (10,100) → (left,0)、(390,100) → (right,1)', () => {
    tap(1, 10, 100)
    tap(1, 390, 100)
    expect(received).toEqual([
      ['left', 0],
      ['right', 1],
    ])
  })

  it('TM144V-03: テリトリーは開始位置で固定 — down (190,100) から半分を越えて (210,110) へ流れてもエリア 0 で分類される', () => {
    fire('pointerdown', 1, 190, 100)
    fire('pointermove', 1, 210, 110)
    fire('pointerup', 1, 210, 110)
    // 開始位置 190 はエリア 0 の中心 100 以上 → right、エリアは 0 のまま。
    expect(received).toEqual([['right', 0]])
  })

  it('TM144V-04: 両テリトリー同時タップは独立に発火する — A を離すと (right,0)、B を離すと (left,1)', () => {
    fire('pointerdown', 1, 120, 100)
    fire('pointerdown', 2, 280, 100)
    fire('pointerup', 1, 120, 100)
    expect(received).toEqual([['right', 0]])
    fire('pointerup', 2, 280, 100)
    expect(received).toEqual([
      ['right', 0],
      ['left', 1],
    ])
  })

  it('TM144V-05: エリアごとのストリップ — P2 ストリップ {312..360} 内 (336,100) → (hardDrop,1)、P1 ストリップ {40..88} 内 (64,100) → (hardDrop,0)', () => {
    info = battleInfo(STRIP_P1, STRIP_P2)
    tap(1, 336, 100)
    tap(1, 64, 100)
    expect(received).toEqual([
      ['hardDrop', 1],
      ['hardDrop', 0],
    ])
  })

  it('TM144V-06: ひねりはテリトリー内だけ — エリア 0 の 2 本指ひねりは (rotateRight,0) だけを発火する', () => {
    // pointer1 (60,300) を軸に pointer2 を半径 80 で +50° 回す。
    fire('pointerdown', 1, 60, 300)
    fire('pointerdown', 2, 140, 300)
    fire(
      'pointermove',
      2,
      60 + 80 * Math.cos((50 * Math.PI) / 180),
      300 + 80 * Math.sin((50 * Math.PI) / 180)
    )
    expect(received).toEqual([['rotateRight', 0]])
    fire('pointerup', 2, 140, 300)
    fire('pointerup', 1, 60, 300)
    expect(received).toEqual([['rotateRight', 0]])
  })

  it('TM144V-07: ひねりはテリトリー内だけ — エリア 1 の 2 本指ひねりは (rotateRight,1) だけを発火する', () => {
    fire('pointerdown', 1, 260, 300)
    fire('pointerdown', 2, 340, 300)
    fire(
      'pointermove',
      2,
      260 + 80 * Math.cos((50 * Math.PI) / 180),
      300 + 80 * Math.sin((50 * Math.PI) / 180)
    )
    expect(received).toEqual([['rotateRight', 1]])
    fire('pointerup', 2, 340, 300)
    fire('pointerup', 1, 260, 300)
    expect(received).toEqual([['rotateRight', 1]])
  })

  it('TM144V-08: テリトリーを跨ぐ 2 本指は組にならない — 相対角度が 45° を超えて動いても rotate は出ず、各指のタップは独立に分類される', () => {
    fire('pointerdown', 1, 100, 300)
    fire('pointerdown', 2, 300, 300)
    // 2 点間ベクトルは (200,0) → (50,100) で約 +63° 変化するが、
    // テリトリーが違うためひねりの組にはならない。
    fire('pointermove', 2, 150, 400)
    expect(received).toEqual([])
    // 横優勢の移動はタップ扱いで開始位置 (300,300) をエリア 1 の
    // 中心 300 で分類 → right。
    fire('pointerup', 2, 150, 400)
    expect(received).toEqual([['right', 1]])
    // もう一方の指も単独タップとして分類される (抑止されない)。
    // 開始位置 100 はエリア 0 の中心 100 以上 → right。
    fire('pointerup', 1, 100, 300)
    expect(received).toEqual([
      ['right', 1],
      ['right', 0],
    ])
  })

  it('TM144V-09: エリア 1 に落下ブロックが無くても (rect null) 中心 300 で分類される — (280,100) → (left,1)', () => {
    info = battleInfo(STRIP_P1, null)
    tap(1, 280, 100)
    expect(received).toEqual([['left', 1]])
  })

  it('TM144V-10: info にエリア 1 が無い場合、そのポインタは他エリアの基準を借りず画面半分ルールで分類される', () => {
    // エリアは 1 件だけ。エリア 0 のストリップ {160..288} は
    // テリトリー境界 (200) を跨いでエリア 1 側へ張り出している。
    info = {
      areas: [
        {
          rect: { startPx: 160, endPx: 288, topPx: 200, bottomPx: 248 },
          centerPx: 100,
        },
      ],
    }
    // エリア 0 のポインタは従来通りエリア 0 のストリップで分類される。
    tap(1, 180, 100)
    // エリア 1 のポインタはエリアが欠けているため、エリア 0 の
    // ストリップ (借りれば hardDrop / drop) ではなく画面半分ルール
    // (x >= 200 → right、ストリップゾーン無し) で分類され、
    // areaIndex は 1 のまま通知される。
    tap(1, 260, 100)
    tap(1, 260, 300)
    expect(received).toEqual([
      ['hardDrop', 0],
      ['right', 1],
      ['right', 1],
    ])
  })

  it('TM144V-11: centerPx が null のエリア (利用不可) はそのポインタだけ画面半分ルールに落ち、健全なエリアは維持される', () => {
    // 対戦で片方の盤面サイズが未確定のときの表現 (main.ts の provider):
    // areas はインデックスを揃えたまま、利用不可エリアは
    // centerPx: null で返る。rect があってもエリアごと無効になる。
    info = {
      areas: [
        { rect: STRIP_P1, centerPx: 100 },
        { rect: STRIP_P2, centerPx: null },
      ],
    }
    // 健全なエリア 0 は中心 100 / ストリップで従来通り分類される。
    tap(1, 120, 100)
    tap(1, 64, 100)
    // エリア 1 は利用不可: P2 ストリップ {312..360} 内でも上下ゾーンに
    // ならず、画面半分ルール (x >= 200 → right) で分類される。
    tap(1, 336, 100)
    tap(1, 336, 300)
    expect(received).toEqual([
      ['right', 0],
      ['hardDrop', 0],
      ['right', 1],
      ['right', 1],
    ])
  })

  it('TM144V-12: areas[1] が null でも伝播せず、エリア 1 のポインタは画面半分ルールで分類される', () => {
    info = {
      areas: [{ rect: STRIP_P1, centerPx: 100 }, null],
    } as unknown as TapSplitInfo
    expect(() => tap(1, 336, 100)).not.toThrow()
    expect(() => tap(1, 336, 300)).not.toThrow()
    expect(received).toEqual([
      ['right', 1],
      ['right', 1],
    ])
  })

  it('TM144V-13: provider が例外を投げてもエリア 1 の 2 本指ひねりは組になり (rotateRight,1) が発火する', () => {
    // provider は pointerdown / pointermove では呼ばれず、唯一の
    // 呼び出し箇所も例外を捕捉するため、例外を投げる provider でも
    // ひねりの組化と回転発火は壊れない。
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    }, 2)
    fire('pointerdown', 1, 260, 300)
    fire('pointerdown', 2, 340, 300)
    fire(
      'pointermove',
      2,
      260 + 80 * Math.cos((50 * Math.PI) / 180),
      300 + 80 * Math.sin((50 * Math.PI) / 180)
    )
    expect(received).toEqual([['rotateRight', 1]])
    fire('pointerup', 2, 340, 300)
    fire('pointerup', 1, 260, 300)
    expect(received).toEqual([['rotateRight', 1]])
  })
})

/**
 * 長押しソフトドロップと #144 分類の相互作用 (fake timers)。
 *
 * - シングル: ストリップ内の下ゾーン長押しは従来通り dropStart/dropEnd。
 *   ストリップ外の長押しは drop ゾーンではないため dropStart は出ず、
 *   離した時点で中心基準の左右になる。
 * - 対戦: エリア 1 (P2) のストリップ下ゾーン長押しは areaIndex 1 付きで
 *   dropStart/dropEnd が対で出る。
 */
describe('TouchManager の長押しとコンテナ中心分類 (Issue #105 / #144)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: [TouchCommand, number][]

  const STRIP_RIGHT: TapStripRect = {
    startPx: 312,
    endPx: 360,
    topPx: 200,
    bottomPx: 248,
  }

  function mockRect(el: HTMLElement, width = 400, height = 600): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand((cmd, areaIndex) => received.push([cmd, areaIndex]))
    manager.attach(canvas)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
    vi.useRealTimers()
  })

  it('TM144H-01: シングル — ストリップ内・下ゾーンの長押しは dropStart/dropEnd の対 (areaIndex 0)', () => {
    manager.setTapSplitProvider(() => ({
      areas: [{ rect: STRIP_RIGHT, centerPx: 200 }],
    }))
    fire('pointerdown', 1, 336, 300)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([['dropStart', 0]])
    fire('pointerup', 1, 336, 300)
    expect(received).toEqual([
      ['dropStart', 0],
      ['dropEnd', 0],
    ])
  })

  it('TM144H-02: シングル — ストリップ外 (150,300) の長押しでは dropStart は出ず、離した時点で中心基準の left になる', () => {
    manager.setTapSplitProvider(() => ({
      areas: [{ rect: STRIP_RIGHT, centerPx: 200 }],
    }))
    fire('pointerdown', 1, 150, 300)
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    fire('pointerup', 1, 150, 300)
    expect(received).toEqual([['left', 0]])
  })

  it('TM144H-03: 対戦 — エリア 1 のストリップ下ゾーン長押しは areaIndex 1 付きの dropStart/dropEnd になる', () => {
    manager.setTapSplitProvider(
      () => ({
        areas: [
          {
            rect: { startPx: 40, endPx: 88, topPx: 200, bottomPx: 248 },
            centerPx: 100,
          },
          { rect: STRIP_RIGHT, centerPx: 300 },
        ],
      }),
      2
    )
    fire('pointerdown', 1, 336, 300)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([['dropStart', 1]])
    fire('pointerup', 1, 336, 300)
    expect(received).toEqual([
      ['dropStart', 1],
      ['dropEnd', 1],
    ])
  })
})
describe('TouchManager の 2 本指ひねり追加ケース (Issue #142)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  function mockRect(el: HTMLElement): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  const P1 = { x: 100, y: 300 }
  function arc(deg: number): { x: number; y: number } {
    const rad = (deg * Math.PI) / 180
    return {
      x: P1.x + 100 * Math.cos(rad),
      y: P1.y + 100 * Math.sin(rad),
    }
  }

  function startTwist(): void {
    fire('pointerdown', 1, P1.x, P1.y)
    const start = arc(0)
    fire('pointerdown', 2, start.x, start.y)
  }

  function moveP2To(deg: number): void {
    const p = arc(deg)
    fire('pointermove', 2, p.x, p.y)
  }

  function releaseAll(): void {
    fire('pointerup', 2, P1.x, P1.y)
    fire('pointerup', 1, P1.x, P1.y)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TW-11: 累積ちょうど -45° では発火せず、-1° 追加で rotateLeft が 1 回出る (TW-3 の鏡像)', () => {
    startTwist()
    // 相対ベクトル (100, -100) = ちょうど -45°。閾値は「下回ったら」なので不発。
    fire('pointermove', 2, P1.x + 100, P1.y - 100)
    expect(received).toEqual([])
    moveP2To(-46)
    expect(received).toEqual(['rotateLeft'])
    releaseAll()
    expect(received).toEqual(['rotateLeft'])
  })

  it('TW-14: +50° で rotateRight が発火し、新基準から -50° で rotateLeft が続く', () => {
    startTwist()
    for (const deg of [10, 20, 30, 40, 50]) moveP2To(deg)
    expect(received).toEqual(['rotateRight'])
    // 発火時点 (50°) が新基準。そこから -50° で累積 -50° < -45°。
    for (const deg of [40, 30, 20, 10, 0]) moveP2To(deg)
    expect(received).toEqual(['rotateRight', 'rotateLeft'])
    releaseAll()
    expect(received).toEqual(['rotateRight', 'rotateLeft'])
  })

  it('TW-15: P2 が約 -179° から -x 軸を跨いで約 +179° へ動いても (真の回転約 -2°) 発火しない', () => {
    fire('pointerdown', 1, P1.x, P1.y)
    const start = arc(-179)
    fire('pointerdown', 2, start.x, start.y)
    // -179 → -179.5 → (+179.5 は -180.5 の巻き戻し) → +179。
    // 巻き戻しを丸めた真の増分は -0.5, -1.0, -0.5 の累積 -2°。
    for (const deg of [-179.5, 179.5, 179]) moveP2To(deg)
    expect(received).toEqual([])
    releaseAll()
    expect(received).toEqual([])
  })

  it('TW-16: P2 が 170° から ±180° を跨いで -140° まで進むと (真の累積 +50°) rotateRight が 1 回出る', () => {
    fire('pointerdown', 1, P1.x, P1.y)
    const start = arc(170)
    fire('pointerdown', 2, start.x, start.y)
    // 各歩は 10° 以下。180 の次は -170 (増分 +10° として丸められる)。
    for (const deg of [180, -170, -160, -150]) moveP2To(deg)
    expect(received).toEqual([])
    moveP2To(-140)
    expect(received).toEqual(['rotateRight'])
    releaseAll()
    expect(received).toEqual(['rotateRight'])
  })

  it('TW-17: 組 (1,2) 以外の pointer3 だけを大きく動かしても何も発火しない', () => {
    startTwist()
    fire('pointerdown', 3, 300, 100)
    // pointer3 の大きな弧移動 + 水平移動。組の角度にも重心にも寄与しない。
    fire('pointermove', 3, 350, 250)
    fire('pointermove', 3, 250, 400)
    fire('pointermove', 3, 50, 350)
    fire('pointermove', 3, 380, 120)
    expect(received).toEqual([])
    fire('pointerup', 3, 380, 120)
    releaseAll()
    expect(received).toEqual([])
  })

  it('TW-18: 組の指が pointercancel で離れても、新組 (1,3) で累積リセットのうえひねりを継続できる (TW-9 の cancel 版)', () => {
    const P3 = { x: 300, y: 100 }
    const R3 = Math.hypot(P3.x - P1.x, P3.y - P1.y)
    function arc3(deg: number): { x: number; y: number } {
      const rad = (deg * Math.PI) / 180
      return {
        x: P1.x + R3 * Math.cos(rad),
        y: P1.y + R3 * Math.sin(rad),
      }
    }
    startTwist()
    moveP2To(30)
    expect(received).toEqual([])
    fire('pointerdown', 3, P3.x, P3.y)
    fire('pointercancel', 2, P1.x, P1.y)
    // 新組 (1,3) の基準はその時点の角度 (-45°)、旧累積 +30° は持ち越されない。
    for (const deg of [-35, -25, -15]) {
      const p = arc3(deg)
      fire('pointermove', 3, p.x, p.y)
    }
    expect(received).toEqual([])
    for (const deg of [-5, 6]) {
      const p = arc3(deg)
      fire('pointermove', 3, p.x, p.y)
    }
    expect(received).toEqual(['rotateRight'])
    fire('pointerup', 3, P1.x, P1.y)
    fire('pointerup', 1, P1.x, P1.y)
    expect(received).toEqual(['rotateRight'])
  })

  it('TW-19: ひねり途中の window blur で全てリセットされ、その後の move/up は無発火、後の単独タップは通常分類される', () => {
    startTwist()
    moveP2To(30)
    expect(received).toEqual([])
    window.dispatchEvent(new Event('blur'))
    // blur 後の残り指の move / up は一切発火しない。
    moveP2To(80)
    fire('pointermove', 1, 150, 350)
    releaseAll()
    expect(received).toEqual([])
    // 新しい単独タップは通常通り分類される。
    fire('pointerdown', 3, 50, 100)
    fire('pointerup', 3, 50, 100)
    expect(received).toEqual(['left'])
  })
})

/**
 * 単独タッチが回転に化けないこと (Issue #142)。
 *
 * 回転は 2 本指ジェスチャ専用 (kako の確定仕様)。単独指の斜めドリフト・
 * 横優勢ドラッグ・円弧トレースはいずれも従来のタップ / スワイプ分類に
 * 落ち、rotateLeft / rotateRight は決して出ない。分類は統合モデル
 * (Issue #144) の provider で、ストリップ 160..208 とその中点 184 を
 * コンテナ中心として供給する (ストリップ外の左右は中心基準になる)。
 */
describe('TouchManager の単独タッチ非回転 (Issue #142)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }

  function mockRect(el: HTMLElement): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    options: { pointerId?: number; clientX?: number; clientY?: number } = {}
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: options.pointerId ?? 1,
      clientX: options.clientX ?? 0,
      clientY: options.clientY ?? 0,
    })
    canvas.dispatchEvent(ev)
  }

  function gesture(x1: number, y1: number, x2: number, y2: number): void {
    fire('pointerdown', { clientX: x1, clientY: y1 })
    fire('pointermove', { clientX: x2, clientY: y2 })
    fire('pointerup', { clientX: x2, clientY: y2 })
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 600
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    manager.setTapSplitProvider(() => ({
      areas: [{ rect: RECT, centerPx: 184 }],
    }))
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
  })

  it('TM-D1: 単独指の斜めドリフト (dx=+30, dy=+30、共に閾値未満) は開始位置の左右分類になり、回転は出ない', () => {
    // ストリップより左から開始 → left。
    gesture(100, 300, 130, 330)
    expect(received).toEqual(['left'])
    // ストリップより右から開始 → right。
    gesture(300, 300, 330, 330)
    expect(received).toEqual(['left', 'right'])
  })

  it('TM-D2: 単独指の横優勢ドラッグ (dx=+80, dy=+40) はストリップ右開始で right になり、drop にも回転にもならない', () => {
    gesture(300, 300, 380, 340)
    expect(received).toEqual(['right'])
  })

  it('TM-D3: 単独指が円弧を 1 周トレースしても回転コマンドは出ない (開始位置のタップ分類のみ)', () => {
    // 中心 (200,300)・半径 100 の円を 180° の位置から 1 周して戻る。
    const center = { x: 200, y: 300 }
    function onCircle(deg: number): { x: number; y: number } {
      const rad = (deg * Math.PI) / 180
      return {
        x: center.x + 100 * Math.cos(rad),
        y: center.y + 100 * Math.sin(rad),
      }
    }
    const start = onCircle(180)
    fire('pointerdown', { clientX: start.x, clientY: start.y })
    for (const deg of [225, 270, 315, 360, 405, 450, 495, 540]) {
      const p = onCircle(deg)
      fire('pointermove', { clientX: p.x, clientY: p.y })
    }
    fire('pointerup', { clientX: start.x, clientY: start.y })
    // 開始位置 (100,300) はストリップより左で、移動量 0 のタップ扱い。
    expect(received).toEqual(['left'])
    expect(received).not.toContain('rotateLeft')
    expect(received).not.toContain('rotateRight')
  })
})

/**
 * 2 本指ドラッグの回転判定 (Issue #142)。
 *
 * 組の重心の累積水平移動量が ±TWIST_DRAG_THRESHOLD_PX (= 50、厳密に
 * 超えたときだけ) を超えたら回転を 1 回発火し、角度・ドラッグ両方の
 * 累積をリセットして基準を取り直す。角度が先に評価され、1 回の更新で
 * 発火は最大 1 回。縦成分は打ち消し条件にならない (横成分のみ数える)。
 *
 * 配置: pair は (100,300) と (200,300) の水平 100px 間隔。
 * sweep は両指を同じオフセットで小刻みに動かし、組ベクトルを一定に保つ。
 */
describe('TouchManager の 2 本指ドラッグ (Issue #142)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  const T = TWIST_DRAG_THRESHOLD_PX

  function mockRect(el: HTMLElement): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  const pos = new Map<number, { x: number; y: number }>()

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  function down(id: number, x: number, y: number): void {
    pos.set(id, { x, y })
    fire('pointerdown', id, x, y)
  }
  function move(id: number, x: number, y: number): void {
    pos.set(id, { x, y })
    fire('pointermove', id, x, y)
  }
  function up(id: number): void {
    const p = pos.get(id) ?? { x: 0, y: 0 }
    fire('pointerup', id, p.x, p.y)
    pos.delete(id)
  }

  /** 標準の組 (1,2) を水平 100px 間隔で置く。 */
  function startPair(): void {
    down(1, 100, 300)
    down(2, 200, 300)
  }

  /**
   * ids の全指を合計 (dx, dy) だけ、小刻み (1 歩あたり最大 step px) に
   * 同じオフセットで動かす。組ベクトルは一定に保たれる。
   */
  function sweep(ids: number[], dx: number, dy: number, step = 10): void {
    const steps = Math.max(
      1,
      Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step)
    )
    const incX = dx / steps
    const incY = dy / steps
    for (let i = 0; i < steps; i++) {
      for (const id of ids) {
        const p = pos.get(id)!
        move(id, p.x + incX, p.y + incY)
      }
    }
  }

  function endGesture(ids: number[]): void {
    for (const id of ids) up(id)
  }

  beforeEach(() => {
    canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand(cmd => received.push(cmd))
    manager.attach(canvas)
    pos.clear()
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
    pos.clear()
  })

  it('TD-1: 右へ T-10 の sweep でも、別ジェスチャで左へ T-10 の sweep でも発火しない', () => {
    expect(T).toBe(50)
    startPair()
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual([])
    endGesture([1, 2])

    startPair()
    sweep([1, 2], -(T - 10), 0)
    expect(received).toEqual([])
    endGesture([1, 2])
    expect(received).toEqual([])
  })

  it('TD-2: 右 sweep は閾値を跨ぐ歩でだけ rotateRight が 1 回出て、左の鏡像も同じ', () => {
    startPair()
    // 10px × 5 = 50 は「超えて」いないので不発。
    for (let i = 0; i < 5; i++) sweep([1, 2], 10, 0)
    expect(received).toEqual([])
    // 次の 10px で累積 60 > 50 → この歩でちょうど 1 回。
    sweep([1, 2], 10, 0)
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 2])

    received = []
    startPair()
    for (let i = 0; i < 5; i++) sweep([1, 2], -10, 0)
    expect(received).toEqual([])
    sweep([1, 2], -10, 0)
    expect(received).toEqual(['rotateLeft'])
    endGesture([1, 2])
  })

  it('TD-3: 発火後さらに T+10 進めるともう 1 回だけ出て、その後の T-10 では出ない', () => {
    startPair()
    sweep([1, 2], T + 10, 0)
    expect(received).toEqual(['rotateRight'])
    // 発火で累積は 0 に戻っている。もう T+10 で 2 回目がちょうど 1 回。
    sweep([1, 2], T + 10, 0)
    expect(received).toEqual(['rotateRight', 'rotateRight'])
    // さらに T-10 では 3 回目は出ない。
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual(['rotateRight', 'rotateRight'])
    endGesture([1, 2])
  })

  it('TD-4: 縦成分が横成分より大きい斜め sweep でも、横成分が閾値を超えれば回転が 1 回ずつ出る', () => {
    // 各方向とも合計 (dx, dy) = (±66, ±110): |dy| > |dx| でも打ち消されない。
    const cases: {
      dx: number
      dy: number
      expected: TouchCommand
    }[] = [
      { dx: 66, dy: -110, expected: 'rotateRight' },
      { dx: 66, dy: 110, expected: 'rotateRight' },
      { dx: -66, dy: -110, expected: 'rotateLeft' },
      { dx: -66, dy: 110, expected: 'rotateLeft' },
    ]
    for (const c of cases) {
      received = []
      startPair()
      sweep([1, 2], c.dx, c.dy)
      expect(received).toEqual([c.expected])
      endGesture([1, 2])
    }
  })

  it('TD-5: 真下 200px でも、別ジェスチャの真上 200px でも何も発火しない (回転も drop/hardDrop もなし)', () => {
    startPair()
    sweep([1, 2], 0, 200)
    expect(received).toEqual([])
    endGesture([1, 2])
    expect(received).toEqual([])

    startPair()
    sweep([1, 2], 0, -200)
    expect(received).toEqual([])
    endGesture([1, 2])
    expect(received).toEqual([])
  })

  it('TD-6: ±5px の往復 jitter 20 回でも、T-1 までの単調な creep でも発火しない', () => {
    startPair()
    for (let i = 0; i < 20; i++) {
      sweep([1, 2], i % 2 === 0 ? 5 : -5, 0, 5)
    }
    expect(received).toEqual([])
    endGesture([1, 2])

    startPair()
    sweep([1, 2], T - 1, 0, 7)
    expect(received).toEqual([])
    endGesture([1, 2])
  })

  it('TD-7: 右 T-10 の後に左へ大きく戻すと、正味の累積が -T を下回る歩でだけ rotateLeft が 1 回出る', () => {
    startPair()
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual([])
    // 左へ (T-10)+(T+10) = 100 戻す計画のうち 90 まで: 正味 -50 は
    // 「下回って」いないので不発。
    sweep([1, 2], -90, 0)
    expect(received).toEqual([])
    // 残り 10 で正味 -60 < -50 → ここでちょうど 1 回。
    sweep([1, 2], -10, 0)
    expect(received).toEqual(['rotateLeft'])
    endGesture([1, 2])
  })

  it('TD-8: ドラッグ累積が約 T-10 のときに角度が +45° を超えると、その歩で rotateRight が 1 回だけ出て、後の +15px 移動では再発火しない', () => {
    startPair()
    // まず平行移動でドラッグ累積を T-10 = 40 まで貯める (角度は不変)。
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual([])
    // P1 (140,300) を中心に P2 を円弧上でひねる。角度が 45° を超える
    // 歩 (50°) で発火し、両累積がリセットされる。
    const center = { x: 140, y: 300 }
    for (const deg of [10, 20, 30, 40, 50]) {
      const rad = (deg * Math.PI) / 180
      move(2, center.x + 100 * Math.cos(rad), center.y + 100 * Math.sin(rad))
    }
    expect(received).toEqual(['rotateRight'])
    // ドラッグ累積もリセット済みなので、さらに右へ 15px では出ない。
    sweep([1, 2], 15, 0, 5)
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 2])
  })

  it('TD-9: 角度が約 +40° のときにドラッグが +T を超えると rotateRight が 1 回だけ出て、後の +10° のひねりでは再発火しない', () => {
    startPair()
    // P2 を +40° までひねる (角度累積 40°、未発火)。
    for (const deg of [10, 20, 30, 40]) {
      const rad = (deg * Math.PI) / 180
      move(2, 100 + 100 * Math.cos(rad), 300 + 100 * Math.sin(rad))
    }
    expect(received).toEqual([])
    // 平行移動でドラッグを跨がせる。ひねりで重心が左へ寄った分を含む
    // ため +60 では未達、+70 で発火する (角度累積は 40° のまま保持)。
    sweep([1, 2], 60, 0)
    expect(received).toEqual([])
    sweep([1, 2], 10, 0)
    expect(received).toEqual(['rotateRight'])
    // 角度累積もリセット済みなので、さらに +10° ひねっても出ない。
    const p1 = pos.get(1)!
    const p2 = pos.get(2)!
    const base = Math.atan2(p2.y - p1.y, p2.x - p1.x)
    const r = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const next = base + (10 * Math.PI) / 180
    move(2, p1.x + r * Math.cos(next), p1.y + r * Math.sin(next))
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 2])
  })

  it('TD-11: 組の指が離れて組が (1,3) に作り直されるとドラッグ累積はリセットされる', () => {
    startPair()
    down(3, 300, 300)
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual([])
    // pointer2 が離れ、組は (1,3) へ。ドラッグ累積はリセットされる。
    up(2)
    sweep([1, 3], T - 10, 0)
    expect(received).toEqual([])
    // さらに +11px で新組の累積が 51 > 50 → ちょうど 1 回。
    sweep([1, 3], 11, 0)
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 3])
  })

  it('TD-12: 3 本目が加わっても組が同じならドラッグ累積は保持される', () => {
    startPair()
    sweep([1, 2], T - 10, 0)
    expect(received).toEqual([])
    down(3, 300, 100)
    // 組 (1,2) は不変で累積 40 は保持される。+11px で 51 > 50 → 1 回。
    sweep([1, 2], 11, 0)
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 2, 3])
  })

  it('TD-13: 部分ドラッグ後に指を 1 本ずつ (残りを動かしてから) 離しても何も出ず、その後の単独ジェスチャは通常通り', () => {
    startPair()
    sweep([1, 2], T - 10, 0)
    up(2)
    // 残りの指を大きく動かしてから離しても、単独分類へは復帰しない。
    const p1 = pos.get(1)!
    move(1, p1.x + 120, p1.y + 60)
    up(1)
    expect(received).toEqual([])
    // 全て離れた後の単独タップは通常分類される。
    down(4, 50, 100)
    up(4)
    expect(received).toEqual(['left'])
    // 単独の下方向ドラッグは開始位置 (100,100) のタップ分類で left になる
    // (Issue #363: 下スワイプの drop は撤去)。
    down(5, 100, 100)
    move(5, 100, 200)
    up(5)
    expect(received).toEqual(['left', 'left'])
  })

  it('TD-14: pointer2 だけを組軸方向へ動かすと重心移動はその半分で測られる (移動 T+10 では不発、総移動 2T 超で 1 回)', () => {
    startPair()
    // P2 だけ +60 (T+10): 重心は +30 しか動かず不発。
    for (let i = 0; i < 6; i++) {
      const p = pos.get(2)!
      move(2, p.x + 10, p.y)
    }
    expect(received).toEqual([])
    // P2 の総移動が 110 (重心 +55 > 50) に達する歩で 1 回だけ発火する。
    for (let i = 0; i < 6; i++) {
      const p = pos.get(2)!
      move(2, p.x + 10, p.y)
    }
    expect(received).toEqual(['rotateRight'])
    endGesture([1, 2])
    expect(received).toEqual(['rotateRight'])
  })
})

/**
 * テリトリー分割のピニング (Issue #142 の領域分割を Issue #144 の
 * 統合モデルへ移植したもの)。
 *
 * #142 の resolver (文字列 regionId) は #144 のテリトリー数 + エリア
 * 番号 (0 = P1 / 1 = P2) に置き換わったため、コマンドは
 * (cmd, areaIndex) のタプルで記録する。provider は () => null を
 * テリトリー数 2 で登録し、分類は画面半分ルールに落としつつ分割
 * だけを有効にする。RG-8a / RG-8b (resolver の null / 例外時の既定
 * 領域フォールバック) は、resolver 自体が統合モデルに存在しないため
 * 廃止した (provider の失敗時フォールバックは TM144-14 / 15 が固定
 * する)。fake timers はこの describe 内に閉じる (長押し系
 * RG-5 / RG-9 / RG-11 用)。
 */
describe('TouchManager の領域分割 (Issue #142)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: [TouchCommand, number][]

  /** 左半分の 'drop' ゾーンを作る p1 用矩形 (ストリップ 80..120)。 */
  const P1_RECT = { startPx: 80, endPx: 120, topPx: 200, bottomPx: 248 }
  /** 右半分の分類用 p2 矩形 (ストリップ 280..320)。 */
  const P2_RECT = { startPx: 280, endPx: 320, topPx: 200, bottomPx: 248 }

  function mockRect(el: HTMLElement): void {
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
  }

  const pos = new Map<number, { x: number; y: number }>()

  function fire(
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    pointerId: number,
    x: number,
    y: number
  ): void {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    })
    canvas.dispatchEvent(ev)
  }

  function down(id: number, x: number, y: number): void {
    pos.set(id, { x, y })
    fire('pointerdown', id, x, y)
  }
  function move(id: number, x: number, y: number): void {
    pos.set(id, { x, y })
    fire('pointermove', id, x, y)
  }
  function up(id: number): void {
    const p = pos.get(id) ?? { x: 0, y: 0 }
    fire('pointerup', id, p.x, p.y)
    pos.delete(id)
  }
  function tap(id: number, x: number, y: number): void {
    down(id, x, y)
    up(id)
  }

  /** center を中心に半径 r・角度 deg (画面座標で時計回りが正) の点。 */
  function arc(
    center: { x: number; y: number },
    r: number,
    deg: number
  ): { x: number; y: number } {
    const rad = (deg * Math.PI) / 180
    return {
      x: center.x + r * Math.cos(rad),
      y: center.y + r * Math.sin(rad),
    }
  }

  /** ids の全指を同じオフセットで小刻みに動かす (組ベクトル一定)。 */
  function sweep(ids: number[], dx: number, dy: number, step = 10): void {
    const steps = Math.max(
      1,
      Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step)
    )
    const incX = dx / steps
    const incY = dy / steps
    for (let i = 0; i < steps; i++) {
      for (const id of ids) {
        const p = pos.get(id)!
        move(id, p.x + incX, p.y + incY)
      }
    }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    mockRect(canvas)
    manager = new TouchManager()
    received = []
    manager.onCommand((cmd, areaIndex) => received.push([cmd, areaIndex]))
    manager.attach(canvas)
    manager.setTapSplitProvider(() => null, 2)
    pos.clear()
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
    pos.clear()
    vi.useRealTimers()
  })

  it('RG-1: 左右に分かれたポインタは互いに抑止されない独立した単独タップになる', () => {
    down(1, 50, 100)
    down(2, 300, 100)
    up(1)
    expect(received).toEqual([['left', 0]])
    up(2)
    expect(received).toEqual([
      ['left', 0],
      ['right', 1],
    ])
    expect(
      received.some(([cmd]) => cmd === 'rotateLeft' || cmd === 'rotateRight')
    ).toBe(false)
  })

  it('RG-2: 半分ずつに分かれたポインタがひねり様の弧を描いても、どちらの領域にも回転は出ない', () => {
    // pointer1 (p1) を中心に pointer2 (p2) が +50° の弧を描く配置。
    // 領域を跨いで組になれば rotateRight が出るはずの動き。
    down(1, 50, 300)
    down(2, 250, 300)
    for (const deg of [10, 20, 30, 40, 50]) {
      const p = arc({ x: 50, y: 300 }, 200, deg)
      move(2, p.x, p.y)
    }
    expect(received).toEqual([])
    up(2)
    up(1)
    // 離した時点の分類は開始位置で決まる (p2 は開始 x=250 の画面半分
    // ルールで right、p1 は left)。回転だけは最後まで出ない
    // (Issue #363: 下スワイプの drop は撤去)。
    expect(received).toEqual([
      ['right', 1],
      ['left', 0],
    ])
    expect(
      received.some(([cmd]) => cmd === 'rotateLeft' || cmd === 'rotateRight')
    ).toBe(false)
  })

  it('RG-3: 同一半分内のひねりはその領域にだけ回転を出す (左 +50° → p1、右 -50° → p2)', () => {
    down(1, 50, 300)
    down(2, 150, 300)
    for (const deg of [10, 20, 30, 40, 50]) {
      const p = arc({ x: 50, y: 300 }, 100, deg)
      move(2, p.x, p.y)
    }
    expect(received).toEqual([['rotateRight', 0]])
    up(2)
    up(1)
    expect(received).toEqual([['rotateRight', 0]])

    down(3, 250, 300)
    down(4, 350, 300)
    for (const deg of [-10, -20, -30, -40, -50]) {
      const p = arc({ x: 250, y: 300 }, 100, deg)
      move(4, p.x, p.y)
    }
    expect(received).toEqual([
      ['rotateRight', 0],
      ['rotateLeft', 1],
    ])
    up(4)
    up(3)
    expect(received).toEqual([
      ['rotateRight', 0],
      ['rotateLeft', 1],
    ])
  })

  it('RG-4: 同一半分内の 2 本指ドラッグはその領域にだけ回転を出す (右 sweep → p2、左 sweep → p1)', () => {
    down(1, 230, 300)
    down(2, 320, 300)
    sweep([1, 2], 60, 0)
    expect(received).toEqual([['rotateRight', 1]])
    up(2)
    up(1)

    down(3, 70, 300)
    down(4, 160, 300)
    sweep([3, 4], -60, 0)
    expect(received).toEqual([
      ['rotateRight', 1],
      ['rotateLeft', 0],
    ])
    up(4)
    up(3)
    expect(received).toEqual([
      ['rotateRight', 1],
      ['rotateLeft', 0],
    ])
  })

  it('RG-5: 左半分の長押し (dropStart/dropEnd) と右半分のタップが同時並行で独立に進む', () => {
    manager.setTapSplitProvider(
      () => ({
        areas: [
          { rect: P1_RECT, centerPx: 100 },
          { rect: null, centerPx: null },
        ],
      }),
      2
    )
    // (100, 300) は p1 矩形のストリップ内で矩形より下 = 'drop' ゾーン。
    down(1, 100, 300)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([['dropStart', 0]])
    // 長押しを保持したまま右半分をタップする (p2 は provider なし →
    // 半分ルールで right)。
    tap(2, 300, 100)
    expect(received).toEqual([
      ['dropStart', 0],
      ['right', 1],
    ])
    up(1)
    expect(received).toEqual([
      ['dropStart', 0],
      ['right', 1],
      ['dropEnd', 0],
    ])
  })

  it('RG-6: 領域は pointerdown で固定され、中央を跨いで動いても 2 本目の指と p1 で組になる', () => {
    down(1, 100, 300)
    // pointer1 は右半分へ大きく移動するが、領域は 0 のまま。
    move(1, 260, 300)
    // 2 本目は左半分に置く。組は (260,300) と (160,300) で角度 180°。
    down(2, 160, 300)
    for (const deg of [190, 200, 210, 220, 230]) {
      const p = arc({ x: 260, y: 300 }, 100, deg)
      move(2, p.x, p.y)
    }
    expect(received).toEqual([['rotateRight', 0]])
    up(2)
    up(1)
    expect(received).toEqual([['rotateRight', 0]])
  })

  it('RG-7: x = canvas 幅 / 2 ちょうどの pointerdown は p2 に解決される', () => {
    tap(1, 200, 100)
    expect(received).toEqual([['right', 1]])
  })

  it('RG-9: setTapSplitProvider(null) をジェスチャ途中で呼ぶと、蓄積途中のひねりは以後何も発火しない', () => {
    down(1, 50, 300)
    down(2, 150, 300)
    for (const deg of [10, 20, 30]) {
      const p = arc({ x: 50, y: 300 }, 100, deg)
      move(2, p.x, p.y)
    }
    expect(received).toEqual([])
    manager.setTapSplitProvider(null)
    // 状態は全て消えているため、閾値を超えるまで回しても無発火。
    for (const deg of [40, 50, 60, 80]) {
      const p = arc({ x: 50, y: 300 }, 100, deg)
      move(2, p.x, p.y)
    }
    up(2)
    up(1)
    expect(received).toEqual([])
  })

  it('RG-9b: setTapSplitProvider(null) の時点で長押し中のテリトリーには dropEnd が届く', () => {
    manager.setTapSplitProvider(
      () => ({
        areas: [
          { rect: P1_RECT, centerPx: 100 },
          { rect: null, centerPx: null },
        ],
      }),
      2
    )
    down(1, 100, 300)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([['dropStart', 0]])
    manager.setTapSplitProvider(null)
    expect(received).toEqual([
      ['dropStart', 0],
      ['dropEnd', 0],
    ])
    up(1)
    expect(received).toEqual([
      ['dropStart', 0],
      ['dropEnd', 0],
    ])
  })

  it('RG-10: タップ分類は各領域自身の provider で行われる', () => {
    manager.setTapSplitProvider(
      () => ({
        areas: [
          { rect: P1_RECT, centerPx: 100 },
          { rect: P2_RECT, centerPx: 300 },
        ],
      }),
      2
    )
    // (100,300): 自領域 p1 の矩形ではストリップ内・矩形より下 = 下ゾーン。
    // 単発タップでは無発火 (Issue #363)。p2 の矩形で分類すれば
    // startPx より左で left になる位置だが、自領域の分類が優先される。
    tap(1, 100, 300)
    expect(received).toEqual([])
    // (300,100): 自領域 p2 の矩形ではストリップ内・矩形より上 = hardDrop。
    // p1 の矩形で分類すれば endPx より右で right になる位置。
    tap(2, 300, 100)
    expect(received).toEqual([['hardDrop', 1]])
  })

  it('RG-11: window blur で全領域がリセットされ、長押し領域には dropEnd が届き、以後どちらの領域も発火しない', () => {
    manager.setTapSplitProvider(
      () => ({
        areas: [
          { rect: P1_RECT, centerPx: 100 },
          { rect: null, centerPx: null },
        ],
      }),
      2
    )
    // 左半分: 長押し中。
    down(1, 100, 300)
    vi.advanceTimersByTime(100)
    expect(received).toEqual([['dropStart', 0]])
    // 右半分: ひねり途中 (+30°、未発火)。
    down(2, 250, 300)
    down(3, 340, 300)
    for (const deg of [10, 20, 30]) {
      const p = arc({ x: 250, y: 300 }, 90, deg)
      move(3, p.x, p.y)
    }
    expect(received).toEqual([['dropStart', 0]])

    window.dispatchEvent(new Event('blur'))
    expect(received).toEqual([
      ['dropStart', 0],
      ['dropEnd', 0],
    ])
    // blur 後の move / up はどちらの領域からも何も出さない。
    for (const deg of [40, 50, 60, 80]) {
      const p = arc({ x: 250, y: 300 }, 90, deg)
      move(3, p.x, p.y)
    }
    up(3)
    up(2)
    up(1)
    expect(received).toEqual([
      ['dropStart', 0],
      ['dropEnd', 0],
    ])
  })
})
