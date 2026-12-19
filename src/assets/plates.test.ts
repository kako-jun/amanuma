/**
 * plates の単体テスト (Issue #64)。
 *
 * 写実プレートは装飾レイヤーであり、読み込みに失敗しても
 * ゲームが成立することが仕様。Assets.load が失敗した場合に
 * loadPlates が例外を投げず、全テクスチャ getter が null の
 * ままになる (フォールバック) ことと、ビーカー内側矩形
 * BEAKER_INNER の幾何学的な妥当性を固定する。
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { TITLE_LOGO_ASPECT } from '../scenes/layout'

vi.mock('pixi.js', () => ({
  Assets: {
    load: vi.fn(() => Promise.reject(new Error('load failed'))),
  },
  Texture: {
    from: vi.fn(() => ({ source: { wrapMode: '' } })),
  },
}))

import {
  BASE_GLASS_EDGE_FADE_RATIO,
  BASE_GLASS_MAX_ALPHA,
  BASE_GLASS_RISE_RATIO,
  BEAKER_INNER,
  BEAKER_SILHOUETTE_BOTTOM_V,
  BEAKER_SILHOUETTE_PROFILE,
  beakerSilhouetteAt,
  REFRACTION_BLUR_PX,
  REFRACTION_OFFSET_X_PX,
  REFRACTION_OFFSET_Y_PX,
  WATER_MASK_ALPHA,
  WATER_MASK_EDGE_BLUR_PX,
  baseGlassAlpha,
  baseGlassEdgeFactor,
  baseGlassFactor,
  getBaseGlassTexture,
  getBeakerTexture,
  getCausticsTexture,
  getContactShadowTexture,
  getEnvTexture,
  getFeatherTexture,
  getGameRoomTexture,
  getRefractedGameTexture,
  getWaterRegionMaskTexture,
  loadPlates,
  waterMaskAlphaFactor,
  waterRegionFactor,
} from './plates'

describe('plates', () => {
  it('BEAKER_INNER は 0..1 の範囲で left<right / top<bottom の正の矩形', () => {
    expect(BEAKER_INNER.left).toBeGreaterThanOrEqual(0)
    expect(BEAKER_INNER.top).toBeGreaterThanOrEqual(0)
    expect(BEAKER_INNER.right).toBeLessThanOrEqual(1)
    expect(BEAKER_INNER.bottom).toBeLessThanOrEqual(1)
    expect(BEAKER_INNER.left).toBeLessThan(BEAKER_INNER.right)
    expect(BEAKER_INNER.top).toBeLessThan(BEAKER_INNER.bottom)
  })

  it('G1: BEAKER_INNER の実測リテラル値を固定する (Issue #111)', () => {
    expect(BEAKER_INNER).toEqual({
      left: 0.128,
      top: 0.134,
      right: 0.9,
      bottom: 0.918,
    })
  })

  it('読み込み前は全 getter が null', () => {
    expect(getBeakerTexture()).toBeNull()
    expect(getEnvTexture()).toBeNull()
    expect(getCausticsTexture()).toBeNull()
    expect(getFeatherTexture()).toBeNull()
  })

  it('loadPlates は読み込み失敗でも例外を投げず、全 getter が null のまま (フォールバック固定)', async () => {
    await expect(loadPlates()).resolves.toBeUndefined()
    expect(getBeakerTexture()).toBeNull()
    expect(getEnvTexture()).toBeNull()
    expect(getCausticsTexture()).toBeNull()
    expect(getFeatherTexture()).toBeNull()
  })

  it('loadPlates は 1 点の失敗で他を巻き込まない (アセット単位フォールバック, should#2)', async () => {
    // モジュールレベルのテクスチャ保持を分離するため、モックを差し替えて
    // plates を読み直す。env だけ失敗させ、beaker / caustics は成功させる。
    vi.resetModules()
    const pixi = await import('pixi.js')
    const beakerTex = { source: { wrapMode: '' } }
    const causticsTex = { source: { wrapMode: '' } }
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) => {
      if (String(url).includes('beaker')) return Promise.resolve(beakerTex)
      if (String(url).includes('caustics')) return Promise.resolve(causticsTex)
      return Promise.reject(new Error('env load failed'))
    })
    const fresh = await import('./plates')
    await expect(fresh.loadPlates()).resolves.toBeUndefined()
    // 成功した 2 点は生き、失敗した env だけが null。
    expect(fresh.getBeakerTexture()).toBe(beakerTex)
    expect(fresh.getCausticsTexture()).toBe(causticsTex)
    expect(fresh.getEnvTexture()).toBeNull()
    // コースティクス成功時は wrapMode が repeat に設定される。
    expect(causticsTex.source.wrapMode).toBe('repeat')
  })
})

/**
 * loadOrNull のリトライ + 警告 (Issue #269)。
 *
 * 今回のデグレでは、一過性の取得失敗でプレートが無言で null 化し、
 * ビーカーが表示から消えても原因がどこにも残らなかった。失敗時
 * 1 回リトライすることと、最終失敗時に URL 入りの console.warn を
 * ちょうど 1 回残すことを、loadPlates 経由で固定する。
 */
describe('loadOrNull のリトライと警告 (Issue #269)', () => {
  /**
   * plates を読み直し、beaker の Assets.load 挙動だけを差し替える。
   * beaker 以外のアセットは常時失敗させる (getter の帰属には影響しない)。
   * beaker への呼び出し回数と、最初に渡された URL を返す。
   */
  async function loadWithBeakerBehaviour(
    beakerLoad: (attempt: number) => Promise<unknown>
  ) {
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    let beakerAttempts = 0
    let beakerUrl: string | null = null
    loadMock.mockImplementation((url: string) => {
      const u = String(url)
      if (u.includes('beaker')) {
        beakerAttempts += 1
        beakerUrl ??= u
        return beakerLoad(beakerAttempts)
      }
      return Promise.reject(new Error('load failed'))
    })
    const fresh = await import('./plates')
    await expect(fresh.loadPlates()).resolves.toBeUndefined()
    return {
      fresh,
      attempts: () => beakerAttempts,
      beakerUrl: () => beakerUrl,
    }
  }

  it('T269-B1: 1 回失敗 → リトライ成功ではテクスチャが返り、beaker について warn は呼ばれない', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const beakerTex = { source: { wrapMode: '' } }
      const loaded = await loadWithBeakerBehaviour(attempt =>
        attempt === 1
          ? Promise.reject(new Error('transient 404'))
          : Promise.resolve(beakerTex)
      )
      // ちょうど 2 回試行され、2 回目の成功がそのまま生きる。
      expect(loaded.attempts()).toBe(2)
      expect(loaded.fresh.getBeakerTexture()).toBe(beakerTex)
      // 成功したアセットについては最終失敗の warn を残さない。
      const beakerWarns = warnSpy.mock.calls.filter(call =>
        String(call[0]).includes('beaker')
      )
      expect(beakerWarns).toHaveLength(0)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('T269-B2: 2 回失敗では null が返り、URL を含む console.warn がちょうど 1 回呼ばれる', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const loaded = await loadWithBeakerBehaviour(() =>
        Promise.reject(new Error('persistent 404'))
      )
      // 初回 + リトライ 1 回の計 2 回で打ち切り、それ以上は試行しない。
      expect(loaded.attempts()).toBe(2)
      expect(loaded.fresh.getBeakerTexture()).toBeNull()
      // 最終失敗の warn は beaker についてちょうど 1 回で、実際に
      // Assets.load へ渡された URL をそのまま含む。
      const beakerWarns = warnSpy.mock.calls.filter(call =>
        String(call[0]).includes('beaker')
      )
      expect(beakerWarns).toHaveLength(1)
      expect(beakerWarns[0][0]).toBe(
        `[plates] failed to load texture after retry: ${loaded.beakerUrl()}`
      )
      expect(String(beakerWarns[0][0])).toContain(loaded.beakerUrl())
    } finally {
      warnSpy.mockRestore()
    }
  })
})

/**
 * 水域の透け (Issue #77) のテスト。テスト設計の観点番号 (#1〜#38) と
 * 対応付けてある。
 *
 * 欠番の理由: #28 は既存テストで回帰確認する観点のため新規テストなし、
 * #35 はレビュー段階の観察事項として分離 (getImageData 例外の件は
 * レビュー指摘 S1 として #38 で別途対応済み)、#36 は既存全スイート
 * 合格の維持そのもの。
 *
 * 前提数値: マスク寸法 256×512 (非 export)、blurU = 8/256 = 0.03125、
 * blurV = 8/512 = 0.015625。係数式は inside = min(4 辺の正規化距離)、
 * t = clamp(inside + 0.5, 0, 1)、smoothstep s = t²(3−2t)、
 * 戻り値 1 − 0.15・s。深部は 0.85、帯の外端以遠は 1.0、縁上は 0.925。
 * 片辺ケースは他辺の影響を受けないよう u=0.514 / v=0.526 を中心固定する。
 */
