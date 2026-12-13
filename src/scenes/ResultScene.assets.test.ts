/**
 * ResultScene の見出し画像 (実テクスチャ) 経路のテスト (Issue #208)。
 *
 * 通常の ResultScene.test.ts はテクスチャ未読み込み (全て null) の
 * jsdom 環境で Text フォールバックと従来動作を固定する。ここでは
 * plates モジュールをモックし、言語 × 見出し種別ごとに別個体の
 * センチネルテクスチャを返すことで、「テクスチャがある場合」の
 * 配線 (Sprite 見出し / スケーリング / 非インタラクティブ性) を固定する。
 *
 * モックは importOriginal の spread が必須: layout.ts 等が plates から
 * 定数を import するため、丸ごと差し替えると壊れる
 * (TitleScene.assets.test.ts と同じ流儀)。
 *
 * センチネルの寸法はコミット済み PNG の実寸 (T208-P05 で固定) に
 * 揃えてある: ja gameover 1908×368 / ja cleared 988×348 /
 * ja win・lose 1648×368 / en gameover 1588×308 / en cleared 1028×308 /
 * en win 1228×308 / en lose 1368×308。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Sprite,
  Text,
  Texture,
  TextureSource,
  type FederatedPointerEvent,
} from 'pixi.js'

type HeadingKind = 'gameover' | 'cleared' | 'win' | 'lose'
type Lang = 'ja' | 'en'
type HeadingTexMap = Record<Lang, Record<HeadingKind, Texture>>

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  /** センチネル本体 (モック factory が生成して格納する)。 */
  tex: null as HeadingTexMap | null,
  /** この `${lang}:${kind}` キーだけ getter が null を返す (T208-F02)。 */
  nullFor: null as string | null,
  /** `${lang}:${kind}` → 差し替えテクスチャ (寸法系テスト用)。 */
  custom: new Map<string, Texture>(),
  /** getter の呼び出し記録 (`${lang}:${kind}`)。 */
  calls: [] as string[],
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  const tex: HeadingTexMap = {
    ja: {
      gameover: mk(1908, 368),
      cleared: mk(988, 348),
      win: mk(1648, 368),
      lose: mk(1648, 368),
    },
    en: {
      gameover: mk(1588, 308),
      cleared: mk(1028, 308),
      win: mk(1228, 308),
      lose: mk(1368, 308),
    },
  }
  h.tex = tex
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    getResultHeadingTexture: (lang: Lang, kind: HeadingKind) => {
      const key = `${lang}:${kind}`
      h.calls.push(key)
      if (h.nullFor === key) return null
      return h.custom.get(key) ?? tex[lang][kind]
    },
  }
})

import {
  HEADLINE_DISPLAY_HEIGHT_PX,
  RESULT_INPUT_GRACE_MS,
  ResultScene,
  type ResultKind,
} from './ResultScene'
import { KeyboardManager } from '../input/KeyboardManager'
import type { SoundManager } from '../audio/SoundManager'

interface Internals {
  headline: Sprite | Text
  actionRows: { key: string; text: Text }[]
}
const internals = (s: ResultScene): Internals => s as unknown as Internals

const HEADING_KINDS = ['gameover', 'cleared', 'win', 'lose'] as const
const OLD_HEADING_STRINGS = [
  'クリア!',
  'ゲームオーバー',
  'あなたの勝ち',
  'あなたの負け',
]

