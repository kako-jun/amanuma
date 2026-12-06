/**
 * CondensationSystem の単体テスト (Issue #82 第2期)。
 *
 * 幾何 (プレート外形・滴を置ける帯が盤面矩形の外側であること) と
 * ライフサイクル (スポーン → 成長 → 静止 → 流れ → 消滅) を
 * 固定 rng で検証する。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  CONDENSATION_BASE_ALPHA,
  CONDENSATION_FRONT_ALPHA,
  CONDENSATION_FRONT_MAX_DISPLAY_PX,
  CONDENSATION_FRONT_SIZE_MAX_PX,
  CONDENSATION_FRONT_SIZE_MIN_PX,
  CONDENSATION_GROWTH_MAX,
  CONDENSATION_MAX_ALIVE,
  CONDENSATION_MIN_GAP_PX,
  CONDENSATION_REGION_WEIGHTS,
  CONDENSATION_RUN_CHANCE_PER_CHECK,
  CONDENSATION_SIZE_MAX_PX,
  CONDENSATION_SIZE_MIN_PX,
  CONDENSATION_SPAWN_INTERVAL_MAX_MS,
  CONDENSATION_SPAWN_INTERVAL_MIN_MS,
  CondensationSystem,
  condensationCirclesClear,
  condensationGrowthLimit,
  condensationMaxHalfExtents,
  condensationMaxRadiusPx,
  condensationRadiusPx,
  condensationRegions,
  pickCondensationRegion,
  plateOuterRect,
  silhouetteCentreRangeX,
} from './CondensationSystem'
import type { CondensationRegion, PlateRect } from './CondensationSystem'
import {
  BEAKER_INNER,
  BEAKER_SILHOUETTE_PROFILE,
  beakerSilhouetteAt,
} from '../../assets/plates'
import { getCondensationTextures } from '../../assets/effects'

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
    // Issue #94 で front 帯が加わり 4 帯になった。
    expect(regions.length).toBe(4)
    for (const r of regions) {
      if (r.side === 'front') {
        // front は盤面矩形そのもの = 水域の前面ガラス (Issue #94)。
        expect(r.x).toBe(0)
        expect(r.y).toBe(0)
        expect(r.width).toBe(BOARD_W)
        expect(r.height).toBe(BOARD_H)
        continue
      }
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
    // rng 0.3: スポーン間隔 = 7000 + 0.3*9000 = 9700ms (Issue #94)。
    // 帯は重み付き抽選で top になる列 (0.5 では front になってしまう)。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.3)
    expect(sys.activeCount).toBe(0)
    sys.update(9699)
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
    // スポーン (rng 0.5 の間隔 11500ms、Issue #94)。単発の大きな
    // update ではスポーンしたフレームで滴が老化してしまうため刻む。
    sys.update(11499)
    sys.update(1)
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
    // rng 0.05: 流れ抽選 (0.08、Issue #94 で 0.16 から引き下げ) に当たり続ける列。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.05)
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
      // 帯=top (重み付き抽選で top になる roll 0.4)、サイズ/成長は
      // 最大寄り (0.99)、y は水面際 (0.99)。
      [0, 0.99, 0.4, 0.99, 0.99, 0.5, 0.5, 0.99, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000) // スポーン間隔 (rng 0 → 7000ms、Issue #94 で間引き) 到達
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
    sys.update(7000)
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
      // 帯=right (重み付き抽選で right になる roll 0.25)、x は盤面際 (0)、
      // サイズ/成長は最小 (0)。
      [0, 0.99, 0.25, 0, 0, 0.5, 0, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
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

  it('M1: 上帯から流れ始めた滴は水面ラインを越えて前面へ移り (Issue #94)、全滴の描画範囲が常時シルエット内', () => {
    // Issue #94 で仕様変更: 従来は「盤面矩形へ入る前に消える」ことを
    // 検証していたが、上帯→前面は同一ガラス面のため移行を許可する
    // ようになった。ここでは移行が起き、前面でもシルエット制約が
    // 保たれ、やがて消えることを検証する。
    const rng = scriptedRng(
      // 1 滴目: 帯=top (重み付き抽選で top になる roll 0.4)、x は
      // 盤面上空 (0.5)、成長時間は最短 (0)。
      // 以降の抽選は fallback 0 (左帯スポーン、流れ抽選は常時当たり)。
      [0, 0.99, 0.4, 0.5, 0.5, 0, 0.5, 0.9, 0.5],
      0
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    let sawTopDroplet = false
    let sawRunningOverBoard = false
    let sawFrontDroplet = false
    let frontDropletGone = false
    for (let step = 0; step < 400; step++) {
      sys.update(100)
      const positions = sys.dropletPositions()
      const phases = sys.dropletPhases()
      // どのステップでも、どの滴も描画範囲がシルエット内にある
      // (前面の滴は盤面矩形の内側が居場所なので、盤面との重なり
      // 自体は Issue #94 以降は前面でのみ起こりうる)。
      for (const ext of sys.dropletExtents()) {
        expectExtentWithinSilhouette(ext)
      }
      const overBoardIdx = positions.findIndex(
        p => p.x > 0 && p.x < BOARD_W && p.y < 0
      )
      if (overBoardIdx >= 0) {
        sawTopDroplet = true
        if (phases[overBoardIdx] === 'running') sawRunningOverBoard = true
      }
      const frontIdx = positions.findIndex(
        p => p.x > 0 && p.x < BOARD_W && p.y > 0
      )
      if (frontIdx >= 0) {
        sawFrontDroplet = true
      } else if (sawFrontDroplet) {
        frontDropletGone = true
      }
    }
    // 上帯の滴が現れ、流れフェーズに入り、水面ラインを越えて
    // 前面へ移り、前面を流れ下って消えた。
    expect(sawTopDroplet).toBe(true)
    expect(sawRunningOverBoard).toBe(true)
    expect(sawFrontDroplet).toBe(true)
    expect(frontDropletGone).toBe(true)
    sys.destroy()
  })
})

/**
 * Issue #92 のシルエット制約テスト用ヘルパー。
 *
 * プレート外形 (盤面 240×480): x≈−39.793, y≈−82.041, w≈310.881,
 * h≈612.245。シルエット本体 (v≤0.92) の左端 x≈−13.990 / 右端
 * x≈244.663。期待値はリテラルではなく plateOuterRect と節点値から
 * 導出し、丸め誤差で境界がずれないようにする。
 */
const PLATE = plateOuterRect(BOARD_W, BOARD_H)
/** シルエット本体平坦部の左端・右端の盤面ローカル x。 */
const SILHOUETTE_LEFT_X = PLATE.x + PLATE.width * 0.083
const SILHOUETTE_RIGHT_X = PLATE.x + PLATE.width * 0.915

type Extent = { x: number; y: number; halfWidth: number; halfHeight: number }

/**
 * extent の全域がビーカー外形シルエットの内側にあることを検証する。
 * シルエットの左右端は v 方向に区分線形なので、範囲の上下端とその間
 * の全節点で評価すれば十分。
 */
function expectExtentWithinSilhouette(e: Extent): void {
  const vTop = (e.y - e.halfHeight - PLATE.y) / PLATE.height
  const vBottom = (e.y + e.halfHeight - PLATE.y) / PLATE.height
  const vs = [vTop, vBottom]
  for (const knot of BEAKER_SILHOUETTE_PROFILE) {
    if (knot.v > vTop && knot.v < vBottom) vs.push(knot.v)
  }
  for (const v of vs) {
    const s = beakerSilhouetteAt(v)
    expect(s).not.toBeNull()
    expect(e.x - e.halfWidth).toBeGreaterThanOrEqual(
      PLATE.x + s!.left * PLATE.width - 1e-9
    )
    expect(e.x + e.halfWidth).toBeLessThanOrEqual(
      PLATE.x + s!.right * PLATE.width + 1e-9
    )
  }
}

/** extent の下端が対応するプレート比率 v。 */
function extentVBottom(e: Extent): number {
  return (e.y + e.halfHeight - PLATE.y) / PLATE.height
}

describe('silhouetteCentreRangeX (Issue #92)', () => {
  it('B1: 本体平坦部の高さでは minX=シルエット左端+halfWidth、maxX=右端−halfWidth', () => {
    // 最小滴の halfWidth=5.85。y=100, halfHeight=10 の範囲は
    // v≈0.281〜0.314 で平坦部のみに収まる。
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 5.85, 10)
    expect(range).not.toBeNull()
    expect(range!.minX).toBeCloseTo(SILHOUETTE_LEFT_X + 5.85, 5)
    expect(range!.maxX).toBeCloseTo(SILHOUETTE_RIGHT_X - 5.85, 5)
  })

  it('B2: 許容幅の下側 — halfWidth=128.326 では幅 ≈2px の範囲が残る', () => {
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 128.326, 10)
    expect(range).not.toBeNull()
    // シルエット幅 258.65285 − 2×128.326 = 2.00085
    expect(range!.maxX - range!.minX).toBeCloseTo(2.001, 2)
    expect(range!.minX).toBeCloseTo(SILHOUETTE_LEFT_X + 128.326, 5)
  })

  it('B3: 許容幅の境界 — halfWidth=129.326 では範囲がほぼ一点 (幅 < 0.01px) になる', () => {
    // シルエット半幅の正確値は 129.32642… のため、129.326 では
    // 幅 ≈0.00085px の範囲が残る (完全な一点ではない)。
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 129.326, 10)
    expect(range).not.toBeNull()
    expect(range!.maxX - range!.minX).toBeGreaterThanOrEqual(0)
    expect(range!.maxX - range!.minX).toBeLessThan(0.01)
    expect(range!.minX).toBeCloseTo(range!.maxX, 2)
  })

  it('B4: 許容幅の上側 — halfWidth=130.326 ではシルエット幅を超え null', () => {
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 130.326, 10)
    ).toBeNull()
  })

  it('B5: vTop=0 の境界3点 — 境界の 1px 上は null、境界ちょうどと 1px 下は非 null', () => {
    // halfHeight=10 で vTop=0 になる中心 y は PLATE.y + 10 ≈ −72.041。
    // (QA 表のリテラル −72.041 は丸めで境界の 0.0002px 上にあり
    // vTop が微小な負値になるため、境界は導出値で固定する。)
    const yBoundary = PLATE.y + 10
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary - 1, 5, 10)
    ).toBeNull()
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary, 5, 10)
    ).not.toBeNull()
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary + 1, 5, 10)
    ).not.toBeNull()
  })

  it('B6: vBottom=0.965 の境界3点 — 境界の 1px 上と境界ちょうどは非 null、1px 下は null', () => {
    // halfHeight=10 で vBottom=0.965 になる中心 y は
    // PLATE.y + 0.965×PLATE.height − 10 ≈ 498.776。
    // (QA 表のリテラル 498.78 は丸めで境界の 0.0045px 下にあり
    // vBottom が 0.965 を微小に超えるため、境界は導出値で固定する。)
    const yBoundary = PLATE.y + 0.965 * PLATE.height - 10
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary - 1, 5, 10)
    ).not.toBeNull()
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary, 5, 10)
    ).not.toBeNull()
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, yBoundary + 1, 5, 10)
    ).toBeNull()
  })

  it('B7: extent が節点 0.92・0.93 を跨ぐと最内側の値 (left 0.14 / right 0.855) が支配する', () => {
    // vTop=0.90, vBottom=0.94 の範囲: 内部節点 0.92 / 0.93 と
    // 下端 0.94 の評価の中で、left は 0.94 の 0.14、right は
    // 0.94 の 0.855 が最内側になる。
    const halfHeight = 0.02 * PLATE.height
    const y = PLATE.y + 0.92 * PLATE.height
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, y, 5, halfHeight)
    expect(range).not.toBeNull()
    expect(range!.minX).toBeCloseTo(PLATE.x + PLATE.width * 0.14 + 5, 4)
    expect(range!.maxX).toBeCloseTo(PLATE.x + PLATE.width * 0.855 - 5, 4)
  })

  it('B8: extent が本体平坦部のみに収まれば、高さが変わっても範囲は平坦部の値のまま', () => {
    const a = silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 5, 10)
    const b = silhouetteCentreRangeX(BOARD_W, BOARD_H, 300, 5, 10)
    expect(a).not.toBeNull()
    expect(b).not.toBeNull()
    expect(b!.minX).toBeCloseTo(a!.minX, 9)
    expect(b!.maxX).toBeCloseTo(a!.maxX, 9)
    expect(a!.minX).toBeCloseTo(SILHOUETTE_LEFT_X + 5, 5)
    expect(a!.maxX).toBeCloseTo(SILHOUETTE_RIGHT_X - 5, 5)
  })

  it('B9: vBottom ちょうど 0.92 でも平坦部の値で評価され、跨ぎケースと連続する', () => {
    // vTop=0.85, vBottom=0.92: 節点 0.92 は内部 (厳密に内側) ではなく
    // 端点として平坦部の値で評価される。
    const halfHeight = 0.035 * PLATE.height
    const y = PLATE.y + 0.885 * PLATE.height
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, y, 5, halfHeight)
    expect(range).not.toBeNull()
    expect(range!.minX).toBeCloseTo(SILHOUETTE_LEFT_X + 5, 5)
    expect(range!.maxX).toBeCloseTo(SILHOUETTE_RIGHT_X - 5, 5)
    // vBottom を 0.92005 まで僅かに跨がせても範囲は連続にしか動かない。
    const halfHeight2 = (0.07005 / 2) * PLATE.height
    const y2 = PLATE.y + 0.885025 * PLATE.height
    const crossed = silhouetteCentreRangeX(BOARD_W, BOARD_H, y2, 5, halfHeight2)
    expect(crossed).not.toBeNull()
    expect(Math.abs(crossed!.minX - range!.minX)).toBeLessThan(0.2)
    expect(Math.abs(crossed!.maxX - range!.maxX)).toBeLessThan(0.2)
  })

  it('B10: y=NaN / halfWidth=Infinity / extent 全体がプレート上端より上、のいずれでも例外なく null', () => {
    expect(() =>
      silhouetteCentreRangeX(BOARD_W, BOARD_H, Number.NaN, 5, 10)
    ).not.toThrow()
    expect(
      silhouetteCentreRangeX(BOARD_W, BOARD_H, Number.NaN, 5, 10)
    ).toBeNull()
    expect(
      silhouetteCentreRangeX(
        BOARD_W,
        BOARD_H,
        100,
        Number.POSITIVE_INFINITY,
        10
      )
    ).toBeNull()
    // 中心 y=−200 は extent 全体がプレート上端 (y≈−82) より上。
    expect(silhouetteCentreRangeX(BOARD_W, BOARD_H, -200, 5, 10)).toBeNull()
  })

  it('B11: extent が v=0.95〜0.965 のみにあるとき、幅 192.746px 基準の範囲になる', () => {
    // vTop=0.955, vBottom=0.96: 両端とも底平坦部 {0.19, 0.81}、
    // 内部節点なし。シルエット幅は 0.62×PLATE.width ≈ 192.746px。
    const halfHeight = 0.0025 * PLATE.height
    const y = PLATE.y + 0.9575 * PLATE.height
    const range = silhouetteCentreRangeX(BOARD_W, BOARD_H, y, 5, halfHeight)
    expect(range).not.toBeNull()
    expect(range!.minX).toBeCloseTo(PLATE.x + PLATE.width * 0.19 + 5, 5)
    expect(range!.maxX).toBeCloseTo(PLATE.x + PLATE.width * 0.81 - 5, 5)
    expect(range!.maxX - range!.minX).toBeCloseTo(192.746 - 10, 3)
  })

  it('B12: halfWidth が負では例外なく null (レビュー N1 の防御)', () => {
    expect(() =>
      silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, -1, 10)
    ).not.toThrow()
    expect(silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, -1, 10)).toBeNull()
    expect(silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, -0.001, 10)).toBeNull()
  })

  it('B13: halfHeight が負では例外なく null (レビュー N1 の防御)', () => {
    expect(() =>
      silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 5, -1)
    ).not.toThrow()
    expect(silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 5, -1)).toBeNull()
    expect(silhouetteCentreRangeX(BOARD_W, BOARD_H, 100, 5, -0.001)).toBeNull()
  })
})

