/**
 * GIF89a エンコーダのテスト (Issue #346、観点 GE-01〜GE-17)。
 *
 * 出力バイト列を最小 GIF パーサで構造的に読み戻し (サブブロックを
 * 辿る。バイト走査でのフレーム数カウントはしない)、LZW はテスト内
 * デコーダで往復復元して検証する。デコーダは GIF 標準の追随規則
 * (符号サイズ拡張・辞書リセット・KwKwK) で実装し、実装側の都合に
 * 合わせて曲げない。
 */
import { describe, expect, it } from 'vitest'
import {
  buildPalette,
  encodeGif,
  encodeGifAsync,
  mapPixelsToPalette,
} from './gifEncoder'

// ----------------------------------------------------------------------
// 最小 GIF パーサ (構造パース)
// ----------------------------------------------------------------------

interface ParsedFrame {
  gceDelayCs: number | null
  left: number
  top: number
  width: number
  height: number
  packed: number
  minCodeSize: number
  /** LZW データサブブロックの長さ列 (終端 0 は含まない)。 */
  subBlockLengths: number[]
  data: Uint8Array
}

interface ParsedGif {
  header: string
  width: number
  height: number
  packed: number
  background: number
  aspect: number
  gct: Uint8Array
  /** GCT の直後に現れるアプリ拡張の生バイト列 (無ければ null)。 */
  netscapeRaw: Uint8Array | null
  frames: ParsedFrame[]
  /** トレーラ (0x3B) の位置。 */
  trailerOffset: number
  totalLength: number
}

function parseGif(bytes: Uint8Array): ParsedGif {
  const u16 = (off: number): number => bytes[off] | (bytes[off + 1] << 8)
  let pos = 0
  const header = String.fromCharCode(...bytes.subarray(0, 6))
  pos = 6
  const width = u16(pos)
  const height = u16(pos + 2)
  const packed = bytes[pos + 4]
  const background = bytes[pos + 5]
  const aspect = bytes[pos + 6]
  pos += 7
  let gct: Uint8Array = new Uint8Array(0)
  if (packed & 0x80) {
    const gctSize = 3 * 2 ** ((packed & 0x07) + 1)
    gct = bytes.subarray(pos, pos + gctSize)
    pos += gctSize
  }
  const frames: ParsedFrame[] = []
  let netscapeRaw: Uint8Array | null = null
  let pendingDelay: number | null = null
  let trailerOffset = -1
  while (pos < bytes.length) {
    const marker = bytes[pos]
    if (marker === 0x3b) {
      trailerOffset = pos
      pos++
      break
    }
    if (marker === 0x21) {
      // 拡張: ラベル + サブブロック列。
      const label = bytes[pos + 1]
      const extStart = pos
      pos += 2
      const chunks: number[] = []
      while (pos < bytes.length) {
        const len = bytes[pos]
        pos++
        if (len === 0) break
        for (let i = 0; i < len; i++) chunks.push(bytes[pos + i])
        pos += len
      }
      if (label === 0xff && frames.length === 0) {
        netscapeRaw = bytes.subarray(extStart, pos)
      }
      if (label === 0xf9) {
        // GCE: 固定 4 バイトブロック (packed, delayLE, transIndex)。
        pendingDelay = chunks[1] | (chunks[2] << 8)
      }
      continue
    }
    if (marker === 0x2c) {
      const left = u16(pos + 1)
      const top = u16(pos + 3)
      const w = u16(pos + 5)
      const h = u16(pos + 7)
      const fpacked = bytes[pos + 9]
      pos += 10
      const minCodeSize = bytes[pos]
      pos++
      const subBlockLengths: number[] = []
      const dataChunks: number[] = []
      while (pos < bytes.length) {
        const len = bytes[pos]
        pos++
        if (len === 0) break
        subBlockLengths.push(len)
        for (let i = 0; i < len; i++) dataChunks.push(bytes[pos + i])
        pos += len
      }
      frames.push({
        gceDelayCs: pendingDelay,
        left,
        top,
        width: w,
        height: h,
        packed: fpacked,
        minCodeSize,
        subBlockLengths,
        data: Uint8Array.from(dataChunks),
      })
      pendingDelay = null
      continue
    }
    throw new Error(
      `unknown GIF block marker 0x${marker.toString(16)} at ${pos}`
    )
  }
  return {
    header,
    width,
    height,
    packed,
    background,
    aspect,
    gct,
    netscapeRaw,
    frames,
    trailerOffset,
    totalLength: bytes.length,
  }
}

