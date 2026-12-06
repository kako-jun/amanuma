/**
 * SceneManager のユニットテスト (Issue #21)。
 *
 * 画面切り替えは即時 (遷移アニメーションなし) が仕様。
 * 旧仕様の cubicInOut tween によるパン＆ズーム遷移は kako の指示で
 * 撤去されたため、`navigateTo` が同期的に対象シーンへスナップし、
 * 時間経過 (update) なしに Promise が解決することを固定する。
 */
import { describe, expect, it } from 'vitest'
import { SceneManager, type SceneTransform } from './SceneManager'

const VIEW_W = 800
const VIEW_H = 650

describe('SceneManager', () => {
  function makeSm(): SceneManager {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    sm.registerScene('title', { x: 400, y: 325, scale: 1 })
    sm.registerScene('single', { x: 1500, y: 325, scale: 1 })
    sm.registerScene('versus', { x: 2700, y: 325, scale: 1 })
    sm.registerScene('result', { x: 2000, y: 1200, scale: 1 })
    return sm
  }

  it('初期カメラは (0,0,1)', () => {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    expect(sm.getCamera()).toEqual({ x: 0, y: 0, scale: 1 })
  })

  it('current は初期 title', () => {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    expect(sm.current).toBe('title')
  })

  it('navigateTo は即時スナップする (await 前にカメラが目的地に一致)', () => {
    const sm = makeSm()
    void sm.navigateTo('single')
    // 時間経過や update を待たず、呼び出し直後に対象シーンの位置にいる。
    // 左右スライド等の遷移アニメーションが再導入されるとここで落ちる。
    expect(sm.getCamera()).toEqual({ x: 1500, y: 325, scale: 1 })
    expect(sm.current).toBe('single')
  })

  it('navigateTo の Promise は時間経過なしに解決する', async () => {
    const sm = makeSm()
    await expect(sm.navigateTo('versus')).resolves.toBeUndefined()
    expect(sm.getCamera()).toEqual({ x: 2700, y: 325, scale: 1 })
  })

  it('連続した navigateTo でも中間位置を経由せず最後の目的地に一致する', async () => {
    const sm = makeSm()
    void sm.navigateTo('single')
    void sm.navigateTo('versus')
    await sm.navigateTo('result')
    expect(sm.getCamera()).toEqual({ x: 2000, y: 1200, scale: 1 })
    expect(sm.current).toBe('result')
  })

  it('TC-M-01: options を (400,1200) で登録し navigateTo するとカメラが一致し current が options になる (Issue #85)', async () => {
    const sm = makeSm()
    sm.registerScene('options', { x: 400, y: 1200, scale: 1 })
    await sm.navigateTo('options')
    expect(sm.getCamera()).toEqual({ x: 400, y: 1200, scale: 1 })
    expect(sm.current).toBe('options')
  })

  it('TC-M-02: title→options→title の連続 navigate で最終先 (title) に一致する (Issue #85)', async () => {
    const sm = makeSm()
    sm.registerScene('options', { x: 400, y: 1200, scale: 1 })
    await sm.navigateTo('options')
    await sm.navigateTo('title')
    expect(sm.getCamera()).toEqual({ x: 400, y: 325, scale: 1 })
    expect(sm.current).toBe('title')
  })

  it('未登録の key へ navigateTo しても throw しない (即解決)', async () => {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    await sm.navigateTo('single')
    // カメラは動かない (初期 (0,0,1) のまま)。
    expect(sm.getCamera()).toEqual({ x: 0, y: 0, scale: 1 })
  })

  it('applyCamera: ビューポート中心にカメラ位置が来る', async () => {
    const sm = makeSm()
    await sm.navigateTo('single')
    // single (1500, 325) → world.x = 400 - 1500*1 = -1100
    expect(sm.world.x).toBeCloseTo(VIEW_W / 2 - 1500, 5)
    expect(sm.world.y).toBeCloseTo(VIEW_H / 2 - 325, 5)
    expect(sm.world.scale.x).toBeCloseTo(1, 5)
  })

  it('scale を含む遷移でも即座に適用される', async () => {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    const a: SceneTransform = { x: 0, y: 0, scale: 1 }
    const b: SceneTransform = { x: 100, y: 50, scale: 2 }
    sm.registerScene('title', a)
    sm.registerScene('single', b)
    await sm.navigateTo('single')
    expect(sm.getCamera()).toEqual({ x: 100, y: 50, scale: 2 })
    expect(sm.world.scale.x).toBeCloseTo(2, 5)
  })
})
