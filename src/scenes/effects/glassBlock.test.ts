/**
 * glassBlock の単体テスト (Issue #64)。
 *
 * 実 Canvas のピクセルは jsdom では検証できないため、
 * - Canvas が使えない環境では null を返し、呼び出し側の
 *   Graphics フォールバックに委ねること
 * - Canvas 2D コンテキストをスタブした場合に、kako の仕様
 *   (本体 α 0.5/0.44/0.6 の半透明、数字は darken 0.74・不透明の
 *   エンボス 3 度描き、28px への大型化、セル 48px の 4 倍生成)
 *   通りのパラメータで描画されること
 * を固定する。Texture.from はモックし、描画呼び出しだけを記録する。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CELL_SIZE, GARBAGE_BLOCK_COLOR } from '../../constants/colors'

vi.mock('pixi.js', () => ({
  Texture: {
    from: vi.fn(() => ({ source: { scaleMode: '' } })),
  },
}))

interface GradientStub {
  stops: [number, string][]
  addColorStop: (offset: number, color: string) => void
}

function makeGradient(): GradientStub {
  const stops: [number, string][] = []
  return {
    stops,
    addColorStop: (offset, color) => {
      stops.push([offset, color])
    },
  }
}

interface CtxRecorder {
  gradients: GradientStub[]
  /** 生成順を保ったまま線形 / 放射を分けた記録 (質感レイヤーの判別用)。 */
  linearGradients: GradientStub[]
  radialGradients: GradientStub[]
  fillTexts: { text: string; fillStyle: unknown }[]
  ctx: Record<string, unknown>
}

function makeCtxRecorder(): CtxRecorder {
  const gradients: GradientStub[] = []
  const linearGradients: GradientStub[] = []
  const radialGradients: GradientStub[] = []
  const fillTexts: CtxRecorder['fillTexts'] = []
  const ctx: Record<string, unknown> = {
    fillStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    font: '',
    textAlign: '',
    textBaseline: '',
    strokeStyle: '',
    lineWidth: 0,
    globalCompositeOperation: '',
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    ellipse: vi.fn(),
    stroke: vi.fn(),
    createLinearGradient: vi.fn(() => {
      const g = makeGradient()
      gradients.push(g)
      linearGradients.push(g)
      return g
    }),
    createRadialGradient: vi.fn(() => {
      const g = makeGradient()
      gradients.push(g)
      radialGradients.push(g)
      return g
    }),
    fillText: vi.fn((text: string) => {
      fillTexts.push({ text, fillStyle: ctx.fillStyle })
    }),
  }
  return { gradients, linearGradients, radialGradients, fillTexts, ctx }
}

/** ctx のモックメソッド (ellipse / rotate 等) の呼び出し引数一覧。 */
function mockCalls(rec: CtxRecorder, name: string): unknown[][] {
  const fn = rec.ctx[name] as { mock?: { calls: unknown[][] } }
  return fn.mock?.calls ?? []
}

