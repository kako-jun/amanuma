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
