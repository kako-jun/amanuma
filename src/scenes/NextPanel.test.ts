/**
 * NextPanel のユニットテスト (Issue #68、ラベル撤去は Issue #73)。
 *
 * 次の 2 つのブロックを表示するパネルの差し替え契約を固定する:
 * - 両要素が defined かつ表示中と異なる場合だけ差し替える。
 * - 同値の再設定では何もしない (shown の参照が同一のまま)。
 * - 長さ 0 / 1 のキューは throw せず無変更。
 * - 長さ 3 以上は [0] / [1] のみ表示する (現挙動固定)。
 * - ラベルテキストは存在しない (Issue #73 で完全撤去。順序はサイズと
 *   alpha の階層のみで伝える)。
 *
 * 注記: 前回レビューで「ラベルの alpha も assertion すべきか」という
 * question があったが、Issue #73 でラベル自体が無くなったため moot。
 * alpha の階層 assertion はプレビュー本体 (フォールバック経路) に対して
 * 従来どおり維持する (G7)。
 *
 * jsdom 環境ではガラスブロックテクスチャが null フォールバックになるため、
 * 数字は Text 経路で表示される。private の shown / Text は型キャストで観測する。
 */
import { describe, expect, it } from 'vitest'
import type { Container, Graphics, Sprite, Text } from 'pixi.js'
import { NextPanel } from './NextPanel'
import type { BlockValue } from '../types/GameState'

interface NextPanelInternals {
  shown: [BlockValue, BlockValue] | null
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
  it('G1: setQueue([3, 5]) で 1 つ目=3・2 つ目=5 を表示し、ラベルテキストは存在しない', () => {
    const panel = new NextPanel()
    const p = internals(panel)
    // ラベル用フィールド自体が存在しない (Issue #73 で完全撤去)。
    expect('nextLabel' in p).toBe(false)
    expect('next2Label' in p).toBe(false)

    panel.setQueue([3, 5])
    expect(p.shown).toEqual([3, 5])
    expect(p.nextText.text).toBe('3')
    expect(p.next2Text.text).toBe('5')
    // 配下の Text はブロックの数字だけで、ラベル文字列は含まれない。
    // 総数と内容自体を固定し、別名フィールドや表記ゆれでのラベル再混入も
    // 検出できるようにする (レビュー N2)。
    const texts = collectTexts(panel)
    expect(texts).toHaveLength(2)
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
    const panel = new NextPanel()
    const p = internals(panel)
    panel.setQueue([3, 5])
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

  it('G7: フォールバック経路でも 2 つ目は alpha 0.85 で 1 つ目は 1 (Sprite 経路と階層を揃える)', () => {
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

/**
 * NextPanel のキュー進行アニメーション (Issue #103)。
 *
 * 純粋関数 (`src/game/nextAnimation.ts`) のポーズが、スプライト /
 * フォールバック Graphics / 数字 Text の 3 点セットへ正しく適用され、
 * アニメーションの開始・完了・割り込み (スナップ)・破棄が契約どおりに
 * 振る舞うことを固定する。定位置ポーズは DESIGN.md の仕様:
 * 1 つ目 {x:0, y:22, size:40, alpha:1}、2 つ目 {x:4, y:100, size:32, alpha:0.85}。
 * スポーン到達点は既定盤面の {x:-156, y:-96, size:48, alpha:1} を注入する。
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
  panel.setQueue([3, 5])
  return panel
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
    expectPose(p.fly, FIRST_POSE)
    expectPose(p.slot1, SECOND_POSE)
    expectPose(p.slot2, ENTER_START_POSE)
    panel.destroy({ children: true })
  })

  it('B4: 2 つ目だけの変化は enterSecond で、飛行用は付かず 1 つ目は不変', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([3, 7])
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
    panel.setQueue([7, 2])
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
    panel.setQueue([7, 5])
    expect(p.animation).toBeNull()
    expectPose(p.slot1, FIRST_POSE)
    expectPose(p.slot2, SECOND_POSE)
    expect(p.slot1.text.text).toBe('7')
    expect(p.slot2.text.text).toBe('5')
    panel.destroy({ children: true })
  })

  it('B7: 同値ガード — [3,3]→[3,7] は進行ではなく enterSecond になる', () => {
    const panel = new NextPanel()
    const p = animInternals(panel)
    panel.setQueue([3, 3])
    panel.setQueue([3, 7])
    expect(p.animation?.kind).toBe('enterSecond')
    expect(panel.isFlightActive()).toBe(false)
    expect(p.flyAttached).toBe(false)
    panel.destroy({ children: true })
  })

  it('B8: [3,5]→[5,5] は advance になる', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    panel.setQueue([5, 5])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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

    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([3, 7])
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
    panel.setQueue([5, 7])
    panel.update(150)
    panel.setQueue([2, 4])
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
    panel.setQueue([5, 7])
    panel.update(150)
    panel.setQueue([7, 6])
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
    panel.setQueue([5, 7])
    panel.update(150)
    panel.setQueue([5, 6])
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
    panel.setQueue([5, 7])
    panel.update(150)
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
    panel.update(150)
    const flyBefore = snapshotPose(p.fly)
    panel.setQueue([])
    panel.setQueue([5])
    expect(p.animation?.kind).toBe('advance')
    expect(snapshotPose(p.fly)).toEqual(flyBefore)
    panel.destroy({ children: true })
  })

  it('B22: スポーン到達点未注入でも飛行はその場で完結し、終端状態は通常と同じ', () => {
    const panel = restingPanel()
    const p = animInternals(panel)
    expect(p.spawnPose).toEqual(FIRST_POSE)
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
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
    panel.setQueue([5, 7])
    panel.update(150)
    expect(p.fly.fallbackDrawnSize).toBe(47)
    expect(p.slot1.fallbackDrawnSize).toBe(39)
    panel.destroy({ children: true })
  })
})
