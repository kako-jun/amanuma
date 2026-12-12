/**
 * NixieScoreDisplay の単体テスト (Issue #109)。
 *
 * jsdom 環境ではアートワーク (テクスチャ) が読み込まれないため、
 * コンポーネントは plain text フォールバックで構築される。ここでは
 * その前提で:
 * - フォールバック判定と初期表示 (SCORE: 0 / 00:00 / 差分なし)。
 * - setScore の追従と再描画 (同値では fallback text を書き換えない)。
 * - notifyGain → 差分の出現、窓内の合算、窓切れでの消滅。
 * - 経過時間は running の間だけ進み、reset で 0 に戻る。
 * - setElapsedMs (Issue #108 の state 駆動同期): 値の設定と変化時の
 *   再描画、非有限・負の 0 クランプ、同値での再描画なし。
 * を固定する。アートワーク表示時のグリフ配置は純粋関数
 * (scoreDisplay.ts の nixieUnitLayout) のテストで寸法を固定し、
 * 実機の見た目は目視確認に分離する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Graphics,
  Sprite,
  type Container,
  type Text,
  type Texture,
} from 'pixi.js'
import { NixieScoreDisplay, type NixieTextureSet } from './NixieScoreDisplay'
import {
  DELTA_VISIBLE_MS,
  nixieRowWidthPx,
  nixieUnitLayout,
  type NixieUnitLayout,
} from '../game/scoreDisplay'
import { UI_P1, UI_P2 } from '../constants/colors'

interface Internals {
  fallbackScore: Text | null
  fallbackDelta: Text | null
  fallbackMoves: Text | null
  fallbackTime: Text | null
}

function internals(d: NixieScoreDisplay): Internals {
  return d as unknown as Internals
}

/**
 * アートワーク表示用の偽テクスチャ。Sprite の幅/高さ設定が参照する
 * `orig` / `frame` を備えた最小限のスタブで、`label` でグリフを識別する。
 */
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

/** 全点そろったテクスチャ一式 (数字は `digit-N` のラベル付き)。 */
function artworkTextures(): NixieTextureSet {
  return {
    digits: Array.from({ length: 10 }, (_, i) => fakeTexture(`digit-${i}`)),
    plus: fakeTexture('plus'),
    colon: fakeTexture('colon'),
    base: fakeTexture('base'),
  }
}

interface GlyphRowInternals {
  container: Container
  width: number
}

interface ArtworkInternals {
  layout: NixieUnitLayout
  scoreRow: GlyphRowInternals | null
  deltaRow: GlyphRowInternals | null
  movesRow: GlyphRowInternals | null
  timeRow: GlyphRowInternals | null
}

function artworkInternals(d: NixieScoreDisplay): ArtworkInternals {
  return d as unknown as ArtworkInternals
}

/** 行の表示中スプライト (visible なもの) を左から順に返す。 */
function visibleSprites(row: GlyphRowInternals): Sprite[] {
  return (row.container.children as Sprite[]).filter(s => s.visible)
}

function textureLabel(s: Sprite): string {
  return (s.texture as unknown as { label: string }).label
}

/** 表示器直下の Graphics 子 (= 識別色の帯) を返す。NXD-17 / VS109-10 共通の見方。 */
function accentBarsOf(d: NixieScoreDisplay): Graphics[] {
  return d.children.filter((c): c is Graphics => c instanceof Graphics)
}

/** Graphics の塗り色を内部状態 (context の fillStyle) から読む。 */
function fillColorOf(g: Graphics): number | null {
  const anyG = g as unknown as {
    context?: { _fillStyle?: { color?: number } }
    fillStyle?: { color?: number }
  }
  return anyG.context?._fillStyle?.color ?? anyG.fillStyle?.color ?? null
}

