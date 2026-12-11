/**
 * NixieScoreDisplay の単体テスト (Issue #109)。
 *
 * jsdom 環境ではアートワーク (テクスチャ) が読み込まれないため、
 * コンポーネントは plain text フォールバックで構築される。ここでは
 * その前提で:
 * - フォールバック判定と初期表示 (SCORE: 0 / 00:00 / 差分なし)。
 * - setScore の追従と再描画 (同値では fallback text を書き換えない)。
 * - notifyGain → 差分の出現、窓内の合算、窓切れでの消滅。
 * - 経過時間は running の間だけ進み、reset で 0 に戻る。
 * を固定する。アートワーク表示時のグリフ配置は純粋関数
 * (scoreDisplay.ts の nixieUnitLayout) のテストで寸法を固定し、
 * 実機の見た目は目視確認に分離する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Text } from 'pixi.js'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { DELTA_VISIBLE_MS } from '../game/scoreDisplay'

interface Internals {
  fallbackScore: Text | null
  fallbackDelta: Text | null
  fallbackTime: Text | null
}

function internals(d: NixieScoreDisplay): Internals {
  return d as unknown as Internals
}

describe('NixieScoreDisplay (Issue #109)', () => {
  let display: NixieScoreDisplay | null = null

  afterEach(() => {
    display?.destroy({ children: true })
    display = null
    vi.restoreAllMocks()
  })

  it('NXD-01: テクスチャ未読み込みでは fallback で、初期表示は SCORE: 0 / 00:00 / 差分なし', () => {
    display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    expect(display.renderMode).toBe('fallback')
    expect(internals(display).fallbackScore?.text).toBe('SCORE: 0')
    expect(internals(display).fallbackTime?.text).toBe('00:00')
    expect(display.getScoreString()).toBe('000000')
    expect(display.getTimeString()).toBe('00:00')
    expect(display.getDeltaString()).toBeNull()
    // ユニット寸法は純粋関数の結果と一致する。
    expect(display.unitWidth).toBeGreaterThan(0)
    expect(display.unitHeight).toBeGreaterThan(0)
  })

  it('NXD-02: setScore は変化時のみ fallback text を書き換える', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    const text = internals(display).fallbackScore!
    const setSpy = vi.spyOn(text, 'text', 'set')

    display.setScore(0)
    expect(setSpy).not.toHaveBeenCalled()

    display.setScore(120)
    expect(setSpy).toHaveBeenCalledTimes(1)
    // スパイ下では getter が読めないため、文言は setter の呼出引数で見る。
    expect(setSpy.mock.calls[0][0]).toBe('SCORE: 120')
    expect(display.getScoreString()).toBe('000120')

    display.setScore(120)
    expect(setSpy).toHaveBeenCalledTimes(1)
  })

  it('NXD-03: notifyGain で差分が出て、窓内は合算、窓切れで消える', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(80)
    expect(display.getDeltaString()).toBe('+80')
    expect(internals(display).fallbackDelta?.text).toBe('+80')

    display.update(1000, false)
    display.notifyGain(120)
    expect(display.getDeltaString()).toBe('+200')

    // 最後の加点から DELTA_VISIBLE_MS 経つと消える。
    display.update(DELTA_VISIBLE_MS, false)
    expect(display.getDeltaString()).toBeNull()
    expect(internals(display).fallbackDelta?.text).toBe('')
  })

  it('NXD-04: 加点 0 は差分を出さない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(0)
    expect(display.getDeltaString()).toBeNull()
  })

  it('NXD-05: 経過時間は running の間だけ進む', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.update(30_000, false)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')

    display.update(30_000, true)
    display.update(31_000, true)
    expect(display.getElapsedMs()).toBe(61_000)
    expect(display.getTimeString()).toBe('01:01')
    expect(internals(display).fallbackTime?.text).toBe('01:01')
  })

  it('NXD-06: reset で経過時間と差分が初期化され、スコアも出し直せる', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.setScore(500)
    display.notifyGain(80)
    display.update(5000, true)

    // 同値 (500) でも reset で表示を出し直す (initWithState の契約)。
    const text = internals(display).fallbackScore!
    const setSpy = vi.spyOn(text, 'text', 'set')
    display.reset()
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('SCORE: 500')

    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')
    expect(display.getDeltaString()).toBeNull()

    // reset で出し直し済みなので、同値の setScore では再代入しない。
    display.setScore(500)
    expect(setSpy).toHaveBeenCalledTimes(1)
  })

  it('NXD-07: score モードには時間表示が無く、time モードにはスコア表示が無い', () => {
    const scoreOnly = new NixieScoreDisplay({ mode: 'score' })
    expect(internals(scoreOnly).fallbackScore).not.toBeNull()
    expect(internals(scoreOnly).fallbackTime).toBeNull()
    scoreOnly.destroy({ children: true })

    const timeOnly = new NixieScoreDisplay({ mode: 'time' })
    expect(internals(timeOnly).fallbackScore).toBeNull()
    expect(internals(timeOnly).fallbackDelta).toBeNull()
    expect(internals(timeOnly).fallbackTime).not.toBeNull()
    timeOnly.update(65_000, true)
    expect(timeOnly.getTimeString()).toBe('01:05')
    timeOnly.destroy({ children: true })
  })

  it('NXD-08: scale でユニット寸法が比例する', () => {
    const full = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    const half = new NixieScoreDisplay({ mode: 'full', scale: 0.5 })
    expect(half.unitWidth).toBeCloseTo(full.unitWidth / 2, 10)
    expect(half.unitHeight).toBeCloseTo(full.unitHeight / 2, 10)
    full.destroy({ children: true })
    half.destroy({ children: true })
  })
})
