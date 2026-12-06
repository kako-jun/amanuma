/**
 * ResultScene のユニットテスト (Issue #21)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Graphics, type FederatedPointerEvent } from 'pixi.js'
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
