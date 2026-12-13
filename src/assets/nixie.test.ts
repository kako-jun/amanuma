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
import { existsSync, readFileSync } from 'node:fs'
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
  getNixieColonTexture,
  getNixieDigitTextures,
  getNixieDotTexture,
  getNixiePlusTexture,
  loadNixieTextures,
} from './nixie'
import * as nixieModule from './nixie'

describe('nixie アートワーク (Issue #109)', () => {
  it('NXA-01: 未読み込みでは全点 null (数字は 10 点)', () => {
    expect(getNixieDigitTextures()).toHaveLength(10)
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
  })

  it('NXA-02: 読み込み失敗でも例外を投げず全点 null のまま', async () => {
    await expect(loadNixieTextures()).resolves.toBeUndefined()
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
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

  it('NXA-05: 実ファイルはグリフ 13 点のみで全点 96×144、台座ファイルは存在しない (Issue #241)', () => {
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
    // 台座 (Issue #241 で撤去): ファイル自体が存在しない。
    expect(
      existsSync(new URL('./nixie-base.png', import.meta.url).pathname)
    ).toBe(false)
  })

  it('NXA-11: 台座の getter は export されていない (Issue #241 でアセットはグリフのみ)', () => {
    expect(nixieModule).not.toHaveProperty('getNixieBaseTexture')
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
const ALL_NIXIE_FILES = [...GLYPH_FILES, 'nixie-dot.png']

describe('nixie アートワークの実ファイル検証 (Issue #188)', () => {
  it('NXA-06: 実ファイルはグリフ 13 点のみで 8bit RGBA、台座ファイルは無く、グリフのサイズは 4–16KB の範囲 (Issue #241 / #244 / #250)', () => {
    for (const name of ALL_NIXIE_FILES) {
      const bytes = readFileSync(new URL(`./${name}`, import.meta.url))
      // IHDR データは byte 16 から: 幅 (16–19)・高さ (20–23) に続き、
      // byte 24 = ビット深度、byte 25 = 色種別 (6 = RGBA)。
      expect(bytes[24]).toBe(8)
      expect(bytes[25]).toBe(6)
    }
    // 台座は Issue #241 で撤去済み: ファイルは存在しない。
    expect(
      existsSync(new URL('./nixie-base.png', import.meta.url).pathname)
    ).toBe(false)
    // グリフ 13 点のファイルサイズの tripwire。Issue #250 で
    // 管ガラスを除去しフィラメント + 影だけにしたため、実測は
    // 約 4.3–13.3KB (最小はドット 4,340B、最大は数字 8 の
    // 13,267B、13 点合計 125,766B) まで下がり、旧下限 5KB を
    // ドットが割った。帯域は実測に余裕を持たせて 4–16KB とする
    // (上限は肥大化の検出、下限は欠落・空ファイルの検出が目的)。
    for (const name of ALL_NIXIE_FILES) {
      const size = readFileSync(
        new URL(`./${name}`, import.meta.url)
      ).byteLength
      expect(size).toBeGreaterThan(4 * 1024)
      expect(size).toBeLessThan(16 * 1024)
    }
  })

  it('NXA-07: 数字グリフの alpha 被覆率はフィラメント + 影だけの新原画の帯域にあり、12 点はすべて相異なる (Issue #250)', () => {
    // Issue #250 再実測: 管ガラスを除去したため被覆率
    // (alpha > 16) は数字 0.159–0.321 (最小は数字 1 の 0.159、
    // 最大は数字 8 の 0.321) まで下がり、旧原画の数字
    // 0.410–0.524 とは重ならない。明るい芯 (alpha ≥ 180) は
    // 0.072–0.137 で、全数字が従来の下限条項 (≥ 0.04) を
    // 満たすことは変わらないので、その条項は維持する。
    for (let d = 0; d <= 9; d++) {
      const { png } = loadPng(`nixie-digit-${d}.png`)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.14)
      expect(coverage).toBeLessThanOrEqual(0.34)
      expect(alphaFraction(png, a => a >= 180)).toBeGreaterThanOrEqual(0.04)
    }
    // 記号は芯の明るさの条項なしで、被覆率だけを見る。
    // 実測: コロン 0.122、プラス 0.112。
    for (const name of ['nixie-colon.png', 'nixie-plus.png']) {
      const { png } = loadPng(name)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.09)
      expect(coverage).toBeLessThanOrEqual(0.15)
    }
    // ドットも被覆率だけを見る。実測 0.058 (旧原画は 0.235 で
    // この帯域から外れる)。
    const dot = loadPng('nixie-dot.png').png
    const dotCoverage = alphaFraction(dot, a => a > 16)
    expect(dotCoverage).toBeGreaterThanOrEqual(0.04)
    expect(dotCoverage).toBeLessThanOrEqual(0.08)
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

  it('NXA-09: 数字グリフのフィラメント芯 bbox は全数字で位置・大きさが揃う (Issue #250)', () => {
    // Issue #250 で管ガラスが無くなり、alpha > 16 の bbox は
    // もはや「管が全高・x 範囲一致」という前提で測れない。
    // そこで bbox の規約をフィラメント芯 (alpha ≥ 180) の
    // 画素の最小/最大インデックス (両端含む) に揃え直し、
    // 芯の位置・大きさの均一性を固定する。
    // 実測 (minX–maxX, minY–maxY, 高さ):
    //   0: 27–68, 27–126, 100 / 1: 36–52, 25–122, 98
    //   2: 28–69, 27–125, 99  / 3: 28–69, 27–125, 99
    //   4: 27–69, 28–123, 96  / 5: 28–69, 28–125, 98
    //   6: 27–69, 28–126, 99  / 7: 27–69, 28–123, 96
    //   8: 27–69, 27–125, 99  / 9: 27–69, 27–125, 99
    // 数字 1 は字形自体が細いため幅だけが狭く (17px)、高さと
    // y 位置は他と揃う。x 範囲の一致は 1 を除く太い数字同士で見る。
    interface Box {
      minX: number
      maxX: number
      minY: number
      maxY: number
      width: number
      height: number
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
          if (alphaAt(png, x, y) >= 180) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      boxes.push({
        minX,
        maxX,
        minY,
        maxY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
      })
    }
    // 全数字共通: 芯の y 位置と高さが揃う (実測 minY 25–28、
    // maxY 122–126、高さ 96–100)。
    for (const box of boxes) {
      expect(box.minY).toBeGreaterThanOrEqual(25)
      expect(box.minY).toBeLessThanOrEqual(28)
      expect(box.maxY).toBeGreaterThanOrEqual(122)
      expect(box.maxY).toBeLessThanOrEqual(126)
      expect(box.height).toBeGreaterThanOrEqual(96)
      expect(box.height).toBeLessThanOrEqual(100)
    }
    // 太い数字 (1 以外) 同士: 芯の x 範囲が一致する
    // (実測 minX 27–28 でばらつき 1、maxX 68–69 でばらつき 1)。
    const wide = boxes.filter((_, d) => d !== 1)
    const minXSpread =
      Math.max(...wide.map(box => box.minX)) -
      Math.min(...wide.map(box => box.minX))
    const maxXSpread =
      Math.max(...wide.map(box => box.maxX)) -
      Math.min(...wide.map(box => box.maxX))
    expect(minXSpread).toBeLessThanOrEqual(1)
    expect(maxXSpread).toBeLessThanOrEqual(1)
    // 数字 1: 芯幅は実測 17px、x 中心は実測 44 (太い数字の
    // 中心 47.5–48.5 に対し字形ぶん左寄り) の近傍にある。
    const one = boxes[1]
    expect(one.width).toBeGreaterThanOrEqual(15)
    expect(one.width).toBeLessThanOrEqual(19)
    expect((one.minX + one.maxX) / 2).toBeGreaterThanOrEqual(42)
    expect((one.minX + one.maxX) / 2).toBeLessThanOrEqual(46)
  })

  it('NXA-10: 数字 1 の明るい芯は 17px 以上に太く、全数字のフィラメント高さ占有率は 65% 以上 (Issue #244 の受入数値)', () => {
    // #244 の受入条件そのものを回帰ピンにする: 生成器のズームや
    // 拡幅が silently 消えると「1」が再び細くなって小さい表示行で
    // 読めなくなるため、実 PNG をデコードして直接測る。
    // 述語は生成側の実測と同じ alpha > 100 かつ R > 120。
    interface BrightBox {
      width: number
      height: number
    }
    const brightBox = (png: DecodedPng): BrightBox => {
      let minX = png.width
      let maxX = -1
      let minY = png.height
      let maxY = -1
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const i = (y * png.width + x) * 4
          if (png.rgba[i + 3] > 100 && png.rgba[i] > 120) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      return { width: maxX - minX + 1, height: maxY - minY + 1 }
    }
    // 数字 1 の明るい芯の幅: 実測 19px (旧原画は 11px)。
    const one = brightBox(loadPng('nixie-digit-1.png').png)
    expect(one.width).toBeGreaterThanOrEqual(17)
    // 全数字のフィラメント高さ占有率: 実測 98–102px / 144 =
    // 68–71% (旧原画は約 50%)。
    for (let d = 0; d <= 9; d++) {
      const box = brightBox(loadPng(`nixie-digit-${d}.png`).png)
      expect(box.height / 144).toBeGreaterThanOrEqual(0.65)
    }
  })

  it('NXA-12: 管ガラスの薄い非黒 alpha はほぼ残っていない (Issue #250)', () => {
    // Issue #250 で除去された管ガラスは、非黒の RGB を持つ薄い
    // alpha の広がりだった。焼き込まれた影は黒 (R = G = B = 0)
    // なので、薄い alpha のうち非黒の画素だけを数えれば、
    // フィラメントのハローや支持線などの残存分とガラスとを
    // 区別できる。測定定義: 0 < alpha ≤ 48 かつ
    // max(R, G, B) > 16 の画素の、全画素に対する割合。
    // 実測: 数字 (1 以外) 0.046–0.054、数字 1 は 0.119、
    // コロン 0.118、プラス 0.071、ドット 0.063 で最大 0.119。
    // 旧原画は数字 1 で 0.306、数字 8 で 0.197、ドットで
    // 0.179 と、この上限を大きく超える。
    for (const name of ALL_NIXIE_FILES) {
      const { png } = loadPng(name)
      let n = 0
      for (let i = 0; i < png.rgba.length; i += 4) {
        const a = png.rgba[i + 3]
        if (
          a > 0 &&
          a <= 48 &&
          Math.max(png.rgba[i], png.rgba[i + 1], png.rgba[i + 2]) > 16
        ) {
          n++
        }
      }
      expect(n / (png.width * png.height)).toBeLessThanOrEqual(0.14)
    }
  })

  it('NXA-13: フィラメント芯の右下に形に沿った黒い影が焼き込まれている (Issue #250)', () => {
    // 影は芯を offset (+3, +4) ずらしてぼかし 3・alpha ×0.55 で
    // 焼き込まれるため、黒い画素 (R・G・B とも ≤ 16 かつ
    // alpha > 16) のうち、右下方向を逆向きにたどると芯
    // (alpha ≥ 180) に届くものが大量に存在するはず。
    // 測定定義: 黒画素 (x, y) について dx ∈ [0, 6]・
    // dy ∈ [0, 7] のいずれかで (x − dx, y − dy) が芯画素に
    // なるものの数 (ぼかしで影が芯の輪郭より広がる分を含む)。
    // 実測: 数字 487–910、コロン 260、プラス 567、ドット 130。
    // 影の無い旧原画では数字 1 が 0、数字 8 が 1、ドットが 0。
    for (const name of ALL_NIXIE_FILES) {
      const { png } = loadPng(name)
      const core = new Set<number>()
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          if (alphaAt(png, x, y) >= 180) core.add(y * png.width + x)
        }
      }
      let shadow = 0
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const i = (y * png.width + x) * 4
          if (
            png.rgba[i + 3] <= 16 ||
            png.rgba[i] > 16 ||
            png.rgba[i + 1] > 16 ||
            png.rgba[i + 2] > 16
          ) {
            continue
          }
          let nearCore = false
          for (let dy = 0; dy <= 7 && !nearCore; dy++) {
            for (let dx = 0; dx <= 6 && !nearCore; dx++) {
              if (core.has((y - dy) * png.width + (x - dx))) {
                nearCore = true
              }
            }
          }
          if (nearCore) shadow++
        }
      }
      expect(shadow).toBeGreaterThanOrEqual(100)
    }
  })
})
