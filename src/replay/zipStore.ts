/**
 * 無圧縮 (STORE) ZIP ライタ (Issue #346、ハイライト一括シェアの
 * フォールバック用)。
 *
 * DOM 非依存の純粋モジュール。複数ファイルの連続ダウンロードは
 * ブラウザに止められやすいため、一括書き出しは ZIP 1 ファイルに
 * まとめる。GIF は再圧縮がほぼ効かないため、圧縮なし (STORE) で
 * 実質そのままのサイズになる。依存パッケージは追加しない。
 *
 * 決定的な出力: 時刻は DOS 日時の最小値 (1980-01-01 00:00:00) に
 * 固定し、現在時刻は使わない。同じ入力からは常に同じバイト列が
 * 得られる。
 */

/** CRC32 のテーブル (多項式 0xEDB88320)。 */
const CRC32_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

/** CRC32 を計算する (純粋関数)。 */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const textEncoder = new TextEncoder()

/** DOS 日時 (1980-01-01 00:00:00、決定性のため固定)。 */
const DOS_TIME = 0
const DOS_DATE = (0 << 9) | (1 << 5) | 1

/**
 * STORE 形式の ZIP バイト列を作る (純粋関数、Issue #346)。
 * ローカルヘッダ列 + セントラルディレクトリ + 終端レコード。
 * ファイル名は UTF-8 で書き、汎用フラグの UTF-8 ビットを立てる。
 */
export function createStoreZip(
  entries: { name: string; data: Uint8Array }[]
): Uint8Array {
  const bytes: number[] = []
  const push = (...values: number[]): void => {
    for (const v of values) bytes.push(v & 0xff)
  }
  const push16 = (v: number): void => push(v & 0xff, (v >> 8) & 0xff)
  const push32 = (v: number): void => {
    push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff)
  }
  const pushBytes = (data: Uint8Array): void => {
    for (const v of data) bytes.push(v)
  }
  const centrals: {
    nameBytes: Uint8Array
    crc: number
    size: number
    localOffset: number
  }[] = []
  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name)
    const crc = crc32(entry.data)
    const localOffset = bytes.length
    // ローカルファイルヘッダ。
    push32(0x04034b50)
    push16(20) // 展開に必要な版
    push16(0x0800) // UTF-8 ファイル名
    push16(0) // 圧縮方式 0 = STORE
    push16(DOS_TIME)
    push16(DOS_DATE)
    push32(crc)
    push32(entry.data.length) // 圧縮後サイズ = 元サイズ
    push32(entry.data.length)
    push16(nameBytes.length)
    push16(0) // 拡張フィールドなし
    pushBytes(nameBytes)
    pushBytes(entry.data)
    centrals.push({ nameBytes, crc, size: entry.data.length, localOffset })
  }
  const centralStart = bytes.length
  for (const c of centrals) {
    // セントラルディレクトリヘッダ。
    push32(0x02014b50)
    push16(20) // 作成版
    push16(20) // 展開に必要な版
    push16(0x0800)
    push16(0)
    push16(DOS_TIME)
    push16(DOS_DATE)
    push32(c.crc)
    push32(c.size)
    push32(c.size)
    push16(c.nameBytes.length)
    push16(0) // 拡張フィールドなし
    push16(0) // コメントなし
    push16(0) // ディスク番号
    push16(0) // 内部属性
    push32(0) // 外部属性
    push32(c.localOffset)
    pushBytes(c.nameBytes)
  }
  const centralSize = bytes.length - centralStart
  // 終端レコード。
  push32(0x06054b50)
  push16(0)
  push16(0)
  push16(centrals.length)
  push16(centrals.length)
  push32(centralSize)
  push32(centralStart)
  push16(0) // コメントなし
  return Uint8Array.from(bytes)
}
