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
import type { BlockValue, QueuedPiece } from '../types/GameState'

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
  // パネル本体はプレビューを PreviewTrio (slot1 / slot2) で保持する。
  // 観測用に、従来の個別フィールド名へ割り当て直して返す。
  const raw = panel as unknown as {
    shown: [QueuedPiece, QueuedPiece] | null
    slot1: TrioView
    slot2: TrioView
  }
  return {
    // shown は setQueue のたびに差し替わるため、getter でライブに読む。
    get shown() {
      return raw.shown
    },
    nextSprite: raw.slot1.sprite,
    next2Sprite: raw.slot2.sprite,
    nextText: raw.slot1.text,
    next2Text: raw.slot2.text,
    nextFallback: raw.slot1.fallback,
    next2Fallback: raw.slot2.fallback,
  }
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
  it('G1: setQueue([singleCellPiece(3), singleCellPiece(5)] のピース) で 1 つ目=3・2 つ目=5 を表示し、ラベルテキストは存在しない', () => {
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

  it('G4: setQueue([]) と setQueue([singleCellPiece(3)]) は throw せず表示は不変', () => {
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
    panel.setQueue([singleCellPiece(2), singleCellPiece(4), singleCellPiece(6)])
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

/**
 * NextPanel のキュー進行アニメーション (Issue #103)。
 *
 * 純粋関数 (`src/game/nextAnimation.ts`) のポーズが、スプライト /
 * フォールバック Graphics / 数字 Text の 3 点セットへ正しく適用され、
 * アニメーションの開始・完了・割り込み (スナップ)・破棄が契約どおりに
 * 振る舞うことを固定する。定位置ポーズは DESIGN.md の仕様:
 * 1 つ目 {x:0, y:22, size:40, alpha:1}、2 つ目 {x:4, y:100, size:32, alpha:0.85}。
 * スポーン到達点は既定盤面の {x:-156, y:-96, size:48, alpha:1} を注入する。
 *
 * キュー進行は値から推測せず、setQueue の `advanced` シグナルでのみ
 * 開始する (Issue #103 レビュー must-1)。飛行を期待するテストは
 * `advanceQueue` ヘルパー経由でシグナルを渡す。
 */
import type { PreviewPose } from '../game/nextAnimation'

const FIRST_POSE: PreviewPose = { x: 0, y: 22, size: 40, alpha: 1 }
const SECOND_POSE: PreviewPose = { x: 4, y: 100, size: 32, alpha: 0.85 }
const SPAWN_POSE: PreviewPose = { x: -156, y: -96, size: 48, alpha: 1 }
/** 2 つ目の入場開始ポーズ (定位置の 20px 下・透明)。 */
const ENTER_START_POSE: PreviewPose = { x: 4, y: 120, size: 32, alpha: 0 }

interface TrioView {
  sprite: Sprite
  fallback: Graphics
  text: Text
  baseSize: number
  fallbackDrawnSize: number
  value: BlockValue | null
}

interface NextPanelAnimInternals {
  animation: { kind: 'advance' | 'enterSecond'; elapsedMs: number } | null
  flyAttached: boolean
  spawnPose: PreviewPose
  shown: [QueuedPiece, QueuedPiece] | null
  slot1: TrioView
  slot2: TrioView
  fly: TrioView
}

function animInternals(panel: NextPanel): NextPanelAnimInternals {
  return panel as unknown as NextPanelAnimInternals
}

/** ポーズがスプライト・フォールバック・数字 Text の全てに適用されていること。 */
function expectPose(trio: TrioView, pose: PreviewPose): void {
  expect(trio.sprite.x).toBe(pose.x)
  expect(trio.sprite.y).toBe(pose.y)
  expect(trio.sprite.width).toBe(pose.size)
  expect(trio.sprite.height).toBe(pose.size)
  expect(trio.sprite.alpha).toBeCloseTo(pose.alpha, 10)
  expect(trio.fallback.x).toBe(pose.x)
  expect(trio.fallback.y).toBe(pose.y)
  expect(trio.fallback.alpha).toBeCloseTo(pose.alpha, 10)
  // 数字 Text はブロックの中心に置かれる。
  expect(trio.text.x).toBe(pose.x + pose.size / 2)
  expect(trio.text.y).toBe(pose.y + pose.size / 2)
  expect(trio.text.alpha).toBeCloseTo(pose.alpha, 10)
}

/** 静止状態の新規パネル ([3, 5] 表示済み)。 */
function restingPanel(): NextPanel {
  const panel = new NextPanel()
  panel.setQueue([singleCellPiece(3), singleCellPiece(5)])
  return panel
}

/**
 * キュー進行 (スポーン) を伴う setQueue (Issue #103 レビュー must-1)。
 * 進行は値から推測せず `advanced` シグナルで明示するのが現在の契約で、
 * 飛行を期待するテストは全てこの経路を通す。シグナルなしの setQueue は
 * スポーンでない書き換えとして扱われ、値が進行パターンに見えても
 * 飛ばない (S 系テストで固定)。
 */
function advanceQueue(panel: NextPanel, queue: BlockValue[]): void {
  panel.setQueue(
    queue.map(v => singleCellPiece(v)),
    { advanced: true }
  )
}

/** ポーズのスナップショット (ミュータブルな表示オブジェクトから値を抜く)。 */
function snapshotPose(trio: TrioView): {
  x: number
  y: number
  size: number
  alpha: number
  textX: number
  textY: number
} {
  return {
    x: trio.sprite.x,
    y: trio.sprite.y,
    size: trio.sprite.width,
    alpha: trio.sprite.alpha,
    textX: trio.text.x,
    textY: trio.text.y,
  }
}

describe('NextPanel のキュー進行アニメーション (Issue #103)', () => {
  it('B1: 初回表示は即時で、アニメーションなし・飛行用は未接続・両スロット定位置', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('3')
    expect(p.slot2.text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('B2/D2: キュー進行で advance が始まり、飛行用が最前面に付き、Text は 3 つになる', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    expect(p.animation?.kind).toBe('advance')
    expect(panel.isFlightActive()).toBe(true)
    expect(p.flyAttached).toBe(true)
    expect(panel.children.length).toBe(9)
    // 飛行用 3 点セットが最後の子 (最前面)。
    expect(panel.children[6]).toBe(p.fly.sprite)
    expect(panel.children[7]).toBe(p.fly.fallback)
    expect(panel.children[8]).toBe(p.fly.text)
    expect(p.fly.text.text).toBe('3')
    expect(p.slot1.text.text).toBe('5')
    expect(p.slot2.text.text).toBe('7')
    // D2: パネル配下の Text は静止時 2 → 飛行中 3。
    expect(collectTexts(panel)).toHaveLength(3)
    panel.destroy({ children: true })
  })

  it('B3: 進行開始直後 (progress=0) は 3 者とも開始ポーズ', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    expectPose(p.fly, FIRST_POSE)
    expectPose(p.slot1, SECOND_POSE)
    expectPose(p.slot2, ENTER_START_POSE)
    panel.destroy({ children: true })
  })

  it('B4: 2 つ目だけの変化は enterSecond で、飛行用は付かず 1 つ目は不変', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(7)])
    expect(p.animation?.kind).toBe('enterSecond')
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expect(p.slot1.text.text).toBe('3')
    expectPose(p.slot2, ENTER_START_POSE)
    expect(p.slot2.text.text).toBe('7')
    panel.destroy({ children: true })
  })

  it('B5: 無関係な差し替えは即座に定位置へ置く (アニメーションなし)', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(7), singleCellPiece(2)])
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('7')
    expect(p.slot2.text.text).toBe('2')
    panel.destroy({ children: true })
  })

  it('B6: 1 つ目だけ無関係に変わり 2 つ目が同じ場合も即時', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(7), singleCellPiece(5)])
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('7')
    expect(p.slot2.text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('B7: [3,3]→[3,7] はシグナルがあれば値が曖昧でも advance になる (旧同値ガードの廃止)', () => {
    // 旧契約は値推測で [3,3]→[3,7] を進行と認めず enterSecond に
    // degrade していたが、それがレビュー must-1 のバグそのもの。
    // 明示シグナルがあれば同値混じりでも正しく飛ぶ。
    const panel = new NextPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(3)])
    advanceQueue(panel, [3, 7])
    expect(p.animation?.kind).toBe('advance')
    expect(panel.isFlightActive()).toBe(true)
    expect(p.flyAttached).toBe(true)
    expect(p.fly.text.text).toBe('3')
    expect(p.slot1.text.text).toBe('3')
    expect(p.slot2.text.text).toBe('7')
    panel.destroy({ children: true })
  })

  it('B7b: [3,3]→[3,7] はシグナルが無ければ enterSecond のまま (スポーンでない書き換え)', () => {
    const panel = new NextPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(3)])
    panel.setQueue([singleCellPiece(3), singleCellPiece(7)])
    expect(p.animation?.kind).toBe('enterSecond')
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    panel.destroy({ children: true })
  })

  it('B8: [3,5]→[5,5] はシグナル付きで advance になる', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    advanceQueue(panel, [5, 5])
    expect(p.animation?.kind).toBe('advance')
    expect(panel.isFlightActive()).toBe(true)
    expect(p.fly.text.text).toBe('3')
    expect(p.slot1.text.text).toBe('5')
    expect(p.slot2.text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('B9: 150ms 時点のポーズは eased t=0.875 の補間値 (3 者 × 3 経路)', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expectPose(p.fly, { x: -136.5, y: -81.25, size: 47, alpha: 1 })
    expectPose(p.slot1, { x: 0.5, y: 31.75, size: 39, alpha: 0.98125 })
    expectPose(p.slot2, { x: 4, y: 102.5, size: 32, alpha: 0.74375 })
    // 数字 Text の拡縮率はポーズ size / 基準 size。
    expect(p.fly.text.scale.x).toBe(47 / 40)
    expect(p.slot1.text.scale.x).toBe(39 / 40)
    expect(p.slot2.text.scale.x).toBe(32 / 32)
    panel.destroy({ children: true })
  })

  it('B10/D2: 300ms 一括で完了し、飛行用は外れ、両スロットが定位置に戻る', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(300)
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    // D2: 完了後は Text は 2 つに戻り、新しい値になっている。
    expect(collectTexts(panel)).toEqual(['5', '7'])
    panel.destroy({ children: true })
  })

  it('B11: 完了境界は正確 (299ms では継続、+1ms で完了)', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(299)
    expect(p.animation?.kind).toBe('advance')
    expect(panel.isFlightActive()).toBe(true)
    panel.update(1)
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B12: 10000ms の一括 update でも同じ終端状態に着地する', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(10000)
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B13: 経過時間は累積し、200ms のポーズは 150ms と終端の間にある', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(100)
    panel.update(100)
    expect(p.animation?.kind).toBe('advance')
    // 飛行 x: 150ms 時点 -136.5 → 終端 -156 の間。
    expect(p.fly.sprite.x).toBeLessThan(-136.5)
    expect(p.fly.sprite.x).toBeGreaterThan(-156)
    panel.update(100)
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B14: アニメーションなしの update は no-op、開始直後の update(0) は開始ポーズのまま', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(() => panel.update(100)).not.toThrow()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)

    advanceQueue(panel, [5, 7])
    panel.update(0)
    expect(p.animation?.kind).toBe('advance')
    expectPose(p.fly, FIRST_POSE)
    expectPose(p.slot1, SECOND_POSE)
    expectPose(p.slot2, ENTER_START_POSE)
    panel.destroy({ children: true })
  })

  it('B15: 負の deltaMS では巻き戻らない', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    const flyBefore = snapshotPose(p.fly)
    const slot1Before = snapshotPose(p.slot1)
    const slot2Before = snapshotPose(p.slot2)
    panel.update(-1000)
    expect(snapshotPose(p.fly)).toEqual(flyBefore)
    expect(snapshotPose(p.slot1)).toEqual(slot1Before)
    expect(snapshotPose(p.slot2)).toEqual(slot2Before)
    expect(p.animation?.elapsedMs).toBe(150)
    panel.destroy({ children: true })
  })

  it('B16: enterSecond は飛行用を一切付けず、2 つ目だけが入って定位置に着地する', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(7)])
    panel.update(150)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot2, { x: 4, y: 102.5, size: 32, alpha: 0.74375 })
    expectPose(p.slot1, FIRST_POSE)
    panel.update(150)
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B17: アニメーション中の無関係な差し替えはスナップして即座に定位置へ', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    panel.setQueue([singleCellPiece(2), singleCellPiece(4)])
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('2')
    expect(p.slot2.text.text).toBe('4')
    panel.destroy({ children: true })
  })

  it('B18: アニメーション中の次の進行は、確定した定位置から新たに始まる', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    advanceQueue(panel, [7, 6])
    expect(p.animation?.kind).toBe('advance')
    expect(p.fly.text.text).toBe('5')
    expectPose(p.fly, FIRST_POSE)
    expect(p.slot1.text.text).toBe('7')
    expectPose(p.slot1, SECOND_POSE)
    expect(p.slot2.text.text).toBe('6')
    expectPose(p.slot2, ENTER_START_POSE)
    panel.destroy({ children: true })
  })

  it('B19: アニメーション中の 2 つ目だけの変化は enterSecond へ degrade する', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    panel.setQueue([singleCellPiece(5), singleCellPiece(6)])
    expect(p.animation?.kind).toBe('enterSecond')
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expect(p.slot1.text.text).toBe('5')
    expectPose(p.slot1, FIRST_POSE)
    expect(p.slot2.text.text).toBe('6')
    panel.destroy({ children: true })
  })

  it('B20: アニメーション中に同じキューを再設定しても再始動せず、合計 300ms で完了する', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    panel.setQueue([singleCellPiece(5), singleCellPiece(7)])
    expect(p.animation?.kind).toBe('advance')
    expect(p.animation?.elapsedMs).toBe(150)
    panel.update(150)
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B21: アニメーション中の不完全なキューではスナップもキャンセルもしない', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    const flyBefore = snapshotPose(p.fly)
    panel.setQueue([])
    panel.setQueue([singleCellPiece(5)])
    expect(p.animation?.kind).toBe('advance')
    expect(snapshotPose(p.fly)).toEqual(flyBefore)
    panel.destroy({ children: true })
  })

  it('B22: スポーン到達点未注入でも飛行はその場で完結し、終端状態は通常と同じ', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(p.spawnPose).toEqual(FIRST_POSE)
    advanceQueue(panel, [5, 7])
    panel.update(300)
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('B23: setSpawnTarget は渡されたポーズのコピーを保持する', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    const target = { ...SPAWN_POSE }
    panel.setSpawnTarget(target)
    target.x = 9999
    target.y = 9999
    target.size = 1
    target.alpha = 0
    expect(p.spawnPose).toEqual(SPAWN_POSE)
    panel.destroy({ children: true })
  })

  it('B24: 静止時の destroy は throw せず、未接続の飛行用も明示的に破棄される', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(() => panel.destroy({ children: true })).not.toThrow()
    expect(p.fly.sprite.destroyed).toBe(true)
    expect(p.fly.fallback.destroyed).toBe(true)
    expect(p.fly.text.destroyed).toBe(true)
  })

  it('B25: 飛行中の destroy は throw せず、アニメーション状態がクリアされる', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expect(() => panel.destroy({ children: true })).not.toThrow()
    expect(p.animation).toBeNull()
    expect(p.fly.sprite.destroyed).toBe(true)
    expect(p.fly.text.destroyed).toBe(true)
  })

  it('B26: フォールバック図形はサイズ変化に追随して描き直される', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expect(p.fly.fallbackDrawnSize).toBe(47)
    expect(p.slot1.fallbackDrawnSize).toBe(39)
    panel.destroy({ children: true })
  })
})

