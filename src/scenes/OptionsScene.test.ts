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
import {
  Graphics,
  Rectangle,
  Text,
  type FederatedPointerEvent,
} from 'pixi.js'
import { OptionsScene } from './OptionsScene'
import { CLICKABLE_FILL, CLICKABLE_FONT_FAMILY } from './clickableStyle'
import type { TextStyle } from 'pixi.js'
import { KeyboardManager } from '../input/KeyboardManager'
import { SoundManager } from '../audio/SoundManager'
import { getLanguage, setLanguage } from '../lib/language'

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

  /** 長押しのオートリピートを模した keydown (repeat: true) を times 回発火する。 */
  function fireRepeat(key: string, times: number): void {
    for (let i = 0; i < times; i++) {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key,
          repeat: true,
          bubbles: true,
          cancelable: true,
        })
      )
    }
  }

  function rowText(scene: OptionsScene, y: number): Text {
    const t = scene.children.find(c => c instanceof Text && c.y === y)
    if (!t) throw new Error(`y=${y} の行テキストが見つからない`)
    return t as Text
  }

  /** サウンド行 (中心 y=210、Issue #224 で右下スタック化)。 */
  const soundRow = (scene: OptionsScene): Text => rowText(scene, 210)
  /** 言語行 (中心 y=274、Issue #224 で最下行)。 */
  const languageRow = (scene: OptionsScene): Text => rowText(scene, 274)
  /** もどる行 (中心 y=−294、Issue #224 で左上の独立要素)。 */
  const backRow = (scene: OptionsScene): Text => rowText(scene, -294)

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
    expect(localStorage.getItem('amanuma:muted')).toBe('1')
    // 切替音は鳴らさない (ミュート直後に鳴らしても聞こえないため意図的に無音)。
    expect(playSpy).not.toHaveBeenCalled()
  })

  it('TC-O-02: サウンド行タップで OFF→ON になり、ラベル・永続化が同期する', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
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
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
  })

  it('TC-O-08: SoundManager が null でもタップで例外なく、ラベルは ON 固定で永続化されない', () => {
    const { scene } = makeScene({ soundManager: null })

    expect(() =>
      soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    ).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma:muted')).toBeNull()
  })

  it('TC-O-09: SoundManager 引数省略でも Enter で例外なく、ラベルは ON 固定', () => {
    const { scene } = makeScene({ attach: true })

    expect(() => fire('Enter')).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド ON')
  })

  it('TC-O-10: 数字キーは行を直接指す (Issue #183 で改訂) — 1 でサウンド切替、2 で言語切替、3 では何も起きない', () => {
    // Issue #183 以前は 1/2/3 とも未対応だったが、設定行が 2 行に
    // なったためタイトル画面メイン段の流儀で 1 = サウンド行、
    // 2 = 言語行を割り当てた。3 に対応する行は無いため無反応のまま。
    const sm = new SoundManager()
    const { scene, backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('1')
    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')

    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    fire('3')
    expect(sm.isMuted()).toBe(true)
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(backCalls()).toBe(0)
  })

  // --------------------------------------------------------------------
  // DT-1b: 言語切替と表示同期 (Issue #183)
  // --------------------------------------------------------------------

  it('TC-183-O-01: 言語行の初期ラベルは日英併記で現在の選択 (既定 ja) を示す', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })

    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
  })

  it('TC-183-O-02: 保存済み言語 en で生成すると初期ラベルが English になる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene({ soundManager: new SoundManager() })

    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-03: 言語行タップで ja→en に切り替わり、ラベルと永続化が同期する', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-04: 言語行タップで en→ja に戻り、ラベルと永続化が同期する', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene({ soundManager: new SoundManager() })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(localStorage.getItem('amanuma:lang')).toBe('ja')
    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
  })

  it('TC-183-O-05: 外部からの setLanguage にラベルが追随する (onLanguageChange)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')

    setLanguage('en')

    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-06: 言語切替はサウンド状態に干渉せず、サウンド切替は言語に干渉しない', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(sm.isMuted()).toBe(false)
    // 言語が en に切り替わったため、サウンド行も英語で描き直される (Issue #203)。
    expect(soundRow(scene).text).toBe('SOUND ON')

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(soundRow(scene).text).toBe('SOUND OFF')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-07: 言語行のタップ判定幅は 400px で、左端を含み右端を含まない', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const area = languageRow(scene).hitArea as Rectangle | undefined
    if (!area) throw new Error('hitArea が未設定')
    expect(area.width).toBe(400)
    // Issue #224: hitArea はバンド左端 (ローカル x=0) 起点。
    expect(area.contains(0, 0)).toBe(true)
    expect(area.contains(400, 0)).toBe(false)
    // サウンド行・もどる行の幅は従来の 220px のまま。
    expect((soundRow(scene).hitArea as Rectangle | undefined)?.width).toBe(220)
    expect((backRow(scene).hitArea as Rectangle | undefined)?.width).toBe(220)
  })

  it('TC-183-O-08: destroy 後の外部 setLanguage でも例外なく、ラベル再描画も走らない', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const lang = languageRow(scene)
    let assignments = 0
    let current = lang.text
    Object.defineProperty(lang, 'text', {
      configurable: true,
      get: () => current,
      set: (v: string) => {
        assignments++
        current = v
      },
    })

    scene.destroy()
    const afterDestroy = assignments
    expect(() => setLanguage('en')).not.toThrow()
    // 購読解除済みなので、外部切替で破棄済みシーンの再描画は走らない。
    expect(assignments).toBe(afterDestroy)
  })

  it('TC-183-O-09: localStorage が例外を投げる環境では言語行タップ後も表示は日本語のまま (Issue #183)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    try {
      // setLanguage は保存失敗を握りつぶして通知するが、表示側は
      // getLanguage() で読み直すため既定 'ja' のままになる
      // (language.ts の doc コメント通りの現行挙動)。
      expect(() =>
        languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)
      ).not.toThrow()
      expect(getLanguage()).toBe('ja')
      expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
    } finally {
      vi.restoreAllMocks()
    }
  })

  /** 言語ラベル依存の Text.width スタブ (日本語ラベル = 220、English ラベル = 280)。 */
  function stubLanguageWidth(text: Text): void {
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => (text.text.includes('English') ? 280 : 220),
    })
  }

  function underlineGraphics(scene: OptionsScene): Graphics {
    const g = scene.children.find(c => c instanceof Graphics)
    if (!g) throw new Error('下線 Graphics が見つからない')
    return g as Graphics
  }

  it('TC-183-O-10: 言語行の hover で下線と hover スタイルが出て、他行へ漏れず、pointerout で消える (Issue #183)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const language = languageRow(scene)
    const sound = soundRow(scene)
    const back = backRow(scene)
    stubLanguageWidth(language)
    const underline = underlineGraphics(scene)
    const baseStyle = language.style

    expect(underline.alpha).toBe(0)
    language.emit('pointerover', {} as FederatedPointerEvent)
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(language.style).not.toBe(baseStyle)
    expectClickable(language.style, 20, true)
    // 他行のスタイルには漏れない。
    expect(sound.style).toBe(baseStyle)
    expect(back.style).toBe(baseStyle)

    language.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
    expect(language.style).toBe(baseStyle)
  })

  it('TC-198-O-01: 全 3 行は共有クリック可能スタイル (20px) の同一インスタンスを共有し、各行 text.x はバンド左端 (Issue #198 / #224)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const sound = soundRow(scene)
    const language = languageRow(scene)
    const back = backRow(scene)
    expect(sound.style).toBe(language.style)
    expect(language.style).toBe(back.style)
    expect(sound.style).toBe(back.style)
    expectClickable(sound.style, 20)
    // Issue #224: サウンド行 x = 右端 392 − 幅 220、言語行 x = 392 − 400、
    // もどる行 x = 左上マージン −392 (いずれもバンド左端)。
    expect(sound.x).toBe(172)
    expect(language.x).toBe(-8)
    expect(back.x).toBe(-392)
  })

  it('TC-183-O-11: 言語行を hover 中に切り替えると、下線が切替後ラベル (English) の幅で描き直される (Issue #183)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const language = languageRow(scene)
    stubLanguageWidth(language)
    const underline = underlineGraphics(scene)

    language.emit('pointerover', {} as FederatedPointerEvent)
    let b = underline.getLocalBounds()
    // Issue #224: 下線はバンド左端 (言語行 x=−8) からラベル幅ぶん引く。
    expect(b.minX).toBeCloseTo(-8.5, 5)
    expect(b.maxX).toBeCloseTo(-8 + 221 - 0.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(274 + 17, 5)

    language.emit('pointertap', {} as FederatedPointerEvent)

    expect(language.text).toBe('言語 / Language: English')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(-8.5, 5)
    expect(b.maxX).toBeCloseTo(-8 + 281 - 0.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(274 + 17, 5)
  })

  it('TC-183-O-12: select2 (2 キー) 単独 — 保存済み en から 2 で ja に戻り、2 回で往復し、1 は言語に触れない (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('ja')
    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')

    // もう 1 回で元の en に戻る (往復)。
    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    // select1 (1 キー) はサウンド切替専用で、言語キーには触れない。
    fire('1')
    expect(sm.isMuted()).toBe(true)
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
  })

  it('TC-183-O-13: select1 / select2 は attachInputs の unsubscribe 後は無反応 (Issue #183)', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const unsub = scene.attachInputs(keyboard)

    unsub()
    fire('1')
    fire('2')

    expect(sm.isMuted()).toBe(false)
    expect(localStorage.getItem('amanuma:lang')).toBeNull()
    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
  })

  it('TC-183-O-14: select2 の keydown リピートは素通しされ、リピート回数分だけ言語が反転する現行仕様 (Issue #183)', () => {
    const { scene } = makeScene({
      soundManager: new SoundManager(),
      attach: true,
    })

    // confirm と同じく select2 もリピート抑止の対象外 (抑止は
    // drop / hardDrop のみ、Issue #129) のため、3 回のリピートで
    // ja → en → ja → en と 3 回反転する。
    fireRepeat('2', 3)
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    fireRepeat('2', 1)
    expect(localStorage.getItem('amanuma:lang')).toBe('ja')
    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
  })

  it('TC-183-O-15: 言語切替 (タップ・キーとも) は無音で、onBack も呼ばれない (Issue #183)', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { scene, backCalls } = makeScene({ soundManager: sm, attach: true })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('ja')

    // 設定変更そのものは無音 (サウンド行と同じ流儀) で、遷移もしない。
    expect(playSpy).not.toHaveBeenCalled()
    expect(backCalls()).toBe(0)
  })

  it('TC-183-O-16: 2 つの設定画面が生きている状態で一方を destroy すると、残った方だけが setLanguage に追随し、二重 destroy も例外なし (Issue #183)', () => {
    const first = makeScene({ soundManager: new SoundManager() })
    const second = makeScene({ soundManager: new SoundManager() })

    first.scene.destroy()
    expect(() => first.scene.destroy()).not.toThrow()

    expect(() => setLanguage('en')).not.toThrow()
    expect(languageRow(second.scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-17: 不正な保存値で生成すると言語行は日本語ラベルになる (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'fr')
    const { scene } = makeScene({ soundManager: new SoundManager() })

    expect(languageRow(scene).text).toBe('言語 / Language: 日本語')
  })

  it('TC-183-O-18: 言語を切り替えた後にもどる行タップで onBack が 1 回だけ呼ばれ、ui-select が鳴り、言語は保持されミュートは不変 (Issue #183)', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { scene, backCalls } = makeScene({ soundManager: sm })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    playSpy.mockClear()

    backRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(backCalls()).toBe(1)
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(playSpy).toHaveBeenCalledWith('ui-select')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')
    expect(sm.isMuted()).toBe(false)
  })

  it('TC-183-O-19: 言語をキーで切り替えた後の Esc でも onBack は 1 回だけ、言語は保持される (Issue #183)', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    playSpy.mockClear()

    fire('Escape')

    expect(backCalls()).toBe(1)
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(playSpy).toHaveBeenCalledWith('ui-select')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(sm.isMuted()).toBe(false)
  })

  // --------------------------------------------------------------------
  // DT-1c: 全行のローカライズ (Issue #203)
  // --------------------------------------------------------------------

  /** 見出し Text (internals 経由で取得する。文言検索には頼らない)。 */
  const headingOf = (scene: OptionsScene): Text =>
    (scene as unknown as { heading: Text }).heading

  it('TC-203-O-01: 保存済み en で生成すると見出し・サウンド行・もどる行が英語になり、ミュート時は SOUND OFF (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(headingOf(scene).text).toBe('SETTINGS')
    expect(soundRow(scene).text).toBe('SOUND ON')
    expect(backRow(scene).text).toBe('BACK')
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    const muted = makeScene({
      soundManager: new SoundManager({ muted: true }),
    })
    expect(soundRow(muted.scene).text).toBe('SOUND OFF')
  })

  it('TC-203-O-02: ja で生成した後に外部 setLanguage で見出し・サウンド行・もどる行が切り替わり、ja へ戻る (Issue #203)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(headingOf(scene).text).toBe('設定')
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(backRow(scene).text).toBe('もどる')

    setLanguage('en')
    expect(headingOf(scene).text).toBe('SETTINGS')
    expect(soundRow(scene).text).toBe('SOUND ON')
    expect(backRow(scene).text).toBe('BACK')

    setLanguage('ja')
    expect(headingOf(scene).text).toBe('設定')
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(backRow(scene).text).toBe('もどる')
  })

  it('TC-203-O-03: 先にミュートしてから言語を切り替えると、サウンド行は状態から再導出された SOUND OFF になる (リセットされない) (Issue #203)', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    sm.toggleMute()
    expect(soundRow(scene).text).toBe('サウンド OFF')

    setLanguage('en')
    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('SOUND OFF')
  })

  it('TC-O-11: muted=true の SoundManager で生成すると初期ラベルが「サウンド OFF」', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('BB134-O01: 生成後に toggleMute でミュートした SoundManager でも初期ラベルが「サウンド OFF」', () => {
    // TC-O-11 はコンストラクタ指定、本ケースは実行時の切替経路
    // (M キー等で生成後にミュートされた状態) から入る場合を固定する。
    const sm = new SoundManager()
    sm.toggleMute()
    const { scene } = makeScene({ soundManager: sm })

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')
  })

  it('TC-O-20: サウンド行の二重タップで偶数回反転し ON に戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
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

  it('TC-85-O-20: confirm の keydown リピートは素通しされる現行仕様 — リピート回数分だけミュートが反転し、奇数回で反転したまま・偶数回で元に戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    // KeyboardManager は confirm についてはリピートを抑止しないため
    // (drop / hardDrop のリピートは Issue #129 で抑止)、長押しで confirm が
    // 3 回発火すればミュートも 3 回反転する (奇数回 = 反転したまま)。
    fireRepeat('Enter', 3)
    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド OFF')
    expect(localStorage.getItem('amanuma:muted')).toBe('1')

    // もう 1 回 (累計 4 回 = 偶数回) で元に戻る。
    fireRepeat('Enter', 1)
    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
  })

  // --------------------------------------------------------------------
  // 境界値・描画・ライフサイクル
  // --------------------------------------------------------------------

  it('TC-O-16: hitArea の境界は上端を含み下端を含まず、行同士の間に死域がある', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const sound = soundRow(scene)
    const language = languageRow(scene)
    const back = backRow(scene)
    const soundArea = sound.hitArea
    const languageArea = language.hitArea
    const backArea = back.hitArea
    if (!soundArea || !languageArea || !backArea) {
      throw new Error('hitArea が未設定')
    }

    // サウンド行: 中心 y=210、半高 23 → ローカル y ∈ [-23, 23)。
    expect(soundArea.contains(0, -23)).toBe(true) // 上端 (全体 y=187) は含む
    expect(soundArea.contains(0, 22)).toBe(true)
    expect(soundArea.contains(0, 23)).toBe(false) // 下端 (全体 y=233) は含まない

    // 死域: 全体 y=233..250 はどちらの行にも属さない。
    expect(languageArea.contains(0, 233 - 274)).toBe(false) // 全体 y=233
    expect(soundArea.contains(0, 40)).toBe(false) // 全体 y=250
    expect(languageArea.contains(0, 250 - 274)).toBe(false) // 全体 y=250

    // 言語行: 中心 y=274、半高 23 → 全体 y ∈ [251, 297)。
    expect(languageArea.contains(0, 251 - 274)).toBe(true) // 上端 (全体 y=251) は含む
    expect(languageArea.contains(0, 297 - 274)).toBe(false) // 下端 (全体 y=297) は含まない

    // もどる行は Issue #224 で左上の独立要素 (中心 y=−294) であり、
    // 設定行とは隣接しない。自身の範囲だけを固定する。
    expect(backArea.contains(0, -23)).toBe(true) // 上端 (全体 y=−317) は含む
    expect(backArea.contains(0, 23)).toBe(false) // 下端 (全体 y=−271) は含まない

    // 横方向も同じ規則: バンド左端 (ローカル x=0) を含み右端 (220) を含まない。
    expect(soundArea.contains(0, 0)).toBe(true)
    expect(soundArea.contains(220, 0)).toBe(false)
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

  /**
   * ラベル依存の Text.width スタブ (jsdom では canvas 計測が例外になるため)。
   * 「サウンド ON」= 120、「サウンド OFF」= 150 とし、切替で幅が変わる
   * 状況を再現する。下線の bounds は線幅 1 の stroke 分だけ両側に
   * 0.5 ずつ広がる (中心・幅の観測は TC-85-O-12 と同じ getLocalBounds)。
   */
  function stubWidthByLabel(text: Text): void {
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => (text.text.includes('OFF') ? 150 : 120),
    })
  }

  function underlineOf(scene: OptionsScene): Graphics {
    const g = scene.children.find(c => c instanceof Graphics)
    if (!g) throw new Error('下線 Graphics が見つからない')
    return g as Graphics
  }

  it('TC-85-O-18: サウンド行を hover 中にタップで切り替えると、下線が切替後ラベル (サウンド OFF) の幅で描き直される', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const sound = soundRow(scene)
    stubWidthByLabel(sound)
    const underline = underlineOf(scene)

    sound.emit('pointerover', {} as FederatedPointerEvent)
    // 前提: 下線はバンド左端 (x=172) から ON ラベル幅 120 (stroke 込み)、
    // 行位置 y=210+17 (Issue #224)。
    let b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(171.5, 5)
    expect(b.maxX).toBeCloseTo(292.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(227, 5)

    sound.emit('pointertap', {} as FederatedPointerEvent)

    // ラベルは OFF に変わり、下線は旧幅 (120) でなく OFF ラベル幅 150
    // で描き直され、位置・表示状態は維持される。
    expect(sound.text).toBe('サウンド OFF')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(171.5, 5)
    expect(b.maxX).toBeCloseTo(322.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(227, 5)
  })

  it('TC-85-O-19: サウンド行を hover 中に外部から toggleMute で切り替えると、下線が切替後ラベル (サウンド OFF) の幅で描き直される', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const sound = soundRow(scene)
    stubWidthByLabel(sound)
    const underline = underlineOf(scene)

    sound.emit('pointerover', {} as FederatedPointerEvent)
    let b = underline.getLocalBounds()
    expect(b.minX).toBeCloseTo(171.5, 5)
    expect(b.maxX).toBeCloseTo(292.5, 5)

    // M キー等、シーン外からの切替 (onMuteChange 経由の再描画)。
    sm.toggleMute()

    expect(sound.text).toBe('サウンド OFF')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(171.5, 5)
    expect(b.maxX).toBeCloseTo(322.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(227, 5)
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
    expect(localStorage.getItem('amanuma:muted')).toBe('1')

    const sm2 = new SoundManager()
    sm2.loadPersisted()
    const { scene: scene2 } = makeScene({ soundManager: sm2 })

    expect(soundRow(scene2).text).toBe('サウンド OFF')
  })

  describe('TC-S-06: localStorage 値の同値分割 (loadPersisted)', () => {
    it("'1' → ミュート (OFF)", () => {
      localStorage.setItem('amanuma:muted', '1')
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(true)
    })

    it("'0' → ミュート解除 (ON)", () => {
      localStorage.setItem('amanuma:muted', '0')
      const sm = new SoundManager({ muted: true })
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it("'2' → 初期値のまま (ON)", () => {
      localStorage.setItem('amanuma:muted', '2')
      const sm = new SoundManager()
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it("'' (空文字) → 初期値のまま (ON)", () => {
      localStorage.setItem('amanuma:muted', '')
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

  // --------------------------------------------------------------------
  // applyLayout: タイトル／設定画面の縦持ち対応 (Issue #85 追加スコープ)
  //
  // 配置の実値は layout.ts の optionsLayout が決める (layout.test.ts で
  // 固定)。ここではシーン側の反映・往復・冪等性と、hover 下線の追随を守る。
  // --------------------------------------------------------------------

  describe('applyLayout (Issue #85)', () => {
    interface OptInternals {
      heading: Text
      soundRow: {
        text: Text
        centerY: number
        hitArea: { y: number; height: number }
      }
      languageRow: {
        text: Text
        centerY: number
        hitArea: { y: number; height: number }
      }
      backRow: {
        text: Text
        centerY: number
        hitArea: { y: number; height: number }
      }
      underline: Graphics
      envSprite: unknown
    }
    const internals = (s: OptionsScene): OptInternals =>
      s as unknown as OptInternals

    function headingText(scene: OptionsScene): Text {
      const t = scene.children.find(c => c instanceof Text && c.text === '設定')
      if (!t) throw new Error('見出し「設定」が見つからない')
      return t as Text
    }

    /** Text.width は jsdom では canvas 計測が例外になるため固定値で差し替える。 */
    function stubWidth(text: Text, w = 120): void {
      Object.defineProperty(text, 'width', {
        configurable: true,
        get: () => w,
      })
    }

    /** 下線 Graphics に描かれた線の y (線幅 1 のため bounds 中心)。 */
    function underlineLineY(scene: OptionsScene): number {
      const b = internals(scene).underline.getLocalBounds()
      return (b.minY + b.maxY) / 2
    }

    it('TC-85-O-10: portrait 適用で heading.y=−216、sound 行 centerY=239、language 行 centerY=319、back 行 centerY=−339 (Issue #224)、全行 hitArea は height 46・y −23', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      expect(headingText(scene).y).toBe(-216)
      expect(o.soundRow.centerY).toBe(239)
      expect(o.soundRow.text.y).toBe(239)
      expect(o.languageRow.centerY).toBe(319)
      expect(o.languageRow.text.y).toBe(319)
      expect(o.backRow.centerY).toBe(-339)
      expect(o.backRow.text.y).toBe(-339)
      for (const row of [o.soundRow, o.languageRow, o.backRow]) {
        expect(row.hitArea.height).toBe(46)
        expect(row.hitArea.y).toBe(-23)
      }
    })

    it('TC-85-O-11: landscape→portrait→landscape の往復で全行の位置・hitArea が初期値に完全復帰する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
      const o = internals(scene)
      expect(headingText(scene).y).toBe(-110)
      expect(o.soundRow.centerY).toBe(210)
      expect(o.soundRow.text.y).toBe(210)
      expect(o.languageRow.centerY).toBe(274)
      expect(o.languageRow.text.y).toBe(274)
      expect(o.backRow.centerY).toBe(-294)
      expect(o.backRow.text.y).toBe(-294)
      for (const row of [o.soundRow, o.languageRow, o.backRow]) {
        expect(row.hitArea.height).toBe(46)
        expect(row.hitArea.y).toBe(-23)
      }
    })

    it('TC-85-O-12: sound 行を hover して下線を出した状態で portrait を適用すると、下線が新しい行位置 (239+17) に追随する、あるいは消える', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      const o = internals(scene)
      stubWidth(o.soundRow.text)
      o.soundRow.text.emit('pointerover', {} as FederatedPointerEvent)
      // 前提: 下線は landscape の行位置 (210+17) に出ている。
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(227, 5)

      scene.applyLayout(420, 740)

      // 古い位置 (227) に残留せず、新位置 256 へ追随するか、消えていること。
      const gone = o.underline.alpha === 0
      const followed =
        !gone && Math.abs(underlineLineY(scene) - (239 + 17)) < 0.01
      expect(gone || followed).toBe(true)
    })

    it('TC-85-O-13: portrait 適用後に pointerover すると下線が新位置 (239+17) に出る', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      stubWidth(o.soundRow.text)
      o.soundRow.text.emit('pointerover', {} as FederatedPointerEvent)
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(239 + 17, 5)
    })

    it('TC-85-O-14: portrait 適用後の hitArea 境界 (上端含む／下端含まず／行間死域) が portrait 座標でも成立する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      const soundArea = o.soundRow.text.hitArea
      const languageArea = o.languageRow.text.hitArea
      const backArea = o.backRow.text.hitArea
      if (!soundArea || !languageArea || !backArea) {
        throw new Error('hitArea が未設定')
      }

      // サウンド行: 中心 239、半高 23 → 全体 y ∈ [216, 262)。
      expect(soundArea.contains(0, -23)).toBe(true) // 上端 (全体 y=216) は含む
      expect(soundArea.contains(0, 23)).toBe(false) // 下端 (全体 y=262) は含まない
      // 死域: 全体 y ∈ [262, 296) はどちらの行にも属さない。
      expect(languageArea.contains(0, 262 - 319)).toBe(false) // 全体 y=262
      expect(soundArea.contains(0, 285 - 239)).toBe(false) // 全体 y=285
      expect(languageArea.contains(0, 285 - 319)).toBe(false) // 全体 y=285
      // 言語行: 中心 319 → 全体 y ∈ [296, 342)。
      expect(languageArea.contains(0, 296 - 319)).toBe(true) // 上端 (全体 y=296) は含む
      expect(languageArea.contains(0, 342 - 319)).toBe(false) // 下端 (全体 y=342) は含まない
      // もどる行は Issue #224 で左上の独立要素 (中心 −339) で隣接しない。
      expect(backArea.contains(0, -23)).toBe(true) // 上端 (全体 y=−362) は含む
      expect(backArea.contains(0, 23)).toBe(false) // 下端 (全体 y=−316) は含まない
    })

    it('TC-85-O-15: applyLayout(420, 740) の連続適用は冪等で、再描画が累積しない', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      const snapshot = {
        headingY: headingText(scene).y,
        soundCenterY: o.soundRow.centerY,
        languageCenterY: o.languageRow.centerY,
        backCenterY: o.backRow.centerY,
        childCount: scene.children.length,
        // grade はテスト環境では env テクスチャ null のため生成されない。
        // そのため再描画の累積は、Graphics の命令数が増えないことで見る。
        underlineInstructions: (
          o.underline as unknown as { context: { instructions: unknown[] } }
        ).context.instructions.length,
      }
      scene.applyLayout(420, 740)
      expect(headingText(scene).y).toBe(snapshot.headingY)
      expect(o.soundRow.centerY).toBe(snapshot.soundCenterY)
      expect(o.languageRow.centerY).toBe(snapshot.languageCenterY)
      expect(o.backRow.centerY).toBe(snapshot.backCenterY)
      expect(scene.children.length).toBe(snapshot.childCount)
      expect(
        (o.underline as unknown as { context: { instructions: unknown[] } })
          .context.instructions.length
      ).toBe(snapshot.underlineInstructions)
    })

    it('TC-85-O-16: env テクスチャ null 環境で applyLayout(420, 740) が例外なく完了する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      // テスト環境では plates のテクスチャは未生成 (前提条件の明示)。
      expect(internals(scene).envSprite).toBeNull()
      expect(() => scene.applyLayout(420, 740)).not.toThrow()
      expect(internals(scene).soundRow.centerY).toBe(239)
    })

    it('TC-85-O-17: applyLayout はミュート状態・ラベルに干渉しない', () => {
      const sm = new SoundManager({ muted: true })
      const { scene } = makeScene({ soundManager: sm })
      const o = internals(scene)
      expect(o.soundRow.text.text).toBe('サウンド OFF')
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
      expect(sm.isMuted()).toBe(true)
      expect(o.soundRow.text.text).toBe('サウンド OFF')
    })

    it('TC-99-O-01: envSprite の cover スケールは適用寸法に追従する — 420×740 で max(420/200, 740/100)=7.4、800×700 で max(800/200, 700/100)=7 (Issue #99)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      // TC-85-X-02 と同じ手法: envSprite へ寸法を持つスタブを差し込む。
      const applied: number[] = []
      const fakeEnv = {
        texture: { width: 200, height: 100 },
        scale: {
          set: (s: number) => {
            applied.push(s)
          },
        },
      }
      ;(scene as unknown as { envSprite: unknown }).envSprite = fakeEnv
      scene.applyLayout(420, 740)
      expect(applied[applied.length - 1]).toBeCloseTo(
        Math.max(420 / 200, 740 / 100),
        10
      )
      expect(applied[applied.length - 1]).toBeCloseTo(7.4, 10)
      scene.applyLayout(800, 700)
      expect(applied[applied.length - 1]).toBeCloseTo(
        Math.max(800 / 200, 700 / 100),
        10
      )
      expect(applied[applied.length - 1]).toBeCloseTo(7, 10)
    })

    it('TC-99-O-02: 非標準寸法 (800×700) では見出しは上端アンカーで −135、設定行は下端アンカーで 235 / 299、もどる行は左上で −319 へ移り、hitArea の高さ 46 は不変 (Issue #99 / #224)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(800, 700)
      const o = internals(scene)
      // layout 層の実値 (TC-99-L-02 で固定) がそのままシーンへ反映される。
      expect(headingText(scene).y).toBe(-135)
      expect(o.soundRow.centerY).toBe(235)
      expect(o.soundRow.text.y).toBe(235)
      expect(o.languageRow.centerY).toBe(299)
      expect(o.languageRow.text.y).toBe(299)
      expect(o.backRow.centerY).toBe(-319)
      expect(o.backRow.text.y).toBe(-319)
      // 行高 (タップ判定) は寸法によらず 46 を保つ。
      for (const row of [o.soundRow, o.languageRow, o.backRow]) {
        expect(row.hitArea.height).toBe(46)
        expect(row.hitArea.y).toBe(-23)
      }
    })

    it('TC-183-O-20: 言語行を hover 中に portrait を適用すると下線が言語行の新位置 (319+17) へ追随し、言語行 hitArea の幅 400 は両向きで不変 (Issue #183 / #224)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      const o = internals(scene)
      stubWidth(o.languageRow.text)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(400)

      o.languageRow.text.emit('pointerover', {} as FederatedPointerEvent)
      // 前提: 下線は landscape の言語行位置 (274+17) に出ている。
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(274 + 17, 5)

      scene.applyLayout(420, 740)

      expect(o.languageRow.centerY).toBe(319)
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(319 + 17, 5)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(400)

      scene.applyLayout(800, 650)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(400)
    })

    it('TC-99-O-03: 800×650 → 800×700 → 800×650 の往復で見出し・全行・hitArea が完全復帰し、800×700 の二重適用は冪等 (Issue #99)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      const o = internals(scene)
      const snap = () => ({
        headingY: headingText(scene).y,
        soundCenterY: o.soundRow.centerY,
        soundTextY: o.soundRow.text.y,
        languageCenterY: o.languageRow.centerY,
        languageTextY: o.languageRow.text.y,
        backCenterY: o.backRow.centerY,
        backTextY: o.backRow.text.y,
        hitYs: [
          o.soundRow.hitArea.y,
          o.languageRow.hitArea.y,
          o.backRow.hitArea.y,
        ],
        hitHeights: [
          o.soundRow.hitArea.height,
          o.languageRow.hitArea.height,
          o.backRow.hitArea.height,
        ],
        childCount: scene.children.length,
      })
      const initial = snap()
      expect(initial.headingY).toBe(-110)

      scene.applyLayout(800, 700)
      const mid = snap()
      expect(mid.headingY).toBe(-135)
      expect(mid.soundCenterY).toBe(235)
      expect(mid.languageCenterY).toBe(299)
      expect(mid.backCenterY).toBe(-319)
      scene.applyLayout(800, 700) // 二重適用は冪等
      expect(snap()).toEqual(mid)

      scene.applyLayout(800, 650)
      expect(snap()).toEqual(initial)
    })
  })
})

