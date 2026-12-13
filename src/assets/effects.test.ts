/**
 * エフェクトアートワーク (src/assets/effects.ts) の単体テスト (Issue #82)。
 *
 * 観点番号はテスト設計の FX-01〜FX-11 に対応する。
 *
 * - FX-01〜FX-07 / FX-11: `pickEffectTexture` の純粋関数としての振る舞い
 *   (null フィルタ、バケット境界、クランプ)。
 * - FX-08〜FX-10: getter の未読み込み状態と、`Assets.load` 失敗時の
 *   アセット単位フォールバック (plates.test.ts と同じく pixi.js を
 *   モックし、FX-10 では vi.resetModules + dynamic import で
 *   モジュール状態を分離する)。
 */
import { describe, expect, it, vi } from 'vitest'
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
  getBubbleTextures,
  getCondensationTextures,
  getCrackTextures,
  getDropletTextures,
  getGlowTextures,
  getRayTextures,
  loadEffectTextures,
  pickEffectTexture,
} from './effects'

/** テクスチャの代用品。同一性 (toBe) で識別する。 */
function fakeTexture(label: string): Texture {
  return { width: 96, height: 96, label } as unknown as Texture
}

const A = fakeTexture('A')
const B = fakeTexture('B')
const C = fakeTexture('C')
const D = fakeTexture('D')

describe('pickEffectTexture (Issue #82)', () => {
  it('FX-01: 空配列では null', () => {
    expect(pickEffectTexture([], 0)).toBeNull()
    expect(pickEffectTexture([], 0.5)).toBeNull()
    expect(pickEffectTexture([], 1)).toBeNull()
  })

  it('FX-02: 全点 null では r によらず null', () => {
    const allNull: (Texture | null)[] = [null, null, null]
    expect(pickEffectTexture(allNull, 0)).toBeNull()
    expect(pickEffectTexture(allNull, 0.5)).toBeNull()
    expect(pickEffectTexture(allNull, 1)).toBeNull()
  })

  it('FX-03: null はインデックス計算の前に除外される', () => {
    const textures: (Texture | null)[] = [null, A, null, B]
    expect(pickEffectTexture(textures, 0)).toBe(A)
    expect(pickEffectTexture(textures, 0.5)).toBe(B)
    expect(pickEffectTexture(textures, 0.99)).toBe(B)
  })

  it('FX-04: バケット境界 (4 点で r=0.25 ごとに切り替わる)', () => {
    const textures = [A, B, C, D]
    expect(pickEffectTexture(textures, 0)).toBe(A)
    expect(pickEffectTexture(textures, 0.249)).toBe(A)
    expect(pickEffectTexture(textures, 0.25)).toBe(B)
    expect(pickEffectTexture(textures, 0.5)).toBe(C)
    expect(pickEffectTexture(textures, 0.75)).toBe(D)
    expect(pickEffectTexture(textures, 0.999)).toBe(D)
  })

  it('FX-05: r=1 と r>1 は最後のテクスチャへクランプされる', () => {
    const textures = [A, B, C, D]
    expect(pickEffectTexture(textures, 1)).toBe(D)
    expect(pickEffectTexture(textures, 1.001)).toBe(D)
    expect(pickEffectTexture(textures, 2)).toBe(D)
  })

  it('FX-06: 負の r は最初のテクスチャへクランプされる', () => {
    expect(pickEffectTexture([A, B], -0.001)).toBe(A)
    expect(pickEffectTexture([A, B], -1)).toBe(A)
    expect(pickEffectTexture([null, B], -0.5)).toBe(B)
  })

  it('FX-07: [null, A] では r によらず A', () => {
    const textures: (Texture | null)[] = [null, A]
    expect(pickEffectTexture(textures, 0)).toBe(A)
    expect(pickEffectTexture(textures, 0.5)).toBe(A)
    expect(pickEffectTexture(textures, 1)).toBe(A)
  })

  it('FX-11: NaN の r では null を返す (戻り値型 Texture | null の契約)', () => {
    expect(pickEffectTexture([A, B], Number.NaN)).toBeNull()
  })
})

