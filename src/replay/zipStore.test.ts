/**
 * 無圧縮 (STORE) ZIP ライタのテスト (Issue #346、観点 ZIP-01〜ZIP-09)。
 *
 * 出力バイト列を最小パーサで読み戻す: ローカルヘッダ列をオフセット
 * で辿り、セントラルディレクトリと EOCD を検証する。データ内に
 * `PK\x03\x04` を含むケース (ZIP-09) があるため署名走査は禁止。
 */
import { describe, expect, it } from 'vitest'
import { createStoreZip, crc32 } from './zipStore'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

interface ParsedLocal {
  offset: number
  versionNeeded: number
  flags: number
  method: number
  dosTime: number
  dosDate: number
  crc: number
  compressedSize: number
  originalSize: number
  name: string
  data: Uint8Array
}

interface ParsedCentral {
  offset: number
  signature: number
  localOffset: number
  name: string
}

interface ParsedZip {
  locals: ParsedLocal[]
  centrals: ParsedCentral[]
  centralStart: number
  eocd: {
    offset: number
    signature: number
    countDisk: number
    countTotal: number
    centralSize: number
    centralOffset: number
    commentLength: number
  }
}

function parseZip(bytes: Uint8Array): ParsedZip {
  const u16 = (off: number): number => bytes[off] | (bytes[off + 1] << 8)
  const u32 = (off: number): number =>
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  const locals: ParsedLocal[] = []
  let pos = 0
  while (u32(pos) === 0x04034b50) {
    const nameLen = u16(pos + 26)
    const extraLen = u16(pos + 28)
    const compressedSize = u32(pos + 18)
    const nameBytes = bytes.subarray(pos + 30, pos + 30 + nameLen)
    const dataStart = pos + 30 + nameLen + extraLen
    locals.push({
      offset: pos,
      versionNeeded: u16(pos + 4),
      flags: u16(pos + 6),
      method: u16(pos + 8),
      dosTime: u16(pos + 10),
      dosDate: u16(pos + 12),
      crc: u32(pos + 14),
      compressedSize,
      originalSize: u32(pos + 22),
      name: textDecoder.decode(nameBytes),
      data: bytes.subarray(dataStart, dataStart + compressedSize),
    })
    pos = dataStart + compressedSize
  }
  const centralStart = pos
  const centrals: ParsedCentral[] = []
  while (u32(pos) === 0x02014b50) {
    const nameLen = u16(pos + 28)
    const extraLen = u16(pos + 30)
    const commentLen = u16(pos + 32)
    centrals.push({
      offset: pos,
      signature: u32(pos),
      localOffset: u32(pos + 42),
      name: textDecoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen)),
    })
    pos += 46 + nameLen + extraLen + commentLen
  }
  const eocd = {
    offset: pos,
    signature: u32(pos),
    countDisk: u16(pos + 8),
    countTotal: u16(pos + 10),
    centralSize: u32(pos + 12),
    centralOffset: u32(pos + 16),
    commentLength: u16(pos + 20),
  }
  return { locals, centrals, centralStart, eocd }
}

