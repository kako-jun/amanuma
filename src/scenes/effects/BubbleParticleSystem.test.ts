/**
 * BubbleParticleSystem の単体テスト (Issue #17)。
 *
 * PIXI.Sprite 内部の WebGL/Canvas は jsdom では走らないが、
 * 本クラスのライフサイクル管理 (emit / update / 寿命) は
 * Sprite の描画状態に踏み込まないため、jsdom で十分検証できる。
 */
import { describe, expect, it } from 'vitest'
import { Sprite } from 'pixi.js'
import { BubbleParticleSystem } from './BubbleParticleSystem'

/** 決定論的 RNG (0..1 の固定列を順番に返す)。 */
function makeRng(values: number[]): () => number {
  let i = 0
  return () => {
    const v = values[i % values.length]
    i++
    return v
  }
}

describe('BubbleParticleSystem', () => {
  it('emitBubbles で指定 count のパーティクルを生成する', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    expect(sys.activeCount).toBe(0)
    sys.emitBubbles({ x: 100, y: 50, kind: 'land', count: 5 })
    expect(sys.activeCount).toBe(5)
  })

  it('count を省略すると既定値 (=3) で発生する', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 0, kind: 'land' })
    expect(sys.activeCount).toBe(3)
  })

  it('update(deltaMS) でパーティクルが上方向に移動する', () => {
    // RNG を 0.5 固定にすると vy = -30 + 0.5 * -40 = -50 px/s。
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 100, kind: 'land', count: 1 })

    // 100ms 後: y = 100 + (-50) * 0.1 = 95
    sys.update(100)
    const bubble = sys.children[0] as { y: number }
    expect(bubble.y).toBeCloseTo(95, 1)
  })

  it('寿命到達したパーティクルは destroy される', () => {
    // 最短寿命 (rng=0 で lifeMs = 1500ms) を選ぶ。
    // Issue #82: 水面 (y=0) 付近だと水中専用ルールで先に消えてしまうため、
    // 寿命だけを見るこのテストは深い位置 (y=300) から発生させる。
    const sys = new BubbleParticleSystem(makeRng([0]))
    sys.emitBubbles({ x: 0, y: 300, kind: 'land', count: 1 })
    expect(sys.activeCount).toBe(1)
    sys.update(1499)
    expect(sys.activeCount).toBe(1)
    sys.update(2)
    expect(sys.activeCount).toBe(0)
  })

  it('deltaMS が 0 または負値の場合は no-op', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 0, kind: 'land', count: 2 })
    sys.update(0)
    sys.update(-50)
    expect(sys.activeCount).toBe(2)
  })

  it('destroy() でパーティクル配列がクリアされる', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 0, kind: 'land', count: 4 })
    expect(sys.activeCount).toBe(4)
    sys.destroy({ children: true })
    expect(sys.activeCount).toBe(0)
  })

  // --------------------------------------------------------------------
  // Issue #19: 'clear' バリアントの特性
  // --------------------------------------------------------------------

  describe("kind: 'clear' (Issue #19)", () => {
    it("'clear' は 'land' より遅い上昇速度", () => {
      // RNG=0.5 固定で比較する。
      // 'land':  vy = -30 + 0.5 * -40 = -50 px/s
      // 'clear': vy = -25 + 0.5 * -20 = -35 px/s (絶対値が小さい = 遅い)
      const landSys = new BubbleParticleSystem(makeRng([0.5]))
      landSys.emitBubbles({ x: 0, y: 100, kind: 'land', count: 1 })
      landSys.update(1000)
      const landY = (landSys.children[0] as { y: number }).y
      // 100 + (-50) * 1.0 = 50
      expect(landY).toBeCloseTo(50, 0)

      const clearSys = new BubbleParticleSystem(makeRng([0.5]))
      clearSys.emitBubbles({ x: 0, y: 100, kind: 'clear', count: 1 })
      clearSys.update(1000)
      const clearY = (clearSys.children[0] as { y: number }).y
      // 100 + (-35) * 1.0 = 65 → 'land' (=50) より下に残っている = 上昇が遅い
      expect(clearY).toBeCloseTo(65, 0)
      expect(clearY).toBeGreaterThan(landY)
    })

    it("'clear' の上昇速度は -25..-45 px/s の範囲内", () => {
      // rng=0 で vy = vyMin = -25, rng=1 (近似) で vy = -25 + -20 = -45。
      const minSys = new BubbleParticleSystem(makeRng([0]))
      minSys.emitBubbles({ x: 0, y: 100, kind: 'clear', count: 1 })
      minSys.update(1000)
      // y = 100 + (-25) = 75 (最も遅いケース)
      const yMin = (minSys.children[0] as { y: number }).y
      expect(yMin).toBeCloseTo(75, 0)

      // rng=0.999 ≈ 1 で vy ≈ -25 + -20 ≈ -45。
      const maxSys = new BubbleParticleSystem(makeRng([0.999]))
      maxSys.emitBubbles({ x: 0, y: 100, kind: 'clear', count: 1 })
      maxSys.update(1000)
      // y ≈ 100 + (-45) = 55
      const yMax = (maxSys.children[0] as { y: number }).y
      expect(yMax).toBeCloseTo(55, 0)
    })

    it("'clear' は寿命 1500..2500ms でフェードして消える", () => {
      // Issue #82: 水面付近だと水中専用ルールで先に消えてしまうため、
      // 寿命だけを見るこのテストは深い位置 (y=300) から発生させる。
      // rng=0 で lifeMs = 1500 (最短)。
      const minSys = new BubbleParticleSystem(makeRng([0]))
      minSys.emitBubbles({ x: 0, y: 300, kind: 'clear', count: 1 })
      minSys.update(1499)
      expect(minSys.activeCount).toBe(1)
      minSys.update(2)
      expect(minSys.activeCount).toBe(0)

      // rng=0.999 で lifeMs ≈ 2499 (最長付近)。
      const maxSys = new BubbleParticleSystem(makeRng([0.999]))
      maxSys.emitBubbles({ x: 0, y: 300, kind: 'clear', count: 1 })
      maxSys.update(1500)
      // まだ生きている (max 寿命なので)。
      expect(maxSys.activeCount).toBe(1)
      maxSys.update(1100)
      expect(maxSys.activeCount).toBe(0)
    })

    it("'clear' の count を指定するとその個数だけ発生する", () => {
      const sys = new BubbleParticleSystem(makeRng([0.5]))
      sys.emitBubbles({ x: 0, y: 0, kind: 'clear', count: 5 })
      expect(sys.activeCount).toBe(5)
    })
  })

  // --------------------------------------------------------------------
  // Issue #82: 泡は水中専用 (上端が水面 y=0 に達したら弾けて消える)
  //
  // スタブ rng=0.5 の算術: 'land' は radius = 2 + 0.5*4 = 4、
  // vy = -30 + 0.5 * -40 = -50 px/s、lifeMs = 1500 + 0.5*1000 = 2000。
  // 'clear' は radius = 2 + 0.5*3 = 3.5、vy = -25 + 0.5 * -20 = -35 px/s。
  // 水面ポップは emit 時ではなく update() 内 (移動後) で評価される。
  // --------------------------------------------------------------------

  describe('水中専用ルール (Issue #82)', () => {
    it('BB-01: 上昇して上端が水面に達した泡は、寿命 (2000ms) 前でも弾けて消える', () => {
      const sys = new BubbleParticleSystem(makeRng([0.5]))
      sys.emitBubbles({ x: 0, y: 30, kind: 'land', count: 1 })
      // 500ms 後: y = 30 - 25 = 5、上端 = 5 - 4 = 1 > 0 で生存。
      sys.update(500)
      expect(sys.activeCount).toBe(1)
      expect((sys.children[0] as { y: number }).y).toBeCloseTo(5, 1)
      // さらに 100ms 後: y = 0、上端 = -4 <= 0 でポップ (寿命は未到達)。
      sys.update(100)
      expect(sys.activeCount).toBe(0)
    })

    it('BB-02: y=0 で発生させても emit 直後は残り、最初の update で全て弾ける', () => {
      const sys = new BubbleParticleSystem(makeRng([0.5]))
      sys.emitBubbles({ x: 0, y: 0, kind: 'land', count: 3 })
      // ポップ判定は update() 内でのみ行われる。
      expect(sys.activeCount).toBe(3)
      sys.update(16)
      expect(sys.activeCount).toBe(0)
    })

    it('BB-03: 生存中の泡は常に y > 0 を保ち、浅い発生は寿命より先に水面ポップで空になる', () => {
      // 両 kind 共通の不変条件: 深い位置 (y=300) から 16ms 刻みで
      // 空になるまで進め、生存中の全 sprite が y > 0 であること。
      for (const kind of ['land', 'clear'] as const) {
        const sys = new BubbleParticleSystem(makeRng([0.5]))
        sys.emitBubbles({ x: 0, y: 300, kind, count: 3 })
        let elapsed = 0
        while (sys.activeCount > 0 && elapsed < 10000) {
          sys.update(16)
          elapsed += 16
          for (const child of sys.children) {
            expect((child as { y: number }).y).toBeGreaterThan(0)
          }
        }
        expect(sys.activeCount).toBe(0)
      }

      // 浅い発生 (y=100, land, vy=-50, radius=4): 上端が水面に達するのは
      // y <= 4 の時点 ≈1.92s で、寿命 2000ms より先に空になる。
      const shallow = new BubbleParticleSystem(makeRng([0.5]))
      shallow.emitBubbles({ x: 0, y: 100, kind: 'land', count: 1 })
      const control = new BubbleParticleSystem(makeRng([0.5]))
      control.emitBubbles({ x: 0, y: 300, kind: 'land', count: 1 })
      let elapsed = 0
      while (elapsed < 1950) {
        shallow.update(16)
        control.update(16)
        elapsed += 16
      }
      expect(shallow.activeCount).toBe(0)
      // 深い対照はまだ水中で生存している (寿命 2000ms も未到達)。
      expect(control.activeCount).toBe(1)
    })

    it("BB-04: 'clear' を最上段中心 (y=24) で出すと y <= radius の時点で消え、生存中は上端が水面を越えない", () => {
      // 'clear' の rng=0.5: radius = 2 + 0.5*3 = 3.5、vy = -35 px/s。
      // y <= 3.5 になるのは (24 - 3.5) / 35 ≈ 586ms。
      const radius = 3.5
      const sys = new BubbleParticleSystem(makeRng([0.5]))
      sys.emitBubbles({ x: 0, y: 24, kind: 'clear', count: 1 })
      let elapsed = 0
      while (sys.activeCount > 0 && elapsed < 2000) {
        sys.update(16)
        elapsed += 16
        if (sys.activeCount > 0) {
          const y = (sys.children[0] as { y: number }).y
          expect(y - radius).toBeGreaterThan(0)
        }
      }
      // 576ms (36 step) では生存、592ms (37 step) で消えている。
      expect(elapsed).toBe(592)
    })
  })

  // --------------------------------------------------------------------
  // Issue #82: null テクスチャ環境でのフォールバック
  // (本ファイルは assets/effects をモックしないため、jsdom では
  // 泡テクスチャ getter は all-null = 未読み込み状態)
  // --------------------------------------------------------------------

  describe('null テクスチャ fallback (Issue #82)', () => {
    it('NF-02: テクスチャが無くても Sprite として発生し、上昇・寿命のスケジュールは同一', () => {
      const sys = new BubbleParticleSystem(makeRng([0.5]))
      sys.emitBubbles({ x: 0, y: 300, kind: 'land', count: 3 })
      expect(sys.activeCount).toBe(3)
      expect(sys.children).toHaveLength(3)
      for (const child of sys.children) {
        expect(child).toBeInstanceOf(Sprite)
      }
      // 上昇スケジュールは既存 rng テストと同一 (vy=-50 px/s)。
      sys.update(100)
      expect((sys.children[0] as { y: number }).y).toBeCloseTo(295, 1)
      // 寿命スケジュールも同一 (lifeMs=2000): 1999ms で生存、到達で消滅。
      // (y=300 からでは水面ポップより寿命が先に来る。)
      sys.update(1899)
      expect(sys.activeCount).toBe(3)
      sys.update(2)
      expect(sys.activeCount).toBe(0)
    })
  })
})