describe('effect texture getters / loadEffectTextures (Issue #82)', () => {
  it('FX-08: 読み込み前は各 getter が規定本数の all-null 配列を返す', () => {
    expect(getCrackTextures()).toHaveLength(4)
    expect(getGlowTextures()).toHaveLength(2)
    expect(getBubbleTextures()).toHaveLength(4)
    expect(getDropletTextures()).toHaveLength(2)
    expect(getCondensationTextures()).toHaveLength(3)
    expect(getRayTextures()).toHaveLength(4)
    for (const textures of [
      getCrackTextures(),
      getGlowTextures(),
      getBubbleTextures(),
      getDropletTextures(),
      getCondensationTextures(),
      getRayTextures(),
    ]) {
      expect(textures.every(t => t === null)).toBe(true)
    }
  })

  it('FX-09: Assets.load が全点失敗しても loadEffectTextures は例外を投げず、getter は all-null のまま', async () => {
    await expect(loadEffectTextures()).resolves.toBeUndefined()
    for (const textures of [
      getCrackTextures(),
      getGlowTextures(),
      getBubbleTextures(),
      getDropletTextures(),
      getCondensationTextures(),
      getRayTextures(),
    ]) {
      expect(textures.every(t => t === null)).toBe(true)
    }
  })

  it('FX-10: 部分失敗では失敗したスロットだけ null のままになる', async () => {
    // モジュールレベルのテクスチャ保持を分離するため、モックを差し替えて
    // effects を読み直す (plates.test.ts の should#2 と同じ流儀)。
    // fx-crack-2 だけ失敗させ、他は成功させる。
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) => {
      if (String(url).includes('fx-crack-2')) {
        return Promise.reject(new Error('crack-2 load failed'))
      }
      return Promise.resolve({ source: { url: String(url) } })
    })
    const fresh = await import('./effects')
    await expect(fresh.loadEffectTextures()).resolves.toBeUndefined()

    const cracks = fresh.getCrackTextures()
    expect(cracks).toHaveLength(4)
    // CRACK_URLS の 2 番目 (fx-crack-2) だけが null。
    expect(cracks[1]).toBeNull()
    expect(cracks[0]).not.toBeNull()
    expect(cracks[2]).not.toBeNull()
    expect(cracks[3]).not.toBeNull()
    // 他の種類は全点成功している。
    for (const textures of [
      fresh.getGlowTextures(),
      fresh.getBubbleTextures(),
      fresh.getDropletTextures(),
      fresh.getCondensationTextures(),
      fresh.getRayTextures(),
    ]) {
      expect(textures.every(t => t !== null)).toBe(true)
    }
  })
})

/**
 * loadOrNull のリトライ + 警告 (Issue #269、effects)。
 *
 * plates.test.ts の T269-B1/B2 と対になる固定: effects.ts の loadOrNull も
 * plates.ts と同じ流儀 (失敗時 1 回リトライ + 最終失敗時は URL 入りの
 * console.warn をちょうど 1 回) で書かれているため、FX-10 と同じ
 * ハーネス (共有モックの差し替え + モジュール読み直し) で
 * fx-crack-2 を対象に同じ観点を固定する。他のアセットは常時成功させる。
 */
describe('loadOrNull のリトライと警告 (Issue #269, effects)', () => {
  /**
   * effects を読み直し、fx-crack-2 の Assets.load 挙動だけを差し替える。
   * crack-2 への呼び出し回数と、最初に渡された URL を返す。
   */
  async function loadWithCrack2Behaviour(
    crack2Load: (attempt: number) => Promise<unknown>
  ) {
    vi.resetModules()
    const pixi = await import('pixi.js')
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    let attempts = 0
    let crack2Url: string | null = null
    loadMock.mockImplementation((url: string) => {
      const u = String(url)
      if (u.includes('fx-crack-2')) {
        attempts += 1
        crack2Url ??= u
        return crack2Load(attempts)
      }
      return Promise.resolve({ source: { url: u } })
    })
    const fresh = await import('./effects')
    await expect(fresh.loadEffectTextures()).resolves.toBeUndefined()
    return { fresh, attempts: () => attempts, crack2Url: () => crack2Url }
  }

  it('T269-E1 (plates T269-B1 相当): 1 回失敗 → リトライ成功ではテクスチャが返り、fx-crack-2 について warn は呼ばれない', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const crack2Tex = { source: { url: 'fx-crack-2' } }
      const loaded = await loadWithCrack2Behaviour(attempt =>
        attempt === 1
          ? Promise.reject(new Error('transient 404'))
          : Promise.resolve(crack2Tex)
      )
      // ちょうど 2 回試行され、2 回目の成功がそのまま生きる
      // (CRACK_URLS の 2 番目 = fx-crack-2 のスロット)。
      expect(loaded.attempts()).toBe(2)
      expect(loaded.fresh.getCrackTextures()[1]).toBe(crack2Tex)
      // 成功したアセットについては最終失敗の warn を残さない
      // (他アセットも全点成功のため、warn は一切呼ばれない)。
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('T269-E2 (plates T269-B2 相当): 2 回失敗では null が返り、URL を含む console.warn がちょうど 1 回呼ばれる', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const loaded = await loadWithCrack2Behaviour(() =>
        Promise.reject(new Error('persistent 404'))
      )
      // 初回 + リトライ 1 回の計 2 回で打ち切り、それ以上は試行しない。
      expect(loaded.attempts()).toBe(2)
      const cracks = loaded.fresh.getCrackTextures()
      expect(cracks[1]).toBeNull()
      expect(cracks[0]).not.toBeNull()
      expect(cracks[2]).not.toBeNull()
      expect(cracks[3]).not.toBeNull()
      // 最終失敗の warn は fx-crack-2 についてちょうど 1 回で、実際に
      // Assets.load へ渡された URL をそのまま含む。
      const crack2Warns = warnSpy.mock.calls.filter(call =>
        String(call[0]).includes('fx-crack-2')
      )
      expect(crack2Warns).toHaveLength(1)
      expect(crack2Warns[0][0]).toBe(
        `[effects] failed to load texture after retry: ${loaded.crack2Url()}`
      )
      expect(String(crack2Warns[0][0])).toContain(loaded.crack2Url())
    } finally {
      warnSpy.mockRestore()
    }
  })
})
