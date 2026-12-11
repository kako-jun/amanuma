/**
 * ResultScene のユニットテスト (Issue #21)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Graphics, Text, type FederatedPointerEvent } from 'pixi.js'
import {
  RESULT_INPUT_GRACE_MS,
  ResultScene,
  type ResultKind,
} from './ResultScene'
import { KeyboardManager } from '../input/KeyboardManager'
import { coverScaleForView } from './layout'
import type { SoundManager } from '../audio/SoundManager'

describe('ResultScene', () => {
  let keyboard: KeyboardManager
  let scene: ResultScene
  let onRestart: ReturnType<typeof vi.fn>
  let onTitle: ReturnType<typeof vi.fn>
  let unsub: () => void

  // 入力猶予期間 (Issue #83) を実時間なしで制御するための共有 fake clock。
  // 既存テストは「猶予経過後の従来動作」を検証するので、beforeEach で
  // 構築直後に時計を猶予期間ちょうどまで進めておく。
  let nowValue = 0
  const fakeNow = (): number => nowValue

  function build(kind: ResultKind = 'cleared', score?: number): ResultScene {
    onRestart = vi.fn()
    onTitle = vi.fn()
    const s = new ResultScene({ kind, score, onRestart, onTitle, now: fakeNow })
    return s
  }

  beforeEach(() => {
    nowValue = 0
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    scene = build('cleared', 1200)
    unsub = scene.attachInputs(keyboard)
    nowValue = RESULT_INPUT_GRACE_MS
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  it('R で onRestart が呼ばれる', () => {
    fire('R')
    expect(onRestart).toHaveBeenCalledTimes(1)
    expect(onTitle).not.toHaveBeenCalled()
  })

  it('Enter (confirm) で onRestart が呼ばれる', () => {
    fire('Enter')
    expect(onRestart).toHaveBeenCalledTimes(1)
  })

  it('Escape (cancel) で onTitle が呼ばれる', () => {
    fire('Escape')
    expect(onTitle).toHaveBeenCalledTimes(1)
    expect(onRestart).not.toHaveBeenCalled()
  })

  it('未対応キーは何も呼ばれない', () => {
    fire('1')
    fire('a')
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
  })

  it('score 省略でもコンストラクタが通る', () => {
    unsub()
    scene.destroy()
    scene = build('gameover')
    unsub = scene.attachInputs(keyboard)
    expect(scene.children.length).toBeGreaterThanOrEqual(1)
  })

  it('全 kind でコンストラクタが通る', () => {
    const kinds: ResultKind[] = ['cleared', 'gameover', 'win', 'lose']
    for (const k of kinds) {
      const s = new ResultScene({
        kind: k,
        score: 0,
        onRestart: () => {},
        onTitle: () => {},
      })
      expect(s.children.length).toBeGreaterThanOrEqual(1)
      s.destroy()
    }
  })

  it('unsubscribe 後はキーが効かない', () => {
    unsub()
    fire('R')
    fire('Escape')
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
  })
})

describe('ResultScene 入力猶予期間 (Issue #83)', () => {
  // DI した now を進める方式 (実時間 wait は使わない)。
  let t = 0
  let graceKeyboard: KeyboardManager
  let graceScene: ResultScene
  let graceOnRestart: ReturnType<typeof vi.fn>
  let graceOnTitle: ReturnType<typeof vi.fn>
  let gracePlaySfx: ReturnType<typeof vi.fn>
  let graceUnsub: () => void

  function fireKey(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  // ハンドラは引数を使わないため、イベントオブジェクトはスタブで足りる。
  const stubPointerEvent = {} as FederatedPointerEvent

  /** ボタンの Graphics を [restart, title] の順で返す。 */
  function buttonGraphics(s: ResultScene): Graphics[] {
    return s.children.filter((c): c is Graphics => c instanceof Graphics)
  }

  beforeEach(() => {
    t = 0
    graceOnRestart = vi.fn()
    graceOnTitle = vi.fn()
    gracePlaySfx = vi.fn()
    const soundManager = { playSfx: gracePlaySfx } as unknown as SoundManager
    graceKeyboard = new KeyboardManager()
    graceKeyboard.attach(window)
    graceScene = new ResultScene({
      kind: 'gameover',
      onRestart: graceOnRestart,
      onTitle: graceOnTitle,
      soundManager,
      now: () => t,
    })
    graceUnsub = graceScene.attachInputs(graceKeyboard)
  })

  afterEach(() => {
    graceUnsub()
    graceKeyboard.detach()
    if (!graceScene.destroyed) graceScene.destroy()
  })

  it('QA83-R01: 猶予期間内 (表示後 999ms) のボタン pointertap では onRestart / onTitle も ui-select も発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    const [restartBtn, titleBtn] = buttonGraphics(graceScene)
    restartBtn.emit('pointertap', stubPointerEvent)
    titleBtn.emit('pointertap', stubPointerEvent)
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA83-R02: 猶予期間内 (表示後 999ms) の Esc / R / Enter / Space では onTitle / onRestart が発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    fireKey('Escape')
    fireKey('R')
    fireKey('Enter')
    fireKey(' ')
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA83-R03: 境界 (表示後ちょうど 1000ms) 以降は Esc で onTitle、R で onRestart が発火する', () => {
    t = RESULT_INPUT_GRACE_MS
    fireKey('Escape')
    expect(graceOnTitle).toHaveBeenCalledTimes(1)
    fireKey('R')
    expect(graceOnRestart).toHaveBeenCalledTimes(1)
  })

  it('QA83-R04: 境界 (表示後ちょうど 1000ms) 以降はボタン pointertap が発火する', () => {
    t = RESULT_INPUT_GRACE_MS
    const [restartBtn, titleBtn] = buttonGraphics(graceScene)
    titleBtn.emit('pointertap', stubPointerEvent)
    expect(graceOnTitle).toHaveBeenCalledTimes(1)
    expect(gracePlaySfx).toHaveBeenCalledWith('ui-select')
    restartBtn.emit('pointertap', stubPointerEvent)
    expect(graceOnRestart).toHaveBeenCalledTimes(1)
  })

  it('QA83-R05: 入力なしで時刻だけ進めても何も発火しない (自動遷移が無いこと)', () => {
    t = RESULT_INPUT_GRACE_MS * 60
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
    expect(gracePlaySfx).not.toHaveBeenCalled()
  })

  it('QA83-R06: 猶予期間内の hover (pointerover/out) は妨げられず、コールバックも発火しない', () => {
    t = RESULT_INPUT_GRACE_MS - 1
    const [restartBtn] = buttonGraphics(graceScene)
    expect(() => {
      restartBtn.emit('pointerover', stubPointerEvent)
      restartBtn.emit('pointerout', stubPointerEvent)
    }).not.toThrow()
    expect(graceOnRestart).not.toHaveBeenCalled()
    expect(graceOnTitle).not.toHaveBeenCalled()
  })
})