describe('waterMaskAlphaFactor (Issue #77)', () => {
  it('#1 水域の中心では 0.85 (WATER_MASK_ALPHA) に下がる', () => {
    expect(waterMaskAlphaFactor(0.514, 0.526)).toBe(0.85)
  })

  it('#2 水域から十分外側では 1.0 のまま', () => {
    expect(waterMaskAlphaFactor(0, 0)).toBe(1)
    expect(waterMaskAlphaFactor(1, 1)).toBe(1)
  })

  it('#3 左辺の中点 (縁上ちょうど) では 0.925', () => {
    expect(waterMaskAlphaFactor(BEAKER_INNER.left, 0.526)).toBe(0.925)
  })

  it('#4 右辺の中点 (縁上ちょうど) では 0.925', () => {
    expect(waterMaskAlphaFactor(BEAKER_INNER.right, 0.526)).toBe(0.925)
  })

  it('#5 上辺の中点 (縁上ちょうど) では 0.925', () => {
    expect(waterMaskAlphaFactor(0.514, BEAKER_INNER.top)).toBe(0.925)
  })

  it('#6 下辺の中点 (縁上ちょうど) では 0.925', () => {
    expect(waterMaskAlphaFactor(0.514, BEAKER_INNER.bottom)).toBe(0.925)
  })

  it('#7-#8 境界A: 左辺の縁を中心に ±1px で滑らかに遷移する', () => {
    // 縁−1px (帯の外寄り)
    expect(waterMaskAlphaFactor(0.12409375, 0.526)).toBeCloseTo(0.95254, 4)
    // 縁ちょうど
    expect(waterMaskAlphaFactor(0.128, 0.526)).toBe(0.925)
    // 縁+1px (帯の内寄り)
    expect(waterMaskAlphaFactor(0.13190625, 0.526)).toBeCloseTo(0.89746, 4)
  })

  it('#9-#10 境界B: 左辺の帯内端ちょうどで 0.85 に到達し、内側はクランプされる', () => {
    // 内端−1px ではまだ 0.85 に届かない
    expect(waterMaskAlphaFactor(0.13971875, 0.526)).toBeCloseTo(0.85645, 4)
    expect(waterMaskAlphaFactor(0.13971875, 0.526)).not.toBe(0.85)
    // 内端ちょうど (左辺 +4px)
    expect(waterMaskAlphaFactor(0.143625, 0.526)).toBe(0.85)
    // 内端+1px はクランプで 0.85 のまま
    expect(waterMaskAlphaFactor(0.14753125, 0.526)).toBe(0.85)
  })

  it('#11-#12 境界C: 左辺の帯外端ちょうどで 1.0 に復帰し、外側はクランプされる', () => {
    // 外端−1px (さらに外側) はクランプで 1.0
    expect(waterMaskAlphaFactor(0.10846875, 0.526)).toBe(1)
    // 外端ちょうど (左辺 −4px)
    expect(waterMaskAlphaFactor(0.112375, 0.526)).toBe(1)
    // 外端+1px では 1.0 から下がり始める
    expect(waterMaskAlphaFactor(0.11628125, 0.526)).toBeCloseTo(0.99355, 4)
    expect(waterMaskAlphaFactor(0.11628125, 0.526)).not.toBe(1)
  })

  it('#13 上辺の縁+1px は左辺の縁+1px と同値 (blurV が blurU の半分であることの検出)', () => {
    // 上下辺は ±1px が v = top ± n/512。幅/高さを取り違えると値がずれる。
    const fromTop = waterMaskAlphaFactor(0.514, BEAKER_INNER.top + 1 / 512)
    expect(fromTop).toBeCloseTo(0.89746, 4)
    expect(fromTop).toBeCloseTo(waterMaskAlphaFactor(0.13190625, 0.526), 10)
  })

  it('#14 上辺の帯内端は v = top + 4/512 の位置で 0.85 に到達する', () => {
    expect(waterMaskAlphaFactor(0.514, BEAKER_INNER.top + 3 / 512)).toBeCloseTo(
      0.85645,
      4
    )
    expect(waterMaskAlphaFactor(0.514, BEAKER_INNER.top + 4 / 512)).toBe(0.85)
  })

  it('#15 D7: 3辺が深部でも残り1辺が十分外側なら 1.0 (min が支配する)', () => {
    expect(waterMaskAlphaFactor(0.05, 0.526)).toBe(1)
  })

  it('#16 D8: 左上角ちょうどでは 0.925 (平均/積ではなく min の実装であること)', () => {
    expect(waterMaskAlphaFactor(BEAKER_INNER.left, BEAKER_INNER.top)).toBe(
      0.925
    )
  })

  it('#17 D9: 左辺が帯内端でも上辺が縁上なら 0.925', () => {
    expect(waterMaskAlphaFactor(0.143625, BEAKER_INNER.top)).toBe(0.925)
  })

  it('#18 D10: 角の内側対角 (左+4px, 上+4px) では 0.85', () => {
    expect(waterMaskAlphaFactor(0.143625, BEAKER_INNER.top + 4 / 512)).toBe(
      0.85
    )
  })

  it('#19 D11: 角の外側対角 (左−4px, 上−4px) では 1.0', () => {
    expect(waterMaskAlphaFactor(0.112375, BEAKER_INNER.top - 4 / 512)).toBe(1)
  })

  it('#20 D12・D13: 左辺の帯の中間点 (−0.25 / +0.25) の smoothstep 値', () => {
    // inside = −0.25 → t=0.25, s≈0.15625
    expect(waterMaskAlphaFactor(0.1201875, 0.526)).toBeCloseTo(0.9764, 3)
    // inside = +0.25 → t=0.75, s≈0.84375
    expect(waterMaskAlphaFactor(0.1358125, 0.526)).toBeCloseTo(0.8736, 3)
  })

  it('#21 帯を横切る直線上で単調非増加 (外端→内端)', () => {
    let prev = Number.POSITIVE_INFINITY
    for (let k = 0; k <= 16; k++) {
      // 左辺の帯: 外端 u=0.112375 (inside=−0.5) から内端 u=0.143625 (+0.5) へ
      const value = waterMaskAlphaFactor(0.112375 + k * (0.03125 / 16), 0.526)
      expect(value).toBeLessThanOrEqual(prev)
      prev = value
    }
    expect(prev).toBe(0.85)
  })

  it('#22 戻り値は [0,1]² の全域で [0.85, 1.0] の範囲内', () => {
    for (let i = 0; i <= 100; i++) {
      for (let j = 0; j <= 100; j++) {
        const value = waterMaskAlphaFactor(i / 100, j / 100)
        expect(value).toBeGreaterThanOrEqual(0.85)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  it('#23 純粋関数: 同じ入力では常に同じ値を返し、他の呼び出しに影響されない', () => {
    const first = waterMaskAlphaFactor(0.13190625, 0.526)
    waterMaskAlphaFactor(0.514, 0.526)
    waterMaskAlphaFactor(0, 0)
    expect(waterMaskAlphaFactor(0.13190625, 0.526)).toBe(first)
    expect(waterMaskAlphaFactor(0.13190625, 0.526)).toBe(first)
  })

  it('#24 WATER_MASK_ALPHA は 0.85 に固定され、0 と 1 の間にある', () => {
    expect(WATER_MASK_ALPHA).toBe(0.85)
    expect(WATER_MASK_ALPHA).toBeGreaterThan(0)
    expect(WATER_MASK_ALPHA).toBeLessThan(1)
  })

  it('#25 WATER_MASK_EDGE_BLUR_PX は 8 に固定され、正の値である', () => {
    expect(WATER_MASK_EDGE_BLUR_PX).toBe(8)
    expect(WATER_MASK_EDGE_BLUR_PX).toBeGreaterThan(0)
  })

  it('#26 NaN 入力では NaN が伝播する (現行挙動の固定)', () => {
    // 入力はマスク生成ループが作る有限の画素中心 UV のみが実経路であり、
    // NaN は契約外入力。ガードは追加せず、伝播する現行挙動を固定する。
    expect(waterMaskAlphaFactor(Number.NaN, 0.526)).toBeNaN()
    expect(waterMaskAlphaFactor(0.514, Number.NaN)).toBeNaN()
  })

  it('#27 UV 域外の入力でも例外なく 1.0 を返す', () => {
    expect(waterMaskAlphaFactor(-0.5, 0.526)).toBe(1)
    expect(waterMaskAlphaFactor(1.5, 0.526)).toBe(1)
    expect(waterMaskAlphaFactor(0.514, -0.5)).toBe(1)
    expect(waterMaskAlphaFactor(0.514, 1.5)).toBe(1)
    expect(waterMaskAlphaFactor(-0.5, -0.5)).toBe(1)
    expect(waterMaskAlphaFactor(1.5, 1.5)).toBe(1)
  })
})

/**
 * フェザーマスク生成経路 (createFeatherTexture) のテスト (#29〜#34, #37, #38)。
 *
 * テスト環境は node のため document が無い。テスト内で完結する最小の
 * Canvas 2D スタブを globalThis.document に差し込み、loadPlates 経由で
 * 生成された canvas / ImageData を捕捉する (外部依存は足さない)。
 */
describe('createFeatherTexture (Canvas スタブ, Issue #77)', () => {
  const MASK_WIDTH = 256

  interface FakeImage {
    data: Uint8ClampedArray
    width: number
    height: number
  }

  interface CanvasStub {
    canvas: { width: number; height: number }
    gradients: [number, number, number, number][]
    putImages: FakeImage[]
    getImageDataArgs: [number, number, number, number][]
  }

  const pixelIndex = (x: number, y: number) => (y * MASK_WIDTH + x) * 4

  const setPixel = (
    data: Uint8ClampedArray,
    x: number,
    y: number,
    rgba: [number, number, number, number]
  ) => {
    const i = pixelIndex(x, y)
    data[i] = rgba[0]
    data[i + 1] = rgba[1]
    data[i + 2] = rgba[2]
    data[i + 3] = rgba[3]
  }

  /** createFeatherTexture 内で例外を投げさせる箇所 (#38 のケース分け)。 */
  type ThrowPoint =
    | 'getImageData'
    | 'putImageData'
    | 'createElement'
    | 'textureFrom'

  /**
   * Canvas スタブを差し込んで loadPlates を実行し、putImageData に
   * 渡された最終 ImageData を返す。preset で getImageData が返す
   * 初期画素 (外周フェザー適用後の想定) を用意できる。
   * options.throwAt を指定すると、その箇所が例外を投げる。
   */
  async function loadWithCanvasStub(
    preset?: (data: Uint8ClampedArray) => void,
    options?: { throwAt?: ThrowPoint }
  ): Promise<CanvasStub & { texture: unknown }> {
    const stub: CanvasStub = {
      canvas: { width: 0, height: 0 },
      gradients: [],
      putImages: [],
      getImageDataArgs: [],
    }
    const ctx = {
      fillStyle: '',
      globalCompositeOperation: '',
      fillRect: () => undefined,
      createLinearGradient: (
        x0: number,
        y0: number,
        x1: number,
        y1: number
      ) => {
        stub.gradients.push([x0, y0, x1, y1])
        return { addColorStop: () => undefined }
      },
      getImageData: (x: number, y: number, w: number, h: number): FakeImage => {
        if (options?.throwAt === 'getImageData') {
          throw new Error('getImageData failed')
        }
        stub.getImageDataArgs.push([x, y, w, h])
        const data = new Uint8ClampedArray(w * h * 4)
        // 既定は全面不透明 (alpha 255)。preset があれば上書きする。
        for (let i = 3; i < data.length; i += 4) data[i] = 255
        preset?.(data)
        return { data, width: w, height: h }
      },
      putImageData: (image: FakeImage) => {
        if (options?.throwAt === 'putImageData') {
          throw new Error('putImageData failed')
        }
        stub.putImages.push(image)
      },
    }
    const canvasWithContext = {
      get width() {
        return stub.canvas.width
      },
      set width(value: number) {
        stub.canvas.width = value
      },
      get height() {
        return stub.canvas.height
      },
      set height(value: number) {
        stub.canvas.height = value
      },
      getContext: () => ctx,
    }
    const globalRef = globalThis as { document?: unknown }
    globalRef.document = {
      createElement: (tag: string) => {
        if (options?.throwAt === 'createElement') {
          throw new Error('createElement failed')
        }
        if (tag !== 'canvas') throw new Error(`unexpected element: ${tag}`)
        return canvasWithContext
      },
    }
    try {
      vi.resetModules()
      if (options?.throwAt === 'textureFrom') {
        // Texture.from のモックを例外を投げる実装に差し替える
        // (should#2 と同じく、plates を読み直す前に差し替える)。
        const pixi = await import('pixi.js')
        const fromMock = pixi.Texture.from as unknown as ReturnType<
          typeof vi.fn
        >
        fromMock.mockImplementation(() => {
          throw new Error('Texture.from failed')
        })
      }
      const fresh = await import('./plates')
      await fresh.loadPlates()
      return { ...stub, texture: fresh.getFeatherTexture() }
    } finally {
      delete globalRef.document
    }
  }

  it('#29 マスク canvas は 256×512 で生成される', async () => {
    const stub = await loadWithCanvasStub()
    expect(stub.texture).not.toBeNull()
    expect(stub.canvas.width).toBe(256)
    expect(stub.canvas.height).toBe(512)
    expect(stub.getImageDataArgs).toEqual([[0, 0, 256, 512]])
  })

  it('#30 フェザーで下がった alpha に係数が乗算される (128 × 0.85 → 109)', async () => {
    const stub = await loadWithCanvasStub(data => {
      setPixel(data, 131, 269, [0, 0, 0, 128])
    })
    const image = stub.putImages[0]
    // (131, 269) は画素中心が水域深部にあり係数 0.85。
    expect(image.data[pixelIndex(131, 269) + 3]).toBe(109)
  })

  it('#31 alpha は四捨五入される (255 → 深部 217)', async () => {
    const stub = await loadWithCanvasStub()
    const image = stub.putImages[0]
    // 深部: 255 × 0.85 = 216.75 → 217
    expect(image.data[pixelIndex(131, 269) + 3]).toBe(217)
    // 縁の最寄り画素: 画素中心が矩形の縁上にちょうど乗る画素は存在しない
    // (縁は画素中心の格子と一致しない) ため、理論値 255 × 0.925 → 236 は
    // 生成経路では現れない。最寄りの上辺画素 (131, 68) の係数は
    // ≈0.92804 で 255 × 0.92804 ≈ 236.65 → 237 が実際の現行挙動。
    expect(image.data[pixelIndex(131, 68) + 3]).toBe(237)
  })

  it('#32 変更されるのは alpha のみで RGB は不変', async () => {
    const stub = await loadWithCanvasStub(data => {
      setPixel(data, 131, 269, [12, 34, 56, 255])
    })
    const image = stub.putImages[0]
    const i = pixelIndex(131, 269)
    expect(image.data[i]).toBe(12)
    expect(image.data[i + 1]).toBe(34)
    expect(image.data[i + 2]).toBe(56)
    expect(image.data[i + 3]).toBe(217)
  })

  it('#33 係数 1.0 の画素 (水域の外) はそのまま保存される', async () => {
    const stub = await loadWithCanvasStub(data => {
      setPixel(data, 0, 0, [200, 150, 100, 77])
    })
    const image = stub.putImages[0]
    const i = pixelIndex(0, 0)
    expect(image.data[i]).toBe(200)
    expect(image.data[i + 1]).toBe(150)
    expect(image.data[i + 2]).toBe(100)
    expect(image.data[i + 3]).toBe(77)
  })

  it('#34 画素中心 (x+0.5) でサンプリングされる', async () => {
    const stub = await loadWithCanvasStub()
    const image = stub.putImages[0]
    // (32, 269): 中心サンプリングの係数 ≈0.93253 → 238。
    // 角 (x/width) サンプリングだと係数 ≈0.94633 → 241 になるため、
    // 238 であることが中心サンプリングの固定になる。
    expect(image.data[pixelIndex(32, 269) + 3]).toBe(238)
  })

  it('#37 外周フェザーは各辺とも寸法の 12% (fadeX=256×0.12, fadeY=512×0.12)', async () => {
    const stub = await loadWithCanvasStub()
    const expected: [number, number, number, number][] = [
      [0, 0, 256 * 0.12, 0], // 左
      [256, 0, 256 - 256 * 0.12, 0], // 右
      [0, 0, 0, 512 * 0.12], // 上
      [0, 512, 0, 512 - 512 * 0.12], // 下
    ]
    expect(stub.gradients).toHaveLength(4)
    stub.gradients.forEach((actual, edgeIndex) => {
      actual.forEach((value, i) => {
        expect(value).toBeCloseTo(expected[edgeIndex][i], 10)
      })
    })
  })

  // #38: createFeatherTexture 全体が try/catch で囲まれているため、
  // どの箇所で例外が起きても装飾機能の失敗が loadPlates → 起動経路まで
  // 伝播しない (レビュー指摘 S1)。try/catch の範囲を狭めるリファクタを
  // 検出できるよう、throw 箇所ごとにケースを分けて固定する。
  // loadWithCanvasStub が loadPlates を await するため、reject すれば
  // この時点でテストが失敗する。
  it.each([
    { throwAt: 'getImageData', label: 'getImageData' },
    { throwAt: 'putImageData', label: 'putImageData' },
    { throwAt: 'createElement', label: 'document.createElement (canvas 生成)' },
    { throwAt: 'textureFrom', label: 'Texture.from' },
  ] as const)(
    '#38 $label が例外を投げても loadPlates は reject せず、フェザーは null になる',
    async ({ throwAt }) => {
      const stub = await loadWithCanvasStub(undefined, { throwAt })
      expect(stub.texture).toBeNull()
    }
  )

  it('#38 getImageData が例外を投げた場合は putImageData まで到達しない', async () => {
    const stub = await loadWithCanvasStub(undefined, {
      throwAt: 'getImageData',
    })
    expect(stub.texture).toBeNull()
    expect(stub.putImages).toHaveLength(0)
  })
})

/**
 * ガラスの物理的な実在感 (Issue #79) のテスト。テスト設計の観点番号
 * (P79-*) と対応付けてある。
 *
 * 前提数値: BEAKER_INNER = {left .128, top .134, right .900, bottom .918}、
 * マスク 256×512、blurU = 8/256 = 0.03125、blurV = 8/512 = 0.015625、
 * 底ガラス帯開始 v0 = 0.918 − 0.035 = 0.883、帯幅 1 − v0 = 0.117。
 * waterRegionFactor は waterMaskAlphaFactor の係数 s そのもの
 * (戻り値 = s、waterMask 側は 1 − 0.15・s)。
 */
describe('waterRegionFactor (Issue #79)', () => {
  it('P79-01: 水域の中心 (0.514, 0.526) では 1', () => {
    expect(waterRegionFactor(0.514, 0.526)).toBe(1)
  })

  it('P79-02: 水域から十分外側 (0,0) / (1,1) では 0', () => {
    expect(waterRegionFactor(0, 0)).toBe(0)
    expect(waterRegionFactor(1, 1)).toBe(0)
  })

  it('P79-03: 恒等式 waterMaskAlphaFactor === 1 − 0.15 × waterRegionFactor が格子全域で成立する', () => {
    for (let i = 0; i <= 20; i++) {
      for (let j = 0; j <= 20; j++) {
        const u = i / 20
        const v = j / 20
        expect(waterMaskAlphaFactor(u, v)).toBeCloseTo(
          1 - (1 - WATER_MASK_ALPHA) * waterRegionFactor(u, v),
          12
        )
      }
    }
  })

  it('P79-04〜06: 左辺の縁3点 (縁−1px / 縁 / 縁+1px, 1px = 1/256)', () => {
    expect(waterRegionFactor(0.12409375, 0.526)).toBeCloseTo(0.31640625, 10)
    expect(waterRegionFactor(0.128, 0.526)).toBe(0.5)
    expect(waterRegionFactor(0.13190625, 0.526)).toBeCloseTo(0.68359375, 10)
  })

  it('P79-07: 左辺の帯内端3点 (内端−1px / 内端 / 内端+1px はクランプで 1)', () => {
    expect(waterRegionFactor(0.13971875, 0.526)).toBeCloseTo(0.95703125, 10)
    expect(waterRegionFactor(0.143625, 0.526)).toBe(1)
    expect(waterRegionFactor(0.14753125, 0.526)).toBe(1)
  })

  it('P79-08: 左辺の帯外端3点 (外端−1px はクランプで 0 / 外端 / 外端+1px)', () => {
    expect(waterRegionFactor(0.10846875, 0.526)).toBe(0)
    expect(waterRegionFactor(0.112375, 0.526)).toBe(0)
    expect(waterRegionFactor(0.11628125, 0.526)).toBeCloseTo(0.04296875, 10)
  })

  it('P79-09: 上辺 +1/512 の値が左辺 +1/256 と一致する (blurV が blurU の半分であることの検出)', () => {
    const fromTop = waterRegionFactor(0.514, BEAKER_INNER.top + 1 / 512)
    expect(fromTop).toBeCloseTo(0.68359375, 10)
    expect(fromTop).toBeCloseTo(waterRegionFactor(0.13190625, 0.526), 10)
  })

  it('P79-10: 角の min 支配 — 左上角ちょうどは 0.5、角の内側対角は 1、外側対角は 0', () => {
    expect(waterRegionFactor(BEAKER_INNER.left, BEAKER_INNER.top)).toBe(0.5)
    expect(waterRegionFactor(0.143625, BEAKER_INNER.top + 4 / 512)).toBe(1)
    expect(waterRegionFactor(0.112375, BEAKER_INNER.top - 4 / 512)).toBe(0)
  })

  it('P79-11: 帯を横切る直線上で単調非減少 (外端→内端)', () => {
    let prev = Number.NEGATIVE_INFINITY
    for (let k = 0; k <= 16; k++) {
      const value = waterRegionFactor(0.112375 + k * (0.03125 / 16), 0.526)
      expect(value).toBeGreaterThanOrEqual(prev)
      prev = value
    }
    expect(prev).toBe(1)
  })

  it('P79-12: 戻り値域は [0,1]² 全域で [0,1]', () => {
    for (let i = 0; i <= 50; i++) {
      for (let j = 0; j <= 50; j++) {
        const value = waterRegionFactor(i / 50, j / 50)
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  it('P79-13: 純粋性 — 同一入力では常に同一値を返し、他の呼び出しに影響されない', () => {
    const first = waterRegionFactor(0.13190625, 0.526)
    waterRegionFactor(0.514, 0.526)
    waterRegionFactor(0, 0)
    expect(waterRegionFactor(0.13190625, 0.526)).toBe(first)
    expect(waterRegionFactor(0.13190625, 0.526)).toBe(first)
  })

  it('P79-14: NaN は NaN として伝播する (現行挙動の固定)', () => {
    expect(waterRegionFactor(Number.NaN, 0.526)).toBeNaN()
    expect(waterRegionFactor(0.514, Number.NaN)).toBeNaN()
  })

  it('P79-15: UV 域外 (−0.5 / 1.5) でも例外なく 0', () => {
    expect(waterRegionFactor(-0.5, 0.526)).toBe(0)
    expect(waterRegionFactor(1.5, 0.526)).toBe(0)
    expect(waterRegionFactor(0.514, -0.5)).toBe(0)
    expect(waterRegionFactor(0.514, 1.5)).toBe(0)
  })

  it('P79-16: 定数固定 REFRACTION_BLUR_PX=6 / OFFSET_X=+3 / OFFSET_Y=+2 (符号含む)', () => {
    expect(REFRACTION_BLUR_PX).toBe(6)
    expect(REFRACTION_OFFSET_X_PX).toBe(3)
    expect(REFRACTION_OFFSET_Y_PX).toBe(2)
  })
})

describe('baseGlassFactor (Issue #79)', () => {
  const V0 = 0.883 // BEAKER_INNER.bottom (0.918) − BASE_GLASS_RISE_RATIO (0.035)

  it('P79-17: 下側閾値3点 — v=0.882/0.883 は 0、v=0.884 は ≈0.000218 で 0 より大', () => {
    expect(baseGlassFactor(0.882)).toBe(0)
    expect(baseGlassFactor(V0)).toBe(0)
    const just = baseGlassFactor(0.884)
    expect(just).toBeCloseTo(0.000218, 5)
    expect(just).toBeGreaterThan(0)
  })

  it('P79-18: 上側閾値3点 — v=0.999 は ≈0.999782 で 1 未満、v=1/1.001 は 1 (クランプ)', () => {
    const just = baseGlassFactor(0.999)
    expect(just).toBeCloseTo(0.999782, 5)
    expect(just).toBeLessThan(1)
    expect(baseGlassFactor(1)).toBe(1)
    expect(baseGlassFactor(1.001)).toBe(1)
  })

  it('P79-19: 中点 v=0.9415 は 0.5、1/4 点 (t=0.25/0.75) は 0.15625 / 0.84375', () => {
    expect(baseGlassFactor(0.9415)).toBeCloseTo(0.5, 10)
    expect(baseGlassFactor(V0 + 0.25 * 0.117)).toBeCloseTo(0.15625, 10)
    expect(baseGlassFactor(V0 + 0.75 * 0.117)).toBeCloseTo(0.84375, 10)
  })

  it('P79-20: 範囲外クランプと単調性 — v=0/−1/−∞ は 0、v=2/+∞ は 1、[v0,1] で単調非減少かつ値域 [0,1]', () => {
    expect(baseGlassFactor(0)).toBe(0)
    expect(baseGlassFactor(-1)).toBe(0)
    expect(baseGlassFactor(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(baseGlassFactor(2)).toBe(1)
    expect(baseGlassFactor(Number.POSITIVE_INFINITY)).toBe(1)
    let prev = Number.NEGATIVE_INFINITY
    for (let k = 0; k <= 117; k++) {
      const value = baseGlassFactor(V0 + (k / 117) * (1 - V0))
      expect(value).toBeGreaterThanOrEqual(prev)
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThanOrEqual(1)
      prev = value
    }
    expect(prev).toBe(1)
  })

  it('P79-21: baseGlassFactor(NaN) は NaN が伝播する (現行挙動の固定)', () => {
    expect(baseGlassFactor(Number.NaN)).toBeNaN()
  })

  it('P79-22: 定数固定 BASE_GLASS_RISE_RATIO=0.035 / MAX_ALPHA=0.65、帯開始 v0 は BEAKER_INNER.bottom − ratio の導出位置', () => {
    expect(BASE_GLASS_RISE_RATIO).toBe(0.035)
    expect(BASE_GLASS_MAX_ALPHA).toBe(0.65)
    const v0 = BEAKER_INNER.bottom - BASE_GLASS_RISE_RATIO
    expect(v0).toBeCloseTo(0.883, 12)
    expect(baseGlassFactor(v0)).toBe(0)
    expect(baseGlassFactor(v0 + 0.001)).toBeGreaterThan(0)
    expect(baseGlassFactor(v0 - 0.001)).toBe(0)
  })
})

describe('baseGlassEdgeFactor / baseGlassAlpha (Issue #79 レビュー S2)', () => {
  it('P79-34: 縁係数 — 中央は 1、左右端と下端で 0、フェード中点は 0.5、角は積で 0.25', () => {
    expect(BASE_GLASS_EDGE_FADE_RATIO).toBe(0.12)
    expect(baseGlassEdgeFactor(0.5, 0.5)).toBe(1)
    expect(baseGlassEdgeFactor(0, 0.5)).toBe(0)
    expect(baseGlassEdgeFactor(1, 0.5)).toBe(0)
    expect(baseGlassEdgeFactor(0.5, 1)).toBe(0)
    expect(baseGlassEdgeFactor(0.06, 0.5)).toBeCloseTo(0.5, 12)
    expect(baseGlassEdgeFactor(0.94, 0.5)).toBeCloseTo(0.5, 12)
    expect(baseGlassEdgeFactor(0.5, 0.94)).toBeCloseTo(0.5, 12)
    // 角では左端と下端の係数が掛け合わさる (フェザーの辺ごと適用と同じ)。
    expect(baseGlassEdgeFactor(0.06, 0.94)).toBeCloseTo(0.25, 12)
  })

  it('P79-35: baseGlassAlpha は縦の濃さ × 縁係数 — 帯中点の中央列 ≈0.1584375、縁と v=1 では 0', () => {
    // v=0.9415: factor 0.5 × 0.65 × 下端係数 (1−0.9415)/0.12 = 0.4875。
    expect(baseGlassAlpha(0.5, 0.9415)).toBeCloseTo(0.5 * 0.65 * 0.4875, 10)
    expect(baseGlassAlpha(0.5, 0.9415)).toBeCloseTo(0.1584375, 10)
    expect(baseGlassAlpha(0, 0.9415)).toBe(0)
    expect(baseGlassAlpha(1, 0.9415)).toBe(0)
    expect(baseGlassAlpha(0.5, 1)).toBe(0)
    // 帯より上では縦係数自体が 0。
    expect(baseGlassAlpha(0.5, 0.5)).toBe(0)
  })
})

/**
 * Issue #79 の生成テクスチャ / アセット単位フォールバック (P79-23〜32)。
 *
 * #29〜#38 と同じ流儀で、テスト内で完結する Canvas 2D スタブを
 * globalThis.document に差し込み、loadPlates / 遅延 getter 経由の生成を
 * 捕捉する。Assets.load と Texture.from はファイル冒頭の pixi モックを
 * テストごとに差し替える (vi.resetModules で plates を読み直す)。
 *
 * 遅延3種 (水域マスク / 接地影 / 底ガラス) は loadPlates に依存しない
 * 現行挙動を仕様として固定する: document 無し環境では null、Canvas が
 * あれば loadPlates 未実行でも生成される。
 */
describe('Issue #79: 生成テクスチャとフォールバック (Canvas スタブ)', () => {
  interface FakeImage {
    data: Uint8ClampedArray
    width: number
    height: number
  }

  interface CanvasRec {
    canvas: { width: number; height: number }
    ctx: { filter: string; fillStyle: unknown }
    fillRectCalls: { style: unknown; args: number[] }[]
    drawImageCalls: unknown[][]
    createImageDataArgs: [number, number][]
    putImages: FakeImage[]
    radialStops: [number, string][]
  }

  interface SetupOptions {
    assets?: {
      beaker?: boolean
      env?: boolean
      caustics?: boolean
      game?: boolean
      gameWide?: boolean
    }
    /** env 成功時に source.resource として渡す画像 (null で resource 無し)。 */
    envResource?: { width: number; height: number } | null
    /**
     * ゲームプレート (縦長) 成功時に source.resource として渡す画像
     * (Issue #111 以降の屈折の生成元)。null で resource 無し、
     * undefined では既定の 300×600。
     */
    gameResource?: { width: number; height: number } | null
    /** ゲームプレート (横長) 版。undefined では既定の 640×480。 */
    gameWideResource?: { width: number; height: number } | null
    featherFail?: boolean
    filterUnsupported?: boolean
    ctxNull?: boolean
    drawImageThrow?: boolean
    textureFromThrow?: boolean
    withDocument?: boolean
  }

  async function setupFreshPlates(options: SetupOptions = {}) {
    const created: CanvasRec[] = []
    const fromCalls: unknown[] = []
    const makeCanvas = () => {
      const rec: CanvasRec = {
        canvas: { width: 0, height: 0 },
        ctx: { filter: '', fillStyle: '' },
        fillRectCalls: [],
        drawImageCalls: [],
        createImageDataArgs: [],
        putImages: [],
        radialStops: [],
      }
      const ctx = {
        get filter() {
          return rec.ctx.filter
        },
        set filter(value: string) {
          rec.ctx.filter = value
        },
        get fillStyle() {
          return rec.ctx.fillStyle
        },
        set fillStyle(value: unknown) {
          rec.ctx.fillStyle = value
        },
        globalCompositeOperation: '',
        save: () => undefined,
        restore: () => undefined,
        translate: () => undefined,
        scale: () => undefined,
        fillRect: (...args: number[]) => {
          rec.fillRectCalls.push({ style: rec.ctx.fillStyle, args })
        },
        drawImage: (...args: unknown[]) => {
          if (options.drawImageThrow) throw new Error('drawImage failed')
          rec.drawImageCalls.push(args)
        },
        createLinearGradient: () => ({ addColorStop: () => undefined }),
        createRadialGradient: () => ({
          addColorStop: (offset: number, color: string) => {
            rec.radialStops.push([offset, color])
          },
        }),
        getImageData: (...args: number[]) => {
          if (options.featherFail) throw new Error('getImageData failed')
          const w = args[2]
          const h = args[3]
          return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
        },
        createImageData: (w: number, h: number) => {
          rec.createImageDataArgs.push([w, h])
          return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }
        },
        putImageData: (image: FakeImage) => {
          rec.putImages.push(image)
        },
      }
      if (options.filterUnsupported) {
        // Canvas 2D filter 未対応環境を再現する: filter プロパティ自体を
        // 持たない ctx にする (読み出すと undefined になる)。
        delete (ctx as { filter?: string }).filter
      }
      const canvas = {
        get width() {
          return rec.canvas.width
        },
        set width(value: number) {
          rec.canvas.width = value
        },
        get height() {
          return rec.canvas.height
        },
        set height(value: number) {
          rec.canvas.height = value
        },
        getContext: () => (options.ctxNull ? null : ctx),
      }
      created.push(rec)
      return canvas
    }
    const globalRef = globalThis as { document?: unknown }
    const installDocument = () => {
      globalRef.document = {
        createElement: (tag: string) => {
          if (tag !== 'canvas') throw new Error(`unexpected element: ${tag}`)
          return makeCanvas()
        },
      }
    }
    if (options.withDocument) installDocument()

    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    const fromMock = pixi.Texture.from as unknown as ReturnType<typeof vi.fn>
    const beakerTex = { source: { wrapMode: '' } }
    const causticsTex = { source: { wrapMode: '' } }
    const envTex = {
      source:
        options.envResource === null || options.envResource === undefined
          ? {}
          : { resource: options.envResource },
    }
    // Issue #111: 屈折の生成元は env ではなくゲームプレート 2 点。
    // ファイル名の部分文字列は 'game-room' ⊂ 'game-room-wide' と
    // 重なるため、横長を先に判定する (帰属の取り違え防止)。
    const gameResource =
      options.gameResource === undefined
        ? { width: 300, height: 600 }
        : options.gameResource
    const gameTex = {
      source: gameResource === null ? {} : { resource: gameResource },
    }
    const gameWideResource =
      options.gameWideResource === undefined
        ? { width: 640, height: 480 }
        : options.gameWideResource
    const gameWideTex = {
      source: gameWideResource === null ? {} : { resource: gameWideResource },
    }
    loadMock.mockImplementation((url: string) => {
      const assets = options.assets ?? {}
      const u = String(url)
      if (u.includes('beaker')) {
        return assets.beaker
          ? Promise.resolve(beakerTex)
          : Promise.reject(new Error('beaker load failed'))
      }
      if (u.includes('caustics')) {
        return assets.caustics
          ? Promise.resolve(causticsTex)
          : Promise.reject(new Error('caustics load failed'))
      }
      if (u.includes('game-room-wide')) {
        return assets.gameWide
          ? Promise.resolve(gameWideTex)
          : Promise.reject(new Error('game-room-wide load failed'))
      }
      if (u.includes('game-room')) {
        return assets.game
          ? Promise.resolve(gameTex)
          : Promise.reject(new Error('game-room load failed'))
      }
      if (u.includes('env-room')) {
        return assets.env
          ? Promise.resolve(envTex)
          : Promise.reject(new Error('env load failed'))
      }
      return Promise.reject(new Error(`unexpected load: ${u}`))
    })
    fromMock.mockImplementation((canvas: unknown) => {
      if (options.textureFromThrow) throw new Error('Texture.from failed')
      fromCalls.push(canvas)
      return { __canvas: canvas, source: { wrapMode: '' } }
    })
    const fresh = await import('./plates')
    return {
      fresh,
      created,
      fromCalls,
      beakerTex,
      causticsTex,
      envTex,
      gameTex,
      gameWideTex,
      installDocument,
      cleanup: () => {
        delete globalRef.document
      },
    }
  }

  it('P79-23: 読み込み前は新規4 getter (屈折 / 水域マスク / 接地影 / 底ガラス) も null', () => {
    // トップレベルモジュールは先行テストで loadPlates (全失敗) 済みだが、
    // 屈折は生成されておらず、遅延3種も document 無し環境では null。
    expect(getRefractedGameTexture('landscape')).toBeNull()
    expect(getRefractedGameTexture('portrait')).toBeNull()
    expect(getRefractedGameTexture('landscape')).toBeNull()
    expect(getGameRoomTexture('portrait')).toBeNull()
    expect(getGameRoomTexture('landscape')).toBeNull()
    expect(getWaterRegionMaskTexture()).toBeNull()
    expect(getContactShadowTexture()).toBeNull()
    expect(getBaseGlassTexture()).toBeNull()
  })

  it('P79-24 (DT-6 行1): beaker/env/caustics 全失敗では全 getter が null で、loadPlates は reject せず console.error も呼ばない', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = await setupFreshPlates({ assets: {} })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getBeakerTexture()).toBeNull()
      expect(s.fresh.getEnvTexture()).toBeNull()
      expect(s.fresh.getCausticsTexture()).toBeNull()
      expect(s.fresh.getFeatherTexture()).toBeNull()
      expect(s.fresh.getGameRoomTexture('portrait')).toBeNull()
      expect(s.fresh.getGameRoomTexture('landscape')).toBeNull()
      expect(s.fresh.getRefractedGameTexture('portrait')).toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      // document 無し環境では遅延3種も null (loadPlates 非依存の現行仕様)。
      expect(s.fresh.getWaterRegionMaskTexture()).toBeNull()
      expect(s.fresh.getContactShadowTexture()).toBeNull()
      expect(s.fresh.getBaseGlassTexture()).toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      s.cleanup()
      errorSpy.mockRestore()
    }
  })

  it('P79-24 (DT-6 行2 改 / T111-F9): env だけ失敗では beaker / caustics は生き、env だけ null で、屈折はゲームプレートから生成される', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = await setupFreshPlates({
      assets: { beaker: true, caustics: true, game: true, gameWide: true },
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getBeakerTexture()).toBe(s.beakerTex)
      expect(s.fresh.getCausticsTexture()).toBe(s.causticsTex)
      expect(s.fresh.getEnvTexture()).toBeNull()
      // Issue #111: 屈折の生成元は env ではないため、env の失敗は
      // どちらの向きの屈折にも影響しない。
      expect(s.fresh.getRefractedGameTexture('portrait')).not.toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).not.toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).not.toBeNull()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      s.cleanup()
      errorSpy.mockRestore()
    }
  })

  it('P79-24 (DT-6 行3 改): beaker / caustics / env が失敗でもゲームプレート (resource 有) があれば屈折は生成される', async () => {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getBeakerTexture()).toBeNull()
      expect(s.fresh.getCausticsTexture()).toBeNull()
      expect(s.fresh.getEnvTexture()).toBeNull()
      expect(s.fresh.getGameRoomTexture('portrait')).toBe(s.gameTex)
      expect(s.fresh.getGameRoomTexture('landscape')).toBe(s.gameWideTex)
      expect(s.fresh.getRefractedGameTexture('portrait')).not.toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).not.toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).not.toBeNull()
    } finally {
      s.cleanup()
    }
  })

  it('P79-24 (DT-6 行4 改): ゲームプレートの resource が無ければ屈折のみ null で、beaker / caustics / env は生きる', async () => {
    const s = await setupFreshPlates({
      assets: {
        beaker: true,
        env: true,
        caustics: true,
        game: true,
        gameWide: true,
      },
      gameResource: null,
      gameWideResource: null,
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getBeakerTexture()).toBe(s.beakerTex)
      expect(s.fresh.getCausticsTexture()).toBe(s.causticsTex)
      expect(s.fresh.getEnvTexture()).toBe(s.envTex)
      expect(s.fresh.getGameRoomTexture('portrait')).toBe(s.gameTex)
      expect(s.fresh.getGameRoomTexture('landscape')).toBe(s.gameWideTex)
      expect(s.fresh.getRefractedGameTexture('portrait')).toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
    } finally {
      s.cleanup()
    }
  })

  it('T111-F9: 屈折の向き別生成は独立 — 片方の resource が無くても他方は生成され、欠けた向きの getter は生成済みの方へフォールバックする', async () => {
    // 縦長だけ resource 有り: 横長 variant は null、縦長は生成される。
    const portraitOnly = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      gameWideResource: null,
      withDocument: true,
    })
    try {
      await portraitOnly.fresh.loadPlates()
      const portraitVariant =
        portraitOnly.fresh.getRefractedGameTexture('portrait')
      expect(portraitVariant).not.toBeNull()
      expect(portraitOnly.fresh.getRefractedGameTexture('landscape')).toBe(
        portraitVariant
      )
      expect(portraitOnly.fresh.getRefractedGameTexture('landscape')).toBe(
        portraitVariant
      )
    } finally {
      portraitOnly.cleanup()
    }

    // 横長だけ resource 有り: 対称に縦長 getter が横長 variant を返す。
    const wideOnly = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      gameResource: null,
      withDocument: true,
    })
    try {
      await wideOnly.fresh.loadPlates()
      const wideVariant = wideOnly.fresh.getRefractedGameTexture('landscape')
      expect(wideVariant).not.toBeNull()
      expect(wideOnly.fresh.getRefractedGameTexture('portrait')).toBe(
        wideVariant
      )
      expect(wideOnly.fresh.getRefractedGameTexture('landscape')).toBe(
        wideVariant
      )
    } finally {
      wideOnly.cleanup()
    }
  })

  it("T111-F8 (旧 P79-25 / DT-4 行7): 屈折は向きごとに自プレートから生成される — canvas は生成元寸法、ctx.filter は 'blur(6px)'、drawImage は variant ごとにちょうど1回", async () => {
    const portraitResource = { width: 300, height: 600 }
    const wideResource = { width: 640, height: 480 }
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      gameResource: portraitResource,
      gameWideResource: wideResource,
      withDocument: true,
    })
    try {
      await s.fresh.loadPlates()
      // 縦長 variant: 縦長プレートの resource (300×600) から。
      const recPortrait = s.created.find(c => c.canvas.width === 300)
      expect(recPortrait).toBeDefined()
      expect(recPortrait!.canvas.height).toBe(600)
      expect(recPortrait!.ctx.filter).toBe('blur(6px)')
      expect(recPortrait!.drawImageCalls).toHaveLength(1)
      expect(recPortrait!.drawImageCalls[0][0]).toBe(portraitResource)
      expect(recPortrait!.drawImageCalls[0].slice(1)).toEqual([0, 0])
      // 横長 variant: 横長プレートの resource (640×480) から。
      const recWide = s.created.find(c => c.canvas.width === 640)
      expect(recWide).toBeDefined()
      expect(recWide!.canvas.height).toBe(480)
      expect(recWide!.ctx.filter).toBe('blur(6px)')
      expect(recWide!.drawImageCalls).toHaveLength(1)
      expect(recWide!.drawImageCalls[0][0]).toBe(wideResource)
      expect(recWide!.drawImageCalls[0].slice(1)).toEqual([0, 0])
      // Texture.from には各 variant の canvas 要素そのものが渡され、
      // getter は向きごとにその variant を返す。
      const portraitCanvas = s.fromCalls.find(
        c => (c as { width: number }).width === 300
      )
      const wideCanvas = s.fromCalls.find(
        c => (c as { width: number }).width === 640
      )
      expect(portraitCanvas).toBeDefined()
      expect(wideCanvas).toBeDefined()
      const portraitVariant = s.fresh.getRefractedGameTexture(
        'portrait'
      ) as unknown as { __canvas: unknown }
      const wideVariant = s.fresh.getRefractedGameTexture(
        'landscape'
      ) as unknown as { __canvas: unknown }
      expect(portraitVariant.__canvas).toBe(portraitCanvas)
      expect(wideVariant.__canvas).toBe(wideCanvas)
      expect(portraitVariant).not.toBe(wideVariant)
      expect(s.fresh.getRefractedGameTexture('landscape')).toBe(wideVariant)
    } finally {
      s.cleanup()
    }
  })

  it('P104-01: caustics だけ失敗では beaker / env は生き、caustics だけ null (アセット単位フォールバック, Issue #104)', async () => {
    const s = await setupFreshPlates({
      assets: { beaker: true, env: true, caustics: false },
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getBeakerTexture()).toBe(s.beakerTex)
      expect(s.fresh.getEnvTexture()).toBe(s.envTex)
      expect(s.fresh.getCausticsTexture()).toBeNull()
    } finally {
      s.cleanup()
    }
  })

  // P79-26 (DT-4 行3・4): featherFail でフェザー側の Texture.from を止め、
  // Texture.from 呼び出し回数を屈折経路だけに帰属させる。
  // Issue #111 以降、resource は生成元のゲームプレート 2 点に渡す
  // (両 variant とも同じ resource 条件で生成可否が決まる)。
  async function refractedForResource(
    resource: { width: number; height: number } | null
  ) {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      gameResource: resource,
      gameWideResource: resource,
      featherFail: true,
      withDocument: true,
    })
    try {
      await s.fresh.loadPlates()
      return {
        refracted: s.fresh.getRefractedGameTexture('landscape'),
        fromCount: s.fromCalls.length,
      }
    } finally {
      s.cleanup()
    }
  }

  it('P79-26 (DT-4 行3): ゲームプレートの resource が無ければ屈折は null で Texture.from は呼ばれない', async () => {
    const r = await refractedForResource(null)
    expect(r.refracted).toBeNull()
    expect(r.fromCount).toBe(0)
  })

  it('P79-26 (DT-4 行4): resource.width = 0 では屈折は null で Texture.from は呼ばれない', async () => {
    const r = await refractedForResource({ width: 0, height: 480 })
    expect(r.refracted).toBeNull()
    expect(r.fromCount).toBe(0)
  })

  it('P79-26 (DT-4 行4): resource.height = 0 では屈折は null で Texture.from は呼ばれない', async () => {
    const r = await refractedForResource({ width: 640, height: 0 })
    expect(r.refracted).toBeNull()
    expect(r.fromCount).toBe(0)
  })

  it('P79-26 (DT-4 行4): resource の負寸法では屈折は null で Texture.from は呼ばれない', async () => {
    const r = await refractedForResource({ width: -10, height: 480 })
    expect(r.refracted).toBeNull()
    expect(r.fromCount).toBe(0)
  })

  it('P79-26 (DT-4 行4): resource が最小寸法 1×1 では屈折が向きごとに生成される (Texture.from は variant ごとに1回 = 計2回)', async () => {
    const r = await refractedForResource({ width: 1, height: 1 })
    expect(r.refracted).not.toBeNull()
    expect(r.fromCount).toBe(2)
  })

  it('P79-27 (DT-4 行5): ctx が取得できない (null) と屈折は null で、loadPlates は reject しない', async () => {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      ctxNull: true,
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      expect(s.fromCalls).toHaveLength(0)
    } finally {
      s.cleanup()
    }
  })

  it('P79-27 (DT-4 行6): drawImage が例外を投げると屈折は null で、loadPlates は reject しない', async () => {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      featherFail: true,
      drawImageThrow: true,
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      expect(s.fromCalls).toHaveLength(0)
    } finally {
      s.cleanup()
    }
  })

  it('P79-27 (DT-4 行6): Texture.from が例外を投げると屈折は null で、loadPlates は reject しない', async () => {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      featherFail: true,
      textureFromThrow: true,
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
    } finally {
      s.cleanup()
    }
  })

  it('P79-33 (レビュー S1): ctx.filter 未対応環境では屈折は null で Texture.from は呼ばれず、loadPlates は reject しない', async () => {
    const s = await setupFreshPlates({
      assets: { game: true, gameWide: true },
      featherFail: true,
      filterUnsupported: true,
      withDocument: true,
    })
    try {
      await expect(s.fresh.loadPlates()).resolves.toBeUndefined()
      // 鮮明な blur なしコピーを屈折として作らない (doc コメント通りの挙動)。
      expect(s.fresh.getRefractedGameTexture('landscape')).toBeNull()
      expect(s.fromCalls).toHaveLength(0)
    } finally {
      s.cleanup()
    }
  })

  it('P79-28: 水域マスク生成 — canvas 256×512、RGB 全画素 255、alpha は画素中心サンプリングで深部=255・隅=0', async () => {
    const s = await setupFreshPlates({ withDocument: true })
    try {
      // loadPlates 未実行でも遅延生成される (loadPlates 非依存の現行仕様)。
      const tex = s.fresh.getWaterRegionMaskTexture()
      expect(tex).not.toBeNull()
      expect(s.created).toHaveLength(1)
      const rec = s.created[0]
      expect(rec.canvas.width).toBe(256)
      expect(rec.canvas.height).toBe(512)
      expect(rec.createImageDataArgs).toEqual([[256, 512]])
      const image = rec.putImages[0]
      expect(image).toBeDefined()
      for (let i = 0; i < image.data.length; i += 4) {
        expect(image.data[i]).toBe(255)
        expect(image.data[i + 1]).toBe(255)
        expect(image.data[i + 2]).toBe(255)
      }
      const alphaAt = (x: number, y: number) =>
        image.data[(y * 256 + x) * 4 + 3]
      expect(alphaAt(128, 256)).toBe(255) // 深部 (画素中心が水域内側)
      expect(alphaAt(0, 0)).toBe(0) // 隅 (水域の十分外側)
    } finally {
      s.cleanup()
    }
  })

  it('P79-29: 遅延 getter のキャッシュ — 2回目で同一インスタンスを返し、Texture.from は1回だけ', async () => {
    const s = await setupFreshPlates({ withDocument: true })
    try {
      const first = s.fresh.getWaterRegionMaskTexture()
      const second = s.fresh.getWaterRegionMaskTexture()
      expect(first).not.toBeNull()
      expect(second).toBe(first)
      expect(s.fromCalls).toHaveLength(1)
    } finally {
      s.cleanup()
    }
  })

  it('P79-30: 遅延 getter の失敗はキャッシュされない — document 無しで null の後、スタブ差し込みで次回生成される', async () => {
    const s = await setupFreshPlates({})
    try {
      expect(s.fresh.getWaterRegionMaskTexture()).toBeNull()
      s.installDocument()
      const tex = s.fresh.getWaterRegionMaskTexture()
      expect(tex).not.toBeNull()
      expect(s.fresh.getWaterRegionMaskTexture()).toBe(tex)
    } finally {
      s.cleanup()
    }
  })

  it('P79-31: 接地影テクスチャ — canvas 256×64、放射グラデーション停止点は紺紫系で純黒を含まない', async () => {
    const s = await setupFreshPlates({ withDocument: true })
    try {
      const tex = s.fresh.getContactShadowTexture()
      expect(tex).not.toBeNull()
      expect(s.created).toHaveLength(1)
      const rec = s.created[0]
      expect(rec.canvas.width).toBe(256)
      expect(rec.canvas.height).toBe(64)
      expect(rec.radialStops).toEqual([
        [0, 'rgba(10,8,28,0.95)'],
        [0.6, 'rgba(10,8,28,0.6)'],
        [1, 'rgba(10,8,28,0)'],
      ])
      for (const [, color] of rec.radialStops) {
        expect(color).not.toContain('rgba(0,0,0')
        expect(color).not.toContain('rgb(0,0,0)')
      }
    } finally {
      s.cleanup()
    }
  })

  // P79-32 は前提が変わったため書き換えた: レビュー S2 対応で底ガラス
  // テクスチャは縦 1×256 の fillRect グラデーションから、左右・下端の
  // 縁フェード (フェザーマスクと同じ 12%) を alpha に焼き込む 2D
  // (256×64) の ImageData 生成に変わった。
  it('P79-32: 底ガラステクスチャ — canvas 256×64、RGB 全画素 (13,16,44)、alpha は baseGlassAlpha の画素中心サンプリングで縁が 0 に落ちる', async () => {
    const s = await setupFreshPlates({ withDocument: true })
    try {
      const tex = s.fresh.getBaseGlassTexture()
      expect(tex).not.toBeNull()
      expect(s.created).toHaveLength(1)
      const rec = s.created[0]
      expect(rec.canvas.width).toBe(256)
      expect(rec.canvas.height).toBe(64)
      expect(rec.createImageDataArgs).toEqual([[256, 64]])
      const image = rec.putImages[0]
      expect(image).toBeDefined()
      for (let i = 0; i < image.data.length; i += 4) {
        expect(image.data[i]).toBe(13)
        expect(image.data[i + 1]).toBe(16)
        expect(image.data[i + 2]).toBe(44)
      }
      const alphaAt = (x: number, y: number) =>
        image.data[(y * 256 + x) * 4 + 3]
      const v0 = BEAKER_INNER.bottom - BASE_GLASS_RISE_RATIO
      // 全画素が純粋関数 baseGlassAlpha の画素中心サンプリングと一致する。
      for (let y = 0; y < 64; y++) {
        const v = v0 + ((y + 0.5) / 64) * (1 - v0)
        for (let x = 0; x < 256; x++) {
          const u = (x + 0.5) / 256
          expect(alphaAt(x, y)).toBe(Math.round(255 * baseGlassAlpha(u, v)))
        }
      }
      // 縁フェードの固定値: 最上行 (帯開始直後) と最下行 (下端フェードで
      // ほぼ 0)、左右端の列は中央列より薄い。
      expect(alphaAt(128, 0)).toBe(0)
      expect(alphaAt(128, 63)).toBeLessThanOrEqual(1)
      expect(alphaAt(128, 32)).toBeGreaterThan(0)
      expect(alphaAt(0, 32)).toBeLessThan(alphaAt(128, 32))
      expect(alphaAt(255, 32)).toBeLessThan(alphaAt(128, 32))
    } finally {
      s.cleanup()
    }
  })

  it('P205-02: 底ガラステクスチャの絶対 alpha バイト — 中央列・帯中間の画素 (128, 32) はリテラル 0.65 から計算した 41', async () => {
    const s = await setupFreshPlates({ withDocument: true })
    try {
      const tex = s.fresh.getBaseGlassTexture()
      expect(tex).not.toBeNull()
      const rec = s.created[0]
      const image = rec.putImages[0]
      expect(image).toBeDefined()
      const alphaAt = (x: number, y: number) =>
        image.data[(y * 256 + x) * 4 + 3]
      // 期待バイトは imported baseGlassAlpha から導出せず、リテラルで計算する
      // (MAX_ALPHA が退行しても baseGlassAlpha が自己整合なままでは検出できないため)。
      // 画素 (128, 32) の中心サンプリング (テクスチャ 256×64、帯 [v0, 1]):
      //   u = (128 + 0.5) / 256 = 0.501953125
      //   v = 0.883 + ((32 + 0.5) / 64) × (1 − 0.883) = 0.9424140625
      //   t = (v − 0.883) / 0.117 = 0.5078125
      //   factor(v) = t²(3 − 2t) ≈ 0.511718
      //   edgeFactor(u, v): 左右は 1 (u / 0.12 > 1 かつ (1 − u) / 0.12 > 1)、
      //     下端は (1 − v) / 0.12 = 0.0575859375 / 0.12 ≈ 0.479883
      //   byte = round(255 × 0.511718 × 0.65 × 0.479883)
      //        = round(40.7023…) = 41
      expect(alphaAt(128, 32)).toBe(41)
    } finally {
      s.cleanup()
    }
  })
})