describe('NixieScoreDisplay (Issue #109)', () => {
  let display: NixieScoreDisplay | null = null

  afterEach(() => {
    display?.destroy({ children: true })
    display = null
    vi.restoreAllMocks()
  })

  it('NXD-01: テクスチャ未読み込みでは fallback で、初期表示は SCORE: 0 / 00:00 / 差分なし', () => {
    display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    expect(display.renderMode).toBe('fallback')
    expect(internals(display).fallbackScore?.text).toBe('SCORE: 0')
    expect(internals(display).fallbackTime?.text).toBe('00:00')
    expect(display.getScoreString()).toBe('000000')
    expect(display.getTimeString()).toBe('00:00')
    expect(display.getDeltaString()).toBeNull()
    // ユニット寸法は純粋関数の結果と一致する。
    expect(display.unitWidth).toBeGreaterThan(0)
    expect(display.unitHeight).toBeGreaterThan(0)
  })

  it('NXD-02: setScore は変化時のみ fallback text を書き換える', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    const text = internals(display).fallbackScore!
    const setSpy = vi.spyOn(text, 'text', 'set')

    display.setScore(0)
    expect(setSpy).not.toHaveBeenCalled()

    display.setScore(120)
    expect(setSpy).toHaveBeenCalledTimes(1)
    // スパイ下では getter が読めないため、文言は setter の呼出引数で見る。
    expect(setSpy.mock.calls[0][0]).toBe('SCORE: 120')
    expect(display.getScoreString()).toBe('000120')

    display.setScore(120)
    expect(setSpy).toHaveBeenCalledTimes(1)
  })

  it('NXD-03: notifyGain で差分が出て、窓内は合算、窓切れで消える', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(80)
    expect(display.getDeltaString()).toBe('+80')
    expect(internals(display).fallbackDelta?.text).toBe('+80')

    display.update(1000, false)
    display.notifyGain(120)
    expect(display.getDeltaString()).toBe('+200')

    // 最後の加点から DELTA_VISIBLE_MS 経つと消える。
    display.update(DELTA_VISIBLE_MS, false)
    expect(display.getDeltaString()).toBeNull()
    expect(internals(display).fallbackDelta?.text).toBe('')
  })

  it('NXD-03b (§12): 大きな加点も切り捨てない — スコア 19200 は 019200、差分 60000 は +60000', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.setScore(19200)
    expect(display.getScoreString()).toBe('019200')
    display.notifyGain(60000)
    expect(display.getDeltaString()).toBe('+60000')
    expect(internals(display).fallbackDelta?.text).toBe('+60000')
  })

  it('NXD-04: 加点 0 は差分を出さない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(0)
    expect(display.getDeltaString()).toBeNull()
  })

  it('NXD-05: 経過時間は running の間だけ進む', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.update(30_000, false)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')

    display.update(30_000, true)
    display.update(31_000, true)
    expect(display.getElapsedMs()).toBe(61_000)
    expect(display.getTimeString()).toBe('01:01')
    expect(internals(display).fallbackTime?.text).toBe('01:01')
  })

  it('NXD-06: reset で経過時間と差分が初期化され、スコアも出し直せる', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.setScore(500)
    display.notifyGain(80)
    display.update(5000, true)

    // 同値 (500) でも reset で表示を出し直す (initWithState の契約)。
    const text = internals(display).fallbackScore!
    const setSpy = vi.spyOn(text, 'text', 'set')
    display.reset()
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('SCORE: 500')

    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')
    expect(display.getDeltaString()).toBeNull()

    // reset で出し直し済みなので、同値の setScore では再代入しない。
    display.setScore(500)
    expect(setSpy).toHaveBeenCalledTimes(1)
  })

  it('NXD-07: score モードには時間表示が無く、time モードにはスコア表示が無い', () => {
    const scoreOnly = new NixieScoreDisplay({ mode: 'score' })
    expect(internals(scoreOnly).fallbackScore).not.toBeNull()
    expect(internals(scoreOnly).fallbackTime).toBeNull()
    scoreOnly.destroy({ children: true })

    const timeOnly = new NixieScoreDisplay({ mode: 'time' })
    expect(internals(timeOnly).fallbackScore).toBeNull()
    expect(internals(timeOnly).fallbackDelta).toBeNull()
    expect(internals(timeOnly).fallbackTime).not.toBeNull()
    timeOnly.update(65_000, true)
    expect(timeOnly.getTimeString()).toBe('01:05')
    timeOnly.destroy({ children: true })
  })

  it('NXD-09: update(NaN) / update(負値) は例外なく、経過時間も差分の時計も進めない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(80)
    expect(() => display!.update(Number.NaN, true)).not.toThrow()
    expect(() => display!.update(-100, true)).not.toThrow()
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')
    // 差分の内部時計も進んでいないため、差分はまだ窓の内側にある。
    expect(display.getDeltaString()).toBe('+80')
    // その後の正常な update では正味の分だけ進む。
    display.update(100, true)
    expect(display.getElapsedMs()).toBe(100)
    expect(display.getDeltaString()).toBe('+80')
  })

  it('NXD-22: setElapsedMs は値を設定し、表示文字列が変わったときだけ再描画する', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    const text = internals(display).fallbackTime!
    const setSpy = vi.spyOn(text, 'text', 'set')

    display.setElapsedMs(65_000)
    expect(display.getElapsedMs()).toBe(65_000)
    expect(display.getTimeString()).toBe('01:05')
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('01:05')

    // 同じ秒の範囲内 (01:05 のまま) では値は更新されるが再描画しない。
    display.setElapsedMs(65_500)
    expect(display.getElapsedMs()).toBe(65_500)
    expect(display.getTimeString()).toBe('01:05')
    expect(setSpy).toHaveBeenCalledTimes(1)

    display.setElapsedMs(66_000)
    expect(display.getElapsedMs()).toBe(66_000)
    expect(display.getTimeString()).toBe('01:06')
    expect(setSpy).toHaveBeenCalledTimes(2)
    expect(setSpy.mock.calls[1][0]).toBe('01:06')
  })

  it('NXD-23: setElapsedMs は非有限・負の値を 0 にクランプする', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.setElapsedMs(65_000)
    expect(display.getElapsedMs()).toBe(65_000)

    display.setElapsedMs(-100)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')
    expect(internals(display).fallbackTime?.text).toBe('00:00')

    display.setElapsedMs(65_000)
    display.setElapsedMs(Number.NaN)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')

    display.setElapsedMs(65_000)
    display.setElapsedMs(Number.POSITIVE_INFINITY)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('00:00')
  })

  it('NXD-24: setElapsedMs は同値 (表示文字列が不変) では再描画しない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    const text = internals(display).fallbackTime!
    const setSpy = vi.spyOn(text, 'text', 'set')

    // 初期表示 (00:00) と同値では書き換えない。
    display.setElapsedMs(0)
    expect(setSpy).not.toHaveBeenCalled()

    display.setElapsedMs(65_000)
    expect(setSpy).toHaveBeenCalledTimes(1)
    display.setElapsedMs(65_000)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(display.getElapsedMs()).toBe(65_000)
  })

  it('NXD-10: 数字テクスチャが 1 点 (添字 5) だけ欠けると fallback になり、文言が追従する', () => {
    const textures = artworkTextures()
    textures.digits = textures.digits.map((t, i) => (i === 5 ? null : t))
    display = new NixieScoreDisplay({ mode: 'full', textures })
    expect(display.renderMode).toBe('fallback')
    display.setScore(55)
    expect(display.getScoreString()).toBe('000055')
    expect(internals(display).fallbackScore?.text).toBe('SCORE: 55')
  })

  it('NXD-08: scale でユニット寸法が比例する', () => {
    const full = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    const half = new NixieScoreDisplay({ mode: 'full', scale: 0.5 })
    expect(half.unitWidth).toBeCloseTo(full.unitWidth / 2, 10)
    expect(half.unitHeight).toBeCloseTo(full.unitHeight / 2, 10)
    full.destroy({ children: true })
    half.destroy({ children: true })
  })
})

