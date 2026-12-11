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
import { TouchManager, type TouchCommand } from './TouchManager'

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

  it('下スワイプ (>= 50px、縦支配) → drop', () => {
    fire('pointerdown', { clientX: 100, clientY: 100 })
    fire('pointermove', { clientX: 100, clientY: 200 })
    fire('pointerup', { clientX: 100, clientY: 200 })
    expect(received).toEqual(['drop'])
  })

  it('縦移動 < 50px はタップ扱い', () => {
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointermove', { clientX: 50, clientY: 140 })
    fire('pointerup', { clientX: 50, clientY: 140 })
    expect(received).toEqual(['left'])
  })

  it('上スワイプ (>= 50px、縦支配) → hardDrop (Issue #84 で追加)', () => {
    fire('pointerdown', { clientX: 50, clientY: 400 })
    fire('pointermove', { clientX: 50, clientY: 100 })
    fire('pointerup', { clientX: 50, clientY: 100 })
    // Issue #84 以前はコマンドなしでタップに倒れていた方向。
    expect(received).toEqual(['hardDrop'])
  })

  it('横優勢のスワイプは drop にならない (タップ扱いで開始位置の左右で判定)', () => {
    // dx=200 > dy=80。dy は 50 以上だが横優勢。
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointermove', { clientX: 250, clientY: 180 })
    fire('pointerup', { clientX: 250, clientY: 180 })
    // タップ扱い (left)。
    expect(received).toEqual(['left'])
  })

  it('右側で下スワイプ → drop (開始 x によらず drop)', () => {
    fire('pointerdown', { clientX: 350, clientY: 100 })
    fire('pointermove', { clientX: 350, clientY: 250 })
    fire('pointerup', { clientX: 350, clientY: 250 })
    expect(received).toEqual(['drop'])
  })

  it('閾値ちょうど (50px) は drop', () => {
    fire('pointerdown', { clientX: 100, clientY: 100 })
    fire('pointermove', { clientX: 100, clientY: 150 })
    fire('pointerup', { clientX: 100, clientY: 150 })
    expect(received).toEqual(['drop'])
  })

  it('swipeThresholdPx をカスタマイズできる', () => {
    manager.detach()
    const custom = new TouchManager({ swipeThresholdPx: 200 })
    const got: TouchCommand[] = []
    custom.onCommand(cmd => got.push(cmd))
    custom.attach(canvas)
    // 100px 移動では drop にならない (閾値 200)。
    fire('pointerdown', { clientX: 50, clientY: 100 })
    fire('pointermove', { clientX: 50, clientY: 200 })
    fire('pointerup', { clientX: 50, clientY: 200 })
    expect(got).toEqual(['left'])
    custom.detach()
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
 * - ストリップ外 → 上下位置によらず left / right
 * - ストリップ内 → 矩形より上 hardDrop / 下 drop / 矩形内は無発火
 * - provider 未設定 / null / 例外 → 画面半分ルールへフォールバック
 * - スワイプ判定は provider 評価より優先する
 */
describe('TouchManager のブロック基準タップ分類 (Issue #84)', () => {
  let canvas: HTMLCanvasElement
  let manager: TouchManager
  let received: TouchCommand[]

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }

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
    manager.setTapSplitProvider(() => RECT)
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

  it('TM-03: dy=-50 (上スワイプ閾値ちょうど) → hardDrop', () => {
    gesture(100, 300, 100, 250)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-04: dy=-51 → hardDrop', () => {
    gesture(100, 300, 100, 249)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-05: dy=-60, dx=-60 (|dy|=|dx| で縦支配でない) はタップ扱いで開始位置の分類 (left) になる', () => {
    gesture(100, 300, 40, 240)
    expect(received).toEqual(['left'])
  })

  it('TM-06: dy=-60, dx=-59 (|dy|>|dx| で縦支配) → hardDrop', () => {
    gesture(100, 300, 41, 240)
    expect(received).toEqual(['hardDrop'])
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

  it('TM-11: ストリップ内で矩形の真下タップ → drop', () => {
    tap(184, 300)
    expect(received).toEqual(['drop'])
  })

  it('TM-12: ストリップ内で矩形の真上タップ → hardDrop', () => {
    tap(184, 100)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-13: ストリップ内で矩形内タップ → 無発火', () => {
    tap(184, 224)
    expect(received).toEqual([])
  })

  it('TM-14: x = startPx-1 (159) は矩形内 y でも left', () => {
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

  it('TM-17: x = endPx+1 (209) は矩形内 y でも right', () => {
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

  it('TM-21: y = bottomPx+1 (249) はストリップ内で drop', () => {
    tap(184, 249)
    expect(received).toEqual(['drop'])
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

  it('TM-25: provider が例外を投げても下スワイプ → drop', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    gesture(100, 100, 100, 200)
    expect(received).toEqual(['drop'])
  })

  it('TM-26: provider が例外を投げても上スワイプ → hardDrop', () => {
    manager.setTapSplitProvider(() => {
      throw new Error('provider failure')
    })
    gesture(100, 300, 100, 200)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-27: 下スワイプ時は provider が呼ばれない (スワイプ優先)', () => {
    const provider = vi.fn(() => RECT)
    manager.setTapSplitProvider(provider)
    gesture(100, 100, 100, 200)
    expect(received).toEqual(['drop'])
    expect(provider).not.toHaveBeenCalled()
  })

  it('TM-28: 上スワイプ時は provider が呼ばれない (スワイプ優先)', () => {
    const provider = vi.fn(() => RECT)
    manager.setTapSplitProvider(provider)
    gesture(100, 300, 100, 200)
    expect(received).toEqual(['hardDrop'])
    expect(provider).not.toHaveBeenCalled()
  })

  it('TM-29: provider の引数は (canvas 幅 400, 高さ 600)', () => {
    const provider = vi.fn(() => RECT)
    manager.setTapSplitProvider(provider)
    tap(100, 100)
    expect(provider).toHaveBeenCalledTimes(1)
    expect(provider).toHaveBeenCalledWith(400, 600)
  })

  it('TM-30: provider は pointerup ごとに 1 回だけ呼ばれる (down/move では 0 回、2 タップで計 2 回)', () => {
    const provider = vi.fn(() => RECT)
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
    let current = RECT
    manager.setTapSplitProvider(() => current)
    // down 時点の矩形では (184, 224) は矩形内 = 無発火のはず。
    fire('pointerdown', { clientX: 184, clientY: 224 })
    // up の前に矩形を差し替える: x=184 は新矩形より左になる。
    current = { startPx: 300, endPx: 348, topPx: 200, bottomPx: 248 }
    fire('pointerup', { clientX: 184, clientY: 224 })
    expect(received).toEqual(['left'])
  })

  it('TM-32: setTapSplitProvider(null) 後は半分ルールに戻る', () => {
    manager.setTapSplitProvider(null)
    // provider があれば hardDrop になる位置 (ストリップ内・矩形より上)。
    tap(184, 100)
    expect(received).toEqual(['left'])
  })

  it('TM-33: provider を A から B へ差し替えると B の矩形が使われる', () => {
    manager.setTapSplitProvider(() => ({
      startPx: 300,
      endPx: 348,
      topPx: 200,
      bottomPx: 248,
    }))
    // A の矩形なら right (250 > 208)、B の矩形なら left (250 < 300)。
    tap(250, 224)
    expect(received).toEqual(['left'])
  })

  it('TM-34: topPx/bottomPx が負の矩形 (landscape 空中) ではストリップ内 y=0 → drop', () => {
    manager.setTapSplitProvider(() => ({
      startPx: 160,
      endPx: 208,
      topPx: -96,
      bottomPx: -48,
    }))
    tap(184, 0)
    expect(received).toEqual(['drop'])
  })

  it('TM-35a: topPx=7 の矩形で y=6 → hardDrop', () => {
    manager.setTapSplitProvider(() => ({
      startPx: 160,
      endPx: 208,
      topPx: 7,
      bottomPx: 55,
    }))
    tap(184, 6)
    expect(received).toEqual(['hardDrop'])
  })

  it('TM-35b: topPx=7 の矩形で y=7 ちょうど → 無発火', () => {
    manager.setTapSplitProvider(() => ({
      startPx: 160,
      endPx: 208,
      topPx: 7,
      bottomPx: 55,
    }))
    tap(184, 7)
    expect(received).toEqual([])
  })

  it('TM-36: 矩形内タップ (無発火) の後に通常タップが正常発火する (active 残留なし)', () => {
    tap(184, 224)
    expect(received).toEqual([])
    tap(100, 100)
    expect(received).toEqual(['left'])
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
    manager.setTapSplitProvider(() => RECT)
  })

  afterEach(() => {
    manager.detach()
    canvas.remove()
    vi.useRealTimers()
  })

  it('TM105-01: 下ゾーンを 99ms で離すと通常タップの drop のみ (start/end なし)', () => {
    down(BELOW)
    vi.advanceTimersByTime(99)
    up(BELOW)
    expect(received).toEqual(['drop'])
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
    manager.setTapSplitProvider(() => RECT)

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

  it('TM105-09: 100ms 前に dy=50 動くと長押しは取り消され、離した時点で下スワイプの drop が 1 回だけ出る', () => {
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 50 })
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 50 })
    expect(received).toEqual(['drop'])
  })

  it('TM105-10: 100ms 前に dx=50 動くと dropStart / dropEnd は出ない (離した時点は開始位置のタップ分類 = 下ゾーンで drop)', () => {
    // 横移動は #84 仕様でタップ扱いとなり開始位置で分類されるため、
    // 下ゾーン開始のこのケースでは pointerup で 'drop' が 1 回出る。
    // ここで固定するのは「長押し対コマンド (dropStart/dropEnd) が
    // 一切出ない」ことと、分類結果が従来通りであること。
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x + 50, clientY: BELOW.y })
    vi.advanceTimersByTime(500)
    expect(received).toEqual([])
    fire('pointerup', { clientX: BELOW.x + 50, clientY: BELOW.y })
    expect(received).toEqual(['drop'])
  })

  it('TM105-11: dropStart 発火後の移動は長押しを取り消さず、離した時点の下スワイプは離散操作として drop が出る', () => {
    down(BELOW)
    vi.advanceTimersByTime(150)
    expect(received).toEqual(['dropStart'])
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    expect(received).toEqual(['dropStart', 'dropEnd', 'drop'])
  })

  it('TM105-12: タイマー満了前の純粋な下スワイプは drop のみで、その後待っても start/end は出ない', () => {
    down(BELOW)
    fire('pointermove', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    fire('pointerup', { clientX: BELOW.x, clientY: BELOW.y + 100 })
    expect(received).toEqual(['drop'])
    vi.advanceTimersByTime(500)
    expect(received).toEqual(['drop'])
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
    const provider = vi.fn(() => RECT)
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
    let current = RECT
    manager.setTapSplitProvider(() => current)
    down(BELOW)
    // 満了前に矩形を差し替える: (184, 300) は新矩形より上 = hardDrop ゾーン。
    current = { startPx: 160, endPx: 208, topPx: 400, bottomPx: 448 }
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
    manager.setTapSplitProvider(() => ({
      startPx: 160,
      endPx: 208,
      topPx: -96,
      bottomPx: -48,
    }))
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
