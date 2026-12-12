/**
 * ReplayScene のテスト (Issue #168)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createInitialGameState, type GameState } from '../types/GameState'
import { REPLAY_STEP_INTERVAL_MS, ReplayScene } from './ReplayScene'
import { setLanguage } from '../lib/language'

function stateWith(score: number): GameState {
  const s = createInitialGameState()
  s.score = score
  s.board[9][0] = 3
  return s
}

describe('ReplayScene', () => {
  it('ステップ前後移動と自動送りが動く', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const initial = stateWith(0)
    const after1 = stateWith(70)
    const after2 = stateWith(140)
    scene.setReplay([initial], [[after1], [after2]])
    expect(scene.stepCount).toBe(3)
    expect(scene.currentStep).toBe(0)

    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    scene.stepBack()
    expect(scene.currentStep).toBe(0)

    // 自動送り: 間隔ぶん進めると 1 手進み、末尾で止まる。
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(1)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('対戦 (2 盤面) でも構築できる', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay(
      [stateWith(0), stateWith(0)],
      [[stateWith(10), stateWith(20)]]
    )
    expect(scene.stepCount).toBe(2)
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })
})

// ----------------------------------------------------------------------
// 観点 #68〜#72: ReplayScene の詳細
// ----------------------------------------------------------------------

import type { KeyboardManager } from '../input/KeyboardManager'
import { Text, type FederatedPointerEvent, type TextStyle } from 'pixi.js'
import { CLICKABLE_FILL, CLICKABLE_FONT_FAMILY } from './clickableStyle'

interface ReplayInternals {
  stepLabel: Text
  boards: { getState(): unknown }[]
}

const internalsOf = (s: ReplayScene): ReplayInternals =>
  s as unknown as ReplayInternals

/** onCommand を捕捉するだけのフェイク KeyboardManager。 */
function fakeKeyboard() {
  let handler: ((cmd: string) => void) | null = null
  const keyboard = {
    onCommand: (h: (cmd: string) => void) => {
      handler = h
      return () => {
        handler = null
      }
    },
  } as unknown as KeyboardManager
  return {
    keyboard,
    dispatch: (cmd: string) => handler?.(cmd),
    get subscribed() {
      return handler !== null
    },
  }
}