/**
 * ビーカー外形シルエット (Issue #92) のテスト。テスト設計の観点番号
 * (A1〜A11) と対応付けてある。
 *
 * プロファイル節点: v=0 / 0.92 は本体平坦部 {0.083, 0.915}、0.93 は
 * {0.12, 0.88}、0.94 は {0.14, 0.855}、0.95 / 0.965 は底平坦部
 * {0.19, 0.81}。節点間は線形補間、[0, 0.965] の外は null。
 */
describe('beakerSilhouetteAt / BEAKER_SILHOUETTE_PROFILE (Issue #92)', () => {
  function expectSilhouette(v: number, left: number, right: number): void {
    const s = beakerSilhouetteAt(v)
    expect(s).not.toBeNull()
    expect(s!.left).toBeCloseTo(left, 9)
    expect(s!.right).toBeCloseTo(right, 9)
  }

  it('A1: 本体平坦部 (v=0.5) では節点値 {0.083, 0.915} のまま', () => {
    expectSilhouette(0.5, 0.083, 0.915)
  })

  it('A2: 補間中点 v=0.925 / 0.935 / 0.945 は隣接節点の線形補間値', () => {
    // 0.92〜0.93 の中点: {0.083+0.037/2, 0.915−0.035/2}
    expectSilhouette(0.925, 0.1015, 0.8975)
    // 0.93〜0.94 の中点: {0.12+0.02/2, 0.88−0.025/2}
    expectSilhouette(0.935, 0.13, 0.8675)
    // 0.94〜0.95 の中点: {0.14+0.05/2, 0.855−0.045/2}
    expectSilhouette(0.945, 0.165, 0.8325)
  })

  it('A3: 底平坦部 (v=0.9575) では節点値 {0.19, 0.81} のまま一定', () => {
    expectSilhouette(0.9575, 0.19, 0.81)
  })

  it('A4: 境界 v=0 — 直前 (−0.001) は null、0 と直後 (0.001) は平坦部の値', () => {
    expect(beakerSilhouetteAt(-0.001)).toBeNull()
    expectSilhouette(0, 0.083, 0.915)
    expectSilhouette(0.001, 0.083, 0.915)
  })

  it('A5: 境界 v=0.92 — 直前 (0.919) と 0.92 は平坦部、直後 (0.921) は補間が始まる', () => {
    expectSilhouette(0.919, 0.083, 0.915)
    expectSilhouette(0.92, 0.083, 0.915)
    // 0.92〜0.93 区間の t=0.1: {0.083+0.037×0.1, 0.915−0.035×0.1}
    expectSilhouette(0.921, 0.0867, 0.9115)
  })

  it('A6: 境界 v=0.93 — 直前 (0.929) は補間値、0.93 は節点値、直後 (0.931) は次区間の補間値', () => {
    // 0.92〜0.93 区間の t=0.9
    expectSilhouette(0.929, 0.1163, 0.8835)
    expectSilhouette(0.93, 0.12, 0.88)
    // 0.93〜0.94 区間の t=0.1: {0.12+0.02×0.1, 0.88−0.025×0.1}
    expectSilhouette(0.931, 0.122, 0.8775)
  })

  it('A7: 境界 v=0.95 — 直前 (0.949) は補間値、0.95 と直後 (0.951) は底平坦部の値', () => {
    // 0.94〜0.95 区間の t=0.9: {0.14+0.05×0.9, 0.855−0.045×0.9}
    expectSilhouette(0.949, 0.185, 0.8145)
    expectSilhouette(0.95, 0.19, 0.81)
    expectSilhouette(0.951, 0.19, 0.81)
  })

  it('A8: 境界 v=0.965 (= BOTTOM_V) — 直前 (0.964) と 0.965 は底平坦部、直後 (0.966) は null', () => {
    expectSilhouette(0.964, 0.19, 0.81)
    expectSilhouette(0.965, 0.19, 0.81)
    expect(beakerSilhouetteAt(0.966)).toBeNull()
  })

  it('A9: v=NaN / +Infinity / −Infinity では例外なく null', () => {
    expect(() => beakerSilhouetteAt(Number.NaN)).not.toThrow()
    expect(beakerSilhouetteAt(Number.NaN)).toBeNull()
    expect(beakerSilhouetteAt(Number.POSITIVE_INFINITY)).toBeNull()
    expect(beakerSilhouetteAt(Number.NEGATIVE_INFINITY)).toBeNull()
  })

  it('A10: PROFILE は節点数 6・v 昇順・全節点 left<right・先頭 v=0・末尾 v=BOTTOM_V=0.965', () => {
    const p = BEAKER_SILHOUETTE_PROFILE
    expect(p).toHaveLength(6)
    expect(BEAKER_SILHOUETTE_BOTTOM_V).toBe(0.965)
    expect(p[0].v).toBe(0)
    expect(p[p.length - 1].v).toBe(BEAKER_SILHOUETTE_BOTTOM_V)
    for (let i = 0; i < p.length; i++) {
      expect(p[i].left).toBeLessThan(p[i].right)
      if (i > 0) expect(p[i].v).toBeGreaterThan(p[i - 1].v)
    }
  })

  it('A11: 純粋性 — 繰り返し呼び出しは同値で、返却オブジェクトの改変は次回に影響しない', () => {
    const first = beakerSilhouetteAt(0.935)
    expect(first).not.toBeNull()
    first!.left = -999
    first!.right = 999
    const second = beakerSilhouetteAt(0.935)
    expect(second).not.toBe(first)
    expect(second!.left).toBeCloseTo(0.13, 9)
    expect(second!.right).toBeCloseTo(0.8675, 9)
    expect(beakerSilhouetteAt(0.935)).toEqual(second)
  })
})