describe('OptionsScene 右下配置の追加観点 (Issue #224)', () => {
  const scenes: OptionsScene[] = []

  beforeEach(() => {
    setupAudioMock()
    localStorage.clear()
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
    setLanguage('ja')
    restoreAudioMock()
  })

  function makeOptScene(): OptionsScene {
    const scene = new OptionsScene({
      onBack: () => undefined,
      soundManager: new SoundManager(),
    })
    scenes.push(scene)
    return scene
  }

  interface RowT {
    text: Text
    hitArea: Rectangle
    hitWidth: number
    centerY: number
  }
  interface OptInternals {
    soundRow: RowT | null
    languageRow: RowT | null
    backRow: RowT | null
  }
  const oInts = (s: OptionsScene): OptInternals => s as unknown as OptInternals

  it('P224-O-26: 設定 もどる のヒット幅は 220 を明示 pin する (タイトル側 110 との差は既存の行バンド幅として意図的に維持)', () => {
    const scene = makeOptScene()
    const back = oInts(scene).backRow
    if (!back) throw new Error('もどる行が無い')
    expect(back.hitWidth).toBe(220)
    expect(back.hitArea.width).toBe(220)
    expect(back.hitArea.x).toBe(0)
    expect(back.text.x).toBe(-392) // 左上マージン基準の左端
    expect(back.hitArea.contains(219, 0)).toBe(true)
    expect(back.hitArea.contains(220, 0)).toBe(false)
    // portrait でも幅は変わらない。
    scene.applyLayout(420, 740)
    expect(back.hitArea.width).toBe(220)
    expect(back.text.x).toBe(-202)
  })

  it('P224-O-27: サウンド行バンド左端 L172/P−18・言語行 L−8/P−198 は、値の語を全パターン切り替えても動かない', () => {
    const scene = makeOptScene()
    const ints = oInts(scene)
    const sound = ints.soundRow
    const language = ints.languageRow
    if (!sound || !language) throw new Error('設定行が無い')
    // landscape: サウンド ON→OFF、言語 ja→en→ja と全パターンを回す。
    expect(sound.text.x).toBe(172)
    expect(language.text.x).toBe(-8)
    const soundLabels = new Set<string>()
    const langLabels = new Set<string>()
    for (let i = 0; i < 2; i++) {
      soundLabels.add(sound.text.text)
      sound.text.emit('pointertap', {} as FederatedPointerEvent)
      expect(sound.text.x).toBe(172)
    }
    for (let i = 0; i < 2; i++) {
      langLabels.add(language.text.text)
      language.text.emit('pointertap', {} as FederatedPointerEvent)
      expect(language.text.x).toBe(-8)
    }
    expect(soundLabels.size).toBe(2) // ON / OFF の両語を踏んだ
    expect(langLabels.size).toBe(2) // ja / en の両語を踏んだ
    // portrait: バンド左端は rowsRightX(202) − 行幅 で決まり直す。
    scene.applyLayout(420, 740)
    expect(sound.text.x).toBe(-18)
    expect(language.text.x).toBe(-198)
    sound.text.emit('pointertap', {} as FederatedPointerEvent)
    expect(sound.text.x).toBe(-18)
    language.text.emit('pointertap', {} as FederatedPointerEvent)
    expect(language.text.x).toBe(-198)
  })
})
