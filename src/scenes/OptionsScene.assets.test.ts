/**
 * OptionsScene の見出し画像 (実テクスチャ) 経路のテスト (Issue #257)。
 *
 * 通常の OptionsScene.test.ts はテクスチャ未読み込み (全て null) の
 * jsdom 環境で Text フォールバックと従来動作を固定する (TC-257-O-01)。
 * ここでは plates モジュールをモックし、言語ごとに別個体のセンチネル
 * テクスチャを返すことで、「テクスチャがある場合」の主経路
 * (Sprite 見出し / 言語切替での差し替え / ResultScene と同じ
 * 表示高さ 64px + 幅キャップ landscape 720 / portrait 380 のスケール)
 * を固定する (ResultScene.assets.test.ts と同じ流儀)。
 *
 * モックは importOriginal の spread が必須: layout.ts 等が plates から
 * 定数を import するため、丸ごと差し替えると壊れる
 * (ResultScene.assets.test.ts / TitleScene.assets.test.ts と同じ流儀)。
 *
 * センチネルの寸法はコミット済み PNG の実寸に揃えてある:
 * settings-heading-ja 628×368 / settings-heading-en 1368×308。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Sprite, Text, Texture, TextureSource } from 'pixi.js'

type Lang = 'ja' | 'en'

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  /** センチネル本体 (モック factory が生成して格納する)。 */
  tex: null as Record<Lang, Texture> | null,
  /** この言語だけ getter が null を返す。 */
  nullFor: null as Lang | null,
  /** 言語 → 差し替えテクスチャ (寸法系テスト用)。 */
  custom: new Map<Lang, Texture>(),
  /** getter の呼び出し記録 (言語)。 */
  calls: [] as string[],
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  const tex: Record<Lang, Texture> = {
    ja: mk(628, 368),
    en: mk(1368, 308),
  }
  h.tex = tex
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    getSettingsHeadingTexture: (lang: Lang) => {
      h.calls.push(lang)
      if (h.nullFor === lang) return null
      return h.custom.get(lang) ?? tex[lang]
    },
  }
})

import { OptionsScene } from './OptionsScene'
import { SoundManager } from '../audio/SoundManager'
import { setLanguage } from '../lib/language'
import { optionsLayout } from './layout'

// SoundManager.playSfx が `new Audio(...)` を作るため、jsdom の
// HTMLAudioElement.play (未実装) を避ける最小モック
// (OptionsScene.test.ts と同じ流儀)。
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

interface Internals {
  heading: Sprite | Text
}
const internals = (s: OptionsScene): Internals => s as unknown as Internals

/** 全子孫 Text の文言を集める。 */
function collectTextStrings(root: unknown): string[] {
  const out: string[] = []
  const walk = (obj: unknown): void => {
    const o = obj as { text?: unknown; children?: unknown[] }
    if (typeof o.text === 'string') out.push(o.text)
    for (const c of o.children ?? []) walk(c)
  }
  walk(root)
  return out
}