describe('glassBlock', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it('定数: テクスチャ論理サイズはセルサイズと一致し、数字は旧 20px から 28px に拡大されている', async () => {
    const mod = await import('./glassBlock')
    expect(mod.GLASS_TEXTURE_LOGICAL_SIZE).toBe(CELL_SIZE)
    expect(mod.GLASS_DIGIT_FONT_PX).toBe(28)
    expect(mod.GLASS_DIGIT_FONT_PX).toBeGreaterThan(mod.LEGACY_DIGIT_FONT_PX)
  })

  it('Canvas 2D が使えない環境では null を返し、利用可否は false になる (フォールバック固定)', async () => {
    // jsdom の getContext は未実装で null を返す。
    const mod = await import('./glassBlock')
    expect(mod.getGlassBlockTexture(1)).toBeNull()
    expect(mod.glassBlocksAvailable()).toBe(false)
  })

  it('本体グラデーションは半透明 α (0.5 / 0.44 / 0.6) で、数字は濃色不透明のエンボスで描かれる', async () => {
    const rec = makeCtxRecorder()
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => rec.ctx),
    }
    vi.spyOn(document, 'createElement').mockImplementation(
      () => canvas as unknown as HTMLElement
    )
    const mod = await import('./glassBlock')
    const texture = mod.getGlassBlockTexture(1)
    expect(texture).not.toBeNull()
    // 48px セルを 4 倍スーパーサンプリングで生成する。
    expect(canvas.width).toBe(CELL_SIZE * 4)
    expect(canvas.height).toBe(CELL_SIZE * 4)
    // 最初の線形グラデーションが本体。背後が透ける α であること。
    const body = rec.gradients[0]
    expect(body.stops.map(([, color]) => color)).toEqual([
      expect.stringContaining(',0.5)'),
      expect.stringContaining(',0.44)'),
      expect.stringContaining(',0.6)'),
    ])
    // 数字は光 rim / 影 rim / 彫り本体の 3 度描きで、本体は
    // Rose #ff6b9d を darken 0.74 した不透明色になる。
    expect(rec.fillTexts.map(f => f.text)).toEqual(['1', '1', '1'])
    expect(rec.fillTexts[0].fillStyle).toBe('rgba(255,255,255,0.45)')
    expect(rec.fillTexts[1].fillStyle).toBe('rgba(6,2,16,0.85)')
    expect(rec.fillTexts[2].fillStyle).toBe('rgba(66,28,41,1)')
    expect(rec.ctx.font).toContain(`${28 * 4}px`)
  })

  it('G79-01: 本体透過の定数は 0.50/0.44/0.60 で、順序 MID < TOP < BOTTOM、全て旧値 (0.58/0.52/0.68) より小さい (Issue #79)', async () => {
    const mod = await import('./glassBlock')
    expect(mod.GLASS_BODY_ALPHA_TOP).toBe(0.5)
    expect(mod.GLASS_BODY_ALPHA_MID).toBe(0.44)
    expect(mod.GLASS_BODY_ALPHA_BOTTOM).toBe(0.6)
    for (const a of [
      mod.GLASS_BODY_ALPHA_TOP,
      mod.GLASS_BODY_ALPHA_MID,
      mod.GLASS_BODY_ALPHA_BOTTOM,
    ]) {
      expect(a).toBeGreaterThan(0)
      expect(a).toBeLessThan(1)
    }
    expect(mod.GLASS_BODY_ALPHA_MID).toBeLessThan(mod.GLASS_BODY_ALPHA_TOP)
    expect(mod.GLASS_BODY_ALPHA_TOP).toBeLessThan(mod.GLASS_BODY_ALPHA_BOTTOM)
    expect(mod.GLASS_BODY_ALPHA_TOP).toBeLessThan(0.58)
    expect(mod.GLASS_BODY_ALPHA_MID).toBeLessThan(0.52)
    expect(mod.GLASS_BODY_ALPHA_BOTTOM).toBeLessThan(0.68)
  })

  it('G79-02: 本体グラデーションの停止点オフセットは 0 / 0.45 / 1 のまま不変 (Issue #79)', async () => {
    const rec = makeCtxRecorder()
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => rec.ctx),
    }
    vi.spyOn(document, 'createElement').mockImplementation(
      () => canvas as unknown as HTMLElement
    )
    const mod = await import('./glassBlock')
    expect(mod.getGlassBlockTexture(1)).not.toBeNull()
    // 最初の線形グラデーションが本体。
    expect(rec.gradients[0].stops.map(([offset]) => offset)).toEqual([
      0, 0.45, 1,
    ])
  })

  it('テクスチャは値ごとにキャッシュされ、再取得で同じものを返す', async () => {
    const rec = makeCtxRecorder()
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => rec.ctx),
    }
    vi.spyOn(document, 'createElement').mockImplementation(
      () => canvas as unknown as HTMLElement
    )
    const mod = await import('./glassBlock')
    const first = mod.getGlassBlockTexture(3)
    const second = mod.getGlassBlockTexture(3)
    expect(first).not.toBeNull()
    expect(second).toBe(first)
  })
})

