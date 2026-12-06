/**
 * OptionsScene のユニットテスト (Issue #85)。
 *
 * jsdom + KeyboardEvent / Text への emit で、サウンド切替と表示同期、
 * 永続化、画面遷移 (もどる)、入力の購読解除を検証する。
 * 既存テストには pointertap を発火させるものが無かったため、対象の
 * Text オブジェクトへ直接 emit する方式をここで確立する
 * (pixi の型付けで emit にはイベント引数が必須だが、対象ハンドラは
 * 引数を使わないため空オブジェクトを渡す)。
 *
 * 境界値 (TC-O-16) はインストール済み pixi.js の Rectangle.contains の
 * 仕様 (左上端を含む / 右下端を含まない: `x >= rect.x && x < rect.x+width`)
 * に基づいて期待値を固定している。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Graphics, Text, type FederatedPointerEvent } from 'pixi.js'
import { OptionsScene } from './OptionsScene'
import { KeyboardManager } from '../input/KeyboardManager'
import { SoundManager } from '../audio/SoundManager'

// SoundManager.playSfx が `new Audio(...)` を作るため、jsdom の
// HTMLAudioElement.play (未実装) を避ける最小モック (SoundManager.test.ts と同じ流儀)。
let originalAudio: typeof Audio

function setupAudioMock(): void {
  originalAudio = globalThis.Audio
  class MockAudio {
    src: string
    loop = false
    volume = 1.0
    paused = true
    play: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    addEventListener: ReturnType<typeof vi.fn>
    constructor(src?: string) {
      this.src = src ?? ''
      this.play = vi.fn(() => {
        this.paused = false
        return Promise.resolve()
      })
      this.pause = vi.fn(() => {
        this.paused = true
      })
      this.addEventListener = vi.fn()
    }
  }
  globalThis.Audio = MockAudio as unknown as typeof Audio
}

function restoreAudioMock(): void {
  globalThis.Audio = originalAudio
}

describe('OptionsScene', () => {
  let keyboard: KeyboardManager
  const scenes: OptionsScene[] = []
  const unsubs: (() => void)[] = []

  beforeEach(() => {
    setupAudioMock()
    localStorage.clear()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    restoreAudioMock()
  })

  function makeScene(
    opts: {
      soundManager?: SoundManager | null
      attach?: boolean
    } = {}
  ): { scene: OptionsScene; backCalls: () => number } {
    let count = 0
    const scene = new OptionsScene({
      onBack: () => {
        count++
      },
      // soundManager キー自体を渡さないケース (引数省略) も再現できるよう分岐する。
      ...('soundManager' in opts ? { soundManager: opts.soundManager } : {}),
    })
    scenes.push(scene)
    if (opts.attach) unsubs.push(scene.attachInputs(keyboard))
    return { scene, backCalls: () => count }
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  function rowText(scene: OptionsScene, y: number): Text {
    const t = scene.children.find(c => c instanceof Text && c.y === y)
    if (!t) throw new Error(`y=${y} の行テキストが見つからない`)
    return t as Text
  }

  /** サウンド行 (中心 y=0)。 */
  const soundRow = (scene: OptionsScene): Text => rowText(scene, 0)
  /** もどる行 (中心 y=64)。 */
  const backRow = (scene: OptionsScene): Text => rowText(scene, 64)

  // --------------------------------------------------------------------
  // DT-1: サウンド切替と表示同期
  // --------------------------------------------------------------------

  it('TC-O-01: サウンド行タップで ON→OFF になり、ラベル・永続化が同期し SFX は鳴らない', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')
    expect(localStorage.getItem('amanuma_muted')).toBe('1')
    // 切替音は鳴らさない (ミュート直後に鳴らしても聞こえないため意図的に無音)。
    expect(playSpy).not.toHaveBeenCalled()
  })

  it('TC-O-02: サウンド行タップで OFF→ON になり、ラベル・永続化が同期する', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma_muted')).toBe('0')
  })

  it('TC-O-03: Enter (confirm) でサウンドが OFF になる', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire('Enter')

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('TC-O-04: Space (confirm) でもサウンドが OFF になる', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire(' ')

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('TC-O-05 / TC-S-01: 外部からの toggleMute (ON→OFF) にラベルが追随する', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    expect(soundRow(scene).text).toBe('サウンド ON')

    sm.toggleMute()

    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('TC-O-06 / TC-S-02: 外部からの toggleMute (OFF→ON) にラベルが追随する', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })
    expect(soundRow(scene).text).toBe('サウンド OFF')

    sm.toggleMute()

    expect(soundRow(scene).text).toBe('サウンド ON')
  })

  it('TC-O-07: Enter で 2 回切り替えると ON に復帰し、ラベル・永続化も戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire('Enter')
    fire('Enter')

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma_muted')).toBe('0')
  })

  it('TC-O-08: SoundManager が null でもタップで例外なく、ラベルは ON 固定で永続化されない', () => {
    const { scene } = makeScene({ soundManager: null })

    expect(() =>
      soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    ).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma_muted')).toBeNull()
  })

  it('TC-O-09: SoundManager 引数省略でも Enter で例外なく、ラベルは ON 固定', () => {
    const { scene } = makeScene({ attach: true })

    expect(() => fire('Enter')).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド ON')
  })

  it('TC-O-10: 未対応コマンド (1/2/3 キー) では切替も戻りも起きない', () => {
    const sm = new SoundManager()
    const { scene, backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('1')
    fire('2')
    fire('3')

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(backCalls()).toBe(0)
  })

  it('TC-O-11: muted=true の SoundManager で生成すると初期ラベルが「サウンド OFF」', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('TC-O-20: サウンド行の二重タップで偶数回反転し ON に戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma_muted')).toBe('0')
  })

  // --------------------------------------------------------------------
  // DT-2: 画面遷移と入力
  // --------------------------------------------------------------------

  it('TC-O-12: 「もどる」行タップで onBack が 1 回呼ばれ、ミュートは不変で ui-select が鳴る', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { scene, backCalls } = makeScene({ soundManager: sm })

    backRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(backCalls()).toBe(1)
    expect(sm.isMuted()).toBe(false)
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(playSpy).toHaveBeenCalledWith('ui-select')
  })

  it('TC-O-13: Esc (cancel) で onBack が 1 回呼ばれる', () => {
    const sm = new SoundManager()
    const { backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('Escape')

    expect(backCalls()).toBe(1)
    expect(sm.isMuted()).toBe(false)
  })

  it('TC-O-14: Enter では onBack は呼ばれずサウンド切替のみ起きる', () => {
    const sm = new SoundManager()
    const { backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('Enter')

    expect(backCalls()).toBe(0)
    expect(sm.isMuted()).toBe(true)
  })

  it('TC-O-15: unsubscribe 後は Esc・Enter に無反応になる', () => {
    const sm = new SoundManager()
    let count = 0
    const scene = new OptionsScene({
      onBack: () => {
        count++
      },
      soundManager: sm,
    })
    scenes.push(scene)
    const unsub = scene.attachInputs(keyboard)

    unsub()
    fire('Escape')
    fire('Enter')

    expect(count).toBe(0)
    expect(sm.isMuted()).toBe(false)
  })

  // --------------------------------------------------------------------
  // 境界値・描画・ライフサイクル
  // --------------------------------------------------------------------

  it('TC-O-16: hitArea の境界は上端を含み下端を含まず、サウンド行と「もどる」行の間に死域がある', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const sound = soundRow(scene)
    const back = backRow(scene)
    const soundArea = sound.hitArea
    const backArea = back.hitArea
    if (!soundArea || !backArea) throw new Error('hitArea が未設定')

    // サウンド行: 中心 y=0、半高 23 → ローカル y ∈ [-23, 23)。
    expect(soundArea.contains(0, -23)).toBe(true) // 上端 (全体 y=-23) は含む
    expect(soundArea.contains(0, 22)).toBe(true)
    expect(soundArea.contains(0, 23)).toBe(false) // 下端 (全体 y=23) は含まない

    // 死域: 全体 y=23..40 はどちらの行にも属さない。
    expect(backArea.contains(0, 23 - 64)).toBe(false) // 全体 y=23
    expect(soundArea.contains(0, 40)).toBe(false) // 全体 y=40
    expect(backArea.contains(0, 40 - 64)).toBe(false) // 全体 y=40

    // もどる行: 中心 y=64、半高 23 → 全体 y ∈ [41, 87)。
    expect(backArea.contains(0, 41 - 64)).toBe(true) // 上端 (全体 y=41) は含む
    expect(backArea.contains(0, 87 - 64)).toBe(false) // 下端 (全体 y=87) は含まない

    // 横方向も同じ規則: 左端 (-110) を含み右端 (110) を含まない。
    expect(soundArea.contains(-110, 0)).toBe(true)
    expect(soundArea.contains(110, 0)).toBe(false)
  })

  it('TC-O-17: hover で下線が表示され pointerout で消え、行を跨いでも残留しない', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const underline = scene.children.find(c => c instanceof Graphics)
    if (!underline) throw new Error('下線 Graphics が見つからない')
    const sound = soundRow(scene)
    const back = backRow(scene)
    const baseStyle = sound.style
    // jsdom には canvas 実装が無く Text.width の実測が例外になるため、
    // hover ハンドラが参照する width だけを固定値で差し替える
    // (実ブラウザでは canvas が存在し実測できる。環境制約の回避)。
    for (const t of [sound, back]) {
      Object.defineProperty(t, 'width', { configurable: true, get: () => 120 })
    }

    expect(underline.alpha).toBe(0)

    sound.emit('pointerover', {} as FederatedPointerEvent)
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(sound.style).not.toBe(baseStyle) // hover スタイルへ切替

    sound.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
    expect(sound.style).toBe(baseStyle)

    // 別行へ移っても下線はその行の hover にだけ追随し、前行に残らない。
    back.emit('pointerover', {} as FederatedPointerEvent)
    expect(underline.alpha).toBeCloseTo(0.85)
    back.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
  })

  it('TC-O-18: 環境テクスチャが null の環境でも生成が落ちない', () => {
    // テスト環境では plates のテクスチャは未生成 (getEnvTexture() === null)。
    let scene: OptionsScene | undefined
    expect(() => {
      scene = new OptionsScene({
        onBack: () => {},
        soundManager: new SoundManager(),
      })
    }).not.toThrow()
    if (scene) scenes.push(scene)
    expect(scene?.children.length).toBeGreaterThanOrEqual(3)
  })

  it('TC-O-19: destroy 後に SoundManager を切り替えても例外なく、ラベル再描画も走らない', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const sound = soundRow(scene)
    // destroy で Text.text 自体は null 化されるため、購読解除の検証は
    // 「text への代入 (refreshSoundLabel) が destroy 後に走らないこと」で見る。
    let assignments = 0
    let current = sound.text
    Object.defineProperty(sound, 'text', {
      configurable: true,
      get: () => current,
      set: (v: string) => {
        assignments++
        current = v
      },
    })

    scene.destroy()
    const afterDestroy = assignments
    expect(() => sm.toggleMute()).not.toThrow()
    // 購読解除済みなので、外部切替で破棄済みシーンの再描画は走らない。
    expect(assignments).toBe(afterDestroy)
  })

  // --------------------------------------------------------------------
  // SoundManager 連携 (永続化)
  // --------------------------------------------------------------------

  it('TC-S-04: OFF にして SoundManager を作り直し loadPersisted すると、新しい設定画面の初期ラベルが OFF', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(localStorage.getItem('amanuma_muted')).toBe('1')

    const sm2 = new SoundManager()
    sm2.loadPersisted()
    const { scene: scene2 } = makeScene({ soundManager: sm2 })

    expect(soundRow(scene2).text).toBe('サウンド OFF')
  })

  describe('TC-S-06: localStorage 値の同値分割 (loadPersisted)', () => {
    it("'1' → ミュート (OFF)", () => {
      localStorage.setItem('amanuma_muted', '1')
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(true)
    })

    it("'0' → ミュート解除 (ON)", () => {
      localStorage.setItem('amanuma_muted', '0')
      const sm = new SoundManager({ muted: true })
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it("'2' → 初期値のまま (ON)", () => {
      localStorage.setItem('amanuma_muted', '2')
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it("'' (空文字) → 初期値のまま (ON)", () => {
      localStorage.setItem('amanuma_muted', '')
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it('キー無し → 初期値のまま (ON)', () => {
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })
  })

  // --------------------------------------------------------------------
  // console 汚染
  // --------------------------------------------------------------------

  it('TC-C-01: 生成→切替→destroy の一連で console.error / warn が増えない', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const sm = new SoundManager()
      const { scene } = makeScene({ soundManager: sm })
      soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
      soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
      scene.destroy()
      expect(errSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })
})
