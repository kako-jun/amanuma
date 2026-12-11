/**
 * NextPanel のユニットテスト (Issue #68、ラベル撤去は Issue #73、ピース化は Issue #110)。
 *
 * 次の 2 つのピースを表示するパネルの差し替え契約を固定する:
 * - 両要素が defined かつ表示中と異なる場合だけ差し替える。
 * - 同値の再設定では何もしない (shown の参照が同一のまま)。
 * - 長さ 0 / 1 のキューは throw せず無変更。
 * - 長さ 3 以上は [0] / [1] のみ表示する (現挙動固定)。
 * - ラベルテキストは存在しない (Issue #73 で完全撤去。順序はサイズと
 *   alpha の階層のみで伝える)。
 * - 多セルピースは全セルが枠内に描かれる (Issue #110)。
 *
 * alpha の階層 assertion はプレビュー本体 (フォールバック経路) に対して
 * 従来どおり維持する (G7)。
 *
 * jsdom 環境ではガラスブロックテクスチャが null フォールバックになるため、
 * 数字は Text 経路で表示される。private の shown / Text は型キャストで観測する。
 */
import { describe, expect, it } from 'vitest'
import type { Container, Graphics, Sprite, Text } from 'pixi.js'
import { NextPanel } from './NextPanel'
import { singleCellPiece } from '../game/piece'
import type { QueuedPiece } from '../types/GameState'

interface NextPanelInternals {
  shown: [QueuedPiece, QueuedPiece] | null
  nextSprite: Sprite
  next2Sprite: Sprite
  nextText: Text
  next2Text: Text
  nextFallback: Graphics
  next2Fallback: Graphics
}

function internals(panel: NextPanel): NextPanelInternals {
  return panel as unknown as NextPanelInternals
}

/** パネル配下の全 Text の文字列を集める (ラベル不在の確認用)。 */
function collectTexts(container: Container): string[] {
  const texts: string[] = []
  for (const child of container.children) {
    const maybeText = child as unknown as Partial<Text>
    if (typeof maybeText.text === 'string') texts.push(maybeText.text)
    const maybeContainer = child as unknown as Partial<Container>
    if (Array.isArray(maybeContainer.children)) {
      texts.push(...collectTexts(child))
    }
  }
  return texts
}

describe('NextPanel.setQueue', () => {
  it('G1: setQueue([3, 5] のピース) で 1 つ目=3・2 つ目=5 を表示し、ラベルテキストは存在しない', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    // ラベル用フィールド自体が存在しない (Issue #73 で完全撤去)。
    expect('nextLabel' in p).toBe(false)
    expect('next2Label' in p).toBe(false)

    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    expect(p.shown).toEqual([singleCellPiece(3), singleCellPiece(5)])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('5')
    // 配下の Text はブロックの数字だけで、ラベル文字列は含まれない。
    const texts = collectTexts(panel)
    expect(texts).toEqual(['3', '5'])
    expect(texts).not.toContain('NEXT')
    expect(texts).not.toContain('ON DECK')
    expect(texts).not.toContain('次')
    expect(texts).not.toContain('その次')
    panel.destroy({ children: true })
  })

  it('G8: プレビューの位置とサイズは縦リズム仕様どおり (1つ目 y=22/40px、2つ目 y=100/32px・中央寄せ x=4)', () => {
    // DESIGN.md: 縦リズムはラベル付きレイアウトから不変 (1つ目上端 22px、
    // 2つ目上端 100px)。2つ目は 40px 幅の中で中央寄せ (x=4)。
    // 1 セルピースでは Issue #110 以前と寸法が完全に一致する。
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    expect(p.nextSprite.x).toBe(0)
    expect(p.nextSprite.y).toBe(22)
    expect(p.nextSprite.width).toBe(40)
    expect(p.nextSprite.height).toBe(40)
    expect(p.nextFallback.x).toBe(0)
    expect(p.nextFallback.y).toBe(22)
    expect(p.next2Sprite.x).toBe(4)
    expect(p.next2Sprite.y).toBe(100)
    expect(p.next2Sprite.width).toBe(32)
    expect(p.next2Sprite.height).toBe(32)
    expect(p.next2Fallback.x).toBe(4)
    expect(p.next2Fallback.y).toBe(100)
    panel.destroy({ children: true })
  })

  it('G2: 同じピースの再 setQueue では shown の参照が同一のまま (再描画なし)', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    const before = p.shown
    // 別オブジェクトでも同値なら差し替えない (署名で判定する)。
    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    expect(p.shown).toBe(before)
    panel.destroy({ children: true })
  })

  it('G3: 片方だけ変化したら shown が更新され表示も追随する', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    const before = p.shown
    panel.setQueue([singleCellPiece(3), singleCellPiece(7)])
    expect(p.shown).not.toBe(before)
    expect(p.shown).toEqual([singleCellPiece(3), singleCellPiece(7)])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('7')
    panel.destroy({ children: true })
  })

  it('G4: setQueue([]) と setQueue([3]) は throw せず表示は不変', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    // 初期状態 (shown=null) でも throw しない。
    expect(() => panel.setQueue([])).not.toThrow()
    expect(() => panel.setQueue([singleCellPiece(3)])).not.toThrow()
    expect(p.shown).toBeNull()

    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
    const before = p.shown
    expect(() => panel.setQueue([])).not.toThrow()
    expect(() => panel.setQueue([singleCellPiece(3)])).not.toThrow()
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
    panel.setQueue([
      singleCellPiece(2),
      singleCellPiece(4),
      singleCellPiece(6),
    ])
    expect(p.shown).toEqual([singleCellPiece(2), singleCellPiece(4)])
    expect(p.nextText.text).toBe('2')
    expect(p.next2Text.text).toBe('4')
    panel.destroy({ children: true })
  })

  it('G7: フォールバック経路でも 2 つ目は alpha 0.85 で 1 つ目は 1 (Sprite 経路と階層を揃える)', () => {
    // jsdom ではテクスチャが null になり Graphics + 数字 Text の
    // フォールバック経路が使われる。そちらにも alpha 階層が適用される
    // ことを固定する (Issue #68 レビュー nit)。
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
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

  it('G9: 多セルピース (ドミノ) は全セルの数字が枠内に表示される (Issue #110)', () => {
    const panel = new NextPanel()
    const domino: QueuedPiece = {
      shape: 'domino',
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 6, dCol: 1, dRow: 0 },
      ],
    }
    panel.setQueue([domino, singleCellPiece(5)])
    const texts = collectTexts(panel).filter(s => s !== '')
    // アンカー (2) + 残りセル (6) + 2 つ目 (5) の 3 つの数字が見える。
    expect(texts).toEqual(expect.arrayContaining(['2', '6', '5']))
    expect(texts).toHaveLength(3)
    panel.destroy({ children: true })
  })
})

