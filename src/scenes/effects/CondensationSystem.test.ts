/**
 * CondensationSystem の単体テスト (Issue #82 第2期)。
 *
 * 幾何 (プレート外形・滴を置ける帯が盤面矩形の外側であること) と
 * ライフサイクル (スポーン → 成長 → 静止 → 流れ → 消滅) を
 * 固定 rng で検証する。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  CONDENSATION_MAX_ALIVE,
  CondensationSystem,
  condensationMaxHalfExtents,
  condensationRegions,
  plateOuterRect,
  silhouetteCentreRangeX,
} from './CondensationSystem'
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
