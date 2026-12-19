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
  getNixieLetterTextures,
  getNixiePlusTexture,
  loadNixieTextures,
} from './nixie'
import * as nixieModule from './nixie'

describe('nixie アートワーク (Issue #109)', () => {
  it('NXA-01: 未読み込みでは全点 null (数字は 10 点、文字は 5 点)', () => {
    expect(getNixieDigitTextures()).toHaveLength(10)
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
    // 文字 5 点 (Issue #330) も同じ契約: 長さ 5 で全点 null。
    expect(getNixieLetterTextures()).toHaveLength(5)
    expect(getNixieLetterTextures().every(t => t === null)).toBe(true)
  })

  it('NXA-02: 読み込み失敗でも例外を投げず全点 null のまま', async () => {
    await expect(loadNixieTextures()).resolves.toBeUndefined()
    expect(getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(getNixiePlusTexture()).toBeNull()
    expect(getNixieColonTexture()).toBeNull()
    expect(getNixieDotTexture()).toBeNull()
    expect(getNixieLetterTextures().every(t => t === null)).toBe(true)
  })

  it('NXA-03: 読み込み成功で getter がテクスチャを返す', async () => {
    vi.resetModules()
    const fake = {
      width: 96,
      height: 144,
      source: { autoGenerateMipmaps: false },
    } as unknown as Texture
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
    // 文字 5 点 (Issue #330) も成功時は全点 fake を返す。
    expect(mod.getNixieLetterTextures()).toHaveLength(5)
    expect(mod.getNixieLetterTextures().every(t => t === fake)).toBe(true)
    vi.doUnmock('pixi.js')
  })

  it('NXA-04: 1 点 (数字 3) だけ読み込みに失敗しても全体は解決し、その点だけ null になる', async () => {
    vi.resetModules()
    const fake = {
      width: 96,
      height: 144,
      source: { autoGenerateMipmaps: false },
    } as unknown as Texture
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
    const fake = {
      width: 96,
      height: 144,
      source: { autoGenerateMipmaps: false },
    } as unknown as Texture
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

  it('NXA-06: 読み込んだ全点でミップマップ生成が有効になる (Issue #358、小さい行の縮小サンプリング適正化)', async () => {
    vi.resetModules()
    // URL ごとに別の fake を返し、点ごとにフラグが立つことを固定する
    // (共有 fake では、特定の点だけ設定が外れる退行を見逃すため)。
    const loaded = new Map<
      string,
      { source: { autoGenerateMipmaps: boolean } }
    >()
    vi.doMock('pixi.js', () => ({
      Assets: {
        load: vi.fn((url: string) => {
          const fake = {
            width: 96,
            height: 144,
            source: { autoGenerateMipmaps: false },
          }
          loaded.set(String(url), fake)
          return Promise.resolve(fake as unknown as Texture)
        }),
      },
      Texture: { from: vi.fn(() => ({ source: { wrapMode: '' } })) },
    }))
    const mod = await import('./nixie')
    await mod.loadNixieTextures()
    expect(loaded.size).toBe(18)
    for (const fake of loaded.values()) {
      expect(fake.source.autoGenerateMipmaps).toBe(true)
    }
    // getter が返す全点も、読み込まれた 18 点のいずれかであること。
    const all = [
      ...mod.getNixieDigitTextures(),
      mod.getNixiePlusTexture(),
      mod.getNixieColonTexture(),
      mod.getNixieDotTexture(),
      ...mod.getNixieLetterTextures(),
    ]
    expect(all).toHaveLength(18)
    const loadedSet = new Set(loaded.values())
    for (const t of all) {
      expect(loadedSet.has(t as never)).toBe(true)
    }
    vi.doUnmock('pixi.js')
  })

  it('NXA-05: 実ファイルはグリフ 18 点のみで全点 96×144、台座ファイルは存在しない (Issue #241 / #330)', () => {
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
      // 文字 5 点 (Issue #330、N330-NXA-01): 寸法・署名の期待は
      // 既存 13 点と同一 (96×144)。
      ...['c', 'h', 'a', 'i', 'n'].map(c => `nixie-letter-${c}.png`),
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

/**
 * 文字グリフ 5 点のローダ (Issue #330)。
 *
 * 数字の NXA-01〜04 / T269 と同じ観点を文字でも固定する。添字順
 * C=0, H=1, A=2, I=3, N=4 は、Assets.load が全点同じ fake を返す
 * ため「失敗 URL ↔ 添字」の対応でしか固定できない (NXA-04 の
 * 数字 3 と同じ手法)。
 */
describe('nixie 文字グリフ (Issue #330)', () => {
  /** nixie を読み直し、Assets.load の挙動を差し替えて読み込む。 */
  async function loadWithBehaviour(
    load: (url: string, fake: Texture) => Promise<unknown>
  ) {
    vi.resetModules()
    const fake = {
      width: 96,
      height: 144,
      source: { autoGenerateMipmaps: false },
    } as unknown as Texture
    vi.doMock('pixi.js', () => ({
      Assets: {
        load: vi.fn((url: string) => load(String(url), fake)),
      },
      Texture: {
        from: vi.fn(() => ({ source: { wrapMode: '' } })),
      },
    }))
    try {
      const mod = await import('./nixie')
      await expect(mod.loadNixieTextures()).resolves.toBeUndefined()
      return { mod, fake }
    } finally {
      vi.doUnmock('pixi.js')
    }
  }

  it('N330-NXA-10: 未読み込みでは文字 getter は長さ 5 で全点 null (NXA-01 の文字版)', () => {
    expect(getNixieLetterTextures()).toHaveLength(5)
    expect(getNixieLetterTextures().every(t => t === null)).toBe(true)
  })

  it('N330-NXA-11: Assets.load 全失敗でも例外を投げず、文字 5 点は全点 null のまま、数字・記号も従来どおり null (NXA-02 の文字版)', async () => {
    const { mod } = await loadWithBehaviour(() =>
      Promise.reject(new Error('load failed'))
    )
    expect(mod.getNixieLetterTextures()).toHaveLength(5)
    expect(mod.getNixieLetterTextures().every(t => t === null)).toBe(true)
    expect(mod.getNixieDigitTextures().every(t => t === null)).toBe(true)
    expect(mod.getNixiePlusTexture()).toBeNull()
    expect(mod.getNixieColonTexture()).toBeNull()
    expect(mod.getNixieDotTexture()).toBeNull()
  })

  it('N330-NXA-12: 読み込み成功で文字 5 点とも fake を返し、数字 10 点・plus・colon・dot も従来どおり fake (NXA-03 の文字版、総点数 18 の配線漏れ検出)', async () => {
    const { mod, fake } = await loadWithBehaviour((_url, f) =>
      Promise.resolve(f)
    )
    expect(mod.getNixieLetterTextures()).toHaveLength(5)
    expect(mod.getNixieLetterTextures().every(t => t === fake)).toBe(true)
    expect(mod.getNixieDigitTextures()).toHaveLength(10)
    expect(mod.getNixieDigitTextures().every(t => t === fake)).toBe(true)
    expect(mod.getNixiePlusTexture()).toBe(fake)
    expect(mod.getNixieColonTexture()).toBe(fake)
    expect(mod.getNixieDotTexture()).toBe(fake)
  })

  it('N330-NXA-13: letter-a だけ失敗すると全体は解決し、添字 2 (A) だけ null で他 4 点は fake (添字順 C,H,A,I,N の pin)', async () => {
    const { mod, fake } = await loadWithBehaviour((url, f) =>
      url.includes('nixie-letter-a')
        ? Promise.reject(new Error('letter a failed'))
        : Promise.resolve(f)
    )
    const letters = mod.getNixieLetterTextures()
    expect(letters).toHaveLength(5)
    expect(letters[2]).toBeNull()
    letters.forEach((t, i) => {
      if (i !== 2) expect(t).toBe(fake)
    })
  })

  it('N330-NXA-13b: letter-c だけ失敗すると添字 0 (C) だけ null になる', async () => {
    const { mod, fake } = await loadWithBehaviour((url, f) =>
      url.includes('nixie-letter-c')
        ? Promise.reject(new Error('letter c failed'))
        : Promise.resolve(f)
    )
    const letters = mod.getNixieLetterTextures()
    expect(letters[0]).toBeNull()
    letters.forEach((t, i) => {
      if (i !== 0) expect(t).toBe(fake)
    })
  })

  it('N330-NXA-14: letter-h のリトライ + warn は T269 と同じ流儀 (1 回失敗→成功は試行 2 回・warn 0 回、2 回失敗は試行 2 回で打ち切り、その点だけ null、URL 入り warn ちょうど 1 回)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // 1 回失敗 → リトライ成功。
      vi.resetModules()
      const fake = {
        width: 96,
        height: 144,
        source: { autoGenerateMipmaps: false },
      } as unknown as Texture
      let attempts = 0
      let letterHUrl: string | null = null
      vi.doMock('pixi.js', () => ({
        Assets: {
          load: vi.fn((url: string) => {
            const u = String(url)
            if (u.includes('nixie-letter-h')) {
              attempts += 1
              letterHUrl ??= u
              return attempts === 1
                ? Promise.reject(new Error('transient 404'))
                : Promise.resolve(fake)
            }
            return Promise.resolve(fake)
          }),
        },
        Texture: {
          from: vi.fn(() => ({ source: { wrapMode: '' } })),
        },
      }))
      try {
        const mod = await import('./nixie')
        await mod.loadNixieTextures()
        expect(attempts).toBe(2)
        expect(mod.getNixieLetterTextures()[1]).toBe(fake)
        expect(warnSpy).not.toHaveBeenCalled()
      } finally {
        vi.doUnmock('pixi.js')
      }

      // 2 回失敗 → 打ち切り、その点だけ null、warn ちょうど 1 回。
      vi.resetModules()
      attempts = 0
      letterHUrl = null
      vi.doMock('pixi.js', () => ({
        Assets: {
          load: vi.fn((url: string) => {
            const u = String(url)
            if (u.includes('nixie-letter-h')) {
              attempts += 1
              letterHUrl ??= u
              return Promise.reject(new Error('persistent 404'))
            }
            return Promise.resolve(fake)
          }),
        },
        Texture: {
          from: vi.fn(() => ({ source: { wrapMode: '' } })),
        },
      }))
      try {
        const mod = await import('./nixie')
        await expect(mod.loadNixieTextures()).resolves.toBeUndefined()
        expect(attempts).toBe(2)
        const letters = mod.getNixieLetterTextures()
        expect(letters[1]).toBeNull()
        letters.forEach((t, i) => {
          if (i !== 1) expect(t).toBe(fake)
        })
        const letterHWarns = warnSpy.mock.calls.filter(call =>
          String(call[0]).includes('nixie-letter-h')
        )
        expect(letterHWarns).toHaveLength(1)
        expect(letterHWarns[0][0]).toBe(
          `[nixie] failed to load texture after retry: ${letterHUrl}`
        )
      } finally {
        vi.doUnmock('pixi.js')
      }
    } finally {
      warnSpy.mockRestore()
    }
  })
})

/**
 * loadOrNull のリトライ + 警告 (Issue #269、nixie)。
 *
 * plates.test.ts の T269-B1/B2 と対になる固定: nixie.ts の loadOrNull も
 * plates.ts と同じ流儀 (失敗時 1 回リトライ + 最終失敗時は URL 入りの
 * console.warn をちょうど 1 回) で書かれているため、数字 3 のグリフを
 * 対象に同じ観点を固定する。他のグリフは常時成功させる。
 */
describe('loadOrNull のリトライと警告 (Issue #269, nixie)', () => {
  /**
   * nixie を読み直し、数字 3 の Assets.load 挙動だけを差し替える。
   * 他のグリフは常時成功させる (getter の帰属には影響しない)。
   * 数字 3 への呼び出し回数と、最初に渡された URL を返す。
   */
  async function loadWithDigit3Behaviour(
    digit3Load: (attempt: number, fake: Texture) => Promise<unknown>
  ) {
    vi.resetModules()
    const fake = {
      width: 96,
      height: 144,
      source: { autoGenerateMipmaps: false },
    } as unknown as Texture
    let attempts = 0
    let digit3Url: string | null = null
    vi.doMock('pixi.js', () => ({
      Assets: {
        load: vi.fn((url: string) => {
          const u = String(url)
          if (u.includes('nixie-digit-3')) {
            attempts += 1
            digit3Url ??= u
            return digit3Load(attempts, fake)
          }
          return Promise.resolve(fake)
        }),
      },
      Texture: {
        from: vi.fn(() => ({ source: { wrapMode: '' } })),
      },
    }))
    try {
      const mod = await import('./nixie')
      await expect(mod.loadNixieTextures()).resolves.toBeUndefined()
      return {
        mod,
        fake,
        attempts: () => attempts,
        digit3Url: () => digit3Url,
      }
    } finally {
      vi.doUnmock('pixi.js')
    }
  }

  it('T269-N1 (plates T269-B1 相当): 1 回失敗 → リトライ成功ではテクスチャが返り、数字 3 について warn は呼ばれない', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const loaded = await loadWithDigit3Behaviour((attempt, fake) =>
        attempt === 1
          ? Promise.reject(new Error('transient 404'))
          : Promise.resolve(fake)
      )
      // ちょうど 2 回試行され、2 回目の成功がそのまま生きる。
      expect(loaded.attempts()).toBe(2)
      expect(loaded.mod.getNixieDigitTextures()[3]).toBe(loaded.fake)
      // 成功したアセットについては最終失敗の warn を残さない
      // (他グリフも全点成功のため、warn は一切呼ばれない)。
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('T269-N2 (plates T269-B2 相当): 2 回失敗では null が返り、URL を含む console.warn がちょうど 1 回呼ばれる', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const loaded = await loadWithDigit3Behaviour(() =>
        Promise.reject(new Error('persistent 404'))
      )
      // 初回 + リトライ 1 回の計 2 回で打ち切り、それ以上は試行しない。
      expect(loaded.attempts()).toBe(2)
      expect(loaded.mod.getNixieDigitTextures()[3]).toBeNull()
      // 失敗した数字 3 以外は成功したテクスチャが生きる。
      loaded.mod.getNixieDigitTextures().forEach((t, i) => {
        if (i !== 3) expect(t).toBe(loaded.fake)
      })
      // 最終失敗の warn は数字 3 についてちょうど 1 回で、実際に
      // Assets.load へ渡された URL をそのまま含む。
      const digit3Warns = warnSpy.mock.calls.filter(call =>
        String(call[0]).includes('nixie-digit-3')
      )
      expect(digit3Warns).toHaveLength(1)
      expect(digit3Warns[0][0]).toBe(
        `[nixie] failed to load texture after retry: ${loaded.digit3Url()}`
      )
      expect(String(digit3Warns[0][0])).toContain(loaded.digit3Url())
    } finally {
      warnSpy.mockRestore()
    }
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
/** 文字 5 点 (Issue #330)。帯域は数字と分離して N330-NXA-02〜04 で固定する。 */
const LETTER_FILES = ['c', 'h', 'a', 'i', 'n'].map(c => `nixie-letter-${c}.png`)
const ALL_18_FILES = [...ALL_NIXIE_FILES, ...LETTER_FILES]

describe('nixie アートワークの実ファイル検証 (Issue #188)', () => {
  it('NXA-06: 実ファイルはグリフ 13 点のみで 8bit RGBA、台座ファイルは無く、グリフのサイズは 1–14KB の範囲で合計も固定する (Issue #241 / #244 / #250 / #253)', () => {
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
    // グリフ 13 点のファイルサイズの tripwire。文字 5 点
    // (Issue #330) は全点がこの個別上限 14KB を超えるため本帯域
    // へは含めず、N330-NXA-02 の別帯域で固定する (機械的に
    // 18 点へ広げると個別上限・合計上限の両方で落ちる)。
    // Issue #253 で
    // 影のぼかしを広げた (半径 3 → 6) ため、再実測は最小が
    // ドット 1,885B、最大が数字 8 の 13,206B、13 点合計
    // 111,235B (Issue #250 時点では最小 1,575B / 最大 12,339B /
    // 合計 101,124B)。帯域は個別 1–14KB・合計 100–120KB に
    // 更新する: 下限は欠落・空ファイルの検出。個別上限は
    // 13,206B を収めるため 13KB から 14KB に広げたぶん、
    // ガラス残存ありの旧グリフ (fixture 実測 7,909–17,129B)
    // の小さい点 (数字 1 の 14,012B 等) は個別帯域をすり抜け
    // うるが、合計上限 120KB が fixture 合計 195,812B を
    // 大きく下回るため、旧グリフへの回帰は合計帯で必ず落ちる
    // (個別帯だけだった #250 時点より検出は合計帯に寄せた)。
    let total = 0
    for (const name of ALL_NIXIE_FILES) {
      const size = readFileSync(
        new URL(`./${name}`, import.meta.url)
      ).byteLength
      total += size
      expect(size).toBeGreaterThan(1 * 1024)
      expect(size).toBeLessThan(14 * 1024)
    }
    expect(total).toBeGreaterThan(100 * 1024)
    expect(total).toBeLessThan(120 * 1024)
  })

  it('NXA-07: 数字グリフの alpha 被覆率はフィラメント + 影だけの新原画の帯域にあり、12 点はすべて相異なる (Issue #250 / #253)', () => {
    // Issue #253 後の再実測: 影のぼかしを広げた (半径 3 → 6、
    // alpha 倍率 0.55 → 0.70) ため、被覆率 (alpha > 16) は
    // 数字 0.202–0.417 (最小は数字 1、最大は数字 8) まで上が
    // った (Issue #250 時点では 0.146–0.313)。帯域は実測を
    // 含む 0.19–0.43 とする。注意: この帯域はガラス残存ありの
    // 旧グリフ (fixture の数字別実測 0.410–0.524: 数字 2 の
    // 0.410、数字 5 の 0.416 等) と数字 8 の新実測 0.417 を
    // 挟んで重なるため、被覆率の帯域だけでは fixture への
    // 回帰を分離できない。回帰検出は NXA-06 の合計帯
    // (fixture 合計 195,812B)、NXA-12 の灰色残存ゼロ、
    // NXA-14 の影の広がり (fixture は上方向 extent が全点
    // 20px 以上) 等との組み合わせで担保する。明るい芯
    // (alpha ≥ 180) は 0.071–0.136 で、全数字が従来の下限
    // 条項 (≥ 0.04) を満たすことは変わらないので、その条項は
    // 維持する。
    for (let d = 0; d <= 9; d++) {
      const { png } = loadPng(`nixie-digit-${d}.png`)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.19)
      expect(coverage).toBeLessThanOrEqual(0.43)
      expect(alphaFraction(png, a => a >= 180)).toBeGreaterThanOrEqual(0.04)
    }
    // 記号は芯の明るさの条項なしで、被覆率だけを見る。ガラス
    // 除去で大きく下がったため、記号ごとに帯域を分ける:
    // コロン実測 0.0605 (Issue #250 時点 0.042) に対し
    // 0.03–0.065 (上限は色ベース除去前の実測 0.122 と fixture
    // の 0.443 のどちらも下回り、ガラス除去の回帰を検出
    // できる)。プラス実測 0.1052 (同 0.091) に対し
    // 0.075–0.11 (上限は除去前の実測 0.112 を依然下回るため、
    // 実測からの余裕は小さいが帯域は最小限の拡大に留める)。
    const colon = loadPng('nixie-colon.png').png
    const colonCoverage = alphaFraction(colon, a => a > 16)
    expect(colonCoverage).toBeGreaterThanOrEqual(0.03)
    expect(colonCoverage).toBeLessThanOrEqual(0.065)
    const plus = loadPng('nixie-plus.png').png
    const plusCoverage = alphaFraction(plus, a => a > 16)
    expect(plusCoverage).toBeGreaterThanOrEqual(0.075)
    expect(plusCoverage).toBeLessThanOrEqual(0.11)
    // ドットも被覆率だけを見る。実測 0.0301 (Issue #253 で
    // 0.021 から上昇) に対し帯域 0.015–0.035 は不変で収まる
    // (上限は色ベース除去前の実測 0.058 と fixture の 0.235 の
    // どちらも下回る)。
    const dot = loadPng('nixie-dot.png').png
    const dotCoverage = alphaFraction(dot, a => a > 16)
    expect(dotCoverage).toBeGreaterThanOrEqual(0.015)
    expect(dotCoverage).toBeLessThanOrEqual(0.035)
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

  it('NXA-09: 数字グリフのフィラメント芯 bbox は全数字で位置・大きさが揃う (Issue #250 / #253)', () => {
    // Issue #250 で管ガラスが無くなり、alpha > 16 の bbox は
    // もはや「管が全高・x 範囲一致」という前提で測れない。
    // そこで bbox の規約をフィラメント芯 (alpha ≥ 180) の
    // 画素の最小/最大インデックス (両端含む) に揃え直し、
    // 芯の位置・大きさの均一性を固定する。
    // 実測 (minX–maxX, minY–maxY, 高さ; Issue #253 後の再実測。
    // #250 時点からは各辺 ±1px 以内の変動のみで、芯そのものが
    // 動いていないことの確認を兼ねる):
    //   0: 27–68, 27–125, 99  / 1: 36–52, 25–121, 97
    //   2: 28–69, 27–125, 99  / 3: 28–69, 26–125, 100
    //   4: 27–69, 28–123, 96  / 5: 28–69, 28–125, 98
    //   6: 27–69, 28–125, 98  / 7: 27–69, 28–123, 96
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
    // maxY 121–125、高さ 96–100)。
    for (const box of boxes) {
      expect(box.minY).toBeGreaterThanOrEqual(25)
      expect(box.minY).toBeLessThanOrEqual(28)
      expect(box.maxY).toBeGreaterThanOrEqual(121)
      expect(box.maxY).toBeLessThanOrEqual(125)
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
    // 文字 5 点 (Issue #330) の実測は 0.031–0.084 で上限内に
    // 収まるため、前半の条項は文字へも拡張する (後半の灰色 = 0
    // は文字では成り立たないので拡張しない。N330-NXA-04 参照)。
    for (const name of ALL_18_FILES) {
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
    // ガラス残存ゼロの直接ピン (Issue #250 レビュー修正): 管
    // ガラスの灰色成分は低彩度 (chroma = max(R,G,B) − min(R,G,B)
    // ≤ 8) かつ R ≥ 30 の画素として残っていた (fixture 実測:
    // 全点に 624–2,981 px)。色ベース除去後のコミット済み
    // グリフでは全 13 点でちょうど 0 px であることを固定する
    // (白熱した芯は chroma がこの条件に入らないことは除去側の
    // 実測で確認済み)。文字 5 点では白熱フィラメント芯の低彩度
    // 画素が C 1px・H 4px だけ述語に触れる (RGB ≈ (252,250,244)、
    // alpha 254 の芯そのものでガラス残渣ではない、Issue #330
    // 実装報告で切り分け済み) ため、0 の pin は 13 点に閉じ、
    // 文字は N330-NXA-04 の上限 pin で固定する。
    for (const name of ALL_NIXIE_FILES) {
      const { png } = loadPng(name)
      let gray = 0
      for (let i = 0; i < png.rgba.length; i += 4) {
        const r = png.rgba[i]
        const chroma =
          Math.max(r, png.rgba[i + 1], png.rgba[i + 2]) -
          Math.min(r, png.rgba[i + 1], png.rgba[i + 2])
        if (chroma <= 8 && r >= 30) gray++
      }
      expect(gray).toBe(0)
    }
  })

  it('NXA-13: フィラメント芯の右下に形に沿った黒い影が焼き込まれている (Issue #250)', () => {
    // 影は芯を offset (+3, +4) ずらしてぼかし 6・alpha ×0.70 で
    // 焼き込まれるため、黒い画素 (R・G・B とも ≤ 16 かつ
    // alpha > 16) のうち、右下方向を逆向きにたどると芯
    // (alpha ≥ 180) に届くものが大量に存在するはず。
    // 測定定義: 黒画素 (x, y) について dx ∈ [0, 6]・
    // dy ∈ [0, 7] のいずれかで (x − dx, y − dy) が芯画素に
    // なるものの数 (ぼかしで影が芯の輪郭より広がる分を含む)。
    // 実測: 数字 508–895、コロン 284、プラス 522、ドット 150。
    // 影の無い旧原画では数字 1 が 0、数字 8 が 1、ドットが 0。
    // 文字 5 点 (Issue #330) の実測は 473–724 で下限 100 を
    // 大きく上回るため、本条項は文字へも拡張する (全 18 点)。
    for (const name of ALL_18_FILES) {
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

  it('NXA-14: 影の広がりは芯 bbox に対して下右へ偏り、上左へはぼかしの回り込みのみ (影パラメータの実測ピン、Issue #250 / #253)', () => {
    // 影パラメータ (offset (+3, +4)・ぼかし半径 6・alpha ×0.70;
    // Issue #253 で半径 3 → 6 / 倍率 0.55 → 0.70) のうち、
    // 方向と広がりをコミット済みアセットの実測で固定する
    // (定数そのもののピンは生成器側の Python テストにある)。
    // 黒い影画素 (max(R, G, B) ≤ 16 かつ alpha > 16) が芯
    // (alpha ≥ 180) の bbox の外側へどう広がるかを見る。
    // 実測 (全 13 点): 画素数は右 11–928 / 下 3–470 に対し
    // 左 0–147 / 上 0–79 で、全点で右 > 左・下 > 上 (下右への
    // 偏り)。広がりの最大値 (bbox からの距離) は右 2–12px・
    // 下 1–12px に対し、左 ≤6px・上 ≤5px (ぼかしの回り込み
    // のみで、offset の向きには届かない)。数字 10 点だけでは
    // 画素数 右 300–928 / 下 132–470、extent は右 9–12px・
    // 下 9–12px・左 2–6px・上 2–5px と全方向にハローが
    // 広がる。最小ケースはプラス (画素数 右 11 / 下 3、
    // extent 右 2px / 下 1px: 芯 bbox が横に広く影の多くが
    // bbox 内に収まるため)。
    // 影が無い・中央対称・左上方向のいずれでもこのピンは
    // 落ちる。ガラス残存ありの旧グリフ (fixture) は全点で
    // 落ちることも実測済み: 大半は 下 ≤ 上 (ガラスの反射が
    // 上側に多い) で偏り条項に反し、残りも上 extent 20px
    // 以上が上限 5px を大きく超える。
    // 文字 5 点 (Issue #330) は左 extent が h=7 / n=9 と共通帯
    // (≤6) を超えるため本ケースには含めず、13 点に閉じる。
    // 文字の偏りと extent は専用帯域で N330-NXA-03 が固定する。
    for (const name of ALL_NIXIE_FILES) {
      const { png } = loadPng(name)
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
      let right = 0
      let left = 0
      let below = 0
      let above = 0
      let rightExtent = 0
      let leftExtent = 0
      let belowExtent = 0
      let aboveExtent = 0
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const i = (y * png.width + x) * 4
          const isShadow =
            png.rgba[i + 3] > 16 &&
            png.rgba[i] <= 16 &&
            png.rgba[i + 1] <= 16 &&
            png.rgba[i + 2] <= 16
          if (!isShadow) continue
          if (x > maxX) {
            right++
            rightExtent = Math.max(rightExtent, x - maxX)
          }
          if (x < minX) {
            left++
            leftExtent = Math.max(leftExtent, minX - x)
          }
          if (y > maxY) {
            below++
            belowExtent = Math.max(belowExtent, y - maxY)
          }
          if (y < minY) {
            above++
            aboveExtent = Math.max(aboveExtent, minY - y)
          }
        }
      }
      // 全 13 点共通: 影の存在 (画素数の下限は最小ケースの
      // プラス実測 右 11 / 下 3 から)、下右への偏り (右 > 左・
      // 下 > 上)、extent の帯 (下右は offset + ぼかしの届く
      // 範囲、上左は回り込みのみ)。
      expect(right).toBeGreaterThanOrEqual(10)
      expect(below).toBeGreaterThanOrEqual(2)
      expect(right).toBeGreaterThan(left)
      expect(below).toBeGreaterThan(above)
      expect(rightExtent).toBeGreaterThanOrEqual(2)
      expect(rightExtent).toBeLessThanOrEqual(12)
      expect(belowExtent).toBeGreaterThanOrEqual(1)
      expect(belowExtent).toBeLessThanOrEqual(12)
      expect(leftExtent).toBeLessThanOrEqual(6)
      expect(aboveExtent).toBeLessThanOrEqual(5)
      // 数字 10 点は影が厚く、画素数と下右 extent に強い下限を
      // 置ける (実測: 右 ≥300 / 下 ≥132、extent 右・下とも
      // 9–12px)。左・上にも extent ≥2px のハローがある
      // (実測 左 2–6px / 上 2–5px)。
      if (name.startsWith('nixie-digit-')) {
        expect(right).toBeGreaterThanOrEqual(150)
        expect(below).toBeGreaterThanOrEqual(100)
        expect(rightExtent).toBeGreaterThanOrEqual(9)
        expect(belowExtent).toBeGreaterThanOrEqual(9)
        expect(leftExtent).toBeGreaterThanOrEqual(2)
        expect(aboveExtent).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it('N330-NXA-02: 文字 5 点のバイト数は数字と分離した専用帯域で固定する (Issue #330)', () => {
    // 文字は字形が太く情報量が多いため、全点が NXA-06 の個別
    // 上限 14KB を超える。帯域は NXA-06 と分離し、最終実測
    // (c 22,600 / h 19,575 / a 26,131 / i 15,075 / n 22,608、
    // 合計 105,989 B) に最小限の余裕だけを足す: 個別 14–28KB、
    // 合計 100–112KB。下限は欠落・空ファイル検出、上限は
    // ガラス残存ありの太い別字形への回帰検出が目的 (NXA-06 の
    // 帯域根拠の文章化に倣う)。全 18 点の合計は 217,224 B。
    let total = 0
    for (const name of LETTER_FILES) {
      const bytes = readFileSync(new URL(`./${name}`, import.meta.url))
      // 8bit RGBA のヘッダ条項は文字でも同じ (NXA-06 と同型)。
      expect(bytes[24]).toBe(8)
      expect(bytes[25]).toBe(6)
      total += bytes.byteLength
      expect(bytes.byteLength).toBeGreaterThan(14 * 1024)
      expect(bytes.byteLength).toBeLessThan(28 * 1024)
    }
    expect(total).toBeGreaterThan(100 * 1024)
    expect(total).toBeLessThan(112 * 1024)
  })

  it('N330-NXA-03: 文字 5 点の画素性質は、数字から転用可能な観点と文字専用帯域で固定する (Issue #330)', () => {
    // 最終実測 (測定定義は NXA-07/12/13/14 と同じ):
    //   被覆率 (alpha > 16): c .620 / h .700 / a .785 / i .568 /
    //     n .759 — 数字の帯域 0.19–0.43 には入らないため文字
    //     専用帯域 0.56–0.80 で固定する。
    //   明るい芯 (alpha ≥ 180) の割合: .142–.314 — 数字の下限
    //     条項 (≥ 0.04) をそのまま流用できる。
    //   影の近傍画素数 (NXA-13 の定義): 473–724 — 下限 ≥100 を
    //     流用できる (NXA-13 本体も文字へ拡張済み)。
    //   影 extent: 右 2–12 / 下 1–4 / 上 0–4 は NXA-14 の共通帯
    //     に入るが、左は h=7 / n=9 と共通帯 (≤6) を超えるため
    //     文字専用に ≤10 とする。偏り (右 > 左・下 > 上) は
    //     全点で成り立つ。芯 bbox の均一性 (NXA-09) は字ごとに
    //     形が違うため求めない。
    for (const name of LETTER_FILES) {
      const { png } = loadPng(name)
      const coverage = alphaFraction(png, a => a > 16)
      expect(coverage).toBeGreaterThanOrEqual(0.56)
      expect(coverage).toBeLessThanOrEqual(0.8)
      expect(alphaFraction(png, a => a >= 180)).toBeGreaterThanOrEqual(0.04)

      let minX = png.width
      let maxX = -1
      let minY = png.height
      let maxY = -1
      const core = new Set<number>()
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          if (alphaAt(png, x, y) >= 180) {
            core.add(y * png.width + x)
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
        }
      }
      let shadow = 0
      let right = 0
      let left = 0
      let below = 0
      let above = 0
      let rightExtent = 0
      let leftExtent = 0
      let belowExtent = 0
      let aboveExtent = 0
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const i = (y * png.width + x) * 4
          const isBlack =
            png.rgba[i] <= 16 && png.rgba[i + 1] <= 16 && png.rgba[i + 2] <= 16
          if (png.rgba[i + 3] > 16 && isBlack) {
            let nearCore = false
            for (let dy = 0; dy <= 7 && !nearCore; dy++) {
              for (let dx = 0; dx <= 6 && !nearCore; dx++) {
                if (core.has((y - dy) * png.width + (x - dx))) {
                  nearCore = true
                }
              }
            }
            if (nearCore) shadow++
            if (x > maxX) {
              right++
              rightExtent = Math.max(rightExtent, x - maxX)
            }
            if (x < minX) {
              left++
              leftExtent = Math.max(leftExtent, minX - x)
            }
            if (y > maxY) {
              below++
              belowExtent = Math.max(belowExtent, y - maxY)
            }
            if (y < minY) {
              above++
              aboveExtent = Math.max(aboveExtent, minY - y)
            }
          }
        }
      }
      expect(shadow).toBeGreaterThanOrEqual(100)
      expect(right).toBeGreaterThan(left)
      expect(below).toBeGreaterThan(above)
      expect(rightExtent).toBeGreaterThanOrEqual(2)
      expect(rightExtent).toBeLessThanOrEqual(12)
      expect(belowExtent).toBeGreaterThanOrEqual(1)
      expect(belowExtent).toBeLessThanOrEqual(12)
      expect(aboveExtent).toBeLessThanOrEqual(5)
      expect(leftExtent).toBeLessThanOrEqual(10)
    }
  })

  it('N330-NXA-04: 文字の灰色残存は 0 ではなく上限 pin (≤8 px) で固定する (Issue #330)', () => {
    // 測定定義は NXA-12 後半と同じ (chroma ≤ 8 かつ R ≥ 30)。
    // 最終実測: c=1 / h=4 / a=0 / i=0 / n=0 px。0 でない画素は
    // いずれも RGB ≈ (252,250,244)・alpha 254 の白熱フィラ
    // メント芯そのもので、ガラス由来の残渣はゼロであることを
    // 実装報告で切り分け済み (数字は芯の低彩度画素が述語に
    // 触れない字形だったため 0 にできていた)。上限 8 は実測
    // 最大 4 の 2 倍で、ガラス残存 (fixture 実測は全点
    // 624–2,981 px) への回帰はこの上限でも十分に検出できる。
    for (const name of LETTER_FILES) {
      const { png } = loadPng(name)
      let gray = 0
      for (let i = 0; i < png.rgba.length; i += 4) {
        const r = png.rgba[i]
        const chroma =
          Math.max(r, png.rgba[i + 1], png.rgba[i + 2]) -
          Math.min(r, png.rgba[i + 1], png.rgba[i + 2])
        if (chroma <= 8 && r >= 30) gray++
      }
      expect(gray).toBeLessThanOrEqual(8)
    }
  })

  it('N330-NXA-05: 全 18 点の sha256 は相異なる (Issue #330、NXA-07 の相異性 pin の拡張)', () => {
    const hashes = ALL_18_FILES.map(name =>
      sha256Hex(readFileSync(new URL(`./${name}`, import.meta.url)))
    )
    expect(new Set(hashes).size).toBe(ALL_18_FILES.length)
  })
})
