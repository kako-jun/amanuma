/**
 * NextPanel のユニットテスト (Issue #68)。
 *
 * 「NEXT」「ON DECK」の 2 つを表示するパネルの差し替え契約を固定する:
 * - 両要素が defined かつ表示中と異なる場合だけ差し替える。
 * - 同値の再設定では何もしない (shown の参照が同一のまま)。
 * - 長さ 0 / 1 のキューは throw せず無変更。
 * - 長さ 3 以上は [0] / [1] のみ表示する (現挙動固定)。
 *
 * jsdom 環境ではガラスブロックテクスチャが null フォールバックになるため、
 * 数字は Text 経路で表示される。private の shown / Text は型キャストで観測する。
 */
import { describe, expect, it } from 'vitest'
import type { Graphics, Text } from 'pixi.js'
import { NextPanel } from './NextPanel'
import type { BlockValue } from '../types/GameState'

interface NextPanelInternals {
  shown: [BlockValue, BlockValue] | null
  nextLabel: Text
  next2Label: Text
  nextText: Text
  next2Text: Text
  nextFallback: Graphics
  next2Fallback: Graphics
}

function internals(panel: NextPanel): NextPanelInternals {
  return panel as unknown as NextPanelInternals
}

describe('NextPanel.setQueue', () => {
  it('G1: setQueue([3, 5]) で「NEXT」=3・「ON DECK」=5 を表示し、ラベル文字列が一致する', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    expect(p.nextLabel.text).toBe('NEXT')
    expect(p.next2Label.text).toBe('ON DECK')

    panel.setQueue([3, 5])
    expect(p.shown).toEqual([3, 5])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('G2: 同じ値の再 setQueue では shown の参照が同一のまま (再描画なし)', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([3, 5])
    const before = p.shown
    panel.setQueue([3, 5])
    expect(p.shown).toBe(before)
    panel.destroy({ children: true })
  })

  it('G3: 片方だけ変化したら shown が更新され表示も追随する', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([3, 5])
    const before = p.shown
    panel.setQueue([3, 7])
    expect(p.shown).not.toBe(before)
    expect(p.shown).toEqual([3, 7])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('7')
    panel.destroy({ children: true })
  })

  it('G4: setQueue([]) と setQueue([3]) は throw せず表示は不変', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    // 初期状態 (shown=null) でも throw しない。
    expect(() => panel.setQueue([])).not.toThrow()
    expect(() => panel.setQueue([3])).not.toThrow()
    expect(p.shown).toBeNull()

    panel.setQueue([3, 5])
    const before = p.shown
    expect(() => panel.setQueue([])).not.toThrow()
    expect(() => panel.setQueue([3])).not.toThrow()
    expect(p.shown).toBe(before)
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('G5 (現挙動固定・防御経路の仕様): 長さ3のキューは [2] を無視して [0] / [1] のみ表示する', () => {
    // 防御経路の仕様: nextBlocks は常に長さ2が不変条件 (生成元が保証) で、
    // setQueue の長さ違いへの寛容な扱いは任意局面への防御として残す。
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([2, 4, 6])
    expect(p.shown).toEqual([2, 4])
    expect(p.nextText.text).toBe('2')
    expect(p.next2Text.text).toBe('4')
    panel.destroy({ children: true })
  })

  it('G7: フォールバック経路でも「ON DECK」は alpha 0.85 で「NEXT」は 1 (Sprite 経路と階層を揃える)', () => {
    // jsdom ではテクスチャが null になり Graphics + 数字 Text の
    // フォールバック経路が使われる。そちらにも alpha 階層が適用される
    // ことを固定する (Issue #68 レビュー nit)。
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([3, 5])
    expect(p.nextFallback.alpha).toBe(1)
    expect(p.nextText.alpha).toBe(1)
    expect(p.next2Fallback.alpha).toBe(0.85)
    expect(p.next2Text.alpha).toBe(0.85)
    panel.destroy({ children: true })
  })

  it('G6: 初期状態では数字テキストが空で shown は null', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    expect(p.shown).toBeNull()
    expect(p.nextText.text).toBe('')
    expect(p.next2Text.text).toBe('')
    panel.destroy({ children: true })
  })
})
