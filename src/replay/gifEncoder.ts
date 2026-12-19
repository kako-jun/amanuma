/**
 * GIF89a エンコーダ (Issue #346、ハイライトクリップ用)。
 *
 * DOM 非依存の純粋モジュール: RGBA ピクセル列からグローバルパレット
 * (median-cut 256 色) を作り、パレットへの写像と GIF89a 符号化
 * (無限ループ拡張つき) を行う。依存パッケージは追加しない。
 * 乱数・現在時刻は使わず、同点の処理順を固定してあるため、同じ入力
 * からは常に同じ出力が得られる (決定性)。
 */

/** パレットの色数 (GIF のグローバルカラーテーブル上限)。 */
export const GIF_PALETTE_COLORS = 256

/** RGBA ピクセル列の 1 ピクセルを 24bit RGB 整数へ詰める。 */
function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b
}

/** median-cut の箱: 詰めた RGB 値の列と、各チャンネルの範囲。 */
interface ColorBox {
  items: number[]
  rMin: number
  rMax: number
  gMin: number
  gMax: number
  bMin: number
  bMax: number
  /** 最大チャンネル範囲 (分割対象の選択キー)。 */
  range: number
}

function makeBox(items: number[]): ColorBox {
  let rMin = 255
  let rMax = 0
  let gMin = 255
  let gMax = 0
  let bMin = 255
  let bMax = 0
  for (const v of items) {
    const r = (v >> 16) & 0xff
    const g = (v >> 8) & 0xff
    const b = v & 0xff
    if (r < rMin) rMin = r
    if (r > rMax) rMax = r
    if (g < gMin) gMin = g
    if (g > gMax) gMax = g
    if (b < bMin) bMin = b
    if (b > bMax) bMax = b
  }
  const range = Math.max(rMax - rMin, gMax - gMin, bMax - bMin)
  return { items, rMin, rMax, gMin, gMax, bMin, bMax, range }
}

/**
 * RGBA ピクセル列から median-cut で 256 色のグローバルパレットを
 * 作る (Issue #346)。戻り値は 256 色 × RGB の 768 バイトで、余りは
 * 0 埋めする。
 *
 * 分割規則 (決定性): 範囲が最大の箱を選び (同点なら要素数が多い方、
 * それも同点なら生成順が早い方)、範囲が最大のチャンネル (同点なら
 * R → G → B の順) で、そのチャンネル値の中央値で割る。箱内の並べ替え
 * は (チャンネル値, RGB 値) の辞書順で固定する。パレット色は箱内の
 * 平均色 (四捨五入)。
 */
export function buildPalette(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  // 対象ピクセル数は pixels の実長と width×height の小さい方:
  // 実長が不足する分は黒で埋めず、ある分だけでパレットを作る。
  const count = Math.min(
    Math.floor(pixels.length / 4),
    Math.max(0, width * height)
  )
  const packed = new Array<number>(count)
  for (let i = 0; i < count; i++) {
    const o = i * 4
    packed[i] = packRgb(pixels[o] ?? 0, pixels[o + 1] ?? 0, pixels[o + 2] ?? 0)
  }
  const palette = new Uint8Array(GIF_PALETTE_COLORS * 3)
  if (count === 0) return palette
  const boxes: ColorBox[] = [makeBox(packed)]
  while (boxes.length < GIF_PALETTE_COLORS) {
    // 分割対象: 範囲最大 → 要素数最大 → 生成順の早さ (index 最小)。
    let target = -1
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.items.length < 2 || box.range === 0) continue
      if (
        target === -1 ||
        box.range > boxes[target].range ||
        (box.range === boxes[target].range &&
          box.items.length > boxes[target].items.length)
      ) {
        target = i
      }
    }
    if (target === -1) break
    const box = boxes[target]
    // 分割チャンネル: 範囲最大 (同点は R → G → B)。
    const rRange = box.rMax - box.rMin
    const gRange = box.gMax - box.gMin
    const bRange = box.bMax - box.bMin
    const channel =
      rRange >= gRange && rRange >= bRange ? 0 : gRange >= bRange ? 1 : 2
    const shift = channel === 0 ? 16 : channel === 1 ? 8 : 0
    const sorted = [...box.items].sort((a, b) => {
      const ca = (a >> shift) & 0xff
      const cb = (b >> shift) & 0xff
      return ca !== cb ? ca - cb : a - b
    })
    const mid = Math.floor(sorted.length / 2)
    boxes.splice(
      target,
      1,
      makeBox(sorted.slice(0, mid)),
      makeBox(sorted.slice(mid))
    )
  }
  for (let i = 0; i < boxes.length; i++) {
    let rSum = 0
    let gSum = 0
    let bSum = 0
    for (const v of boxes[i].items) {
      rSum += (v >> 16) & 0xff
      gSum += (v >> 8) & 0xff
      bSum += v & 0xff
    }
    const n = boxes[i].items.length
    palette[i * 3] = Math.round(rSum / n)
    palette[i * 3 + 1] = Math.round(gSum / n)
    palette[i * 3 + 2] = Math.round(bSum / n)
  }
  return palette
}