describe('BubbleParticleSystem ambient (Issue #82 第2期 環境泡)', () => {
  it('AM-01: ambient は land より遅く上昇する (rng 0.5 で vy=-27 px/s)', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 400, kind: 'ambient', count: 1 })
    sys.update(1000)
    // y = 400 - 27 = 373 (land の rng 0.5 は -50 px/s で 350 まで進む)。
    expect((sys.children[0] as { y: number }).y).toBeCloseTo(373, 1)
    sys.destroy()
  })

  it('AM-02: ambient も水中専用ルールで水面に達したら消える', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 60, kind: 'ambient', count: 1 })
    // vy=-27 px/s・半径 2.5px: 上端が y=0 に達するのは約 2.2 秒後。
    // 寿命 (12 秒) より先に水面ポップで消える。
    for (let i = 0; i < 30 && sys.activeCount > 0; i++) {
      sys.update(100)
    }
    expect(sys.activeCount).toBe(0)
    sys.destroy()
  })

  it('AM-03: ambient は land/clear より薄い (基本 alpha 0.35)', () => {
    const sys = new BubbleParticleSystem(makeRng([0.5]))
    sys.emitBubbles({ x: 0, y: 400, kind: 'ambient', count: 1 })
    const sprite = sys.children[0] as unknown as { alpha: number }
    expect(sprite.alpha).toBeCloseTo(0.35, 5)
    sys.destroy()
  })
})