/**
 * NixieScoreDisplay のアートワーク表示 (Issue #109、テクスチャ注入時)。
 *
 * 偽テクスチャ (ラベル付きスタブ) を注入して artwork モードにし、
 * グリフ配置・欠けた記号のスロット保持・台座欠け・識別色の帯・
 * 行同士の重なりを、スプライトの実配置から固定する。
 */
describe('NixieScoreDisplay アートワーク表示 (Issue #109)', () => {
  let displays: NixieScoreDisplay[] = []

  afterEach(() => {
    for (const d of displays) d.destroy({ children: true })
    displays = []
    vi.restoreAllMocks()
  })

  function make(
    options: ConstructorParameters<typeof NixieScoreDisplay>[0]
  ): NixieScoreDisplay {
    const d = new NixieScoreDisplay(options)
    displays.push(d)
    return d
  }

  it('NXD-11: plus が欠けても artwork のまま、差分文言は正しく、+ のスロット幅が保持される (colon も同様)', () => {
    const withPlus = make({ mode: 'full', textures: artworkTextures() })
    const noPlusTextures = artworkTextures()
    noPlusTextures.plus = null
    const noPlus = make({ mode: 'full', textures: noPlusTextures })
    expect(noPlus.renderMode).toBe('artwork')

    withPlus.notifyGain(80)
    noPlus.notifyGain(80)
    expect(noPlus.getDeltaString()).toBe('+80')
    const rowWith = artworkInternals(withPlus).deltaRow!
    const rowWithout = artworkInternals(noPlus).deltaRow!
    const spritesWith = rowWith.container.children as Sprite[]
    const spritesWithout = rowWithout.container.children as Sprite[]
    // + のスプライトだけが不可視になり、数字 8 の x は両者で一致する
    // (= スロット幅が保持され桁位置がずれない)。
    expect(spritesWith[0].visible).toBe(true)
    expect(spritesWithout[0].visible).toBe(false)
    expect(textureLabel(spritesWithout[1])).toBe('digit-8')
    expect(spritesWithout[1].x).toBe(spritesWith[1].x)
    expect(rowWithout.width).toBe(rowWith.width)

    // colon の欠けも同様: 時間行で colon だけ不可視、後続の桁位置は不変。
    const withColon = make({ mode: 'full', textures: artworkTextures() })
    const noColonTextures = artworkTextures()
    noColonTextures.colon = null
    const noColon = make({ mode: 'full', textures: noColonTextures })
    expect(noColon.renderMode).toBe('artwork')
    withColon.update(61_000, true)
    noColon.update(61_000, true)
    expect(noColon.getTimeString()).toBe('01:01')
    const tWith = artworkInternals(withColon).timeRow!.container
      .children as Sprite[]
    const tWithout = artworkInternals(noColon).timeRow!.container
      .children as Sprite[]
    expect(tWith[2].visible).toBe(true)
    expect(tWithout[2].visible).toBe(false)
    expect(tWithout[3].x).toBe(tWith[3].x)
    expect(artworkInternals(noColon).timeRow!.width).toBe(
      artworkInternals(withColon).timeRow!.width
    )
  })

  it('NXD-12: 台座が欠けても例外なく artwork で構築され、台座スプライトは無く、識別色の帯は描かれる', () => {
    const noBaseTextures = artworkTextures()
    noBaseTextures.base = null
    let noBase: NixieScoreDisplay | null = null
    expect(() => {
      noBase = make({
        mode: 'full',
        textures: noBaseTextures,
        accentColor: UI_P1,
      })
    }).not.toThrow()
    expect(noBase!.renderMode).toBe('artwork')
    // 直下の Sprite 子 (台座) が無い (艶は jsdom では生成されない)。
    expect(noBase!.children.filter(c => c instanceof Sprite)).toHaveLength(0)
    // 対照: 台座ありでは直下の Sprite 子がちょうど 1 点。
    const withBase = make({ mode: 'full', textures: artworkTextures() })
    expect(withBase.children.filter(c => c instanceof Sprite)).toHaveLength(1)
    // 識別色の帯は台座が無くても描かれる。
    expect(accentBarsOf(noBase!)).toHaveLength(1)
  })

  it('NXD-13: artwork ではスコアのグリフが数字どおり並び、行は右寄せされる', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.setScore(120)
    const { layout, scoreRow } = artworkInternals(display)
    const labels = visibleSprites(scoreRow!).map(s =>
      Number(textureLabel(s).replace('digit-', ''))
    )
    expect(labels).toEqual([0, 0, 0, 1, 2, 0])
    // 右寄せ: 行コンテナ x = ユニット幅 − 右パディング − 行幅 (> 0)。
    expect(scoreRow!.container.x).toBeCloseTo(
      display.unitWidth - layout.padX - scoreRow!.width,
      10
    )
    expect(scoreRow!.container.x).toBeGreaterThan(0)
  })

  it('NXD-14: 7 桁へ伸びてもユニット幅は変わらず、行はユニット内に収まる', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    const unitWidthBefore = display.unitWidth
    display.setScore(1000000)
    expect(display.getScoreString()).toBe('1000000')
    const { layout, scoreRow } = artworkInternals(display)
    expect(scoreRow!.width).toBeCloseTo(nixieRowWidthPx(7, 40), 10)
    // 右寄せのままユニット内に収まる (コンテナ x >= 0)。ユニット幅は
    // 下行の最長形 (差分 + H:MM:SS) で決まるため、7 桁のスコア行
    // (205.87px) より広く、以前の幅前提では左へあふれていた分が解消した。
    // ユニット自体はスコアの桁では伸びない。
    expect(scoreRow!.container.x).toBeCloseTo(
      display.unitWidth - layout.padX - scoreRow!.width,
      10
    )
    expect(scoreRow!.container.x).toBeGreaterThanOrEqual(0)
    expect(display.unitWidth).toBe(unitWidthBefore)
  })

  it('NXD-15: full (scale 1) で差分 (+9999) と 59:59 が下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.update(3_599_000, true) // 経過時間を 59:59 まで進める。
    display.notifyGain(9999)
    expect(display.getTimeString()).toBe('59:59')
    expect(display.getDeltaString()).toBe('+9999')
    const { deltaRow, timeRow } = artworkInternals(display)
    const deltaRight = deltaRow!.container.x + deltaRow!.width
    const timeLeft = timeRow!.container.x
    expect(deltaRight).toBeLessThanOrEqual(timeLeft)
  })

  it('NXD-16: 経過 1 時間以上は H:MM:SS で左へ伸びても、差分 (+9999) と下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.update(3_600_000, true)
    expect(display.getTimeString()).toBe('1:00:00')
    const { layout, deltaRow, timeRow } = artworkInternals(display)
    // 時間行は右寄せのまま、7 グリフ分へ左方向に伸びる。
    expect(timeRow!.width).toBeCloseTo(nixieRowWidthPx(7, 22), 10)
    expect(timeRow!.container.x + timeRow!.width).toBeCloseTo(
      display.unitWidth - layout.padX,
      10
    )
    // ユニット幅は下行を最長形 (差分 +9999 + 間隔 + H:MM:SS 7 グリフ) で
    // 見積もるため、1 時間以上でも NXD-15 と同じく重ならない。
    display.notifyGain(9999)
    expect(display.getDeltaString()).toBe('+9999')
    const deltaRight = deltaRow!.container.x + deltaRow!.width
    const timeLeft = timeRow!.container.x
    expect(deltaRight).toBeLessThanOrEqual(timeLeft)
  })

  it('NXD-17: 識別色の帯は P1 緑 / P2 アンバーでユニット下端に 1 本ずつ、無指定では描かれない', () => {
    const barH = 3 // scale 1: max(2, 3 * scale)。
    const p1 = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
      accentColor: UI_P1,
    })
    const p2 = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
      accentColor: UI_P2,
    })
    const plain = make({ mode: 'full', scale: 1, textures: artworkTextures() })

    const p1Bars = accentBarsOf(p1)
    const p2Bars = accentBarsOf(p2)
    expect(p1Bars).toHaveLength(1)
    expect(p2Bars).toHaveLength(1)
    expect(accentBarsOf(plain)).toHaveLength(0)

    for (const [display, bars] of [
      [p1, p1Bars],
      [p2, p2Bars],
    ] as const) {
      const bounds = bars[0].getBounds()
      expect(bounds.minX).toBeCloseTo(0, 10)
      expect(bounds.maxX).toBeCloseTo(display.unitWidth, 10)
      expect(bounds.minY).toBeCloseTo(display.unitHeight - barH, 10)
      expect(bounds.maxY).toBeCloseTo(display.unitHeight, 10)
    }
    expect(fillColorOf(p1Bars[0])).toBe(UI_P1)
    expect(fillColorOf(p2Bars[0])).toBe(UI_P2)
    expect(fillColorOf(p1Bars[0])).not.toBe(fillColorOf(p2Bars[0]))
  })

  it('NXD-19: 対戦の time ユニット (scale 0.8) は 1:00:00 の行をユニット幅内に収める', () => {
    const display = make({
      mode: 'time',
      scale: 0.8,
      textures: artworkTextures(),
    })
    display.update(3_600_000, true)
    expect(display.getTimeString()).toBe('1:00:00')
    const { layout, timeRow } = artworkInternals(display)
    // 7 グリフの行幅がそのままユニットの内容幅 (= 幅 − 両パディング)。
    expect(timeRow!.width).toBeCloseTo(nixieRowWidthPx(7, 22 * 0.8), 10)
    expect(timeRow!.container.x).toBeCloseTo(layout.padX, 10)
    expect(timeRow!.container.x + timeRow!.width).toBeCloseTo(
      display.unitWidth - layout.padX,
      10
    )
    expect(timeRow!.container.x + timeRow!.width).toBeLessThanOrEqual(
      display.unitWidth
    )
  })

  it('NXD-20: 最大級の差分 (+16760) と H:MM:SS が下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.update(3_600_000, true)
    expect(display.getTimeString()).toBe('1:00:00')
    display.notifyGain(16760)
    expect(display.getDeltaString()).toBe('+16760')
    const { deltaRow, timeRow } = artworkInternals(display)
    // 差分行は符号 + 5 桁 = 6 グリフ分の幅を持つ。
    expect(deltaRow!.width).toBeCloseTo(nixieRowWidthPx(6, 22), 10)
    const deltaRight = deltaRow!.container.x + deltaRow!.width
    const timeLeft = timeRow!.container.x
    expect(deltaRight).toBeLessThanOrEqual(timeLeft)
  })

  it('NXD-21: 対戦 score ユニット (scale 0.62) の 7 桁スコアは右端アンカーのまま左へ伸び、ユニット幅は変わらない', () => {
    const display = make({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    const unitWidthBefore = display.unitWidth
    display.setScore(1000000)
    expect(display.getScoreString()).toBe('1000000')
    const { layout, scoreRow } = artworkInternals(display)
    expect(scoreRow!.width).toBeCloseTo(nixieRowWidthPx(7, 40 * 0.62), 10)
    // 右寄せ: 行の右端はユニットの右アンカー (幅 − 右パディング) に
    // 一致したまま、左端だけが台座の左へ ≈13.6px 伸びる (DESIGN.md で
    // 公認された成長方向)。ユニット幅自体は桁数では変わらない。
    expect(scoreRow!.container.x + scoreRow!.width).toBeCloseTo(
      display.unitWidth - layout.padX,
      10
    )
    expect(scoreRow!.container.x).toBeLessThan(0)
    expect(scoreRow!.container.x).toBeCloseTo(-13.56, 2)
    expect(display.unitWidth).toBe(unitWidthBefore)
  })

  it('NXD-18: artwork のスコア行フリッカーは alpha 0.92〜1.0 の範囲に収まる', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    const { scoreRow } = artworkInternals(display)
    const alphas: number[] = []
    for (let i = 0; i < 100; i++) {
      display.update(16, false)
      alphas.push(scoreRow!.container.alpha)
    }
    expect(Math.min(...alphas)).toBeGreaterThanOrEqual(0.92)
    expect(Math.max(...alphas)).toBeLessThanOrEqual(1.0)
  })
})

