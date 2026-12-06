/**
 * SplashDropletSystem の単体テスト (Issue #82)。
 *
 * 観点番号はテスト設計の DR-01〜DR-12 / NF-03 に対応する。
 * BubbleParticleSystem.test.ts と同じ流儀 (循環スタブ rng `makeRng`、
 * children の Sprite 状態を直接読む) で、水滴の放物線ライフサイクルを
 * 固定する。
 *
 * テクスチャ環境: DR-12 以外は **null テクスチャ環境** で実行する
 * (assets/effects の getter が all-null を返す状態 = jsdom で実アセット
 * 未読み込みの状態と等価)。これが NF-03 の前提であり、個数・寿命・軌跡は
 * テクスチャ有無に依存しないことを §6 のテスト群自体が固定する。
 * DR-12 だけ hoisted フラグでフェイクテクスチャを差し込む。
 */
import { describe, expect, it, vi } from 'vitest'
import { Sprite, Texture } from 'pixi.js'

const dropletMock = vi.hoisted(() => {
  // DR-12 で実 Texture に差し替える (Sprite constructor は
  // instanceof Texture で判定するため、プレーンオブジェクトでは
  // EMPTY テクスチャに落ちてしまう)。
  const tex: unknown = { width: 40, height: 20 }
  return { enabled: false, tex }
})

/** width / height だけ差し替えた実 Texture (DR-12 用)。 */
function makeSizedTexture(width: number, height: number): Texture {
  const tex = new Texture()
  Object.defineProperty(tex, 'width', { value: width })
  Object.defineProperty(tex, 'height', { value: height })
  return tex
}

vi.mock('../../assets/effects', async importOriginal => {
  const actual = await importOriginal<typeof import('../../assets/effects')>()
  return {
    ...actual,
    getDropletTextures: () =>
      dropletMock.enabled
        ? [dropletMock.tex, null]
        : actual.getDropletTextures(),
  }
})

import {
  DEFAULT_DROPLET_COUNT,
  SplashDropletSystem,
} from './SplashDropletSystem'

/** 決定論的 RNG (0..1 の固定列を順番に返す)。BubbleParticleSystem.test.ts と同じ。 */
function makeRng(values: number[]): () => number {
  let i = 0
  return () => {
    const v = values[i % values.length]
    i++
    return v
  }
}

interface SpriteView {
  x: number
  y: number
  alpha: number
  rotation: number
}

function spriteAt(sys: SplashDropletSystem, index: number): SpriteView {
  return sys.children[index] as unknown as SpriteView
}

/**
 * rng=0.5 固定では全 draw が 0.5 になり:
 * size=11 / rotation=0 / jitter=0 / vx=0 / vy=-125 px/s。
 * update は vy += 380*dt の後に y += vy*dt で積分する。
 */
