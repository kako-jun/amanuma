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
  Sprite,
  Text,
  type FederatedPointerEvent,
} from 'pixi.js'
import {
  LANGUAGE_ROW_MAX_DISPLAY_WIDTH_PX,
  LANGUAGE_ROW_PORTRAIT_MAX_DISPLAY_WIDTH_PX,
  OptionsScene,
  SOUND_ROW_MAX_DISPLAY_WIDTH_PX,
} from './OptionsScene'
import {
  CLICKABLE_FILL,
  CLICKABLE_FONT_FAMILY,
  OPERABLE_FONT_SIZE_PX,
} from './clickableStyle'
import {
  BACK_BUTTON_ROW_HEIGHT_PX,
  optionsLayout,
  VIEW_H,
  VIEW_W,
} from './layout'
import type { TextStyle } from 'pixi.js'
import { KeyboardManager } from '../input/KeyboardManager'
import { SoundManager } from '../audio/SoundManager'
import { getLanguage, setLanguage } from '../lib/language'
import { getSettingsHeadingTexture } from '../assets/plates'
import { UI_TEXT_PRIMARY } from '../constants/colors'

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

  // 行の中心 y はシーン自身が使う純粋関数 optionsLayout から引く
  // (Issue #228: レイアウト値の変更は layout.test.ts 側で落ちるよう、
  // ここでは実値を重ねて固定しない)。
  const LAYOUT = optionsLayout(VIEW_W, VIEW_H)

  /** サウンド行 (Issue #224 で右下スタック化)。 */
  const soundRow = (scene: OptionsScene): Text =>
    rowText(scene, LAYOUT.soundRowY)
  /** 言語行 (Issue #224 で最下行)。 */
  const languageRow = (scene: OptionsScene): Text =>
    rowText(scene, LAYOUT.languageRowY)
  /** もどる行 (Issue #224 で左上の独立要素)。 */
  const backRow = (scene: OptionsScene): Text => rowText(scene, LAYOUT.backRowY)

  // --------------------------------------------------------------------
  // DT-1: サウンド切替と表示同期
  // --------------------------------------------------------------------

  it('TC-O-01: サウンド行タップで ON→OFF になり、ラベル・永続化が同期し SFX は鳴らない', () => {
    const sm = new SoundManager()
    const playSpy = vi.spyOn(sm, 'playSfx')
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド：OFF')
    expect(localStorage.getItem('amanuma:muted')).toBe('1')
    // 切替音は鳴らさない (ミュート直後に鳴らしても聞こえないため意図的に無音)。
    expect(playSpy).not.toHaveBeenCalled()
  })

  it('TC-O-02: サウンド行タップで OFF→ON になり、ラベル・永続化が同期する', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
  })

  it('TC-O-03: Enter (confirm) でサウンドが OFF になる', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire('Enter')

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド：OFF')
  })

  it('TC-O-04: Space (confirm) でもサウンドが OFF になる', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire(' ')

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド：OFF')
  })

  it('TC-O-05 / TC-S-01: 外部からの toggleMute (ON→OFF) にラベルが追随する', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    expect(soundRow(scene).text).toBe('サウンド：ON')

    sm.toggleMute()

    expect(soundRow(scene).text).toBe('サウンド：OFF')
  })

  it('TC-O-06 / TC-S-02: 外部からの toggleMute (OFF→ON) にラベルが追随する', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })
    expect(soundRow(scene).text).toBe('サウンド：OFF')

    sm.toggleMute()

    expect(soundRow(scene).text).toBe('サウンド：ON')
  })

  it('TC-O-07: Enter で 2 回切り替えると ON に復帰し、ラベル・永続化も戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })

    fire('Enter')
    fire('Enter')

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
  })

  it('TC-O-08: SoundManager が null でもタップで例外なく、ラベルは ON 固定で永続化されない', () => {
    const { scene } = makeScene({ soundManager: null })

    expect(() =>
      soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    ).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(localStorage.getItem('amanuma:muted')).toBeNull()
  })

  it('TC-O-09: SoundManager 引数省略でも Enter で例外なく、ラベルは ON 固定', () => {
    const { scene } = makeScene({ attach: true })

    expect(() => fire('Enter')).not.toThrow()
    expect(soundRow(scene).text).toBe('サウンド：ON')
  })

  it('TC-O-10: 数字キーは行を直接指す (Issue #183 で改訂) — 1 でサウンド切替、2 で言語切替、3 では何も起きない', () => {
    // Issue #183 以前は 1/2/3 とも未対応だったが、設定行が 2 行に
    // なったためタイトル画面メイン段の流儀で 1 = サウンド行、
    // 2 = 言語行を割り当てた。3 に対応する行は無いため無反応のまま。
    const sm = new SoundManager()
    const { scene, backCalls } = makeScene({ soundManager: sm, attach: true })

    fire('1')
    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド：OFF')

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

    expect(languageRow(scene).text).toBe('言語 / Language：日本語')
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
    expect(languageRow(scene).text).toBe('言語 / Language：日本語')
  })

  it('TC-183-O-05: 外部からの setLanguage にラベルが追随する (onLanguageChange)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(languageRow(scene).text).toBe('言語 / Language：日本語')

    setLanguage('en')

    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-06: 言語切替はサウンド状態に干渉せず、サウンド切替は言語に干渉しない', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })

    languageRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(sm.isMuted()).toBe(false)
    // 言語が en に切り替わったため、サウンド行も英語で描き直される (Issue #203)。
    expect(soundRow(scene).text).toBe('SOUND: ON')

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    expect(soundRow(scene).text).toBe('SOUND: OFF')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(languageRow(scene).text).toBe('言語 / Language: English')
  })

  it('TC-183-O-07: 言語行のタップ判定幅は 640px で、左端を含み右端を含まない', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const area = languageRow(scene).hitArea as Rectangle | undefined
    if (!area) throw new Error('hitArea が未設定')
    expect(area.width).toBe(640)
    // Issue #272: hitArea は右端 (ローカル x=0、= rowsRightX) 起点で
    // 左へ張る。ビュー座標の帯 [rowsRightX−640, rowsRightX] は
    // Issue #224 以来不変。
    expect(area.x).toBe(-640)
    expect(area.contains(-640, 0)).toBe(true)
    expect(area.contains(0, 0)).toBe(false)
    // サウンド行は 350px、もどる行は 220px。
    expect((soundRow(scene).hitArea as Rectangle | undefined)?.width).toBe(350)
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
      expect(languageRow(scene).text).toBe('言語 / Language：日本語')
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
    expectClickable(language.style, OPERABLE_FONT_SIZE_PX, true)
    // 他行のスタイルには漏れない (サウンド行は同じ base のまま、
    // もどる行は Issue #228 でも 20px の別スタイル対のまま)。
    expect(sound.style).toBe(baseStyle)
    expect(back.style).not.toBe(baseStyle)
    expectClickable(back.style, 20)

    language.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
    expect(language.style).toBe(baseStyle)
  })

  it('TC-198-O-01: サウンド行と言語行は共有クリック可能スタイル (OPERABLE_FONT_SIZE_PX) の同一インスタンスを共有し、もどる行だけが 20px の別スタイル対を持ち、各行 text.x は右端 rowsRightX (設定行) / 左上マージン (もどる行) (Issue #198 / #224 / #228 / #272)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const sound = soundRow(scene)
    const language = languageRow(scene)
    const back = backRow(scene)
    expect(sound.style).toBe(language.style)
    expect(back.style).not.toBe(sound.style)
    expectClickable(sound.style, OPERABLE_FONT_SIZE_PX)
    expectClickable(back.style, 20)
    expect(back.style.fontSize).toBe(20)
    // Issue #272: 設定行は右端固定アンカー (anchor.x = 1)、
    // もどる行だけ左端固定 (anchor.x = 0)。
    for (const row of [sound, language]) {
      expect(row.anchor.x).toBe(1)
      expect(row.anchor.y).toBe(0.5)
    }
    expect(back.anchor.x).toBe(0)
    expect(back.anchor.y).toBe(0.5)
    // 設定行 x = 右端 rowsRightX (392)、もどる行 x = 左上マージン −392。
    expect(sound.x).toBe(LAYOUT.rowsRightX)
    expect(sound.x).toBe(392)
    expect(language.x).toBe(LAYOUT.rowsRightX)
    expect(language.x).toBe(392)
    expect(back.x).toBe(LAYOUT.backX)
    expect(back.x).toBe(-392)
  })

  it('TC-183-O-11: 言語行を hover 中に切り替えると、下線が切替後ラベル (English) の幅で描き直される (Issue #183)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const language = languageRow(scene)
    stubLanguageWidth(language)
    const underline = underlineGraphics(scene)

    language.emit('pointerover', {} as FederatedPointerEvent)
    let b = underline.getLocalBounds()
    // Issue #272: 下線は右端 (言語行 x=392) からラベル幅ぶん左へ引く
    // (スタブ幅 220 → 左端 172)。Issue #228: 下線の縦位置は
    // 50px 行のため 中心 +34。
    expect(b.minX).toBeCloseTo(172 - 0.5, 5)
    expect(b.maxX).toBeCloseTo(392 + 0.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(267 + 34, 5)

    language.emit('pointertap', {} as FederatedPointerEvent)

    expect(language.text).toBe('言語 / Language: English')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    // 切替後ラベル (スタブ幅 280) でも右端は 392 のまま、左端だけ動く。
    expect(b.minX).toBeCloseTo(112 - 0.5, 5)
    expect(b.maxX).toBeCloseTo(392 + 0.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(267 + 34, 5)
  })

  it('TC-183-O-12: select2 (2 キー) 単独 — 保存済み en から 2 で ja に戻り、2 回で往復し、1 は言語に触れない (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm, attach: true })
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    fire('2')
    expect(localStorage.getItem('amanuma:lang')).toBe('ja')
    expect(languageRow(scene).text).toBe('言語 / Language：日本語')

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
    expect(languageRow(scene).text).toBe('言語 / Language：日本語')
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
    expect(languageRow(scene).text).toBe('言語 / Language：日本語')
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

    expect(languageRow(scene).text).toBe('言語 / Language：日本語')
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

  /**
   * 見出し (internals 経由で取得する。文言検索には頼らない)。
   *
   * Issue #257 以降、見出しの主経路は専用アセット
   * (settings-heading-en.png、Issue #262 で英語のみ) の Sprite で、テクスチャが無い
   * 場合のみプレーンテキストへフォールバックする (メニュー画像の
   * 流用は廃止)。本ファイルは plates の実モジュールを使い
   * loadPlates を呼ばないため、getSettingsHeadingTexture は
   * null を返し、見出しは常に Text フォールバックになる — その前提と
   * フォールバック側の文言・スタイルをここで固定する。Sprite 主経路
   * (テクスチャ差し替え・言語切替・64px + 幅キャップのスケール) は
   * plates をモックする OptionsScene.assets.test.ts が固定する。
   */
  const headingOf = (scene: OptionsScene): Text =>
    (scene as unknown as { heading: Text }).heading

  it('TC-257-O-01: 本ファイルの環境では設定見出しテクスチャは null で、見出しは Sprite でなく Text フォールバック (fontSize 15・fontWeight 600・letterSpacing 14・fill UI_TEXT_PRIMARY・alpha 0.78・anchor (0.5, 0.5)・x=7) になる (Issue #257)', () => {
    expect(getSettingsHeadingTexture()).toBeNull()
    const { scene } = makeScene({ soundManager: new SoundManager() })
    const heading = headingOf(scene)
    expect(heading).toBeInstanceOf(Text)
    expect(heading).not.toBeInstanceOf(Sprite)
    expect(heading.text).toBe('設定')
    expect(heading.style.fontSize).toBe(15)
    expect(heading.style.fontWeight).toBe('600')
    expect(heading.style.letterSpacing).toBe(14)
    expect(heading.style.fill).toBe(UI_TEXT_PRIMARY)
    expect(heading.alpha).toBe(0.78)
    expect(heading.anchor.x).toBe(0.5)
    expect(heading.anchor.y).toBe(0.5)
    expect(heading.x).toBe(7)
  })

  it('TC-203-O-01: 保存済み en で生成すると見出し・サウンド行・もどる行が英語になり、ミュート時は SOUND: OFF (Issue #203)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(headingOf(scene).text).toBe('SETTINGS')
    expect(soundRow(scene).text).toBe('SOUND: ON')
    expect(backRow(scene).text).toBe('BACK')
    expect(languageRow(scene).text).toBe('言語 / Language: English')

    const muted = makeScene({
      soundManager: new SoundManager({ muted: true }),
    })
    expect(soundRow(muted.scene).text).toBe('SOUND: OFF')
  })

  it('TC-203-O-02: ja で生成した後に外部 setLanguage で見出し (Text フォールバックの文言)・サウンド行・もどる行が切り替わり、ja へ戻る (Issue #203 / #257)', () => {
    const { scene } = makeScene({ soundManager: new SoundManager() })
    expect(headingOf(scene).text).toBe('設定')
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(backRow(scene).text).toBe('もどる')

    setLanguage('en')
    expect(headingOf(scene).text).toBe('SETTINGS')
    expect(soundRow(scene).text).toBe('SOUND: ON')
    expect(backRow(scene).text).toBe('BACK')

    setLanguage('ja')
    expect(headingOf(scene).text).toBe('設定')
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(backRow(scene).text).toBe('もどる')
  })

  it('TC-203-O-03: 先にミュートしてから言語を切り替えると、サウンド行は状態から再導出された SOUND: OFF になる (リセットされない) (Issue #203)', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    sm.toggleMute()
    expect(soundRow(scene).text).toBe('サウンド：OFF')

    setLanguage('en')
    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('SOUND: OFF')
  })

  it('TC-O-11: muted=true の SoundManager で生成すると初期ラベルが「サウンド：OFF」', () => {
    const sm = new SoundManager({ muted: true })
    const { scene } = makeScene({ soundManager: sm })

    expect(soundRow(scene).text).toBe('サウンド：OFF')
  })

  it('BB134-O01: 生成後に toggleMute でミュートした SoundManager でも初期ラベルが「サウンド：OFF」', () => {
    // TC-O-11 はコンストラクタ指定、本ケースは実行時の切替経路
    // (M キー等で生成後にミュートされた状態) から入る場合を固定する。
    const sm = new SoundManager()
    sm.toggleMute()
    const { scene } = makeScene({ soundManager: sm })

    expect(sm.isMuted()).toBe(true)
    expect(soundRow(scene).text).toBe('サウンド：OFF')
  })

  it('TC-O-20: サウンド行の二重タップで偶数回反転し ON に戻る', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })

    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)
    soundRow(scene).emit('pointertap', {} as FederatedPointerEvent)

    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド：ON')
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
    expect(soundRow(scene).text).toBe('サウンド：OFF')
    expect(localStorage.getItem('amanuma:muted')).toBe('1')

    // もう 1 回 (累計 4 回 = 偶数回) で元に戻る。
    fireRepeat('Enter', 1)
    expect(sm.isMuted()).toBe(false)
    expect(soundRow(scene).text).toBe('サウンド：ON')
    expect(localStorage.getItem('amanuma:muted')).toBe('0')
  })

  // --------------------------------------------------------------------
  // 境界値・描画・ライフサイクル
  // --------------------------------------------------------------------

  it('TC-O-16: hitArea の境界は上端を含み下端を含まず、行同士はピッチ = 判定高さで隙間なくタイルする (死域なし、Issue #228)', () => {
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
    const half = LAYOUT.rowHeight / 2

    // サウンド行: 中心 y=207、半高 30 → ローカル y ∈ [-30, 30)。
    expect(soundArea.contains(-1, -half)).toBe(true) // 上端 (全体 y=177) は含む
    expect(soundArea.contains(-1, half - 1)).toBe(true)
    expect(soundArea.contains(-1, half)).toBe(false) // 下端 (全体 y=237) は含まない

    // 死域は無い: 全体 y=237 は言語行の上端そのものである。
    expect(languageArea.contains(-1, 237 - LAYOUT.languageRowY)).toBe(true)
    expect(soundArea.contains(-1, half)).toBe(false)

    // 言語行: 中心 y=267 → 全体 y ∈ [237, 297)。
    expect(languageArea.contains(-1, 237 - LAYOUT.languageRowY)).toBe(true)
    expect(languageArea.contains(-1, 297 - LAYOUT.languageRowY)).toBe(false)

    // もどる行は Issue #224 で左上の独立要素 (中心 y=−294) であり、
    // 設定行とは隣接しない。判定帯は BackButton 例外の 46px
    // (半高 23、Issue #228 レビュー修正) で自身の範囲だけを固定する。
    const backHalf = BACK_BUTTON_ROW_HEIGHT_PX / 2
    expect(backArea.contains(0, -backHalf)).toBe(true) // 上端 (全体 y=−317) は含む
    expect(backArea.contains(0, backHalf)).toBe(false) // 下端 (全体 y=−271) は含まない

    // 横方向も同じ規則: 帯の左端 (ローカル x=−350、Issue #272 で
    // 右端起点) を含み右端 (ローカル x=0 = rowsRightX) を含まない。
    expect(soundArea.contains(-350, 0)).toBe(true)
    expect(soundArea.contains(0, 0)).toBe(false)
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
   * 「サウンド：ON」= 120、「サウンド：OFF」= 150 とし、切替で幅が変わる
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

  it('TC-85-O-18: サウンド行を hover 中にタップで切り替えると、下線が切替後ラベル (サウンド：OFF) の幅で描き直される', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const sound = soundRow(scene)
    stubWidthByLabel(sound)
    const underline = underlineOf(scene)

    sound.emit('pointerover', {} as FederatedPointerEvent)
    // 前提: 下線は右端 (x=392) から ON ラベル幅 120 を左へ (stroke 込み)、
    // 行位置 y=207+34 (Issue #224 / #228 / #272)。
    let b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(271.5, 5)
    expect(b.maxX).toBeCloseTo(392.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(241, 5)

    sound.emit('pointertap', {} as FederatedPointerEvent)

    // ラベルは OFF に変わり、下線は旧幅 (120) でなく OFF ラベル幅 150
    // で描き直され、右端・位置・表示状態は維持される。
    expect(sound.text).toBe('サウンド：OFF')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(241.5, 5)
    expect(b.maxX).toBeCloseTo(392.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(241, 5)
  })

  it('TC-85-O-19: サウンド行を hover 中に外部から toggleMute で切り替えると、下線が切替後ラベル (サウンド：OFF) の幅で描き直される', () => {
    const sm = new SoundManager()
    const { scene } = makeScene({ soundManager: sm })
    const sound = soundRow(scene)
    stubWidthByLabel(sound)
    const underline = underlineOf(scene)

    sound.emit('pointerover', {} as FederatedPointerEvent)
    let b = underline.getLocalBounds()
    expect(b.minX).toBeCloseTo(271.5, 5)
    expect(b.maxX).toBeCloseTo(392.5, 5)

    // M キー等、シーン外からの切替 (onMuteChange 経由の再描画)。
    sm.toggleMute()

    expect(sound.text).toBe('サウンド：OFF')
    b = underline.getLocalBounds()
    expect(underline.alpha).toBeCloseTo(0.85)
    expect(b.minX).toBeCloseTo(241.5, 5)
    expect(b.maxX).toBeCloseTo(392.5, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(241, 5)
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

    expect(soundRow(scene2).text).toBe('サウンド：OFF')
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
      heading: Sprite | Text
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

    // 本ファイルでは見出しは Text フォールバック (TC-257-O-01 の前提)
    // なので、文言「設定」の Text として引ける。Sprite 主経路での
    // 見出し y は OptionsScene.assets.test.ts が固定する。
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

    it('TC-85-O-10: portrait 適用で heading.y=−216、sound 行 centerY=249、language 行 centerY=311、back 行 centerY=−339 (Issue #224、BackButton 例外の中心は 46/2 で決まる: Issue #228 レビュー修正)、設定行 hitArea は height 62・y −31、back 行は BACK_BUTTON_ROW_HEIGHT_PX (46)・y −23、見出し y は optionsLayout().headingY と一致する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      expect(headingText(scene).y).toBe(-216)
      expect(headingText(scene).y).toBe(optionsLayout(420, 740).headingY)
      expect(o.soundRow.centerY).toBe(249)
      expect(o.soundRow.text.y).toBe(249)
      expect(o.languageRow.centerY).toBe(311)
      expect(o.languageRow.text.y).toBe(311)
      expect(o.backRow.centerY).toBe(-339)
      expect(o.backRow.text.y).toBe(-339)
      expect(o.backRow.centerY).toBe(optionsLayout(420, 740).backRowY)
      for (const row of [o.soundRow, o.languageRow]) {
        expect(row.hitArea.height).toBe(62)
        expect(row.hitArea.y).toBe(-31)
      }
      expect(o.backRow.hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
      expect(o.backRow.hitArea.y).toBe(-BACK_BUTTON_ROW_HEIGHT_PX / 2)
    })

    it('TC-85-O-11: landscape→portrait→landscape の往復で全行の位置・hitArea が初期値に完全復帰する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
      const o = internals(scene)
      expect(headingText(scene).y).toBe(-110)
      expect(o.soundRow.centerY).toBe(207)
      expect(o.soundRow.text.y).toBe(207)
      expect(o.languageRow.centerY).toBe(267)
      expect(o.languageRow.text.y).toBe(267)
      expect(o.backRow.centerY).toBe(-294)
      expect(o.backRow.text.y).toBe(-294)
      for (const row of [o.soundRow, o.languageRow]) {
        expect(row.hitArea.height).toBe(60)
        expect(row.hitArea.y).toBe(-30)
      }
      expect(o.backRow.hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
      expect(o.backRow.hitArea.y).toBe(-BACK_BUTTON_ROW_HEIGHT_PX / 2)
    })

    it('TC-85-O-12: sound 行を hover して下線を出した状態で portrait を適用すると、下線が新しい行位置 (249+34) に追随する、あるいは消える', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      const o = internals(scene)
      stubWidth(o.soundRow.text)
      o.soundRow.text.emit('pointerover', {} as FederatedPointerEvent)
      // 前提: 下線は landscape の行位置 (207+34) に出ている。
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(241, 5)

      scene.applyLayout(420, 740)

      // 古い位置 (241) に残留せず、新位置 283 へ追随するか、消えていること。
      const gone = o.underline.alpha === 0
      const followed =
        !gone && Math.abs(underlineLineY(scene) - (249 + 34)) < 0.01
      expect(gone || followed).toBe(true)
    })

    it('TC-85-O-13: portrait 適用後に pointerover すると下線が新位置 (249+34) に出る', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      stubWidth(o.soundRow.text)
      o.soundRow.text.emit('pointerover', {} as FederatedPointerEvent)
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(249 + 34, 5)
    })

    it('TC-85-O-14: portrait 適用後の hitArea 境界 (上端含む／下端含まず／行はタイル状) が portrait 座標でも成立する', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(420, 740)
      const o = internals(scene)
      const soundArea = o.soundRow.text.hitArea
      const languageArea = o.languageRow.text.hitArea
      const backArea = o.backRow.text.hitArea
      if (!soundArea || !languageArea || !backArea) {
        throw new Error('hitArea が未設定')
      }

      // サウンド行: 中心 249、半高 31 → 全体 y ∈ [218, 280)。
      expect(soundArea.contains(-1, -31)).toBe(true) // 上端 (全体 y=218) は含む
      expect(soundArea.contains(-1, 31)).toBe(false) // 下端 (全体 y=280) は含まない
      // 死域は無い (Issue #228): 全体 y=280 は言語行の上端そのもの。
      expect(languageArea.contains(-1, 280 - 311)).toBe(true) // 全体 y=280
      expect(soundArea.contains(-1, 285 - 249)).toBe(false) // 全体 y=285 はサウンド行の外
      expect(languageArea.contains(-1, 285 - 311)).toBe(true) // 全体 y=285 は言語行の内
      // 言語行: 中心 311 → 全体 y ∈ [280, 342)。
      expect(languageArea.contains(-1, 280 - 311)).toBe(true) // 上端 (全体 y=280) は含む
      expect(languageArea.contains(-1, 342 - 311)).toBe(false) // 下端 (全体 y=342) は含まない
      // もどる行は Issue #224 で左上の独立要素 (中心 −339、判定帯は
      // BackButton 例外の 46px) で隣接しない。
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
      expect(internals(scene).soundRow.centerY).toBe(249)
    })

    it('TC-85-O-17: applyLayout はミュート状態・ラベルに干渉しない', () => {
      const sm = new SoundManager({ muted: true })
      const { scene } = makeScene({ soundManager: sm })
      const o = internals(scene)
      expect(o.soundRow.text.text).toBe('サウンド：OFF')
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
      expect(sm.isMuted()).toBe(true)
      expect(o.soundRow.text.text).toBe('サウンド：OFF')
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

    it('TC-99-O-02: 非標準寸法 (800×700) では見出しは上端アンカーで −135、設定行は下端アンカーで 232 / 292、もどる行は左上で −319 へ移り、設定行の hitArea の高さは optionsLayout(800, 700).rowHeight (60)、もどる行は backRowHeight (46) を保つ (Issue #99 / #224 / #228 レビュー修正)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      scene.applyLayout(800, 700)
      const o = internals(scene)
      // layout 層の実値 (TC-99-L-02 で固定) がそのままシーンへ反映される。
      const expected = optionsLayout(800, 700)
      expect(headingText(scene).y).toBe(-135)
      expect(o.soundRow.centerY).toBe(expected.soundRowY)
      expect(o.soundRow.centerY).toBe(232)
      expect(o.soundRow.text.y).toBe(232)
      expect(o.languageRow.centerY).toBe(expected.languageRowY)
      expect(o.languageRow.centerY).toBe(292)
      expect(o.languageRow.text.y).toBe(292)
      expect(o.backRow.centerY).toBe(expected.backRowY)
      expect(o.backRow.centerY).toBe(-319)
      expect(o.backRow.text.y).toBe(-319)
      // 行高 (タップ判定) は寸法によらずレイアウトの行高を保つ。
      for (const row of [o.soundRow, o.languageRow]) {
        expect(row.hitArea.height).toBe(expected.rowHeight)
        expect(row.hitArea.y).toBe(-expected.rowHeight / 2)
      }
      expect(o.backRow.hitArea.height).toBe(expected.backRowHeight)
      expect(o.backRow.hitArea.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
      expect(o.backRow.hitArea.y).toBe(-expected.backRowHeight / 2)
    })

    it('TC-183-O-20: 言語行を hover 中に portrait を適用すると下線が言語行の新位置 (311+23) へ追随し、言語行 hitArea の幅は portrait 404 / landscape 640 (Issue #183 / #224、portrait は Issue #252 で改定)', () => {
      const { scene } = makeScene({ soundManager: new SoundManager() })
      const o = internals(scene)
      stubWidth(o.languageRow.text)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(
        640
      )

      o.languageRow.text.emit('pointerover', {} as FederatedPointerEvent)
      // 前提: 下線は landscape の言語行位置 (267+34) に出ている。
      expect(o.underline.alpha).toBeCloseTo(0.85)
      expect(underlineLineY(scene)).toBeCloseTo(267 + 34, 5)

      scene.applyLayout(420, 740)

      expect(o.languageRow.centerY).toBe(311)
      expect(o.underline.alpha).toBeCloseTo(0.85)
      // Issue #252: portrait の言語行は 34px 例外のため、下線 dy も
      // 比例して +23 (34 × 34/50 の丸め) になる。
      expect(underlineLineY(scene)).toBeCloseTo(311 + 23, 5)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(
        404
      )

      scene.applyLayout(800, 650)
      expect((o.languageRow.text.hitArea as Rectangle | undefined)?.width).toBe(
        640
      )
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
      expect(mid.soundCenterY).toBe(232)
      expect(mid.languageCenterY).toBe(292)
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

  it('P224-O-27: サウンド行・言語行の右端 (rowsRightX L392/P202) は、値の語を全パターン切り替えても動かない (Issue #272 で左端固定から右端固定へ改定)', () => {
    const scene = makeOptScene()
    const ints = oInts(scene)
    const sound = ints.soundRow
    const language = ints.languageRow
    if (!sound || !language) throw new Error('設定行が無い')
    // landscape: サウンド：ON→OFF、言語 ja→en→ja と全パターンを回す。
    expect(sound.text.x).toBe(392)
    expect(language.text.x).toBe(392)
    expect(sound.text.anchor.x).toBe(1)
    expect(language.text.anchor.x).toBe(1)
    const soundLabels = new Set<string>()
    const langLabels = new Set<string>()
    for (let i = 0; i < 2; i++) {
      soundLabels.add(sound.text.text)
      sound.text.emit('pointertap', {} as FederatedPointerEvent)
      expect(sound.text.x).toBe(392)
    }
    for (let i = 0; i < 2; i++) {
      langLabels.add(language.text.text)
      language.text.emit('pointertap', {} as FederatedPointerEvent)
      expect(language.text.x).toBe(392)
    }
    expect(soundLabels.size).toBe(2) // ON / OFF の両語を踏んだ
    expect(langLabels.size).toBe(2) // ja / en の両語を踏んだ
    // portrait: 右端は rowsRightX(202) で決まり直す。判定幅は
    // 従来通り (言語行は Issue #252 の例外で 404)。
    scene.applyLayout(420, 740)
    expect(sound.text.x).toBe(202)
    expect(language.text.x).toBe(202)
    sound.text.emit('pointertap', {} as FederatedPointerEvent)
    expect(sound.text.x).toBe(202)
    language.text.emit('pointertap', {} as FederatedPointerEvent)
    expect(language.text.x).toBe(202)
  })

  // ------------------------------------------------------------------
  // Issue #252: portrait の言語行だけのスコープ例外 (34px + 判定幅
  // 404px)。landscape の言語行と両向きのサウンド行は 50px のまま。
  // ------------------------------------------------------------------

  const shadowOf = (text: Text): { blur: number; alpha: number } | null =>
    text.style.dropShadow as { blur: number; alpha: number } | null

  // hover ハンドラは下線描画で text.width を読むため、jsdom では
  // 計測だけを固定幅へ差し替える (既存の stubWidth と同じ流儀)。
  function stubRowWidth(text: Text, w = 120): void {
    Object.defineProperty(text, 'width', {
      configurable: true,
      get: () => w,
    })
  }

  it('P252-O-01: portrait では言語行だけが例外の 34px (hover 対も 34px、判定幅 404) になり、サウンド行は 50px のまま', () => {
    const scene = makeOptScene()
    const ints = oInts(scene)
    const sound = ints.soundRow
    const language = ints.languageRow
    if (!sound || !language) throw new Error('設定行が無い')
    stubRowWidth(sound.text)
    stubRowWidth(language.text)

    scene.applyLayout(420, 740)
    // 言語行: 34px 例外 (通常時 blur は 34 × 14/128 = 3.71875)。
    expect(language.text.style.fontSize).toBe(34)
    expect(language.text.style.fontSize).not.toBe(OPERABLE_FONT_SIZE_PX)
    expect(shadowOf(language.text)?.blur).toBeCloseTo(34 * (14 / 128), 5)
    expect(shadowOf(language.text)?.alpha).toBe(0.6)
    expect(language.hitArea.width).toBe(404)
    // hover 対も 34px (blur は 2 倍 = 7.4375、alpha 0.95)。
    language.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(language.text.style.fontSize).toBe(34)
    expect(shadowOf(language.text)?.blur).toBeCloseTo(34 * 2 * (14 / 128), 5)
    expect(shadowOf(language.text)?.alpha).toBe(0.95)
    language.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(language.text.style.fontSize).toBe(34)
    expect(shadowOf(language.text)?.blur).toBeCloseTo(34 * (14 / 128), 5)
    expect(shadowOf(language.text)?.alpha).toBe(0.6)
    // サウンド行は portrait でも例外対象外: 50px のまま (hover も)。
    expect(sound.text.style.fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    expect(sound.text.style.fontSize).toBe(50)
    sound.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(sound.text.style.fontSize).toBe(50)
    expect(shadowOf(sound.text)?.blur).toBeCloseTo(50 * 2 * (14 / 128), 5)
    sound.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(sound.text.style.fontSize).toBe(50)
  })

  it('P252-O-02: landscape の言語行は 50px (hover 対も 50px、判定幅 640) で、portrait との往復で 34 / 50 が完全に戻り、hover 中の切替でも hover 対のままサイズが追随する', () => {
    const scene = makeOptScene()
    const ints = oInts(scene)
    const language = ints.languageRow
    if (!language) throw new Error('言語行が無い')
    stubRowWidth(language.text)

    // 構築直後 (landscape 既定) は 50px。
    expect(language.text.style.fontSize).toBe(50)
    expect(language.hitArea.width).toBe(640)
    language.text.emit('pointerover', {} as FederatedPointerEvent)
    expect(language.text.style.fontSize).toBe(50)
    expect(shadowOf(language.text)?.alpha).toBe(0.95)

    // hover したまま portrait へ: hover 対のまま 34px 例外へ。
    scene.applyLayout(420, 740)
    expect(language.text.style.fontSize).toBe(34)
    expect(shadowOf(language.text)?.alpha).toBe(0.95)
    expect(shadowOf(language.text)?.blur).toBeCloseTo(34 * 2 * (14 / 128), 5)
    expect(language.hitArea.width).toBe(404)
    language.text.emit('pointerout', {} as FederatedPointerEvent)
    expect(language.text.style.fontSize).toBe(34)

    // landscape へ戻すと 50px / 640 へ完全復帰し、再び portrait で 34。
    scene.applyLayout(800, 650)
    expect(language.text.style.fontSize).toBe(50)
    expect(shadowOf(language.text)?.blur).toBeCloseTo(50 * (14 / 128), 5)
    expect(language.hitArea.width).toBe(640)
    scene.applyLayout(420, 740)
    expect(language.text.style.fontSize).toBe(34)
    expect(language.hitArea.width).toBe(404)
  })
})

describe('OptionsScene 設定行の判定幅 = max(下限, 実測最大表示幅) (Issue #340)', () => {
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
  }
  interface OptInternals {
    soundRow: RowT | null
    languageRow: RowT | null
    backRow: RowT | null
  }
  const oInts = (s: OptionsScene): OptInternals => s as unknown as OptInternals

  it('QA340-O01: サウンド行の判定は両向き・ON/OFF・JA/EN の全状態で 350 (全状態走査)', () => {
    const scene = makeOptScene()
    const sound = oInts(scene).soundRow
    if (!sound) throw new Error('サウンド行が無い')
    const expect350 = (label: string): void => {
      expect(sound.hitArea.width, label).toBe(350)
      expect(sound.hitArea.x, label).toBe(-350)
    }
    for (const [mode, w, h] of [
      ['landscape', 800, 650],
      ['portrait', 420, 740],
    ] as const) {
      scene.applyLayout(w, h)
      expect350(`${mode}/初期`)
      for (const lang of ['ja', 'en'] as const) {
        setLanguage(lang)
        expect350(`${mode}/${lang}/ON`)
        // ON → OFF → ON と切り替えても判定は不変。
        sound.text.emit('pointertap', {} as FederatedPointerEvent)
        expect350(`${mode}/${lang}/OFF`)
        sound.text.emit('pointertap', {} as FederatedPointerEvent)
        expect350(`${mode}/${lang}/ON(復帰)`)
      }
    }
  })

  it('QA340-O02: 言語行の判定は landscape 640 / portrait 404 で、向き往復でも完全復帰する (走査ピン)', () => {
    const scene = makeOptScene()
    const language = oInts(scene).languageRow
    if (!language) throw new Error('言語行が無い')
    const expectHit = (width: number, label: string): void => {
      expect(language.hitArea.width, label).toBe(width)
      expect(language.hitArea.x, label).toBe(-width)
    }
    // TC-183-O-20 / P252-O-02 と重なる部分はあるが、QA340 群として
    // 「判定 = max(下限, 実測最大表示幅)」の言語行の向き別下限
    // (landscape 640 / portrait 404) を明示的に固定する。
    // 実測定数 (589.7 / 401.0) がどちらも下限未満のため、
    // 現行では判定は向き別の下限そのものになる (QA340-O05 参照)。
    for (const lang of ['ja', 'en'] as const) {
      setLanguage(lang)
      scene.applyLayout(800, 650)
      expectHit(640, `${lang}/landscape`)
      scene.applyLayout(420, 740)
      expectHit(404, `${lang}/portrait`)
      // 向き往復を繰り返しても完全復帰する (片方向へのラチェットなし)。
      scene.applyLayout(800, 650)
      expectHit(640, `${lang}/landscape(復帰)`)
      scene.applyLayout(420, 740)
      expectHit(404, `${lang}/portrait(再)`)
      scene.applyLayout(800, 650)
      expectHit(640, `${lang}/landscape(再復帰)`)
    }
  })

  it('QA340-O03: 生成→言語切替→サウンド切替→向き切替→destroy で console.error / warn が増えない (TC-C-01 拡張)', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const scene = makeOptScene()
      const sound = oInts(scene).soundRow
      if (!sound) throw new Error('サウンド行が無い')
      setLanguage('en')
      sound.text.emit('pointertap', {} as FederatedPointerEvent)
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
      setLanguage('ja')
      scene.destroy()
      expect(errSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('QA340-O05: 実測最大表示幅の定数値そのものをピンする (値の誤り・rowHitWidthPx 呼び出し削除の変異を落とす)', () => {
    // 定数が未 export だった間は、定数を誤値にする変異も
    // rowHitWidthPx 呼び出しを消す変異も、判定が下限のまま変わらない
    // ため全テストを通過しうる状態だった (レビュー指摘 S4)。
    // export された定数の値を直接固定し、あわせて「現行では
    // 判定 = 下限」という仕様の前提条件 (全定数が下限未満) も固定する。
    // 将来フォント変更で実測が下限を超えたら本ピンが落ち、
    // max() 側 (下限の見直し) を促す。
    expect(SOUND_ROW_MAX_DISPLAY_WIDTH_PX).toBe(347.0)
    expect(LANGUAGE_ROW_MAX_DISPLAY_WIDTH_PX).toBe(589.7)
    expect(LANGUAGE_ROW_PORTRAIT_MAX_DISPLAY_WIDTH_PX).toBe(401.0)
    expect(SOUND_ROW_MAX_DISPLAY_WIDTH_PX).toBeLessThan(350)
    expect(LANGUAGE_ROW_MAX_DISPLAY_WIDTH_PX).toBeLessThan(640)
    expect(LANGUAGE_ROW_PORTRAIT_MAX_DISPLAY_WIDTH_PX).toBeLessThan(404)
  })
})
