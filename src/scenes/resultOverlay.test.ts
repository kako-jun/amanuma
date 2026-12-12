/**
 * リザルトオーバーレイの純粋判定テスト (Issue #150)。
 *
 * 対象は `src/scenes/resultOverlay.ts` の純粋関数のみ:
 * - `resultOverlayBaseFor`: 決着時点のアクティブシーン → 土台シーン。
 * - `boardVisibilityForScene`: シーン状態ごとの盤面可視の一括判定。
 * - `layoutSceneKeyForResult`: レイアウト判定の基準シーンキー。
 * - `RESULT_OVERLAY_DIM_ALPHA`: 暗転の不透明度。
 *
 * main.ts 側の配線 (オーバーレイ生成・破棄・可視の適用) は
 * bootstrap() クロージャ内にあり import できないため、main.test.ts の
 * 静的ガード (BB150-S01〜S05) で別途固定する。
 */
import { describe, expect, it } from 'vitest'
import {
  RESULT_OVERLAY_DIM_ALPHA,
  boardVisibilityForScene,
  layoutSceneKeyForResult,
  resultOverlayBaseFor,
  type ResultOverlayBase,
} from './resultOverlay'

describe('resultOverlayBaseFor (Issue #150)', () => {
  it('TC-150-24: versus → versus、single → single、それ以外は single に倒す', () => {
    expect(resultOverlayBaseFor('versus')).toBe('versus')
    expect(resultOverlayBaseFor('single')).toBe('single')
    // 決着が起きないシーンから呼ばれた場合の防御的な既定。
    expect(resultOverlayBaseFor('title')).toBe('single')
    expect(resultOverlayBaseFor('options')).toBe('single')
    expect(resultOverlayBaseFor('result')).toBe('single')
    expect(resultOverlayBaseFor('some-arbitrary-key')).toBe('single')
    expect(resultOverlayBaseFor('')).toBe('single')
  })
})

describe('boardVisibilityForScene (Issue #150)', () => {
  const bases: (ResultOverlayBase | null)[] = ['single', 'versus', null]

  it('TC-150-25: single シーンでは土台によらずシングル盤面だけが見える', () => {
    for (const base of bases) {
      expect(boardVisibilityForScene('single', base)).toEqual({
        single: true,
        versus: false,
      })
    }
  })

  it('TC-150-25: versus シーンでは土台によらず対戦盤面だけが見える', () => {
    for (const base of bases) {
      expect(boardVisibilityForScene('versus', base)).toEqual({
        single: false,
        versus: true,
      })
    }
  })

  it('TC-150-25: result シーンでは土台の盤面だけがリザルトの下に残る', () => {
    expect(boardVisibilityForScene('result', 'single')).toEqual({
      single: true,
      versus: false,
    })
    expect(boardVisibilityForScene('result', 'versus')).toEqual({
      single: false,
      versus: true,
    })
    // 土台が無い (オーバーレイ未生成) リザルトではどちらの盤面も見えない。
    expect(boardVisibilityForScene('result', null)).toEqual({
      single: false,
      versus: false,
    })
  })

  it('TC-150-25: title / options では土台が残っていても両盤面とも見えない', () => {
    for (const key of ['title', 'options']) {
      for (const base of bases) {
        expect(boardVisibilityForScene(key, base)).toEqual({
          single: false,
          versus: false,
        })
      }
    }
  })
})

describe('layoutSceneKeyForResult (Issue #150)', () => {
  it('TC-150-26: result では土台シーンを返し、土台が無ければ result のまま', () => {
    expect(layoutSceneKeyForResult('result', 'versus')).toBe('versus')
    expect(layoutSceneKeyForResult('result', 'single')).toBe('single')
    expect(layoutSceneKeyForResult('result', null)).toBe('result')
  })

  it('TC-150-26: result 以外のキーは土台によらずそのまま通す', () => {
    const bases: (ResultOverlayBase | null)[] = ['single', 'versus', null]
    for (const key of ['single', 'versus', 'title', 'options']) {
      for (const base of bases) {
        expect(layoutSceneKeyForResult(key, base)).toBe(key)
      }
    }
  })
})

describe('RESULT_OVERLAY_DIM_ALPHA (Issue #150)', () => {
  it('TC-150-27: 暗転の不透明度は 0.55 で、盤面が透ける範囲 (0, 1) にある', () => {
    expect(RESULT_OVERLAY_DIM_ALPHA).toBe(0.55)
    expect(RESULT_OVERLAY_DIM_ALPHA).toBeGreaterThan(0)
    expect(RESULT_OVERLAY_DIM_ALPHA).toBeLessThan(1)
  })
})