describe('NixieScoreDisplay の手数表示 (Issue #176, fallback)', () => {
  let displays: NixieScoreDisplay[] = []

  afterEach(() => {
    for (const d of displays) d.destroy({ children: true })
    displays = []
    vi.restoreAllMocks()
  })

  function make(
    options: ConstructorParameters<typeof NixieScoreDisplay>[0]
  ): NixieScoreDisplay {
    const d = new NixieScoreDisplay(options)
    displays.push(d)
    return d
  }

  it('M176-NXD-01: 初期表示は 000 (full / score とも)。time モードは手数を持たない', () => {
    const full = make({ mode: 'full' })
    expect(full.getMovesString()).toBe('000')
    expect(internals(full).fallbackMoves?.text).toBe('000')

    const score = make({ mode: 'score' })
    expect(score.getMovesString()).toBe('000')
    expect(internals(score).fallbackMoves?.text).toBe('000')

    const time = make({ mode: 'time' })
    expect(internals(time).fallbackMoves).toBeNull()
    expect((time as unknown as { movesRow: unknown }).movesRow).toBeNull()
  })

  it('M176-NXD-02: setMoves は 3 桁 0 埋めで追従し、1000 では伸びる', () => {
    const d = make({ mode: 'full' })
    d.setMoves(7)
    expect(d.getMovesString()).toBe('007')
    expect(internals(d).fallbackMoves?.text).toBe('007')
    d.setMoves(1000)
    expect(d.getMovesString()).toBe('1000')
    expect(internals(d).fallbackMoves?.text).toBe('1000')
  })

  it('M176-NXD-03: 上限付きは 7/10、上限を外すと 007 に戻る', () => {
    const d = make({ mode: 'full' })
    d.setMoves(7, 10)
    expect(d.getMovesString()).toBe('7/10')
    expect(internals(d).fallbackMoves?.text).toBe('7/10')
    d.setMoves(7, null)
    expect(d.getMovesString()).toBe('007')
    expect(internals(d).fallbackMoves?.text).toBe('007')
  })

  it('M176-NXD-04: setMoves は変化時のみ fallback text を書き換える (同値・同整形値は冪等)', () => {
    const d = make({ mode: 'full' })
    const text = internals(d).fallbackMoves!
    const setSpy = vi.spyOn(text, 'text', 'set')

    d.setMoves(0)
    expect(setSpy).toHaveBeenCalledTimes(0)

    d.setMoves(7)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('007')

    d.setMoves(7)
    expect(setSpy).toHaveBeenCalledTimes(1)

    // 7.9 は整形後に '007' と同値になるため再描画しない。
    d.setMoves(7.9)
    expect(setSpy).toHaveBeenCalledTimes(1)
  })

  it('M176-NXD-05: 手数が同値でも上限だけ変われば再描画する', () => {
    const d = make({ mode: 'full' })
    const text = internals(d).fallbackMoves!
    const setSpy = vi.spyOn(text, 'text', 'set')

    d.setMoves(7)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('007')

    d.setMoves(7, 10)
    expect(setSpy).toHaveBeenCalledTimes(2)
    expect(setSpy.mock.calls[1][0]).toBe('7/10')

    d.setMoves(7, 20)
    expect(setSpy).toHaveBeenCalledTimes(3)
    expect(setSpy.mock.calls[2][0]).toBe('7/20')

    d.setMoves(7, undefined)
    expect(setSpy).toHaveBeenCalledTimes(4)
    expect(setSpy.mock.calls[3][0]).toBe('007')
  })

  it('M176-NXD-12 (N2): fallback (full) の手数 text は手数グリフ高さを使い、スロット下端へ揃う', () => {
    const d = make({ mode: 'full', scale: 1 })
    const layout = nixieUnitLayout(1, 'full')
    const fb = internals(d).fallbackMoves!
    // フォントサイズは artwork の手数グリフ高さ (18 * scale) と一致する。
    expect(fb.style.fontSize).toBe(18)
    expect(layout.movesRow).not.toBeNull()
    const slotBottom = layout.movesRow!.y + layout.movesRow!.height
    // 下端揃え: 描画側は naturalHeight を測って y = slotBottom −
    // naturalHeight * fit と置く。jsdom では Canvas 計測ができず
    // naturalHeight は 0 に倒れる (refreshMovesRow の try/catch) ため、
    // このハーネスでは y 自体がスロット下端に一致することで固定する
    // (実 Canvas では y + 描画高さがスロット下端になる同式)。
    expect(fb.y).toBeCloseTo(slotBottom, 5)
    d.setMoves(7)
    expect(fb.y).toBeCloseTo(slotBottom, 5)
  })

  it('M176-NXD-10: reset 後は手数表示が 000 に戻る (リセット契約)', () => {
    const d = make({ mode: 'full' })
    d.setMoves(7)
    expect(d.getMovesString()).toBe('007')
    d.reset()
    expect(d.getMovesString()).toBe('000')
    expect(internals(d).fallbackMoves?.text).toBe('000')
  })
})