/**
 * 明示シグナル契約・飛行のリターゲット・破棄の堅牢性
 * (Issue #103 レビュー must-1 / should-1 / nit-2)。
 *
 * - 進行は値ではなく `advanced` シグナルだけで決まる: 同値進行
 *   `[v, v] → [v, v]` でもシグナルがあれば飛び、進行パターンに見える
 *   書き換えでもシグナルが無ければ飛ばない。
 * - 飛行の到達点は飛行中でも差し替えでき、飛行は最新の到達点へ着地する。
 * - destroy は children フラグなしでも自前のプレビュー一式を破棄し、
 *   二重呼び出しでも throw しない。
 */
describe('NextPanel の明示シグナルと堅牢性 (Issue #103 レビュー)', () => {
  it('S1: [3,3]→[3,3] はシグナルがあれば advance になり、300ms で通常どおり完了する', () => {
    const panel = new NextPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(3)])
    advanceQueue(panel, [3, 3])
    expect(p.animation?.kind).toBe('advance')
    expect(panel.isFlightActive()).toBe(true)
    expect(p.flyAttached).toBe(true)
    expect(p.fly.text.text).toBe('3')
    expect(p.slot1.text.text).toBe('3')
    expect(p.slot2.text.text).toBe('3')
    panel.update(300)
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(collectTexts(panel)).toEqual(['3', '3'])
    panel.destroy({ children: true })
  })

  it('S2: [3,3]→[3,3] はシグナルが無ければ完全な no-op (shown の参照も不変)', () => {
    const panel = new NextPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(3), singleCellPiece(3)])
    const before = p.shown
    panel.setQueue([singleCellPiece(3), singleCellPiece(3)])
    expect(p.shown).toBe(before)
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    panel.destroy({ children: true })
  })

  it('S3: [3,5]→[5,7] はシグナルが無ければ進行とみなさず即座に定位置へ置く (誤飛行防止)', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([singleCellPiece(5), singleCellPiece(7)])
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('5')
    expect(p.slot2.text.text).toBe('7')
    panel.destroy({ children: true })
  })

  it('S4: シグナルで始まった飛行は、毎フレームの同値再設定 (シグナルなし) で再始動しない', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(100)
    // PlayerBoard.update が毎フレーム行う同値 setQueue を模す。
    panel.setQueue([singleCellPiece(5), singleCellPiece(7)])
    panel.setQueue([singleCellPiece(5), singleCellPiece(7)])
    panel.setQueue([singleCellPiece(5), singleCellPiece(7)])
    expect(p.animation?.kind).toBe('advance')
    expect(p.animation?.elapsedMs).toBe(100)
    panel.update(200)
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('R1: 飛行中の到達点差し替えで、飛行は新しい到達点へ着地する (リターゲット)', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expect(p.fly.sprite.x).toBeCloseTo(-136.5, 10)
    // プレイヤーが列を動かした想定で到達点を差し替える。
    const moved: PreviewPose = { x: -60, y: -96, size: 48, alpha: 1 }
    panel.setSpawnTarget(moved)
    expect(p.spawnPose).toEqual(moved)
    panel.update(149)
    // progress 299/300: イージング後は新しい到達点のほぼそのものに居る
    // (旧到達点 -156 へ向かっていたら取り得ない位置)。
    expect(p.fly.sprite.x).toBeCloseTo(-60, 3)
    expect(p.fly.sprite.x).toBeGreaterThan(-100)
    panel.update(1)
    expect(p.animation).toBeNull()
    panel.destroy({ children: true })
  })

  it('D1: 飛行中の destroy() (children フラグなし) で全プレビューが破棄され、二重 destroy も安全', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expect(p.flyAttached).toBe(true)
    expect(() => panel.destroy()).not.toThrow()
    for (const trio of [p.slot1, p.slot2, p.fly]) {
      expect(trio.sprite.destroyed).toBe(true)
      expect(trio.fallback.destroyed).toBe(true)
      expect(trio.text.destroyed).toBe(true)
    }
    expect(() => panel.destroy()).not.toThrow()
    expect(() => panel.destroy({ children: true })).not.toThrow()
  })

  it('D2: 静止時の destroy() (children フラグなし) でも両スロットが破棄される', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(() => panel.destroy()).not.toThrow()
    for (const trio of [p.slot1, p.slot2, p.fly]) {
      expect(trio.sprite.destroyed).toBe(true)
      expect(trio.fallback.destroyed).toBe(true)
      expect(trio.text.destroyed).toBe(true)
    }
    expect(() => panel.destroy()).not.toThrow()
  })
})

