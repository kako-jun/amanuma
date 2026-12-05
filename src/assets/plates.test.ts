/**
 * plates の単体テスト (Issue #64)。
 *
 * 写実プレートは装飾レイヤーであり、読み込みに失敗しても
 * ゲームが成立することが仕様。Assets.load が失敗した場合に
 * loadPlates が例外を投げず、全テクスチャ getter が null の
 * ままになる (フォールバック) ことと、ビーカー内側矩形
 * BEAKER_INNER の幾何学的な妥当性を固定する。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('pixi.js', () => ({
  Assets: {
    load: vi.fn(() => Promise.reject(new Error('load failed'))),
  },
  Texture: {
    from: vi.fn(() => ({ source: { wrapMode: '' } })),
  },
}))

import {
  BEAKER_INNER,
  WATER_MASK_ALPHA,
  WATER_MASK_EDGE_BLUR_PX,
  getBeakerTexture,
  getCausticsTexture,
  getEnvTexture,
  getFeatherTexture,
  loadPlates,
  waterMaskAlphaFactor,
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