describe('glassBlock のお邪魔テクスチャ (Issue #159)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.restoreAllMocks()
  })

  function stubCanvas(rec: CtxRecorder): void {
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => rec.ctx),
    }
    vi.spyOn(document, 'createElement').mockImplementation(
      () => canvas as unknown as HTMLElement
    )
  }

  // GARBAGE_BLOCK_COLOR = 0x9aa0a6 = rgb(154, 160, 166) を通常ブロックと
  // 同じ色変換式 (lighten 0.3 / darken 0.02 / darken 0.42) に通し、
  // α だけをお邪魔専用のほぼ不透明な値 (Issue #48: 0.93/0.90/0.96) に
  // した本体グラデーションの停止点。RGB は #159 時点と同一。
  const EXPECTED_BODY_STOPS = [
    'rgba(184,189,193,0.93)',
    'rgba(151,157,163,0.9)',
    'rgba(89,93,96,0.96)',
  ]
  // エンボス数字の彫り本体はお邪魔専用の darken 0.88・不透明 (Issue #48):
  // rgb(18, 19, 20)。#159 時点の darken 0.74 = rgb(40, 42, 43) より濃い。
  const EXPECTED_EMBOSS = 'rgba(18,19,20,1)'

  it('G159-P03: getGarbageGlassBlockTexture(v) は全値で GARBAGE_BLOCK_COLOR 由来の同一グラデーションを持ち、数字だけが値ごとに変わる', async () => {
    // 色定数そのものが前提と一致していることも固定する。
    expect(GARBAGE_BLOCK_COLOR).toBe(0x9aa0a6)
    const rec = makeCtxRecorder()
    stubCanvas(rec)
    const mod = await import('./glassBlock')
    const bodyStopsPerValue: string[][] = []
    for (const v of [1, 2, 3, 4, 5, 6] as const) {
      const gradBefore = rec.gradients.length
      const textBefore = rec.fillTexts.length
      const texture = mod.getGarbageGlassBlockTexture(v)
      expect(texture).not.toBeNull()
      // この呼び出しで最初に作られる線形グラデーションが本体。
      const body = rec.gradients[gradBefore]
      bodyStopsPerValue.push(body.stops.map(([, color]) => color))
      // 数字は光 rim / 影 rim / 彫り本体の 3 度描きで、全て String(v)。
      const texts = rec.fillTexts.slice(textBefore)
      expect(texts.map(f => f.text)).toEqual([String(v), String(v), String(v)])
      expect(texts[2].fillStyle).toBe(EXPECTED_EMBOSS)
    }
    // 本体グラデーションは値によらず全て同一で、通常色ではなくグレー由来。
    for (const stops of bodyStopsPerValue) {
      expect(stops).toEqual(EXPECTED_BODY_STOPS)
    }
  })

  it('G159-P03b: お邪魔テクスチャは通常テクスチャと別物で、再取得ではキャッシュの同一オブジェクトを返す', async () => {
    const rec = makeCtxRecorder()
    stubCanvas(rec)
    const mod = await import('./glassBlock')
    const garbage = mod.getGarbageGlassBlockTexture(3)
    const normal = mod.getGlassBlockTexture(3)
    expect(garbage).not.toBeNull()
    expect(normal).not.toBeNull()
    expect(garbage).not.toBe(normal)
    // キャッシュ: 再取得は再生成せず同一オブジェクトを返し、
    // Canvas 描画 (グラデーション生成) も増えない。
    const gradCount = rec.gradients.length
    expect(mod.getGarbageGlassBlockTexture(3)).toBe(garbage)
    expect(rec.gradients.length).toBe(gradCount)
  })
})