/** JPEG バイト列から SOF0/1/2 マーカーの寸法 (幅・高さ) を読む。 */
function jpegDimensions(bytes: Uint8Array): {
  width: number
  height: number
} {
  expect(bytes[0]).toBe(0xff)
  expect(bytes[1]).toBe(0xd8) // SOI
  let offset = 2
  while (offset + 1 < bytes.length) {
    expect(bytes[offset]).toBe(0xff)
    const marker = bytes[offset + 1]
    // SOF0 (0xC0) / SOF1 (0xC1) / SOF2 (0xC2): セグメント長 (2) の
    // 次に精度 (1)・高さ (2)・幅 (2) がビッグエンディアンで並ぶ。
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6]
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8]
      return { width, height }
    }
    // スタンドアロンマーカー (長さフィールド無し) は 2 バイトで進む。
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2
      continue
    }
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3]
    offset += 2 + segmentLength
  }
  throw new Error('SOF マーカーが見つからない')
}

/**
 * beaker.jpg の実寸とシルエットプロファイルの結びつき (Issue #92 レビュー S1)。
 *
 * BEAKER_SILHOUETTE_PROFILE / BEAKER_INNER は beaker.jpg (504×1064) の
 * 実測値であり、プレートを再生成・差し替えると無言に陳腐化する。
 * 寸法が変われば実測の前提自体が崩れるため、ファイルのバイト列から
 * JPEG の SOF (Start Of Frame) マーカーを直接読み、寸法を固定する
 * (JPEG デコードは不要で、追加依存も無い)。寸法が変わった場合は
 * docs/architecture.md の再計測手順でプロファイルを測り直すこと。
 */
