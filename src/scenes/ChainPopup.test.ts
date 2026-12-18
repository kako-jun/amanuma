/**
 * ChainPopup (Pixi ラッパ) のテスト (Issue #44)。
 *
 * 仕様から:
 * - show(level) で可視になり、数字は level、ラベルは言語に依らない
 *   英語固定の "CHAIN" (Issue #315、辞書には載らない) になる。
 * - show(1) (最小段未満) では出ない。
 * - update(deltaMs) で時間軸が進み、≈900ms で不可視に戻る。
 * - 表示中の再 show は段を差し替えて時間軸をやり直し、ピークは
 *   より大きくなる。
 * - clear() は即座に隠す。
 * - ニキシー原画が揃わない環境では renderMode 'fallback' (単一
 *   テキスト)、揃えば 'artwork'。
 *
 * jsdom では実テクスチャは読み込まれないため、既定は fallback。
 * artwork 経路は NixieScoreDisplay.test.ts と同じ偽テクスチャ注入で
 * 固定する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Sprite, type Container, type Text, type Texture } from 'pixi.js'
import { ChainPopup } from './ChainPopup'
import type { NixieTextureSet } from './NixieScoreDisplay'
import { setLanguage } from '../lib/language'

interface Internals {
  content: Container
  glyphRow: { container: Container } | null
  labelText: Text | null
  fallbackText: Text | null
  fitScale: number
}

function internals(p: ChainPopup): Internals {
  return p as unknown as Internals
}

function fakeTexture(label: string): Texture {
  return {
    label,
    width: 96,
    height: 144,
    frame: { x: 0, y: 0, width: 96, height: 144 },
    orig: { x: 0, y: 0, width: 96, height: 144 },
    rotate: 0,
    dynamic: false,
  } as unknown as Texture
}

function artworkTextures(): NixieTextureSet {
  return {
    digits: Array.from({ length: 10 }, (_, i) => fakeTexture(`digit-${i}`)),
    plus: fakeTexture('plus'),
    colon: fakeTexture('colon'),
  }
}

describe('ChainPopup fallback (Issue #44)', () => {
  let popup: ChainPopup | null = null

  afterEach(() => {
    popup?.destroy({ children: true })
    popup = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  it('CPP-01: テクスチャ無しでは fallback で、初期は不可視・段 0', () => {
    popup = new ChainPopup(undefined, 240)
    expect(popup.renderMode).toBe('fallback')
    expect(popup.visible).toBe(false)
    expect(popup.currentChainLevel).toBe(0)
  })

  it('CPP-02: show(2) で可視になり、テキストは「2 CHAIN」(ja でも英語固定、Issue #315)', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    expect(popup.visible).toBe(true)
    expect(popup.currentChainLevel).toBe(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
    // 出現開始のポーズ: スケールは開始値 ≈0.6、alpha はフェードイン
    // の始点 0 (レビュー修正 SHOULD-2 で alpha 1 → 0 に変更)。
    const { content } = internals(popup)
    expect(content.alpha).toBe(0)
    expect(content.scale.x).toBeCloseTo(0.6, 10)
    expect(content.scale.y).toBeCloseTo(0.6, 10)
    // フェードイン 90ms で alpha 1 に達する。
    popup.update(90)
    expect(content.alpha).toBe(1)
  })

  it('CPP-03: show(1) では出ない (最小段未満)', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(1)
    expect(popup.visible).toBe(false)
    expect(popup.currentChainLevel).toBe(0)
    popup.update(100)
    expect(popup.visible).toBe(false)
  })

  it('CPP-04: 英語でも「2 CHAIN」になる (英語固定ラベル + 語間スペース)', () => {
    setLanguage('en')
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
    expect(popup.currentChainLevel).toBe(2)
  })

  it('CPP-05: 2 桁の段もそのまま数字になる', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(12)
    expect(internals(popup).fallbackText?.text).toBe('12 CHAIN')
    expect(popup.currentChainLevel).toBe(12)
  })

  it('CPP-06: update で時間軸が進む: 出現 → 保持 → フェード → 900ms で不可視', () => {
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)

    popup.update(180) // 出現完了。
    expect(popup.visible).toBe(true)
    expect(content.scale.x).toBeCloseTo(1, 10)
    expect(content.alpha).toBe(1)
    expect(content.y).toBe(0)

    popup.update(420) // 累積 600ms: まだ完全表示。
    expect(popup.visible).toBe(true)
    expect(content.alpha).toBe(1)

    popup.update(150) // 累積 750ms: フェード中 (半分)。
    expect(popup.visible).toBe(true)
    expect(content.alpha).toBeLessThan(1)
    expect(content.alpha).toBeGreaterThan(0)
    expect(content.y).toBeLessThan(0) // 上へ漂う。

    popup.update(150) // 累積 900ms: 消える。
    expect(popup.visible).toBe(false)

    popup.update(1000) // その後も不可視のまま。
    expect(popup.visible).toBe(false)
  })

  it('CPP-07: 表示中の再 show は段を差し替え、時間軸を最初からやり直す', () => {
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)
    popup.update(500) // 保持区間 (スケール 1)。
    expect(content.scale.x).toBeCloseTo(1, 10)

    popup.show(3)
    expect(popup.currentChainLevel).toBe(3)
    expect(internals(popup).fallbackText?.text).toBe('3 CHAIN')
    // 時間軸リスタート: 出現開始スケールへ戻る。
    expect(content.scale.x).toBeCloseTo(0.6, 10)
    // リスタートから 900ms で消える (旧時間軸の残り 400ms ではない)。
    popup.update(899)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)
  })

  it('CPP-08: 再 show のピークスケールは前の段より大きい', () => {
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)
    popup.update(99) // 出現ピーク付近 (180ms の 55%)。
    const peakLevel2 = content.scale.x
    expect(peakLevel2).toBeGreaterThan(1.0)

    popup.show(4)
    popup.update(99)
    const peakLevel4 = content.scale.x
    expect(peakLevel4).toBeGreaterThan(peakLevel2)
  })

  it('CPP-09: clear() は即座に隠し、その後の update でも戻らない', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(3)
    popup.update(100)
    expect(popup.visible).toBe(true)
    popup.clear()
    expect(popup.visible).toBe(false)
    expect(popup.currentChainLevel).toBe(0)
    popup.update(100)
    expect(popup.visible).toBe(false)
  })

  it('CPP-10: 表示中の show(1) は表示を消さず、段も変えない', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    popup.update(100)
    popup.show(1)
    expect(popup.visible).toBe(true)
    expect(popup.currentChainLevel).toBe(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('CPP-11: update(NaN) / update(負値) は例外なく、時間軸も進めない', () => {
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)
    expect(() => {
      popup!.update(Number.NaN)
      popup!.update(-50)
    }).not.toThrow()
    expect(popup.visible).toBe(true)
    expect(content.scale.x).toBeCloseTo(0.6, 10)
    // 正常な update では正味の分だけ進む。
    popup.update(180)
    expect(content.scale.x).toBeCloseTo(1, 10)
  })

  it('CPP-12: 消えた後の再 show は新しい表示として出る', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    popup.update(900)
    expect(popup.visible).toBe(false)
    popup.show(2)
    expect(popup.visible).toBe(true)
    expect(popup.currentChainLevel).toBe(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })
})

describe('ChainPopup artwork (Issue #44)', () => {
  let popup: ChainPopup | null = null

  afterEach(() => {
    popup?.destroy({ children: true })
    popup = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  it('CPP-20: 数字テクスチャが揃うと artwork で、数字グリフとラベルが分かれる (ラベルは ja でも CHAIN、Issue #315)', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    expect(popup.renderMode).toBe('artwork')
    const { glyphRow, labelText, fallbackText } = internals(popup)
    expect(glyphRow).not.toBeNull()
    expect(fallbackText).toBeNull()

    popup.show(3)
    expect(popup.visible).toBe(true)
    expect(popup.currentChainLevel).toBe(3)
    expect(labelText?.text).toBe('CHAIN')
    // 数字グリフは '3' のテクスチャを持つスプライト 1 点。
    const sprites = (glyphRow!.container.children as Sprite[]).filter(
      s => s.visible
    )
    expect(sprites).toHaveLength(1)
    expect((sprites[0].texture as unknown as { label: string }).label).toBe(
      'digit-3'
    )
  })

  it('CPP-21: 英語でもラベルが CHAIN になる (ja と同一)', () => {
    setLanguage('en')
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    expect(internals(popup).labelText?.text).toBe('CHAIN')
  })

  it('CPP-22: 2 桁の段ではグリフが 2 点並ぶ', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(12)
    const sprites = (
      internals(popup).glyphRow!.container.children as Sprite[]
    ).filter(s => s.visible)
    expect(
      sprites.map(s => (s.texture as unknown as { label: string }).label)
    ).toEqual(['digit-1', 'digit-2'])
  })

  it('CPP-23: 数字テクスチャが 1 点でも欠けると fallback に倒れる', () => {
    const textures = artworkTextures()
    textures.digits = textures.digits.map((t, i) => (i === 5 ? null : t))
    popup = new ChainPopup(textures, 240)
    expect(popup.renderMode).toBe('fallback')
    popup.show(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('CPP-25: ラベル幅をスタブすると chainPopupRowLayout 通りの fitScale と x 配置が適用される', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    const { glyphRow, labelText } = internals(popup)
    // ラベル幅を実測不能な環境でも固定できるよう、インスタンスへ
    // width を直接定義する (素の JS の defineProperty パターン)。
    Object.defineProperty(labelText!, 'width', {
      value: 100,
      configurable: true,
    })
    popup.show(3)
    const glyphWidth = (glyphRow as unknown as { width: number }).width
    const contentWidth = glyphWidth + 10 + 100
    expect(internals(popup).fitScale).toBe(1) // 152.7px 級は縮小しない。
    expect(glyphRow!.container.x).toBeCloseTo(-contentWidth / 2, 10)
    expect(labelText!.x).toBeCloseTo(-contentWidth / 2 + glyphWidth + 10, 10)
  })

  it('CPP-26: 幅広ラベルをスタブすると fitScale が縮小し、配置は内容幅基準のまま', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    const { glyphRow, labelText } = internals(popup)
    Object.defineProperty(labelText!, 'width', {
      value: 300,
      configurable: true,
    })
    popup.show(3)
    const glyphWidth = (glyphRow as unknown as { width: number }).width
    const contentWidth = glyphWidth + 10 + 300
    expect(contentWidth).toBeGreaterThan(224)
    expect(internals(popup).fitScale).toBeCloseTo(224 / contentWidth, 10)
    expect(glyphRow!.container.x).toBeCloseTo(-contentWidth / 2, 10)
    expect(labelText!.x).toBeCloseTo(-contentWidth / 2 + glyphWidth + 10, 10)
    // 内容コンテナの実効スケール = fitScale × ポーズスケール (出現始点 0.6)。
    const { content } = internals(popup)
    expect(content.scale.x).toBeCloseTo(internals(popup).fitScale * 0.6, 10)
  })

  it('CPP-24: artwork でも時間軸は同じ (900ms で消える) かつ clear で即消える', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    popup.update(899)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)

    popup.show(2)
    expect(popup.visible).toBe(true)
    popup.clear()
    expect(popup.visible).toBe(false)
  })
})
