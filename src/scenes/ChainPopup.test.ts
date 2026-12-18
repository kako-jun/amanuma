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
import { CHAIN_POPUP_LABEL, ChainPopup } from './ChainPopup'
import type { NixieTextureSet } from './NixieScoreDisplay'
import { CHAIN_POPUP_LABEL as GAME_CHAIN_POPUP_LABEL } from '../game/chainPopup'
import { getLanguage, LANGUAGE_STORAGE_KEY, setLanguage } from '../lib/language'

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

describe('ChainPopup ラベルの英語固定 (Issue #315)', () => {
  let popup: ChainPopup | null = null

  afterEach(() => {
    popup?.destroy({ children: true })
    popup = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  it('QA315-02: scenes 側の再輸出 CHAIN_POPUP_LABEL は game 側定数と同値で "CHAIN"', () => {
    expect(CHAIN_POPUP_LABEL).toBe(GAME_CHAIN_POPUP_LABEL)
    expect(CHAIN_POPUP_LABEL).toBe('CHAIN')
  })

  it('QA315-05: 言語未設定 (既定 ja) で fallback show(2) → "2 CHAIN"', () => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY)
    expect(getLanguage()).toBe('ja')
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('QA315-06: 保存値が不正値 (fr) で ja に倒れる状態でも fallback show(2) は例外なく "2 CHAIN"', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr')
    expect(getLanguage()).toBe('ja')
    popup = new ChainPopup(undefined, 240)
    expect(() => popup!.show(2)).not.toThrow()
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('QA315-18: fallback show(9) → "9 CHAIN" (1 桁の最大)', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(9)
    expect(internals(popup).fallbackText?.text).toBe('9 CHAIN')
  })

  it('QA315-19: fallback show(10) → "10 CHAIN" (2 桁への境界)', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(10)
    expect(internals(popup).fallbackText?.text).toBe('10 CHAIN')
  })

  it('QA315-20: fallback show(100) → "100 CHAIN" (3 桁)', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(100)
    expect(internals(popup).fallbackText?.text).toBe('100 CHAIN')
  })

  it('QA315-21: fallback で show(NaN) / show(0) / show(-1) は不可視のままで、テキストは初期の空文字のまま', () => {
    popup = new ChainPopup(undefined, 240)
    for (const level of [Number.NaN, 0, -1]) {
      popup.show(level)
      expect(popup.visible).toBe(false)
      expect(popup.currentChainLevel).toBe(0)
      expect(internals(popup).fallbackText?.text).toBe('')
    }
  })

  it('QA315-22: ja・fallback show(12) のテキストは CJK 文字を一切含まない', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(12)
    const text = internals(popup).fallbackText?.text ?? ''
    expect(text).toBe('12 CHAIN')
    expect(text).not.toMatch(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
    )
    expect(text).not.toContain('連鎖')
  })

  it('QA315-23: 両経路とも構築 + show + update 完了までアプリ由来の console.error / console.warn が呼ばれず例外も出ない', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fallbackPopup = new ChainPopup(undefined, 240)
    const artworkPopup = new ChainPopup(artworkTextures(), 240)
    try {
      expect(() => {
        fallbackPopup.show(2)
        fallbackPopup.update(900)
        artworkPopup.show(2)
        artworkPopup.update(900)
      }).not.toThrow()
      // jsdom は Pixi の Text 計測で canvas 未実装の環境ノイズを
      // console.error へ出す (アプリ由来ではない)。許容するのは
      // そのノイズだけで、文言の完全一致・引数はその 1 個のみ・
      // 件数は実測の 4 件以下までを固定する (部分一致や件数無制限
      // だとアプリ由来の error を紛れ込ませてしまう)。
      const JSDOM_CANVAS_NOISE =
        "Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package"
      expect(errorSpy.mock.calls.length).toBeLessThanOrEqual(4)
      for (const call of errorSpy.mock.calls) {
        expect(call).toEqual([JSDOM_CANVAS_NOISE])
      }
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      fallbackPopup.destroy({ children: true })
      artworkPopup.destroy({ children: true })
    }
  })
})