/**
 * 飛行の連続リターゲットと飛行キャンセル
 * (Issue #103 レビュー round 2 should-1 / should-2)。
 *
 * - リターゲットは飛行区間のリベースで行う: 到達点が変わっても
 *   ポーズは単一フレームで跳ばず、残り時間で新しい到達点へ着地する。
 * - cancelFlight は飛行だけを即座に終え、両スロットを定位置へ戻す
 *   (落下ブロックがロックされたときの二重表示防止)。
 */
describe('NextPanel の飛行リベースとキャンセル (Issue #103 レビュー round 2)', () => {
  it('R2: 飛行中のリターゲット前後でポーズは連続する (10ms 刻みで単一フレームの跳びなし)', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    let prevX = p.fly.sprite.x
    let prevY = p.fly.sprite.y
    let maxStep = 0
    const step = (): void => {
      panel.update(10)
      maxStep = Math.max(
        maxStep,
        Math.abs(p.fly.sprite.x - prevX),
        Math.abs(p.fly.sprite.y - prevY)
      )
      prevX = p.fly.sprite.x
      prevY = p.fly.sprite.y
    }
    // 150ms 進めてから、1 列分 (+48px) 右の到達点へリターゲットする。
    for (let i = 0; i < 15; i++) step()
    panel.setSpawnTarget({ ...SPAWN_POSE, x: SPAWN_POSE.x + 48 })
    // リターゲット操作自体ではポーズは 1px も動かない (リベース)。
    expect(p.fly.sprite.x).toBe(prevX)
    expect(p.fly.sprite.y).toBe(prevY)
    for (let i = 0; i < 14; i++) step()
    // 全フレームを通して単一フレームの移動量は 48px の半分未満。
    // 旧実装 (stateless 再計算) ではリターゲットフレームに
    // 48 × eased-t ≈ 42px 跳んでいた。
    expect(maxStep).toBeLessThan(24)
    expect(maxStep).toBeGreaterThan(0)
    // 終端では新しい到達点へ着地して通常どおり完了する。
    panel.update(10)
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })

  it('R3: リターゲット後の飛行は新しい到達点へ寄っていく (旧到達点へは戻らない)', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    const atRetarget = p.fly.sprite.x
    panel.setSpawnTarget({ ...SPAWN_POSE, x: SPAWN_POSE.x + 48 })
    panel.update(75)
    // 新しい到達点 (-108) 方向へ進み、旧到達点 (-156) からは遠ざかる。
    expect(p.fly.sprite.x).toBeGreaterThan(atRetarget)
    expect(p.fly.sprite.x).toBeLessThan(-108)
    panel.destroy({ children: true })
  })

  it('B27: cancelFlight は飛行を即座に終え、両スロットを定位置へ戻す', () => {
    const panel = restingPanel()
    panel.setSpawnTarget(SPAWN_POSE)
    const p = animInternals(panel)
    advanceQueue(panel, [5, 7])
    panel.update(150)
    expect(panel.isFlightActive()).toBe(true)
    panel.cancelFlight()
    expect(p.animation).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    expect(panel.children.length).toBe(6)
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(collectTexts(panel)).toEqual(['5', '7'])
    // 終了後に update を続けても飛行は再開しない (stale な飛行なし)。
    panel.update(300)
    expect(p.animation).toBeNull()
    expect(p.flyAttached).toBe(false)
    panel.destroy({ children: true })
  })

  it('B28: cancelFlight は静止時・enterSecond では no-op', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(() => panel.cancelFlight()).not.toThrow()
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)

    panel.setQueue([singleCellPiece(3), singleCellPiece(7)])
    expect(p.animation?.kind).toBe('enterSecond')
    panel.cancelFlight()
    // enterSecond は飛行ではないためキャンセルされない。
    expect(p.animation?.kind).toBe('enterSecond')
    panel.update(300)
    expect(p.animation).toBeNull()
    expectPose(p.slot2, SECOND_POSE)
    panel.destroy({ children: true })
  })
})

