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

  it('2 本目のポインタは無視 (1 本目の追跡を維持)', () => {
    fire('pointerdown', { pointerId: 1, clientX: 50, clientY: 100 })
    fire('pointerdown', { pointerId: 2, clientX: 350, clientY: 100 })
    // 1 本目の up でコマンドが出る。
    fire('pointerup', { pointerId: 1, clientX: 50, clientY: 100 })
    expect(received).toEqual(['left'])
    // 2 本目の up は無視される (もう active=null)。
    fire('pointerup', { pointerId: 2, clientX: 350, clientY: 100 })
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
