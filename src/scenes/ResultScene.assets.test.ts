/**
 * ResultScene の見出し画像 (実テクスチャ) 経路のテスト (Issue #208)。
 *
 * 通常の ResultScene.test.ts はテクスチャ未読み込み (全て null) の
 * jsdom 環境で Text フォールバックと従来動作を固定する。ここでは
 * plates モジュールをモックし、見出し種別ごとに別個体の
 * センチネルテクスチャを返すことで、「テクスチャがある場合」の
 * 配線 (Sprite 見出し / スケーリング / 非インタラクティブ性) を固定する。
 *
 * モックは importOriginal の spread が必須: layout.ts 等が plates から
 * 定数を import するため、丸ごと差し替えると壊れる
 * (TitleScene.assets.test.ts と同じ流儀)。
 *
 * センチネルの寸法はコミット済み PNG の実寸 (T208-P05 で固定) に
 * 揃えてある (英語のみ, Issue #262): en gameover 1588×308 /
 * en cleared 928×308 / en win 1228×308 / en lose 1368×308。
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
type HeadingTexMap = Record<HeadingKind, Texture>

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  /** センチネル本体 (モック factory が生成して格納する)。 */
  tex: null as HeadingTexMap | null,
  /** この kind だけ getter が null を返す (T208-F02)。 */
  nullFor: null as string | null,
  /** kind → 差し替えテクスチャ (寸法系テスト用)。 */
  custom: new Map<string, Texture>(),
  /** getter の呼び出し記録 (kind)。 */
  calls: [] as string[],
  /** 操作行画像のセンチネル (Issue #228)。 */
  rowTex: null as Record<Lang, Record<string, Texture>> | null,
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  const tex: HeadingTexMap = {
    gameover: mk(1588, 308),
    cleared: mk(928, 308),
    win: mk(1228, 308),
    lose: mk(1368, 308),
  }
  h.tex = tex
  // Issue #235: リザルト行のアートワークから title は削除された
  // (「タイトルへ」は左上の BackButton = 実行時テキスト)。
  h.rowTex = {
    ja: {
      retry: mk(500, 200),
      yaml: mk(640, 200),
      replay: mk(560, 200),
    },
    en: {
      retry: mk(520, 200),
      yaml: mk(660, 200),
      replay: mk(540, 200),
    },
  }
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    getResultHeadingTexture: (kind: HeadingKind) => {
      h.calls.push(kind)
      if (h.nullFor === kind) return null
      return h.custom.get(kind) ?? tex[kind]
    },
    getResultRowTexture: (lang: Lang, kind: string) =>
      h.rowTex ? (h.rowTex[lang][kind] ?? null) : null,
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
import {
  RESULT_ROW_INK,
  menuInkInsetPx,
  resultRowInkShiftPx,
  type ResultRowKind,
} from '../assets/plates'

interface Internals {
  headline: Sprite | Text
  rows: {
    kind: string
    node: import('pixi.js').Container
    sprite: Sprite | null
    text: Text | null
    displayWidth: number
  }[]
  underline: Graphics
}
const internals = (s: ResultScene): Internals => s as unknown as Internals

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