describe('ResultScene (モック済み見出し画像, Issue #208)', () => {
  const scenes: ResultScene[] = []

  beforeEach(() => {
    localStorage.clear()
    h.nullFor = null
    h.custom.clear()
    h.calls = []
  })

  afterEach(() => {
    localStorage.clear()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
  })

  function makeScene(
    kind: ResultKind,
    opts: {
      score?: number
      now?: () => number
      soundManager?: SoundManager | null
    } = {}
  ): {
    scene: ResultScene
    onRestart: ReturnType<typeof vi.fn>
    onTitle: ReturnType<typeof vi.fn>
  } {
    const onRestart = vi.fn()
    const onTitle = vi.fn()
    const scene = new ResultScene({
      kind,
      score: opts.score,
      onRestart,
      onTitle,
      now: opts.now,
      soundManager: opts.soundManager,
    })
    scenes.push(scene)
    return { scene, onRestart, onTitle }
  }

  function headlineSprite(s: ResultScene): Sprite {
    const headline = internals(s).headline
    expect(headline).toBeInstanceOf(Sprite)
    return headline as Sprite
  }

  for (const kind of HEADING_KINDS) {
    it(`T208-S01 (${kind}): 見出しは Sprite で、テクスチャは (ja, ${kind}) のセンチネル、getter 呼び出しはちょうど 1 回`, () => {
      const { scene } = makeScene(kind)
      const headline = headlineSprite(scene)
      expect(headline.texture).toBe(h.tex!.ja[kind])
      expect(h.calls).toEqual([`ja:${kind}`])
    })
  }

  it('T208-S02: timeAttack は cleared の画像を引き、cleared センチネルが載る', () => {
    const { scene } = makeScene('timeAttack')
    const headline = headlineSprite(scene)
    expect(h.calls).toEqual(['ja:cleared'])
    expect(headline.texture).toBe(h.tex!.ja.cleared)
  })

  it('T208-S03: 同じ kind でも ja と en で別言語のセンチネルが選ばれる', () => {
    const { scene: jaScene } = makeScene('gameover')
    localStorage.setItem('amanuma:lang', 'en')
    const { scene: enScene } = makeScene('gameover')
    const jaTex = headlineSprite(jaScene).texture
    const enTex = headlineSprite(enScene).texture
    expect(jaTex).toBe(h.tex!.ja.gameover)
    expect(enTex).toBe(h.tex!.en.gameover)
    expect(jaTex).not.toBe(enTex)
    expect(h.calls).toEqual(['ja:gameover', 'en:gameover'])
  })

  it('T208-S04: 構築後に localStorage の言語を変えて applyLayout を往復してもテクスチャは差し替わらない (構築時読みの固定)', () => {
    const { scene } = makeScene('win')
    const headline = headlineSprite(scene)
    expect(headline.texture).toBe(h.tex!.ja.win)
    localStorage.setItem('amanuma:lang', 'en')
    scene.applyLayout('portrait')
    scene.applyLayout('landscape')
    expect(headline.texture).toBe(h.tex!.ja.win)
    // applyLayout は getter を引き直さない。
    expect(h.calls).toEqual(['ja:win'])
  })

  it('T208-S05: スプライト経路では見出しは Text でなく、子 Text のどれも旧見出し文言を持たない', () => {
    const { scene } = makeScene('cleared', { score: 1200 })
    const headline = internals(scene).headline
    expect(headline).toBeInstanceOf(Sprite)
    expect(headline).not.toBeInstanceOf(Text)
    const texts = scene.children
      .filter((c): c is Text => c instanceof Text)
      .map(c => c.text)
    expect(texts.length).toBeGreaterThan(0)
    for (const old of OLD_HEADING_STRINGS) {
      expect(texts).not.toContain(old)
    }
  })

  it('T208-S06: スプライト経路の子構成は headline 先頭で計 4 個 (Sprite 1 / Text 3 / Graphics 0)、レイアウト往復後も不変', () => {
    const { scene } = makeScene('cleared', { score: 1200 })
    const expectComposition = (): void => {
      expect(scene.children[0]).toBe(internals(scene).headline)
      expect(scene.children[0]).toBeInstanceOf(Sprite)
      expect(scene.children.length).toBe(4)
      expect(scene.children.filter(c => c instanceof Sprite).length).toBe(1)
      expect(scene.children.filter(c => c instanceof Text).length).toBe(3)
      // Issue #226: ボタン枠 Graphics は廃止され、子に 1 つも無い。
      expect(scene.children.filter(c => c instanceof Graphics).length).toBe(0)
    }
    expectComposition()
    scene.applyLayout('portrait')
    expectComposition()
    scene.applyLayout('landscape')
    expectComposition()
  })

  it('T208-F02: 1 点だけ null の場合はその kind だけ Text フォールバックになり、他の kind は Sprite のまま', () => {
    h.nullFor = 'ja:win'
    const { scene: winScene } = makeScene('win')
    const fallback = internals(winScene).headline
    expect(fallback).toBeInstanceOf(Text)
    expect((fallback as Text).text).toBe('あなたの勝ち')

    const { scene: loseScene } = makeScene('lose')
    const sprite = headlineSprite(loseScene)
    expect(sprite.texture).toBe(h.tex!.ja.lose)
    expect(h.calls).toEqual(['ja:win', 'ja:lose'])
  })

  it('T208-F03: 言語 en で見出しテクスチャが null の場合は、フォールバック Text が英語文言になる (Issue #203 の i18n 見出し)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    h.nullFor = 'en:win'
    const { scene } = makeScene('win')
    const fallback = internals(scene).headline
    expect(fallback).toBeInstanceOf(Text)
    expect((fallback as Text).text).toBe('YOU WIN')
    expect(h.calls).toEqual(['en:win'])
  })

  it('T208-L01: 見出しスプライトは anchor (0.5, 0.5) / x=0 / y=headlineY (landscape −120 / portrait −260)', () => {
    const { scene } = makeScene('cleared')
    const headline = headlineSprite(scene)
    // 構築直後は landscape が適用済み。
    expect(headline.anchor.x).toBe(0.5)
    expect(headline.anchor.y).toBe(0.5)
    expect(headline.x).toBe(0)
    expect(headline.y).toBe(-120)
    scene.applyLayout('portrait')
    expect(headline.anchor.x).toBe(0.5)
    expect(headline.anchor.y).toBe(0.5)
    expect(headline.x).toBe(0)
    expect(headline.y).toBe(-260)
    scene.applyLayout('landscape')
    expect(headline.y).toBe(-120)
  })

  it('T208-L02: HEADLINE_DISPLAY_HEIGHT_PX は 64', () => {
    expect(HEADLINE_DISPLAY_HEIGHT_PX).toBe(64)
  })

  it('T208-L03: 988×348 センチネル (ja cleared) では両モードとも scale = 64/348 で表示高さ 64、scale.x === scale.y', () => {
    const { scene } = makeScene('cleared')
    const headline = headlineSprite(scene)
    const tex = h.tex!.ja.cleared
    expect(tex.width).toBe(988)
    expect(tex.height).toBe(348)
    // landscape (構築時): min(64/348, 720/988) = 64/348。
    expect(headline.scale.x).toBeCloseTo(64 / 348, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)
    // portrait: min(64/348, 380/988) でも 64/348 が小さいため不変。
    scene.applyLayout('portrait')
    expect(headline.scale.x).toBeCloseTo(64 / 348, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)
  })

  it('T208-L04: 1908×368 センチネル (ja gameover) の portrait でも高さ基準 64/368 が効き (幅 ≈331.8 < 380)、3000×100 では portrait 上限 380 が効く', () => {
    const { scene } = makeScene('gameover')
    const headline = headlineSprite(scene)
    const tex = h.tex!.ja.gameover
    expect(tex.width).toBe(1908)
    expect(tex.height).toBe(368)
    scene.applyLayout('portrait')
    // #194 仕上げ (余白付き) の実寸では縦横比が下がり、portrait でも
    // min(64/368, 380/1908) = 64/368 で幅上限には当たらない。
    expect(headline.scale.x).toBeCloseTo(64 / 368, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    const displayWidth = tex.width * headline.scale.x
    expect(displayWidth).toBeCloseTo((1908 * 64) / 368, 8)
    expect(displayWidth).toBeCloseTo(331.8, 1)
    expect(displayWidth).toBeLessThan(380)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)

    // 合成センチネル 3000×100: portrait では min(64/100, 380/3000)
    // = 380/3000 で幅上限が効き、表示高さは 64 未満になる。
    h.custom.set(
      'ja:win',
      new Texture({
        source: new TextureSource({ width: 3000, height: 100 }),
      })
    )
    const { scene: wideScene } = makeScene('win')
    const wideHeadline = headlineSprite(wideScene)
    wideScene.applyLayout('portrait')
    expect(wideHeadline.scale.x).toBeCloseTo(380 / 3000, 12)
    expect(wideHeadline.scale.y).toBe(wideHeadline.scale.x)
    expect(3000 * wideHeadline.scale.x).toBeCloseTo(380, 8)
    expect(100 * wideHeadline.scale.y).toBeLessThan(64)
  })

  it('T208-L05: 同じ横長センチネルの landscape では高さ基準 64/368 が効き (幅 ≈331.8 < 720)、3000×100 では landscape 上限 720 が効く', () => {
    const { scene } = makeScene('gameover')
    const headline = headlineSprite(scene)
    const tex = h.tex!.ja.gameover
    // landscape (構築時): min(64/368, 720/1908) = 64/368。
    expect(headline.scale.x).toBeCloseTo(64 / 368, 12)
    const displayWidth = tex.width * headline.scale.x
    expect(displayWidth).toBeCloseTo((1908 * 64) / 368, 8)
    expect(displayWidth).toBeLessThan(720)

    // 合成センチネル 3000×100: min(64/100, 720/3000) = 720/3000。
    h.custom.set(
      'ja:win',
      new Texture({
        source: new TextureSource({ width: 3000, height: 100 }),
      })
    )
    const { scene: wideScene } = makeScene('win')
    const wideHeadline = headlineSprite(wideScene)
    expect(wideHeadline.scale.x).toBeCloseTo(720 / 3000, 12)
    expect(wideHeadline.scale.y).toBe(wideHeadline.scale.x)
  })

  it('T208-L06: portrait→landscape 往復と同モード連続適用は冪等で、scale / y / 子数がちょうど戻る', () => {
    const { scene } = makeScene('gameover', { score: 500 })
    const headline = headlineSprite(scene)
    const landscapeState = {
      scaleX: headline.scale.x,
      scaleY: headline.scale.y,
      y: headline.y,
      childCount: scene.children.length,
    }
    scene.applyLayout('portrait')
    const portraitState = {
      scaleX: headline.scale.x,
      scaleY: headline.scale.y,
      y: headline.y,
      childCount: scene.children.length,
    }
    expect(portraitState).not.toEqual(landscapeState)
    // 同モード連続適用は冪等。
    scene.applyLayout('portrait')
    expect(headline.scale.x).toBe(portraitState.scaleX)
    expect(headline.scale.y).toBe(portraitState.scaleY)
    expect(headline.y).toBe(portraitState.y)
    expect(scene.children.length).toBe(portraitState.childCount)
    // 往復で landscape の初期値へちょうど戻る。
    scene.applyLayout('landscape')
    expect(headline.scale.x).toBe(landscapeState.scaleX)
    expect(headline.scale.y).toBe(landscapeState.scaleY)
    expect(headline.y).toBe(landscapeState.y)
    expect(scene.children.length).toBe(landscapeState.childCount)
    scene.applyLayout('landscape')
    expect(headline.scale.x).toBe(landscapeState.scaleX)
    expect(headline.y).toBe(landscapeState.y)
  })

  it('T208-L07: 0 サイズテクスチャでは applyLayout が例外を投げず、scale は 1 のまま NaN / Infinity も出ない', () => {
    // 前提: 100×64 センチネルは landscape スケールがちょうど 1
    // (min(64/64, 720/100) = 1)。
    h.custom.set(
      'ja:lose',
      new Texture({
        source: new TextureSource({ width: 100, height: 64 }),
      })
    )
    const { scene } = makeScene('lose')
    const headline = headlineSprite(scene)
    expect(headline.scale.x).toBe(1)
    expect(headline.scale.y).toBe(1)
    // 0 サイズのスタブは plates.test.ts がプレートテクスチャとして
    // 素オブジェクトを渡す流儀に倣い、texture セッター経由で差し替える
    // (Sprite コンストラクタは Texture でないオブジェクトを options と
    // 解釈するため、構築経由では 0 サイズを再現できない)。
    headline.texture = { width: 0, height: 0 } as unknown as Texture
    expect(headline.texture.width).toBe(0)
    expect(() => {
      scene.applyLayout('portrait')
      scene.applyLayout('landscape')
    }).not.toThrow()
    expect(headline.scale.x).toBe(1)
    expect(headline.scale.y).toBe(1)
    expect(Number.isFinite(headline.scale.x)).toBe(true)
    expect(Number.isFinite(headline.scale.y)).toBe(true)
  })

  it("T208-I01: 見出しスプライトは非インタラクティブ (eventMode は Pixi 既定の 'passive' で、pointertap / pointerdown のリスナーが無い)", () => {
    const { scene } = makeScene('cleared')
    const headline = headlineSprite(scene)
    expect(headline.eventMode).toBe('passive')
    expect(headline.listenerCount('pointertap')).toBe(0)
    expect(headline.listenerCount('pointerdown')).toBe(0)
  })

  it('T208-I02: 猶予経過後に見出しスプライトへ pointertap を emit しても onRestart / onTitle / ui-select は発火しない', () => {
    let t = 0
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const { scene, onRestart, onTitle } = makeScene('cleared', {
      now: () => t,
      soundManager,
    })
    const headline = headlineSprite(scene)
    t = RESULT_INPUT_GRACE_MS
    headline.emit('pointertap', {} as FederatedPointerEvent)
    expect(onRestart).not.toHaveBeenCalled()
    expect(onTitle).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('T208-I03: スプライト経路でも入力猶予と操作行の挙動はフォールバック時と同一 (猶予内 inert、境界で R / Escape / 操作行 Text が発火)', () => {
    let t = 0
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const { scene, onRestart, onTitle } = makeScene('gameover', {
      now: () => t,
      soundManager,
    })
    expect(internals(scene).headline).toBeInstanceOf(Sprite)
    const keyboard = new KeyboardManager()
    keyboard.attach(window)
    const unsub = scene.attachInputs(keyboard)
    const fireKey = (key: string): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      )
    }
    const stubPointerEvent = {} as FederatedPointerEvent
    const buttons = internals(scene).actionRows.map(r => r.text)
    expect(buttons.length).toBe(2)
    try {
      // 猶予内 (999ms): キーもボタンも inert で ui-select も鳴らない。
      t = RESULT_INPUT_GRACE_MS - 1
      fireKey('R')
      fireKey('Escape')
      buttons[0].emit('pointertap', stubPointerEvent)
      buttons[1].emit('pointertap', stubPointerEvent)
      expect(onRestart).not.toHaveBeenCalled()
      expect(onTitle).not.toHaveBeenCalled()
      expect(playSfx).not.toHaveBeenCalledWith('ui-select')

      // 境界 (1000ms): R で再開、Escape でタイトル、ボタンも発火する。
      t = RESULT_INPUT_GRACE_MS
      fireKey('R')
      expect(onRestart).toHaveBeenCalledTimes(1)
      expect(playSfx).toHaveBeenCalledWith('ui-select')
      fireKey('Escape')
      expect(onTitle).toHaveBeenCalledTimes(1)
      buttons[0].emit('pointertap', stubPointerEvent)
      expect(onRestart).toHaveBeenCalledTimes(2)
      buttons[1].emit('pointertap', stubPointerEvent)
      expect(onTitle).toHaveBeenCalledTimes(2)
    } finally {
      unsub()
      keyboard.detach()
    }
  })
})