describe('beaker.jpg の寸法 (Issue #92 レビュー S1)', () => {
  it('S1: beaker.jpg は 504×1064 (シルエット実測の前提寸法)', () => {
    const bytes = readFileSync(new URL('./beaker.jpg', import.meta.url))
    expect(jpegDimensions(bytes)).toEqual({ width: 504, height: 1064 })
  })
})

/**
 * caustics.jpg の実寸と形式 (Issue #104)。
 *
 * コースティクス素材は 768×768 を前提に BeakerPlate が TilingSprite で
 * 敷く (tileScale は 768px 基準)。シームレス化 (tools/
 * make-caustics-seamless.py) で再生成・差し替えされても寸法と形式が
 * 変わらないことを、上の beaker S1 と同じく JPEG の SOF マーカーから
 * 固定する。画素レベルの継ぎ目検証は Node では JPEG をデコードできない
 * ため、Python 側のゲート (tools/test_make_caustics_seamless.py、CI の
 * caustics-gate ジョブでも実行) が担う。ここでは寸法・形式・サイズの
 * 範囲だけを固定する。
 */
describe('caustics.jpg の寸法と形式 (Issue #104)', () => {
  const loadBytes = () =>
    readFileSync(new URL('./caustics.jpg', import.meta.url))

  it('caustics.jpg は 768×768 (タイリング前提寸法)', () => {
    expect(jpegDimensions(loadBytes())).toEqual({ width: 768, height: 768 })
  })

  it('caustics.jpg は JPEG 形式 (SOI マジックバイト FF D8)', () => {
    const bytes = loadBytes()
    expect(bytes[0]).toBe(0xff)
    expect(bytes[1]).toBe(0xd8)
  })

  it('caustics.jpg のバイト長は 50KB〜250KB の範囲内', () => {
    const bytes = loadBytes()
    expect(bytes.length).toBeGreaterThanOrEqual(50 * 1024)
    expect(bytes.length).toBeLessThanOrEqual(250 * 1024)
  })
})

