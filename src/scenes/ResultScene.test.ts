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

describe('ResultScene の経過時間表示 (TD108-TIME-05, Issue #108)', () => {
  interface ResultInternals {
    headline: Text
    scoreText: Text | null
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
  }): ResultScene {
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  function allTexts(s: ResultScene): string[] {
    return s.children
      .filter((c): c is Text => c instanceof Text)
      .map(c => c.text)
  }

  it('TA-02 (旧 TD108-TIME-05a): timeAttack は見出し「クリア!」と TIME: 1:01.001 を出す', () => {
    const s = build({ kind: 'timeAttack', elapsedMs: 61001 })
    expect(internals(s).headline.text).toBe('クリア!')
    expect(internals(s).headline.text).not.toBe('777達成!')
    expect(internals(s).scoreText?.text).toBe('TIME: 1:01.001')
  })

  it('TD108-TIME-05b: gameover でも elapsedMs があれば TIME 行になる (SCORE ではない)', () => {
    const s = build({ kind: 'gameover', elapsedMs: 5000 })
    expect(internals(s).headline.text).toBe('ゲームオーバー')
    expect(internals(s).scoreText?.text).toBe('TIME: 0:05.000')
    expect(allTexts(s).some(t => t.startsWith('SCORE:'))).toBe(false)
  })

  it('TD108-TIME-05c: win / lose でも elapsedMs があれば TIME 行になる', () => {
    const win = build({ kind: 'win', elapsedMs: 5000 })
    expect(internals(win).headline.text).toBe('あなたの勝ち')
    expect(internals(win).scoreText?.text).toBe('TIME: 0:05.000')
    const lose = build({ kind: 'lose', elapsedMs: 5000 })
    expect(internals(lose).headline.text).toBe('あなたの負け')
    expect(internals(lose).scoreText?.text).toBe('TIME: 0:05.000')
  })

  it('TD108-TIME-05d: score と elapsedMs の両方があれば TIME が優先される', () => {
    const s = build({ kind: 'gameover', score: 999, elapsedMs: 5000 })
    expect(internals(s).scoreText?.text).toBe('TIME: 0:05.000')
    expect(allTexts(s).some(t => t.startsWith('SCORE:'))).toBe(false)
  })

  it('TD108-TIME-05e: gameover で score だけなら SCORE 行のみで TIME は出ない', () => {
    const s = build({ kind: 'gameover', score: 1234 })
    expect(internals(s).scoreText?.text).toBe('SCORE: 1234')
    expect(allTexts(s).some(t => t.startsWith('TIME:'))).toBe(false)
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
  // BUTTON_HEIGHT = 56、ボタン間隔 (step) = BUTTON_HEIGHT + BUTTON_GAP(24) = 80。
  const BUTTON_HEIGHT = 56
  const BUTTON_STEP = 80

  interface ResultInternals {
    headline: Text
    scoreText: Text | null
    buttons: { centerY: number; text: Text; graphics: Graphics }[]
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  // ResultScene は背景レイヤーを一切持たない (背景はステージの
  // backdrop が担う)。子は headline / score / ボタンだけで構成される。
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
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(BUTTON_STEP)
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
    // ボタン同士の間隔 (シーンの実値から計算した 80) はボタン高 56 より大きい。
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(BUTTON_STEP)
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBeGreaterThan(
      BUTTON_HEIGHT
    )
    // フレーム収まり (半フレーム 370)。
    expect(ints.buttons[1].centerY + BUTTON_HEIGHT / 2).toBe(218)
    expect(ints.buttons[1].centerY + BUTTON_HEIGHT / 2).toBeLessThanOrEqual(370)
    expect(ints.buttons[0].centerY - BUTTON_HEIGHT / 2).toBe(82)
    expect(ints.buttons[0].centerY - BUTTON_HEIGHT / 2).toBeGreaterThanOrEqual(
      -370
    )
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

  it('TC-97-R-08: 背景レイヤーは持たず、構築・両モードの applyLayout 後も children は headline / score / ボタンだけ (children[0] は headline)', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    // ResultScene は背景 (全面写真 + グレード) を自前では持たない。
    // 背景はステージの backdrop (main.ts の refreshLayout がビュー
    // 寸法へ cover) が担うため、子は headline + score + ボタン
    // (Graphics + ラベル Text) × 2 の 6 個だけ。
    const expectChildSet = (): void => {
      expect(s.children[0]).toBe(ints.headline)
      expect(s.children[0]).toBeInstanceOf(Text)
      expect(s.children.length).toBe(6)
      expect(s.children.filter(c => c instanceof Text).length).toBe(4)
      expect(s.children.filter(c => c instanceof Graphics).length).toBe(2)
    }
    expectChildSet()
    expect(() => s.applyLayout('portrait')).not.toThrow()
    expectChildSet()
    expect(() => s.applyLayout('landscape')).not.toThrow()
    expectChildSet()
  })

  // TC-97-R-09 (envSprite / grade のスタブ注入追随テスト) は、ResultScene
  // がシーン所有の背景レイヤーを持たなくなったため削除した。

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

  it('TC-97-R-11b: portrait ではボタンの当たり判定形状 (Graphics.containsPoint) も新しい中心へ移り、旧 landscape 中心には当たらない', () => {
    // emit による発火確認 (R-11) は Pixi のヒットテストを経由しないため、
    // ここでは描画形状そのものが新しい座標にあることを固定する。
    // ラベルだけ動いて形状が旧座標に残る回帰はこのテストで落ちる。
    // ボタンの Graphics はシーン直下の子で、形状はシーンローカル座標
    // (中心原点) で centerY を中心に描かれる。
    const s = build('cleared', 1200)
    const [restartBtn, titleBtn] = buttonGraphics(s)
    // landscape: 先頭ボタンの中心 (0, 40) に当たる。
    expect(restartBtn.containsPoint({ x: 0, y: 40 })).toBe(true)
    s.applyLayout('portrait')
    // portrait: 新しい中心 (0, 110) / (0, 190) に当たる。
    expect(restartBtn.containsPoint({ x: 0, y: 110 })).toBe(true)
    expect(titleBtn.containsPoint({ x: 0, y: 190 })).toBe(true)
    // 旧 landscape の先頭ボタン中心 (0, 40) は、どちらのボタンにも
    // 当たらなくなっている (形状が追随して移動した証拠)。
    expect(restartBtn.containsPoint({ x: 0, y: 40 })).toBe(false)
    expect(titleBtn.containsPoint({ x: 0, y: 40 })).toBe(false)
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

// ----------------------------------------------------------------------
// 観点 #64: ResultScene の棋譜行 (Issue #168)
// ----------------------------------------------------------------------

describe('ResultScene の棋譜行 (#64, Issue #168)', () => {
  interface KifuInternals {
    kifuRows: { action: string; text: Text }[]
  }
  const internalsOf = (s: ResultScene): KifuInternals =>
    s as unknown as KifuInternals

  let kb: KeyboardManager
  let nowValue = 0
  const fakeNow = (): number => nowValue

  beforeEach(() => {
    nowValue = 0
    kb = new KeyboardManager()
    kb.attach(window)
  })

  afterEach(() => {
    kb.detach()
  })

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('コールバックが無い結果では棋譜行は存在せず、1/2/3 は inert', () => {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows).toEqual([])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    fire('2')
    fire('3')
    unsub()
    s.destroy()
  })

  it('コールバックがある行だけが作られ、1/2 が対応するコールバックを呼ぶ', () => {
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    expect(rows.map(r => r.text.text)).toEqual([
      '棋譜 (YAML) [1]',
      'リプレイ [2]',
    ])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(onReplay).not.toHaveBeenCalled()
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('両コールバック時、棋譜行は KIFU_ROW_HEIGHT 間隔で並び、リプレイ行は 2 行目 (index 1) に来る (Issue #195)', () => {
    // ResultScene.ts の実値を applyLayout describe と同じ流儀で固定する:
    // KIFU_ROW_HEIGHT = 36、KIFU_ROWS_OFFSET = 64。landscape の
    // buttonsStartY = 40、ボタンの step = 56 + 24 = 80 (いずれも
    // TC-97-R-01 で固定済み) なので、先頭行は 40 + 80 + 64 = 184。
    const KIFU_ROW_HEIGHT = 36
    const ROWS_START_Y = 184
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    expect(rows[0].text.y).toBe(ROWS_START_Y)
    // リプレイ行は YAML 行のちょうど 1 行下。Markdown 行があった頃の
    // 3 行目 (index 2, y = ROWS_START_Y + 2 * KIFU_ROW_HEIGHT) ではない。
    expect(rows[1].text.y - rows[0].text.y).toBe(KIFU_ROW_HEIGHT)
    expect(rows[1].text.y).toBe(ROWS_START_Y + KIFU_ROW_HEIGHT)
    s.destroy()
  })

  it('setKifuActions で棋譜行を後付けできる (対戦棋譜の遅延確定, PR #171 #3)', () => {
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows).toEqual([])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    s.setKifuActions({ onKifuYaml, onReplay })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    expect(internalsOf(s).kifuRows.map(r => r.text.text)).toEqual([
      '棋譜 (YAML) [1]',
      'リプレイ [2]',
    ])
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('一部のコールバックだけでもその行だけが作られ、欠けたキーは inert', () => {
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual(['replay'])
    // 行が 1 つだけでも番号は繰り上がらない (リプレイは常に [2])。
    expect(internalsOf(s).kifuRows[0].text.text).toBe('リプレイ [2]')
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onReplay).not.toHaveBeenCalled()
    fire('2')
    expect(onReplay).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onReplay).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('YAML のコールバックだけでもその行だけが作られ、2/3 は inert (YAML のみ, Issue #195)', () => {
    const onKifuYaml = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml'])
    expect(rows.map(r => r.text.text)).toEqual(['棋譜 (YAML) [1]'])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('2')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    fire('3')
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    unsub()
    s.destroy()
  })

  it('setKifuActions で既存の行がある場合は行を作り直さず、コールバックだけが差し替わる', () => {
    const oldOnKifuYaml = vi.fn()
    const oldOnReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: oldOnKifuYaml,
      onReplay: oldOnReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    const newOnKifuYaml = vi.fn()
    const newOnReplay = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml, onReplay: newOnReplay })
    // 行の数・並びは変わらない (二重追加されない)。
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    expect(internalsOf(s).kifuRows.map(r => r.text.text)).toEqual([
      '棋譜 (YAML) [1]',
      'リプレイ [2]',
    ])
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('1')
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(oldOnKifuYaml).not.toHaveBeenCalled()
    fire('2')
    expect(newOnReplay).toHaveBeenCalledTimes(1)
    expect(oldOnReplay).not.toHaveBeenCalled()
    unsub()
    s.destroy()
  })

  it('setKifuActions でコールバックを外すと、そのキーは inert になる', () => {
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    expect(internalsOf(s).kifuRows.map(r => r.action)).toEqual([
      'yaml',
      'replay',
    ])
    const newOnKifuYaml = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml })
    const unsub = s.attachInputs(kb)
    nowValue = RESULT_INPUT_GRACE_MS
    fire('2')
    expect(onReplay).not.toHaveBeenCalled()
    expect(newOnKifuYaml).not.toHaveBeenCalled()
    fire('1')
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
    unsub()
    s.destroy()
  })

  it('棋譜 (YAML) 行の pointertap で onKifuYaml が呼ばれる', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    nowValue = RESULT_INPUT_GRACE_MS
    rows[0].text.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).toHaveBeenCalledTimes(1)
    expect(onReplay).not.toHaveBeenCalled()
    s.destroy()
  })

  it('リプレイ行の pointertap で onReplay が呼ばれる', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    nowValue = RESULT_INPUT_GRACE_MS
    rows[1].text.emit('pointertap', stubPointerEvent)
    expect(onReplay).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
    s.destroy()
  })

  it('setKifuActions で差し替えた後の棋譜行 pointertap は新しいコールバックを呼ぶ', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const oldOnKifuYaml = vi.fn()
    const oldOnReplay = vi.fn()
    const s = new ResultScene({
      kind: 'win',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: oldOnKifuYaml,
      onReplay: oldOnReplay,
      now: fakeNow,
    })
    const newOnKifuYaml = vi.fn()
    const newOnReplay = vi.fn()
    s.setKifuActions({ onKifuYaml: newOnKifuYaml, onReplay: newOnReplay })
    const rows = internalsOf(s).kifuRows
    nowValue = RESULT_INPUT_GRACE_MS
    rows[0].text.emit('pointertap', stubPointerEvent)
    expect(newOnKifuYaml).toHaveBeenCalledTimes(1)
    expect(oldOnKifuYaml).not.toHaveBeenCalled()
    rows[1].text.emit('pointertap', stubPointerEvent)
    expect(newOnReplay).toHaveBeenCalledTimes(1)
    expect(oldOnReplay).not.toHaveBeenCalled()
    s.destroy()
  })

  it('入力猶予期間内の棋譜行 pointertap ではコールバックは呼ばれない', () => {
    const stubPointerEvent = {} as FederatedPointerEvent
    const onKifuYaml = vi.fn()
    const onReplay = vi.fn()
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml,
      onReplay,
      now: fakeNow,
    })
    const rows = internalsOf(s).kifuRows
    nowValue = RESULT_INPUT_GRACE_MS - 1
    rows[0].text.emit('pointertap', stubPointerEvent)
    rows[1].text.emit('pointertap', stubPointerEvent)
    expect(onKifuYaml).not.toHaveBeenCalled()
    expect(onReplay).not.toHaveBeenCalled()
    s.destroy()
  })
})

