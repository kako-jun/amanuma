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
  }
})

import { ResultInfoDisplay } from './ResultInfoDisplay'
import {
  RESULT_INFO_BLOCK_WIDTH_PX,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  resultInfoLayout,
  resultInfoRowFitScale,
  resultLayout,
} from './layout'
import { NixieGlyphRow } from './NixieScoreDisplay'
import {
  nixieFilamentCoreRightCompensationPx,
  nixieRowLeadingInkInsetPx,
  nixieRowTextWidthPx,
} from '../game/scoreDisplay'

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

/** 描画済みグリフ行の実寸 (スプライト群から測る)。 */
function rowGeometry(p: PlacedShape): {
  width: number
  glyphHeight: number
} {
  const sprites = p.obj.children.filter(c => c instanceof Sprite) as Sprite[]
  expect(sprites.length).toBeGreaterThan(0)
  return {
    width: Math.max(...sprites.map(s => s.x + s.width)),
    glyphHeight: sprites[0].height,
  }
}

describe('ResultInfoDisplay 行フィットの配置 (Issue #271)', () => {
  it('N271-I-01: 100 分 ("100:00.000") の TIME 行はフィット後の寸法 (≈302.56 × ≈43.10) で描かれ、右端はブロック右端・垂直中心は行中心のまま、他行は等倍のまま', () => {
    const d = new ResultInfoDisplay(
      [{ elapsedMs: 6000000, score: 1200, moves: 7 }],
      layout
    )
    expect(d.renderMode).toBe('artwork')
    expect(d.getRowStrings()[0][0]).toBe('100:00.000')
    const blocks = resultInfoLayout(layout, 1)
    const blockRight =
      blocks[0].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2
    const rows = placedOf(d).filter(p => p.kind === 'digits')
    const timeRow = rows.find(p => p.row === 0)!
    const g = rowGeometry(timeRow)
    // フィット後の寸法: スケール ≈0.89792、幅 ≈302.56、高さ ≈43.10
    // (等倍の 48 ではない)。
    expect(g.glyphHeight).toBeCloseTo(43.09995, 4)
    expect(g.glyphHeight).not.toBeCloseTo(RESULT_INFO_GLYPH_HEIGHT_PX, 4)
    expect(g.width).toBeCloseTo(302.5617, 4)
    expect(g.width).toBeCloseTo(
      nixieRowTextWidthPx('100:00.000', RESULT_INFO_GLYPH_HEIGHT_PX) *
        resultInfoRowFitScale('100:00.000'),
      6
    )
    // 右セル端はブロック右端に固定。
    expect(timeRow.obj.x + g.width).toBeCloseTo(blockRight, 6)
    // 垂直中心は行中心 y に保たれる (上端 = 中心 − 高さ/2)。
    expect(timeRow.obj.y + g.glyphHeight / 2).toBeCloseTo(
      blocks[0].rowCenterYs[0],
      6
    )
    // 基準以下の SCORE / MOVES 行は等倍 (48) のまま。
    for (const p of rows.filter(r => r.row > 0)) {
      expect(rowGeometry(p).glyphHeight).toBeCloseTo(
        RESULT_INFO_GLYPH_HEIGHT_PX,
        10
      )
    }
    d.destroy()
  })

  it('N271-I-02: 99 分 ("99:59.999") の TIME 行は従来通り等倍 48px・幅 301.12 で右端アンカーされる (境界の恒等性)', () => {
    const d = new ResultInfoDisplay([{ elapsedMs: 5999999 }], layout)
    expect(d.getRowStrings()[0][0]).toBe('99:59.999')
    const blocks = resultInfoLayout(layout, 1)
    const blockRight =
      blocks[0].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2
    const timeRow = placedOf(d).find(p => p.kind === 'digits' && p.row === 0)!
    const g = rowGeometry(timeRow)
    expect(g.glyphHeight).toBeCloseTo(RESULT_INFO_GLYPH_HEIGHT_PX, 10)
    expect(g.width).toBeCloseTo(301.12, 6)
    expect(timeRow.obj.x).toBeCloseTo(blockRight - 301.12, 6)
    expect(timeRow.obj.y).toBeCloseTo(
      blocks[0].rowCenterYs[0] - RESULT_INFO_GLYPH_HEIGHT_PX / 2,
      6
    )
    d.destroy()
  })

  it('N271-I-03: 対戦で両者 100 分でも中央クリアランスが保たれる (P2 の先頭インクは中央線を越えず、P1/P2 のインク間隔は正)', () => {
    const d = new ResultInfoDisplay(
      [{ elapsedMs: 6000000 }, { elapsedMs: 6000000 }],
      layout
    )
    expect(d.getRowStrings().map(s => s[0])).toEqual([
      '100:00.000',
      '100:00.000',
    ])
    const blocks = resultInfoLayout(layout, 2)
    const timeRows = placedOf(d)
      .filter(p => p.kind === 'digits' && p.row === 0)
      .sort((a, b) => a.player - b.player)
    expect(timeRows).toHaveLength(2)
    const geoms = timeRows.map(rowGeometry)
    for (const g of geoms) expect(g.glyphHeight).toBeCloseTo(43.09995, 4)
    // P2 行の先頭インク開始 = 行左端 + フィット後高さでの先頭内余白。
    const p2 = timeRows[1]
    const p2InkStart =
      p2.obj.x +
      nixieRowLeadingInkInsetPx('100:00.000', geoms[1].glyphHeight)
    expect(p2InkStart).toBeCloseTo(40.2133, 4)
    expect(p2InkStart).toBeGreaterThan(0)
    // P2 のブロック左端基準では基準行と同じ +28.2133 (ブロック左端は
    // 中心 +172 − 160 = +12)。
    const p2BlockLeft = blocks[1].centerX - RESULT_INFO_BLOCK_WIDTH_PX / 2
    expect(p2InkStart - p2BlockLeft).toBeCloseTo(28.2133, 4)
    // P1 行の末尾インク端 (右端 − 右アンカー補正量) との間隔は正。
    const p1 = timeRows[0]
    const p1InkEnd =
      p1.obj.x +
      geoms[0].width -
      nixieFilamentCoreRightCompensationPx(
        '100:00.000',
        geoms[0].glyphHeight
      )
    expect(p1InkEnd).toBeCloseTo(-19.7819, 4)
    expect(p2InkStart - p1InkEnd).toBeCloseTo(59.9953, 4)
    expect(p2InkStart - p1InkEnd).toBeGreaterThan(0)
    d.destroy()
  })

  it('N271-I-04: nixieRowTextWidthPx は描画側 GlyphRow の実幅と一致する (数字・コロン・ドット・スラッシュ混じり)', () => {
    const row = new NixieGlyphRow()
    for (const t of [
      '99:59.999',
      '100:00.000',
      '1000:00.000',
      '07/10',
      '12/34',
      '999999',
      '0:00.000',
      '3.5',
    ]) {
      row.setText(t, RESULT_INFO_GLYPH_HEIGHT_PX)
      expect(row.width).toBeCloseTo(
        nixieRowTextWidthPx(t, RESULT_INFO_GLYPH_HEIGHT_PX),
        10
      )
    }
    // 高さ 22 でも一致する (幅は高さに線形)。
    row.setText('99:59.999', 22)
    expect(row.width).toBeCloseTo(nixieRowTextWidthPx('99:59.999', 22), 10)
  })
})