/**
 * タイトル専用アセットの読み込み (T112, Issue #112)。
 *
 * 既存の fresh-module パターン (vi.resetModules + Assets.load の
 * 差し替え + plates 再 import) で、URL の部分文字列ごとに別個体の
 * センチネルを返し、タイトル系 getter が担当アセットを正確に返すことと、
 * アセット単位フォールバックがタイトル系でも効くことを固定する。
 */
describe('タイトル専用アセット (T112, Issue #112)', () => {
  type FreshPlates = typeof import('./plates')
  interface Loaded {
    fresh: FreshPlates
    sentinelFor: (substring: string) => unknown
    sentinelForFile: (filename: string) => unknown
  }

  async function loadFreshPlates(
    fail: (url: string) => boolean
  ): Promise<Loaded> {
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    const sentinels = new Map<string, unknown>()
    loadMock.mockImplementation((url: string) => {
      const u = String(url)
      if (fail(u)) return Promise.reject(new Error(`load failed: ${u}`))
      if (!sentinels.has(u)) {
        sentinels.set(u, { source: { wrapMode: '' }, url: u })
      }
      return Promise.resolve(sentinels.get(u))
    })
    const fresh = await import('./plates')
    await fresh.loadPlates()
    const sentinelFor = (substring: string): unknown => {
      for (const tex of sentinels.values()) {
        if ((tex as { url: string }).url.includes(substring)) return tex
      }
      throw new Error(`sentinel not found: ${substring}`)
    }
    // ファイル名完全一致で引く版 (Issue #111): 'title-room' は
    // 'title-room-wide' の部分文字列でもあるため、部分一致では
    // 横長プレートのセンチネルを取り違える。向き別プレートの
    // 帰属はファイル名で判定する。
    const sentinelForFile = (filename: string): unknown => {
      for (const tex of sentinels.values()) {
        if (fileNameOf((tex as { url: string }).url) === filename) return tex
      }
      throw new Error(`sentinel not found for file: ${filename}`)
    }
    return { fresh, sentinelFor, sentinelForFile }
  }

  /** URL の末尾のファイル名 (クエリ除去後)。 */
  function fileNameOf(url: string): string {
    return url.split('?')[0].split('/').pop() ?? url
  }

  const LANGS = ['ja', 'en'] as const
  const KINDS = ['continue', 'single', 'battle', 'problem', 'options'] as const

  it('T112-03: 全アセット成功時、タイトル系 getter は担当センチネルをそのまま返す', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(
      () => false
    )
    expect(fresh.getTitleRoomTexture()).toBe(sentinelForFile('title-room.jpg'))
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('QA319-06: 英語 problem 行のテクスチャはファイル名 title-menu-en-problem.png のアセットそのものである (Issue #319: 変えたのは画像の中身 (PROBLEM → CHALLENGE) と寸法だけで、内部識別子であるファイル名は不変。ファイル名完全一致で帰属を固定する)', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    expect(fresh.getTitleMenuTexture('en', 'problem')).toBe(
      sentinelForFile('title-menu-en-problem.png')
    )
    // 対照: ja 側も従来ファイル名のまま。
    expect(fresh.getTitleMenuTexture('ja', 'problem')).toBe(
      sentinelForFile('title-menu-ja-problem.png')
    )
  })

  it('T112-05: getTitleLogoTexture は引数を取らない (言語によらず 1 点)', async () => {
    const { fresh } = await loadFreshPlates(() => false)
    expect(fresh.getTitleLogoTexture.length).toBe(0)
  })

  it('T112-24a: 全アセット失敗でも loadPlates は resolve し、タイトル系 getter は全て null', async () => {
    const { fresh } = await loadFreshPlates(() => true)
    expect(fresh.getTitleRoomTexture()).toBeNull()
    expect(fresh.getTitleLogoTexture()).toBeNull()
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBeNull()
      }
    }
  })

  it('T111-A1: 全アセット成功時、向き別 getter は各向き自身のセンチネルを返し、読み込み前は null', async () => {
    // 読み込み前は向きによらず null。
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) =>
      Promise.resolve({ source: { wrapMode: '' }, url: String(url) })
    )
    const notLoaded = await import('./plates')
    expect(notLoaded.getTitleRoomTexture()).toBeNull()
    expect(notLoaded.getTitleRoomTexture('portrait')).toBeNull()
    expect(notLoaded.getTitleRoomTexture('landscape')).toBeNull()

    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    const portrait = sentinelForFile('title-room.jpg')
    const wide = sentinelForFile('title-room-wide.jpg')
    // センチネルは URL ごとに別個体 (取り違え検出のため前提も固定)。
    expect(portrait).not.toBe(wide)
    expect(fresh.getTitleRoomTexture()).toBe(portrait)
    expect(fresh.getTitleRoomTexture('portrait')).toBe(portrait)
    expect(fresh.getTitleRoomTexture('landscape')).toBe(wide)
  })

  it('T111-A3: title-room-wide だけ失敗すると横長 getter は縦長へフォールバックし、他は生きる', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'title-room-wide.jpg'
    )
    const portrait = sentinelForFile('title-room.jpg')
    expect(fresh.getTitleRoomTexture('landscape')).toBe(portrait)
    expect(fresh.getTitleRoomTexture('portrait')).toBe(portrait)
    expect(fresh.getTitleRoomTexture()).toBe(portrait)
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('T111-A3: タイトルプレート両方失敗すると両向き getter は null で、ロゴと全メニューは生きる', async () => {
    const { fresh, sentinelFor } = await loadFreshPlates(u =>
      ['title-room.jpg', 'title-room-wide.jpg'].includes(fileNameOf(u))
    )
    expect(fresh.getTitleRoomTexture()).toBeNull()
    expect(fresh.getTitleRoomTexture('portrait')).toBeNull()
    expect(fresh.getTitleRoomTexture('landscape')).toBeNull()
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('T112-24b: title-room だけ失敗すると縦長 getter は横長へフォールバックし、ロゴと全メニューは生きる', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'title-room.jpg'
    )
    const wide = sentinelForFile('title-room-wide.jpg')
    expect(fresh.getTitleRoomTexture()).toBe(wide)
    expect(fresh.getTitleRoomTexture('portrait')).toBe(wide)
    expect(fresh.getTitleRoomTexture('landscape')).toBe(wide)
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('T111-A1: 全アセット成功時、ゲーム getter は各向き自身のセンチネルを返し、読み込み前は null', async () => {
    // 読み込み前は向きによらず null。
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) =>
      Promise.resolve({ source: { wrapMode: '' }, url: String(url) })
    )
    const notLoaded = await import('./plates')
    expect(notLoaded.getGameRoomTexture('portrait')).toBeNull()
    expect(notLoaded.getGameRoomTexture('landscape')).toBeNull()

    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    const portrait = sentinelForFile('game-room.jpg')
    const wide = sentinelForFile('game-room-wide.jpg')
    // センチネルは URL ごとに別個体 (取り違え検出のため前提も固定)。
    // ファイル名の部分一致 ('game-room' ⊂ 'game-room-wide') では
    // 横長を取り違えるため、帰属は sentinelForFile で判定する。
    expect(portrait).not.toBe(wide)
    expect(fresh.getGameRoomTexture('portrait')).toBe(portrait)
    expect(fresh.getGameRoomTexture('landscape')).toBe(wide)
  })

  it('T111-A3: game-room だけ失敗すると縦長 getter は横長へフォールバックし、他は生きる', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'game-room.jpg'
    )
    const wide = sentinelForFile('game-room-wide.jpg')
    expect(fresh.getGameRoomTexture('portrait')).toBe(wide)
    expect(fresh.getGameRoomTexture('landscape')).toBe(wide)
    expect(fresh.getBeakerTexture()).toBe(sentinelForFile('beaker.jpg'))
    expect(fresh.getEnvTexture()).toBe(sentinelForFile('env-room.jpg'))
    expect(fresh.getTitleRoomTexture('portrait')).toBe(
      sentinelForFile('title-room.jpg')
    )
  })

  it('T111-A3: game-room-wide だけ失敗すると横長 getter は縦長へフォールバックし、他は生きる', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'game-room-wide.jpg'
    )
    const portrait = sentinelForFile('game-room.jpg')
    expect(fresh.getGameRoomTexture('landscape')).toBe(portrait)
    expect(fresh.getGameRoomTexture('portrait')).toBe(portrait)
    expect(fresh.getBeakerTexture()).toBe(sentinelForFile('beaker.jpg'))
    expect(fresh.getEnvTexture()).toBe(sentinelForFile('env-room.jpg'))
    expect(fresh.getTitleRoomTexture('landscape')).toBe(
      sentinelForFile('title-room-wide.jpg')
    )
  })

  it('T111-A3: ゲームプレート両方失敗すると両向き getter は null で、他は生きる', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(u =>
      ['game-room.jpg', 'game-room-wide.jpg'].includes(fileNameOf(u))
    )
    expect(fresh.getGameRoomTexture('portrait')).toBeNull()
    expect(fresh.getGameRoomTexture('landscape')).toBeNull()
    expect(fresh.getBeakerTexture()).toBe(sentinelForFile('beaker.jpg'))
    expect(fresh.getEnvTexture()).toBe(sentinelForFile('env-room.jpg'))
    expect(fresh.getTitleRoomTexture('portrait')).toBe(
      sentinelForFile('title-room.jpg')
    )
    expect(fresh.getTitleRoomTexture('landscape')).toBe(
      sentinelForFile('title-room-wide.jpg')
    )
  })

  it('T111-A4: env-room だけ失敗してもゲーム getter は各向き自身のセンチネルを返す (env は設定画面専用に降格)', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'env-room.jpg'
    )
    expect(fresh.getEnvTexture()).toBeNull()
    expect(fresh.getGameRoomTexture('portrait')).toBe(
      sentinelForFile('game-room.jpg')
    )
    expect(fresh.getGameRoomTexture('landscape')).toBe(
      sentinelForFile('game-room-wide.jpg')
    )
    expect(fresh.getBeakerTexture()).toBe(sentinelForFile('beaker.jpg'))
  })

  it('T112-24c: title-menu-en-battle だけ失敗すると、その 1 点だけ null で他は生きる', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(u =>
      u.includes('title-menu-en-battle')
    )
    expect(fresh.getTitleMenuTexture('en', 'battle')).toBeNull()
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        if (lang === 'en' && kind === 'battle') continue
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
    expect(fresh.getTitleRoomTexture()).toBe(sentinelForFile('title-room.jpg'))
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
  })

  // リザルト見出し画像 (T208, Issue #208 / 英語のみ Issue #262):
  // タイトル系と同じ loadFreshPlates ハーネスで、種別 4 点の帰属と
  // アセット単位フォールバックを固定する。
  const HEADING_KINDS = ['gameover', 'cleared', 'win', 'lose'] as const

  it('T208-P01: loadPlates 前は見出し getter が全 4 点 (英語のみ種別, Issue #262) null', async () => {
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) =>
      Promise.resolve({ source: { wrapMode: '' }, url: String(url) })
    )
    const notLoaded = await import('./plates')
    for (const kind of HEADING_KINDS) {
      expect(notLoaded.getResultHeadingTexture(kind)).toBeNull()
    }
  })

  it('T208-P02: 全アセット成功時、見出し getter はファイル名完全一致で担当センチネルを返し、4 点は全て別個体 (英語のみ, Issue #262)', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    const sentinels = new Set<unknown>()
    for (const kind of HEADING_KINDS) {
      const sentinel = sentinelForFile(`result-heading-en-${kind}.png`)
      expect(fresh.getResultHeadingTexture(kind)).toBe(sentinel)
      sentinels.add(sentinel)
    }
    expect(sentinels.size).toBe(4)
  })

  it('T208-P03: result-heading-en-lose だけ失敗すると lose だけ null で、他の見出し 3 点とロゴ / メニューは生きる', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'result-heading-en-lose.png'
    )
    expect(fresh.getResultHeadingTexture('lose')).toBeNull()
    for (const kind of HEADING_KINDS) {
      if (kind === 'lose') continue
      expect(fresh.getResultHeadingTexture(kind)).toBe(
        sentinelForFile(`result-heading-en-${kind}.png`)
      )
    }
    expect(fresh.getTitleLogoTexture()).toBe(sentinelFor('title-logo'))
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('T208-P04: 全アセット失敗でも loadPlates は resolve し、見出し getter は全て null', async () => {
    const { fresh } = await loadFreshPlates(() => true)
    for (const kind of HEADING_KINDS) {
      expect(fresh.getResultHeadingTexture(kind)).toBeNull()
    }
  })

  // あそびかた系アセット (Issue #365): 入口行 2 点と図シート 1 点。
  // ファイル名の部分文字列 'howto' は howto-diagram.png と
  // title-menu-*-howto.png の両方に一致するため、帰属判定は
  // 必ず sentinelForFile (ファイル名完全一致) で行う。

  it('TC365-P38: getTitleMenuTexture の howto は言語ごとに title-menu-{ja,en}-howto.png のセンチネルを返す', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    expect(fresh.getTitleMenuTexture('ja', 'howto')).toBe(
      sentinelForFile('title-menu-ja-howto.png')
    )
    expect(fresh.getTitleMenuTexture('en', 'howto')).toBe(
      sentinelForFile('title-menu-en-howto.png')
    )
    // 対照: 図シートとは別個体 (部分文字列 'howto' での取り違え検出)。
    expect(fresh.getTitleMenuTexture('ja', 'howto')).not.toBe(
      sentinelForFile('howto-diagram.png')
    )
  })

  it('TC365-P39: getHowtoDiagramTexture は howto-diagram.png のセンチネルを返す', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(() => false)
    expect(fresh.getHowtoDiagramTexture()).toBe(
      sentinelForFile('howto-diagram.png')
    )
  })

  it('TC365-P40: getHowtoDiagramTexture は引数を取らない (言語によらず 1 点)', async () => {
    const { fresh } = await loadFreshPlates(() => false)
    expect(fresh.getHowtoDiagramTexture.length).toBe(0)
  })

  it('TC365-P41: howto-diagram だけ失敗すると図 getter のみ null で、入口行と背景は生きる', async () => {
    const { fresh, sentinelForFile } = await loadFreshPlates(
      u => fileNameOf(u) === 'howto-diagram.png'
    )
    expect(fresh.getHowtoDiagramTexture()).toBeNull()
    expect(fresh.getTitleMenuTexture('ja', 'howto')).toBe(
      sentinelForFile('title-menu-ja-howto.png')
    )
    expect(fresh.getTitleMenuTexture('en', 'howto')).toBe(
      sentinelForFile('title-menu-en-howto.png')
    )
    expect(fresh.getTitleRoomTexture()).toBe(sentinelForFile('title-room.jpg'))
  })

  it('TC365-P42: title-menu-*-howto だけ失敗すると、その 2 点のみ null で図と他のメニューは生きる', async () => {
    const { fresh, sentinelFor, sentinelForFile } = await loadFreshPlates(u =>
      ['title-menu-ja-howto.png', 'title-menu-en-howto.png'].includes(
        fileNameOf(u)
      )
    )
    expect(fresh.getTitleMenuTexture('ja', 'howto')).toBeNull()
    expect(fresh.getTitleMenuTexture('en', 'howto')).toBeNull()
    expect(fresh.getHowtoDiagramTexture()).toBe(
      sentinelForFile('howto-diagram.png')
    )
    for (const lang of LANGS) {
      for (const kind of KINDS) {
        expect(fresh.getTitleMenuTexture(lang, kind)).toBe(
          sentinelFor(`title-menu-${lang}-${kind}`)
        )
      }
    }
  })

  it('TC365-P43: 全アセット失敗でも loadPlates は resolve し、図 getter も null', async () => {
    const { fresh } = await loadFreshPlates(() => true)
    expect(fresh.getHowtoDiagramTexture()).toBeNull()
    expect(fresh.getTitleMenuTexture('ja', 'howto')).toBeNull()
    expect(fresh.getTitleMenuTexture('en', 'howto')).toBeNull()
  })

  it('TC365-P44: 読み込み前は図 getter は null', async () => {
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) =>
      Promise.resolve({ source: { wrapMode: '' }, url: String(url) })
    )
    const notLoaded = await import('./plates')
    expect(notLoaded.getHowtoDiagramTexture()).toBeNull()
  })

  it('TC365-P45: howto-diagram の失敗時は対象 URL を含む console.warn がちょうど 1 回だけ出る (リトライ後の最終失敗時のみ)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await loadFreshPlates(u => fileNameOf(u) === 'howto-diagram.png')
      const diagramWarns = warnSpy.mock.calls.filter(args =>
        args.some(
          a => typeof a === 'string' && a.includes('howto-diagram')
        )
      )
      expect(diagramWarns).toHaveLength(1)
      // 成功したアセットについては warn は出ない。
      expect(warnSpy.mock.calls).toHaveLength(1)
    } finally {
      warnSpy.mockRestore()
    }
  })
})

