/**
 * BackButton のユニットテスト (Issue #134)。
 *
 * 左上の「戻る」は素のテキスト (枠・塗りなし) で、タップで呼び出し側の
 * コールバックを 1 回だけ叩くこと、hover で下線が出ることを固定する。
 * pointertap は対象の Text へ直接 emit する方式 (OptionsScene.test.ts と同じ)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Graphics, Rectangle, Text, type FederatedPointerEvent } from 'pixi.js'
import { BackButton } from './BackButton'
import { BACK_BUTTON_HIT_WIDTH_PX, BACK_BUTTON_ROW_HEIGHT_PX } from './layout'

describe('BackButton (Issue #134)', () => {
  const buttons: BackButton[] = []

  afterEach(() => {
    for (const b of buttons.splice(0)) {
      if (!b.destroyed) b.destroy()
    }
  })

  function makeButton(): {
    button: BackButton
    onTap: ReturnType<typeof vi.fn>
  } {
    const onTap = vi.fn()
    const button = new BackButton(onTap)
    buttons.push(button)
    return { button, onTap }
  }

  function labelOf(button: BackButton): Text {
    const label = button.children.find(c => c instanceof Text)
    if (!label) throw new Error('label Text not found')
    return label as Text
  }

  function underlineOf(button: BackButton): Graphics {
    const g = button.children.find(c => c instanceof Graphics)
    if (!g) throw new Error('underline Graphics not found')
    return g as Graphics
  }

  it('BB134-T01: ラベルは「戻る」の素テキストで、タップ判定は行高 46px', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    expect(label.text).toBe('戻る')
    const hit = label.hitArea as Rectangle | null
    expect(hit?.height).toBe(BACK_BUTTON_ROW_HEIGHT_PX)
    expect(hit?.width).toBe(BACK_BUTTON_HIT_WIDTH_PX)
  })

  it('BB134-T02: タップで onTap が呼ばれる', () => {
    const { button, onTap } = makeButton()
    labelOf(button).emit('pointertap', {} as FederatedPointerEvent)
    expect(onTap).toHaveBeenCalledTimes(1)
  })

  it('BB134-T03: hover で下線が出て、離れると消える', () => {
    const { button } = makeButton()
    const label = labelOf(button)
    const underline = underlineOf(button)
    expect(underline.alpha).toBe(0)
    label.emit('pointerover', {} as FederatedPointerEvent)
    expect(underline.alpha).toBeCloseTo(0.85)
    label.emit('pointerout', {} as FederatedPointerEvent)
    expect(underline.alpha).toBe(0)
  })
})