/**
 * 移動する到達点への追随 (Issue #103 S-1 修正ラウンド)。
 *
 * 高速降下中は PlayerBoard が毎フレーム新しい到達点 (降下していく
 * 描画位置) を注入する。その状況でも飛行ポーズが区間補間の bound を
 * 超えず、終了直前には最後の到達点へ一致することを固定する。
 */
describe('NextPanel の移動ターゲット追随 (Issue #103 S-1 修正ラウンド)', () => {
  it('M2: 降下し続ける到達点へ毎フレーム注入しても飛行は連続し、299ms で最終到達点に一致する', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    const easeOutCubicLocal = (t: number): number => 1 - Math.pow(1 - t, 3)

    let target: PreviewPose = { ...SPAWN_POSE }
    panel.setSpawnTarget(target)
    advanceQueue(panel, [5, 7])
    expect(panel.isFlightActive()).toBe(true)

    // 到達点が変わるたび飛行区間はリベースされるため、1 ステップの
    // 移動量は「現在のポーズから到達点までの距離 × 区間の ease 進行
    // 分」ちょうどになる。その bound を毎ステップ検証する。
    const stepAndCheck = (dtMs: number): void => {
      const prevX = p.fly.sprite.x
      const prevY = p.fly.sprite.y
      const elapsedBefore = p.animation?.elapsedMs ?? 0
      const remainingMs = 300 - elapsedBefore
      panel.update(dtMs)
      const boundX =
        Math.abs(target.x - prevX) * easeOutCubicLocal(dtMs / remainingMs)
      const boundY =
        Math.abs(target.y - prevY) * easeOutCubicLocal(dtMs / remainingMs)
      expect(Math.abs(p.fly.sprite.x - prevX)).toBeLessThanOrEqual(
        boundX + 1e-9
      )
      expect(Math.abs(p.fly.sprite.y - prevY)).toBeLessThanOrEqual(
        boundY + 1e-9
      )
    }

    // 到達点を毎 update の前に +1px ずつ降ろす (29 回で +29px)。
    for (let i = 1; i <= 29; i++) {
      target = { ...SPAWN_POSE, y: SPAWN_POSE.y + i }
      panel.setSpawnTarget(target)
      stepAndCheck(10)
    }
    // 経過 290ms。最終到達点 (+30px) を注入し、299ms まで進める。
    target = { ...SPAWN_POSE, y: SPAWN_POSE.y + 30 }
    panel.setSpawnTarget(target)
    stepAndCheck(9)
    expect(p.animation).not.toBeNull()
    // 299ms 時点の飛行ポーズは最後に注入した到達点の ≤1px 以内。
    expect(Math.abs(p.fly.sprite.x - target.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(p.fly.sprite.y - target.y)).toBeLessThanOrEqual(1)
    panel.destroy({ children: true })
  })
})

