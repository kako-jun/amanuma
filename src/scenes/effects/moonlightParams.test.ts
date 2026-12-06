/**
 * moonlightParams (selona 移植) の単体テスト (Issue #82 第2期)。
 *
 * selona の `moonlight_params.dart` の重み付き抽選・包絡・姿勢計算を
 * 固定 rng 列で検証する。
 */
import { describe, expect, it } from 'vitest'
import {
  MOONLIGHT_MAX_PEAK,
  moonlightEnvelope,
  moonlightPoseAt,
  moonlightTint,
  nextMoonlightIntervalSec,
  randomMoonlightAppearance,
  randomMoonlightDurationSec,
  randomMoonlightPeak,
  type MoonlightLayerParams,
} from './moonlightParams'

/** 決定論的 RNG (固定列を順番に返す)。 */
function makeRng(values: number[]): () => number {
  let i = 0
  return () => {
    const v = values[i % values.length]
    i++
    return v
  }
}

describe('nextMoonlightIntervalSec', () => {
  it('30〜120 秒の一様乱数 (rng 0 → 30、0.5 → 75、1 近傍 → 120 未満)', () => {
    expect(nextMoonlightIntervalSec(() => 0)).toBe(30)
    expect(nextMoonlightIntervalSec(() => 0.5)).toBe(75)
    expect(nextMoonlightIntervalSec(() => 0.999)).toBeCloseTo(119.91, 2)
  })
})

describe('randomMoonlightDurationSec (重み付き)', () => {
  it('20% 帯 (p<0.2) は 2〜4 秒', () => {
    expect(randomMoonlightDurationSec(makeRng([0.1, 0.5]))).toBe(3)
  })
  it('15% 帯 (0.2<=p<0.35) は 4〜6 秒', () => {
    expect(randomMoonlightDurationSec(makeRng([0.25, 0.5]))).toBe(5)
  })
  it('65% 帯 (p>=0.35) は 6〜11 秒', () => {
    expect(randomMoonlightDurationSec(makeRng([0.9, 0.5]))).toBe(8.5)
  })
})

describe('randomMoonlightPeak (重み付き)', () => {
  it('10% 帯は 0.06〜0.12', () => {
    expect(randomMoonlightPeak(makeRng([0.05, 0.5]))).toBeCloseTo(0.09, 5)
  })
  it('10% 帯は 0.12〜0.20', () => {
    expect(randomMoonlightPeak(makeRng([0.15, 0.5]))).toBeCloseTo(0.16, 5)
  })
  it('72% 帯は 0.20〜0.35', () => {
    expect(randomMoonlightPeak(makeRng([0.5, 0.5]))).toBeCloseTo(0.275, 5)
  })
  it('8% 帯は 0.35〜0.40 で上限を超えない', () => {
    expect(randomMoonlightPeak(makeRng([0.95, 0.5]))).toBeCloseTo(0.375, 5)
    expect(randomMoonlightPeak(makeRng([0.99, 0.999]))).toBeLessThanOrEqual(
      MOONLIGHT_MAX_PEAK
    )
  })
})

describe('randomMoonlightAppearance', () => {
  it('rng が大きいと 1 枚だけ (12% の 2 枚目抽選に外れる)', () => {
    const ap = randomMoonlightAppearance(() => 0.99)
    expect(ap.layers).toHaveLength(1)
    expect(ap.durationSec).toBeGreaterThanOrEqual(2)
    expect(ap.durationSec).toBeLessThanOrEqual(11)
    expect(ap.peak).toBeLessThanOrEqual(MOONLIGHT_MAX_PEAK)
  })

  it('12% 抽選に当たると 2 枚目が別画像・gain 0.65 で付く', () => {
    const ap = randomMoonlightAppearance(() => 0.05)
    expect(ap.layers).toHaveLength(2)
    expect(ap.layers[1].imageIndex).not.toBe(ap.layers[0].imageIndex)
    expect(ap.layers[1].gain).toBe(0.65)
    expect(ap.layers[0].gain).toBe(1)
  })

  it('レイヤーパラメータが selona の範囲内に収まる', () => {
    const ap = randomMoonlightAppearance(makeRng([0.3, 0.7, 0.2, 0.8]))
    for (const layer of ap.layers) {
      expect(layer.imageIndex).toBeGreaterThanOrEqual(0)
      expect(layer.imageIndex).toBeLessThanOrEqual(3)
      expect(Math.abs(layer.baseAngleDeg)).toBeLessThanOrEqual(10)
      expect(Math.abs(layer.swingDeg)).toBeGreaterThanOrEqual(4)
      expect(Math.abs(layer.swingDeg)).toBeLessThanOrEqual(9)
      expect(Math.abs(layer.offsetX)).toBeLessThanOrEqual(0.34)
      expect(layer.offsetY).toBeGreaterThanOrEqual(-0.13)
      expect(layer.offsetY).toBeLessThanOrEqual(0)
      expect(layer.scale).toBeGreaterThanOrEqual(0.9)
      expect(layer.scale).toBeLessThanOrEqual(1.3)
      expect(layer.saturation).toBeGreaterThanOrEqual(0.08)
      expect(layer.saturation).toBeLessThanOrEqual(0.6)
      expect(Math.abs(layer.travelDir)).toBe(1)
    }
  })
})