describe('ChainPopup 言語切替タイミング (Issue #315: ラベルは show 時の言語に依らない)', () => {
  let popup: ChainPopup | null = null

  afterEach(() => {
    popup?.destroy({ children: true })
    popup = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  it('QA315-07: 構築後〜show前に ja→en へ切り替えても fallback は "2 CHAIN"', () => {
    popup = new ChainPopup(undefined, 240)
    setLanguage('en')
    popup.show(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('QA315-08: 構築後〜show前に ja→en へ切り替えても artwork のラベルは "CHAIN"', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    setLanguage('en')
    popup.show(2)
    expect(internals(popup).labelText?.text).toBe('CHAIN')
  })

  it('QA315-07R: 構築後〜show前に en→ja へ切り替えても fallback は "2 CHAIN" (QA315-07 の逆方向)', () => {
    setLanguage('en')
    popup = new ChainPopup(undefined, 240)
    setLanguage('ja')
    popup.show(2)
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
  })

  it('QA315-08R: 構築後〜show前に en→ja へ切り替えても artwork のラベルは "CHAIN" (QA315-08 の逆方向)', () => {
    setLanguage('en')
    popup = new ChainPopup(artworkTextures(), 240)
    setLanguage('ja')
    popup.show(2)
    expect(internals(popup).labelText?.text).toBe('CHAIN')
  })

  it('QA315-09: 表示中に ja→en へ切り替えても fallback は "2 CHAIN" のままで、時間軸はリセットされない', () => {
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)
    popup.update(500) // 保持区間 (スケール 1)。
    expect(content.scale.x).toBeCloseTo(1, 10)

    setLanguage('en')
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
    // 切替だけではポーズは変わらない。
    expect(content.scale.x).toBeCloseTo(1, 10)
    // 時間軸は show からの累積で数える: 残り 400ms で消える
    // (切替でリスタートしていれば 900ms 残るはず)。
    popup.update(399)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)
  })

  it('QA315-10: 表示中に ja→en へ切り替えても artwork のラベルは "CHAIN" のままで、時間軸はリセットされない', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    popup.update(500)

    setLanguage('en')
    expect(internals(popup).labelText?.text).toBe('CHAIN')
    popup.update(399)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)
  })

  it('QA315-13: 表示中に en→ja へ切り替えても fallback は "2 CHAIN" のままで、時間軸はリセットされない', () => {
    setLanguage('en')
    popup = new ChainPopup(undefined, 240)
    const { content } = internals(popup)
    popup.show(2)
    popup.update(500)
    expect(content.scale.x).toBeCloseTo(1, 10)

    setLanguage('ja')
    expect(internals(popup).fallbackText?.text).toBe('2 CHAIN')
    expect(content.scale.x).toBeCloseTo(1, 10)
    popup.update(399)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)
  })

  it('QA315-14: 表示中に en→ja へ切り替えても artwork のラベルは "CHAIN" のままで、時間軸はリセットされない', () => {
    setLanguage('en')
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    popup.update(500)

    setLanguage('ja')
    expect(internals(popup).labelText?.text).toBe('CHAIN')
    popup.update(399)
    expect(popup.visible).toBe(true)
    popup.update(1)
    expect(popup.visible).toBe(false)
  })

  it('QA315-11: 消滅後の show 間に ja→en へ切り替えて再 show しても fallback は "3 CHAIN"', () => {
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    popup.update(900)
    expect(popup.visible).toBe(false)

    setLanguage('en')
    popup.show(3)
    expect(popup.visible).toBe(true)
    expect(internals(popup).fallbackText?.text).toBe('3 CHAIN')
  })

  it('QA315-12: 消滅後の show 間に ja→en へ切り替えて再 show しても artwork のラベルは "CHAIN"', () => {
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    popup.update(900)
    expect(popup.visible).toBe(false)

    setLanguage('en')
    popup.show(3)
    expect(popup.visible).toBe(true)
    expect(internals(popup).labelText?.text).toBe('CHAIN')
  })

  it('QA315-11R: 消滅後の show 間に en→ja へ切り替えて再 show しても fallback は "3 CHAIN" (QA315-11 の逆方向)', () => {
    setLanguage('en')
    popup = new ChainPopup(undefined, 240)
    popup.show(2)
    popup.update(900)
    expect(popup.visible).toBe(false)

    setLanguage('ja')
    popup.show(3)
    expect(popup.visible).toBe(true)
    expect(internals(popup).fallbackText?.text).toBe('3 CHAIN')
  })

  it('QA315-12R: 消滅後の show 間に en→ja へ切り替えて再 show しても artwork のラベルは "CHAIN" (QA315-12 の逆方向)', () => {
    setLanguage('en')
    popup = new ChainPopup(artworkTextures(), 240)
    popup.show(2)
    popup.update(900)
    expect(popup.visible).toBe(false)

    setLanguage('ja')
    popup.show(3)
    expect(popup.visible).toBe(true)
    expect(internals(popup).labelText?.text).toBe('CHAIN')
  })
})

describe('ChainPopup シーン側フィット境界 (Issue #315: ラベル幅スタブ経由)', () => {
  let popup: ChainPopup | null = null

  afterEach(() => {
    popup?.destroy({ children: true })
    popup = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  /** 内容幅がちょうど target になるようラベル幅をスタブして show する。 */
  function showWithContentWidth(target: number): ChainPopup {
    const p = new ChainPopup(artworkTextures(), 240)
    const { glyphRow, labelText } = internals(p)
    // グリフ幅を実測するため一度 show し、消してから幅を差し替える
    // (同一トリガーの再通知は組み立て直されないため clear を挟む)。
    p.show(3)
    const glyphWidth = (glyphRow as unknown as { width: number }).width
    p.clear()
    Object.defineProperty(labelText!, 'width', {
      // 内容幅 = グリフ幅 + gap 10 + ラベル幅。
      value: target - glyphWidth - 10,
      configurable: true,
    })
    p.show(3)
    return p
  }

  it('QA315-15: 内容幅 223 (許容 224 の内側) では fitScale は 1', () => {
    popup = showWithContentWidth(223)
    expect(internals(popup).fitScale).toBe(1)
  })

  it('QA315-16: 内容幅 224 (許容ちょうど) でも fitScale は 1', () => {
    popup = showWithContentWidth(224)
    expect(internals(popup).fitScale).toBe(1)
  })

  it('QA315-17: 内容幅 225 (許容を 1px 超過) では fitScale は 224/225', () => {
    popup = showWithContentWidth(225)
    expect(internals(popup).fitScale).toBeCloseTo(224 / 225, 10)
  })
})
