/**
 * HowToScene のユニットテスト (Issue #365)。
 *
 * OptionsScene.test.ts / BackButton.test.ts の流儀: plates モジュールを
 * モックして向き別背景と図のセンチネルテクスチャを返し、jsdom 既定
 * (Canvas 2D が使えない) では素パネル + マスクなし図へ倒れる構成を、
 * Canvas スタブが使える場合は焼き込みパネル + マスク付き図の構成を
 * それぞれ固定する。戻りは BackButton のラベル Text へ pointertap を
 * 直接 emit する方式と、KeyboardManager 経由の Esc で検証する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Sprite,
  Text,
  Texture,
  type FederatedPointerEvent,
} from 'pixi.js'

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  roomTex: null as Texture | null,
  wideTex: null as Texture | null,
  diagramTex: null as Texture | null,
  room: null as Texture | null,
  wide: null as Texture | null,
  diagram: null as Texture | null,
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  h.roomTex = mk(1184, 2096)
  h.wideTex = mk(1920, 1200)
  // 図シートの実寸 (2304×3072、layout.ts の HOWTO_DIAGRAM_*_PX と同じ)。
  h.diagramTex = mk(2304, 3072)
  h.room = h.roomTex
  h.wide = h.wideTex
  h.diagram = h.diagramTex
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    // 実 getter の契約 (向き選択 + もう一方へのフォールバック) を再現する。
    getTitleRoomTexture: (
      orientation: 'portrait' | 'landscape' = 'portrait'
    ) =>
      orientation === 'landscape' ? (h.wide ?? h.room) : (h.room ?? h.wide),
    getHowtoDiagramTexture: () => h.diagram,
  }
})

import { HowToScene } from './HowToScene'
import { BackButton } from './BackButton'
import { howtoLayout } from './layout'
import { KeyboardManager } from '../input/KeyboardManager'
import type { SoundManager } from '../audio/SoundManager'

interface HowtoInternals {
  bgSprite: Sprite | null
  panelSprite: Sprite | null
  panelFallback: Graphics | null
  diagramSprite: Sprite | null
  diagramMask: Sprite | null
  backButton: BackButton
}
const internals = (s: HowToScene): HowtoInternals =>
  s as unknown as HowtoInternals

describe('HowToScene (Issue #365)', () => {
  let keyboard: KeyboardManager
  const scenes: HowToScene[] = []
  const unsubs: (() => void)[] = []

  beforeEach(() => {
    h.room = h.roomTex
    h.wide = h.wideTex
    h.diagram = h.diagramTex
    keyboard = new KeyboardManager()
    keyboard.attach(window)
  })

  afterEach(() => {
    for (const u of unsubs.splice(0)) u()
    keyboard.detach()
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    vi.restoreAllMocks()
  })

  function makeScene(
    opts: {
      soundManager?: SoundManager | null
      attach?: boolean
    } = {}
  ): {
    scene: HowToScene
    backCalls: () => number
    playSfx: ReturnType<typeof vi.fn>
  } {
    let count = 0
    const playSfx = vi.fn()
    const scene = new HowToScene({
      onBack: () => {
        count++
      },
      ...('soundManager' in opts
        ? { soundManager: opts.soundManager }
        : {
            soundManager: {
              playSfx,
            } as unknown as SoundManager,
          }),
    })
    scenes.push(scene)
    if (opts.attach) unsubs.push(scene.attachInputs(keyboard))
    return { scene, backCalls: () => count, playSfx }
  }

  function fire(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  function tapBack(scene: HowToScene): void {
    const button = internals(scene).backButton
    const label = button.children.find(c => c instanceof Text)
    if (!label) throw new Error('BackButton のラベルが見つからない')
    label.emit('pointertap', {} as FederatedPointerEvent)
  }

  it('TC365-H27: 図あり・背景あり・Canvas 不可 (jsdom 既定) では bg + 素パネル (Graphics) + マスクなし図 + BackButton の構成で例外なく生成される', () => {
    const { scene } = makeScene()
    const t = internals(scene)
    // 背景は初期レイアウト (横長) のプレート。
    expect(t.bgSprite).not.toBeNull()
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    // 焼き込みパネルは作れず、素パネル (Graphics) が見えている。
    expect(t.panelSprite).toBeNull()
    expect(t.panelFallback).not.toBeNull()
    expect(t.panelFallback!.visible).toBe(true)
    // 図はあるがフェザーマスクは付かない。
    expect(t.diagramSprite).not.toBeNull()
    expect(t.diagramSprite!.texture).toBe(h.diagramTex)
    expect(t.diagramMask).toBeNull()
    // Pixi の Sprite.mask の既定値は undefined (マスク未設定)。
    expect(t.diagramSprite!.mask ?? null).toBeNull()
    // 子の内訳はこの 4 つだけ。
    expect(scene.children).toHaveLength(4)
    expect(scene.children[0]).toBe(t.bgSprite)
    expect(scene.children[1]).toBe(t.panelFallback)
    expect(scene.children[2]).toBe(t.diagramSprite)
    expect(scene.children[3]).toBe(t.backButton)
    expect(t.backButton).toBeInstanceOf(BackButton)
  })

  it('TC365-H28: 図テクスチャが null でも図スプライト無しで生成され、BackButton タップで ui-select 音 + onBack 1 回で戻れる', () => {
    h.diagram = null
    const { scene, backCalls, playSfx } = makeScene()
    const t = internals(scene)
    expect(t.diagramSprite).toBeNull()
    expect(t.diagramMask).toBeNull()
    expect(t.panelFallback).not.toBeNull()
    expect(t.backButton).toBeInstanceOf(BackButton)
    tapBack(scene)
    expect(backCalls()).toBe(1)
    expect(playSfx).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledWith('ui-select')
  })

  it('TC365-H29: Esc (cancel) で ui-select 音 + onBack が 1 回発火する', () => {
    const { backCalls, playSfx } = makeScene({ attach: true })
    fire('Escape')
    expect(backCalls()).toBe(1)
    expect(playSfx).toHaveBeenCalledTimes(1)
    expect(playSfx).toHaveBeenCalledWith('ui-select')
  })

  it('TC365-H30: cancel 以外の全コマンドでは onBack は発火しない', () => {
    const { backCalls, playSfx } = makeScene({ attach: true })
    for (const key of [
      'Enter',
      ' ',
      '1',
      '2',
      '3',
      '4',
      'c',
      'ArrowLeft',
      'ArrowRight',
      'ArrowDown',
      'ArrowUp',
      'z',
      'x',
      'p',
      'r',
      'm',
    ]) {
      fire(key)
    }
    expect(backCalls()).toBe(0)
    expect(playSfx).not.toHaveBeenCalled()
  })

  it('TC365-H31: unsubscribe 後の Esc には無反応', () => {
    const { scene, backCalls } = makeScene()
    const unsub = scene.attachInputs(keyboard)
    unsub()
    fire('Escape')
    expect(backCalls()).toBe(0)
  })

  it('TC365-H32: soundManager が undefined (省略) / null のどちらでも戻りが成立する', () => {
    const omitted = makeScene({ soundManager: undefined })
    expect(() => tapBack(omitted.scene)).not.toThrow()
    expect(omitted.backCalls()).toBe(1)
    const nulled = makeScene({ soundManager: null })
    expect(() => tapBack(nulled.scene)).not.toThrow()
    expect(nulled.backCalls()).toBe(1)
  })

  it('TC365-H33: BackButton の配置は howtoLayout の backX/backY と一致する (両向き)', () => {
    const { scene } = makeScene()
    const t = internals(scene)
    const land = howtoLayout(800, 650)
    expect(t.backButton.x).toBe(land.backX)
    expect(t.backButton.y).toBe(land.backY)
    expect(t.backButton.x).toBe(-392)
    expect(t.backButton.y).toBe(-317)
    scene.applyLayout(420, 740)
    const port = howtoLayout(420, 740)
    expect(t.backButton.x).toBe(port.backX)
    expect(t.backButton.y).toBe(port.backY)
    expect(t.backButton.x).toBe(-202)
    expect(t.backButton.y).toBe(-362)
  })

  it('TC365-H34: applyLayout の向き往復で背景テクスチャが差し替わり、図と BackButton の矩形が往復する (状態を持たない)', () => {
    const { scene } = makeScene()
    const t = internals(scene)
    const snapshot = () => ({
      bg: t.bgSprite!.texture,
      dx: t.diagramSprite!.x,
      dy: t.diagramSprite!.y,
      dw: t.diagramSprite!.width,
      dh: t.diagramSprite!.height,
      bx: t.backButton.x,
      by: t.backButton.y,
    })
    const land = snapshot()
    expect(land.bg).toBe(h.wideTex)
    expect(land.dx).toBeCloseTo(-204.75, 10)
    expect(land.dy).toBeCloseTo(-273, 10)
    expect(land.dw).toBeCloseTo(409.5, 10)
    expect(land.dh).toBeCloseTo(546, 10)

    scene.applyLayout(420, 740)
    const port = snapshot()
    expect(port.bg).toBe(h.roomTex)
    expect(port.dx).toBeCloseTo(-158, 10)
    expect(port.dy).toBeCloseTo(-210.6666666667, 10)
    expect(port.dw).toBeCloseTo(316, 10)
    expect(port.dh).toBeCloseTo(421.3333333333, 10)
    expect(port.bx).toBe(-202)
    expect(port.by).toBe(-362)

    scene.applyLayout(800, 650)
    expect(snapshot()).toEqual(land)
  })

  it('TC365-H35: 二重実行はデバウンス無しでそのまま数える — BackButton 2 回タップで onBack 2 回、Esc 2 回でさらに 2 回 (現状特性化)', () => {
    const { scene, backCalls } = makeScene({ attach: true })
    tapBack(scene)
    tapBack(scene)
    expect(backCalls()).toBe(2)
    fire('Escape')
    fire('Escape')
    expect(backCalls()).toBe(4)
  })

  it('TC365-H36: Canvas 不可環境でも生成と applyLayout (両向き) で例外はなく、実装起因の console.error は出ない', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { scene } = makeScene()
    expect(() => {
      scene.applyLayout(420, 740)
      scene.applyLayout(800, 650)
    }).not.toThrow()
    // jsdom 自身が getContext 試行のたびに出す "Not implemented"
    // 通知 (仮想コンソール経由の console.error) は環境起因であり
    // 実装のエラーではないため除外し、それ以外の console.error が
    // 1 件も無いことを固定する。
    const ownErrors = errorSpy.mock.calls.filter(
      args =>
        !args.some(
          a =>
            typeof a === 'string' &&
            a.includes("Not implemented: HTMLCanvasElement's getContext")
        )
    )
    expect(ownErrors).toEqual([])
  })

  it('TC365-H04: 背景テクスチャが null でも bg 無しで生成され、パネルと BackButton は成立し例外はない', () => {
    h.room = null
    h.wide = null
    const { scene, backCalls } = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).toBeNull()
    expect(t.diagramSprite).not.toBeNull()
    expect(t.panelFallback).not.toBeNull()
    expect(t.panelFallback!.visible).toBe(true)
    tapBack(scene)
    expect(backCalls()).toBe(1)
  })

  it('TC365-H05: 背景・図の両方が null でも最小構成 (素パネル + BackButton) で生成・戻りが成立する', () => {
    h.room = null
    h.wide = null
    h.diagram = null
    const { scene, backCalls } = makeScene()
    const t = internals(scene)
    expect(t.bgSprite).toBeNull()
    expect(t.diagramSprite).toBeNull()
    expect(scene.children).toHaveLength(2)
    expect(scene.children[0]).toBe(t.panelFallback)
    expect(scene.children[1]).toBe(t.backButton)
    tapBack(scene)
    expect(backCalls()).toBe(1)
  })

  // ------------------------------------------------------------------
  // Canvas スタブ経路 (TC365-H37): plates.test.ts の Canvas スタブ先例と
  // 同じ流儀で document.createElement('canvas') だけを差し替える。
  // スタブ ctx は filter 文字列を持ち、グラデーションと描画呼び出しを
  // 受け付けるため、焼き込みパネルとフェザーマスクが生成できる。
  // ------------------------------------------------------------------

  function installCanvasStub(): { created: HTMLCanvasElement[] } {
    const created: HTMLCanvasElement[] = []
    const ctx = {
      fillStyle: '',
      globalCompositeOperation: '',
      filter: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    }
    const original = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((
      tag: string,
      options?: ElementCreationOptions
    ) => {
      if (tag === 'canvas') {
        // Pixi の Texture.from は resource の型 (HTMLCanvasElement か)
        // で判定するため、実 canvas 要素の getContext だけを差し替える。
        const el = original('canvas') as HTMLCanvasElement
        el.getContext = (() => ctx) as unknown as typeof el.getContext
        created.push(el)
        return el
      }
      return original(tag, options)
    }) as typeof document.createElement)
    return { created }
  }

  it('TC365-H37a: Canvas が使える環境では図にフェザーマスクが付き、焼き込みパネルが素パネルと差し替わる', () => {
    installCanvasStub()
    const { scene } = makeScene()
    const t = internals(scene)
    expect(t.diagramMask).not.toBeNull()
    expect(t.diagramSprite!.mask).toBe(t.diagramMask)
    expect(t.panelSprite).not.toBeNull()
    expect(t.panelSprite!.visible).toBe(true)
    expect(t.panelFallback!.visible).toBe(false)
    // パネルは howtoLayout の矩形に置かれる。
    const land = howtoLayout(800, 650)
    expect(t.panelSprite!.x).toBe(land.panelX)
    expect(t.panelSprite!.y).toBe(land.panelY)
    expect(t.panelSprite!.width).toBe(land.panelWidth)
    expect(t.panelSprite!.height).toBe(land.panelHeight)
  })

  it('TC365-H37b: Canvas が使える環境で向きを切り替えると bg テクスチャが差し替わり、パネルテクスチャが 1 回だけ再生成される', () => {
    installCanvasStub()
    const fromSpy = vi.spyOn(Texture, 'from')
    const { scene } = makeScene()
    const t = internals(scene)
    expect(t.bgSprite!.texture).toBe(h.wideTex)
    const afterCreate = fromSpy.mock.calls.length
    expect(afterCreate).toBeGreaterThan(0)

    scene.applyLayout(420, 740)
    expect(t.bgSprite!.texture).toBe(h.roomTex)
    // パネルテクスチャの再生成は 1 回 (マスクは生成時のみ)。
    expect(fromSpy.mock.calls.length).toBe(afterCreate + 1)
  })

  it('TC365-H37c: 同一寸法の applyLayout を繰り返してもパネルテクスチャは再生成されない (生成回数スパイ)', () => {
    installCanvasStub()
    const fromSpy = vi.spyOn(Texture, 'from')
    const { scene } = makeScene()
    const afterCreate = fromSpy.mock.calls.length
    scene.applyLayout(800, 650)
    scene.applyLayout(800, 650)
    expect(fromSpy.mock.calls.length).toBe(afterCreate)
  })

  it('TC365-H38: destroy は生成テクスチャ (焼き込みパネル・図フェザーマスク) だけを破棄し、共有テクスチャ (背景プレート・図シート) は破棄しない', () => {
    installCanvasStub()
    const { scene } = makeScene()
    const t = internals(scene)
    expect(t.panelSprite).not.toBeNull()
    expect(t.diagramMask).not.toBeNull()
    const panelTex = t.panelSprite!.texture
    const maskTex = t.diagramMask!.texture
    // 生成テクスチャは共有テクスチャとは別物であることを先に固定する。
    expect(panelTex).not.toBe(h.wideTex)
    expect(panelTex).not.toBe(h.diagramTex)
    expect(maskTex).not.toBe(h.diagramTex)
    expect(panelTex.destroyed).toBe(false)
    expect(maskTex.destroyed).toBe(false)
    scene.destroy()
    expect(panelTex.destroyed).toBe(true)
    expect(maskTex.destroyed).toBe(true)
    // 共有アセット (背景プレート両向き・図シート) は破棄されない。
    expect(h.wideTex!.destroyed).toBe(false)
    expect(h.roomTex!.destroyed).toBe(false)
    expect(h.diagramTex!.destroyed).toBe(false)
  })

  it('TC365-H39: Canvas 利用可能かつ図テクスチャ欠落時は、焼き込みパネルが BackButton の直前 (子リストで 1 つ奥) に挿入される', () => {
    h.diagram = null
    installCanvasStub()
    const { scene } = makeScene()
    const t = internals(scene)
    expect(t.diagramSprite).toBeNull()
    expect(t.diagramMask).toBeNull()
    // 図が無くても焼き込みパネルは生成され、素パネルと差し替わる。
    expect(t.panelSprite).not.toBeNull()
    expect(t.panelSprite!.visible).toBe(true)
    expect(t.panelFallback!.visible).toBe(false)
    const backIndex = scene.getChildIndex(t.backButton)
    expect(scene.getChildIndex(t.panelSprite!)).toBe(backIndex - 1)
    expect(scene.children[backIndex - 1]).toBe(t.panelSprite)
    expect(scene.children[scene.children.length - 1]).toBe(t.backButton)
  })
})
