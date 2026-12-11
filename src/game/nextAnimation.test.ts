/**
 * Next 表示キュー進行アニメーションの純粋関数のユニットテスト (Issue #103)。
 *
 * 対象: `src/game/nextAnimation.ts`。
 * - イージングは easeOutCubic、全体の長さは 300ms (定数で固定)。
 * - `queueAdvancePoses`: 進行率 0 / 0.5 / 1 の 3 ポーズを、既知の定位置
 *   ポーズ (NextPanel の FIRST / SECOND とスポーン位置) で固定する。
 *   進行率 0.5 の期待値は eased t = easeOutCubic(0.5) = 0.875 で手計算した。
 * - クランプ境界 (負値・1 超・duration<=0) を境界値で固定する。
 */
import { describe, expect, it } from 'vitest'
import {
  NEXT_ENTER_OFFSET_PX,
  NEXT_QUEUE_ANIMATION_MS,
  animationProgress,
  clamp01,
  easeOutCubic,
  enteringSecondPose,
  interpolatePose,
  lerp,
  queueAdvancePoses,
  type PreviewPose,
} from './nextAnimation'

/** NextPanel の 1 つ目の定位置ポーズ。 */
const FIRST: PreviewPose = { x: 0, y: 22, size: 40, alpha: 1 }
/** NextPanel の 2 つ目の定位置ポーズ。 */
const SECOND: PreviewPose = { x: 4, y: 100, size: 32, alpha: 0.85 }
/** 既定盤面 (cols=5) のスポーン位置ポーズ。 */
const SPAWN: PreviewPose = { x: -156, y: -96, size: 48, alpha: 1 }

describe('定数', () => {
  it('A1: アニメーション長は 300ms、入場オフセットは 20px', () => {
    expect(NEXT_QUEUE_ANIMATION_MS).toBe(300)
    expect(NEXT_ENTER_OFFSET_PX).toBe(20)
  })
})

describe('clamp01', () => {
  it('A2: 0 未満は 0、1 超は 1、区間内はそのまま', () => {
    expect(clamp01(-1)).toBe(0)
    expect(clamp01(-0.001)).toBe(0)
    expect(clamp01(0)).toBe(0)
    expect(clamp01(0.5)).toBe(0.5)
    expect(clamp01(1)).toBe(1)
    expect(clamp01(1.001)).toBe(1)
    expect(clamp01(2)).toBe(1)
  })
})

describe('easeOutCubic', () => {
  it('A3: 端点は正確に 0 と 1', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
  })

  it('A4: 既知の値 (0.25 → 0.578125、0.5 → 0.875)', () => {
    expect(easeOutCubic(0.25)).toBe(0.578125)
    expect(easeOutCubic(0.5)).toBe(0.875)
  })

  it('A5: 区間外はクランプされる (-0.5 → 0、1.5 → 1)', () => {
    expect(easeOutCubic(-0.5)).toBe(0)
    expect(easeOutCubic(1.5)).toBe(1)
  })

  it('A6: [0,1] で狭義単調増加し、値域は [0,1] に収まる', () => {
    let prev = -Infinity
    for (let i = 0; i <= 10; i++) {
      const v = easeOutCubic(i / 10)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
      expect(v).toBeGreaterThan(prev)
      prev = v
    }
  })
})

describe('lerp', () => {
  it('A7: 端点と中点', () => {
    expect(lerp(0, 10, 0)).toBe(0)
    expect(lerp(0, 10, 1)).toBe(10)
    expect(lerp(0, 10, 0.5)).toBe(5)
    expect(lerp(-4, 4, 0.25)).toBe(-2)
  })

  it('A8: t はクランプしない (外挿する)', () => {
    expect(lerp(0, 10, 2)).toBe(20)
    expect(lerp(0, 10, -1)).toBe(-10)
  })
})

describe('interpolatePose', () => {
  it('A9: t=0 は from と、t=1 は to とフィールドごとに完全一致', () => {
    expect(interpolatePose(FIRST, SPAWN, 0)).toEqual(FIRST)
    expect(interpolatePose(FIRST, SPAWN, 1)).toEqual(SPAWN)
  })

  it('A10: 中点 t=0.5 は各フィールドの平均', () => {
    expect(interpolatePose(FIRST, SPAWN, 0.5)).toEqual({
      x: -78,
      y: -37,
      size: 44,
      alpha: 1,
    })
  })

  it('A11: 入力を mutate せず、新しいオブジェクトを返す', () => {
    const from = { ...FIRST }
    const to = { ...SPAWN }
    const out = interpolatePose(from, to, 0.5)
    expect(from).toEqual(FIRST)
    expect(to).toEqual(SPAWN)
    expect(out).not.toBe(from)
    expect(out).not.toBe(to)
  })
})

