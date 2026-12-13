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
    const fake = { width: 96, height: 144 } as unknown as Texture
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
    // グリフ 13 点のファイルサイズの tripwire。Issue #253 で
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
    // ガラス残存ゼロの直接ピン (Issue #250 レビュー修正): 管
    // ガラスの灰色成分は低彩度 (chroma = max(R,G,B) − min(R,G,B)
    // ≤ 8) かつ R ≥ 30 の画素として残っていた (fixture 実測:
    // 全点に 624–2,981 px)。色ベース除去後のコミット済み
    // グリフでは全 13 点でちょうど 0 px であることを固定する
    // (白熱した芯は chroma がこの条件に入らないことは除去側の
    // 実測で確認済み)。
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
})
