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
  fillTexts: { text: string; fillStyle: unknown }[]
  ctx: Record<string, unknown>
}

function makeCtxRecorder(): CtxRecorder {
  const gradients: GradientStub[] = []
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
      return g
    }),
    createRadialGradient: vi.fn(() => {
      const g = makeGradient()
      gradients.push(g)
      return g
    }),
    fillText: vi.fn((text: string) => {
      fillTexts.push({ text, fillStyle: ctx.fillStyle })
    }),
  }
  return { gradients, fillTexts, ctx }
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
  // 同じ生成式 (lighten 0.3 / darken 0.02 / darken 0.42、α 0.5/0.44/0.6)
  // に通した本体グラデーションの停止点。
  const EXPECTED_BODY_STOPS = [
    'rgba(184,189,193,0.5)',
    'rgba(151,157,163,0.44)',
    'rgba(89,93,96,0.6)',
  ]
  // エンボス数字の彫り本体は darken 0.74・不透明: rgb(40, 42, 43)。
  const EXPECTED_EMBOSS = 'rgba(40,42,43,1)'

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
      expect(texts.map(f => f.text)).toEqual([
        String(v),
        String(v),
        String(v),
      ])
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
