/**
 * ResultScene の背景レイヤー (全面写真 + グレード) の z-order テスト
 * (Issue #97)。
 *
 * 通常の jsdom テストでは getEnvTexture() が null を返し背景レイヤー
 * 自体が作られないため、plates モジュールをモックして実テクスチャを
 * 返し、背景レイヤーが最背面に [Sprite, Graphics] の順で載ることを
 * 固定する (BeakerPlate.test.ts と同じモック方式)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js'

const texState = vi.hoisted(() => ({
  env: null as Texture | null,
}))

vi.mock('../assets/plates', async importOriginal => {
  const orig = await importOriginal<typeof import('../assets/plates')>()
  return {
    ...orig,
    getEnvTexture: () => texState.env,
  }
})

import { ResultScene } from './ResultScene'

function makeTexture(width: number, height: number): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return Texture.from(canvas)
}

describe('ResultScene 背景レイヤーの z-order (Issue #97)', () => {
  const scenes: ResultScene[] = []

  afterEach(() => {
    for (const s of scenes.splice(0)) {
      if (!s.destroyed) s.destroy()
    }
    texState.env?.destroy(true)
    texState.env = null
  })

  it('TC-97-R-15: 背景レイヤーは children[0] の Container で、中身は [Sprite, Graphics] の順、headline より背面にある', () => {
    texState.env = makeTexture(200, 100)
    const scene = new ResultScene({
      kind: 'cleared',
      score: 1200,
      onRestart: () => {},
      onTitle: () => {},
    })
    scenes.push(scene)

    const bgLayer = scene.children[0]
    expect(bgLayer).toBeInstanceOf(Container)
    expect(bgLayer).not.toBeInstanceOf(Text)
    const bgChildren = (bgLayer as Container).children
    expect(bgChildren.length).toBe(2)
    expect(bgChildren[0]).toBeInstanceOf(Sprite)
    expect(bgChildren[1]).toBeInstanceOf(Graphics)

    const headline = (scene as unknown as { headline: Text }).headline
    expect(scene.children.indexOf(bgLayer)).toBeLessThan(
      scene.children.indexOf(headline)
    )
  })
})