describe('NextPanel.setQueueExact (Issue #199 レビュー should-1)', () => {
  it('GX1: 2 個揃ったキューは通常の setQueue と同じ表示になる', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueueExact([singleCellPiece(3), singleCellPiece(5)])
    expect(p.shown).toEqual([singleCellPiece(3), singleCellPiece(5)])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('5')
    expect(p.nextText.visible).toBe(true)
    expect(p.next2Text.visible).toBe(true)
    panel.destroy({ children: true })
  })

  it('GX2: 1 個のキューでは 2 つ目を隠し、前に表示したピースを持ち越さない', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueueExact([singleCellPiece(3), singleCellPiece(5)])
    expect(p.next2Text.visible).toBe(true)
    panel.setQueueExact([singleCellPiece(4)])
    expect(p.nextText.text).toBe('4')
    expect(p.nextText.visible).toBe(true)
    // 2 つ目は前の局面の '5' を残さず不可視になる。
    expect(p.next2Text.visible).toBe(false)
    expect(p.next2Fallback.visible).toBe(false)
    expect(p.shown).toBeNull()
    panel.destroy({ children: true })
  })

  it('GX3: 空のキューでは両方を隠す', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueueExact([singleCellPiece(3), singleCellPiece(5)])
    panel.setQueueExact([])
    expect(p.nextText.visible).toBe(false)
    expect(p.nextFallback.visible).toBe(false)
    expect(p.next2Text.visible).toBe(false)
    expect(p.next2Fallback.visible).toBe(false)
    expect(p.shown).toBeNull()
    panel.destroy({ children: true })
  })

  it('GX4: 短いキューの後に 2 個揃えば通常表示へ戻る', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueueExact([singleCellPiece(4)])
    panel.setQueueExact([singleCellPiece(2), singleCellPiece(6)])
    expect(p.shown).toEqual([singleCellPiece(2), singleCellPiece(6)])
    expect(p.nextText.text).toBe('2')
    expect(p.next2Text.text).toBe('6')
    expect(p.nextText.visible).toBe(true)
    expect(p.next2Text.visible).toBe(true)
    panel.destroy({ children: true })
  })
})
