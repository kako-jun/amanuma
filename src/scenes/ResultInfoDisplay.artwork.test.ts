/**
 * ResultInfoDisplay の画像経路テスト (Issue #228, デザイン N2)。
 *
 * nixie テクスチャ getter をモックしてセンチネルを返すことで、
 * renderMode が 'artwork' になり値が Nixie グリフ行で描かれる配線を
 * 固定する (フォールバック経路は ResultInfoDisplay.test.ts)。
 */
import { describe, expect, it, vi } from 'vitest'
import { Container, Sprite, Texture, TextureSource } from 'pixi.js'

vi.mock('../assets/nixie', async importOriginal => {
  const original = await importOriginal<typeof import('../assets/nixie')>()
  const mk = (): Texture =>
    new Texture({
      source: new TextureSource({ width: 96, height: 144 }),
    })
  const digits = Array.from({ length: 10 }, () => mk())
  const single = mk()
  return {
    ...original,
    getNixieDigitTextures: () => digits,
    getNixiePlusTexture: () => single,
    getNixieColonTexture: () => single,
    getNixieDotTexture: () => single,
    getNixieBaseTexture: () => single,
  }
})

import { ResultInfoDisplay } from './ResultInfoDisplay'
import { resultLayout } from './layout'

const layout = resultLayout('landscape')

interface PlacedShape {
  obj: Container
  player: number
  row: number
  kind: string
}
const placedOf = (d: ResultInfoDisplay): PlacedShape[] =>
  (d as unknown as { placed: PlacedShape[] }).placed

describe('ResultInfoDisplay (画像経路, Issue #228)', () => {
  it('N228-I-09: 数字テクスチャが揃うと renderMode は artwork で、値ごとにグリフ行 (Sprite 数 = 文字数) が並ぶ', () => {
    const d = new ResultInfoDisplay(
      [{ elapsedMs: 61001, score: 1200, moves: 7 }],
      layout
    )
    expect(d.renderMode).toBe('artwork')
    const digitRows = placedOf(d).filter(p => p.kind === 'digits')
    expect(digitRows).toHaveLength(3)
    const strings = d.getRowStrings()[0]
    expect(strings).toEqual(['1:01.001', '001200', '007'])
    digitRows.forEach((p, i) => {
      const sprites = p.obj.children.filter(c => c instanceof Sprite)
      expect(sprites.length).toBe(strings[i].length)
    })
    d.destroy()
  })

  it('N228-I-10: 画像経路でも update の明滅で行文字列は変わらず、空の値はグリフ 0 個', () => {
    const d = new ResultInfoDisplay([{ moves: 3 }], layout)
    expect(d.renderMode).toBe('artwork')
    const digitRows = placedOf(d).filter(p => p.kind === 'digits')
    expect(
      digitRows.map(p => p.obj.children.filter(c => c instanceof Sprite).length)
    ).toEqual([0, 0, 3])
    const before = d.getRowStrings()
    d.update(500)
    expect(d.getRowStrings()).toEqual(before)
    d.destroy()
  })
})