describe('createStoreZip (ZIP-01〜ZIP-09)', () => {
  it('ZIP-01: 1 エントリのパースバック (署名・版 20・UTF-8 フラグ・STORE・DOS 日時・CRC・サイズ・名前・データ)', () => {
    const data = textEncoder.encode('hello zip')
    const zip = createStoreZip([{ name: 'a.txt', data }])
    const parsed = parseZip(zip)
    expect(parsed.locals).toHaveLength(1)
    const local = parsed.locals[0]
    expect(local.offset).toBe(0)
    // ローカル署名 0x04034b50 はパーサが辿れたこと自体で担保する。
    expect(local.versionNeeded).toBe(20)
    expect(local.flags).toBe(0x0800)
    expect(local.method).toBe(0)
    expect(local.dosTime).toBe(0)
    expect(local.dosDate).toBe(0x0021)
    expect(local.crc).toBe(crc32(data))
    expect(local.compressedSize).toBe(data.length)
    expect(local.originalSize).toBe(data.length)
    expect(local.name).toBe('a.txt')
    expect(local.data).toEqual(data)
  })

  it('ZIP-02: crc32 の標準ベクタ', () => {
    expect(crc32(new Uint8Array(0))).toBe(0)
    expect(crc32(textEncoder.encode('123456789'))).toBe(0xcbf43926)
    expect(crc32(textEncoder.encode('a'))).toBe(0xe8b7be43)
  })

  it('ZIP-03: セントラル / EOCD の整合 (オフセット・件数・サイズが実測と一致)', () => {
    const entries = [
      { name: 'one.gif', data: textEncoder.encode('111') },
      { name: 'two.gif', data: textEncoder.encode('22222') },
      { name: 'three.gif', data: new Uint8Array(0) },
    ]
    const zip = createStoreZip(entries)
    const parsed = parseZip(zip)
    expect(parsed.centrals).toHaveLength(3)
    for (let i = 0; i < entries.length; i++) {
      expect(parsed.centrals[i].signature).toBe(0x02014b50)
      expect(parsed.centrals[i].localOffset).toBe(parsed.locals[i].offset)
      expect(parsed.centrals[i].name).toBe(entries[i].name)
    }
    // EOCD は最終 22 バイト。
    expect(parsed.eocd.offset).toBe(zip.length - 22)
    expect(parsed.eocd.signature).toBe(0x06054b50)
    expect(parsed.eocd.countDisk).toBe(3)
    expect(parsed.eocd.countTotal).toBe(3)
    expect(parsed.eocd.centralOffset).toBe(parsed.centralStart)
    expect(parsed.eocd.centralSize).toBe(
      parsed.eocd.offset - parsed.centralStart
    )
    expect(parsed.eocd.commentLength).toBe(0)
  })

  it('ZIP-04: 複数エントリで順序が保持され、全エントリがパースバックで一致する', () => {
    const entries = [
      { name: 'b.txt', data: textEncoder.encode('second-name-first') },
      { name: 'a.txt', data: textEncoder.encode('x') },
      { name: 'c.bin', data: Uint8Array.from([9, 8, 7, 6, 5]) },
    ]
    const parsed = parseZip(createStoreZip(entries))
    expect(parsed.locals.map(l => l.name)).toEqual(entries.map(e => e.name))
    parsed.locals.forEach((local, i) => {
      expect(local.data).toEqual(entries[i].data)
      expect(local.crc).toBe(crc32(entries[i].data))
    })
  })

  it('ZIP-05: エントリ 0 件では出力は EOCD のみ 22 バイト', () => {
    const zip = createStoreZip([])
    expect(zip).toHaveLength(22)
    const parsed = parseZip(zip)
    expect(parsed.locals).toHaveLength(0)
    expect(parsed.centrals).toHaveLength(0)
    expect(parsed.eocd.offset).toBe(0)
    expect(parsed.eocd.countTotal).toBe(0)
    expect(parsed.eocd.centralSize).toBe(0)
    expect(parsed.eocd.centralOffset).toBe(0)
  })

  it('ZIP-06: 空データエントリは CRC 0・サイズ 0 でパースバックが空', () => {
    const zip = createStoreZip([{ name: 'empty', data: new Uint8Array(0) }])
    const parsed = parseZip(zip)
    expect(parsed.locals).toHaveLength(1)
    expect(parsed.locals[0].crc).toBe(0)
    expect(parsed.locals[0].compressedSize).toBe(0)
    expect(parsed.locals[0].originalSize).toBe(0)
    expect(parsed.locals[0].data).toHaveLength(0)
  })

  it('ZIP-07: 決定性 (同一入力 2 回でバイト完全一致)', () => {
    const entries = [
      { name: 'x.gif', data: textEncoder.encode('deterministic') },
      { name: 'y.gif', data: Uint8Array.from([1, 2, 3]) },
    ]
    expect(createStoreZip(entries)).toEqual(createStoreZip(entries))
  })

  it('ZIP-08: 日本語ファイル名は名前長が UTF-8 バイト長で、フラグ bit11 が立ち、元の名前に戻る', () => {
    const name = 'あまぬま-クリップ.gif'
    const data = textEncoder.encode('data')
    const zip = createStoreZip([{ name, data }])
    const parsed = parseZip(zip)
    const local = parsed.locals[0]
    expect(local.flags & 0x0800).toBe(0x0800)
    expect(local.name).toBe(name)
    // 名前長フィールド (ローカルヘッダ offset 26) は UTF-8 バイト長。
    const nameLen = zip[26] | (zip[27] << 8)
    expect(nameLen).toBe(textEncoder.encode(name).length)
    expect(nameLen).toBeGreaterThan(name.length)
    expect(local.data).toEqual(data)
  })

  it('ZIP-09: 全バイト値と PK 署名様バイト列を含むデータでもオフセット辿りで正確に復元される', () => {
    const tricky = new Uint8Array(256 + 8)
    for (let i = 0; i < 256; i++) tricky[i] = i
    // 'PK\x03\x04' と 'PK\x01\x02' の様な並びをデータ末尾にも置く。
    tricky.set([0x50, 0x4b, 0x03, 0x04, 0x50, 0x4b, 0x01, 0x02], 256)
    const entries = [
      { name: 'tricky.bin', data: tricky },
      { name: 'after.txt', data: textEncoder.encode('after') },
    ]
    const parsed = parseZip(createStoreZip(entries))
    expect(parsed.locals).toHaveLength(2)
    expect(parsed.locals[0].data).toEqual(tricky)
    expect(parsed.locals[1].name).toBe('after.txt')
    expect(parsed.locals[1].data).toEqual(entries[1].data)
    expect(parsed.eocd.countTotal).toBe(2)
  })
})