/**
 * RGBA ピクセル列をパレットの最近傍色へ写像する (Issue #346)。
 * 距離は RGB 空間の二乗ユークリッド距離、同点なら小さいインデックス。
 * 同じ RGB はキャッシュで使い回す。ディザはしない。
 */
export function mapPixelsToPalette(
  pixels: Uint8Array | Uint8ClampedArray,
  palette: Uint8Array
): Uint8Array {
  const count = Math.floor(pixels.length / 4)
  const out = new Uint8Array(count)
  const colorCount = Math.floor(palette.length / 3)
  const cache = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    const o = i * 4
    const r = pixels[o] ?? 0
    const g = pixels[o + 1] ?? 0
    const b = pixels[o + 2] ?? 0
    const key = packRgb(r, g, b)
    let index = cache.get(key)
    if (index === undefined) {
      let best = 0
      let bestDist = Infinity
      for (let p = 0; p < colorCount; p++) {
        const dr = r - (palette[p * 3] ?? 0)
        const dg = g - (palette[p * 3 + 1] ?? 0)
        const db = b - (palette[p * 3 + 2] ?? 0)
        const dist = dr * dr + dg * dg + db * db
        if (dist < bestDist) {
          bestDist = dist
          best = p
        }
      }
      index = best
      cache.set(key, index)
    }
    out[i] = index
  }
  return out
}

/** バイト列の組み立て器 (GIF / LZW の共通土台)。 */
class ByteWriter {
  private bytes: number[] = []
  push(...values: number[]): void {
    for (const v of values) this.bytes.push(v & 0xff)
  }
  pushBytes(data: Uint8Array): void {
    for (const v of data) this.bytes.push(v)
  }
  pushAscii(text: string): void {
    for (let i = 0; i < text.length; i++) this.bytes.push(text.charCodeAt(i))
  }
  pushUint16Le(value: number): void {
    this.bytes.push(value & 0xff, (value >> 8) & 0xff)
  }
  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes)
  }
}

/**
 * GIF LZW 圧縮 (最小符号サイズ 8)。符号は LSB ファーストで詰め、
 * 辞書が 4096 エントリに達したらクリアコードで初期化し直す。
 */
function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  const writer = new ByteWriter()
  let bitBuffer = 0
  let bitCount = 0
  const emit = (code: number, codeSize: number): void => {
    bitBuffer |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      writer.push(bitBuffer & 0xff)
      bitBuffer >>= 8
      bitCount -= 8
    }
  }
  let dict = new Map<number, number>()
  let nextCode = eoiCode + 1
  let codeSize = minCodeSize + 1
  const resetDict = (): void => {
    dict = new Map()
    nextCode = eoiCode + 1
    codeSize = minCodeSize + 1
  }
  resetDict()
  emit(clearCode, codeSize)
  if (indices.length === 0) {
    emit(eoiCode, codeSize)
  } else {
    let prefix = indices[0]
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]
      const key = prefix * 256 + k
      const existing = dict.get(key)
      if (existing !== undefined) {
        prefix = existing
        continue
      }
      emit(prefix, codeSize)
      if (nextCode < 4096) {
        dict.set(key, nextCode)
        nextCode++
        // 辞書へ割り当てた最大コードが現符号サイズの上限に達したら
        // 次の符号から 1 ビット広げる (デコーダの追随規則と一致)。
        if (nextCode - 1 === 1 << codeSize && codeSize < 12) codeSize++
      } else {
        emit(clearCode, codeSize)
        resetDict()
      }
      prefix = k
    }
    emit(prefix, codeSize)
    emit(eoiCode, codeSize)
  }
  if (bitCount > 0) writer.push(bitBuffer & 0xff)
  return writer.toUint8Array()
}

/**
 * パレットをヘッダ宣言 (256 色 GCT = 768 バイト) に合わせて
 * 正規化する (Issue #346 レビュー S2)。短い分は 0 埋め、長い分は
 * 切り詰める。例外は投げない (GE-14 の退化ケースの流儀)。
 */
