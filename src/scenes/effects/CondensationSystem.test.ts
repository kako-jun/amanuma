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
  condensationMaxHalfExtents,
  condensationRegions,
  plateOuterRect,
} from './CondensationSystem'
import { BEAKER_INNER } from '../../assets/plates'

const BOARD_W = 240
const BOARD_H = 480

/** 呼び出し順に script を返し、尽きたら fallback を返し続ける rng。 */
function scriptedRng(script: number[], fallback = 0): () => number {
  let i = 0
  return () => (i < script.length ? script[i++] : fallback)
}

/** 描画範囲 (extent) が盤面矩形 (0,0)-(BOARD_W,BOARD_H) と重なるか。 */
function extentIntersectsBoard(e: {
  x: number
  y: number
  halfWidth: number
  halfHeight: number
}): boolean {
  return (
    e.x + e.halfWidth > 0 &&
    e.x - e.halfWidth < BOARD_W &&
    e.y + e.halfHeight > 0 &&
    e.y - e.halfHeight < BOARD_H
  )
}

describe('plateOuterRect', () => {
  it('水域 (BEAKER_INNER) が盤面矩形に一致する外形を返す', () => {
    const plate = plateOuterRect(BOARD_W, BOARD_H)
    // 外形に BEAKER_INNER を適用すると盤面矩形 (0,0)-(240,480) に戻る。
    expect(plate.x + plate.width * BEAKER_INNER.left).toBeCloseTo(0, 5)
    expect(plate.x + plate.width * BEAKER_INNER.right).toBeCloseTo(BOARD_W, 5)
    expect(plate.y + plate.height * BEAKER_INNER.top).toBeCloseTo(0, 5)
    expect(plate.y + plate.height * BEAKER_INNER.bottom).toBeCloseTo(BOARD_H, 5)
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
    const outside = pos.x < 0 || pos.x > BOARD_W || pos.y < 0 || pos.y > BOARD_H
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

describe('condensationMaxHalfExtents', () => {
  it('最大サイズ・最大成長・最大伸びで見積もる (16px × 1.6)', () => {
    const half = condensationMaxHalfExtents(16, 1.6)
    // 横: 25.6 / 2 = 12.8。縦: 25.6 × 1.25 (縦横比) × 1.6 (伸び) / 2。
    expect(half.halfWidth).toBeCloseTo(12.8, 5)
    expect(half.halfHeight).toBeCloseTo(25.6, 5)
  })
})

describe('描画範囲 (extent) での盤面外保証 (Issue #82 レビュー M1/S1)', () => {
  // スポーン時の rng 消費順: (コンストラクタの間隔) → 間隔 → 帯 →
  // サイズ → 成長倍率 → 成長時間 → x → y → テクスチャ。
  it('S1: 上帯のスポーンは最大半径でクランプされ、描画範囲が水面を越えない', () => {
    const rng = scriptedRng(
      // 帯=top、サイズ/成長は最大寄り (0.99)、y は水面際 (0.99)。
      [0, 0.99, 0.99, 0.99, 0.99, 0.5, 0.5, 0.99, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(1400) // スポーン間隔 (rng 0 → 1400ms) 到達
    expect(sys.activeCount).toBe(1)
    const size = 9 + 0.99 * 7
    const growth = 1.3 + 0.99 * 0.3
    const maxHalf = condensationMaxHalfExtents(size, growth)
    const [pos] = sys.dropletPositions()
    // 中心は最悪ケースの縦半分だけ水面から上に置かれる。
    expect(pos.y).toBeCloseTo(-maxHalf.halfHeight, 5)
    const [ext] = sys.dropletExtents()
    expect(ext.y + ext.halfHeight).toBeLessThanOrEqual(0)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('S1: 左帯のスポーンは最大半径でクランプされ、描画範囲が盤面へ食み出さない', () => {
    // Issue #92 で最小限の修正: 最大サイズの滴は左ガラス余白
    // (シルエット内幅) に描画範囲が収まらないため、サイズ/成長は
    // 最小 (0) に変更した。最大寄りの滴は別帯へフォールバックする
    // 挙動になる (右帯テスト参照)。
    const rng = scriptedRng(
      // 帯=left、x は盤面際 (0.99)、サイズ/成長は最小 (0)。
      [0, 0.99, 0, 0, 0, 0.5, 0.99, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(1400)
    expect(sys.activeCount).toBe(1)
    const size = 9
    const growth = 1.3
    const maxHalf = condensationMaxHalfExtents(size, growth)
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeCloseTo(-maxHalf.halfWidth, 5)
    const [ext] = sys.dropletExtents()
    expect(ext.x + ext.halfWidth).toBeLessThanOrEqual(0)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('S1/#92: 右帯はシルエット内幅が最小の滴より狭く収まらないため、左帯へフォールバックする', () => {
    // Issue #92 で書き換え (最小限の修正): 右壁は実測で盤面換算
    // 約 5px しか幅が無く、最小サイズの滴でも描画範囲がシルエット
    // 内に収まらない。スポーンは収まる帯 (左帯) へフォールバックし、
    // 描画範囲はシルエットの内側かつ盤面の外側に収まる。
    const rng = scriptedRng(
      // 帯=right、x は盤面際 (0)、サイズ/成長は最小 (0)。
      [0, 0.99, 0.5, 0, 0, 0.5, 0, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(1400)
    expect(sys.activeCount).toBe(1)
    const size = 9
    const growth = 1.3
    const maxHalf = condensationMaxHalfExtents(size, growth)
    const plate = plateOuterRect(BOARD_W, BOARD_H)
    // シルエット左端 (u=0.083) の盤面ローカル x。
    const silhouetteLeftX = plate.x + plate.width * 0.083
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeCloseTo(silhouetteLeftX + maxHalf.halfWidth, 5)
    const [ext] = sys.dropletExtents()
    expect(ext.x - ext.halfWidth).toBeGreaterThanOrEqual(silhouetteLeftX - 1e-9)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('M1: 上帯から流れ始めた滴は盤面矩形へ入る前に消え、全滴の描画範囲が常時盤面外', () => {
    const rng = scriptedRng(
      // 1 滴目: 帯=top、x は盤面上空 (0.5)、成長時間は最短 (0)。
      // 以降の抽選は fallback 0 (左帯スポーン、流れ抽選は常時当たり)。
      [0, 0.99, 0.99, 0.5, 0.5, 0, 0.5, 0.9, 0.5],
      0
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    let sawTopDroplet = false
    let sawRunningOverBoard = false
    let topDropletGone = false
    for (let step = 0; step < 400; step++) {
      sys.update(100)
      const positions = sys.dropletPositions()
      const phases = sys.dropletPhases()
      // どのステップでも、どの滴も描画範囲が盤面矩形と重ならない。
      for (const ext of sys.dropletExtents()) {
        expect(extentIntersectsBoard(ext)).toBe(false)
      }
      const overBoardIdx = positions.findIndex(
        p => p.x > 0 && p.x < BOARD_W && p.y < 0
      )
      if (overBoardIdx >= 0) {
        sawTopDroplet = true
        if (phases[overBoardIdx] === 'running') sawRunningOverBoard = true
      } else if (sawTopDroplet) {
        topDropletGone = true
      }
    }
    // 上帯の滴が現れ、流れフェーズに入り、盤面へ入らずに消えた。
    expect(sawTopDroplet).toBe(true)
    expect(sawRunningOverBoard).toBe(true)
    expect(topDropletGone).toBe(true)
    sys.destroy()
  })
})
