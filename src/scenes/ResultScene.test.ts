/**
 * ResultScene のユニットテスト (Issue #21)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Text,
  type FederatedPointerEvent,
  type TextStyle,
} from 'pixi.js'
import { CLICKABLE_FILL, CLICKABLE_FONT_FAMILY } from './clickableStyle'
import {
  RESULT_BUTTON_DISABLED_BORDER_ALPHA,
  RESULT_BUTTON_DISABLED_FILL_ALPHA,
  RESULT_DISABLED_TEXT_ALPHA,
  RESULT_INPUT_GRACE_MS,
  ResultScene,
  resultButtonVisual,
  type ResultKind,
} from './ResultScene'
import { UI_PRIMARY, UI_SECONDARY } from '../constants/colors'
import { KeyboardManager } from '../input/KeyboardManager'
import type { SoundManager } from '../audio/SoundManager'
import { UI_TEXT_PRIMARY } from '../constants/colors'
import { setLanguage } from '../lib/language'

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

  // Issue #197 で追随: 猶予期間中も pointerover/out の受付自体は従来通り
  // (例外なし・コールバックなし) だが、hover ハイライトは出さず無効表示を
  // 維持する。ハイライトの抑制そのものは見た目選択ヘルパーを固定する
  // QA197-R10 が固定し、QA197-R05 は状態 (hovered / ラベル alpha /
  // isInputActive) の観点からそれを裏付ける。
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

  it('TC-97-R-01: 生成直後 (landscape) は headline −120 / score −40 / ボタン中心 [189, 269] (右下、Issue #224) で text.y が一致する', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    expect(ints.headline.y).toBe(-120)
    expect(ints.scoreText?.y).toBe(-40)
    expect(ints.buttons.map(b => b.centerY)).toEqual([189, 269])
    for (const b of ints.buttons) {
      expect(b.text.y).toBe(b.centerY)
    }
    // ボタン間隔は BUTTON_HEIGHT + GAP = 80。
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(BUTTON_STEP)
  })

  it('TC-97-R-02: applyLayout(portrait) で headline −260 / score −180 / ボタン中心 [234, 314] になる', () => {
    const s = build('cleared', 1200)
    s.applyLayout('portrait')
    const ints = internals(s)
    expect(ints.headline.y).toBe(-260)
    expect(ints.scoreText?.y).toBe(-180)
    expect(ints.buttons.map(b => b.centerY)).toEqual([234, 314])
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
    // score と先頭ボタンの間隔 414 は 24/2 + 56/2 = 40 より大きい。
    expect(ints.buttons[0].centerY - score.y).toBe(414)
    expect(ints.buttons[0].centerY - score.y).toBeGreaterThan(
      24 / 2 + BUTTON_HEIGHT / 2
    )
    // ボタン同士の間隔 (シーンの実値から計算した 80) はボタン高 56 より大きい。
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBe(BUTTON_STEP)
    expect(ints.buttons[1].centerY - ints.buttons[0].centerY).toBeGreaterThan(
      BUTTON_HEIGHT
    )
    // フレーム収まり (半フレーム 370)。
    expect(ints.buttons[1].centerY + BUTTON_HEIGHT / 2).toBe(342)
    expect(ints.buttons[1].centerY + BUTTON_HEIGHT / 2).toBeLessThanOrEqual(370)
    expect(ints.buttons[0].centerY - BUTTON_HEIGHT / 2).toBe(206)
    expect(ints.buttons[0].centerY - BUTTON_HEIGHT / 2).toBeGreaterThanOrEqual(
      -370
    )
    expect(ints.headline.y - 48 / 2).toBe(-284)
    expect(ints.headline.y - 48 / 2).toBeGreaterThanOrEqual(-370)
    // ボタン描画の実 bounds: getLocalBounds() は 1px の stroke を含むため
    // 各辺 0.5 ずつ広がる (fill 自体は 220×56 で中心 ±110 / ±28)。
    for (const b of ints.buttons) {
      const bounds = b.graphics.getLocalBounds()
      expect(bounds.minX).toBe(-18.5)
      expect(bounds.maxX).toBe(202.5)
      expect(bounds.minY).toBe(b.centerY - 28.5)
      expect(bounds.maxY).toBe(b.centerY + 28.5)
    }
  })

  it('TC-97-R-04: landscape 配置は 800×650 フレーム (半フレーム 325) に収まる', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    const lastBottom = ints.buttons[1].centerY + BUTTON_HEIGHT / 2
    expect(lastBottom).toBe(297)
    expect(lastBottom).toBeLessThanOrEqual(325)
  })

  it('TC-97-R-05: portrait→landscape で初期値に、landscape→portrait で portrait 値に完全復帰する', () => {
    const s = build('cleared', 1200)
    const ints = internals(s)
    s.applyLayout('portrait')
    s.applyLayout('landscape')
    expect(ints.headline.y).toBe(-120)
    expect(ints.scoreText?.y).toBe(-40)
    expect(ints.buttons.map(b => b.centerY)).toEqual([189, 269])
    s.applyLayout('portrait')
    expect(ints.headline.y).toBe(-260)
    expect(ints.scoreText?.y).toBe(-180)
    expect(ints.buttons.map(b => b.centerY)).toEqual([234, 314])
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
    expect(ints.buttons.map(b => b.centerY)).toEqual([234, 314])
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
    // landscape: 先頭ボタンの中心 (282, 189) に当たる (Issue #224 で右下)。
    expect(restartBtn.containsPoint({ x: 282, y: 189 })).toBe(true)
    s.applyLayout('portrait')
    // portrait: 新しい中心 (92, 234) / (92, 314) に当たる。
    expect(restartBtn.containsPoint({ x: 92, y: 234 })).toBe(true)
    expect(titleBtn.containsPoint({ x: 92, y: 314 })).toBe(true)
    // 旧 landscape の先頭ボタン中心 (282, 189) は、どちらのボタンにも
    // 当たらなくなっている (形状が追随して移動した証拠)。
    expect(restartBtn.containsPoint({ x: 282, y: 189 })).toBe(false)
    expect(titleBtn.containsPoint({ x: 282, y: 189 })).toBe(false)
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
      '棋譜 (YAML)',
      'リプレイ',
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
    // buttonsStartY = 189、ボタンの step = 56 + 24 = 80 (いずれも
    // TC-97-R-01 で固定済み)。棋譜行がある場合はグループ全体が
    // 90px 上へずれる (Issue #224) ため、先頭行は
    // (189 − 90) + 80 + 64 = 243。
    const KIFU_ROW_HEIGHT = 36
    const ROWS_START_Y = 243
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
      '棋譜 (YAML)',
      'リプレイ',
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
    expect(internalsOf(s).kifuRows[0].text.text).toBe('リプレイ')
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
    expect(rows.map(r => r.text.text)).toEqual(['棋譜 (YAML)'])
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
      '棋譜 (YAML)',
      'リプレイ',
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

describe('ResultScene 見出しフォールバック (T208-F01, Issue #208)', () => {
  // 本ファイルは plates の実モジュールを使うが loadPlates を呼ばないため、
  // getResultHeadingTexture は全 (言語, 種別) で null を返し、見出しは
  // 常に Text フォールバックになる。見出し文言そのものは TC-97-R-12 /
  // TA-02 が既に固定しているため、ここではスタイルと anchor の
  // 未固定分だけを全 kind (timeAttack 含む) で固定する。
  interface FallbackInternals {
    headline: Text
  }
  const internals = (s: ResultScene): FallbackInternals =>
    s as unknown as FallbackInternals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  it('T208-F01: 全 kind (timeAttack 含む) で見出しは Text で、旧文言・fontSize 48・fontWeight 700・fill UI_TEXT_PRIMARY・anchor (0.5, 0.5)', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'クリア!'],
      ['gameover', 'ゲームオーバー'],
      ['win', 'あなたの勝ち'],
      ['lose', 'あなたの負け'],
      ['timeAttack', 'クリア!'],
    ]
    for (const [kind, expected] of cases) {
      const s = new ResultScene({
        kind,
        onRestart: () => {},
        onTitle: () => {},
      })
      scenes.push(s)
      const headline = internals(s).headline
      expect(headline, kind).toBeInstanceOf(Text)
      expect(headline.text, kind).toBe(expected)
      expect(headline.style.fontSize, kind).toBe(48)
      expect(headline.style.fontWeight, kind).toBe('700')
      expect(headline.style.fill, kind).toBe(UI_TEXT_PRIMARY)
      expect(headline.anchor.x, kind).toBe(0.5)
      expect(headline.anchor.y, kind).toBe(0.5)
    }
  })
})

// ----------------------------------------------------------------------
// Issue #197: 猶予期間中はボタン / 棋譜行を無効表示 (薄く) にし、
// 猶予明けに update() が通常表示へ 1 回だけ描き直す。
// 観測点は Text.alpha と isInputActive と再描画回数 (Graphics の
// clear 呼び出し) で、描画命令の中の fill / stroke alpha は直接は
// 見ない。塗り / 枠の選択そのものは、描画から切り出した純粋関数
// `resultButtonVisual` を QA197-R10 が固定する。
// ----------------------------------------------------------------------

describe('ResultScene 入力猶予期間の見た目 (Issue #197)', () => {
  interface ButtonInternals {
    buttons: {
      key: string
      text: Text
      graphics: Graphics
      hovered: boolean
    }[]
    kifuRows: { action: string; text: Text }[]
  }
  const internals = (s: ResultScene): ButtonInternals =>
    s as unknown as ButtonInternals

  // 棋譜行の通常時 alpha (ResultScene の KIFU_ROW_ALPHA、未 export)。
  const KIFU_ACTIVE_ALPHA = 0.85

  let t = 0
  const scenes: ResultScene[] = []
  const cleanups: (() => void)[] = []

  const stubPointerEvent = {} as FederatedPointerEvent

  /** ボタンの Graphics を [restart, title] の順で返す (#83 ブロックと同じ)。 */
  function buttonGraphics(s: ResultScene): Graphics[] {
    return s.children.filter((c): c is Graphics => c instanceof Graphics)
  }

  function buttonLabelAlphas(s: ResultScene): number[] {
    return internals(s).buttons.map(b => b.text.alpha)
  }

  interface BuiltScene {
    s: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
    playSfx: ReturnType<typeof vi.fn>
    onKifuYaml: ReturnType<typeof vi.fn>
    onReplay: ReturnType<typeof vi.fn>
  }

  function build(opts: { withKifu?: boolean } = {}): BuiltScene {
    const built: BuiltScene = {
      s: undefined as unknown as ResultScene,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      playSfx: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    }
    const soundManager = {
      playSfx: built.playSfx,
    } as unknown as SoundManager
    built.s = new ResultScene({
      kind: 'gameover',
      onRestart: built.onRestart,
      onTitle: built.onTitle,
      soundManager,
      now: () => t,
      ...(opts.withKifu
        ? {
            onKifuYaml: built.onKifuYaml,
            onReplay: built.onReplay,
          }
        : {}),
    })
    scenes.push(built.s)
    return built
  }

  /** キーボードを attach し、cleanup を登録する (棋譜キー 1/2 用)。 */
  function attachKeyboard(s: ResultScene): KeyboardManager {
    const kb = new KeyboardManager()
    kb.attach(window)
    const unsub = s.attachInputs(kb)
    cleanups.push(() => {
      unsub()
      kb.detach()
    })
    return kb
  }

  function fireKey(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  /** Graphics.prototype.clear の呼び出しを instance ごとに数える。 */
  function clearCountFor(
    spy: { mock: { instances: unknown[] } },
    instance: unknown
  ): number {
    return spy.mock.instances.filter(i => i === instance).length
  }

  beforeEach(() => {
    t = 0
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0)) fn()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    vi.restoreAllMocks()
  })

  it('QA197-R01: 表示直後 (t=0、update 前) は isInputActive=false で両ラベルが無効 alpha、pointertap は両ボタンとも無発火・ui-select 無し (再現ペア)', () => {
    const { s, onRestart, onTitle, playSfx } = build()
    // update() を呼ばない構築直後の見た目が「押せそう」ではなく無効表示。
    expect(s.isInputActive).toBe(false)
    expect(buttonLabelAlphas(s)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    const [restartBtn, titleBtn] = buttonGraphics(s)
    // カーソルも無効表示に合わせ、生成時点では 'default' (Issue #197)。
    expect(restartBtn.cursor).toBe('default')
    expect(titleBtn.cursor).toBe('default')
    restartBtn.emit('pointertap', stubPointerEvent)
    titleBtn.emit('pointertap', stubPointerEvent)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalledWith('ui-select')
  })

  it('QA197-R02: 猶予明け最初の update() でだけ反転し、各ボタンの再描画はちょうど 1 回 (以後の update は無描画)', () => {
    const { s, onRestart, onTitle, playSfx } = build()
    // 構築時の描画を数えないよう、spy は構築後に張る
    // (BoardRenderer.test.ts の Graphics.prototype spy と同じ流儀)。
    const clearSpy = vi.spyOn(Graphics.prototype, 'clear')
    const [restartBtn, titleBtn] = buttonGraphics(s)
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(s.isInputActive).toBe(true)
    expect(buttonLabelAlphas(s)).toEqual([1, 1])
    // 反転でカーソルも 'pointer' へ切り替わる (Issue #197)。
    expect(restartBtn.cursor).toBe('pointer')
    expect(titleBtn.cursor).toBe('pointer')
    expect(clearCountFor(clearSpy, restartBtn)).toBe(1)
    expect(clearCountFor(clearSpy, titleBtn)).toBe(1)
    // 追加の update() (同時刻・さらに後) では二度と描き直さない。
    s.update()
    t = 5000
    s.update()
    expect(clearCountFor(clearSpy, restartBtn)).toBe(1)
    expect(clearCountFor(clearSpy, titleBtn)).toBe(1)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('QA197-R03: 猶予明け + update() 1 回で、タイトル / もう一度の初回タップがそのまま発火する (2 回目タップ不要)', () => {
    const { s, onRestart, onTitle, playSfx } = build()
    t = RESULT_INPUT_GRACE_MS
    s.update()
    const [restartBtn, titleBtn] = buttonGraphics(s)
    titleBtn.emit('pointertap', stubPointerEvent)
    expect(onTitle).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledWith('ui-select')
    restartBtn.emit('pointertap', stubPointerEvent)
    expect(onRestart).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledTimes(2)
  })

  it('QA197-R04: update() は不活性 (a) 猶予内では反転も再描画もせず後のタップも落ちる (b) 入力なしの反復でも何も発火しない', () => {
    // (a) t=999 の update() は無効表示のまま、再描画ゼロ。
    const a = build()
    const clearSpy = vi.spyOn(Graphics.prototype, 'clear')
    const [aRestartBtn] = buttonGraphics(a.s)
    t = RESULT_INPUT_GRACE_MS - 1
    a.s.update()
    expect(a.s.isInputActive).toBe(false)
    expect(buttonLabelAlphas(a.s)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    expect(clearSpy).not.toHaveBeenCalled()
    aRestartBtn.emit('pointertap', stubPointerEvent)
    expect(a.onRestart).not.toHaveBeenCalled()
    expect(a.playSfx).not.toHaveBeenCalledWith('ui-select')
    clearSpy.mockRestore()

    // (b) 別シーンで時刻だけ大きく進めて update() を繰り返しても、
    // コールバックも ui-select も一切起きない (自動遷移なし)。
    t = 0
    const b = build()
    t = 60000
    b.s.update()
    b.s.update()
    b.s.update()
    expect(b.onRestart).not.toHaveBeenCalled()
    expect(b.onTitle).not.toHaveBeenCalled()
    expect(b.playSfx).not.toHaveBeenCalled()
  })

  it('QA197-R05: hover は猶予中も無効表示の状態を維持し、反転後の fresh な pointerover で hover 状態になる', () => {
    // 注: ハイライト (塗り / 枠) の抑制そのものはこのケースでは観測せず、
    // 見た目選択ヘルパーを固定する QA197-R10 が固定する。ここでは状態
    // (ラベル alpha / isInputActive / hovered) が猶予中に変わらないことと、
    // 反転後の pointerover で hover 状態が立つことを固定する。
    const { s, onRestart, onTitle } = build()
    const [restartBtn] = buttonGraphics(s)
    t = RESULT_INPUT_GRACE_MS - 1
    expect(() => {
      restartBtn.emit('pointerover', stubPointerEvent)
    }).not.toThrow()
    // 猶予中: 状態は無効のまま (ラベル alpha も isInputActive も不変)。
    expect(s.isInputActive).toBe(false)
    expect(internals(s).buttons[0].text.alpha).toBe(RESULT_DISABLED_TEXT_ALPHA)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    restartBtn.emit('pointerout', stubPointerEvent)
    expect(internals(s).buttons[0].hovered).toBe(false)

    // 反転後の fresh な pointerover では hover 状態が立つ。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    restartBtn.emit('pointerover', stubPointerEvent)
    expect(internals(s).buttons[0].hovered).toBe(true)
    expect(internals(s).buttons[0].text.alpha).toBe(1)
  })

  it('QA197-R06: 棋譜行は猶予中 alpha=無効値で入力 (タップ・キー 1/2) を受けず、update() の反転で全行が通常 alpha になりタップが効く', () => {
    const { s, onKifuYaml, onReplay } = build({
      withKifu: true,
    })
    attachKeyboard(s)
    const rows = internals(s).kifuRows
    // 棋譜行は YAML / リプレイの 2 行 (Issue #195 で Markdown 書き出しは廃止)。
    expect(rows.map(r => r.action)).toEqual(['yaml', 'replay'])
    // t=0: 全行が無効表示。
    expect(rows.map(r => r.text.alpha)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    // カーソルも無効表示に合わせ、生成時点では全行 'default' (Issue #197)。
    expect(rows.map(r => r.text.cursor)).toEqual(['default', 'default'])
    // 猶予中の棋譜入力ピンは既存ケースに無い欠落 (ボタン / 通常キーのみ
    // QA83 が固定)。行タップとキー 1/2 の両経路とも発火しない。
    t = RESULT_INPUT_GRACE_MS - 1
    for (const row of rows) row.text.emit('pointertap', stubPointerEvent)
    fireKey('1')
    fireKey('2')
    expect(onKifuYaml).not.toHaveBeenCalled()
    expect(onReplay).not.toHaveBeenCalled()

    // 反転は同じ update() で全行まとめて通常 alpha へ。
    t = RESULT_INPUT_GRACE_MS
    s.update()
    expect(rows.map(r => r.text.alpha)).toEqual([
      KIFU_ACTIVE_ALPHA,
      KIFU_ACTIVE_ALPHA,
    ])
    // 反転でカーソルも全行 'pointer' へ切り替わる (Issue #197)。
    expect(rows.map(r => r.text.cursor)).toEqual(['pointer', 'pointer'])
    // 反転後の行タップはその行のコールバックだけを 1 回呼ぶ。
    rows[1].text.emit('pointertap', stubPointerEvent)
    expect(onReplay).toHaveBeenCalledTimes(1)
    expect(onKifuYaml).not.toHaveBeenCalled()
  })

  it('QA197-R07: setKifuActions で後付けした行は生成時点の表示状態で生まれる (猶予中は無効 alpha、反転後は通常 alpha)', () => {
    // シーン A の話を完結させてからシーン B を始める。
    // シーン A: 猶予中に後付け → 無効 alpha で生まれ、反転で通常 alpha。
    t = 0
    const a = build()
    const aYaml = vi.fn()
    const aReplay = vi.fn()
    a.s.setKifuActions({ onKifuYaml: aYaml, onReplay: aReplay })
    const aRows = internals(a.s).kifuRows
    expect(aRows.map(r => r.action)).toEqual(['yaml', 'replay'])
    expect(aRows.map(r => r.text.alpha)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    expect(aRows.map(r => r.text.cursor)).toEqual(['default', 'default'])
    t = RESULT_INPUT_GRACE_MS
    a.s.update()
    expect(aRows.map(r => r.text.alpha)).toEqual([
      KIFU_ACTIVE_ALPHA,
      KIFU_ACTIVE_ALPHA,
    ])
    expect(aRows.map(r => r.text.cursor)).toEqual(['pointer', 'pointer'])

    // シーン B: 先に反転させてから後付け → 最初から通常 alpha。
    t = 0
    const b = build()
    t = RESULT_INPUT_GRACE_MS
    b.s.update()
    expect(b.s.isInputActive).toBe(true)
    const bYaml = vi.fn()
    b.s.setKifuActions({ onKifuYaml: bYaml })
    const bRows = internals(b.s).kifuRows
    expect(bRows.map(r => r.text.alpha)).toEqual([KIFU_ACTIVE_ALPHA])
    expect(bRows.map(r => r.text.cursor)).toEqual(['pointer'])
  })

  it('QA197-R08: applyLayout は表示状態を保存する (猶予中の再配置では無効のまま、反転後の再配置では有効のまま)', () => {
    const { s } = build()
    t = 500
    s.applyLayout('portrait')
    expect(s.isInputActive).toBe(false)
    expect(buttonLabelAlphas(s)).toEqual([
      RESULT_DISABLED_TEXT_ALPHA,
      RESULT_DISABLED_TEXT_ALPHA,
    ])
    t = RESULT_INPUT_GRACE_MS
    s.update()
    s.applyLayout('landscape')
    expect(s.isInputActive).toBe(true)
    expect(buttonLabelAlphas(s)).toEqual([1, 1])
  })

  it('QA197-R10: resultButtonVisual は (inputActive × hovered) の 4 組合せで塗り / 枠 / ラベルを固定する', () => {
    // 無効表示 (猶予中): hover していてもハイライトせず、無効値のまま。
    const disabledVisual = {
      fillAlpha: RESULT_BUTTON_DISABLED_FILL_ALPHA,
      borderAlpha: RESULT_BUTTON_DISABLED_BORDER_ALPHA,
      borderColor: UI_PRIMARY,
      textAlpha: RESULT_DISABLED_TEXT_ALPHA,
    }
    expect(resultButtonVisual(false, false)).toEqual(disabledVisual)
    expect(resultButtonVisual(false, true)).toEqual(disabledVisual)
    // 通常表示: hover なしは従来値、hover ありはハイライト値。
    expect(resultButtonVisual(true, false)).toEqual({
      fillAlpha: 0.2,
      borderAlpha: 0.5,
      borderColor: UI_PRIMARY,
      textAlpha: 1,
    })
    expect(resultButtonVisual(true, true)).toEqual({
      fillAlpha: 0.35,
      borderAlpha: 0.9,
      borderColor: UI_SECONDARY,
      textAlpha: 1,
    })
  })
})

describe('ResultScene の共有クリック可能スタイル (Issue #198)', () => {
  function expectClickable(style: TextStyle, fontSize: number, hover = false) {
    expect(style.fontFamily).toBe(CLICKABLE_FONT_FAMILY)
    expect(style.fontSize).toBe(fontSize)
    expect(style.fontWeight).toBe('700')
    expect(style.fill).toBe(CLICKABLE_FILL)
    expect(style.letterSpacing).toBe(0)
    const s = style.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    expect(s).not.toBeNull()
    expect(s?.color).toBe(0xa5e8fa)
    expect(s?.alpha).toBe(hover ? 0.95 : 0.6)
    expect(s?.blur).toBeCloseTo(fontSize * (hover ? 2 : 1) * (14 / 128), 5)
    expect(s?.angle).toBe(0)
    expect(s?.distance).toBe(0)
  }

  interface Result198Internals {
    buttons: {
      centerY: number
      text: Text
      graphics: Graphics
      hovered: boolean
    }[]
    kifuRows: { action: string; text: Text }[]
  }
  const internals = (s: ResultScene): Result198Internals =>
    s as unknown as Result198Internals

  let nowValue = 0
  const fakeNow = (): number => nowValue
  const scenes: ResultScene[] = []

  beforeEach(() => {
    nowValue = RESULT_INPUT_GRACE_MS
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function build(
    opts: {
      onKifuYaml?: () => void
      onReplay?: () => void
    } = {}
  ): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: fakeNow,
      ...opts,
    })
    scenes.push(s)
    return s
  }

  // Issue #197 以降、棋譜行は猶予中は無効表示 (alpha 0.35) で作られ、
  // hover のグロー強化 (Issue #198) も入力が有効なときだけ効く。
  // 以下の棋譜行テストは、時刻を猶予の外まで進めて update() で
  // 入力を有効化してから観測する。
  function activate(s: ResultScene): void {
    nowValue = RESULT_INPUT_GRACE_MS * 2
    s.update()
  }

  it('TC-198-R-01: 両ボタンのテキストは通常時に共有クリック可能スタイル (16px)', () => {
    const s = build()
    const buttons = internals(s).buttons
    expect(buttons).toHaveLength(2)
    for (const b of buttons) {
      expectClickable(b.text.style, 16)
    }
  })

  it('TC-198-R-02: ボタンの hover で hover スタイルになり、pointerout で通常時に戻る', () => {
    const s = build()
    for (const entry of internals(s).buttons) {
      entry.graphics.emit('pointerover', {} as FederatedPointerEvent)
      expect(entry.hovered).toBe(true)
      expectClickable(entry.text.style, 16, true)
      entry.graphics.emit('pointerout', {} as FederatedPointerEvent)
      expect(entry.hovered).toBe(false)
      expectClickable(entry.text.style, 16)
    }
  })

  it('TC-198-R-03: 棋譜行は全行が共有クリック可能スタイル (16px) で通常時 alpha 0.85', () => {
    const s = build({
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    activate(s)
    const rows = internals(s).kifuRows
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expectClickable(row.text.style, 16)
      expect(row.text.alpha).toBe(0.85)
    }
  })

  it('TC-198-R-04: 棋譜行の hover で hover スタイルと alpha 1 になり、pointerout で戻り、他行は不変', () => {
    const s = build({
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    activate(s)
    const rows = internals(s).kifuRows
    const first = rows[0]
    const second = rows[1]
    const secondStyle = second.text.style
    first.text.emit('pointerover', {} as FederatedPointerEvent)
    expectClickable(first.text.style, 16, true)
    expect(first.text.alpha).toBe(1)
    expect(second.text.style).toBe(secondStyle)
    expect(second.text.alpha).toBe(0.85)
    expectClickable(second.text.style, 16)
    first.text.emit('pointerout', {} as FederatedPointerEvent)
    expectClickable(first.text.style, 16)
    expect(first.text.alpha).toBe(0.85)
    expect(second.text.style).toBe(secondStyle)
    expect(second.text.alpha).toBe(0.85)
  })
})


describe('ResultScene のローカライズ (Issue #203)', () => {
  interface Result203Internals {
    headline: Text
    scoreText: Text | null
    buttons: { text: Text }[]
    kifuRows: { action: string; text: Text }[]
  }
  const internals = (s: ResultScene): Result203Internals =>
    s as unknown as Result203Internals

  const scenes: ResultScene[] = []

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function buildEn(
    opts: {
      kind: ResultKind
      score?: number
      moves?: number
      onKifuYaml?: () => void
      onReplay?: () => void
    }
  ): ResultScene {
    localStorage.setItem('amanuma:lang', 'en')
    const s = new ResultScene({
      ...opts,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(s)
    return s
  }

  it('T203-R-01: en では見出しが kind ごとに英語になる', () => {
    const cases: [ResultKind, string][] = [
      ['cleared', 'CLEAR!'],
      ['timeAttack', 'CLEAR!'],
      ['gameover', 'GAME OVER'],
      ['win', 'YOU WIN'],
      ['lose', 'YOU LOSE'],
    ]
    for (const [kind, expected] of cases) {
      const s = buildEn({ kind })
      expect(internals(s).headline.text).toBe(expected)
    }
  })

  it('T203-R-02: en ではボタンが RETRY (R) / BACK TO TITLE (Esc) になる', () => {
    const s = buildEn({ kind: 'cleared' })
    expect(internals(s).buttons.map(b => b.text.text)).toEqual([
      'RETRY',
      'BACK TO TITLE',
    ])
  })

  it('T203-R-03: en では手数が MOVES で併記され、手数だけの行も MOVES になる', () => {
    const s = buildEn({ kind: 'gameover', score: 1234, moves: 7 })
    expect(internals(s).scoreText?.text).toBe('SCORE: 1234 / 7 MOVES')
    const movesOnly = buildEn({ kind: 'win', moves: 7 })
    expect(internals(movesOnly).scoreText?.text).toBe('7 MOVES')
  })

  it('T203-R-04: en では棋譜行が英語になり、setKifuActions で後付けした行も英語になる', () => {
    const s = buildEn({
      kind: 'gameover',
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    expect(internals(s).kifuRows.map(r => r.text.text)).toEqual([
      'KIFU (YAML)',
      'REPLAY',
    ])

    const late = buildEn({ kind: 'win' })
    expect(internals(late).kifuRows).toEqual([])
    late.setKifuActions({
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    expect(internals(late).kifuRows.map(r => r.text.text)).toEqual([
      'KIFU (YAML)',
      'REPLAY',
    ])
  })

  it('T203-R-05: 言語は構築時に確定する — ja 構築後の setLanguage ではその個体は ja のまま、新規構築だけが en になる', () => {
    const ja = new ResultScene({
      kind: 'cleared',
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(ja)
    expect(internals(ja).headline.text).toBe('クリア!')

    setLanguage('en')
    // 既存の個体は構築時の言語のまま (ライブ切替はしない設計)。
    expect(internals(ja).headline.text).toBe('クリア!')
    expect(internals(ja).buttons.map(b => b.text.text)).toEqual([
      'もう一度',
      'タイトルへ',
    ])

    const en = new ResultScene({
      kind: 'cleared',
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(en)
    expect(internals(en).headline.text).toBe('CLEAR!')
  })
})

// 観点 E26: ResultScene にキー注記が無いこと (Issue #199)
// ----------------------------------------------------------------------

describe('ResultScene のキー注記なし (Issue #199, 観点 E)', () => {
  interface E26Internals {
    kifuRows: { action: string; text: Text }[]
    buttons: { text: Text }[]
  }
  const e26Internals = (s: ResultScene): E26Internals =>
    s as unknown as E26Internals

  function collectAllTexts(root: unknown): Text[] {
    const out: Text[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') out.push(obj as Text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(root)
    return out
  }

  it('E26: 棋譜コールバック全供給でも全子孫 Text に (R)/(Esc)/[n] 注記が無く、棋譜行とボタンのラベルが正確', () => {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      onKifuYaml: vi.fn(),
      onReplay: vi.fn(),
    })
    try {
      const texts = collectAllTexts(s)
      expect(texts.length).toBeGreaterThan(0)
      for (const t of texts) {
        expect(t.text).not.toMatch(/\(R\)|\(Esc\)|\[1\]|\[2\]|\[3\]/)
      }
      const ints = e26Internals(s)
      expect(ints.kifuRows.map(r => r.text.text)).toEqual([
        '棋譜 (YAML)',
        'リプレイ',
      ])
      expect(ints.buttons.map(b => b.text.text)).toEqual([
        'もう一度',
        'タイトルへ',
      ])
    } finally {
      s.destroy()
    }
  })
})

describe('ResultScene 棋譜グループの右下配置 (Issue #224)', () => {
  interface Result224Internals {
    buttons: {
      centerX: number
      centerY: number
      text: Text
      graphics: Graphics
    }[]
    kifuRows: { action: string; text: Text }[]
  }
  const rInts = (s: ResultScene): Result224Internals =>
    s as unknown as Result224Internals

  const scenes: ResultScene[] = []
  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function buildResult(
    opts: Partial<{
      onKifuYaml: () => void
      onReplay: () => void
    }> = {}
  ): ResultScene {
    const s = new ResultScene({
      kind: 'gameover',
      score: 10,
      onRestart: vi.fn(),
      onTitle: vi.fn(),
      now: () => 0,
      ...opts,
    })
    scenes.push(s)
    return s
  }

  it('P224-R-21: 棋譜 1 行 (YAMLのみ / リプレイのみ) でも最下行の下端は n=0 と同じ viewH/2−28 で、先頭ボタン中心は L135 / P180', () => {
    for (const opts of [
      { onKifuYaml: vi.fn() },
      { onReplay: vi.fn() },
    ]) {
      const s = buildResult(opts)
      const ints = rInts(s)
      expect(ints.kifuRows).toHaveLength(1)
      expect(ints.buttons[0].centerY).toBe(135)
      // 棋譜行の下端 = 中心 y + 行高 36/2。n=0 の最終ボタン下端 297 と一致。
      expect(ints.kifuRows[0].text.y + 18).toBe(297)
      expect(ints.kifuRows[0].text.y + 18).toBe(650 / 2 - 28)
      s.applyLayout('portrait')
      expect(ints.buttons[0].centerY).toBe(180)
      expect(ints.kifuRows[0].text.y + 18).toBe(342)
      expect(ints.kifuRows[0].text.y + 18).toBe(740 / 2 - 28)
    }
  })

  it('P224-R-22: setKifuActions の後付け直後に棋譜行は text.x=buttonsRightX(392)・anchor.x=1 になり、ボタン群が n=2 位置へ再配置される', () => {
    const s = buildResult()
    const ints = rInts(s)
    expect(ints.kifuRows).toHaveLength(0)
    expect(ints.buttons.map(b => b.centerY)).toEqual([189, 269])
    s.setKifuActions({ onKifuYaml: vi.fn(), onReplay: vi.fn() })
    expect(ints.kifuRows).toHaveLength(2)
    for (const row of ints.kifuRows) {
      expect(row.text.x).toBe(392)
      expect(row.text.anchor.x).toBe(1)
    }
    expect(ints.buttons.map(b => b.centerY)).toEqual([99, 179])
    expect(ints.buttons.map(b => b.centerX)).toEqual([282, 282])
    s.applyLayout('portrait')
    for (const row of ints.kifuRows) {
      expect(row.text.x).toBe(202)
    }
    expect(ints.buttons.map(b => b.centerY)).toEqual([144, 224])
  })

  it('P224-R-23: ボタン Graphics の描画矩形の右端は 392 (landscape) / 202 (portrait) (stroke の 0.5px を除いた fill 右端)', () => {
    const s = buildResult()
    const ints = rInts(s)
    for (const b of ints.buttons) {
      const bounds = b.graphics.getLocalBounds()
      // getLocalBounds は 1px stroke 分で各辺 0.5 広がる。
      expect(bounds.maxX - 0.5).toBe(392)
      expect(bounds.minX + 0.5).toBe(392 - 220)
    }
    s.applyLayout('portrait')
    for (const b of ints.buttons) {
      const bounds = b.graphics.getLocalBounds()
      expect(bounds.maxX - 0.5).toBe(202)
      expect(bounds.minX + 0.5).toBe(202 - 220)
    }
  })
})