describe('NextPanel の多セルピース表示 (Issue #110)', () => {
  /** パネル配下の表示中 Text を {text, x, y} で集める。 */
  function collectVisibleTexts(
    container: Container
  ): { text: string; x: number; y: number }[] {
    const out: { text: string; x: number; y: number }[] = []
    for (const child of container.children) {
      const maybeText = child as unknown as Partial<Text> & {
        visible?: boolean
        x?: number
        y?: number
      }
      if (
        typeof maybeText.text === 'string' &&
        maybeText.text !== '' &&
        maybeText.visible === true
      ) {
        out.push({
          text: maybeText.text,
          x: maybeText.x ?? 0,
          y: maybeText.y ?? 0,
        })
      }
      const maybeContainer = child as unknown as Partial<Container>
      if (Array.isArray(maybeContainer.children)) {
        out.push(...collectVisibleTexts(child))
      }
    }
    return out
  }

  it('NP-M1: キュー [l, straight] の全 6 セルの数字が各プレビュー枠内に表示される', () => {
    const panel = new NextPanel()
    const lPiece: QueuedPiece = {
      shape: 'l',
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    const straightPiece: QueuedPiece = {
      shape: 'straight',
      cells: [
        { value: 4, dCol: 0, dRow: 0 },
        { value: 5, dCol: 1, dRow: 0 },
        { value: 6, dCol: 2, dRow: 0 },
      ],
    }
    panel.setQueue([lPiece, straightPiece])

    const texts = collectVisibleTexts(panel)
    // 6 セル全ての数字 (互いに distinct) がちょうど 1 つずつ見える。
    expect(texts.map(t => t.text).sort()).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
    ])
    // 枠外にはみ出た数字は無い: 1 つ目の枠は x∈[0,40] / y∈[22,62]、
    // 2 つ目の枠は x∈[4,36] / y∈[100,132] (G8 の縦リズム仕様)。
    for (const t of texts) {
      if (t.y < 80) {
        expect(t.x).toBeGreaterThanOrEqual(0)
        expect(t.x).toBeLessThanOrEqual(40)
        expect(t.y).toBeGreaterThanOrEqual(22)
        expect(t.y).toBeLessThanOrEqual(62)
      } else {
        expect(t.x).toBeGreaterThanOrEqual(4)
        expect(t.x).toBeLessThanOrEqual(36)
        expect(t.y).toBeGreaterThanOrEqual(100)
        expect(t.y).toBeLessThanOrEqual(132)
      }
    }
    panel.destroy({ children: true })
  })
})