// ----------------------------------------------------------------------
// 最小 LZW デコーダ (GIF 標準の追随規則)
// ----------------------------------------------------------------------

/**
 * GIF LZW を復号する。符号は LSB ファースト。デコーダはエンコーダ
 * より 1 エントリ遅れて辞書を育てるため、符号サイズは「次に割り
 * 当てるコードが現符号サイズの上限 (2^codeSize) に達したら次の
 * 符号から 1 ビット広げる」規則で追随する。辞書が 4096 に達する
 * 前にエンコーダが出すクリアコードでリセットされる前提。
 */
function lzwDecode(
  data: Uint8Array,
  minCodeSize: number,
  expectedLength: number
): number[] {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let bitPos = 0
  const readCode = (size: number): number | null => {
    if (bitPos + size > data.length * 8) return null
    let value = 0
    for (let i = 0; i < size; i++) {
      const bitIndex = bitPos + i
      const bit = (data[bitIndex >> 3] >> (bitIndex & 7)) & 1
      value |= bit << i
    }
    bitPos += size
    return value
  }
  let dict: (number[] | null)[] = []
  let nextCode = eoiCode + 1
  let codeSize = minCodeSize + 1
  const reset = (): void => {
    dict = []
    for (let i = 0; i < clearCode; i++) dict.push([i])
    dict.push(null) // clear
    dict.push(null) // eoi
    nextCode = eoiCode + 1
    codeSize = minCodeSize + 1
  }
  reset()
  const out: number[] = []
  let prev: number[] | null = null
  for (let guard = 0; guard < data.length * 8 + 16; guard++) {
    const code = readCode(codeSize)
    if (code === null) break
    if (code === clearCode) {
      reset()
      prev = null
      continue
    }
    if (code === eoiCode) break
    let entry: number[]
    if (prev === null) {
      const first = dict[code]
      if (!first) throw new Error(`first code ${code} not in dictionary`)
      entry = first
    } else if (code < nextCode && dict[code]) {
      entry = dict[code]!
    } else if (code === nextCode) {
      // KwKwK: まだ辞書に無いコード = prev + prev の先頭。
      entry = [...prev, prev[0]]
    } else {
      throw new Error(`code ${code} exceeds dictionary (next=${nextCode})`)
    }
    out.push(...entry)
    if (prev !== null) {
      dict[nextCode] = [...prev, entry[0]]
      nextCode++
      if (nextCode === 1 << codeSize && codeSize < 12) codeSize++
    }
    prev = entry
    if (out.length >= expectedLength) break
  }
  return out
}

function decodeFrame(frame: ParsedFrame): number[] {
  return lzwDecode(frame.data, frame.minCodeSize, frame.width * frame.height)
}

// ----------------------------------------------------------------------
// fixture
// ----------------------------------------------------------------------

function solidPixels(
  width: number,
  height: number,
  rgb: [number, number, number],
  alpha = 255
): Uint8ClampedArray {
  const px = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    px[i * 4] = rgb[0]
    px[i * 4 + 1] = rgb[1]
    px[i * 4 + 2] = rgb[2]
    px[i * 4 + 3] = alpha
  }
  return px
}

