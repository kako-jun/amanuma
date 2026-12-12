/**
 * clickableStyle のユニットテスト (Issue #198)。
 *
 * クリック可能なテキストの共有スタイル (タイトルメニュー画像と同じ
 * 書体・白・シアングロー) の定数と factory の出力を固定する。
 */
import { describe, expect, it } from 'vitest'
import type { TextStyle } from 'pixi.js'
import {
  CLICKABLE_FILL,
  CLICKABLE_FONT_FAMILY,
  CLICKABLE_FONT_WEIGHT,
  CLICKABLE_GLOW_ALPHA,
  CLICKABLE_GLOW_BLUR_RATIO,
  CLICKABLE_GLOW_COLOR,
  CLICKABLE_HOVER_GLOW_ALPHA,
  CLICKABLE_HOVER_GLOW_BLUR_RATIO,
  CLICKABLE_LETTER_SPACING,
  clickableHoverTextStyle,
  clickableTextStyle,
} from './clickableStyle'
import { UI_TEXT_PRIMARY } from '../constants/colors'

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

describe('clickableStyle (Issue #198)', () => {
  it('CS198-T01: フォントスタックは完全一致、weight は 700、letterSpacing は 0', () => {
    expect(CLICKABLE_FONT_FAMILY).toBe(
      "'Noto Sans CJK JP', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', 'Yu Gothic', sans-serif"
    )
    expect(CLICKABLE_FONT_WEIGHT).toBe('700')
    expect(CLICKABLE_LETTER_SPACING).toBe(0)
  })

  it('CS198-T02: 塗りは 0xffffff かつ UI_TEXT_PRIMARY、グロー色は 0xa5e8fa', () => {
    expect(CLICKABLE_FILL).toBe(0xffffff)
    expect(CLICKABLE_FILL).toBe(UI_TEXT_PRIMARY)
    expect(CLICKABLE_GLOW_COLOR).toBe(0xa5e8fa)
  })

  it('CS198-T03: グロー blur 比率は 14/128、hover はその 2 倍、alpha は 0.6 / 0.95', () => {
    expect(CLICKABLE_GLOW_BLUR_RATIO).toBe(14 / 128)
    expect(CLICKABLE_HOVER_GLOW_BLUR_RATIO).toBe(CLICKABLE_GLOW_BLUR_RATIO * 2)
    expect(CLICKABLE_GLOW_ALPHA).toBe(0.6)
    expect(CLICKABLE_HOVER_GLOW_ALPHA).toBe(0.95)
  })

  it('CS198-T04: clickableTextStyle(20) は共有スタイルで blur は 2.1875', () => {
    const style = clickableTextStyle(20)
    expectClickable(style, 20)
    const s = style.dropShadow as { blur: number } | null
    expect(s?.blur).toBeCloseTo(2.1875, 5)
  })

  it('CS198-T05: clickableTextStyle(16) の blur は 1.75', () => {
    const style = clickableTextStyle(16)
    expectClickable(style, 16)
    const s = style.dropShadow as { blur: number } | null
    expect(s?.blur).toBeCloseTo(1.75, 5)
  })

  it('CS198-T06: clickableHoverTextStyle は blur と alpha を強め、塗りは純白のまま', () => {
    const hover20 = clickableHoverTextStyle(20)
    expectClickable(hover20, 20, true)
    const s20 = hover20.dropShadow as { blur: number } | null
    expect(s20?.blur).toBeCloseTo(4.375, 5)
    expect(hover20.fill).toBe(0xffffff)

    const hover16 = clickableHoverTextStyle(16)
    expectClickable(hover16, 16, true)
    const s16 = hover16.dropShadow as { blur: number } | null
    expect(s16?.blur).toBeCloseTo(3.5, 5)
  })

  it("CS198-T07: align の既定は 'center' で、{align:'left'} は両 factory で尊重される", () => {
    expect(clickableTextStyle(20).align).toBe('center')
    expect(clickableHoverTextStyle(20).align).toBe('center')
    expect(clickableTextStyle(20, { align: 'left' }).align).toBe('left')
    expect(clickableHoverTextStyle(20, { align: 'left' }).align).toBe('left')
  })

  it('CS198-T08: clickableTextStyle(20) の 2 回の呼び出しは別インスタンスでフィールドは等しい', () => {
    const a = clickableTextStyle(20)
    const b = clickableTextStyle(20)
    expect(a).not.toBe(b)
    expect(b.fontFamily).toBe(a.fontFamily)
    expect(b.fontSize).toBe(a.fontSize)
    expect(b.fontWeight).toBe(a.fontWeight)
    expect(b.fill).toBe(a.fill)
    expect(b.letterSpacing).toBe(a.letterSpacing)
    expect(b.align).toBe(a.align)
    const sa = a.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    const sb = b.dropShadow as {
      color: unknown
      alpha: number
      blur: number
      angle: number
      distance: number
    } | null
    expect(sb?.color).toBe(sa?.color)
    expect(sb?.alpha).toBe(sa?.alpha)
    expect(sb?.blur).toBe(sa?.blur)
    expect(sb?.angle).toBe(sa?.angle)
    expect(sb?.distance).toBe(sa?.distance)
  })
})