describe('moonlightEnvelope', () => {
  it('10 秒の出現: フェードイン 2 秒 (22% クランプ)、フェードアウト 3 秒 (33% クランプ)', () => {
    expect(moonlightEnvelope(0, 10)).toBe(0)
    expect(moonlightEnvelope(1, 10)).toBeCloseTo(0.5, 5) // smoothstep(0.5)
    expect(moonlightEnvelope(2, 10)).toBe(1)
    expect(moonlightEnvelope(5, 10)).toBe(1)
    expect(moonlightEnvelope(7, 10)).toBe(1)
    expect(moonlightEnvelope(8.5, 10)).toBeCloseTo(0.5, 5)
    expect(moonlightEnvelope(10, 10)).toBe(0)
  })

  it('短い出現ではフェードの下限クランプ (0.6 / 0.8 秒) が効く', () => {
    // dur=2: fadeIn = max(0.6, 0.44) = 0.6、fadeOut = max(0.8, 0.66) = 0.8
    expect(moonlightEnvelope(0.3, 2)).toBeCloseTo(0.5, 5)
    expect(moonlightEnvelope(1.6, 2)).toBeCloseTo(0.5, 5)
  })

  it('範囲外の時刻は 0', () => {
    expect(moonlightEnvelope(-1, 10)).toBe(0)
    expect(moonlightEnvelope(11, 10)).toBe(0)
  })
})

describe('moonlightPoseAt', () => {
  const layer: MoonlightLayerParams = {
    imageIndex: 0,
    flip: false,
    baseAngleDeg: 0,
    swingDeg: 8,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
    saturation: 0.3,
    travelDir: 1,
    gain: 1,
  }
  const appearance = { durationSec: 9, peak: 0.3, layers: [layer] }
  const view = { width: 800, height: 650 }

  it('中点 (u=0.5) では横移動 0・角度は基準角・alpha はピーク通り', () => {
    const pose = moonlightPoseAt({ appearance, layer, tSec: 4.5, view })
    // w = 800*1.8 = 1440、pivotX = 0.9*1440 = 1296、s = 1.03
    expect(pose.imageWidth).toBe(1440)
    expect(pose.imageHeight).toBe(2160)
    expect(pose.pivotXInImage).toBeCloseTo(1296, 5)
    expect(pose.pivot.x).toBeCloseTo(400 + 1.03 * (1296 - 720), 3)
    expect(pose.pivot.y).toBeCloseTo(325 + 1.03 * (0 - 1080), 3)
    expect(pose.angleRad).toBeCloseTo(0, 5)
    expect(pose.alpha).toBeCloseTo(0.3, 5)
    expect(pose.scaleX).toBeCloseTo(1.03, 5)
  })

  it('flip で scaleX が負になり、2 枚目 gain で alpha が 0.65 倍になる', () => {
    const flipped = { ...layer, flip: true, gain: 0.65 }
    const pose = moonlightPoseAt({
      appearance: { ...appearance, layers: [flipped] },
      layer: flipped,
      tSec: 4.5,
      view,
    })
    expect(pose.scaleX).toBeLessThan(0)
    expect(pose.alpha).toBeCloseTo(0.3 * 0.65, 5)
  })

  it('出現の前後では alpha 0', () => {
    expect(moonlightPoseAt({ appearance, layer, tSec: 0, view }).alpha).toBe(0)
    expect(moonlightPoseAt({ appearance, layer, tSec: 9, view }).alpha).toBe(0)
  })
})

describe('moonlightTint', () => {
  it('彩度 0 では白 (1,1,1)', () => {
    expect(moonlightTint(0)).toEqual({ r: 1, g: 1, b: 1 })
  })

  it('色相 215° では青成分が最大で 1、赤が最小', () => {
    const tint = moonlightTint(0.6)
    expect(tint.b).toBeCloseTo(1, 5)
    expect(tint.r).toBeCloseTo(0.4, 5)
    expect(tint.g).toBeCloseTo(0.65, 5)
  })
})