describe('GIF エンコーダの構造 (GE-01〜GE-04, GE-08)', () => {
  const width = 4
  const height = 3
  const pixels = solidPixels(width, height, [200, 30, 60])
  const palette = buildPalette(pixels, width, height)
  const indices = mapPixelsToPalette(pixels, palette)
  const gif = encodeGif([indices], width, height, palette, 10)

  it('GE-01: 先頭構造 (GIF89a / LSD / パックト 0xF7 / GCT がパレットとバイト一致)', () => {
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a')
    expect(gif[6] | (gif[7] << 8)).toBe(width)
    expect(gif[8] | (gif[9] << 8)).toBe(height)
    expect(gif[10]).toBe(0xf7)
    expect(gif[11]).toBe(0)
    expect(gif[12]).toBe(0)
    expect(gif.subarray(13, 13 + 768)).toEqual(palette)
    const parsed = parseGif(gif)
    expect(parsed.header).toBe('GIF89a')
    expect(parsed.gct).toEqual(palette)
  })

  it('GE-02: GCT 直後に NETSCAPE2.0 拡張 (無限ループ) がある', () => {
    const parsed = parseGif(gif)
    expect(parsed.netscapeRaw).not.toBeNull()
    const expected = [
      0x21,
      0xff,
      0x0b,
      ...'NETSCAPE2.0'.split('').map(c => c.charCodeAt(0)),
      0x03,
      0x01,
      0x00,
      0x00,
      0x00,
    ]
    expect([...parsed.netscapeRaw!]).toEqual(expected)
    // 生バイト位置でも GCT (13 + 768) の直後にある。
    expect(gif[13 + 768]).toBe(0x21)
    expect(gif[13 + 768 + 1]).toBe(0xff)
    expect(gif[13 + 768 + 2]).toBe(0x0b)
  })

  it('GE-03: フレームごとに GCE が 1 つずつ、遅延は引数 delayCs 通り', () => {
    const two = encodeGif([indices, indices], width, height, palette, 37)
    const parsed = parseGif(two)
    expect(parsed.frames).toHaveLength(2)
    for (const frame of parsed.frames) {
      expect(frame.gceDelayCs).toBe(37)
    }
    // GCE の生バイト形: 21 F9 04 00 <delayLE> 00 00。
    const gceAt = 13 + 768 + 19 // ヘッダ + GCT + NETSCAPE 拡張 (19 バイト)
    expect([...gif.subarray(gceAt, gceAt + 8)]).toEqual([
      0x21, 0xf9, 0x04, 0x00, 10, 0x00, 0x00, 0x00,
    ])
  })

  it('GE-04: 末尾バイトは 0x3B で、後に余分なバイトはない', () => {
    const parsed = parseGif(gif)
    expect(gif[gif.length - 1]).toBe(0x3b)
    expect(parsed.trailerOffset).toBe(gif.length - 1)
    expect(parsed.totalLength).toBe(gif.length)
  })

  it('GE-08: Image Descriptor は 0x2C・left/top=0・幅高さ一致・パックト 0・最小符号サイズ 8', () => {
    const parsed = parseGif(gif)
    expect(parsed.frames).toHaveLength(1)
    const frame = parsed.frames[0]
    expect(frame.left).toBe(0)
    expect(frame.top).toBe(0)
    expect(frame.width).toBe(width)
    expect(frame.height).toBe(height)
    expect(frame.packed).toBe(0)
    expect(frame.minCodeSize).toBe(8)
  })
})

describe('GIF LZW 往復 (GE-05〜GE-07, GE-16)', () => {
  it('GE-05: 単色フレーム (KwKwK) が元のインデックス列に完全復元される', () => {
    const width = 32
    const height = 32
    const indices = new Uint8Array(width * height).fill(7)
    const palette = new Uint8Array(768)
    const gif = encodeGif([indices], width, height, palette, 10)
    const parsed = parseGif(gif)
    expect(decodeFrame(parsed.frames[0])).toEqual([...indices])
  })

  it('GE-06: 決定的疑似パターンが完全復元される', () => {
    const width = 64
    const height = 64
    const indices = new Uint8Array(width * height)
    for (let i = 0; i < indices.length; i++) {
      indices[i] = (i * 7 + (i >> 3)) & 0xff
    }
    const palette = new Uint8Array(768)
    const gif = encodeGif([indices], width, height, palette, 10)
    const parsed = parseGif(gif)
    expect(decodeFrame(parsed.frames[0])).toEqual([...indices])
  })

  it('GE-07: LCG 疑似乱数大容量でクリアコード (辞書リセット) を跨いでも完全復元される', () => {
    const width = 200
    const height = 200
    const indices = new Uint8Array(width * height)
    let seed = 0x12345678
    for (let i = 0; i < indices.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      indices[i] = (seed >> 16) & 0xff
    }
    const palette = new Uint8Array(768)
    const gif = encodeGif([indices], width, height, palette, 10)
    const parsed = parseGif(gif)
    const frame = parsed.frames[0]
    // サブブロック構造: 各ブロック長は 255 以下で 0 終端 (パーサが
    // 辿り切れていることが前提)。
    expect(frame.subBlockLengths.length).toBeGreaterThan(1)
    for (const len of frame.subBlockLengths) {
      expect(len).toBeGreaterThan(0)
      expect(len).toBeLessThanOrEqual(255)
    }
    expect(decodeFrame(frame)).toEqual([...indices])
  })

  it('GE-16: 複数フレーム (異なる単色 3 枚) でフレーム順と各フレーム長が保持される', () => {
    const width = 8
    const height = 5
    const frames = [1, 2, 3].map(v => new Uint8Array(width * height).fill(v))
    const palette = new Uint8Array(768)
    const gif = encodeGif(frames, width, height, palette, 10)
    const parsed = parseGif(gif)
    expect(parsed.frames).toHaveLength(3)
    parsed.frames.forEach((frame, i) => {
      const decoded = decodeFrame(frame)
      expect(decoded).toHaveLength(width * height)
      expect(decoded).toEqual([...frames[i]])
    })
  })
})