describe('glassBlock のお邪魔テクスチャの曇りガラス質感 (Issue #48)', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.restoreAllMocks()
  })

  function stubCanvas(rec: CtxRecorder): void {
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => rec.ctx),
    }
    vi.spyOn(document, 'createElement').mockImplementation(
      () => canvas as unknown as HTMLElement
    )
  }

  /** 'rgba(r,g,b,a)' の α だけを取り出す。 */
  function alphaOf(color: string): number {
    const m = /^rgba\(\d+,\d+,\d+,([\d.]+)\)$/.exec(color)
    if (!m) throw new Error(`unexpected color format: ${color}`)
    return Number(m[1])
  }

  it('G48-01: お邪魔の本体 α は GARBAGE_BODY_ALPHA_* 定数どおり全て 0.9 以上 (ほぼ不透明) で、通常ブロックは 0.50/0.44/0.60 のまま', async () => {
    const mod = await import('./glassBlock')
    // 定数そのものを固定する。
    expect(mod.GARBAGE_BODY_ALPHA_TOP).toBe(0.93)
    expect(mod.GARBAGE_BODY_ALPHA_MID).toBe(0.9)
    expect(mod.GARBAGE_BODY_ALPHA_BOTTOM).toBe(0.96)
    for (const a of [
      mod.GARBAGE_BODY_ALPHA_TOP,
      mod.GARBAGE_BODY_ALPHA_MID,
      mod.GARBAGE_BODY_ALPHA_BOTTOM,
    ]) {
      expect(a).toBeGreaterThanOrEqual(0.9)
    }
    expect(mod.GLASS_BODY_ALPHA_TOP).toBe(0.5)
    expect(mod.GLASS_BODY_ALPHA_MID).toBe(0.44)
    expect(mod.GLASS_BODY_ALPHA_BOTTOM).toBe(0.6)

    const rec = makeCtxRecorder()
    stubCanvas(rec)
    // お邪魔: 最初の線形グラデーション = 本体の停止点 α が定数と一致する。
    expect(mod.getGarbageGlassBlockTexture(2)).not.toBeNull()
    const garbageBody = rec.gradients[0]
    expect(garbageBody.stops.map(([, color]) => alphaOf(color))).toEqual([
      mod.GARBAGE_BODY_ALPHA_TOP,
      mod.GARBAGE_BODY_ALPHA_MID,
      mod.GARBAGE_BODY_ALPHA_BOTTOM,
    ])
    // 通常: 同じ記録器への追加分でも α は従来の半透明のまま。
    const gradBefore = rec.gradients.length
    expect(mod.getGlassBlockTexture(2)).not.toBeNull()
    const normalBody = rec.gradients[gradBefore]
    expect(normalBody.stops.map(([, color]) => alphaOf(color))).toEqual([
      mod.GLASS_BODY_ALPHA_TOP,
      mod.GLASS_BODY_ALPHA_MID,
      mod.GLASS_BODY_ALPHA_BOTTOM,
    ])
    for (const [, color] of normalBody.stops) {
      expect(alphaOf(color)).toBeLessThan(0.9)
    }
  })

  it('G48-02: お邪魔はスペキュラ楕円・反射筋・コースティクスを描かず、代わりに決定的まだら 6 個と拡散シーン 1 枚を描く', async () => {
    const rec = makeCtxRecorder()
    stubCanvas(rec)
    const mod = await import('./glassBlock')

    // --- お邪魔側の記録 ---
    expect(mod.getGarbageGlassBlockTexture(4)).not.toBeNull()
    const garbageGradients = rec.gradients.slice()
    const garbageRadial = rec.radialGradients.slice()
    const garbageStops = garbageGradients.flatMap(g =>
      g.stops.map(([, color]) => color)
    )
    // 鋭いスペキュラは楕円 (ellipse) と回転 (rotate) を伴う。通常経路の
    // 反射筋も rotate を伴う。お邪魔はどちらも一切描かない。
    expect(mockCalls(rec, 'ellipse')).toHaveLength(0)
    expect(mockCalls(rec, 'rotate')).toHaveLength(0)
    // スペキュラ楕円 (α 0.85) / ハイライト点 (α 0.98) / 反射筋 (α 0.10) /
    // 上面ヴェール (α 0.13) の白グラデーション停止点が存在しない。
    expect(garbageStops).not.toContain('rgba(255,255,255,0.85)')
    expect(garbageStops).not.toContain('rgba(255,255,255,0.98)')
    expect(garbageStops).not.toContain('rgba(255,255,255,0.10)')
    expect(garbageStops).not.toContain('rgba(255,255,255,0.13)')
    // コースティクスの光だまり (先頭停止点 α 0.34 の放射グラデーション)
    // も存在しない。
    expect(
      garbageRadial.some(
        g => g.stops.length > 0 && alphaOf(g.stops[0][1]) === 0.34
      )
    ).toBe(false)
    // 代わりに: 放射グラデーションは まだら 6 個 + 拡散シーン 1 枚 = 7 個。
    expect(garbageRadial).toHaveLength(7)
    // まだらは明 (α 0.14) 3 個・暗 (α 0.12) 3 個が先頭停止点に来る。
    const mottleFirstAlphas = garbageRadial
      .slice(0, 6)
      .map(g => alphaOf(g.stops[0][1]))
    expect(
      mottleFirstAlphas.filter(a => a === mod.GARBAGE_MOTTLE_LIGHT_ALPHA)
    ).toHaveLength(3)
    expect(
      mottleFirstAlphas.filter(a => a === mod.GARBAGE_MOTTLE_DARK_ALPHA)
    ).toHaveLength(3)
    // 拡散シーンは白の放射グラデーションで先頭停止点 α が GARBAGE_SHEEN_ALPHA。
    expect(garbageRadial[6].stops[0]).toEqual([
      0,
      `rgba(255,255,255,${mod.GARBAGE_SHEEN_ALPHA})`,
    ])

    // --- 通常側の記録 (同じ記録器への追加分) ---
    const gradBefore = rec.gradients.length
    const radialBefore = rec.radialGradients.length
    const ellipseBefore = mockCalls(rec, 'ellipse').length
    const rotateBefore = mockCalls(rec, 'rotate').length
    expect(mod.getGlassBlockTexture(4)).not.toBeNull()
    const normalStops = rec.gradients
      .slice(gradBefore)
      .flatMap(g => g.stops.map(([, color]) => color))
    // 通常ブロックは従来どおり楕円 2 回・回転 3 回と鋭い白の停止点を描く
    // (= 上の「描かない」主張が記録方法の都合で空転していないことの対照)。
    expect(mockCalls(rec, 'ellipse').length - ellipseBefore).toBe(2)
    expect(mockCalls(rec, 'rotate').length - rotateBefore).toBe(3)
    expect(normalStops).toContain('rgba(255,255,255,0.85)')
    expect(normalStops).toContain('rgba(255,255,255,0.98)')
    expect(normalStops).toContain('rgba(255,255,255,0.10)')
    expect(
      rec.radialGradients
        .slice(radialBefore)
        .some(g => g.stops.length > 0 && alphaOf(g.stops[0][1]) === 0.34)
    ).toBe(true)
  })

  it('G48-03: お邪魔の数字エンボス本体は rgba(18,19,20,1) で、旧 rgba(40,42,43,1) より輝度が低く (濃く) なっている', async () => {
    const rec = makeCtxRecorder()
    stubCanvas(rec)
    const mod = await import('./glassBlock')
    expect(mod.GARBAGE_DIGIT_DARKEN).toBe(0.88)
    expect(mod.getGarbageGlassBlockTexture(5)).not.toBeNull()
    // 光 rim / 影 rim / 彫り本体の 3 度描き。
    expect(rec.fillTexts.map(f => f.text)).toEqual(['5', '5', '5'])
    expect(rec.fillTexts[0].fillStyle).toBe(
      `rgba(255,255,255,${mod.GARBAGE_DIGIT_LIGHT_RIM_ALPHA})`
    )
    expect(rec.fillTexts[1].fillStyle).toBe('rgba(6,2,16,0.85)')
    expect(rec.fillTexts[2].fillStyle).toBe('rgba(18,19,20,1)')

    // 輝度 (相対輝度の線形近似) で旧色より濃い = コントラスト改善を固定。
    function luminance(color: string): number {
      const m = /^rgba\((\d+),(\d+),(\d+),/.exec(color)
      if (!m) throw new Error(`unexpected color format: ${color}`)
      return (
        0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])
      )
    }
    const newLum = luminance(rec.fillTexts[2].fillStyle as string)
    const oldLum = luminance('rgba(40,42,43,1)')
    expect(newLum).toBeLessThan(oldLum)
  })

  it('G48-04: まだら配置は決定的で、同じ値のお邪魔を再生成しても記録される描画呼び出しが完全一致する', async () => {
    // 記録のスナップショット: 全グラデーションの停止点、放射/線形
    // グラデーションの生成引数 (まだらの中心・半径を含む)、数字描画、
    // 楕円・回転・移動の呼び出し。
    function snapshot(rec: CtxRecorder): string {
      return JSON.stringify({
        gradients: rec.gradients.map(g => g.stops),
        radialArgs: mockCalls(rec, 'createRadialGradient'),
        linearArgs: mockCalls(rec, 'createLinearGradient'),
        fillTexts: rec.fillTexts,
        ellipse: mockCalls(rec, 'ellipse'),
        rotate: mockCalls(rec, 'rotate'),
        translate: mockCalls(rec, 'translate'),
      })
    }

    const rec1 = makeCtxRecorder()
    stubCanvas(rec1)
    const mod1 = await import('./glassBlock')
    expect(mod1.getGarbageGlassBlockTexture(6)).not.toBeNull()
    const first = snapshot(rec1)

    // モジュールを読み直してキャッシュを捨て、別レコーダで再生成する。
    vi.resetModules()
    const rec2 = makeCtxRecorder()
    stubCanvas(rec2)
    const mod2 = await import('./glassBlock')
    expect(mod2.getGarbageGlassBlockTexture(6)).not.toBeNull()
    const second = snapshot(rec2)

    expect(second).toBe(first)
    // スナップショットが空転していないこと: まだら 6 個分の放射
    // グラデーション生成が実際に記録されている。
    expect(mockCalls(rec1, 'createRadialGradient')).toHaveLength(7)
  })
})
