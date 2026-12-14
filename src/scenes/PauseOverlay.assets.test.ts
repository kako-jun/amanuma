/**
 * PauseOverlay の見出し画像 (実テクスチャ) 経路のテスト (Issue #43)。
 *
 * 通常の PauseOverlay.test.ts はテクスチャ未読み込み (null) の jsdom
 * 環境で Text フォールバックを固定する。ここでは plates モジュールを
 * モックし、センチネルテクスチャを返すことで「テクスチャがある場合」
 * の主経路 (Sprite 見出し / 表示高さ 64px + 幅キャップ landscape 720 /
 * portrait 380 のスケール) を固定する
 * (OptionsScene.assets.test.ts と同じ流儀)。
 *
 * モックは importOriginal の spread が必須: layout.ts 等が plates から
 * 定数を import するため、丸ごと差し替えると壊れる。
 *
 * センチネルの寸法はコミット済み PNG の実寸に揃えてある:
 * pause-heading-en 948×308。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Sprite, Text, Texture, TextureSource } from 'pixi.js'

/** モックとテスト本体で共有する可変状態 (vi.hoisted)。 */
const h = vi.hoisted(() => ({
  /** センチネル本体 (モック factory が生成して格納する)。 */
  tex: null as Texture | null,
  /** getter が null を返すかどうか。 */
  nullFor: false as boolean,
  /** 差し替えテクスチャ (寸法系テスト用)。 */
  custom: null as Texture | null,
  /** getter の呼び出し記録。 */
  calls: [] as string[],
}))

vi.mock('../assets/plates', async importOriginal => {
  const pixi = await import('pixi.js')
  const mk = (width: number, height: number): Texture =>
    new pixi.Texture({
      source: new pixi.TextureSource({ width, height }),
    })
  const tex: Texture = mk(948, 308)
  h.tex = tex
  const original = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...original,
    getPauseHeadingTexture: () => {
      h.calls.push('called')
      if (h.nullFor) return null
      return h.custom ?? tex
    },
  }
})

import {
  PAUSE_HEADING_DISPLAY_HEIGHT_PX,
  PauseOverlay,
} from './PauseOverlay'

interface Internals {
  heading: Sprite | Text
}
const internals = (o: PauseOverlay): Internals =>
  o as unknown as Internals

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