describe('OptionsScene (モック済み設定見出し画像, Issue #257)', () => {
  const scenes: OptionsScene[] = []

  beforeEach(() => {
    setupAudioMock()
    localStorage.clear()
    h.nullFor = null
    h.custom.clear()
    h.calls = []
  })

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    localStorage.clear()
    setLanguage('ja')
    globalThis.Audio = originalAudio
  })

  function makeScene(): OptionsScene {
    const scene = new OptionsScene({
      onBack: () => {},
      soundManager: new SoundManager(),
    })
    scenes.push(scene)
    return scene
  }

  function headingSprite(s: OptionsScene): Sprite {
    const heading = internals(s).heading
    expect(heading).toBeInstanceOf(Sprite)
    return heading as Sprite
  }

  it('T257-S01: 見出しは Sprite で、テクスチャは ja センチネル、getter 呼び出しは構築時の 1 回、anchor (0.5, 0.5) / x=0 / y=optionsLayout の headingY、非インタラクティブで、子孫 Text に見出し文言は無い', () => {
    const scene = makeScene()
    const heading = headingSprite(scene)
    expect(heading.texture).toBe(h.tex!.ja)
    expect(h.calls).toEqual(['ja'])
    expect(heading.anchor.x).toBe(0.5)
    expect(heading.anchor.y).toBe(0.5)
    expect(heading.x).toBe(0)
    expect(heading.y).toBe(optionsLayout(800, 650).headingY)
    expect(heading.y).toBe(-110)
    expect(heading.eventMode).toBe('passive')
    expect(heading.listenerCount('pointertap')).toBe(0)
    const texts = collectTextStrings(scene)
    expect(texts.length).toBeGreaterThan(0)
    expect(texts).not.toContain('設定')
    expect(texts).not.toContain('SETTINGS')
  })

  it('T257-S02: 保存済み en で生成すると en センチネルが選ばれる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    expect(headingSprite(scene).texture).toBe(h.tex!.en)
    expect(h.calls).toEqual(['en'])
  })

  it('T257-S03: 外部 setLanguage で見出しテクスチャが言語のセンチネルへ切り替わり、スケールも引き直され、ja へ戻る', () => {
    const scene = makeScene()
    const heading = headingSprite(scene)
    expect(heading.scale.x).toBeCloseTo(64 / 368, 12)

    setLanguage('en')
    expect(heading.texture).toBe(h.tex!.en)
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(h.calls).toEqual(['ja', 'en'])

    setLanguage('ja')
    expect(heading.texture).toBe(h.tex!.ja)
    expect(heading.scale.x).toBeCloseTo(64 / 368, 12)
    expect(h.calls).toEqual(['ja', 'en', 'ja'])
  })

  it('T257-F01: ja テクスチャだけ null の場合は Text フォールバック (設定) になり、言語を en に切り替えても Sprite 化せず文言だけ SETTINGS へ切り替わる現行仕様', () => {
    h.nullFor = 'ja'
    const scene = makeScene()
    const heading = internals(scene).heading
    expect(heading).toBeInstanceOf(Text)
    expect(heading).not.toBeInstanceOf(Sprite)
    expect((heading as Text).text).toBe('設定')

    setLanguage('en')
    const after = internals(scene).heading
    expect(after).toBeInstanceOf(Text)
    expect((after as Text).text).toBe('SETTINGS')
  })

  it('T257-F02: Sprite 経路で切替先言語のテクスチャが null の場合は、現在のテクスチャを保持したまま Sprite のままでいる (tex ?? 現在値)', () => {
    h.nullFor = 'en'
    const scene = makeScene()
    const heading = headingSprite(scene)

    setLanguage('en')
    expect(internals(scene).heading).toBeInstanceOf(Sprite)
    expect(heading.texture).toBe(h.tex!.ja)
    expect(heading.scale.x).toBeCloseTo(64 / 368, 12)
    expect(h.calls).toEqual(['ja', 'en'])
  })

  it('T257-L01: ja センチネル (628×368) は両モードとも scale = 64/368 で表示高さ 64、幅は上限未満、portrait で y は optionsLayout の headingY (−216)', () => {
    const scene = makeScene()
    const heading = headingSprite(scene)
    const tex = h.tex!.ja
    // landscape (構築時): min(64/368, 720/628) = 64/368。
    expect(heading.scale.x).toBeCloseTo(64 / 368, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(tex.height * heading.scale.y).toBeCloseTo(64, 10)
    expect(tex.width * heading.scale.x).toBeLessThan(720)
    // portrait: min(64/368, 380/628) でも 64/368 が小さいため不変。
    scene.applyLayout(420, 740)
    expect(heading.scale.x).toBeCloseTo(64 / 368, 12)
    expect(tex.height * heading.scale.y).toBeCloseTo(64, 10)
    expect(tex.width * heading.scale.x).toBeLessThan(380)
    expect(heading.y).toBe(optionsLayout(420, 740).headingY)
    expect(heading.y).toBe(-216)
  })

  it('T257-L02: en センチネル (1368×308) は scale = 64/308 で表示高さ 64、表示幅 ≈284.2 は landscape 上限 720 未満', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const scene = makeScene()
    const heading = headingSprite(scene)
    const tex = h.tex!.en
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(tex.height * heading.scale.y).toBeCloseTo(64, 10)
    expect(tex.width * heading.scale.x).toBeCloseTo((1368 * 64) / 308, 8)
    expect(tex.width * heading.scale.x).toBeLessThan(720)
  })

  it('T257-L03: 合成センチネル 3000×100 では幅キャップが効く (landscape 720/3000、portrait 380/3000) ため表示高さは 64 未満になる', () => {
    h.custom.set(
      'ja',
      new Texture({
        source: new TextureSource({ width: 3000, height: 100 }),
      })
    )
    const scene = makeScene()
    const heading = headingSprite(scene)
    // landscape: min(64/100, 720/3000) = 720/3000。
    expect(heading.scale.x).toBeCloseTo(720 / 3000, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(3000 * heading.scale.x).toBeCloseTo(720, 8)
    expect(100 * heading.scale.y).toBeLessThan(64)
    // portrait: min(64/100, 380/3000) = 380/3000。
    scene.applyLayout(420, 740)
    expect(heading.scale.x).toBeCloseTo(380 / 3000, 12)
    expect(3000 * heading.scale.x).toBeCloseTo(380, 8)
    expect(100 * heading.scale.y).toBeLessThan(64)
  })

  it('T257-L04: portrait→landscape 往復と同モード連続適用は冪等で、scale / y / 子数がちょうど戻る', () => {
    const scene = makeScene()
    const heading = headingSprite(scene)
    const landscapeState = {
      scaleX: heading.scale.x,
      scaleY: heading.scale.y,
      y: heading.y,
      childCount: scene.children.length,
    }
    scene.applyLayout(420, 740)
    expect(heading.y).toBe(-216)
    scene.applyLayout(420, 740)
    expect(heading.y).toBe(-216)
    scene.applyLayout(800, 650)
    expect(heading.scale.x).toBe(landscapeState.scaleX)
    expect(heading.scale.y).toBe(landscapeState.scaleY)
    expect(heading.y).toBe(landscapeState.y)
    expect(scene.children.length).toBe(landscapeState.childCount)
  })

  it('T257-L05: 0 サイズテクスチャへ差し替えても applyLayout は例外を投げず、scale は据え置きで NaN / Infinity も出ない', () => {
    const scene = makeScene()
    const heading = headingSprite(scene)
    const before = heading.scale.x
    expect(before).toBeCloseTo(64 / 368, 12)
    // 0 サイズは構築経由では再現できないため、ResultScene.assets.test.ts
    // (T208-L07) と同じく texture セッター経由で差し替える。
    heading.texture = { width: 0, height: 0 } as unknown as Texture
    expect(() => {
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
    }).not.toThrow()
    expect(heading.scale.x).toBe(before)
    expect(heading.scale.y).toBe(before)
    expect(Number.isFinite(heading.scale.x)).toBe(true)
    expect(Number.isFinite(heading.scale.y)).toBe(true)
  })
})