const HEADING_KINDS = ['gameover', 'cleared', 'win', 'lose'] as const
const OLD_HEADING_STRINGS = [
  'クリア',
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
      onKifuYaml?: () => void
      onReplay?: () => void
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
      onKifuYaml: opts.onKifuYaml,
      onReplay: opts.onReplay,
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
    it(`T208-S01 (${kind}): 見出しは Sprite で、テクスチャは英語のみ (${kind}) のセンチネル (Issue #262)、getter 呼び出しはちょうど 1 回`, () => {
      const { scene } = makeScene(kind)
      const headline = headlineSprite(scene)
      expect(headline.texture).toBe(h.tex![kind])
      expect(h.calls).toEqual([kind])
    })
  }

  it('T208-S02: timeAttack は cleared の画像を引き、cleared センチネルが載る', () => {
    const { scene } = makeScene('timeAttack')
    const headline = headlineSprite(scene)
    expect(h.calls).toEqual(['cleared'])
    expect(headline.texture).toBe(h.tex!.cleared)
  })

  it('T208-S03: JA モードでも EN モードでも同じ英語見出しセンチネルが選ばれる (英語のみ, Issue #262)', () => {
    const { scene: jaScene } = makeScene('gameover')
    localStorage.setItem('amanuma:lang', 'en')
    const { scene: enScene } = makeScene('gameover')
    const jaTex = headlineSprite(jaScene).texture
    const enTex = headlineSprite(enScene).texture
    expect(jaTex).toBe(h.tex!.gameover)
    expect(enTex).toBe(h.tex!.gameover)
    expect(jaTex).toBe(enTex)
    expect(h.calls).toEqual(['gameover', 'gameover'])
  })

  it('T208-S04: 構築後に localStorage の言語を変えて applyLayout を往復してもテクスチャは差し替わらない (構築時読みの固定)', () => {
    const { scene } = makeScene('win')
    const headline = headlineSprite(scene)
    expect(headline.texture).toBe(h.tex!.win)
    localStorage.setItem('amanuma:lang', 'en')
    scene.applyLayout('portrait')
    scene.applyLayout('landscape')
    expect(headline.texture).toBe(h.tex!.win)
    // applyLayout は getter を引き直さない。
    expect(h.calls).toEqual(['win'])
  })

  it('T208-S05: スプライト経路では見出しは Text でなく、全子孫 Text のどれも旧見出し文言を持たない', () => {
    const { scene } = makeScene('cleared', { score: 1200 })
    const headline = internals(scene).headline
    expect(headline).toBeInstanceOf(Sprite)
    expect(headline).not.toBeInstanceOf(Text)
    const texts = collectTextStrings(scene)
    expect(texts.length).toBeGreaterThan(0)
    for (const old of OLD_HEADING_STRINGS) {
      expect(texts).not.toContain(old)
    }
    // 情報ラベル等の通常 Text は子孫に存在する (走査が空でない担保)。
    expect(texts).toContain('TIME')
  })

  it('T208-S06: スプライト経路の子構成は [headline Sprite, 情報ブロック, 下線 Graphics, 左上タイトルへ, 行ノード 1] の計 5 個 (直下 Text 0)、レイアウト往復後も不変', () => {
    const { scene } = makeScene('cleared', { score: 1200 })
    const expectComposition = (): void => {
      expect(scene.children[0]).toBe(internals(scene).headline)
      expect(scene.children[0]).toBeInstanceOf(Sprite)
      expect(scene.children[1]).toBe(scene.info)
      expect(scene.children.length).toBe(5)
      expect(scene.children.filter(c => c instanceof Sprite).length).toBe(1)
      expect(scene.children.filter(c => c instanceof Text).length).toBe(0)
      // Graphics は hover 下線の 1 つだけ (行の枠 Graphics は廃止)。
      expect(scene.children.filter(c => c instanceof Graphics).length).toBe(1)
      expect(scene.children[3]).toBe(scene.titleBackButton)
      expect(scene.children.slice(4)).toEqual(
        internals(scene).rows.map(r => r.node)
      )
    }
    expectComposition()
    scene.applyLayout('portrait')
    expectComposition()
    scene.applyLayout('landscape')
    expectComposition()
  })

  it('T208-F02: 1 点だけ null の場合はその kind だけ Text フォールバックになり、他の kind は Sprite のまま', () => {
    h.nullFor = 'win'
    const { scene: winScene } = makeScene('win')
    const fallback = internals(winScene).headline
    expect(fallback).toBeInstanceOf(Text)
    expect((fallback as Text).text).toBe('あなたの勝ち')

    const { scene: loseScene } = makeScene('lose')
    const sprite = headlineSprite(loseScene)
    expect(sprite.texture).toBe(h.tex!.lose)
    expect(h.calls).toEqual(['win', 'lose'])
  })

  it('T208-F03: 言語 en で見出しテクスチャが null の場合は、フォールバック Text が英語文言になる (Issue #203 の i18n 見出し)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    h.nullFor = 'win'
    const { scene } = makeScene('win')
    const fallback = internals(scene).headline
    expect(fallback).toBeInstanceOf(Text)
    expect((fallback as Text).text).toBe('YOU WIN')
    expect(h.calls).toEqual(['win'])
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

  it('T208-L03: 928×308 センチネル (en cleared) では両モードとも scale = 64/308 で表示高さ 64、scale.x === scale.y', () => {
    const { scene } = makeScene('cleared')
    const headline = headlineSprite(scene)
    const tex = h.tex!.cleared
    expect(tex.width).toBe(928)
    expect(tex.height).toBe(308)
    // landscape (構築時): min(64/308, 720/928) = 64/308。
    expect(headline.scale.x).toBeCloseTo(64 / 308, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)
    // portrait: min(64/308, 380/928) でも 64/308 が小さいため不変。
    scene.applyLayout('portrait')
    expect(headline.scale.x).toBeCloseTo(64 / 308, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)
  })

  it('T208-L04: 1588×308 センチネル (en gameover) の portrait でも高さ基準 64/308 が効き (幅 ≈330.0 < 380)、3000×100 では portrait 上限 380 が効く', () => {
    const { scene } = makeScene('gameover')
    const headline = headlineSprite(scene)
    const tex = h.tex!.gameover
    expect(tex.width).toBe(1588)
    expect(tex.height).toBe(308)
    scene.applyLayout('portrait')
    expect(headline.scale.x).toBeCloseTo(64 / 308, 12)
    expect(headline.scale.y).toBe(headline.scale.x)
    const displayWidth = tex.width * headline.scale.x
    expect(displayWidth).toBeCloseTo((1588 * 64) / 308, 8)
    expect(displayWidth).toBeCloseTo(330.0, 1)
    expect(displayWidth).toBeLessThan(380)
    expect(tex.height * headline.scale.y).toBeCloseTo(64, 10)

    // 合成センチネル 3000×100: portrait では min(64/100, 380/3000)
    // = 380/3000 で幅上限が効き、表示高さは 64 未満になる。
    h.custom.set(
      'win',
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

  it('T208-L05: 同じ横長センチネルの landscape では高さ基準 64/308 が効き (幅 ≈330.0 < 720)、3000×100 では landscape 上限 720 が効く', () => {
    const { scene } = makeScene('gameover')
    const headline = headlineSprite(scene)
    const tex = h.tex!.gameover
    // landscape (構築時): min(64/308, 720/1588) = 64/308。
    expect(headline.scale.x).toBeCloseTo(64 / 308, 12)
    const displayWidth = tex.width * headline.scale.x
    expect(displayWidth).toBeCloseTo((1588 * 64) / 308, 8)
    expect(displayWidth).toBeLessThan(720)

    // 合成センチネル 3000×100: min(64/100, 720/3000) = 720/3000。
    h.custom.set(
      'win',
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
      'lose',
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

  it('N228-S07: 操作行は getResultRowTexture の画像行になり (文字は無い)、表示高さは menuImageHeight (88)、hover で tint が変わり、猶予中はノード alpha 0.35 (Issue #228)', () => {
    let t = 0
    const { scene } = makeScene('gameover', {
      score: 10,
      now: () => t,
      onKifuYaml: () => {},
      onReplay: () => {},
    })
    const rows = internals(scene).rows
    expect(rows.map(r => r.kind)).toEqual(['retry', 'yaml', 'replay'])
    for (const row of rows) {
      expect(row.sprite).not.toBeNull()
      expect(row.text).toBeNull()
      expect(row.sprite!.texture).toBe(h.rowTex!.ja[row.kind])
      expect(row.sprite!.anchor.x).toBe(1)
      expect(row.sprite!.anchor.y).toBe(0.5)
      const tex = h.rowTex!.ja[row.kind]
      expect(tex.height * row.sprite!.scale.y).toBeCloseTo(88, 8)
      expect(row.displayWidth).toBeCloseTo(tex.width * (88 / tex.height), 8)
      // 猶予中はノード alpha が無効表示 0.35。
      expect(row.node.alpha).toBe(0.35)
    }
    // 猶予明け + update で有効表示になり、hover で tint が変わる。
    t = RESULT_INPUT_GRACE_MS
    scene.update()
    const retry = rows[0]
    expect(retry.node.alpha).toBe(1)
    retry.node.emit('pointerover', {} as FederatedPointerEvent)
    expect(retry.sprite!.tint).toBe(0x9fe6ff)
    retry.node.emit('pointerout', {} as FederatedPointerEvent)
    expect(retry.sprite!.tint).toBe(0xffffff)
    // 棋譜行の静止時 alpha は 0.85。
    expect(rows[1].node.alpha).toBe(0.85)
    expect(rows[2].node.alpha).toBe(0.85)
  })

  it('N228-S08: portrait では操作行画像の表示高さが 84 になり、下線は hover 行の表示幅で node.y + 88×0.34 (landscape) に引かれる (Issue #228)', () => {
    let t = 0
    const { scene } = makeScene('gameover', {
      score: 10,
      now: () => t,
    })
    const rows = internals(scene).rows
    const retry = rows[0]
    // landscape: 下線は表示幅ぶん、行中心 + menuImageHeight×0.34。
    t = RESULT_INPUT_GRACE_MS
    scene.update()
    retry.node.emit('pointerover', {} as FederatedPointerEvent)
    scene.update()
    const underline = internals(scene).underline
    expect(underline.alpha).toBeGreaterThan(0)
    const b = underline.getLocalBounds()
    expect(b.maxX - b.minX - 1).toBeCloseTo(retry.displayWidth, 5)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(retry.node.y + 88 * 0.34, 5)
    // 右端は rowsRightX (392) に一致する。
    expect(b.maxX - 0.5).toBeCloseTo(392, 5)
    // portrait: 表示高さ 84 へ追随する。
    scene.applyLayout('portrait')
    const tex = h.rowTex!.ja.retry
    expect(tex.height * retry.sprite!.scale.y).toBeCloseTo(84, 8)
    expect(retry.displayWidth).toBeCloseTo(tex.width * (84 / tex.height), 8)
  })

  it('T208-I03: スプライト経路でも入力猶予と操作行の挙動はフォールバック時と同一 (猶予内 inert、境界で R / Escape / 操作行ノードが発火)', () => {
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
    const buttons = internals(scene).rows.map(r => r.node)
    expect(buttons.length).toBe(1)
    // 左上「タイトルへ」(BackButton、Issue #235) のラベル。
    const titleLabel = scene.titleBackButton.children.find(
      c => c instanceof Text
    )
    if (!titleLabel) throw new Error('タイトルへ のラベル Text が見つからない')
    try {
      // 猶予内 (999ms): キーもボタンも inert で ui-select も鳴らない。
      t = RESULT_INPUT_GRACE_MS - 1
      fireKey('R')
      fireKey('Escape')
      buttons[0].emit('pointertap', stubPointerEvent)
      titleLabel.emit('pointertap', stubPointerEvent)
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
      // 左上「タイトルへ」は update() の入力反転で有効化されてから発火する。
      scene.update()
      titleLabel.emit('pointertap', stubPointerEvent)
      expect(onTitle).toHaveBeenCalledTimes(2)
    } finally {
      unsub()
      keyboard.detach()
    }
  })
// ------------------------------------------------------------------
  // Issue #272 検証ピン (独立検証で追加): リザルト操作行のインク補正
  // ずらしが ResultScene.applyLayout に実際に適用されていること。
  // 従来は node.x / anchor だけが固定され、ずらしを 0 に戻しても
  // テストが落ちなかった。
  // ------------------------------------------------------------------
  it('M272-A-06: リザルト操作行の sprite.x は両言語×両向きでインク補正ずらし通りになり、インク右端が言語間で一致する (許容誤差 1e-8)', () => {
    for (const lang of ['ja', 'en'] as const) {
      localStorage.setItem('amanuma:lang', lang)
      const { scene } = makeScene('gameover', {
        score: 10,
        now: () => 0,
        onKifuYaml: () => {},
        onReplay: () => {},
      })
      const rows = internals(scene).rows
      expect(rows.map(r => r.kind)).toEqual(['retry', 'yaml', 'replay'])
      // landscape (表示高 88, 右端 392)
      scene.applyLayout('landscape')
      for (const row of rows) {
        const kind = row.kind as ResultRowKind
        expect(row.node.x, `${lang}/${kind} node.x L`).toBe(392)
        expect(row.sprite!.x, `${lang}/${kind} sprite.x L`).toBeCloseTo(
          resultRowInkShiftPx(lang, kind, 88),
          10
        )
        // インク右端 = node.x + sprite.x − 自言語インク引っ込み が
        // 言語によらず 392 − 和文引っ込み に一致する。
        const inkRight =
          row.node.x +
          row.sprite!.x -
          menuInkInsetPx(RESULT_ROW_INK[lang][kind], 88)
        expect(inkRight, `${lang}/${kind} inkRight L`).toBeCloseTo(
          392 - menuInkInsetPx(RESULT_ROW_INK.ja[kind], 88),
          8
        )
      }
      if (lang === 'ja') {
        for (const row of rows) expect(row.sprite!.x).toBe(0)
      } else {
        const yaml = rows.find(r => r.kind === 'yaml')!
        expect(yaml.sprite!.x).toBeCloseTo(
          resultRowInkShiftPx('en', 'yaml', 88),
          10
        )
        expect(yaml.sprite!.x).not.toBe(0)
      }
      // portrait (表示高 84, 右端 202)
      scene.applyLayout('portrait')
      for (const row of rows) {
        const kind = row.kind as ResultRowKind
        expect(row.node.x, `${lang}/${kind} node.x P`).toBe(202)
        expect(row.sprite!.x, `${lang}/${kind} sprite.x P`).toBeCloseTo(
          resultRowInkShiftPx(lang, kind, 84),
          10
        )
        const inkRight =
          row.node.x +
          row.sprite!.x -
          menuInkInsetPx(RESULT_ROW_INK[lang][kind], 84)
        expect(inkRight, `${lang}/${kind} inkRight P`).toBeCloseTo(
          202 - menuInkInsetPx(RESULT_ROW_INK.ja[kind], 84),
          8
        )
      }
    }
  })
})