describe('PauseOverlay (モック済みポーズ見出し画像, Issue #43)', () => {
  const overlays: PauseOverlay[] = []

  beforeEach(() => {
    h.nullFor = false
    h.custom = null
    h.calls = []
  })

  afterEach(() => {
    for (const o of overlays.splice(0)) {
      if (!o.destroyed) o.destroy({ children: true })
    }
  })

  function makeOverlay(): PauseOverlay {
    const overlay = new PauseOverlay()
    overlays.push(overlay)
    return overlay
  }

  function headingSprite(o: PauseOverlay): Sprite {
    const heading = internals(o).heading
    expect(heading).toBeInstanceOf(Sprite)
    return heading as Sprite
  }

  it('P43-S01: 見出しは Sprite でセンチネルテクスチャを持ち、getter 呼び出しは構築時の 1 回、anchor (0.5, 0.5) / 中央配置 / 非インタラクティブで、子孫 Text に PAUSE 文言は無い', () => {
    const overlay = makeOverlay()
    const heading = headingSprite(overlay)
    expect(heading.texture).toBe(h.tex!)
    expect(h.calls).toEqual(['called'])
    expect(heading.anchor.x).toBe(0.5)
    expect(heading.anchor.y).toBe(0.5)
    expect(heading.x).toBe(0)
    expect(heading.y).toBe(0)
    expect(heading.eventMode).toBe('none')
    expect(collectTextStrings(overlay)).not.toContain('PAUSE')
    // Sprite 経路でも初期状態は非表示。
    expect(overlay.visible).toBe(false)
    expect(overlay.isPausedShown).toBe(false)
  })

  it('P43-S02: センチネル (948×308) は既定 landscape で scale = 64/308、表示高さ 64、表示幅 ≈197 は上限 720 未満', () => {
    const overlay = makeOverlay()
    const heading = headingSprite(overlay)
    const tex = h.tex!
    expect(PAUSE_HEADING_DISPLAY_HEIGHT_PX).toBe(64)
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(tex.height * heading.scale.y).toBeCloseTo(64, 10)
    expect(tex.width * heading.scale.x).toBeCloseTo((948 * 64) / 308, 8)
    expect(tex.width * heading.scale.x).toBeLessThan(720)
  })

  it('P43-S03: portrait でも scale = 64/308 で表示高さ 64、表示幅は上限 380 未満、往復しても冪等に戻る', () => {
    const overlay = makeOverlay()
    const heading = headingSprite(overlay)
    const tex = h.tex!
    const landscapeScale = heading.scale.x

    overlay.layout(420, 740, 'portrait')
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(tex.height * heading.scale.y).toBeCloseTo(64, 10)
    expect(tex.width * heading.scale.x).toBeLessThan(380)
    expect(heading.x).toBe(0)
    expect(heading.y).toBe(0)

    overlay.layout(420, 740, 'portrait')
    expect(heading.scale.x).toBeCloseTo(64 / 308, 12)
    overlay.layout(800, 650, 'landscape')
    expect(heading.scale.x).toBe(landscapeScale)
  })

  it('P43-S04: 合成センチネル 3000×100 では幅キャップが効く (landscape 720/3000、portrait 380/3000) ため表示高さは 64 未満になる', () => {
    h.custom = new Texture({
      source: new TextureSource({ width: 3000, height: 100 }),
    })
    const overlay = makeOverlay()
    const heading = headingSprite(overlay)
    // landscape: min(64/100, 720/3000) = 720/3000。
    expect(heading.scale.x).toBeCloseTo(720 / 3000, 12)
    expect(heading.scale.y).toBe(heading.scale.x)
    expect(3000 * heading.scale.x).toBeCloseTo(720, 8)
    expect(100 * heading.scale.y).toBeLessThan(64)
    // portrait: min(64/100, 380/3000) = 380/3000。
    overlay.layout(420, 740, 'portrait')
    expect(heading.scale.x).toBeCloseTo(380 / 3000, 12)
    expect(3000 * heading.scale.x).toBeCloseTo(380, 8)
    expect(100 * heading.scale.y).toBeLessThan(64)
  })

  it('P43-S05: 0 サイズテクスチャでは layout は例外を投げず、scale は据え置きで NaN / Infinity も出ない', () => {
    const overlay = makeOverlay()
    const heading = headingSprite(overlay)
    const before = heading.scale.x
    expect(before).toBeCloseTo(64 / 308, 12)
    heading.texture = { width: 0, height: 0 } as unknown as Texture
    expect(() => {
      overlay.layout(420, 740, 'portrait')
      overlay.layout(800, 650, 'landscape')
    }).not.toThrow()
    expect(heading.scale.x).toBe(before)
    expect(heading.scale.y).toBe(before)
    expect(Number.isFinite(heading.scale.x)).toBe(true)
    expect(Number.isFinite(heading.scale.y)).toBe(true)
  })

  it('P43-F01: テクスチャが null の場合は Text フォールバック (PAUSE) になり、setPaused の切替もそのまま効く', () => {
    h.nullFor = true
    const overlay = makeOverlay()
    const heading = internals(overlay).heading
    expect(heading).toBeInstanceOf(Text)
    expect(heading).not.toBeInstanceOf(Sprite)
    expect((heading as Text).text).toBe('PAUSE')
    overlay.setPaused(true)
    expect(overlay.isPausedShown).toBe(true)
    overlay.setPaused(false)
    expect(overlay.isPausedShown).toBe(false)
  })
})