describe('ResultScene の detailText (Issue #169)', () => {
  interface ResultInternals {
    scoreText: Text | null
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  it('P169-RS-01: detailText が渡されたら SCORE / TIME 行の代わりにその文言をそのまま表示する', () => {
    const s = new ResultScene({
      kind: 'timeAttack',
      score: 9999,
      elapsedMs: 61001,
      detailText: '3 手 / SCORE: 1200',
      onRestart: () => {},
      onTitle: () => {},
    })
    try {
      expect(internals(s).scoreText?.text).toBe('3 手 / SCORE: 1200')
    } finally {
      s.destroy()
    }
  })
})

describe('ResultScene の手数表示 (Issue #176)', () => {
  interface ResultInternals {
    scoreText: Text | null
  }
  const internals = (s: ResultScene): ResultInternals =>
    s as unknown as ResultInternals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(opts: {
    kind: ResultKind
    score?: number
    elapsedMs?: number
    moves?: number
    detailText?: string
  }): ResultScene {
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  function allTexts(s: ResultScene): string[] {
    return s.children
      .filter((c): c is Text => c instanceof Text)
      .map(c => c.text)
  }

  it('M176-RS-01: gameover + score + moves は "SCORE: 1234 / 7 手"', () => {
    const s = build({ kind: 'gameover', score: 1234, moves: 7 })
    expect(internals(s).scoreText?.text).toBe('SCORE: 1234 / 7 手')
  })

  it('M176-RS-02: timeAttack + elapsedMs + moves は "TIME: 1:01.001 / 7 手" で SCORE 行は無い', () => {
    const s = build({ kind: 'timeAttack', elapsedMs: 61001, moves: 7 })
    expect(internals(s).scoreText?.text).toBe('TIME: 1:01.001 / 7 手')
    expect(allTexts(s).some(t => t.includes('SCORE:'))).toBe(false)
  })

  it('M176-RS-03: 主表示が無い win + moves だけなら手数だけの行になる', () => {
    const s = build({ kind: 'win', moves: 5 })
    expect(internals(s).scoreText).not.toBeNull()
    expect(internals(s).scoreText?.text).toBe('5 手')
  })

  it('M176-RS-04: moves 無しでは従来表示とバイト同一 (回帰)', () => {
    const g = build({ kind: 'gameover', score: 1234 })
    expect(internals(g).scoreText?.text).toBe('SCORE: 1234')
    const t = build({ kind: 'timeAttack', elapsedMs: 5000 })
    expect(internals(t).scoreText?.text).toBe('TIME: 0:05.000')
  })

  it('M176-RS-05: moves のサニタイズ (0 はそのまま、負値・NaN は 0、小数は切り捨て)', () => {
    expect(
      internals(build({ kind: 'gameover', score: 100, moves: 0 })).scoreText
        ?.text
    ).toBe('SCORE: 100 / 0 手')
    expect(
      internals(build({ kind: 'gameover', score: 100, moves: -3 })).scoreText
        ?.text
    ).toBe('SCORE: 100 / 0 手')
    expect(
      internals(build({ kind: 'gameover', score: 100, moves: 7.9 })).scoreText
        ?.text
    ).toBe('SCORE: 100 / 7 手')
    expect(
      internals(build({ kind: 'gameover', score: 100, moves: Number.NaN }))
        .scoreText?.text
    ).toBe('SCORE: 100 / 0 手')
  })

  it('M176-RS-06: detailText がある場合は moves prop を無視して detailText をそのまま出す', () => {
    const s = build({
      kind: 'timeAttack',
      score: 9999,
      elapsedMs: 61001,
      moves: 3,
      detailText: '3 手 / SCORE: 1200',
    })
    expect(internals(s).scoreText?.text).toBe('3 手 / SCORE: 1200')
  })
})