describe('ReplayScene の詳細 (#68〜#72)', () => {
  function threeStepScene(onExit = vi.fn()) {
    const scene = new ReplayScene({ onExit })
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    return { scene, onExit }
  }

  it('#68: stepForward は末尾でクランプする', () => {
    const { scene } = threeStepScene()
    for (let i = 0; i < 5; i++) scene.stepForward()
    expect(scene.currentStep).toBe(scene.stepCount - 1)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('#69: 自動送りの蓄積 (400+400ms で 1 手) と手動ステップでのリセット', () => {
    const { scene } = threeStepScene()
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    // 手動で戻すと蓄積もリセットされる: 400ms では進まない。
    scene.stepBack()
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(0)
    scene.update(400)
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('#70: setReplay 前の update は no-op で、2 回目の setReplay はステップ 0 に戻る', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    expect(scene.stepCount).toBe(0)
    scene.update(REPLAY_STEP_INTERVAL_MS * 2)
    expect(scene.currentStep).toBe(0)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.setReplay([stateWith(0)], [[stateWith(70)]])
    expect(scene.currentStep).toBe(0)
    expect(scene.stepCount).toBe(2)
    scene.destroy()
  })

  it('#71: attachInputs のキー対応 (右/confirm 前進、左 後退、cancel 終了、その他無視、解除で停止)', () => {
    const { scene, onExit } = threeStepScene()
    const fake = fakeKeyboard()
    const unsub = scene.attachInputs(fake.keyboard)
    fake.dispatch('right')
    expect(scene.currentStep).toBe(1)
    fake.dispatch('confirm')
    expect(scene.currentStep).toBe(2)
    fake.dispatch('left')
    expect(scene.currentStep).toBe(1)
    fake.dispatch('drop')
    fake.dispatch('rotateRight')
    expect(scene.currentStep).toBe(1)
    expect(onExit).not.toHaveBeenCalled()
    fake.dispatch('cancel')
    expect(onExit).toHaveBeenCalledTimes(1)
    unsub()
    expect(fake.subscribed).toBe(false)
    fake.dispatch('right')
    expect(scene.currentStep).toBe(1)
    scene.destroy()
  })

  it('#72: ステップラベルがステップに追随し、各盤面へそのステップの局面が渡る', () => {
    const initial = stateWith(0)
    const after1 = stateWith(70)
    const after2 = stateWith(140)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([initial], [[after1], [after2]])
    const internals = internalsOf(scene)
    expect(internals.stepLabel.text).toBe('初期局面 (0 / 2 手)')
    expect(internals.boards[0].getState()).toBe(initial)
    scene.stepForward()
    expect(internals.stepLabel.text).toBe('1 手目 / 2 手')
    expect(internals.boards[0].getState()).toBe(after1)
    scene.stepForward()
    expect(internals.stepLabel.text).toBe('2 手目 / 2 手')
    expect(internals.boards[0].getState()).toBe(after2)
    scene.destroy()
  })

  it('#72: 対戦では各盤面へ対応プレイヤーのスナップショットが渡る', () => {
    const p1a = stateWith(0)
    const p2a = stateWith(0)
    const p1b = stateWith(10)
    const p2b = stateWith(20)
    const scene = new ReplayScene({ onExit: vi.fn() })
    scene.setReplay([p1a, p2a], [[p1b, p2b]])
    scene.stepForward()
    const internals = internalsOf(scene)
    expect(internals.boards[0].getState()).toBe(p1b)
    expect(internals.boards[1].getState()).toBe(p2b)
    scene.destroy()
  })

  it('#199: 一時停止中は自動送りが止まり、再開で再び進む', () => {
    const { scene } = threeStepScene()
    expect(scene.isPaused).toBe(false)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(true)
    scene.update(REPLAY_STEP_INTERVAL_MS * 3)
    expect(scene.currentStep).toBe(0)
    // 手動ステップは一時停止中でも効く。
    scene.stepForward()
    expect(scene.currentStep).toBe(1)
    scene.togglePlayPause()
    expect(scene.isPaused).toBe(false)
    scene.update(REPLAY_STEP_INTERVAL_MS)
    expect(scene.currentStep).toBe(2)
    scene.destroy()
  })

  it('#199: 画面テキストにキー注記 (Esc / 矢印) が含まれない', () => {
    const { scene } = threeStepScene()
    const texts: string[] = []
    const walk = (obj: unknown): void => {
      const o = obj as { text?: unknown; children?: unknown[] }
      if (typeof o.text === 'string') texts.push(o.text)
      for (const c of o.children ?? []) walk(c)
    }
    walk(scene)
    for (const t of texts) {
      expect(t).not.toMatch(/Esc|←|→/)
    }
    // 操作ボタン (前へ / 一時停止 / 次へ / タイトルへ) が表示されている。
    expect(texts).toContain('前へ')
    expect(texts).toContain('次へ')
    expect(texts).toContain('タイトルへ')
    scene.destroy()
  })
})

describe('ReplayScene の終了行スタイル (Issue #198)', () => {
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

  function exitTextOf(scene: ReplayScene): Text {
    // 終了行のラベルは Issue #203 で辞書化されたため、文言ではなく
    // クリック可能な唯一の Text (cursor pointer) で特定する。
    const t = scene.children.find(
      c => c instanceof Text && c.cursor === 'pointer'
    )
    if (!t) throw new Error('終了行が見つからない')
    return t as Text
  }

  it('TC-198-RP-01: 終了行は通常時に共有クリック可能スタイル (16px) で eventMode static / cursor pointer', () => {
    const scene = new ReplayScene({ onExit: vi.fn() })
    const exitText = exitTextOf(scene)
    expectClickable(exitText.style, 16)
    expect(exitText.eventMode).toBe('static')
    expect(exitText.cursor).toBe('pointer')
    scene.destroy()
  })

  it('TC-198-RP-02: 終了行の hover で hover スタイルになり、pointerout で戻り、pointertap で onExit が 1 回呼ばれる', () => {
    const onExit = vi.fn()
    const scene = new ReplayScene({ onExit })
    const exitText = exitTextOf(scene)
    exitText.emit('pointerover', {} as FederatedPointerEvent)
    expectClickable(exitText.style, 16, true)
    exitText.emit('pointerout', {} as FederatedPointerEvent)
    expectClickable(exitText.style, 16)
    exitText.emit('pointertap', {} as FederatedPointerEvent)
    expect(onExit).toHaveBeenCalledTimes(1)
    scene.destroy()
  })
})


// ----------------------------------------------------------------------
// 観点 (Issue #203): ReplayScene のローカライズ
// ----------------------------------------------------------------------

interface Replay203Internals {
  stepLabel: Text
  hintText: Text
  exitText: Text
}

const internals203Of = (s: ReplayScene): Replay203Internals =>
  s as unknown as Replay203Internals

describe('ReplayScene のローカライズ (Issue #203)', () => {
  const scenes: ReplayScene[] = []

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
  })

  function makeScene(): ReplayScene {
    const scene = new ReplayScene({ onExit: vi.fn() })
    scenes.push(scene)
    return scene
  }

  it('T203-P-01: 保存済み en ではヒントと終了行が英語になる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const internals = internals203Of(scene)
    expect(internals.hintText.text).toBe('← →: STEP / Esc: BACK TO TITLE')
    expect(internals.exitText.text).toBe('BACK TO TITLE')
  })

  it('T203-P-02: en ではステップラベルが START (0 / 2 MOVES) → MOVE 1 / 2 と進む', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    const internals = internals203Of(scene)
    expect(internals.stepLabel.text).toBe('START (0 / 2 MOVES)')
    scene.stepForward()
    expect(internals.stepLabel.text).toBe('MOVE 1 / 2')
  })

  it('T203-P-03: 言語変更は同じ個体のヒント・終了行・ステップラベルへその場で効き、destroy 後は例外なく文言も変わらない', () => {
    const scene = makeScene()
    scene.setReplay([stateWith(0)], [[stateWith(70)], [stateWith(140)]])
    const internals = internals203Of(scene)
    expect(internals.hintText.text).toBe('← →: ステップ / Esc: タイトルへ')
    expect(internals.exitText.text).toBe('タイトルへ')
    expect(internals.stepLabel.text).toBe('初期局面 (0 / 2 手)')

    setLanguage('en')
    expect(internals.hintText.text).toBe('← →: STEP / Esc: BACK TO TITLE')
    expect(internals.exitText.text).toBe('BACK TO TITLE')
    expect(internals.stepLabel.text).toBe('START (0 / 2 MOVES)')

    setLanguage('ja')
    expect(internals.hintText.text).toBe('← →: ステップ / Esc: タイトルへ')
    expect(internals.exitText.text).toBe('タイトルへ')
    expect(internals.stepLabel.text).toBe('初期局面 (0 / 2 手)')

    // destroy 後は購読解除済み: setLanguage は例外なく、破棄済み
    // シーンの文言も変わらない。
    scene.destroy()
    const hintAfterDestroy = internals.hintText.text
    const exitAfterDestroy = internals.exitText.text
    expect(() => setLanguage('en')).not.toThrow()
    expect(internals.hintText.text).toBe(hintAfterDestroy)
    expect(internals.exitText.text).toBe(exitAfterDestroy)
  })
})