describe('GIF エンコーダの決定性と非同期版 (GE-09, GE-15, GE-17)', () => {
  it('GE-09: encodeGif / buildPalette / mapPixelsToPalette は同一入力でバイト完全一致', () => {
    const width = 16
    const height = 16
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4] = (i * 37) & 0xff
      pixels[i * 4 + 1] = (i * 91) & 0xff
      pixels[i * 4 + 2] = (i * 53) & 0xff
      pixels[i * 4 + 3] = 255
    }
    const p1 = buildPalette(pixels, width, height)
    const p2 = buildPalette(pixels, width, height)
    expect(p2).toEqual(p1)
    const m1 = mapPixelsToPalette(pixels, p1)
    const m2 = mapPixelsToPalette(pixels, p1)
    expect(m2).toEqual(m1)
    const g1 = encodeGif([m1], width, height, p1, 10)
    const g2 = encodeGif([m1], width, height, p1, 10)
    expect(g2).toEqual(g1)
  })

  it('GE-15: encodeGifAsync の出力は encodeGif とバイト完全一致し、yieldFn がフレーム数だけ呼ばれる', async () => {
    const width = 8
    const height = 8
    const frames = [0, 1, 2].map(v => new Uint8Array(width * height).fill(v))
    const palette = new Uint8Array(768)
    const sync = encodeGif(frames, width, height, palette, 10)
    let yields = 0
    const asyncGif = await encodeGifAsync(
      frames,
      width,
      height,
      palette,
      10,
      async () => {
        yields++
      }
    )
    expect(asyncGif).toEqual(sync)
    expect(yields).toBe(frames.length)
  })

  it('GE-17: 遅延境界 delayCs=0 と 65535 が GCE 遅延フィールドにそのまま LE で書かれる', () => {
    const indices = new Uint8Array(4).fill(0)
    const palette = new Uint8Array(768)
    const zero = parseGif(encodeGif([indices], 2, 2, palette, 0))
    expect(zero.frames[0].gceDelayCs).toBe(0)
    const max = parseGif(encodeGif([indices], 2, 2, palette, 65535))
    expect(max.frames[0].gceDelayCs).toBe(65535)
    // 生バイトでも LE (FF FF) を確認する。
    const gifMax = encodeGif([indices], 2, 2, palette, 65535)
    const gceAt = 13 + 768 + 19
    expect(gifMax[gceAt + 4]).toBe(0xff)
    expect(gifMax[gceAt + 5]).toBe(0xff)
  })
})

