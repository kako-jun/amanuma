/**
 * ニキシー管アートワーク (src/assets/nixie.ts) の単体テスト (Issue #109)。
 *
 * effects.test.ts と同じく pixi.js をモックする:
 * - 未読み込み状態では全 getter が null (数字は 10 点ぶん null)。
 * - `Assets.load` が失敗しても例外を投げず、全点 null のまま。
 * - `Assets.load` が成功したら getter がそのテクスチャを返す
 *   (vi.resetModules + dynamic import でモジュール状態を分離する)。
 */
import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import type { Texture } from 'pixi.js'

vi.mock('pixi.js', () => ({
  Assets: {
    load: vi.fn(() => Promise.reject(new Error('load failed'))),
  },
  Texture: {
    from: vi.fn(() => ({ source: { wrapMode: '' } })),
  },
}))

import {
  getNixieBaseTexture,
  getNixieColonTexture,
  getNixieDigitTextures,
  getNixieDotTexture,
  getNixiePlusTexture,
  loadNixieTextures,
} from './nixie'

describe('nixie アートワーク (Issue #109)', () => {
  it('NXA-01: 未読み込みでは全点 null (数字は 10 点)', () => {
    expect(getNixieDigitTextures()).toHaveLength(10)
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
    expect(getNixieBaseTexture()).toBeNull()
  })

  it('NXA-02: 読み込み失敗でも例外を投げず全点 null のまま', async () => {
    await expect(loadNixieTextures()).resolves.toBeUndefined()
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
    expect(getNixieBaseTexture()).toBeNull()
  })

  it('NXA-03: 読み込み成功で getter がテクスチャを返す', async () => {
    vi.resetModules()
    const fake = { width: 96, height: 144 } as unknown as Texture
    vi.doMock('pixi.js', () => ({
      Assets: { load: vi.fn(() => Promise.resolve(fake)) },
      Texture: { from: vi.fn(() => ({ source: { wrapMode: '' } })) },
    }))
    const mod = await import('./nixie')
    await mod.loadNixieTextures()
    expect(mod.getNixieDigitTextures()).toHaveLength(10)
    expect(mod.getNixieDigitTextures().every(t => t === fake)).toBe(true)
    expect(mod.getNixiePlusTexture()).toBe(fake)
    expect(mod.getNixieColonTexture()).toBe(fake)
    expect(mod.getNixieDotTexture()).toBe(fake)
    expect(mod.getNixieBaseTexture()).toBe(fake)
    vi.doUnmock('pixi.js')
  })

  it('NXA-04: 1 点 (数字 3) だけ読み込みに失敗しても全体は解決し、その点だけ null になる', async () => {
    vi.resetModules()
    const fake = { width: 96, height: 144 } as unknown as Texture
    vi.doMock('pixi.js', () => ({
      Assets: {
        load: vi.fn((url: string) =>
          String(url).includes('nixie-digit-3')
            ? Promise.reject(new Error('digit 3 failed'))
            : Promise.resolve(fake)
        ),
      },
      Texture: { from: vi.fn(() => ({ source: { wrapMode: '' } })) },
    }))
    const mod = await import('./nixie')
    await expect(mod.loadNixieTextures()).resolves.toBeUndefined()
    const digits = mod.getNixieDigitTextures()
    expect(digits).toHaveLength(10)
    expect(digits[3]).toBeNull()
    digits.forEach((t, i) => {
      if (i !== 3) expect(t).toBe(fake)
    })
    expect(mod.getNixiePlusTexture()).toBe(fake)
    expect(mod.getNixieColonTexture()).toBe(fake)
    expect(mod.getNixieDotTexture()).toBe(fake)
    expect(mod.getNixieBaseTexture()).toBe(fake)
    vi.doUnmock('pixi.js')
  })

  it('NXA-04b: ドット 1 点だけ読み込みに失敗しても全体は解決し、その点だけ null になる (Issue #228)', async () => {
    vi.resetModules()
    const fake = { width: 96, height: 144 } as unknown as Texture
    vi.doMock('pixi.js', () => ({
      Assets: {
        load: vi.fn((url: string) =>
          String(url).includes('nixie-dot')
            ? Promise.reject(new Error('dot failed'))
            : Promise.resolve(fake)
        ),
      },
      Texture: { from: vi.fn(() => ({ source: { wrapMode: '' } })) },
    }))
    const mod = await import('./nixie')
    await expect(mod.loadNixieTextures()).resolves.toBeUndefined()
    expect(mod.getNixieDotTexture()).toBeNull()
    expect(mod.getNixieDigitTextures().every(t => t === fake)).toBe(true)
    expect(mod.getNixieColonTexture()).toBe(fake)
    vi.doUnmock('pixi.js')
  })

  it('NXA-05: 実ファイル 14 点の PNG 寸法 (グリフ 13 点は 96×144、台座は 512×89)', () => {
    const pngSize = (name: string): { width: number; height: number } => {
      const bytes = readFileSync(new URL(`./${name}`, import.meta.url))
      // PNG 署名と IHDR チャンク種別を確認してから寸法 (bytes 16..24) を読む。
      expect(Array.from(bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
      expect(String.fromCharCode(...bytes.subarray(12, 16))).toBe('IHDR')
      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength
      )
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    const glyphs = [
      ...Array.from({ length: 10 }, (_, i) => `nixie-digit-${i}.png`),
      'nixie-plus.png',
      'nixie-colon.png',
      'nixie-dot.png',
    ]
    for (const name of glyphs) {
      expect(pngSize(name)).toEqual({ width: 96, height: 144 })
    }
    expect(pngSize('nixie-base.png')).toEqual({ width: 512, height: 89 })
  })
})

// --- 実 PNG のデコード (Issue #188) ----------------------------------
// 依存を追加せず、IDAT チャンクを連結して zlib で展開し、行フィルタ
// (0–4) を戻す最小限のデコーダ。対象はこのリポジトリのアセット
// (8bit RGBA・非インターレース) に限る。

interface DecodedPng {
  width: number
  height: number
  /** RGBA 4 バイト/画素、行優先 (左上原点)。 */
  rgba: Uint8Array
}

function decodePng(bytes: Uint8Array): DecodedPng {
  expect(Array.from(bytes.subarray(0, 8))).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ])
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  const idat: Uint8Array[] = []
  let idatLength = 0
  for (let offset = 8; offset + 8 <= bytes.byteLength; ) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8)
      height = view.getUint32(offset + 12)
      // 8bit RGBA・非インターレース前提 (NXA-06 がヘッダでも固定する)。
      expect(data[8]).toBe(8)
      expect(data[9]).toBe(6)
      expect(data[12]).toBe(0)
    } else if (type === 'IDAT') {
      idat.push(data)
      idatLength += data.byteLength
    }
    offset += 8 + length + 4 // 長さ + 種別 + データ + CRC
  }
  const joined = new Uint8Array(idatLength)
  let joinedPos = 0
  for (const chunk of idat) {
    joined.set(chunk, joinedPos)
    joinedPos += chunk.byteLength
  }
  const raw = inflateSync(joined)
  const bpp = 4
  const stride = width * bpp
  const rgba = new Uint8Array(width * height * bpp)
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    if (pa <= pb && pa <= pc) return a
    if (pb <= pc) return b
    return c
  }
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const rowStart = y * stride
    const rawStart = y * (stride + 1) + 1
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? rgba[rowStart + i - bpp] : 0
      const b = y > 0 ? rgba[rowStart - stride + i] : 0
      const c = i >= bpp && y > 0 ? rgba[rowStart - stride + i - bpp] : 0
      const v = raw[rawStart + i]
      let out: number
      switch (filter) {
        case 0:
          out = v
          break
        case 1:
          out = v + a
          break
        case 2:
          out = v + b
          break
        case 3:
          out = v + Math.floor((a + b) / 2)
          break
        case 4:
          out = v + paeth(a, b, c)
          break
        default:
          throw new Error(`unknown PNG filter ${filter}`)
      }
      rgba[rowStart + i] = out & 0xff
    }
  }
  return { width, height, rgba }
}