describe('animationProgress', () => {
  it('A12: 既定の長さ (300ms) での進行率', () => {
    expect(animationProgress(0)).toBe(0)
    expect(animationProgress(150)).toBe(0.5)
    expect(animationProgress(299)).toBeCloseTo(0.9967, 4)
    expect(animationProgress(300)).toBe(1)
    expect(animationProgress(10000)).toBe(1)
  })

  it('A13: 負の経過時間は 0', () => {
    expect(animationProgress(-100)).toBe(0)
  })

  it('A14: durationMs <= 0 では即座に 1', () => {
    expect(animationProgress(0, 0)).toBe(1)
    expect(animationProgress(100, 0)).toBe(1)
    expect(animationProgress(0, -100)).toBe(1)
    expect(animationProgress(100, -100)).toBe(1)
  })

  it('A15: カスタム duration', () => {
    expect(animationProgress(50, 100)).toBe(0.5)
    expect(animationProgress(100, 100)).toBe(1)
    expect(animationProgress(150, 100)).toBe(1)
  })
})

describe('queueAdvancePoses', () => {
  it('A16: progress=0 は開始ポーズそのもの (entering は 20px 下・透明)', () => {
    const poses = queueAdvancePoses(0, FIRST, SECOND, SPAWN)
    expect(poses.flying).toEqual(FIRST)
    expect(poses.promoted).toEqual(SECOND)
    expect(poses.entering).toEqual({ x: 4, y: 120, size: 32, alpha: 0 })
  })

  it('A17: progress=1 は終端ポーズそのもの', () => {
    const poses = queueAdvancePoses(1, FIRST, SECOND, SPAWN)
    expect(poses.flying).toEqual(SPAWN)
    expect(poses.promoted).toEqual(FIRST)
    expect(poses.entering).toEqual(SECOND)
  })

  it('A18: progress=0.5 は eased t=0.875 で補間される', () => {
    const poses = queueAdvancePoses(0.5, FIRST, SECOND, SPAWN)
    expect(poses.flying.x).toBe(-136.5)
    expect(poses.flying.y).toBe(-81.25)
    expect(poses.flying.size).toBe(47)
    expect(poses.flying.alpha).toBe(1)
    expect(poses.promoted.x).toBe(0.5)
    expect(poses.promoted.y).toBe(31.75)
    expect(poses.promoted.size).toBe(39)
    expect(poses.promoted.alpha).toBeCloseTo(0.98125)
    expect(poses.entering.x).toBe(4)
    expect(poses.entering.y).toBe(102.5)
    expect(poses.entering.size).toBe(32)
    expect(poses.entering.alpha).toBeCloseTo(0.74375)
  })

  it('A19: progress はクランプされる (-1 は 0 と、2 は 1 と同じ)', () => {
    expect(queueAdvancePoses(-1, FIRST, SECOND, SPAWN)).toEqual(
      queueAdvancePoses(0, FIRST, SECOND, SPAWN)
    )
    expect(queueAdvancePoses(2, FIRST, SECOND, SPAWN)).toEqual(
      queueAdvancePoses(1, FIRST, SECOND, SPAWN)
    )
  })

  it('A20: entering は x と size が不変で、alpha は [0, 0.85] に収まる', () => {
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      const { entering } = queueAdvancePoses(progress, FIRST, SECOND, SPAWN)
      expect(entering.x).toBe(SECOND.x)
      expect(entering.size).toBe(SECOND.size)
      expect(entering.alpha).toBeGreaterThanOrEqual(0)
      expect(entering.alpha).toBeLessThanOrEqual(0.85)
    }
  })
})

describe('enteringSecondPose', () => {
  it('A21: 端点 (0 は 20px 下・透明、1 は SECOND そのもの)', () => {
    expect(enteringSecondPose(0, SECOND)).toEqual({
      x: 4,
      y: 120,
      size: 32,
      alpha: 0,
    })
    expect(enteringSecondPose(1, SECOND)).toEqual(SECOND)
  })

  it('A22: progress=0.5 は queueAdvancePoses の entering と一致する', () => {
    const pose = enteringSecondPose(0.5, SECOND)
    expect(pose.x).toBe(4)
    expect(pose.y).toBe(102.5)
    expect(pose.size).toBe(32)
    expect(pose.alpha).toBeCloseTo(0.74375)
    expect(pose).toEqual(
      queueAdvancePoses(0.5, FIRST, SECOND, SPAWN).entering
    )
  })

  it('A23: progress はクランプされる (-1 は 0 と、2 は 1 と同じ)', () => {
    expect(enteringSecondPose(-1, SECOND)).toEqual(
      enteringSecondPose(0, SECOND)
    )
    expect(enteringSecondPose(2, SECOND)).toEqual(enteringSecondPose(1, SECOND))
  })
})