describe('スポーン帯フォールバック (Issue #92, デシジョンテーブル)', () => {
  // スポーン時の rng 消費順: (コンストラクタの間隔) → 間隔 → 帯 →
  // サイズ → 成長倍率 → 成長時間 → fracX → fracY → テクスチャ。
  // 候補順は [選択帯, …残り帯を left→right→top の定義順]。
  // なお DT-4 (第1候補が range 無 → フォールバック) 相当は既存の
  // 「S1/#92: 右帯は…左帯へフォールバックする」テストで固定済みのため
  // ここでは重複作成しない (C2 は欠番)。

  it('C1 (DT-1): 左帯選択・最小滴は第1候補の左帯にスポーンし、extent がシルエット内かつ盤面外', () => {
    const rng = scriptedRng(
      // 帯=left、サイズ/成長は最小 (0)、fracX は盤面際 (0.99)。
      [0, 0, 0, 0, 0, 0.5, 0.99, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const maxHalf = condensationMaxHalfExtents(9, 1.3)
    const [pos] = sys.dropletPositions()
    // 左帯クランプ位置 (中心は盤面左端から最大 halfWidth だけ外)。
    expect(pos.x).toBeCloseTo(-maxHalf.halfWidth, 5)
    expect(pos.x).toBeLessThan(0)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('C3 (DT-2): 左帯選択・最大寄りの滴は左帯が盤面重なりで不成立となり、上帯へフォールバックする', () => {
    const rng = scriptedRng(
      // 帯=left、サイズ/成長は最大寄り (0.99)、fracX/fracY は中央。
      [0, 0, 0, 0.99, 0.99, 0.5, 0.5, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    // 上帯に落ちた: 中心は盤面の x 範囲内かつ水面より上。
    expect(pos.x).toBeGreaterThan(0)
    expect(pos.x).toBeLessThan(BOARD_W)
    expect(pos.y).toBeLessThan(0)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('C4 (DT-4′): 右帯選択・最大寄りの滴は右帯も左帯も盤面重なりで不成立となり、候補順どおり上帯へフォールバックする', () => {
    const rng = scriptedRng(
      // 帯=right (重み付き抽選で right になる roll 0.25)、
      // サイズ/成長は最大寄り (0.99)。
      [0, 0, 0.25, 0.99, 0.99, 0.5, 0.5, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeGreaterThan(0)
    expect(pos.x).toBeLessThan(BOARD_W)
    expect(pos.y).toBeLessThan(0)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('C5 (DT-3/DT-5): 全帯不成立のときスポーンせず例外も出ない (微小な盤面幅で固定)', () => {
    // 本番寸法 (240×480) では上帯・前面帯が常時成立するため
    // 「全帯不成立」は到達不能な防御経路になる。盤面幅 20px では
    // 左右帯が帯として成立せず (幅不足で regions から除外)、
    // シルエット幅自体が最大寄りの滴より狭いため top / front の
    // 両帯とも silhouetteCentreRangeX が null になり、全候補が
    // 不成立になることをここで固定する (Issue #94 で front 帯が
    // 増えたため、従来の盤面高さ 60px の固定は盤面幅に変更した)。
    // 盤面幅 8px では左右帯・上帯が幅不足で成立せず、残る front
    // 帯もシルエット幅が約 8.6px しかなく、前面の最小の滴
    // (最大 halfWidth 約 4.9px) の直径にも満たないため収まらない。
    expect(condensationRegions(8, BOARD_H)).toHaveLength(1)
    const rng = scriptedRng([0, 0, 0, 0.99, 0.99, 0.5, 0.5, 0.5], 0.5)
    const sys = new CondensationSystem(8, BOARD_H, rng)
    expect(() => {
      for (let i = 0; i < 10; i++) sys.update(7000)
    }).not.toThrow()
    expect(sys.activeCount).toBe(0)
    sys.destroy()
  })

  it('C6 回帰 R1: 右帯・最大滴を指定しても生成位置の extent 右端がシルエット右端 (244.663) を超えない', () => {
    const rng = scriptedRng(
      // 帯=right (重み付き抽選で right になる roll 0.25)、
      // サイズ/成長は最大寄り、fracX=0 (旧実装では
      // x≈252.7 に置かれ extent 右端がシルエット外へ出ていた)。
      [0, 0, 0.25, 0.99, 0.99, 0.5, 0, 0.5, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    expect(pos.x).not.toBeCloseTo(252.7, 0)
    const [ext] = sys.dropletExtents()
    expect(ext.x + ext.halfWidth).toBeLessThanOrEqual(SILHOUETTE_RIGHT_X + 1e-9)
    expectExtentWithinSilhouette(ext)
    sys.destroy()
  })

  it('C7 回帰 R2: 上帯 fracX=0 の旧位置 x≈−33.8 はシルエット左端の内側へクランプされる', () => {
    const rng = scriptedRng(
      // 帯=top (重み付き抽選で top になる roll 0.4)、最小滴、
      // fracX=0 (帯の左端 = プレート内側左端)。
      [0, 0, 0.4, 0, 0, 0.5, 0, 0.99, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const maxHalf = condensationMaxHalfExtents(9, 1.3)
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeCloseTo(SILHOUETTE_LEFT_X + maxHalf.halfWidth, 5)
    const [ext] = sys.dropletExtents()
    expect(ext.x - ext.halfWidth).toBeGreaterThanOrEqual(
      SILHOUETTE_LEFT_X - 1e-9
    )
    sys.destroy()
  })

  it('C7 回帰 R2: 上帯 fracX=1 (右上隅) も対称にシルエット右端の内側へクランプされる', () => {
    const rng = scriptedRng([0, 0, 0.4, 0, 0, 0.5, 1, 0.99, 0.5], 0.5)
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const maxHalf = condensationMaxHalfExtents(9, 1.3)
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeCloseTo(SILHOUETTE_RIGHT_X - maxHalf.halfWidth, 5)
    const [ext] = sys.dropletExtents()
    expect(ext.x + ext.halfWidth).toBeLessThanOrEqual(SILHOUETTE_RIGHT_X + 1e-9)
    sys.destroy()
  })

  it('C8 回帰 R3: 左帯 fracY≈1 (extent の vBottom > 0.965) はその帯でスポーンされず、上帯でのみ生成される', () => {
    const rng = scriptedRng(
      // 帯=left、最小滴、fracY=0.99 (左帯の最下部)。
      [0, 0, 0, 0, 0, 0.5, 0.5, 0.99, 0.5],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const maxHalf = condensationMaxHalfExtents(9, 1.3)
    const [pos] = sys.dropletPositions()
    // 左帯最下部 (y≈518) ではなく、上帯のクランプ位置に生成される。
    expect(pos.y).toBeCloseTo(-maxHalf.halfHeight, 5)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })
})

describe('ライフサイクルを通したシルエット不変条件 (Issue #92)', () => {
  it('D1: 複数の rng で長時間 update を刻んでも、全滴の extent が常時シルエット内かつ盤面外 (全フェーズ通過)', () => {
    // rng 0.05: 左帯スポーン→成長→静止→流れ→消滅 (流れ抽選 0.08 未満)。
    // rng 0.3: 上帯スポーン (重み付き抽選で top、0.5 では front に
    // なってしまう) →成長→静止→フェードアウト消滅。
    const phasesSeen = new Set<string>()
    for (const constant of [0.05, 0.3]) {
      const sys = new CondensationSystem(BOARD_W, BOARD_H, () => constant)
      for (let step = 0; step < 600; step++) {
        sys.update(100)
        for (const phase of sys.dropletPhases()) phasesSeen.add(phase)
        for (const ext of sys.dropletExtents()) {
          expectExtentWithinSilhouette(ext)
          expect(extentIntersectsBoard(ext)).toBe(false)
        }
      }
      sys.destroy()
    }
    expect(phasesSeen).toContain('growing')
    expect(phasesSeen).toContain('sitting')
    expect(phasesSeen).toContain('running')
    expect(phasesSeen).toContain('fading')
  })

  it('D2: growing 中に extent が最大値まで育っても、左端がシルエット左端に接したまま内側に収まる', () => {
    // rng 0.1 の滴はシルエット左端でクランプされてスポーンするため、
    // 最大まで成長すると extent 左端がシルエット左端に一致する。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.1)
    const maxHalf = condensationMaxHalfExtents(9.7, 1.33)
    let sawMaxGrowth = false
    for (let step = 0; step < 200; step++) {
      sys.update(100)
      const [ext] = sys.dropletExtents()
      if (!ext) continue
      expectExtentWithinSilhouette(ext)
      if (Math.abs(ext.halfWidth - maxHalf.halfWidth) < 1e-9) {
        sawMaxGrowth = true
        expect(ext.x - ext.halfWidth).toBeCloseTo(SILHOUETTE_LEFT_X, 3)
      }
    }
    expect(sawMaxGrowth).toBe(true)
    sys.destroy()
  })

  it('D3: sitting→running 遷移の最初のフレームでも extent がシルエット外・盤面内に出ない', () => {
    // rng 0.05: 流れ抽選 (0.08) に当たる列 (Issue #94 で確率引き下げ)。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.05)
    let prevPhase: string | undefined
    let sawTransition = false
    for (let step = 0; step < 300 && !sawTransition; step++) {
      sys.update(100)
      const phases = sys.dropletPhases()
      if (prevPhase === 'sitting' && phases[0] === 'running') {
        sawTransition = true
        const [ext] = sys.dropletExtents()
        expectExtentWithinSilhouette(ext)
        expect(extentIntersectsBoard(ext)).toBe(false)
      }
      prevPhase = phases[0]
    }
    expect(sawTransition).toBe(true)
    sys.destroy()
  })
})

/**
 * E1 / E3 共通の観測シナリオ: 左帯の下部 (y≈398) にスポーンした滴が
 * 流下して底テーパー (v>0.92) へ入るまでを 1ms 刻みで追跡し、
 * 滴 0 の extent 列と消去有無を返す。
 */
function observeTaperRun(): { steps: Extent[]; removed: boolean } {
  const rng = scriptedRng(
    // 帯=left、サイズ/成長は小さめ (0.1)、fracY=0.79 (y≈398)。
    // 以降は fallback 0 (流れ抽選は常時当たり)。
    [0, 0.5, 0, 0.1, 0.1, 0, 0.5, 0.79, 0.5],
    0
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  const steps: Extent[] = []
  // スポーン間隔 7000ms を 100ms 刻みで進める (単発 update では
  // スポーンしたフレームで滴が 7000ms 分老化してしまうため)。
  for (let i = 0; i < 70; i++) sys.update(100)
  const first = sys.dropletExtents()[0]
  if (first) steps.push(first)
  // 成長→静止→流れ開始まで 100ms 刻み。
  for (let i = 0; i < 200 && sys.dropletPhases()[0] !== 'running'; i++) {
    sys.update(100)
    const ext = sys.dropletExtents()[0]
    if (ext) steps.push(ext)
  }
  // 流下中は 1ms 刻みで追跡する (テーパーでの x 追随は px 未満の
  // 窓で起きるため)。滴 0 が消えると次の滴が先頭に来て y が
  // 大きく跳ぶので、それを消去として検出する。
  let removed = false
  for (let i = 0; i < 20000; i++) {
    const before = sys.dropletExtents()[0]
    if (!before) {
      removed = true
      break
    }
    sys.update(1)
    const after = sys.dropletExtents()[0]
    if (!after || before.y - after.y > 50) {
      removed = true
      break
    }
    steps.push(after)
  }
  sys.destroy()
  return { steps, removed }
}

/**
 * E2 系共通の観測シナリオ: 左帯の下部・底ガラス帯 (y≈494、
 * スポーン時の extent の vBottom≈0.95) にスポーンした滴を、
 * 成長・静止・流下・消去まで追跡する。
 *
 * レビュー M1 修正後の実態: この滴は中心 x がシルエットクランプで
 * 盤面の x 範囲内に入るが、移動前の描画範囲の下端が既に y=0 より
 * 下にあるため盤面上空ガード (wasAboveBoard) の対象外となり、
 * 流下開始の最初のフレームでは消えない。実際に流下を続け、
 * 流下先の extent の vBottom が 0.965 を超えて
 * silhouetteCentreRangeX が null を返すフレームで消える。
 *
 * 後続スポーンは fallback 0 の列では全帯不成立となり発生しない
 * ため、生存中の滴は常にこの 1 つだけ (index 0) である。
 */
function observeBottomBandRun(): {
  steps: Extent[]
  firstRunning: Extent | null
  runningSteps: Extent[]
  removed: boolean
  lastPhaseBeforeRemoval: string | undefined
} {
  const rng = scriptedRng(
    // 帯=left、最小滴、fracY=0.95: 盤面の下 (底ガラス帯) に
    // スポーンする。以降は fallback 0 (流れ抽選は常時当たり)。
    [0, 0, 0, 0, 0, 0, 0.5, 0.95, 0.5],
    0
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  const steps: Extent[] = []
  const runningSteps: Extent[] = []
  // スポーン間隔 7000ms を 100ms 刻みで進める (単発 update では
  // スポーンしたフレームで滴が 7000ms 分老化してしまうため)。
  for (let i = 0; i < 70; i++) sys.update(100)
  const spawn = sys.dropletExtents()[0]
  if (spawn) steps.push(spawn)
  // 成長→静止→流下開始まで 100ms 刻み。running へ遷移した
  // update が流下開始の最初のフレームで、その extent を
  // firstRunning とする (旧ガードではこのフレームで消えていた)。
  let firstRunning: Extent | null = null
  for (let i = 0; i < 200 && !firstRunning; i++) {
    sys.update(100)
    const ext = sys.dropletExtents()[0]
    if (!ext) break
    steps.push(ext)
    if (sys.dropletPhases()[0] === 'running') {
      firstRunning = ext
      runningSteps.push(ext)
    }
  }
  // 流下中は 1ms 刻みで追跡する (vBottom が 0.965 を超えるまでの
  // 残りは数 px しかなく、100ms 刻みでは次の 1 フレームで
  // 消えてしまう)。
  let removed = false
  let lastPhaseBeforeRemoval: string | undefined
  if (firstRunning) {
    for (let i = 0; i < 20000; i++) {
      lastPhaseBeforeRemoval = sys.dropletPhases()[0]
      sys.update(1)
      const ext = sys.dropletExtents()[0]
      if (!ext) {
        removed = true
        break
      }
      steps.push(ext)
      runningSteps.push(ext)
    }
  }
  sys.destroy()
  return { steps, firstRunning, runningSteps, removed, lastPhaseBeforeRemoval }
}

describe('流下中のシルエット追随 (Issue #92)', () => {
  it('E1: 左帯の滴がテーパー区間 (v>0.92) へ流下すると x が内側へ寄り、extent 左端がシルエット左端以上を維持する', () => {
    const { steps } = observeTaperRun()
    expect(steps.length).toBeGreaterThan(0)
    const spawnX = steps[0].x
    let maxX = spawnX
    for (const ext of steps) {
      maxX = Math.max(maxX, ext.x)
      expectExtentWithinSilhouette(ext)
    }
    // テーパーで壁が内側へ寄る分、中心 x が 1px 以上内側へ寄った。
    expect(maxX).toBeGreaterThan(spawnX + 1)
  })

  it('E3: テーパーで内側へ寄せられた結果 extent が盤面へ入る滴は、盤面内位置で描画されず消去される', () => {
    const { steps, removed } = observeTaperRun()
    expect(removed).toBe(true)
    expect(steps.length).toBeGreaterThan(0)
    for (const ext of steps) {
      // 消去前に盤面と重なった姿が観測されることは一度もない。
      expect(extentIntersectsBoard(ext)).toBe(false)
      expectExtentWithinSilhouette(ext)
    }
    // 消去直前の観測では既にテーパー区間 (vBottom > 0.92) に入り、
    // x はスポーン位置より内側へ寄せられていた。
    const last = steps[steps.length - 1]
    expect(extentVBottom(last)).toBeGreaterThan(0.92)
    expect(last.x).toBeGreaterThan(steps[0].x)
  })

  it('E2-1: 底ガラス帯の滴は流下開始の最初のフレームでは消えない (レビュー M1 の旧ガード誤作動の回帰防止)', () => {
    const { steps, firstRunning } = observeBottomBandRun()
    // スポーン位置は盤面の下 (底ガラス帯) にある。
    expect(steps.length).toBeGreaterThan(0)
    expect(steps[0].y).toBeGreaterThan(BOARD_H)
    // 旧ガードでは running へ遷移した最初のフレームで、移動前の
    // 描画範囲の下端が y=0 より下にあるにもかかわらず盤面上空の
    // 滴として消去されていた。M1 修正後はそのフレームを生き残り、
    // 移動がコミットされた extent が観測できる。
    expect(firstRunning).not.toBeNull()
    expect(firstRunning!.y).toBeGreaterThan(steps[0].y)
  })

  it('E2-2: 底ガラス帯の滴は複数フレームにわたって実際に流下する (y が単調に増え続ける)', () => {
    const { runningSteps } = observeBottomBandRun()
    // 流下開始フレーム + 1ms 刻みの追跡で、多数のフレームが
    // 観測できる (100ms 刻みでは 1 フレームで終わる進み方ではない)。
    expect(runningSteps.length).toBeGreaterThanOrEqual(10)
    for (let i = 1; i < runningSteps.length; i++) {
      expect(runningSteps[i].y).toBeGreaterThan(runningSteps[i - 1].y)
    }
    // 流下開始から消去直前までに 1px 以上流れ下っている。
    const first = runningSteps[0]
    const last = runningSteps[runningSteps.length - 1]
    expect(last.y - first.y).toBeGreaterThan(1)
  })

  it('E2-3: 底ガラス帯の滴はシルエット下端 (vBottom=0.965) の手前で、流下中に null 経路で消える', () => {
    const { steps, removed, lastPhaseBeforeRemoval } = observeBottomBandRun()
    expect(removed).toBe(true)
    // フェードアウトではなく流下中の消去である。
    expect(lastPhaseBeforeRemoval).toBe('running')
    expect(steps.length).toBeGreaterThan(0)
    // 消去時点まで全ステップで extent がシルエット内かつ盤面外に
    // 保たれ、vBottom が 0.965 を超えた姿は一度も描画されない。
    for (const ext of steps) {
      expectExtentWithinSilhouette(ext)
      expect(extentIntersectsBoard(ext)).toBe(false)
      expect(extentVBottom(ext)).toBeLessThanOrEqual(0.965 + 1e-9)
    }
    // 消去直前の観測はシルエット下端の間際 (vBottom > 0.96) まで
    // 流れ下っており、その位置では範囲がまだ存在する一方、
    // 1px 先では vBottom が 0.965 を超え範囲が null になる —
    // つまり消去は silhouetteCentreRangeX の null 経路による。
    const last = steps[steps.length - 1]
    expect(extentVBottom(last)).toBeGreaterThan(0.96)
    expect(
      silhouetteCentreRangeX(
        BOARD_W,
        BOARD_H,
        last.y,
        last.halfWidth,
        last.halfHeight
      )
    ).not.toBeNull()
    expect(
      silhouetteCentreRangeX(
        BOARD_W,
        BOARD_H,
        last.y + 1,
        last.halfWidth,
        last.halfHeight
      )
    ).toBeNull()
  })
})

describe('rng 消費と決定論 (Issue #92)', () => {
  /** 呼び出し回数を数える rng ラッパー。 */
  function countingRng(script: number[], fallback = 0) {
    const base = scriptedRng(script, fallback)
    let calls = 0
    return {
      rng: () => {
        calls++
        return base()
      },
      calls: () => calls,
    }
  }

  it('F1: 帯フォールバックが発生しても rng 消費回数は第1候補成立時と同一で、後続スポーンが一致する', () => {
    // A: 左帯選択で第1候補が成立する列。
    const a = countingRng([0, 0, 0, 0, 0, 0.5, 0.99, 0.5, 0.5], 0.5)
    // B: 右帯選択 (重み付き抽選で right になる roll 0.25) で左帯へ
    // フォールバックする列 (それ以外は A と同値)。
    const b = countingRng([0, 0, 0.25, 0, 0, 0.5, 0, 0.5, 0.5], 0.5)
    const sysA = new CondensationSystem(BOARD_W, BOARD_H, a.rng)
    const sysB = new CondensationSystem(BOARD_W, BOARD_H, b.rng)
    // スポーン間隔 7000ms を 100ms 刻みで進める (単発 update では
    // スポーンしたフレームで滴が老化し抽選の rng を余分に消費する)。
    for (let i = 0; i < 70; i++) {
      sysA.update(100)
      sysB.update(100)
    }
    expect(sysA.activeCount).toBe(1)
    expect(sysB.activeCount).toBe(1)
    // コンストラクタ間隔 1 + 次間隔 1 + スポーン 7 (帯・サイズ・
    // 成長倍率・成長時間・fracX・fracY・テクスチャ) = 9 回で一致。
    expect(a.calls()).toBe(9)
    expect(b.calls()).toBe(9)
    // 後続スポーン (fallback 列で生成) の位置・フェーズも一致する。
    // 次のスポーン間隔も 7000ms (script 0) のため 80 ステップ進める。
    for (let step = 0; step < 80; step++) {
      sysA.update(100)
      sysB.update(100)
      expect(sysB.activeCount).toBe(sysA.activeCount)
      if (sysA.activeCount >= 2) {
        expect(sysB.dropletPositions()[1]).toEqual(sysA.dropletPositions()[1])
        expect(sysB.dropletPhases()[1]).toBe(sysA.dropletPhases()[1])
      }
    }
    expect(sysA.activeCount).toBeGreaterThanOrEqual(2)
    expect(b.calls()).toBe(a.calls())
    sysA.destroy()
    sysB.destroy()
  })

  it('F2: スポーン失敗時はテクスチャ選択の rng を消費しないため、次回スポーンの script 対応位置が 1 つずれる (現行仕様の固定)', () => {
    // C5 と同じ微小な盤面高さ (60px) で 1 回目のスポーンを失敗させる。
    const counter = countingRng(
      [
        0, // コンストラクタ間隔
        0, // 次間隔
        0, // 1回目: 帯=left
        0.99, // サイズ (最大寄り → 全帯不成立)
        0.99, // 成長倍率
        0, // 成長時間
        0.5, // fracX
        0.5, // fracY (ここで失敗し、テクスチャ分は消費されない)
        0, // 次間隔
        0, // 2回目: 帯=left
        0, // サイズ (最小)
        0, // 成長倍率
        0, // 成長時間
        0.99, // fracX
        0.1, // fracY
        0.5, // テクスチャ
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, 60, counter.rng)
    sys.update(7000)
    expect(sys.activeCount).toBe(0)
    // 1 (コンストラクタ) + 1 (間隔) + 6 (スポーン試行) = 8 回。
    // テクスチャ選択の 1 回は消費されていない。
    expect(counter.calls()).toBe(8)
    sys.update(7000)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    // 2 回目は script の想定位置どおり (帯=left、fracX=0.99 で
    // 左帯クランプ x=−5.85、fracY=0.1 で y≈2.198) に生成される。
    // 失敗時にテクスチャ分を消費していたら対応位置がずれ、
    // 別の位置 (x≈−8.14, y≈28.0) になっていた。
    expect(pos.x).toBeCloseTo(-5.85, 5)
    expect(pos.y).toBeCloseTo(2.198, 3)
    sys.destroy()
  })

  it('F3: 同一 scripted rng の 2 つの System は同一の位置列・フェーズ列を再現する', () => {
    const script = [0.3, 0.8, 0.2, 0.4, 0.6, 0.1, 0.9, 0.7, 0.25]
    const sysA = new CondensationSystem(
      BOARD_W,
      BOARD_H,
      scriptedRng(script, 0.37)
    )
    const sysB = new CondensationSystem(
      BOARD_W,
      BOARD_H,
      scriptedRng(script, 0.37)
    )
    for (let step = 0; step < 200; step++) {
      sysA.update(100)
      sysB.update(100)
      expect(sysB.activeCount).toBe(sysA.activeCount)
      expect(sysB.dropletPositions()).toEqual(sysA.dropletPositions())
      expect(sysB.dropletPhases()).toEqual(sysA.dropletPhases())
    }
    sysA.destroy()
    sysB.destroy()
  })
})

describe('その他の防御 (Issue #92)', () => {
  it('G1: テクスチャ未読込 (全て null) でもシルエット制約付きスポーンが成立し例外が出ない', () => {
    // テスト環境では結露テクスチャは読み込まれておらず全て null。
    expect(getCondensationTextures().every(t => t === null)).toBe(true)
    const rng = scriptedRng([0, 0, 0, 0, 0, 0.5, 0.99, 0.5, 0.5], 0.5)
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    expect(() => sys.update(7000)).not.toThrow()
    expect(sys.activeCount).toBe(1)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    expect(extentIntersectsBoard(ext)).toBe(false)
    sys.destroy()
  })

  it('G2: スポーン成功／フォールバック／全帯失敗／流下消去の全経路で console.error・console.warn が呼ばれない', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // スポーン成功 (左帯・最小滴)。
      const ok = new CondensationSystem(
        BOARD_W,
        BOARD_H,
        scriptedRng([0, 0, 0, 0, 0, 0.5, 0.99, 0.5, 0.5], 0.5)
      )
      ok.update(7000)
      expect(ok.activeCount).toBe(1)
      ok.destroy()
      // フォールバック (右帯→左帯、帯 roll は重み付き抽選で
      // right になる 0.25)。
      const fb = new CondensationSystem(
        BOARD_W,
        BOARD_H,
        scriptedRng([0, 0, 0.25, 0, 0, 0.5, 0, 0.5, 0.5], 0.5)
      )
      fb.update(7000)
      expect(fb.activeCount).toBe(1)
      fb.destroy()
      // 全帯失敗 (微小な盤面高さ)。
      const fail = new CondensationSystem(
        BOARD_W,
        60,
        scriptedRng([0, 0, 0, 0.99, 0.99, 0.5, 0.5, 0.5], 0.5)
      )
      fail.update(7000)
      expect(fail.activeCount).toBe(0)
      fail.destroy()
      // 流下消去 (テーパーシナリオ一巡)。
      const { removed } = observeTaperRun()
      expect(removed).toBe(true)
      expect(errorSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('G3: boardWidth/boardHeight が 0 や極小値でも例外なく、帯が空ならスポーンしない', () => {
    for (const [w, h] of [
      [0, 0],
      [0, BOARD_H],
      [BOARD_W, 0],
      [4, 4],
      [1, 1],
    ] as const) {
      expect(condensationRegions(w, h)).toHaveLength(0)
      const sys = new CondensationSystem(w, h, () => 0.5)
      expect(() => {
        for (let i = 0; i < 10; i++) sys.update(1000)
      }).not.toThrow()
      expect(sys.activeCount).toBe(0)
      sys.destroy()
    }
  })
})

// ======================================================================
// Issue #94 追加テスト (頻度・重なり・分布)。
// デシジョンテーブル DT-A (スポーン候補帯の採否) / DT-B (流下中
// フレーム) / DT-C (帯抽選の roll 帯域) と境界値を、既存の
// scripted rng 方式で固定する。
// ======================================================================

/** extent から流下中の伸び倍率を逆算する (hh/hw = 1.25 * e^1.5)。 */
function elongateOf(e: Extent): number {
  return Math.pow(e.halfHeight / (1.25 * e.halfWidth), 2 / 3)
}

/** extent から表示幅 widthPx を逆算する (width = 2*hw*sqrt(e))。 */
function displayWidthOf(e: Extent): number {
  return 2 * e.halfWidth * Math.sqrt(elongateOf(e))
}

/** extent の円近似半径 (実装の condensationRadiusPx と同じ max)。 */
function radiusOf(e: Extent): number {
  return Math.max(e.halfWidth, e.halfHeight)
}

/** i 番目の滴スプライトの alpha。 */
function spriteAlpha(sys: CondensationSystem, i: number): number {
  return (sys.children[i] as unknown as { alpha: number }).alpha
}

/** 決定的な疑似乱数 (LCG)。長時間シミュレーション用。 */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 呼び出し回数を数える rng (スポーン失敗時の消費検証用)。 */
function makeCountingRng(script: number[], fallback = 0) {
  const base = scriptedRng(script, fallback)
  let calls = 0
  return {
    rng: () => {
      calls++
      return base()
    },
    calls: () => calls,
  }
}

describe('定数ピン留め (Issue #94)', () => {
  it('ケース1: CONDENSATION_MAX_ALIVE は 3', () => {
    expect(CONDENSATION_MAX_ALIVE).toBe(3)
  })

  it('ケース2: スポーン間隔は 7000〜16000ms', () => {
    expect(CONDENSATION_SPAWN_INTERVAL_MIN_MS).toBe(7000)
    expect(CONDENSATION_SPAWN_INTERVAL_MAX_MS).toBe(16000)
  })

  it('ケース3: 流れ開始確率は 1 チェックあたり 0.08', () => {
    expect(CONDENSATION_RUN_CHANCE_PER_CHECK).toBe(0.08)
  })

  it('ケース4: 滴同士の最小間隔 MIN_GAP は 3px', () => {
    expect(CONDENSATION_MIN_GAP_PX).toBe(3)
  })

  it('ケース5: 帯の重みは {front:5, top:2, left:2, right:1} と完全一致', () => {
    expect(CONDENSATION_REGION_WEIGHTS).toEqual({
      front: 5,
      top: 2,
      left: 2,
      right: 1,
    })
  })

  it('ケース6: 前面のサイズ帯 6〜7.5px・表示幅上限 12px・alpha 0.5', () => {
    expect(CONDENSATION_FRONT_SIZE_MIN_PX).toBe(6)
    expect(CONDENSATION_FRONT_SIZE_MAX_PX).toBe(7.5)
    expect(CONDENSATION_FRONT_MAX_DISPLAY_PX).toBe(12)
    expect(CONDENSATION_FRONT_ALPHA).toBe(0.5)
  })

  it('ケース7: 不変回帰ピン — 基本 alpha 0.85、通常サイズ 9〜16px、7.5×1.6=前面上限 12', () => {
    expect(CONDENSATION_BASE_ALPHA).toBe(0.85)
    expect(CONDENSATION_SIZE_MIN_PX).toBe(9)
    expect(CONDENSATION_SIZE_MAX_PX).toBe(16)
    expect(
      CONDENSATION_FRONT_SIZE_MAX_PX * CONDENSATION_GROWTH_MAX
    ).toBeCloseTo(CONDENSATION_FRONT_MAX_DISPLAY_PX, 9)
  })
})

describe('純粋関数の単体 (Issue #94)', () => {
  it('ケース8: condensationRadiusPx は halfWidth/halfHeight の大きい方を返す', () => {
    expect(condensationRadiusPx(3, 5)).toBe(5)
    expect(condensationRadiusPx(5, 3)).toBe(5)
    expect(condensationRadiusPx(4, 4)).toBe(4)
  })

  it('ケース9: condensationMaxRadiusPx(7.5, 1.6) は前面上限と同じ 12', () => {
    expect(condensationMaxRadiusPx(7.5, 1.6)).toBeCloseTo(12, 9)
  })

  it('ケース10: condensationCirclesClear は距離 = r和+3 で true、未満で false (3-4-5 三角形)', () => {
    const a = { x: 0, y: 0, radiusPx: 1 }
    // 距離ちょうど 5 = 1+1+3 → clear。
    expect(condensationCirclesClear(a, { x: 3, y: 4, radiusPx: 1 })).toBe(true)
    // 距離 5−ε → 干渉。
    const eps = 1e-6
    expect(
      condensationCirclesClear(a, {
        x: 3 * (1 - eps),
        y: 4 * (1 - eps),
        radiusPx: 1,
      })
    ).toBe(false)
    // 距離 5+ε → clear。
    expect(
      condensationCirclesClear(a, {
        x: 3 * (1 + eps),
        y: 4 * (1 + eps),
        radiusPx: 1,
      })
    ).toBe(true)
    // 同中心 (距離 0) は干渉。
    expect(condensationCirclesClear(a, { x: 0, y: 0, radiusPx: 1 })).toBe(false)
  })

  it('ケース11: condensationCirclesClear は gap=0 では距離 = r和ちょうどで true', () => {
    const a = { x: 0, y: 0, radiusPx: 2 }
    expect(condensationCirclesClear(a, { x: 3, y: 4, radiusPx: 3 }, 0)).toBe(
      true
    )
    expect(
      condensationCirclesClear(
        a,
        { x: 3 * (1 - 1e-6), y: 4 * (1 - 1e-6), radiusPx: 3 },
        0
      )
    ).toBe(false)
  })

  it('ケース12: condensationGrowthLimit は隣接滴が無ければ Infinity', () => {
    expect(condensationGrowthLimit({ x: 0, y: 0, baseSizePx: 10 }, [])).toBe(
      Infinity
    )
  })

  it('ケース13: condensationGrowthLimit は単一隣接で境界ちょうど目標倍率を返し、前後で未満・超になる', () => {
    // baseSize 10 → 単位半径 6.25。相手半径 5・gap 3 なので
    // 上限 1.6 になる距離は 5+3+6.25*1.6 = 18。
    const self = { x: 0, y: 0, baseSizePx: 10 }
    expect(
      condensationGrowthLimit(self, [{ x: 18, y: 0, radiusPx: 5 }])
    ).toBeCloseTo(1.6, 12)
    expect(
      condensationGrowthLimit(self, [{ x: 18 - 0.625, y: 0, radiusPx: 5 }])
    ).toBeCloseTo(1.5, 12)
    expect(
      condensationGrowthLimit(self, [{ x: 18 + 0.625, y: 0, radiusPx: 5 }])
    ).toBeCloseTo(1.7, 12)
  })

  it('ケース14: condensationGrowthLimit は複数隣接では最小の上限が支配する', () => {
    const self = { x: 0, y: 0, baseSizePx: 10 }
    const limit = condensationGrowthLimit(self, [
      { x: 100, y: 0, radiusPx: 5 },
      { x: 18, y: 0, radiusPx: 5 },
      { x: 50, y: 0, radiusPx: 5 },
    ])
    expect(limit).toBeCloseTo(1.6, 12)
  })

  it('ケース15: condensationGrowthLimit は baseSizePx=0・負値・NaN でも例外なく Infinity (現行挙動の固定)', () => {
    const other = [{ x: 10, y: 0, radiusPx: 5 }]
    for (const baseSizePx of [0, -3, Number.NaN]) {
      expect(() =>
        condensationGrowthLimit({ x: 0, y: 0, baseSizePx }, other)
      ).not.toThrow()
      expect(condensationGrowthLimit({ x: 0, y: 0, baseSizePx }, other)).toBe(
        Infinity
      )
    }
  })

  // sitting 側の成長上限適用について: sitting フェーズで成長上限が効く
  // 経路は到達不能な防御経路であり、公開 API からは構成できないため、
  // 直接の観測テストは置かない。代わりにライフサイクル横断 sim
  // (ケース54/60) の pairwise 不変条件で間接的に担保する。
  it('ケース62: condensationGrowthLimit は既に干渉圏内にある隣接滴では負値を返さず 0 にクランプされる (下限クランプの固定)', () => {
    // baseSize 10 → 単位半径 6.25。相手半径 5・gap 3 なので、生の上限が
    // 負になるのは中心間距離 < 5 + 3 = 8 の配置 (既に干渉圏内)。
    const self = { x: 0, y: 0, baseSizePx: 10 }
    // 距離 5: 生の上限 (5 − 5 − 3) / 6.25 = −0.48 → 0 にクランプ。
    expect(
      condensationGrowthLimit(self, [{ x: 5, y: 0, radiusPx: 5 }])
    ).toBe(0)
    // 同位置 (距離 0): 生の上限 (0 − 5 − 3) / 6.25 = −1.28 → 0。
    expect(
      condensationGrowthLimit(self, [{ x: 0, y: 0, radiusPx: 5 }])
    ).toBe(0)
    // 複数隣接でも、最小の生上限が負なら結果は 0 (負にはならない)。
    const limit = condensationGrowthLimit(self, [
      { x: 100, y: 0, radiusPx: 5 },
      { x: 3, y: 4, radiusPx: 5 },
    ])
    expect(limit).toBe(0)
    expect(limit).toBeGreaterThanOrEqual(0)
    // ケース15 との整合: baseSizePx<=0・NaN では単位半径が正でないため
    // クランプ以前に早期 return で Infinity になり、0 にはならない。
    expect(
      condensationGrowthLimit({ x: 0, y: 0, baseSizePx: 0 }, [
        { x: 0, y: 0, radiusPx: 5 },
      ])
    ).toBe(Infinity)
  })

  it('ケース16: pickCondensationRegion は空配列で null', () => {
    expect(pickCondensationRegion([], 0.5)).toBeNull()
  })

  it('ケース17 (DT-C): pickCondensationRegion は配列順に累積し、境界は次帯に入る', () => {
    const regions = condensationRegions(BOARD_W, BOARD_H)
    // 定義順 [left(2), right(1), top(2), front(5)]、total=10。
    expect(regions.map(r => r.side)).toEqual(['left', 'right', 'top', 'front'])
    expect(pickCondensationRegion(regions, 0)?.side).toBe('left')
    expect(pickCondensationRegion(regions, 0.2 - 1e-9)?.side).toBe('left')
    expect(pickCondensationRegion(regions, 0.2)?.side).toBe('right')
    expect(pickCondensationRegion(regions, 0.3)?.side).toBe('top')
    expect(pickCondensationRegion(regions, 0.5)?.side).toBe('front')
    expect(pickCondensationRegion(regions, 1 - 1e-9)?.side).toBe('front')
    // 配列順を変えれば境界も変わる (重み順ではない): front 先頭では
    // [0, 0.5) が front。
    const reordered: CondensationRegion[] = [
      regions[3],
      regions[0],
      regions[1],
      regions[2],
    ]
    expect(pickCondensationRegion(reordered, 0.4)?.side).toBe('front')
    expect(pickCondensationRegion(reordered, 0.5)?.side).toBe('left')
  })

  it('ケース18: pickCondensationRegion は front のみの部分集合では roll 全域で front', () => {
    const frontOnly = condensationRegions(BOARD_W, BOARD_H).filter(
      r => r.side === 'front'
    )
    for (const roll of [0, 0.25, 0.5, 0.99]) {
      expect(pickCondensationRegion(frontOnly, roll)?.side).toBe('front')
    }
  })

  it('ケース19: pickCondensationRegion は roll=1.0 (契約外) で最終要素を返す現行フォールスルーを固定する', () => {
    const regions = condensationRegions(BOARD_W, BOARD_H)
    expect(pickCondensationRegion(regions, 1.0)?.side).toBe('front')
  })

  it('ケース61: pickCondensationRegion は負値 roll で先頭要素、NaN roll で最終要素を返す現行挙動を固定する', () => {
    const regions = condensationRegions(BOARD_W, BOARD_H)
    // 定義順 [left(2), right(1), top(2), front(5)]、total=10。
    // 負値 roll: rest = roll × total が負で始まり、最初の帯の重みを
    // 引いても rest < 0 のままなので、即座に先頭要素を返す。
    expect(pickCondensationRegion(regions, -0.5)?.side).toBe('left')
    expect(pickCondensationRegion(regions, -1)?.side).toBe('left')
    expect(pickCondensationRegion(regions, -100)?.side).toBe('left')
    // NaN roll: rest が NaN になり、NaN < 0 は全帯で false のため
    // ループを素通りし、フォールスルーで最終要素を返す。
    expect(pickCondensationRegion(regions, Number.NaN)?.side).toBe('front')
    // 「先頭／最終」は重み順ではなく配列順であることの固定:
    // front 先頭の並べ替えでは負値 → front、NaN → 最終要素の top。
    const reordered: CondensationRegion[] = [
      regions[3],
      regions[0],
      regions[1],
      regions[2],
    ]
    expect(pickCondensationRegion(reordered, -0.5)?.side).toBe('front')
    expect(pickCondensationRegion(reordered, Number.NaN)?.side).toBe('top')
  })
})

/**
 * ケース21/25/27 共通シナリオ: 上帯に最小滴 (117, −11.7) が居て、
 * 次に左帯抽選・最大寄りの滴 (表示幅 ≈25.4px) が来る。
 * 左帯・右帯は盤面重なり、上帯は既存滴と最大半径同士で干渉、
 * front は表示幅上限超えで棄却され、全候補が不成立になる。
 */
function buildAllBlockedSystem() {
  const counter = makeCountingRng(
    [
      0, // コンストラクタ間隔
      0, // 1滴目: 次間隔
      0.4, // 帯=top
      0, // サイズ最小
      0, // 成長倍率最小
      0.99, // 成長時間は最長 (流れ抽選を消費させない)
      0.5, // fracX
      0.99, // fracY
      0.5, // テクスチャ
      0, // 2回目: 次間隔
      0, // 帯=left
      0.99, // サイズ最大寄り
      0.99, // 成長倍率最大寄り
      0.5, // 成長時間
      0.5, // fracX
      0.5, // fracY (ここで失敗しテクスチャは消費されない)
    ],
    0.5
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, counter.rng)
  for (let i = 0; i < 140; i++) sys.update(100)
  return { sys, counter }
}

/**
 * ケース26・前面表示幅境界共通シナリオ: 左帯候補位置 (−7.99, 464) と
 * 上帯候補位置 (115.6, −13) を既存滴 2 つで塞ぎ、右帯は盤面重なりで
 * 常に不成立にしておく。候補 (基準サイズ 9px、成長倍率は引数) の
 * 行き先は front の可否だけが決める (front 候補は (120, 432))。
 * 候補のスポーンは t=21000ms。既存滴1 の流れ抽選がその前に
 * 5 回 (t=16950〜20950) 走るため、script にダミー 0.5 を挟む。
 */
function buildFrontGateSystem(growthRoll: number) {
  const rng = scriptedRng(
    [
      0, // コンストラクタ間隔
      0, // 既存滴1: 次間隔
      0, // 帯=left
      0, // サイズ最小
      0, // 成長倍率最小
      0.99, // 成長時間は最長
      0.99, // fracX (左帯クランプ位置へ)
      0.9, // fracY (y≈464、候補の左帯位置と一致)
      0.5, // テクスチャ
      0, // 既存滴2: 次間隔
      0.4, // 帯=top
      0, // サイズ最小
      0, // 成長倍率最小
      0.99, // 成長時間は最長
      0.5, // fracX (x≈117)
      0.99, // fracY (上帯クランプ位置へ)
      0.5, // テクスチャ
      0.5, // 既存滴1 の流れ抽選 ×5 (全て外れ)
      0.5,
      0.5,
      0.5,
      0.5,
      0, // 候補: 次間隔
      0, // 帯=left
      0, // サイズ最小 (9px)
      growthRoll, // 成長倍率 (表示幅を決める)
      0.5, // 成長時間
      0.5, // fracX
      0.9, // fracY (左帯は既存滴1、上帯は既存滴2 と重なる)
      0.5, // テクスチャ (front 成立時のみ消費)
    ],
    0.5
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  for (let i = 0; i < 211; i++) sys.update(100)
  return sys
}

/**
 * 成長倍率 roll から候補の表示幅 (9px × 倍率) を逆算する。
 * 実装と同じ演算順 (1.3 + roll × (1.6 − 1.3)) で浮動小数点の
 * 振る舞いまで一致させる。
 */
function frontGateDisplayPx(growthRoll: number): number {
  return 9 * (1.3 + growthRoll * (1.6 - 1.3))
}

describe('スポーン時非重なり (Issue #94, DT-A)', () => {
  it('ケース20 (A4): 抽選帯 (front) の候補が既存滴と最大半径同士で干渉すると、他帯へフォールバックしてスポーンする', () => {
    // rng 0.5: 1滴目は front (120, 240)。2滴目も front を引くが
    // 同位置で干渉するため、候補順の次 (left) に落ちる。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    for (let i = 0; i < 230; i++) sys.update(100)
    expect(sys.activeCount).toBe(2)
    const positions = sys.dropletPositions()
    expect(positions[0]).toEqual({ x: 120, y: 240 })
    expect(positions[1].x).toBeLessThan(0)
    sys.destroy()
  })

  it('ケース21 (A6): 全帯が干渉・盤面重なり・前面上限でブロックされるとスポーンせず例外も出ない', () => {
    const { sys } = buildAllBlockedSystem()
    expect(sys.activeCount).toBe(1)
    expect(() => {
      for (let i = 0; i < 50; i++) sys.update(100)
    }).not.toThrow()
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('ケース22: 既存滴が成長途中 (現在半径では clear) でも、将来の最大半径同士では干渉する候補は置かれない', () => {
    // 既存滴: front (120, 240)、サイズ 7.485・倍率 1.597
    // (最大半径 ≈11.95、成長途中の現在半径は ≈6.9)。
    // 候補: front (140, 240)、サイズ 6・倍率 1.3 (最大半径 7.8)。
    // 距離 20 は現在半径同士 (6.9+3.75+3≈13.6) では clear だが
    // 最大半径同士 (11.95+7.8+3≈22.8) では干渉する。
    const rng = scriptedRng(
      [
        0,
        0,
        0.9,
        0.99,
        0.99,
        0.99,
        0.5,
        0.5,
        0.5, // 既存滴 (front)
        0,
        0.9,
        0,
        0,
        0.5,
        140 / 240,
        0.5,
        0.5, // 候補 (front → left)
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    for (let i = 0; i < 140; i++) sys.update(100)
    expect(sys.activeCount).toBe(2)
    const positions = sys.dropletPositions()
    // 候補は front (140, 240) には置かれず left へフォールバックした。
    expect(positions[1].x).toBeLessThan(0)
    expect(
      positions.some(p => Math.abs(p.x - 140) < 1 && Math.abs(p.y - 240) < 1)
    ).toBe(false)
    sys.destroy()
  })

  it('ケース23: 候補側の最大半径が大きいと、現在半径同士では clear な距離でも置かれない', () => {
    // 既存滴: front (12, 100)、サイズ 6・倍率 1.3 (最大半径 7.8、
    // 成長途中の現在半径 ≈4.6)。候補: left (−5.85, 100)、サイズ 9・
    // 倍率 1.3 (最大半径 11.7、スポーン直後の現在半径 5.625)。
    // 距離 17.85 は現在半径同士 (≈13.3) では clear だが最大半径
    // 同士 (7.8+11.7+3=22.5) では干渉する。
    const rng = scriptedRng(
      [
        0,
        0,
        0.9,
        0,
        0,
        0.99,
        0.05,
        100 / 480,
        0.5, // 既存滴 (front)
        0,
        0,
        0,
        0,
        0.5,
        0.99,
        (100 + 76.041) / 606.276,
        0.5, // 候補
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    for (let i = 0; i < 140; i++) sys.update(100)
    expect(sys.activeCount).toBe(2)
    const positions = sys.dropletPositions()
    // left は干渉で不成立、right は盤面重なりで不成立となり、
    // top (右上) へフォールバックした。
    expect(positions[1].y).toBeLessThan(0)
    expect(positions[1].x).toBeGreaterThan(200)
    sys.destroy()
  })

  it('ケース24: 干渉判定はシルエットクランプ後の座標で行われる (raw では clear でもクランプで寄せられて干渉すればブロック)', () => {
    // 既存滴: front (0, 240)、最大半径 7.8。
    // 候補: left、raw 位置は (−33.79, 240) で距離 33.79 > 22.5 と
    // clear だが、シルエットクランプで x=−8.14 へ寄せられると
    // 距離 8.14 < 11.7+7.8+3=22.5 で干渉し、left は使われない。
    const rng = scriptedRng(
      [
        0,
        0,
        0.9,
        0,
        0,
        0.99,
        0,
        0.5,
        0.5, // 既存滴 (front, x=0)
        0,
        0,
        0,
        0,
        0.5,
        0,
        (240 + 76.041) / 606.276,
        0.5, // 候補 (left)
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    for (let i = 0; i < 140; i++) sys.update(100)
    expect(sys.activeCount).toBe(2)
    const positions = sys.dropletPositions()
    // left (y≈240) ではなく top (y<0) へフォールバックした。
    expect(positions[1].y).toBeLessThan(0)
    sys.destroy()
  })

  it('ケース25 (A3): 表示幅が 12px を超える滴は、他の全帯が不成立でも front へはフォールバックしない', () => {
    const { sys } = buildAllBlockedSystem()
    // 候補の表示幅は 15.93×1.597 ≈ 25.4px。front が残り唯一の
    // 候補だったが、上限超えのためスポーン自体が無かった。
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('ケース26 (A3境界): 表示幅ちょうど 12px の滴は front へフォールバックできる', () => {
    // 倍率 roll 1/9 は数学的には 9px × 4/3 = 12px ちょうど。
    // 実装の浮動小数点演算では表示幅が 12.000000000000002 になるが、
    // 境界比較に epsilon が導入されたため (修正コミット 37213dd)
    // ちょうど 12px として front に配置できる。
    const growthRoll = 1 / 9
    expect(frontGateDisplayPx(growthRoll)).toBeLessThanOrEqual(12 + 1e-9)
    const sys = buildFrontGateSystem(growthRoll)
    expect(sys.activeCount).toBe(3)
    const positions = sys.dropletPositions()
    // 候補は front (120, 432) に置かれた。
    expect(positions[2]).toEqual({ x: 120, y: 432 })
    sys.destroy()
  })

  it('前面表示幅境界: 表示幅 11.999px の滴は front へフォールバックできる', () => {
    const growthRoll = (11.999 / 9 - 1.3) / 0.3
    expect(frontGateDisplayPx(growthRoll)).toBeCloseTo(11.999, 9)
    const sys = buildFrontGateSystem(growthRoll)
    expect(sys.activeCount).toBe(3)
    expect(sys.dropletPositions()[2]).toEqual({ x: 120, y: 432 })
    sys.destroy()
  })

  it('前面表示幅境界: 表示幅 12.001px の滴は front が棄却されスポーンしない', () => {
    const growthRoll = (12.001 / 9 - 1.3) / 0.3
    expect(frontGateDisplayPx(growthRoll)).toBeCloseTo(12.001, 9)
    const sys = buildFrontGateSystem(growthRoll)
    expect(sys.activeCount).toBe(2)
    sys.destroy()
  })

  it('ケース27 (A6): スポーン失敗時はテクスチャ選択の rng を消費しない', () => {
    const { sys, counter } = buildAllBlockedSystem()
    // 1 (コンストラクタ) + 8 (1滴目スポーン一式) + 1 (次間隔) +
    // 6 (失敗したスポーン試行: 帯・サイズ・倍率・成長時間・frac×2)
    // = 16 回。テクスチャ分の 1 回は消費されていない。
    expect(counter.calls()).toBe(16)
    sys.destroy()
  })

  // ケース28 (フォールバック成功時の rng 消費回数は第1候補成立時と
  // 同一) は既存テスト F1 で固定済みのため、ここでは重複作成しない。
})

describe('スポーン間隔と流れ確率の境界 (Issue #94)', () => {
  it('境界: rng=0 では累計 6999ms で 0 滴、7000ms でスポーン試行が起きる', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0)
    sys.update(6999)
    expect(sys.activeCount).toBe(0)
    sys.update(1)
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('境界: スポーン間隔超えの delta を 1 回の update にまとめてもスポーンは 1 回だけ', () => {
    // rng=0.5 (間隔 11500ms) で 11501ms を 1 回にまとめる。
    // タイマーは 1 回の update で 1 回だけ発火する。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    sys.update(11501)
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('境界: rng=0.5 ではスポーン間隔が 11500ms になる', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    sys.update(11499)
    expect(sys.activeCount).toBe(0)
    sys.update(1)
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('ケース50: 定数 rng での初回スポーン時刻は常に [7000, 16000] 内で理論値と一致する', () => {
    for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
      const sys = new CondensationSystem(BOARD_W, BOARD_H, () => r)
      const expected = 7000 + r * 9000
      let t = 0
      while (sys.activeCount === 0 && t <= 16000) {
        sys.update(1)
        t++
      }
      expect(t).toBeGreaterThanOrEqual(7000)
      expect(t).toBeLessThanOrEqual(16000)
      expect(Math.abs(t - expected)).toBeLessThanOrEqual(1)
      sys.destroy()
    }
  })

  it('境界: 流れ抽選 rng=0.079 では sitting から running へ遷移する', () => {
    const rng = scriptedRng(
      // 帯=top、成長時間は最短 (0)。以降は fallback 0.079
      // (流れ抽選に当たる列)。
      [0, 0, 0.4, 0, 0, 0, 0.5, 0.99, 0.5],
      0.079
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    let sawRunning = false
    for (let i = 0; i < 200 && !sawRunning; i++) {
      sys.update(100)
      if (sys.dropletPhases()[0] === 'running') sawRunning = true
    }
    expect(sawRunning).toBe(true)
    sys.destroy()
  })

  it('ケース53: 流れ抽選 rng=0.08 ちょうどでは running へ遷移せず、滴はフェードアウトで消える', () => {
    const rng = scriptedRng([0, 0, 0.4, 0, 0, 0, 0.5, 0.99, 0.5], 0.08)
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    let sawRunning = false
    let sawFading = false
    let droplet0Gone = false
    for (let i = 0; i < 400; i++) {
      sys.update(100)
      const phases = sys.dropletPhases()
      if (phases.length === 0) continue
      if (phases[0] === 'running') sawRunning = true
      if (phases[0] === 'fading') {
        sawFading = true
      } else if (sawFading) {
        // 先頭が fading でなくなった = 1滴目が消えて別滴が先頭に来た。
        droplet0Gone = true
      }
    }
    expect(sawRunning).toBe(false)
    expect(sawFading).toBe(true)
    expect(droplet0Gone).toBe(true)
    sys.destroy()
  })
})

/**
 * ケース30/33 共通シナリオ: 上帯の滴 B (60, −11.7) が流れ落ち、
 * 前面で成長中の滴 A (60, 30) へ接近する。B は先にスポーンし
 * 成長時間を最長にして A のスポーン (t=14000) までは流れ始めない。
 * B が running になるのは t≈16950 で、その後は 1ms 刻みで
 * B が消えるまで観測する。
 */
interface ApproachStep {
  aRadius: number
  /** A の年齢から計算した、頭打ちが無い場合の A の半径。 */
  aUncappedRadius: number
  bRadius: number
  distance: number
  aPhase: string
  bPhase: string
  bY: number
  aY: number
}

function observeApproach(): {
  steps: ApproachStep[]
  bGone: boolean
  aRadiiAfterBGone: number[]
} {
  const rng = scriptedRng(
    [
      0,
      0,
      0.4,
      0,
      0,
      0.99,
      0.3108,
      0.99,
      0.5, // B: top (60, −11.7)
      0,
      0.9,
      0.99,
      0.99,
      0.99,
      0.25,
      0.0625,
      0.5, // A: front (60, 30)
    ],
    0 // 以降は流れ抽選に常時当たる列
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  for (let i = 0; i < 140; i++) sys.update(100)
  const steps: ApproachStep[] = []
  let bGone = false
  for (let i = 0; i < 8000; i++) {
    sys.update(1)
    const positions = sys.dropletPositions()
    const extents = sys.dropletExtents()
    const phases = sys.dropletPhases()
    if (positions.length < 2) {
      bGone = true
      break
    }
    // スポーン順は B (index 0)、A (index 1) で安定。
    // A の年齢: スポーンフレームで 100ms、以降 1ms 刻みで加算。
    const aAgeMs = 101 + steps.length
    const aUncappedRadius =
      (7.485 * 1.25 * (1 + 0.597 * Math.min(1, aAgeMs / 8950))) / 2
    steps.push({
      aRadius: radiusOf(extents[1]),
      aUncappedRadius,
      bRadius: radiusOf(extents[0]),
      distance: Math.hypot(
        positions[0].x - positions[1].x,
        positions[0].y - positions[1].y
      ),
      aPhase: phases[1],
      bPhase: phases[0],
      bY: positions[0].y,
      aY: positions[1].y,
    })
  }
  // B 消滅後も A (単独になる) の半径を 4 秒分観測する。
  const aRadiiAfterBGone: number[] = []
  if (bGone) {
    for (let i = 0; i < 4000; i++) {
      sys.update(1)
      const ext = sys.dropletExtents()[0]
      if (!ext) break
      aRadiiAfterBGone.push(radiusOf(ext))
    }
  }
  sys.destroy()
  return { steps, bGone, aRadiiAfterBGone }
}

/**
 * ケース29 シナリオ (接線通過): 前面の滴 R (100, 60) が流れ落ち、
 * 前面で成長中の滴 G (119.26, 90) の脇をかすめて通る。
 *
 * 正面接近 (ケース30/33 のシナリオ) では成長上限が観測できない:
 * 成長上限の発動条件 (距離 < 自分の無頭打ち半径 + 相手半径 + gap) と
 * 流下滴の干渉消去の発動条件は同じ不等式で、成長側は相手の
 * 前フレームの形状で上限を計算するため、接近中の相手は上限が
 * 効く前に自らの干渉判定で消えてしまう。接線通過では最接近点で
 * 距離の時間変化がほぼ 0 になるため、相手が消去されずに済んだ
 * 最接近フレームの形状に対して次のフレームで上限が効き、
 * 「1 フレーム分の成長量 − 最接近時の gap 余裕」だけの deficit が
 * 観測できる (実測: 最接近時の gap 余裕 ≈0.0003px、deficit
 * ≈0.0695px、G の 1 フレーム成長量は ≈0.0698px)。
 *
 * R は成長時間を最長 (8950ms) にして G のスポーン (t=14000) 後も
 * しばらく静止し、t=17000 から流れ始める。G は成長時間が最短
 * (4000ms) で、R の通過 (G の年齢 3200〜3300ms) 時も成長中。
 * 観測は 100ms 刻み (deficit は 1 フレームの成長量で決まるため、
 * 刻みが粗いほど大きく観測できる)。
 */
interface TangentialStep {
  gRadius: number
  /** G の年齢から計算した、頭打ちが無い場合の G の半径。 */
  gUncappedRadius: number
  /** R が生存しているステップでは中心間距離、消滅後は null。 */
  distance: number | null
  rRadius: number | null
  gPhase: string
}

function observeTangentialPass(): {
  steps: TangentialStep[]
  rGone: boolean
} {
  const rng = scriptedRng(
    [
      0,
      0,
      0.9,
      0.99,
      0.99,
      0.99,
      100 / 240,
      60 / 480,
      0.5, // R: front (100, 60)
      0,
      0.9,
      0.99,
      0.99,
      0,
      119.26 / 240,
      90 / 480,
      0.5, // G: front (119.26, 90)
    ],
    0 // 以降は流れ抽選に常時当たる列
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  const steps: TangentialStep[] = []
  let rGone = false
  // G のスポーンは 140 フレーム目 (100ms × 140 = 14000ms)。
  // 185 フレーム (G の年齢 4600ms、成長完了後) まで観測する。
  for (let frame = 1; frame <= 185; frame++) {
    sys.update(100)
    if (frame < 140) continue
    const positions = sys.dropletPositions()
    const extents = sys.dropletExtents()
    const phases = sys.dropletPhases()
    // スポーン順は R (index 0)、G (index 1)。R 消滅後は G が
    // index 0 に繰り上がる。G は静止滴なので位置では判別しない。
    const gIdx = positions.length === 2 ? 1 : 0
    if (positions.length < 2) rGone = true
    const gAgeMs = 100 * (frame - 139)
    steps.push({
      gRadius: radiusOf(extents[gIdx]),
      gUncappedRadius:
        (7.485 * 1.25 * (1 + 0.597 * Math.min(1, gAgeMs / 4000))) / 2,
      distance:
        positions.length === 2
          ? Math.hypot(
              positions[0].x - positions[1].x,
              positions[0].y - positions[1].y
            )
          : null,
      rRadius: positions.length === 2 ? radiusOf(extents[0]) : null,
      gPhase: phases[gIdx],
    })
  }
  sys.destroy()
  return { steps, rGone }
}

/**
 * ケース34/35 共通シナリオ: 前面の滴 B (60, 40) が流れ落ち、
 * 前面の滴 A (60, 100) へ接近する。B は伸びながら加速するため、
 * 干渉判定には伸びで増えた半径が効く。
 */
interface ElongationStep {
  distance: number
  bElongate: number
  bRadius: number
  bUnelongatedRadius: number
  aRadius: number
  bPhase: string
}

function observeFrontApproach(): {
  steps: ElongationStep[]
  bGone: boolean
  aAlive: boolean
} {
  const rng = scriptedRng(
    [
      0,
      0,
      0.9,
      0.99,
      0.99,
      0.99,
      0.25,
      40 / 480,
      0.5, // B: front (60, 40)
      0,
      0.9,
      0.99,
      0.99,
      0.99,
      0.25,
      100 / 480,
      0.5, // A: front (60, 100)
    ],
    0
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  for (let i = 0; i < 140; i++) sys.update(100)
  const steps: ElongationStep[] = []
  let bGone = false
  let aAlive = false
  for (let i = 0; i < 12000; i++) {
    sys.update(1)
    const positions = sys.dropletPositions()
    const extents = sys.dropletExtents()
    const phases = sys.dropletPhases()
    if (positions.length < 2) {
      bGone = true
      aAlive = positions.length === 1
      break
    }
    const bExt = extents[0]
    const widthPx = displayWidthOf(bExt)
    steps.push({
      distance: Math.hypot(
        positions[0].x - positions[1].x,
        positions[0].y - positions[1].y
      ),
      bElongate: elongateOf(bExt),
      bRadius: radiusOf(bExt),
      bUnelongatedRadius: (widthPx * 1.25) / 2,
      aRadius: radiusOf(extents[1]),
      bPhase: phases[0],
    })
  }
  sys.destroy()
  return { steps, bGone, aAlive }
}

describe('成長頭打ちと流下干渉 (Issue #94)', () => {
  it('ケース29: 接線通過する流下滴の脇では成長中の滴が頭打ちし、通過後に成長を再開する', () => {
    // 当初は正面接近シナリオで頭打ちの観測を狙ったが、そちらでは
    // 成長上限の閾値と流下滴の干渉消去の閾値が一致し、消去が
    // 常に先行して deficit は ≈0 だった (ケース30/33 がその
    // シナリオで不変条件側を固定している)。接線通過では最接近点で
    // 距離の時間変化がほぼ 0 になり、相手が消去されずに済むため、
    // システムレベルでも上限の発動が観測できる。シナリオの詳細と
    // 実測値は observeTangentialPass のコメント参照。
    const { steps, rGone } = observeTangentialPass()
    expect(steps.length).toBeGreaterThan(0)
    expect(rGone).toBe(true)
    // R が G の脇をかすめる最接近フレーム (gap 余裕 ≈0.0003px) の
    // 形状に対して次のフレームで成長上限が効き、G の半径は
    // 「頭打ちなしの成長曲線」を明確に下回る (実測 deficit
    // ≈0.0695px = 1 フレーム成長量 ≈0.0698px − gap 余裕)。
    const deficits = steps.map(s => s.gUncappedRadius - s.gRadius)
    const maxDeficit = Math.max(...deficits)
    expect(maxDeficit).toBeGreaterThan(0.05)
    // 頭打ちは最接近直後の 1 フレームだけに局在する。
    expect(deficits.filter(d => d > 0.01).length).toBe(1)
    // 頭打ちしたフレームを境に、G は成長を再開して頭打ち時の
    // 半径を超え、最終的に目標倍率の半径 (7.485 × 1.597 ×
    // 1.25 / 2 ≈ 7.471) まで育つ。
    const cappedIdx = deficits.indexOf(maxDeficit)
    const cappedRadius = steps[cappedIdx].gRadius
    expect(steps[cappedIdx].gPhase).toBe('growing')
    const after = steps.slice(cappedIdx + 1)
    expect(Math.max(...after.map(s => s.gRadius))).toBeGreaterThan(
      cappedRadius + 0.05
    )
    expect(steps[steps.length - 1].gRadius).toBeCloseTo(7.471, 2)
    // 全ステップで pairwise の gap 3 が保たれる (頭打ちは上限側が
    // gap を割り込む前に効いている)。
    for (const s of steps) {
      if (s.distance === null || s.rRadius === null) continue
      expect(s.distance).toBeGreaterThanOrEqual(
        s.gRadius + s.rRadius + CONDENSATION_MIN_GAP_PX - 1e-9
      )
    }
  })

  it('ケース30: 接近シナリオの全ステップで pairwise の gap 3 が保たれる', () => {
    const { steps } = observeApproach()
    expect(steps.length).toBeGreaterThan(0)
    for (const s of steps) {
      expect(s.distance).toBeGreaterThanOrEqual(
        s.aRadius + s.bRadius + CONDENSATION_MIN_GAP_PX - 1e-9
      )
    }
  })

  it('ケース31: 遠方の滴は頭打ちせず目標倍率まで成長する', () => {
    // rng 0.5 の単独滴: 基準 6.75px × 倍率 1.45 = 9.7875px が目標。
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    let maxWidth = 0
    for (let i = 0; i < 200; i++) {
      sys.update(100)
      const ext = sys.dropletExtents()[0]
      if (ext) maxWidth = Math.max(maxWidth, displayWidthOf(ext))
    }
    expect(maxWidth).toBeCloseTo(9.7875, 2)
    sys.destroy()
  })

  it('ケース32 (Q1 実測): 同時に growing な近接 2 滴でもフレーム末の pairwise が保たれる', () => {
    // front 2 滴をスポーン可能な最小距離付近 (28px) に置く。
    // 両方とも最大半径 12 で、28 >= 12+12+3=27 を満たす。
    const rng = scriptedRng(
      [
        0,
        0,
        0.9,
        0.99,
        0.99,
        0.99,
        0.25,
        0.5,
        0.5, // A: front (60, 240)
        0,
        0.9,
        0.99,
        0.99,
        0.99,
        88 / 240,
        0.5,
        0.5, // B: front (88, 240)
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    let sawBothGrowing = false
    for (let i = 0; i < 160; i++) {
      sys.update(100)
      const extents = sys.dropletExtents()
      const phases = sys.dropletPhases()
      if (extents.length === 2) {
        if (phases[0] === 'growing' && phases[1] === 'growing') {
          sawBothGrowing = true
        }
        const d = Math.hypot(
          extents[0].x - extents[1].x,
          extents[0].y - extents[1].y
        )
        expect(d).toBeGreaterThanOrEqual(
          radiusOf(extents[0]) + radiusOf(extents[1]) + 3 - 1e-9
        )
      }
    }
    expect(sawBothGrowing).toBe(true)
    sys.destroy()
  })

  it('ケース33: running 滴が静止滴へ接近すると、干渉する姿が観測されずに running 側が消える', () => {
    const { steps, bGone } = observeApproach()
    expect(bGone).toBe(true)
    expect(steps.length).toBeGreaterThan(0)
    for (const s of steps) {
      expect(s.distance).toBeGreaterThanOrEqual(
        s.aRadius + s.bRadius + CONDENSATION_MIN_GAP_PX - 1e-9
      )
    }
    // B は A を追い越さず (最後まで A の上)、running のまま消えた。
    const last = steps[steps.length - 1]
    expect(last.bPhase).toBe('running')
    expect(last.bY).toBeLessThan(last.aY)
  })

  it('ケース34: 流下の伸びで増えた半径による干渉でも滴は消える (伸びなし半径ではまだ clear な距離で消える)', () => {
    const { steps, bGone } = observeFrontApproach()
    expect(bGone).toBe(true)
    const running = steps.filter(s => s.bPhase === 'running')
    expect(running.length).toBeGreaterThan(0)
    const last = running[running.length - 1]
    // 消去直前 (1ms 刻み) では十分に伸びていて、伸びを除いた
    // 半径同士なら gap 3 を保てたはずの距離で消えている。
    expect(last.bElongate).toBeGreaterThan(1.3)
    expect(last.distance).toBeGreaterThan(
      last.aRadius + last.bUnelongatedRadius + CONDENSATION_MIN_GAP_PX - 0.5
    )
    expect(last.distance).toBeLessThan(
      last.aRadius + last.bRadius + CONDENSATION_MIN_GAP_PX + 0.5
    )
  })

  it('ケース35: front を流下する滴も他滴との干渉で消える', () => {
    const { steps, bGone, aAlive } = observeFrontApproach()
    expect(bGone).toBe(true)
    expect(aAlive).toBe(true)
    const last = steps[steps.length - 1]
    expect(last.bPhase).toBe('running')
    for (const s of steps) {
      expect(s.distance).toBeGreaterThanOrEqual(
        s.aRadius + s.bRadius + CONDENSATION_MIN_GAP_PX - 1e-9
      )
    }
  })
})

describe('front スポーン (Issue #94)', () => {
  it('ケース36: 重み抽選で front を引くと中心が盤面矩形内で extent がシルエット内にスポーンする', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    for (let i = 0; i < 115; i++) sys.update(100)
    expect(sys.activeCount).toBe(1)
    const [pos] = sys.dropletPositions()
    expect(pos.x).toBeGreaterThan(0)
    expect(pos.x).toBeLessThan(BOARD_W)
    expect(pos.y).toBeGreaterThan(0)
    expect(pos.y).toBeLessThan(BOARD_H)
    const [ext] = sys.dropletExtents()
    expectExtentWithinSilhouette(ext)
    sys.destroy()
  })

  it('ケース37: front 滴の基準サイズは 6〜7.5px 帯に入る', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    for (let i = 0; i < 115; i++) sys.update(100)
    const [ext] = sys.dropletExtents()
    // スポーン直後 (成長ほぼ 1 倍) の表示幅が基準サイズ。
    // rng 0.5 では 6.75px になる。
    const width = displayWidthOf(ext)
    expect(width).toBeGreaterThanOrEqual(6)
    expect(width).toBeLessThanOrEqual(7.5)
    expect(width).toBeCloseTo(6.75, 1)
    sys.destroy()
  })

  it('ケース38: front 滴は全ライフサイクルで表示幅 12px を超えない', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    let sawDroplet = false
    for (let i = 0; i < 340; i++) {
      sys.update(100)
      const ext = sys.dropletExtents()[0]
      if (!ext) {
        if (sawDroplet) break
        continue
      }
      sawDroplet = true
      expect(displayWidthOf(ext)).toBeLessThanOrEqual(12 + 1e-9)
    }
    expect(sawDroplet).toBe(true)
    sys.destroy()
  })

  it('ケース39: front 滴はフェードイン完了後 alpha ちょうど 0.5 で、全フレーム 0.5 を超えない', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    let sawFullAlpha = false
    for (let i = 0; i < 200; i++) {
      sys.update(100)
      if (sys.activeCount === 0) continue
      const alpha = spriteAlpha(sys, 0)
      expect(alpha).toBeLessThanOrEqual(0.5 + 1e-9)
      // スポーン (t=11500) から 800ms 経過後はちょうど 0.5。
      if (i >= 123 && sys.dropletPhases()[0] === 'growing') {
        expect(alpha).toBe(0.5)
        sawFullAlpha = true
      }
    }
    expect(sawFullAlpha).toBe(true)
    sys.destroy()
  })

  it('ケース40: front 滴は running になっても盤面重なりでは消えず、底部シルエットの手前 (range=null) で消える', () => {
    const rng = scriptedRng(
      // front (120, 432)、成長時間は最短。以降 fallback 0 で
      // 流れ抽選に常時当たる。
      [0, 0, 0.9, 0.5, 0.5, 0, 0.5, 0.9, 0.5],
      0
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    for (let i = 0; i < 70; i++) sys.update(100)
    expect(sys.activeCount).toBe(1)
    // running 開始まで 100ms 刻み。
    for (let i = 0; i < 200 && sys.dropletPhases()[0] !== 'running'; i++) {
      sys.update(100)
    }
    expect(sys.dropletPhases()[0]).toBe('running')
    // 流下中は 1ms 刻みで追跡する。
    let last: Extent | null = null
    let lastPhase: string | undefined
    let gone = false
    for (let i = 0; i < 20000; i++) {
      lastPhase = sys.dropletPhases()[0]
      sys.update(1)
      const ext = sys.dropletExtents()[0]
      if (!ext) {
        gone = true
        break
      }
      last = ext
      // 中心が盤面矩形の内側にある間は、盤面重なりを理由に
      // 消えていない (extent は盤面と重なり続けている)。
      if (ext.y < BOARD_H) {
        expect(extentIntersectsBoard(ext)).toBe(true)
      }
    }
    expect(gone).toBe(true)
    expect(lastPhase).toBe('running')
    expect(last).not.toBeNull()
    // 消去は流下距離 150px 上限 (y≈582) より手前で起き、直前の
    // extent はシルエット下端の間際 (vBottom > 0.96) にあり、
    // 1px 先では範囲が null になる = range=null 経路の消去。
    expect(last!.y - 432).toBeLessThan(150)
    expect(extentVBottom(last!)).toBeGreaterThan(0.96)
    expect(
      silhouetteCentreRangeX(
        BOARD_W,
        BOARD_H,
        last!.y + 1,
        last!.halfWidth,
        last!.halfHeight
      )
    ).toBeNull()
    sys.destroy()
  })

  it('ケース41: front スポーンでも extent がシルエット外に出ない (四隅の frac でも)', () => {
    for (const [fracX, fracY] of [
      [0, 0],
      [1, 1],
      [0, 1],
      [1, 0],
    ] as const) {
      const rng = scriptedRng(
        [0, 0, 0.9, 0.5, 0.5, 0.5, fracX, fracY, 0.5],
        0.5
      )
      const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
      sys.update(7000)
      expect(sys.activeCount).toBe(1)
      const [ext] = sys.dropletExtents()
      expectExtentWithinSilhouette(ext)
      sys.destroy()
    }
  })

  it('ケース42: 複数 seed の長時間 sim で front スポーンが実際に発生する', () => {
    let frontSpawns = 0
    for (const seed of [1, 42, 12345]) {
      const sys = new CondensationSystem(BOARD_W, BOARD_H, lcg(seed))
      let prev = 0
      for (let i = 0; i < 1800; i++) {
        sys.update(100)
        const count = sys.activeCount
        if (count > prev) {
          // 新規スポーン (末尾) の中心が盤面矩形内なら front スポーン。
          const pos = sys.dropletPositions()[count - 1]
          if (pos.x > 0 && pos.x < BOARD_W && pos.y > 0 && pos.y < BOARD_H) {
            frontSpawns++
          }
        }
        prev = count
      }
      sys.destroy()
    }
    expect(frontSpawns).toBeGreaterThan(0)
  })
})

/**
 * ケース43〜46/48 共通シナリオ: 上帯の滴が流れ落ちて水面ラインを
 * 越え、前面へ移行するまでを 10ms 刻みで観測する。
 * 成長時間は最短で、流れ抽選は fallback 0 で常時当たる。
 */
interface TransitionStep {
  y: number
  halfHeight: number
  alpha: number
  widthPx: number
  phase: string
}

function observeTransition(
  sizeRoll: number,
  growthRoll: number
): { steps: TransitionStep[]; gone: boolean } {
  const rng = scriptedRng(
    [0, 0, 0.4, sizeRoll, growthRoll, 0, 0.5, 0.9, 0.5],
    0
  )
  const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
  for (let i = 0; i < 70; i++) sys.update(100)
  const steps: TransitionStep[] = []
  let gone = false
  for (let i = 0; i < 3000; i++) {
    sys.update(10)
    const ext = sys.dropletExtents()[0]
    if (!ext) {
      gone = true
      break
    }
    steps.push({
      y: ext.y,
      halfHeight: ext.halfHeight,
      alpha: spriteAlpha(sys, 0),
      widthPx: displayWidthOf(ext),
      phase: sys.dropletPhases()[0],
    })
  }
  sys.destroy()
  return { steps, gone }
}

/** 移行フレーム (下端が初めて y=0 を超えたステップ) の index。 */
function transitionIndex(steps: TransitionStep[]): number {
  return steps.findIndex(s => s.y + s.halfHeight > 0)
}

describe('top→front 移行 (Issue #94, DT-B B2)', () => {
  it('ケース43: 移行フレームで alpha が 0.85 系から 0.5 系へ切り替わる', () => {
    const { steps } = observeTransition(0, 0)
    const idx = transitionIndex(steps)
    expect(idx).toBeGreaterThan(0)
    expect(steps[idx - 1].alpha).toBeGreaterThan(0.5)
    expect(steps[idx].alpha).toBeLessThanOrEqual(0.5)
  })

  it('ケース44: 表示幅 12px 超の top 滴が移行すると、移行翌フレーム以降の表示幅は 12px 以下に縮む', () => {
    const { steps } = observeTransition(0.99, 0.99)
    const idx = transitionIndex(steps)
    expect(idx).toBeGreaterThan(0)
    // 移行前は 12px を超えている。
    expect(steps[idx - 1].widthPx).toBeGreaterThan(12)
    // 移行フレーム自体は上限の例外 (司令塔判断 Q2)。翌フレーム
    // 以降は全て 12px 以下。
    for (const s of steps.slice(idx + 1)) {
      expect(s.widthPx).toBeLessThanOrEqual(12 + 1e-9)
    }
  })

  it('ケース45: 移行した滴は盤面内を理由に消えず、前面の流下として継続して running のまま消える', () => {
    const { steps, gone } = observeTransition(0, 0)
    const idx = transitionIndex(steps)
    expect(idx).toBeGreaterThan(0)
    // 移行後も盤面の奥 (y>50) まで流れ続けた。
    expect(steps.some(s => s.y > 50)).toBe(true)
    expect(gone).toBe(true)
    expect(steps[steps.length - 1].phase).toBe('running')
    // 移行後の alpha は 0.5 系のまま。
    for (const s of steps.slice(idx)) {
      expect(s.alpha).toBeLessThanOrEqual(0.5 + 1e-9)
    }
  })

  it('ケース46: 移動後の下端がちょうど 0 以下のフレームでは移行しない (alpha は 0.85 系のまま)', () => {
    const { steps } = observeTransition(0, 0)
    // running 中、下端 <= 0 の全フレームで alpha は 0.85 系
    // (流下フェードを差し引いても 0.55 を下回らない)。
    const runningAbove = steps.filter(
      s => s.phase === 'running' && s.y + s.halfHeight <= 0
    )
    expect(runningAbove.length).toBeGreaterThan(0)
    for (const s of runningAbove) {
      expect(s.alpha).toBeGreaterThan(0.55)
    }
    // 最初の下端 > 0 のフレームで初めて 0.5 系になる。
    const idx = transitionIndex(steps)
    expect(steps[idx].alpha).toBeLessThanOrEqual(0.5)
  })

  it('ケース47: 底ガラス帯由来の滴は front 扱いにならない (流下開始フレームでも alpha は 0.85 系)', () => {
    const rng = scriptedRng(
      // 左帯・底ガラス帯 (fracY=0.95) にスポーンする E2 系の滴。
      [0, 0, 0, 0, 0, 0, 0.5, 0.95, 0.5],
      0
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    for (let i = 0; i < 70; i++) sys.update(100)
    let firstRunningAlpha: number | null = null
    for (let i = 0; i < 200 && firstRunningAlpha === null; i++) {
      sys.update(100)
      if (sys.dropletPhases()[0] === 'running') {
        firstRunningAlpha = spriteAlpha(sys, 0)
      }
    }
    expect(firstRunningAlpha).not.toBeNull()
    expect(firstRunningAlpha!).toBeGreaterThan(0.8)
    sys.destroy()
  })

  it('ケース48: onFront は一方向 — 移行後に alpha が 0.85 系へ戻ることはない', () => {
    const { steps } = observeTransition(0, 0)
    const idx = transitionIndex(steps)
    expect(idx).toBeGreaterThan(0)
    for (const s of steps.slice(idx)) {
      expect(s.alpha).toBeLessThanOrEqual(0.5 + 1e-9)
    }
  })
})

describe('頻度 (Issue #94)', () => {
  it('ケース49: 複数 rng の長時間 sim で activeCount は全ステップ 3 以下', () => {
    const rngs: Array<() => number> = [
      () => 0,
      () => 0.5,
      () => 0.99,
      lcg(7),
      lcg(99),
    ]
    for (const rng of rngs) {
      const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
      for (let i = 0; i < 600; i++) {
        sys.update(100)
        expect(sys.activeCount).toBeLessThanOrEqual(3)
      }
      sys.destroy()
    }
  })

  it('ケース51: 上限 (3滴) 到達中に間隔が経過しても滞留せず、滴が消えた直後にバーストスポーンしない', () => {
    // 上帯に最小滴を 7000ms 間隔で 3 つ並べる (成長時間は最長、
    // 流れ抽選は fallback 0.5 で常時外れ)。
    // 既存滴1 の流れ抽選が 3 滴目のスポーン前に 5 回走るため
    // script にダミー 0.5 を挟む。
    const rng = scriptedRng(
      [
        0,
        0,
        0.4,
        0,
        0,
        0.99,
        0.5,
        0.99,
        0.5, // 1滴目 (117, −11.7)
        0,
        0.4,
        0,
        0,
        0.99,
        0.1,
        0.99,
        0.5, // 2滴目 (−3.6, −11.7)
        0.5,
        0.5,
        0.5,
        0.5,
        0.5, // 1滴目の流れ抽選 ×5
        0,
        0.4,
        0,
        0,
        0.99,
        0.9,
        0.99,
        0.5, // 3滴目 (237.7, −11.7)
      ],
      0.5
    )
    const sys = new CondensationSystem(BOARD_W, BOARD_H, rng)
    const spawnTimes: number[] = []
    let prev = 0
    let maxCount = 0
    let countAt28000 = -1
    let firstDeathTime = -1
    for (let step = 1; step <= 450; step++) {
      sys.update(100)
      const t = step * 100
      const count = sys.activeCount
      if (count > prev) spawnTimes.push(t)
      if (count < prev && firstDeathTime < 0) firstDeathTime = t
      if (t === 28000) countAt28000 = count
      maxCount = Math.max(maxCount, count)
      prev = count
    }
    // 2滴 → 3滴へのスポーンは起き (t=21000)、3 滴到達が上限。
    expect(spawnTimes.slice(0, 3)).toEqual([7000, 14000, 21000])
    expect(maxCount).toBe(3)
    // t=28000 のタイマー発火時点では上限到達中のため増えない。
    expect(countAt28000).toBe(3)
    // 1滴目が消えた (t≈30900) 直後には湧かず、次のスポーンは
    // タイマー再設定 (11500ms) を経た t=39500 以降。
    expect(firstDeathTime).toBeGreaterThan(28000)
    const afterDeath = spawnTimes.filter(t => t > firstDeathTime)
    expect(afterDeath.length).toBeGreaterThan(0)
    expect(afterDeath[0]).toBeGreaterThanOrEqual(39500 - 100)
    sys.destroy()
  })

  it('ケース52: 大きな delta (32000ms を 1 回) でもスポーンは最大 1 回で、タイマーは負に滞留しない', () => {
    const sys = new CondensationSystem(BOARD_W, BOARD_H, () => 0)
    sys.update(32000)
    expect(sys.activeCount).toBeLessThanOrEqual(1)
    const afterBig = sys.activeCount
    // タイマーは 7000ms に再設定されている: 6999ms では増えず、
    // +1ms で次のスポーン試行が起きる。
    sys.update(6999)
    expect(sys.activeCount).toBe(afterBig)
    sys.update(1)
    expect(sys.activeCount).toBe(1)
    sys.destroy()
  })

  it('ケース59: 2 つの CondensationSystem インスタンスは独立している (上限は盤面ごと 3)', () => {
    const a = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    const b = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
    for (let i = 0; i < 120; i++) a.update(100)
    expect(a.activeCount).toBe(1)
    expect(b.activeCount).toBe(0)
    a.destroy()
    expect(b.activeCount).toBe(0)
    // a の破棄後も b は独立に動作する。
    for (let i = 0; i < 120; i++) b.update(100)
    expect(b.activeCount).toBe(1)
    b.destroy()
  })
})

/**
 * {@link expectExtentWithinSilhouette} の任意寸法版 (ケース60 用)。
 * プレート外形を引数の寸法から導出し、extent の上下端とその間の
 * 全節点でシルエット内側にあることを検証する。
 */
function expectExtentWithinSilhouetteFor(plate: PlateRect, e: Extent): void {
  const vTop = (e.y - e.halfHeight - plate.y) / plate.height
  const vBottom = (e.y + e.halfHeight - plate.y) / plate.height
  const vs = [vTop, vBottom]
  for (const knot of BEAKER_SILHOUETTE_PROFILE) {
    if (knot.v > vTop && knot.v < vBottom) vs.push(knot.v)
  }
  for (const v of vs) {
    const s = beakerSilhouetteAt(v)
    expect(s).not.toBeNull()
    expect(e.x - e.halfWidth).toBeGreaterThanOrEqual(
      plate.x + s!.left * plate.width - 1e-9
    )
    expect(e.x + e.halfWidth).toBeLessThanOrEqual(
      plate.x + s!.right * plate.width + 1e-9
    )
  }
}

describe('ライフサイクル横断シミュレーション (Issue #94)', () => {
  it('ケース54/55/56: 長時間 sim の全ステップで pairwise・シルエット・front 上限が保たれ、全フェーズと front 滴が現れる', () => {
    const phasesSeen = new Set<string>()
    let frontSeen = false
    for (const seed of [42, 7]) {
      const sys = new CondensationSystem(BOARD_W, BOARD_H, lcg(seed))
      // 前ステップで盤面と重なっていた滴の位置 (移行フレームの
      // 幅上限の例外判定用)。
      let prevBoardPositions: Array<{ x: number; y: number }> = []
      for (let step = 0; step < 1500; step++) {
        sys.update(100)
        const extents = sys.dropletExtents()
        const phases = sys.dropletPhases()
        for (const p of phases) phasesSeen.add(p)
        // ケース55 (前半): 全滴の extent がシルエット内。
        for (const ext of extents) expectExtentWithinSilhouette(ext)
        // ケース54: 全ペアで gap 3 が保たれる。
        for (let i = 0; i < extents.length; i++) {
          for (let j = i + 1; j < extents.length; j++) {
            const d = Math.hypot(
              extents[i].x - extents[j].x,
              extents[i].y - extents[j].y
            )
            expect(d).toBeGreaterThanOrEqual(
              radiusOf(extents[i]) + radiusOf(extents[j]) + 3 - 1e-9
            )
          }
        }
        // ケース55 (後半) / 56: 盤面と重なる滴は front 扱い
        // (alpha ≤ 0.5) でなければならず、前ステップから盤面内に
        // 居た滴は表示幅も 12px 以下 (移行フレームのみ例外、Q2)。
        const boardPositions: Array<{ x: number; y: number }> = []
        extents.forEach((ext, i) => {
          if (!extentIntersectsBoard(ext)) return
          frontSeen = true
          boardPositions.push({ x: ext.x, y: ext.y })
          expect(spriteAlpha(sys, i)).toBeLessThanOrEqual(0.5 + 1e-9)
          const wasOnBoard = prevBoardPositions.some(
            p => Math.hypot(p.x - ext.x, p.y - ext.y) < 35
          )
          if (wasOnBoard) {
            expect(displayWidthOf(ext)).toBeLessThanOrEqual(12 + 1e-9)
          }
        })
        prevBoardPositions = boardPositions
      }
      sys.destroy()
    }
    expect(frontSeen).toBe(true)
    expect(phasesSeen).toContain('growing')
    expect(phasesSeen).toContain('sitting')
    expect(phasesSeen).toContain('running')
    expect(phasesSeen).toContain('fading')
  })

  it('ケース60: 小寸法 120×640 でも長時間 sim の全ステップで pairwise・シルエット・front 上限が保たれる', () => {
    // ケース54/55/56 の寸法違い版。本番の盤面は 5×10 セル × 48px =
    // 240×480 固定で縦持ち・対戦でも寸法は変わらないが、小幅では
    // left/right 帯が細り front 比率が上がるため、小寸法でも同じ
    // 不変条件がライフサイクル全期間で保たれることを固定する。
    const W = 120
    const H = 640
    const plate = plateOuterRect(W, H)
    const phasesSeen = new Set<string>()
    let frontSeen = false
    const sys = new CondensationSystem(W, H, lcg(42))
    // 前ステップで盤面と重なっていた滴の位置 (移行フレームの
    // 幅上限の例外判定用、ケース54/55/56 と同じ)。
    let prevBoardPositions: Array<{ x: number; y: number }> = []
    for (let step = 0; step < 1500; step++) {
      sys.update(100)
      const extents = sys.dropletExtents()
      const phases = sys.dropletPhases()
      for (const p of phases) phasesSeen.add(p)
      // 全滴の extent がシルエット内。
      for (const ext of extents) expectExtentWithinSilhouetteFor(plate, ext)
      // 全ペアで gap 3 が保たれる。
      for (let i = 0; i < extents.length; i++) {
        for (let j = i + 1; j < extents.length; j++) {
          const d = Math.hypot(
            extents[i].x - extents[j].x,
            extents[i].y - extents[j].y
          )
          expect(d).toBeGreaterThanOrEqual(
            radiusOf(extents[i]) + radiusOf(extents[j]) + 3 - 1e-9
          )
        }
      }
      // 盤面と重なる滴は front 扱い (alpha ≤ 0.5) でなければならず、
      // 前ステップから盤面内に居た滴は表示幅も 12px 以下
      // (移行フレームのみ例外、ケース54/55/56 と同じ)。
      const boardPositions: Array<{ x: number; y: number }> = []
      extents.forEach((ext, i) => {
        const intersectsBoard =
          ext.x + ext.halfWidth > 0 &&
          ext.x - ext.halfWidth < W &&
          ext.y + ext.halfHeight > 0 &&
          ext.y - ext.halfHeight < H
        if (!intersectsBoard) return
        frontSeen = true
        boardPositions.push({ x: ext.x, y: ext.y })
        expect(spriteAlpha(sys, i)).toBeLessThanOrEqual(0.5 + 1e-9)
        const wasOnBoard = prevBoardPositions.some(
          p => Math.hypot(p.x - ext.x, p.y - ext.y) < 35
        )
        if (wasOnBoard) {
          expect(displayWidthOf(ext)).toBeLessThanOrEqual(12 + 1e-9)
        }
      })
      prevBoardPositions = boardPositions
    }
    sys.destroy()
    expect(frontSeen).toBe(true)
    expect(phasesSeen).toContain('growing')
    expect(phasesSeen).toContain('sitting')
    expect(phasesSeen).toContain('running')
    expect(phasesSeen).toContain('fading')
  })
})

describe('ログ汚染と盤面寸法 (Issue #94)', () => {
  it('ケース57: front スポーン成功／干渉ブロック／干渉消去／top→front 移行の各経路で console.error・warn が呼ばれない', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // front スポーン成功。
      const front = new CondensationSystem(BOARD_W, BOARD_H, () => 0.5)
      for (let i = 0; i < 115; i++) front.update(100)
      expect(front.activeCount).toBe(1)
      front.destroy()
      // 干渉ブロックによる見送り。
      const { sys: blocked } = buildAllBlockedSystem()
      expect(blocked.activeCount).toBe(1)
      blocked.destroy()
      // 干渉消去 (流下滴が成長中の滴へ接近して消える)。
      const { bGone } = observeApproach()
      expect(bGone).toBe(true)
      // top→front 移行。
      const { steps } = observeTransition(0, 0)
      expect(transitionIndex(steps)).toBeGreaterThan(0)
      expect(errorSpy).not.toHaveBeenCalled()
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('ケース58: condensationRegions は盤面幅 4 で front が除外され、5 で front が含まれる', () => {
    // 帯フィルタは width/height > 4 (厳密)。
    const narrow = condensationRegions(4, BOARD_H)
    expect(narrow.some(r => r.side === 'front')).toBe(false)
    const five = condensationRegions(5, BOARD_H)
    expect(five.some(r => r.side === 'front')).toBe(true)
    // 縦持ち寸法・対戦用の小寸法でも front を含む想定帯が返る。
    for (const [w, h] of [
      [120, 640],
      [120, 240],
    ] as const) {
      const regions = condensationRegions(w, h)
      expect(regions.some(r => r.side === 'front')).toBe(true)
      expect(regions.length).toBeGreaterThanOrEqual(2)
    }
  })
})
