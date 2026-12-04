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
})
