/**
 * CondensationSystem の単体テスト (Issue #82 第2期)。
 *
 * 幾何 (プレート外形・滴を置ける帯が盤面矩形の外側であること) と
 * ライフサイクル (スポーン → 成長 → 静止 → 流れ → 消滅) を
 * 固定 rng で検証する。
 */
import { describe, expect, it } from 'vitest'
import {
  CONDENSATION_MAX_ALIVE,
  CondensationSystem,
  condensationRegions,
  plateOuterRect,
} from './CondensationSystem'
import { BEAKER_INNER } from '../../assets/plates'

const BOARD_W = 240
const BOARD_H = 480

describe('plateOuterRect', () => {
  it('水域 (BEAKER_INNER) が盤面矩形に一致する外形を返す', () => {
    const plate = plateOuterRect(BOARD_W, BOARD_H)
    // 外形に BEAKER_INNER を適用すると盤面矩形 (0,0)-(240,480) に戻る。
    expect(plate.x + plate.width * BEAKER_INNER.left).toBeCloseTo(0, 5)
    expect(plate.x + plate.width * BEAKER_INNER.right).toBeCloseTo(BOARD_W, 5)
    expect(plate.y + plate.height * BEAKER_INNER.top).toBeCloseTo(0, 5)
    expect(plate.y + plate.height * BEAKER_INNER.bottom).toBeCloseTo(
      BOARD_H,
      5
    )
    // 外形は盤面より大きい (ガラス余白がある)。
    expect(plate.x).toBeLessThan(0)
    expect(plate.y).toBeLessThan(0)
    expect(plate.width).toBeGreaterThan(BOARD_W)
    expect(plate.height).toBeGreaterThan(BOARD_H)
  })
})

describe('condensationRegions', () => {
  it('全ての帯がプレート内側かつ盤面矩形の外側にある', () => {
    const plate = plateOuterRect(BOARD_W, BOARD_H)
    const regions = condensationRegions(BOARD_W, BOARD_H)
    expect(regions.length).toBe(3)
    for (const r of regions) {
      // プレート内側。
      expect(r.x).toBeGreaterThanOrEqual(plate.x)
      expect(r.y).toBeGreaterThanOrEqual(plate.y)
      expect(r.x + r.width).toBeLessThanOrEqual(plate.x + plate.width)
      expect(r.y + r.height).toBeLessThanOrEqual(plate.y + plate.height)
      // 盤面矩形 (水域) と重ならない: 左帯は右端が 0 以下、右帯は左端が
      // 盤面幅以上、上帯は下端が 0 以下、のいずれかを満たす。
      const outside =
        r.x + r.width <= 0 || r.x >= BOARD_W || r.y + r.height <= 0
      expect(outside).toBe(true)
    }
  })
})

describe('CondensationSystem のライフサイクル', () => {
  it('スポーン間隔を過ぎると滴が現れ、置き場所は盤面矩形の外側', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    expect(sys.activeCount).toBe(0)
    // rng 0.5: スポーン間隔 = 1400 + 0.5*2400 = 2600ms。
    sys.update(2599)
    expect(sys.activeCount).toBe(0)
    sys.update(1)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    const outside =
      pos.x < 0 || pos.x > BOARD_W || pos.y < 0 || pos.y > BOARD_H
    expect(outside).toBe(true)
    sys.destroy()
  })

  it('滴は時間とともに成長する (スプライトのスケールが増える)', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    sys.update(2600) // スポーン
    sys.update(100)
    const early = (sys.children[0] as { scale: { x: number } }).scale.x
    sys.update(3000)
    const later = (sys.children[0] as { scale: { x: number } }).scale.x
    expect(later).toBeGreaterThan(early)
    sys.destroy()
  })

  it('同時に存在する滴は最大数を超えない', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    for (let i = 0; i < 200; i++) {
      sys.update(500)
      expect(sys.activeCount).toBeLessThanOrEqual(CONDENSATION_MAX_ALIVE)
    }
    sys.destroy()
  })

  it('流れ始めた滴は下へ移動する', () => {
    // rng 0.1: 流れ抽選 (0.16) に当たり続ける列。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.1)
    let runningIndex = -1
    let startY = 0
    for (let i = 0; i < 200 && runningIndex < 0; i++) {
      sys.update(100)
      const idx = sys.dropletPhases().indexOf('running')
      if (idx >= 0) {
        runningIndex = idx
        startY = sys.dropletPositions()[idx].y
      }
    }
    expect(runningIndex).toBeGreaterThanOrEqual(0)
    sys.update(300)
    const positions = sys.dropletPositions()
    // 同じ滴 (スポーン順は安定) が下へ移動している。
    expect(positions[runningIndex].y).toBeGreaterThan(startY)
    sys.destroy()
  })

  it('滴はやがて消える (生成と消滅が両方起きる)', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.1)
    let prev = 0
    let sawDecrease = false
    let sawAlive = false
    for (let i = 0; i < 400; i++) {
      sys.update(100)
      const count = sys.activeCount
      if (count > 0) sawAlive = true
      if (count < prev) sawDecrease = true
      prev = count
    }
    expect(sawAlive).toBe(true)
    expect(sawDecrease).toBe(true)
    sys.destroy()
    expect(sys.activeCount).toBe(0)
  })

  it('deltaMS が 0・負値・NaN では何も起きない', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    sys.update(0)
    sys.update(-100)
    sys.update(Number.NaN)
    expect(sys.activeCount).toBe(0)
    sys.destroy()
  })
})
