/**
 * MoonlightRays の単体テスト (Issue #82 第2期)。
 *
 * スケジューリング (待機 → 出現 → 終了 → 次の待機) と、出現中の
 * スプライト姿勢 (表示・alpha) を、固定の出現ファクトリと
 * フェイクテクスチャで検証する。
 */
import { describe, expect, it } from 'vitest'
import type { Texture } from 'pixi.js'
import { MoonlightRays } from './MoonlightRays'
import type { MoonlightAppearance } from './moonlightParams'

function fakeTexture(): Texture {
  return { width: 512, height: 768 } as unknown as Texture
}

const FIXED_APPEARANCE: MoonlightAppearance = {
  durationSec: 2,
  peak: 0.3,
  layers: [
    {
      imageIndex: 0,
      flip: false,
      baseAngleDeg: 0,
      swingDeg: 0,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      saturation: 0.3,
      travelDir: 1,
      gain: 1,
    },
  ],
}

function makeRays(
  overrides: Partial<ConstructorParameters<typeof MoonlightRays>[0]> = {}
): MoonlightRays {
  const rays = new MoonlightRays({
    rng: () => 0.5,
    firstDelaySec: 0.1,
    appearanceFactory: () => FIXED_APPEARANCE,
    textures: () => [fakeTexture(), null, null, null],
    ...overrides,
  })
  rays.setViewSize(800, 650)
  return rays
}

describe('MoonlightRays', () => {
  it('待機中は出現しておらず、スプライトは非表示', () => {
    const rays = makeRays()
    expect(rays.isActive).toBe(false)
    rays.update(50)
    expect(rays.isActive).toBe(false)
    for (const child of rays.children) {
      expect((child as { visible: boolean }).visible).toBe(false)
    }
    rays.destroy()
  })

  it('初回遅延を過ぎると出現が始まり、中盤でスプライトが見える', () => {
    const rays = makeRays()
    rays.update(100) // 初回遅延 0.1 秒を消化 → 出現開始 (t=0)
    expect(rays.isActive).toBe(true)
    rays.update(1000) // t=1 秒: 包絡はプラトー、alpha = peak
    const sprite = rays.children[0] as unknown as {
      visible: boolean
      alpha: number
      blendMode: string
    }
    expect(sprite.visible).toBe(true)
    expect(sprite.alpha).toBeCloseTo(0.3, 5)
    expect(sprite.blendMode).toBe('screen')
    rays.destroy()
  })

  it('出現長を過ぎると終了し、スプライトが消えて待機に戻る', () => {
    const rays = makeRays()
    rays.update(100)
    rays.update(2100) // 2 秒の出現を超過
    expect(rays.isActive).toBe(false)
    for (const child of rays.children) {
      expect((child as { visible: boolean }).visible).toBe(false)
    }
    rays.destroy()
  })

  it('テクスチャが全点 null では出現を始めない', () => {
    const rays = makeRays({ textures: () => [null, null, null, null] })
    rays.update(100)
    rays.update(1000)
    expect(rays.isActive).toBe(false)
    rays.destroy()
  })

  it('2 枚レイヤーの出現では 2 枚目の alpha に gain 0.65 が掛かる', () => {
    const twoLayers: MoonlightAppearance = {
      durationSec: 4,
      peak: 0.3,
      layers: [
        FIXED_APPEARANCE.layers[0],
        { ...FIXED_APPEARANCE.layers[0], imageIndex: 1, gain: 0.65 },
      ],
    }
    const rays = makeRays({
      appearanceFactory: () => twoLayers,
      textures: () => [fakeTexture(), fakeTexture(), null, null],
    })
    rays.update(100)
    rays.update(2000) // t=2 秒 (中点、包絡プラトー)
    const second = rays.children[1] as unknown as {
      visible: boolean
      alpha: number
    }
    expect(second.visible).toBe(true)
    expect(second.alpha).toBeCloseTo(0.3 * 0.65, 5)
    rays.destroy()
  })

  it('deltaMS が 0・負値・NaN では状態が進まない', () => {
    const rays = makeRays()
    rays.update(0)
    rays.update(-16)
    rays.update(Number.NaN)
    expect(rays.isActive).toBe(false)
    rays.destroy()
  })
})