function normalizePalette(palette: Uint8Array): Uint8Array {
  const normalized = new Uint8Array(GIF_PALETTE_COLORS * 3)
  normalized.set(palette.subarray(0, normalized.length))
  return normalized
}

/**
 * フレームのインデックス列を width×height に合わせて正規化する
 * (Issue #346 レビュー S2)。短い分は 0 埋め、長い分は切り詰める。
 * 長さが一致する場合は入力をそのまま返す。
 */
function normalizeFrameIndices(
  indices: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const expected = Math.max(0, width * height)
  if (indices.length === expected) return indices
  const normalized = new Uint8Array(expected)
  normalized.set(indices.subarray(0, expected))
  return normalized
}

function writeGifHeader(
  writer: ByteWriter,
  width: number,
  height: number,
  palette: Uint8Array
): void {
  writer.pushAscii('GIF89a')
  writer.pushUint16Le(width)
  writer.pushUint16Le(height)
  // グローバルカラーテーブルあり / カラー解像度 8bit / テーブル 256 色。
  writer.push(0xf7, 0, 0)
  writer.pushBytes(normalizePalette(palette))
  // NETSCAPE2.0 拡張: ループ回数 0 = 無限ループ。
  writer.push(0x21, 0xff, 0x0b)
  writer.pushAscii('NETSCAPE2.0')
  writer.push(0x03, 0x01, 0x00, 0x00, 0x00)
}

function writeGifFrame(
  writer: ByteWriter,
  indices: Uint8Array,
  width: number,
  height: number,
  delayCs: number
): void {
  // Graphic Control Extension: 遅延 (1/100 秒単位)、disposal 0、透過なし。
  writer.push(0x21, 0xf9, 0x04, 0x00)
  writer.pushUint16Le(delayCs)
  writer.push(0x00, 0x00)
  // Image Descriptor: 全面フレーム、ローカルテーブルなし。
  writer.push(0x2c)
  writer.pushUint16Le(0)
  writer.pushUint16Le(0)
  writer.pushUint16Le(width)
  writer.pushUint16Le(height)
  writer.push(0x00)
  const minCodeSize = 8
  writer.push(minCodeSize)
  const compressed = lzwEncode(
    normalizeFrameIndices(indices, width, height),
    minCodeSize
  )
  for (let offset = 0; offset < compressed.length; offset += 255) {
    const chunk = compressed.subarray(offset, offset + 255)
    writer.push(chunk.length)
    writer.pushBytes(chunk)
  }
  writer.push(0x00)
}

/**
 * インデックス化済みフレーム列を GIF89a バイト列へ符号化する
 * (Issue #346)。グローバルパレット 1 つを全フレームで共有し、
 * NETSCAPE2.0 拡張で無限ループする。決定的な出力になる。
 *
 * 入力の正規化契約 (Issue #346 レビュー S2、例外は投げない):
 * ヘッダは常に 256 色 GCT (768 バイト) を宣言するため、パレット
 * は 768 バイトへ 0 埋め / 切り詰めして書く。各フレームの
 * インデックス列も width×height へ 0 埋め / 切り詰めして書く。
 */
export function encodeGif(
  frames: Uint8Array[],
  width: number,
  height: number,
  palette: Uint8Array,
  delayCs: number
): Uint8Array {
  const writer = new ByteWriter()
  writeGifHeader(writer, width, height, palette)
  for (const frame of frames)
    writeGifFrame(writer, frame, width, height, delayCs)
  writer.push(0x3b)
  return writer.toUint8Array()
}

/**
 * {@link encodeGif} の非同期版 (Issue #346)。フレームごとに
 * `yieldFn` の小休止を挟み、長い符号化で UI スレッドを塞がない。
 * 出力は `encodeGif` とバイト単位で一致する。入力の正規化契約も
 * {@link encodeGif} と同じ。
 */
export async function encodeGifAsync(
  frames: Uint8Array[],
  width: number,
  height: number,
  palette: Uint8Array,
  delayCs: number,
  yieldFn: () => Promise<void> = () =>
    new Promise(resolve => setTimeout(resolve, 0))
): Promise<Uint8Array> {
  const writer = new ByteWriter()
  writeGifHeader(writer, width, height, palette)
  for (const frame of frames) {
    writeGifFrame(writer, frame, width, height, delayCs)
    await yieldFn()
  }
  writer.push(0x3b)
  return writer.toUint8Array()
}
