/**
 * メニュー画像のインク幾何の実ファイル検証 (Issue #272)。
 *
 * `plates.ts` の `TITLE_MENU_INK` / `SETUP_START_INK` /
 * `RESULT_ROW_INK` は実 PNG の実測値 (キャンバス高と、白芯 =
 * alpha > 200 かつ R > 200 の右端からキャンバス右端までの距離) を
 * 正本として持つ。本テストは実ファイルをデコードして同じ定義で
 * 測り直し、表と一致することを固定する。アセットが再生成されて
 * 幾何が変わればここが落ち、表 (とそれに基づく Issue #272 の
 * インク補正ずらし) の更新が必要だと分かる。
 *
 * デコーダは nixie.test.ts と同じ最小実装 (依存追加なし、対象は
 * このリポジトリのアセット = 8bit RGBA・非インターレースに限る)。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import {
  RESULT_ROW_INK,
  SETUP_START_INK,
  TITLE_MENU_INK,
  menuInkShiftPx,
  resultRowInkShiftPx,
  setupStartInkShiftPx,
  titleMenuInkShiftPx,
  type MenuInkMetrics,
  type ResultRowKind,
  type TitleMenuKind,
} from './plates'
import type { Language } from '../lib/language'

interface DecodedPng {
  width: number
  height: number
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
      expect(data[8]).toBe(8)
      expect(data[9]).toBe(6)
      expect(data[12]).toBe(0)
    } else if (type === 'IDAT') {
      idat.push(data)
      idatLength += data.byteLength
    }
    offset += 8 + length + 4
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

/** 実 PNG から plates.ts の表と同じ定義でインク幾何を測る。 */
function measureInk(name: string): MenuInkMetrics {
  const png = decodePng(readFileSync(new URL(`./${name}`, import.meta.url)))
  let maxX = -1
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (y * png.width + x) * 4
      if (png.rgba[i + 3] > 200 && png.rgba[i] > 200 && x > maxX) {
        maxX = x
      }
    }
  }
  expect(maxX).toBeGreaterThanOrEqual(0)
  return {
    canvasHeightPx: png.height,
    coreRightPadPx: png.width - 1 - maxX,
  }
}

const LANGS: Language[] = ['ja', 'en']
const TITLE_KINDS: TitleMenuKind[] = [
  'continue',
  'single',
  'battle',
  'problem',
  'options',
  'howto',
]
const RESULT_KINDS: { kind: ResultRowKind; file: string }[] = [
  { kind: 'retry', file: 'retry' },
  { kind: 'replay', file: 'replay' },
]

describe('メニュー画像のインク幾何 (Issue #272)', () => {
  it('M272-A-01: タイトルメイン段 12 点の実測が TITLE_MENU_INK と一致する', () => {
    for (const lang of LANGS) {
      for (const kind of TITLE_KINDS) {
        expect(
          measureInk(`title-menu-${lang}-${kind}.png`),
          `${lang}/${kind}`
        ).toEqual(TITLE_MENU_INK[lang][kind])
      }
    }
  })

  it('TC365-F46: TITLE_MENU_INK の howto は ja { canvasHeightPx: 216, coreRightPadPx: 59 } / en { 195, 49 } に固定される (値ピン、Issue #365)', () => {
    expect(TITLE_MENU_INK.ja.howto).toEqual({
      canvasHeightPx: 216,
      coreRightPadPx: 59,
    })
    expect(TITLE_MENU_INK.en.howto).toEqual({
      canvasHeightPx: 195,
      coreRightPadPx: 49,
    })
  })

  it('M272-A-02: 「はじめる」2 点の実測が SETUP_START_INK と一致する', () => {
    for (const lang of LANGS) {
      expect(measureInk(`menu-setup-${lang}-start.png`), lang).toEqual(
        SETUP_START_INK[lang]
      )
    }
  })

  it('M272-A-03: リザルト操作行 4 点の実測が RESULT_ROW_INK と一致する', () => {
    for (const lang of LANGS) {
      for (const { kind, file } of RESULT_KINDS) {
        expect(
          measureInk(`menu-result-${lang}-${file}.png`),
          `${lang}/${kind}`
        ).toEqual(RESULT_ROW_INK[lang][kind])
      }
    }
  })

  it('M272-A-04: 和文のずらしは全行 0、英語のずらしは実測差分通り (表示高 88px)', () => {
    for (const kind of TITLE_KINDS) {
      expect(titleMenuInkShiftPx('ja', kind, 88)).toBe(0)
    }
    expect(setupStartInkShiftPx('ja', 88)).toBe(0)
    for (const { kind } of RESULT_KINDS) {
      expect(resultRowInkShiftPx('ja', kind, 88)).toBe(0)
    }
    // 英語の代表値 (小数第 2 位まで): 引っ込みが和文より大きい行は
    // 正 (右へ)、小さい行は負 (左へ) ずれる。
    // タイトル problem: 56×88/195 − 51×88/214 ≈ +4.30
    // (#319 で英語ラベルが PROBLEM → CHALLENGE になり再生成された)
    expect(titleMenuInkShiftPx('en', 'problem', 88)).toBeCloseTo(4.3, 2)
    // タイトル single: 55×88/195 − 52×88/220 ≈ +4.02
    expect(titleMenuInkShiftPx('en', 'single', 88)).toBeCloseTo(4.02, 2)
    // はじめる: 52×88/195 − 64×88/208 ≈ −3.61
    expect(setupStartInkShiftPx('en', 88)).toBeCloseTo(-3.61, 2)
    // リザルト replay: 49×88/195 − 54×88/218 ≈ +0.31
    // (#270 でラベルが「リプレイ再生」/ "REPLAY PLAYBACK" に変わり
    // 両言語のアセットが再生成されたため、実測値を更新した)
    expect(resultRowInkShiftPx('en', 'replay', 88)).toBeCloseTo(0.31, 2)
    // 純粋関数の素性: 同一アセット同士は 0、表示高さに比例する。
    const m: MenuInkMetrics = { canvasHeightPx: 200, coreRightPadPx: 50 }
    expect(menuInkShiftPx(m, m, 88)).toBe(0)
    expect(
      titleMenuInkShiftPx('en', 'problem', 84) /
        titleMenuInkShiftPx('en', 'problem', 88)
    ).toBeCloseTo(84 / 88, 10)
  })
})