describe('NixieScoreDisplay の手数表示 (Issue #176, artwork)', () => {
  let displays: NixieScoreDisplay[] = []

  afterEach(() => {
    for (const d of displays) d.destroy({ children: true })
    displays = []
    vi.restoreAllMocks()
  })

  function make(
    options: ConstructorParameters<typeof NixieScoreDisplay>[0]
  ): NixieScoreDisplay {
    const d = new NixieScoreDisplay(options)
    displays.push(d)
    return d
  }

  it('M176-NXD-06: full (scale 1) の手数行はスコア行左端の空きに置かれ、スコア行と重ならない', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    expect(d.renderMode).toBe('artwork')
    const { layout, scoreRow, movesRow } = artworkInternals(d)

    d.setMoves(7)
    const labels = visibleSprites(movesRow!).map(s =>
      Number(textureLabel(s).replace('digit-', ''))
    )
    expect(labels).toEqual([0, 0, 7])
    expect(movesRow!.container.x).toBe(layout.padX)
    expect(movesRow!.container.y).toBe(layout.movesRow!.y)
    // 右端はスコア行の左端を超えない。
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreRow!.container.x
    )

    d.setMoves(999)
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreRow!.container.x
    )

    // 4 桁へ伸びた場合も同じ不変条件を要求する (既知の重なりリスク)。
    d.setMoves(1000)
    expect(d.getMovesString()).toBe('1000')
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreRow!.container.x
    )

    d.setMoves(1000, 10)
    expect(d.getMovesString()).toBe('1000/10')
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreRow!.container.x
    )
  })

  it('M176-NXD-07: score (scale 0.62) の手数行は小表示行の右端に置かれ、差分行と重ならない', () => {
    const d = make({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    const { layout, deltaRow, movesRow } = artworkInternals(d)

    d.setMoves(7)
    expect(movesRow!.container.x + movesRow!.width).toBeCloseTo(
      d.unitWidth - layout.padX,
      10
    )
    expect(movesRow!.container.y).toBe(layout.smallRow.y)

    // 最大級の差分 (+16760) が出ている間も、差分行の右端は
    // 手数行の左端を超えない。
    d.notifyGain(16760)
    expect(d.getDeltaString()).toBe('+16760')
    expect(deltaRow!.container.x + deltaRow!.width).toBeLessThanOrEqual(
      movesRow!.container.x
    )

    d.setMoves(7, 10)
    expect(d.getMovesString()).toBe('7/10')
    expect(deltaRow!.container.x + deltaRow!.width).toBeLessThanOrEqual(
      movesRow!.container.x
    )
  })

  it('M176-NXD-08: slash テクスチャが無い場合はスロット幅だけ確保して描かない (桁位置は不変)', () => {
    const noSlashTextures = artworkTextures()
    noSlashTextures.slash = null
    const noSlash = make({ mode: 'full', scale: 1, textures: noSlashTextures })
    const withSlashTextures = artworkTextures()
    withSlashTextures.slash = fakeTexture('slash')
    const withSlash = make({
      mode: 'full',
      scale: 1,
      textures: withSlashTextures,
    })

    noSlash.setMoves(7, 10)
    withSlash.setMoves(7, 10)
    expect(noSlash.getMovesString()).toBe('7/10')

    const rowNo = artworkInternals(noSlash).movesRow!
    const rowWith = artworkInternals(withSlash).movesRow!
    const spritesNo = rowNo.container.children as Sprite[]
    const spritesWith = rowWith.container.children as Sprite[]
    // '7/10' は 4 グリフ。'/' (添字 1) だけが不可視になり、
    // 後続グリフ (添字 2, 3) の x は slash 有りの表示と一致する
    // (= スロット幅が保持され桁位置がずれない)。
    expect(spritesNo).toHaveLength(4)
    expect(spritesNo[1].visible).toBe(false)
    expect(spritesWith[1].visible).toBe(true)
    expect(spritesNo[2].x).toBe(spritesWith[2].x)
    expect(spritesNo[3].x).toBe(spritesWith[3].x)
    expect(rowNo.width).toBe(rowWith.width)
  })

  it('M176-NXD-11 (S1): full でスコアが 7 桁 (1000000) へ伸びても手数行は実際のスコア行左端を超えない', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(1000000)
    expect(d.getScoreString()).toBe('1000000')
    const { scoreRow, movesRow } = artworkInternals(d)
    const scoreLeft = scoreRow!.container.x

    d.setMoves(7)
    expect(d.getMovesString()).toBe('007')
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreLeft
    )

    // 上限形でも同じ不変条件を満たす。
    d.setMoves(7, 10)
    expect(d.getMovesString()).toBe('7/10')
    expect(movesRow!.container.x + movesRow!.width).toBeLessThanOrEqual(
      scoreLeft
    )

    // スコアを後から 7 桁へ伸ばした場合も手数行が再フィットする。
    const d2 = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d2.setMoves(7)
    d2.setScore(1000000)
    const rows2 = artworkInternals(d2)
    expect(
      rows2.movesRow!.container.x + rows2.movesRow!.width
    ).toBeLessThanOrEqual(rows2.scoreRow!.container.x)
  })

  it('M176-NXD-09: ユニット寸法は手数の桁が伸びても layout のまま不変 (artwork / fallback 両方)', () => {
    const cases: ['full' | 'score', number][] = [
      ['full', 1],
      ['score', 0.62],
    ]
    for (const [mode, scale] of cases) {
      const layout = nixieUnitLayout(scale, mode)
      const art = make({ mode, scale, textures: artworkTextures() })
      const fb = make({ mode, scale })
      for (const d of [art, fb]) {
        expect(d.unitWidth).toBe(layout.width)
        expect(d.unitHeight).toBe(layout.height)
        d.setMoves(1000)
        expect(d.unitWidth).toBe(layout.width)
        expect(d.unitHeight).toBe(layout.height)
        d.setMoves(7, 10)
        expect(d.unitWidth).toBe(layout.width)
        expect(d.unitHeight).toBe(layout.height)
      }
    }
  })
})
