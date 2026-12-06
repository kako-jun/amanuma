/**
 * TitleScene のユニットテスト (Issue #21)。
 *
 * jsdom + KeyboardEvent ベースで「キーボード経由のシーン選択」を検証する。
 * Graphics の描画自体は jsdom では動かないが、コンストラクタ後の構造と
 * `attachInputs` 経由のコールバック発火だけは確認できる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Text, type FederatedPointerEvent } from 'pixi.js'
import { TitleScene, type TitleAction } from './TitleScene'
import { KeyboardManager } from '../input/KeyboardManager'
import { VIEW_H } from './layout'

describe('TitleScene', () => {
  let keyboard: KeyboardManager
  let scene: TitleScene
  let selected: TitleAction[]
  let unsub: () => void

  beforeEach(() => {
    selected = []
    scene = new TitleScene(action => selected.push(action))
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard)
  })

  afterEach(() => {
    unsub()
    keyboard.detach()
    if (!scene.destroyed) scene.destroy()
  })

  function fire(key: string): void {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
  }

  it('コンストラクタで child が複数追加されている', () => {
    // ロゴ + 副題 + ボタン 3 つ (Graphics + Text 各 1) = 2 + 6 = 8 個。
    // 厳密な内訳は実装詳細なので「3 個以上」までで満足する。
    expect(scene.children.length).toBeGreaterThanOrEqual(3)
  })

  it('1 キーで "single" が選択される', () => {
    fire('1')
    expect(selected).toEqual(['single'])
  })

  it('2 キーで "versus" が選択される', () => {
    fire('2')
    expect(selected).toEqual(['versus'])
  })

  it('Escape で "exit" が選択される', () => {
    fire('Escape')
    expect(selected).toEqual(['exit'])
  })

  it('Enter (confirm) で "single" にフォールバックする', () => {
    fire('Enter')
    expect(selected).toEqual(['single'])
  })

  it('3 キーで "options" が選択される (Issue #85)', () => {
    fire('3')
    expect(selected).toEqual(['options'])
  })

  it('未対応キーは発火しない', () => {
    fire('a')
    fire('4')
    fire('p')
    expect(selected).toEqual([])
  })

  it('attachInputs の戻り値で unsubscribe できる', () => {
    unsub()
    fire('1')
    expect(selected).toEqual([])
  })

  it('複数キー連続 → 複数回コールバック', () => {
    fire('1')
    fire('2')
    fire('Escape')
    expect(selected).toEqual(['single', 'versus', 'exit'])
  })

  function menuText(label: string): Text {
    const t = scene.children.find(c => c instanceof Text && c.text === label)
    if (!t) throw new Error(`メニュー行「${label}」が見つからない`)
    return t as Text
  }

  it('TC-T-01: 「設定」行の pointertap で onSelect("options") が 1 回呼ばれる (Issue #85)', () => {
    menuText('設定').emit('pointertap', {} as FederatedPointerEvent)
    expect(selected).toEqual(['options'])
  })

  it('TC-T-04: unsubscribe 後は 3 キーが発火しない (Issue #85)', () => {
    unsub()
    fire('3')
    expect(selected).toEqual([])
  })

  it('TC-T-05: メニュー 4 項目の並び順とラベルが シングル／対戦／設定／終了 の順 (Issue #85)', () => {
    const labels = scene.children
      .filter((c): c is Text => c instanceof Text && c.y >= 186)
      .sort((a, b) => a.y - b.y)
      .map(c => c.text)
    expect(labels).toEqual(['シングル', '対戦', '設定', '終了'])
  })

  it('TC-T-06: 「設定」行 hitArea の境界は上端を含み下端を含まず、境界は下の行に帰属する (Issue #85)', () => {
    // pixi.js Rectangle.contains の仕様: 左上端を含む / 右下端を含まない。
    // メニュー行間は 42、hitArea は中心 ±21 (Rectangle(-110, -21, 220, 42))。
    const optionsArea = menuText('設定').hitArea
    const versusArea = menuText('対戦').hitArea
    const exitArea = menuText('終了').hitArea
    if (!optionsArea || !versusArea || !exitArea) {
      throw new Error('hitArea が未設定')
    }
    // 「設定」行: 中心 y=270 → 全体 y ∈ [249, 291)。
    expect(optionsArea.contains(0, -21)).toBe(true) // 上端 (全体 y=249) は含む
    expect(optionsArea.contains(0, 21)).toBe(false) // 下端 (全体 y=291) は含まない
    // 全体 y=249 は「対戦」行 (中心 228) の下端でもあるが、そちらには属さない。
    expect(versusArea.contains(0, 21)).toBe(false)
    // 全体 y=291 は「終了」行 (中心 312) の上端としてそちらに属する。
    expect(exitArea.contains(0, -21)).toBe(true)
    // 横方向も同じ規則: 左端 (-110) を含み右端 (110) を含まない。
    expect(optionsArea.contains(-110, 0)).toBe(true)
    expect(optionsArea.contains(110, 0)).toBe(false)
  })

  it('TC-T-06b: 「終了」行 hitArea の下端は画面半分を超える (現行挙動の固定、Issue #85)', () => {
    // 「終了」行は中心 y=312 + 半高 21 = 333 まで届き、画面下端 (中心原点で
    // VIEW_H/2 = 325) を 8px 超える。現行挙動として固定するに留める。
    const exitArea = menuText('終了').hitArea
    if (!exitArea) throw new Error('hitArea が未設定')
    expect(312 + 21).toBeGreaterThan(VIEW_H / 2)
    expect(exitArea.contains(0, 20)).toBe(true) // 全体 y=332 (画面外) でも含む
  })

  it('TC-T-07: hover で「設定」行のみ hover スタイルに切り替わり pointerout で戻る (Issue #85)', () => {
    const options = menuText('設定')
    const single = menuText('シングル')
    const baseStyle = options.style

    options.emit('pointerover', {} as FederatedPointerEvent)
    expect(options.style).not.toBe(baseStyle)
    expect(single.style).not.toBe(options.style) // 他行は base のまま

    // hover スタイルは全行で共有される単一オブジェクト (シングル行 hover 時と同一)。
    const hoverStyle = options.style
    options.emit('pointerout', {} as FederatedPointerEvent)
    expect(options.style).toBe(baseStyle)
    single.emit('pointerover', {} as FederatedPointerEvent)
    expect(single.style).toBe(hoverStyle)
    single.emit('pointerout', {} as FederatedPointerEvent)
  })

  it('vi spy で発火順を確認できる', () => {
    unsub()
    const spy = vi.fn<(action: TitleAction) => void>()
    const s2 = new TitleScene(spy)
    const u2 = s2.attachInputs(keyboard)
    fire('1')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith('single')
    u2()
    s2.destroy()
  })
})