/**
 * タイトルアセット実ファイルの寸法・存在 (T112, Issue #112)。
 *
 * 生成スクリプト (tools/make-title-assets.py) の出力が前提寸法のまま
 * であることを、上の beaker / caustics と同じく実ファイルから固定する。
 * PNG の IHDR はシグネチャ 8 バイト + チャンクヘッダ 8 バイトの直後
 * (offset 16..24) に幅・高さがビッグエンディアンで入る。
 */
describe('タイトルアセット実ファイル (T112, Issue #112)', () => {
  function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
    // PNG シグネチャ。
    expect([...bytes.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ])
    // IHDR の幅・高さはビッグエンディアンの 32 ビット値 (offset 16..24)。
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return {
      width: view.getUint32(16, false),
      height: view.getUint32(20, false),
    }
  }

  it('title-logo.png の IHDR は 3104×296 (Issue #194 で余白付きキャンバス)', () => {
    const bytes = readFileSync(new URL('./title-logo.png', import.meta.url))
    expect(pngDimensions(bytes)).toEqual({ width: 3104, height: 296 })
  })

  it('TITLE_LOGO_ASPECT は title-logo.png 実ファイルの IHDR 比と一致する (Issue #194)', () => {
    const bytes = readFileSync(new URL('./title-logo.png', import.meta.url))
    const { width, height } = pngDimensions(bytes)
    expect(TITLE_LOGO_ASPECT).toBe(height / width)
  })

  it('メニュー PNG 8 点の sha256 は現行 origin/main のベースラインと一致する (Issue #194 はロゴのみ変更)', () => {
    // ベースラインは現行 origin/main 実ファイルから計測。battle 2 点は
    // Issue #193 (対戦→バトル) で再生成された値で、残り 6 点は
    // Issue #194 変更前の値と同一。
    const baselines: Record<string, string> = {
      'title-menu-ja-continue.png':
        'd1933f6b8064c44e274d13deca7cee041b52b5c11e756ca37a3014921adfbac5',
      'title-menu-ja-single.png':
        '4b58a70c561fe4345c677fbe375232009bdaf2e5cda9c301798f58810dbd5094',
      'title-menu-ja-battle.png':
        'af801a529f00dc9cf0965ac6350d864aa64596f283c79c212615562fa4534f09',
      'title-menu-ja-options.png':
        '40da2db80522f0fc42541afce3455c79a7a1b9806e29a388536d3db5dcc9bd3a',
      'title-menu-en-continue.png':
        '4e53b45b63c119da25a77f5e29648a0515747389f26de5a4e0e5e0ecc8c35dee',
      'title-menu-en-single.png':
        'f244eed47c1f6133851514303869e2de612b8e5f3b30bcdbf234f38f214887e3',
      'title-menu-en-battle.png':
        '050f18506c88d291618f9254fcd048c07918f0530d11d20a5c0da074b7cc439c',
      'title-menu-en-options.png':
        'b6c0f5e3ec2a8dedd8467270834dac3c203b7de196b9721f0ebcecd1f11ce4db',
    }
    for (const [file, expected] of Object.entries(baselines)) {
      const bytes = readFileSync(new URL(`./${file}`, import.meta.url))
      const digest = createHash('sha256').update(bytes).digest('hex')
      expect(digest, file).toBe(expected)
    }
  })

  it('src/assets に title-logo*.png は title-logo.png の 1 点だけ (Issue #194)', () => {
    const matches = readdirSync(new URL('./', import.meta.url)).filter(
      name => name.startsWith('title-logo') && name.endsWith('.png')
    )
    expect(matches).toEqual(['title-logo.png'])
  })

  it('TC-193-A-01: 対戦→バトル再生成後のメニュー PNG (コミット済み) の IHDR は ja 484×211 / en 568×191 (Issue #193)', () => {
    const ja = readFileSync(
      new URL('./title-menu-ja-battle.png', import.meta.url)
    )
    expect(pngDimensions(ja)).toEqual({ width: 484, height: 211 })
    const en = readFileSync(
      new URL('./title-menu-en-battle.png', import.meta.url)
    )
    expect(pngDimensions(en)).toEqual({ width: 568, height: 191 })
  })

  it('QA319-16: title-menu-en-problem.png の実キャンバスは 852×195 (Issue #319: CHALLENGE 再生成後の実寸。通常 CI で固定し、表示幅 852×88/195 ≈ 384.49px (横長) / 852×84/195 ≈ 367.02px (縦長) と fit cap の前提になる)', () => {
    const bytes = readFileSync(
      new URL('./title-menu-en-problem.png', import.meta.url)
    )
    expect(bytes.length).toBeGreaterThan(0)
    expect(pngDimensions(bytes)).toEqual({ width: 852, height: 195 })
  })

  it('T111-A2: title-room-wide.jpg は 1920×1200 (横長プレートの前提寸法)', () => {
    const bytes = readFileSync(
      new URL('./title-room-wide.jpg', import.meta.url)
    )
    expect(jpegDimensions(bytes)).toEqual({ width: 1920, height: 1200 })
  })

  it('メニュー PNG 10 点と title-room.jpg が存在し、空でない', () => {
    const files = [
      'title-menu-ja-continue.png',
      'title-menu-ja-single.png',
      'title-menu-ja-battle.png',
      'title-menu-ja-problem.png',
      'title-menu-ja-options.png',
      'title-menu-en-continue.png',
      'title-menu-en-single.png',
      'title-menu-en-battle.png',
      'title-menu-en-problem.png',
      'title-menu-en-options.png',
      'title-room.jpg',
    ]
    for (const file of files) {
      const bytes = readFileSync(new URL(`./${file}`, import.meta.url))
      expect(bytes.length, file).toBeGreaterThan(0)
    }
    // メニュー PNG は全て PNG 形式 (IHDR が読める)。
    for (const file of files.filter(f => f.endsWith('.png'))) {
      const bytes = readFileSync(new URL(`./${file}`, import.meta.url))
      const { width, height } = pngDimensions(bytes)
      expect(width, file).toBeGreaterThan(0)
      expect(height, file).toBeGreaterThan(0)
    }
  })

  it('T208-P05: リザルト見出し PNG 4 点 (英語のみ, Issue #262) が存在し、空でなく、IHDR 寸法が生成前提どおり (Issue #208)', () => {
    // 寸法は tools/make-title-assets.py の出力実寸。見出しスプライトの
    // スケーリング前提 (ResultScene.assets.test.ts のセンチネル寸法)
    // でもあるため、無言の寸法変更を検出する。PNG シグネチャの検証は
    // pngDimensions 内のアサーションが担う。
    const expected: Record<string, { width: number; height: number }> = {
      'result-heading-en-gameover.png': { width: 1588, height: 308 },
      'result-heading-en-cleared.png': { width: 928, height: 308 },
      'result-heading-en-win.png': { width: 1228, height: 308 },
      'result-heading-en-lose.png': { width: 1368, height: 308 },
    }
    for (const [file, dims] of Object.entries(expected)) {
      const bytes = readFileSync(new URL(`./${file}`, import.meta.url))
      expect(bytes.length, file).toBeGreaterThan(0)
      expect(pngDimensions(bytes), file).toEqual(dims)
    }
  })
})

/**
 * ゲーム盤面プレート実ファイルの寸法 (T111-A2, Issue #111)。
 *
 * 最終アートの実寸を上の beaker / caustics と同じく JPEG の SOF
 * マーカーから固定する (縦長 1184×2096 / 横長 1920×1280)。
 * プレートを再生成・差し替えると backdrop の cover 切り出しと
 * 屈折 variant の前提寸法が変わるため、無言の寸法変更を検出する。
 */
describe('ゲーム盤面プレート実ファイル (T111, Issue #111)', () => {
  it('T111-A2: game-room.jpg は 1184×2096 (縦長プレートの前提寸法)', () => {
    const bytes = readFileSync(new URL('./game-room.jpg', import.meta.url))
    expect(jpegDimensions(bytes)).toEqual({ width: 1184, height: 2096 })
  })

  it('T111-A2: game-room-wide.jpg は 1920×1280 (横長プレートの前提寸法)', () => {
    const bytes = readFileSync(new URL('./game-room-wide.jpg', import.meta.url))
    expect(jpegDimensions(bytes)).toEqual({ width: 1920, height: 1280 })
  })
})