function loadPng(name: string): { bytes: Uint8Array; png: DecodedPng } {
  const bytes = readFileSync(new URL(`./${name}`, import.meta.url))
  return { bytes, png: decodePng(bytes) }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function alphaAt(png: DecodedPng, x: number, y: number): number {
  return png.rgba[(y * png.width + x) * 4 + 3]
}

/** alpha が述語を満たす画素の割合 (全画素に対する fraction)。 */
function alphaFraction(png: DecodedPng, pred: (a: number) => boolean): number {
  let n = 0
  for (let i = 3; i < png.rgba.length; i += 4) {
    if (pred(png.rgba[i])) n++
  }
  return n / (png.width * png.height)
}

const GLYPH_FILES = [
  ...Array.from({ length: 10 }, (_, i) => `nixie-digit-${i}.png`),
  'nixie-plus.png',
  'nixie-colon.png',
]
const ALL_NIXIE_FILES = [...GLYPH_FILES, 'nixie-base.png']

describe('nixie アートワークの実ファイル検証 (Issue #188)', () => {
  it('NXA-06: 実ファイル 13 点は 8bit RGBA で、台座はバイト不変、グリフのサイズは 5–16KB の範囲', () => {
    for (const name of ALL_NIXIE_FILES) {
      const bytes = readFileSync(new URL(`./${name}`, import.meta.url))
      // IHDR データは byte 16 から: 幅 (16–19)・高さ (20–23) に続き、
      // byte 24 = ビット深度、byte 25 = 色種別 (6 = RGBA)。
      expect(bytes[24]).toBe(8)
      expect(bytes[25]).toBe(6)
    }
    // 台座は Issue #188 の再生成対象外で、バイト単位で不変のはず。
    const base = readFileSync(new URL('./nixie-base.png', import.meta.url))
    expect(sha256Hex(base)).toBe(
      'ef973fa078ca2881a35ed2a16da82113b85ccd8ed8728647e5a4e57f1a0ff7e3'
    )
    // グリフ 12 点のファイルサイズの tripwire (実測は約 10–12KB)。
    for (const name of GLYPH_FILES) {
      const size = readFileSync(
        new URL(`./${name}`, import.meta.url)
      ).byteLength
      expect(size).toBeGreaterThan(5 * 1024)
      expect(size).toBeLessThan(16 * 1024)
    }
  })

  it('NXA-07: 数字グリフの alpha 被覆率は読みやすさ優先の新原画の帯域にあり、12 点はすべて相異なる', () => {
    // 新原画の実測: 被覆率 (alpha > 16) 0.224–0.246、明るい芯
    // (alpha ≥ 180) 0.022–0.060。旧原画の被覆率は 0.429–0.471 で、
    // 下の帯域には入らない。
    for (let d = 0; d <= 9; d++) {
      const { png } = loadPng(`nixie-digit-${d}.png`)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.15)
      expect(coverage).toBeLessThanOrEqual(0.32)
      expect(alphaFraction(png, a => a >= 180)).toBeGreaterThanOrEqual(0.015)
    }
    // 記号は芯の明るさの条項なしで、被覆率だけを見る。
    for (const name of ['nixie-colon.png', 'nixie-plus.png']) {
      const { png } = loadPng(name)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.1)
      expect(coverage).toBeLessThanOrEqual(0.32)
    }
    // 12 点はすべて相異なるファイル (取り違え・複写の検出)。
    const hashes = GLYPH_FILES.map(name =>
      sha256Hex(readFileSync(new URL(`./${name}`, import.meta.url)))
    )
    expect(new Set(hashes).size).toBe(GLYPH_FILES.length)
  })

  it('NXA-08: コロンは alpha ≥ 128 でちょうど 2 成分 (上下のドット) になり、中央ドットは消えている', () => {
    const { png } = loadPng('nixie-colon.png')
    const { width, height } = png
    const seen = new Uint8Array(width * height)
    interface Component {
      area: number
      sumX: number
      sumY: number
    }
    const components: Component[] = []
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const start = y * width + x
        if (seen[start] || alphaAt(png, x, y) < 128) continue
        let area = 0
        let sumX = 0
        let sumY = 0
        const stack: [number, number][] = [[x, y]]
        seen[start] = 1
        while (stack.length > 0) {
          const [cx, cy] = stack.pop()!
          area++
          sumX += cx
          sumY += cy
          const neighbours: [number, number][] = [
            [cx + 1, cy],
            [cx - 1, cy],
            [cx, cy + 1],
            [cx, cy - 1],
          ]
          for (const [nx, ny] of neighbours) {
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
            const j = ny * width + nx
            if (!seen[j] && alphaAt(png, nx, ny) >= 128) {
              seen[j] = 1
              stack.push([nx, ny])
            }
          }
        }
        // 20px 未満の成分はノイズとして捨てる。
        if (area >= 20) components.push({ area, sumX, sumY })
      }
    }
    expect(components).toHaveLength(2)
    for (const c of components) expect(c.area).toBeGreaterThanOrEqual(20)
    const centres = components
      .map(c => ({ x: c.sumX / c.area, y: c.sumY / c.area }))
      .sort((a, b) => a.y - b.y)
    // 2 つのドットは縦に並び、x 中心はほぼ一致、y 中心は十分に離れる。
    expect(Math.abs(centres[0].x - centres[1].x)).toBeLessThanOrEqual(2)
    expect(Math.abs(centres[0].y - centres[1].y)).toBeGreaterThanOrEqual(30)
    // 中央ドットが消えていること: 中段の行には alpha ≥ 128 が無い。
    let maxMiddle = 0
    for (let y = 64; y <= 88; y++) {
      for (let x = 0; x < width; x++) {
        const a = alphaAt(png, x, y)
        if (a > maxMiddle) maxMiddle = a
      }
    }
    expect(maxMiddle).toBeLessThan(128)
  })

  it('NXA-09: 数字グリフの内容 bbox は全数字で x 範囲が一致し、y は全高に届く', () => {
    // bbox の規約: alpha > 16 の画素の最小/最大インデックス (両端含む)。
    // 全グリフが同一キャンバスへ管ごと中央配置されるため、管の x 範囲
    // は全数字で一致し、y は管が全高に届く (0..143) はず。
    interface Box {
      minX: number
      maxX: number
      minY: number
      maxY: number
    }
    const boxes: Box[] = []
    for (let d = 0; d <= 9; d++) {
      const { png } = loadPng(`nixie-digit-${d}.png`)
      let minX = png.width
      let maxX = -1
      let minY = png.height
      let maxY = -1
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          if (alphaAt(png, x, y) > 16) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      boxes.push({ minX, maxX, minY, maxY })
    }
    // x は ±1 px の許容を持つ: 管のガラス端の描画は数字ごとに約 1 px
    // ぶれるためで、このピンの目的は一様スケールのフィットの均一性で
    // あって、端の画素単位の一致ではない。y の全高は厳密に固定する。
    const minXSpread =
      Math.max(...boxes.map(box => box.minX)) -
      Math.min(...boxes.map(box => box.minX))
    const maxXSpread =
      Math.max(...boxes.map(box => box.maxX)) -
      Math.min(...boxes.map(box => box.maxX))
    expect(minXSpread).toBeLessThanOrEqual(1)
    expect(maxXSpread).toBeLessThanOrEqual(1)
    for (const box of boxes) {
      expect(box.minY).toBe(0)
      expect(box.maxY).toBe(143)
    }
  })
})