describe('SplashDropletSystem (Issue #82)', () => {
  it('DR-01: 個数 — count 指定 / 既定 8 / 0 以下は no-op', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 5 })
    expect(sys.activeCount).toBe(5)
    expect(sys.children).toHaveLength(5)

    const defaulted = new SplashDropletSystem(makeRng([0.5]))
    defaulted.emitDroplets({ x: 0, y: 0 })
    expect(DEFAULT_DROPLET_COUNT).toBe(8)
    expect(defaulted.activeCount).toBe(8)
    expect(defaulted.children).toHaveLength(8)

    const noop = new SplashDropletSystem(makeRng([0.5]))
    noop.emitDroplets({ x: 0, y: 0, count: 0 })
    noop.emitDroplets({ x: 0, y: 0, count: -3 })
    expect(noop.activeCount).toBe(0)
    expect(noop.children).toHaveLength(0)
  })

  it('DR-02: 発生位置 — emit 直後の sprite 位置は emit 座標そのもの (rng=0.5 で jitter 0)', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 50, y: 0, count: 1 })
    expect(spriteAt(sys, 0).x).toBe(50)
    expect(spriteAt(sys, 0).y).toBe(0)
  })

  it('DR-03: update(100) 後は y = (-125 + 38) * 0.1 = -8.7 で生存中', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 1 })
    sys.update(100)
    expect(spriteAt(sys, 0).y).toBeCloseTo(-8.7, 1)
    expect(sys.activeCount).toBe(1)
  })

  it('DR-04: 放物線 — 下降→頂点→上昇と戻り、落下中に y>=0 へ戻った時点で消える (飛行 ≈0.66s)', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 1 })
    const ys: number[] = []
    let elapsed = 0
    let aliveAt300 = false
    while (sys.activeCount > 0 && elapsed < 2000) {
      sys.update(50)
      elapsed += 50
      if (elapsed === 300) aliveAt300 = sys.activeCount === 1
      if (sys.activeCount > 0) ys.push(spriteAt(sys, 0).y)
    }
    // 累積 300ms では生存、1000ms までに消えている。
    expect(aliveAt300).toBe(true)
    expect(elapsed).toBeLessThanOrEqual(1000)
    // 軌跡: 最初は下がり (y 減少)、頂点を過ぎると増えていく。
    const apexIndex = ys.indexOf(Math.min(...ys))
    expect(apexIndex).toBeGreaterThan(0)
    expect(apexIndex).toBeLessThan(ys.length - 1)
    for (let i = 1; i <= apexIndex; i++) expect(ys[i]).toBeLessThan(ys[i - 1])
    for (let i = apexIndex + 1; i < ys.length; i++) {
      expect(ys[i]).toBeGreaterThan(ys[i - 1])
    }
  })

  it('DR-05: y=0 から発生した水滴は生存中ずっと y <= 0 (水面より下へ出ない)', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 3 })
    let elapsed = 0
    while (sys.activeCount > 0 && elapsed < 2000) {
      sys.update(16)
      elapsed += 16
      for (const child of sys.children) {
        expect((child as unknown as SpriteView).y).toBeLessThanOrEqual(0)
      }
    }
    expect(sys.activeCount).toBe(0)
  })

  it('DR-06: 落下局面で水面 12px 以内に入ると alpha が 0.95 未満へ単調に下がり、上昇中は 0.95', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 1 })
    // 上昇中 (vy<0) の alpha は BASE_ALPHA = 0.95 のまま。
    sys.update(50)
    expect(spriteAt(sys, 0).alpha).toBeCloseTo(0.95, 10)

    const fadeAlphas: number[] = []
    let elapsed = 50
    let prevY = spriteAt(sys, 0).y
    while (sys.activeCount > 0 && elapsed < 2000) {
      sys.update(50)
      elapsed += 50
      if (sys.activeCount === 0) break
      const s = spriteAt(sys, 0)
      // 落下局面 (y が増え始めた後) で水面まで 12px 以内 (y は負側) の
      // 局面だけを集める。上昇中にも同じ y 帯を通過するが、その間は
      // alpha=0.95 のままなので、頂点を過ぎたこと (y の増加) で区別する。
      const falling = s.y > prevY
      prevY = s.y
      if (falling && s.y > -12 && s.y < 0) {
        fadeAlphas.push(s.alpha)
      }
    }
    expect(fadeAlphas.length).toBeGreaterThan(0)
    for (const a of fadeAlphas) expect(a).toBeLessThan(0.95)
    for (let i = 1; i < fadeAlphas.length; i++) {
      expect(fadeAlphas[i]).toBeLessThanOrEqual(fadeAlphas[i - 1])
    }
  })

  it('DR-07: update(0) / update(-50) / update(NaN) は no-op', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 10, y: 0, count: 2 })
    sys.update(100)
    const before = sys.children.map(c => {
      const s = c as unknown as SpriteView
      return { x: s.x, y: s.y }
    })
    sys.update(0)
    sys.update(-50)
    sys.update(Number.NaN)
    expect(sys.activeCount).toBe(2)
    sys.children.forEach((c, i) => {
      const s = c as unknown as SpriteView
      expect(s.x).toBe(before[i].x)
      expect(s.y).toBe(before[i].y)
    })
  })

  it('DR-08: rng 決定性 — 同じスタブ列では軌跡が一致し、違う列では頂点が異なる', () => {
    const seq = [0.3, 0.7, 0.2, 0.9, 0.1, 0.4]
    const a = new SplashDropletSystem(makeRng(seq))
    const b = new SplashDropletSystem(makeRng(seq))
    a.emitDroplets({ x: 20, y: 0, count: 3 })
    b.emitDroplets({ x: 20, y: 0, count: 3 })
    for (let i = 0; i < 10; i++) {
      a.update(50)
      b.update(50)
      const pa = a.children.map(c => {
        const s = c as unknown as SpriteView
        return [s.x, s.y]
      })
      const pb = b.children.map(c => {
        const s = c as unknown as SpriteView
        return [s.x, s.y]
      })
      expect(pa).toEqual(pb)
    }

    // 0.1 (vy=-89) と 0.9 (vy=-161) では頂点の高さが違う。
    const apexOf = (v: number): number => {
      const sys = new SplashDropletSystem(makeRng([v]))
      sys.emitDroplets({ x: 0, y: 0, count: 1 })
      let min = 0
      let elapsed = 0
      while (sys.activeCount > 0 && elapsed < 2000) {
        sys.update(50)
        elapsed += 50
        if (sys.activeCount > 0) min = Math.min(min, spriteAt(sys, 0).y)
      }
      return min
    }
    expect(apexOf(0.1)).not.toBeCloseTo(apexOf(0.9), 1)
    expect(apexOf(0.9)).toBeLessThan(apexOf(0.1))
  })

  it('DR-09: rng 極値 — rng=0 で vy=-80、rng≈0.999 で vy≈-170、そのぶん長く飛ぶ', () => {
    const slow = new SplashDropletSystem(makeRng([0]))
    slow.emitDroplets({ x: 0, y: 0, count: 1 })
    slow.update(100)
    // vy=-80: y = (-80 + 38) * 0.1 = -4.2
    expect(spriteAt(slow, 0).y).toBeCloseTo(-4.2, 1)

    const fast = new SplashDropletSystem(makeRng([0.999]))
    fast.emitDroplets({ x: 0, y: 0, count: 1 })
    fast.update(100)
    // vy=-80 + 0.999 * -90 = -169.91: y = (-169.91 + 38) * 0.1 ≈ -13.19
    expect(spriteAt(fast, 0).y).toBeCloseTo(-13.19, 1)

    // 累積 500ms 時点: rng=0 (飛行 ≈0.42s) は消え、rng≈0.999
    // (飛行 ≈0.89s) はまだ飛んでいる。
    for (let i = 0; i < 8; i++) {
      slow.update(50)
      fast.update(50)
    }
    expect(slow.activeCount).toBe(0)
    expect(fast.activeCount).toBe(1)
  })

  it('DR-10: destroy で生存中の水滴も片付く', () => {
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0, count: 4 })
    expect(sys.activeCount).toBe(4)
    sys.destroy({ children: true })
    expect(sys.activeCount).toBe(0)
    expect(sys.children).toHaveLength(0)
  })

  it('DR-11: 横方向の広がり — vx draw (6 draw 中 5 番目) が 0 / 1 で Δx の符号が逆になる', () => {
    // spawnDroplet の draw 順: texture, size, rotation, jitter, vx, vy。
    // 呼出インデックスで vx draw だけを差し替えるスタブ。
    const makeVxRng = (vxDraw: number): (() => number) => {
      let call = 0
      return () => {
        const indexInDroplet = call % 6
        call++
        return indexInDroplet === 4 ? vxDraw : 0.5
      }
    }
    const left = new SplashDropletSystem(makeVxRng(0))
    left.emitDroplets({ x: 100, y: 0, count: 1 })
    const right = new SplashDropletSystem(makeVxRng(1))
    right.emitDroplets({ x: 100, y: 0, count: 1 })
    left.update(200)
    right.update(200)
    // vx = (0-0.5)*70 = -35 / (1-0.5)*70 = +35。200ms で Δx = ∓7。
    const dxLeft = spriteAt(left, 0).x - 100
    const dxRight = spriteAt(right, 0).x - 100
    expect(dxLeft).toBeCloseTo(-7, 1)
    expect(dxRight).toBeCloseTo(7, 1)
    expect(Math.sign(dxLeft)).toBe(-Math.sign(dxRight))
  })

  it('NF-03: null テクスチャでも個数・寿命はテクスチャ有りと同一仕様 (§6 と同条件)', () => {
    // 本ファイルの §6 テスト群は全て null テクスチャ環境で走っている。
    // ここでは代表値だけを明示的に固定する: 既定 8 個が発生し、
    // rng=0.5 の飛行 (≈0.66s) は 1000ms までに全て水面へ戻って消える。
    const sys = new SplashDropletSystem(makeRng([0.5]))
    sys.emitDroplets({ x: 0, y: 0 })
    expect(sys.activeCount).toBe(8)
    expect(sys.children.every(c => c instanceof Sprite)).toBe(true)
    let elapsed = 0
    while (sys.activeCount > 0 && elapsed < 2000) {
      sys.update(50)
      elapsed += 50
    }
    expect(elapsed).toBeLessThanOrEqual(1000)
    expect(sys.activeCount).toBe(0)
  })

  it('DR-12: テクスチャ有りでは sprite にそのテクスチャが付き、scale は size / tex.width', () => {
    dropletMock.tex = makeSizedTexture(40, 20)
    dropletMock.enabled = true
    try {
      const sys = new SplashDropletSystem(makeRng([0.5]))
      sys.emitDroplets({ x: 0, y: 0, count: 1 })
      const sprite = sys.children[0] as unknown as {
        texture: unknown
        scale: { x: number; y: number }
      }
      expect(sprite.texture).toBe(dropletMock.tex)
      // rng=0.5 で size = 7 + 0.5*8 = 11 ∈ [7, 15)。tex.width=40。
      expect(sprite.scale.x).toBeCloseTo(11 / 40, 10)
      expect(sprite.scale.y).toBeCloseTo(11 / 40, 10)
    } finally {
      dropletMock.enabled = false
    }
  })
})