describe('ResultScene.applyLayout (Issue #97)', () => {
  // ResultScene.ts のボタン寸法 (TitleScene.test.ts 流に実値をハードコード)。
  // BUTTON_HEIGHT = 56、ボタン間隔 (step) = BUTTON_HEIGHT + BUTTON_GAP(24) = 80、
  // BUTTON_WIDTH = 220。
  const BUTTON_HEIGHT = 56
  const BUTTON_STEP = 80
  const BUTTON_WIDTH = 220

  interface ResultInternals {
    headline: Text
    scoreText: Text | null
    buttons: { centerY: number; text: Text; graphics: Graphics }[]
    envSprite: unknown
    grade: unknown
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  // jsdom では getEnvTexture() が null を返すため、通常構築した
  // ResultScene には背景レイヤーが無い (envSprite / grade ともに null)。
  let t = 0
  const scenes: ResultScene[] = []

  function buildWithClock(
    kind: ResultKind = 'cleared',
    score?: number
  ): {
    s: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
  } {
    const onRestart = vi.fn()
    const onTitle = vi.fn()
    const s = new ResultScene({
      kind,
      score,
      onRestart,
      onTitle,
      now: () => t,
    })
    scenes.push(s)
    return { s, onRestart, onTitle }
  }

  function build(kind: ResultKind = 'cleared', score?: number): ResultScene {
    return buildWithClock(kind, score).s
  }

  function fireKey(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  const stubPointerEvent = {} as FederatedPointerEvent

  /** ボタンの Graphics を [restart, title] の順で返す。 */
  function buttonGraphics(s: ResultScene): Graphics[] {
    return s.children.filter((c): c is Graphics => c instanceof Graphics)
  }

  function textContents(s: ResultScene): string[] {
    return s.children
      .filter((c): c is Text => c instanceof Text)
      .map(c => c.text)
  }

  beforeEach(() => {
    t = 0
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  it('TC-97-R-01: 生成直後 (landscape) は headline −120 / score −40 / ボタン中心 [40, 120] で text.y が一致する', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    expect(ints.headline.y).toBe(-120)
    expect(ints.scoreText?.y).toBe(-40)
    expect(ints.buttons.map(b => b.centerY)).toEqual([40, 120])
    for (const b of ints.buttons) {
      expect(b.text.y).toBe(b.centerY)
    }
    // ボタン間隔は BUTTON_HEIGHT + GAP = 80。
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(
      BUTTON_STEP
    )
  })

  it('TC-97-R-02: applyLayout(portrait) で headline −260 / score −180 / ボタン中心 [110, 190] になる', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    expect(ints.headline.y).toBe(-260)
    expect(ints.scoreText?.y).toBe(-180)
    expect(ints.buttons.map(b => b.centerY)).toEqual([110, 190])
    for (const b of ints.buttons) {
      expect(b.text.y).toBe(b.centerY)
    }
  })

  it('TC-97-R-03: portrait 配置は 420×740 フレーム (中心原点・半フレーム 370) に重ならず収まる', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    const score = ints.scoreText
    expect(score).not.toBeNull()
    if (!score) return
    // 順序: headline < score < 先頭ボタン。
    expect(ints.headline.y).toBeLessThan(score.y)
    expect(score.y).toBeLessThan(ints.buttons[0].centerY)
    // headline (fontSize 48) と score (fontSize 24) の間隔 80 は
    // 半高同士の和 (48+24)/2 = 36 より大きい (Text の bounds は使わない)。
    expect(score.y - ints.headline.y).toBe(80)
    expect(score.y - ints.headline.y).toBeGreaterThan((48 + 24) / 2)
    // score と先頭ボタンの間隔 290 は 24/2 + 56/2 = 40 より大きい。
    expect(ints.buttons[0].centerY - score.y).toBe(290)
    expect(ints.buttons[0].centerY - score.y).toBeGreaterThan(
      24 / 2 + BUTTON_HEIGHT / 2
    )
    // ボタン同士の間隔 80 はボタン高 56 より大きい。
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(
      BUTTON_STEP
    )
    expect(BUTTON_STEP).toBeGreaterThan(BUTTON_HEIGHT)
    // フレーム収まり (半フレーム 370)。
    expect(ints.buttons[1].centerY + BUTTON_HEIGHT / 2).toBe(218)
    expect(
      ints.buttons[1].centerY + BUTTON_HEIGHT / 2
    ).toBeLessThanOrEqual(370)
    expect(ints.buttons[0].centerY - BUTTON_HEIGHT / 2).toBe(82)
    expect(
      ints.buttons[0].centerY - BUTTON_HEIGHT / 2
    ).toBeGreaterThanOrEqual(-370)
    expect(ints.headline.y - 48 / 2).toBe(-284)
    expect(ints.headline.y - 48 / 2).toBeGreaterThanOrEqual(-370)
    // ボタン描画の実 bounds: getLocalBounds() は 1px の stroke を含むため
    // 各辺 0.5 ずつ広がる (fill 自体は 220×56 で中心 ±110 / ±28)。
    for (const b of ints.buttons) {
      const bounds = b.graphics.getLocalBounds()
      expect(bounds.minX).toBe(-110.5)
      expect(bounds.maxX).toBe(110.5)
      expect(bounds.minY).toBe(b.centerY - 28.5)
      expect(bounds.maxY).toBe(b.centerY + 28.5)
    }
  })

  it('TC-97-R-04: landscape 配置は 800×650 フレーム (半フレーム 325) に収まる', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    const lastBottom = ints.buttons[1].centerY + BUTTON_HEIGHT / 2
    expect(lastBottom).toBe(148)
    expect(lastBottom).toBeLessThanOrEqual(325)
  })

  it('TC-97-R-05: portrait→landscape で初期値に、landscape→portrait で portrait 値に完全復帰する', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    s.applyLayout('portrait')
    s.applyLayout('landscape')
    expect(ints.headline.y).toBe(-120)
    expect(ints.scoreText?.y).toBe(-40)
    expect(ints.buttons.map(b => b.centerY)).toEqual([40, 120])
    s.applyLayout('portrait')
    expect(ints.headline.y).toBe(-260)
    expect(ints.scoreText?.y).toBe(-180)
    expect(ints.buttons.map(b => b.centerY)).toEqual([110, 190])
  })

  it('TC-97-R-06: 同モード (portrait) の連続適用は冪等で、要素の二重追加もない', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    const snapshot = {
      headlineY: ints.headline.y,
      scoreY: ints.scoreText?.y,
      centerYs: ints.buttons.map(b => b.centerY),
      textYs: ints.buttons.map(b => b.text.y),
      childCount: s.children.length,
    }
    s.applyLayout('portrait')
    s.applyLayout('portrait')
    expect(ints.headline.y).toBe(snapshot.headlineY)
    expect(ints.scoreText?.y).toBe(snapshot.scoreY)
    expect(ints.buttons.map(b => b.centerY)).toEqual(snapshot.centerYs)
    expect(ints.buttons.map(b => b.text.y)).toEqual(snapshot.textYs)
    expect(s.children.length).toBe(snapshot.childCount)
  })

  it('TC-97-R-07: score 無し (win) では scoreText が null で、往復適用でも例外なく headline / ボタンが動く', () => {
    const s = build('win')
    const ints = internals(s)
    expect(ints.scoreText).toBeNull()
    expect(() => {
      s.applyLayout('portrait')
    }).not.toThrow()
    expect(ints.headline.y).toBe(-260)
    expect(ints.buttons.map(b => b.centerY)).toEqual([110, 190])
    expect(() => {
      s.applyLayout('landscape')
    }).not.toThrow()
  })

  it('TC-97-R-08: jsdom 前提 (envSprite / grade は null) でも applyLayout(portrait) は例外なく、children[0] は headline', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    // テスト環境では plates のテクスチャは未生成 (前提条件の明示)。
    expect(ints.envSprite).toBeNull()
    expect(ints.grade).toBeNull()
    expect(() => s.applyLayout('portrait')).not.toThrow()
    // 背景レイヤーが無いため、先頭の子は headline の Text そのもの。
    expect(s.children[0]).toBe(ints.headline)
    expect(s.children[0]).toBeInstanceOf(Text)
  })

  it('TC-97-R-09: スタブ注入した envSprite / grade は applyLayout の cover 計算と全面 rect 再描画に追随する', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    const applied: number[] = []
    ints.envSprite = {
      texture: { width: 200, height: 100 },
      scale: {
        set: (v: number) => {
          applied.push(v)
        },
      },
    }
    const gradeCalls: { method: string; args: unknown[] }[] = []
    const fakeGrade = {
      clear(): void {
        gradeCalls.push({ method: 'clear', args: [] })
      },
      rect(...args: number[]): typeof fakeGrade {
        gradeCalls.push({ method: 'rect', args })
        return fakeGrade
      },
      fill(...args: unknown[]): typeof fakeGrade {
        gradeCalls.push({ method: 'fill', args })
        return fakeGrade
      },
    }
    ints.grade = fakeGrade

    s.applyLayout('portrait')
    expect(applied[applied.length - 1]).toBe(
      coverScaleForView(420, 740, 200, 100)
    )
    expect(applied[applied.length - 1]).toBe(7.4)
    const rectsAfterPortrait = gradeCalls
      .filter(c => c.method === 'rect')
      .map(c => c.args)
    expect(rectsAfterPortrait[rectsAfterPortrait.length - 1]).toEqual([
      -210, -370, 420, 740,
    ])

    s.applyLayout('landscape')
    expect(applied[applied.length - 1]).toBe(
      coverScaleForView(800, 650, 200, 100)
    )
    expect(applied[applied.length - 1]).toBe(6.5)
    const rects = gradeCalls
      .filter(c => c.method === 'rect')
      .map(c => c.args)
    expect(rects[rects.length - 1]).toEqual([-400, -325, 800, 650])
    // 再適用時は clear() が再描画 (rect) より前に呼ばれる。
    expect(gradeCalls.map(c => c.method)).toEqual([
      'clear',
      'rect',
      'fill',
      'clear',
      'rect',
      'fill',
    ])
  })

  it('TC-97-R-10: applyLayout は入力猶予期間をリセットしない (適用後も 999ms は遮断、1000ms で発火)', () => {
    t = 0
    const { s, onRestart, onTitle } = buildWithClock('gameover')
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    try {
      t = 500
      s.applyLayout('portrait')
      t = RESULT_INPUT_GRACE_MS - 1
      fireKey('R')
      fireKey('Escape')
      const [restartBtn] = buttonGraphics(s)
      restartBtn.emit('pointertap', stubPointerEvent)
      expect(onRestart).not.toHaveBeenCalled()
      expect(onTitle).not.toHaveBeenCalled()
      t = RESULT_INPUT_GRACE_MS
      fireKey('R')
      expect(onRestart).toHaveBeenCalledTimes(1)
    } finally {
      unsub()
      kb.detach()
    }
  })

  it('TC-97-R-11: 猶予経過後の portrait では移動したボタンが発火し、往復後も R / Escape が効く', () => {
    t = 0
    const { s, onRestart, onTitle } = buildWithClock('cleared', 1200)
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    try {
      t = RESULT_INPUT_GRACE_MS
      s.applyLayout('portrait')
      const [restartBtn, titleBtn] = buttonGraphics(s)
      restartBtn.emit('pointertap', stubPointerEvent)
      expect(onRestart).toHaveBeenCalledTimes(1)
      titleBtn.emit('pointertap', stubPointerEvent)
      expect(onTitle).toHaveBeenCalledTimes(1)
      // portrait→landscape 往復後もキーボード操作が効く。
      s.applyLayout('landscape')
      fireKey('R')
      expect(onRestart).toHaveBeenCalledTimes(2)
      fireKey('Escape')
      expect(onTitle).toHaveBeenCalledTimes(2)
    } finally {
      unsub()
      kb.detach()
    }
  })

  it('TC-97-R-12: headline の文言は kind ごとに固定される', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'クリア!'],
      ['gameover', 'ゲームオーバー'],
      ['win', 'あなたの勝ち'],
      ['lose', 'あなたの負け'],
    ]
    for (const [kind, expected] of cases) {
      const s = build(kind)
      expect(internals(s).headline.text).toBe(expected)
      expect(textContents(s)).toContain(expected)
    }
  })

  it('TC-97-R-13: score の有無は score 引数で決まる (score:1200 で SCORE Text が scoreText、無しでは Text は 3 つ)', () => {
    // ResultScene は score === undefined かどうかでのみ分岐する。
    // kind → score 有無の対応付けは呼び出し側 (main.ts の showResult) の責務。
    const withScore = build('cleared', 1200)
    const scoreText = internals(withScore).scoreText
    expect(scoreText).not.toBeNull()
    expect(scoreText?.text).toBe('SCORE: 1200')
    expect(textContents(withScore)).toContain('SCORE: 1200')

    for (const kind of ['win', 'lose'] as const) {
      const s = build(kind)
      const contents = textContents(s)
      expect(contents.some(c => c.startsWith('SCORE:'))).toBe(false)
      // headline + ボタンラベル 2 つ。
      expect(contents.length).toBe(3)
    }
  })

  it('TC-97-R-14: portrait→landscape 往復で全 Text の文言は変わらない', () => {
    const s = build('cleared', 1200)
    const before = textContents(s)
    s.applyLayout('portrait')
    s.applyLayout('landscape')
    expect(textContents(s)).toEqual(before)
  })
})
