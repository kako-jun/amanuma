/**
 * plates の単体テスト (Issue #64)。
 *
 * 写実プレートは装飾レイヤーであり、読み込みに失敗しても
 * ゲームが成立することが仕様。Assets.load が失敗した場合に
 * loadPlates が例外を投げず、全テクスチャ getter が null の
 * ままになる (フォールバック) ことと、ビーカー内側矩形
 * BEAKER_INNER の幾何学的な妥当性を固定する。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('pixi.js', () => ({
  Assets: {
    load: vi.fn(() => Promise.reject(new Error('load failed'))),
  },
  Texture: {
    from: vi.fn(() => ({ source: { wrapMode: '' } })),
  },
}))

import {
  BEAKER_INNER,
  getBeakerTexture,
  getCausticsTexture,
  getEnvTexture,
  getFeatherTexture,
  loadPlates,
} from './plates'

describe('plates', () => {
  it('BEAKER_INNER は 0..1 の範囲で left<right / top<bottom の正の矩形', () => {
    expect(BEAKER_INNER.left).toBeGreaterThanOrEqual(0)
    expect(BEAKER_INNER.top).toBeGreaterThanOrEqual(0)
    expect(BEAKER_INNER.right).toBeLessThanOrEqual(1)
    expect(BEAKER_INNER.bottom).toBeLessThanOrEqual(1)
    expect(BEAKER_INNER.left).toBeLessThan(BEAKER_INNER.right)
    expect(BEAKER_INNER.top).toBeLessThan(BEAKER_INNER.bottom)
  })

  it('読み込み前は全 getter が null', () => {
    expect(getBeakerTexture()).toBeNull()
    expect(getEnvTexture()).toBeNull()
    expect(getCausticsTexture()).toBeNull()
    expect(getFeatherTexture()).toBeNull()
  })

  it('loadPlates は読み込み失敗でも例外を投げず、全 getter が null のまま (フォールバック固定)', async () => {
    await expect(loadPlates()).resolves.toBeUndefined()
    expect(getBeakerTexture()).toBeNull()
    expect(getEnvTexture()).toBeNull()
    expect(getCausticsTexture()).toBeNull()
    expect(getFeatherTexture()).toBeNull()
  })

  it('loadPlates は 1 点の失敗で他を巻き込まない (アセット単位フォールバック, should#2)', async () => {
    // モジュールレベルのテクスチャ保持を分離するため、モックを差し替えて
    // plates を読み直す。env だけ失敗させ、beaker / caustics は成功させる。
    vi.resetModules()
    const pixi = await import('pixi.js')
    const beakerTex = { source: { wrapMode: '' } }
    const causticsTex = { source: { wrapMode: '' } }
    const loadMock = pixi.Assets.load as unknown as ReturnType<typeof vi.fn>
    loadMock.mockImplementation((url: string) => {
      if (String(url).includes('beaker')) return Promise.resolve(beakerTex)
      if (String(url).includes('caustics')) return Promise.resolve(causticsTex)
      return Promise.reject(new Error('env load failed'))
    })
    const fresh = await import('./plates')
    await expect(fresh.loadPlates()).resolves.toBeUndefined()
    // 成功した 2 点は生き、失敗した env だけが null。
    expect(fresh.getBeakerTexture()).toBe(beakerTex)
    expect(fresh.getCausticsTexture()).toBe(causticsTex)
    expect(fresh.getEnvTexture()).toBeNull()
    // コースティクス成功時は wrapMode が repeat に設定される。
    expect(causticsTex.source.wrapMode).toBe('repeat')
  })
})