describe('パレットと写像 (GE-10〜GE-14)', () => {
  it('GE-10: 異なる色が 256 色以下なら各原色がパレット内にあり、写像後の色が原色と完全一致する', () => {
    const colors: [number, number, number][] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [12, 34, 56],
      [200, 210, 220],
    ]
    const width = 5
    const height = 2
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      const [r, g, b] = colors[i % colors.length]
      pixels[i * 4] = r
      pixels[i * 4 + 1] = g
      pixels[i * 4 + 2] = b
      pixels[i * 4 + 3] = 255
    }
    const palette = buildPalette(pixels, width, height)
    const paletteColors = new Set<string>()
    for (let p = 0; p < 256; p++) {
      paletteColors.add(
        `${palette[p * 3]},${palette[p * 3 + 1]},${palette[p * 3 + 2]}`
      )
    }
    for (const [r, g, b] of colors) {
      expect(paletteColors.has(`${r},${g},${b}`)).toBe(true)
    }
    const mapped = mapPixelsToPalette(pixels, palette)
    for (let i = 0; i < width * height; i++) {
      const p = mapped[i]
      expect([palette[p * 3], palette[p * 3 + 1], palette[p * 3 + 2]]).toEqual([
        pixels[i * 4],
        pixels[i * 4 + 1],
        pixels[i * 4 + 2],
      ])
    }
  })

  it('GE-11: 色数が 256 を超えてもパレットは 768 バイト・写像は全て <256 で、実在色は距離 0 の最小インデックスへ行く', () => {
    const width = 30
    const height = 10 // 300 ピクセル = 300 色 (全て異なる)
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      pixels[i * 4] = i & 0xff
      pixels[i * 4 + 1] = (i >> 8) & 0xff
      pixels[i * 4 + 2] = (i * 7) & 0xff
      pixels[i * 4 + 3] = 255
    }
    const palette = buildPalette(pixels, width, height)
    expect(palette).toHaveLength(768)
    const mapped = mapPixelsToPalette(pixels, palette)
    for (const idx of mapped) expect(idx).toBeLessThan(256)
    // パレットに実在する色のピクセルは、その色の最小インデックスへ。
    const firstIndexOfColor = new Map<string, number>()
    for (let p = 0; p < 256; p++) {
      const key = `${palette[p * 3]},${palette[p * 3 + 1]},${palette[p * 3 + 2]}`
      if (!firstIndexOfColor.has(key)) firstIndexOfColor.set(key, p)
    }
    let checked = 0
    for (let i = 0; i < width * height; i++) {
      const key = `${pixels[i * 4]},${pixels[i * 4 + 1]},${pixels[i * 4 + 2]}`
      const expected = firstIndexOfColor.get(key)
      if (expected !== undefined) {
        expect(mapped[i]).toBe(expected)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('GE-12: 写像の同点では小さいインデックスを選ぶ', () => {
    const palette = new Uint8Array(768)
    // 同じ色 (10, 20, 30) をインデックス 5 と 2 に置く。
    for (const p of [5, 2]) {
      palette[p * 3] = 10
      palette[p * 3 + 1] = 20
      palette[p * 3 + 2] = 30
    }
    const pixels = new Uint8ClampedArray([10, 20, 30, 255])
    expect(mapPixelsToPalette(pixels, palette)[0]).toBe(2)
  })

  it('GE-13: アルファは無視される (RGB 同一・アルファのみ異なるピクセルは同じインデックス)', () => {
    const pixels = new Uint8ClampedArray([
      100, 150, 200, 0, 100, 150, 200, 128, 100, 150, 200, 255,
    ])
    const palette = buildPalette(pixels, 3, 1)
    const mapped = mapPixelsToPalette(pixels, palette)
    expect(mapped[0]).toBe(mapped[1])
    expect(mapped[1]).toBe(mapped[2])
  })

  it('GE-14: 空入力ではパレットは 768 バイト全 0、encodeGif([]) はイメージディスクリプタ 0 個でパースできる', () => {
    const palette = buildPalette(new Uint8Array(0), 0, 0)
    expect(palette).toHaveLength(768)
    expect(palette.every(v => v === 0)).toBe(true)
    const gif = encodeGif([], 4, 4, palette, 10)
    const parsed = parseGif(gif)
    expect(parsed.header).toBe('GIF89a')
    expect(parsed.netscapeRaw).not.toBeNull()
    expect(parsed.frames).toHaveLength(0)
    expect(parsed.trailerOffset).toBe(gif.length - 1)
  })
})

describe('GIF エンコーダの入力正規化 (GE-18〜GE-22, Issue #346 レビュー S2 / N3)', () => {
  it('GE-18: パレットが 768 バイト未満 (3 色分) では GCT は 768 バイトに 0 埋めされ、先頭は渡した色と一致し、通常の GIF としてパース・復号できる', () => {
    const width = 2
    const height = 2
    // 3 色分 = 9 バイトだけのパレット。
    const shortPalette = new Uint8Array([
      255, 0, 0, 0, 255, 0, 0, 0, 255,
    ])
    const indices = new Uint8Array([0, 1, 2, 0])
    const gif = encodeGif([indices], width, height, shortPalette, 10)
    const parsed = parseGif(gif)
    // ヘッダは 256 色 GCT (768 バイト) を宣言し、実バイトも 768 ある。
    expect(parsed.packed).toBe(0xf7)
    expect(parsed.gct).toHaveLength(768)
    // 先頭 9 バイトは渡した色と一致し、残りは全て 0 埋め。
    expect(parsed.gct.subarray(0, shortPalette.length)).toEqual(shortPalette)
    expect(
      [...parsed.gct.subarray(shortPalette.length)].every(v => v === 0)
    ).toBe(true)
    // 通常の GIF として最後まで読め、フレームも復号できる。
    expect(parsed.frames).toHaveLength(1)
    expect(parsed.trailerOffset).toBe(gif.length - 1)
    expect(decodeFrame(parsed.frames[0])).toEqual([...indices])
  })

  it('GE-19: パレットが 768 バイト超では先頭 768 バイトに切り詰められて書かれる', () => {
    const width = 2
    const height = 2
    const longPalette = new Uint8Array(1000)
    for (let i = 0; i < longPalette.length; i++) {
      longPalette[i] = (i * 7 + 3) & 0xff
    }
    const indices = new Uint8Array([3, 2, 1, 0])
    const gif = encodeGif([indices], width, height, longPalette, 10)
    const parsed = parseGif(gif)
    expect(parsed.gct).toHaveLength(768)
    expect(parsed.gct).toEqual(longPalette.subarray(0, 768))
    // 切り詰めた分が後ろへ漏れていない (パースが正常に完走する)。
    expect(parsed.frames).toHaveLength(1)
    expect(parsed.trailerOffset).toBe(gif.length - 1)
    expect(decodeFrame(parsed.frames[0])).toEqual([...indices])
  })

  it('GE-20: フレームのインデックス列が width×height より短いと 0 埋めされ、長いと切り詰められる', () => {
    const width = 4
    const height = 3 // 12 ピクセル
    const palette = new Uint8Array(768)
    // 短い (3 要素): 復号すると末尾が 0 で埋まる。
    const shortGif = encodeGif(
      [new Uint8Array([5, 5, 5])],
      width,
      height,
      palette,
      10
    )
    const shortDecoded = decodeFrame(parseGif(shortGif).frames[0])
    expect(shortDecoded).toHaveLength(width * height)
    expect(shortDecoded).toEqual([5, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    // 長い (20 要素): 先頭 width×height ぶんに切り詰められる。
    const longFrame = new Uint8Array(20)
    for (let i = 0; i < longFrame.length; i++) longFrame[i] = (i * 3 + 1) & 0xff
    const longGif = encodeGif([longFrame], width, height, palette, 10)
    const longDecoded = decodeFrame(parseGif(longGif).frames[0])
    expect(longDecoded).toHaveLength(width * height)
    expect(longDecoded).toEqual([...longFrame.subarray(0, width * height)])
  })

  it('GE-21: encodeGifAsync でも同じ正規化が効く (短いパレット + 短いフレームで同期版とバイト一致)', async () => {
    const width = 4
    const height = 3
    const shortPalette = new Uint8Array([10, 20, 30, 40, 50, 60])
    const shortFrame = new Uint8Array([1, 1])
    const sync = encodeGif([shortFrame], width, height, shortPalette, 10)
    const asyncGif = await encodeGifAsync(
      [shortFrame],
      width,
      height,
      shortPalette,
      10,
      async () => {}
    )
    expect(asyncGif).toEqual(sync)
    const parsed = parseGif(asyncGif)
    expect(parsed.gct).toHaveLength(768)
    expect(parsed.gct.subarray(0, shortPalette.length)).toEqual(shortPalette)
    expect(decodeFrame(parsed.frames[0])).toEqual([
      1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
  })

  it('GE-22: N3: buildPalette は width×height より短い pixels を実長ぶんだけで処理し、不足分を黒で埋めた場合と結果が変わる', () => {
    // 2×2 = 4 ピクセルぶんの寸法に対し、赤 1 ピクセル分だけ渡す。
    // 実長だけで作れば唯一の箱の平均は赤そのものになり、パレットは
    // [赤, 0, 0, ...] になる。不足分を黒で埋めると median-cut が
    // 黒の箱を先に並べ、赤は 3 番目へ回るため、両者は変わる。
    const shortPixels = new Uint8Array([255, 0, 0, 255])
    const palette = buildPalette(shortPixels, 2, 2)
    expect(palette).toHaveLength(768)
    expect([...palette.subarray(0, 3)]).toEqual([255, 0, 0])
    expect([...palette.subarray(3)].every(v => v === 0)).toBe(true)
    // 実長ちょうどの入力 (1×1 の赤) と完全に一致することも固定する。
    expect(palette).toEqual(buildPalette(shortPixels, 1, 1))
    // 参考: 黒で埋めた 4 ピクセル入力では先頭が黒になり赤は 3 番目
    // (上の固定が「埋める実装」でも通ってしまう固定になっていない
    // ことの担保)。
    const padded = buildPalette(
      new Uint8Array([
        255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255,
      ]),
      2,
      2
    )
    expect([...padded.subarray(0, 3)]).toEqual([0, 0, 0])
    expect([...padded.subarray(6, 9)]).toEqual([255, 0, 0])
    expect(padded).not.toEqual(palette)
  })
})
