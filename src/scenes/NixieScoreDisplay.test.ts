/**
 * NixieScoreDisplay の単体テスト (Issue #109)。
 *
 * jsdom 環境ではアートワーク (テクスチャ) が読み込まれないため、
 * コンポーネントは plain text フォールバックで構築される。ここでは
 * その前提で:
 * - フォールバック判定と初期表示 (SCORE: 0 / 0:00.000 / 差分なし)。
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
  ColorMatrixFilter,
  Graphics,
  Sprite,
  type Container,
  type Text,
  type Texture,
} from 'pixi.js'
import {
  NixieGlyphRow,
  NixieScoreDisplay,
  type NixieTextureSet,
} from './NixieScoreDisplay'
import {
  DELTA_VISIBLE_MS,
  NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO,
  NIXIE_DOT_GLYPH_WIDTH_RATIO,
  NIXIE_GLYPH_ASPECT,
  NIXIE_GLYPH_GAP_RATIO,
  deltaAlphaAt,
  nixieDigitStrengthMatrix,
  nixieFilamentCoreCentreAlignmentShiftPx,
  nixieFilamentCoreRightCompensationPx,
  nixieFlickerAt,
  nixieMovesRowWidthPx,
  nixieRowWidthPx,
  nixieUnitLayout,
  type NixieUnitLayout,
} from '../game/scoreDisplay'
import { UI_P1, UI_P2 } from '../constants/colors'
import {
  SCORE_TOP_PX,
  scoreDisplayAnchor,
  singleLayout,
  singleNixieScaleMaxForMode,
} from './layout'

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

  it('NXD-01: テクスチャ未読み込みでは fallback で、初期表示は SCORE: 0 / 0:00.000 / 差分なし', () => {
    display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    expect(display.renderMode).toBe('fallback')
    expect(internals(display).fallbackScore?.text).toBe('SCORE: 0')
    expect(internals(display).fallbackTime?.text).toBe('0:00.000')
    expect(display.getScoreString()).toBe('000000')
    expect(display.getTimeString()).toBe('0:00.000')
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
    expect(display.getTimeString()).toBe('0:00.000')

    display.update(30_000, true)
    display.update(31_000, true)
    expect(display.getElapsedMs()).toBe(61_000)
    expect(display.getTimeString()).toBe('1:01.000')
    expect(internals(display).fallbackTime?.text).toBe('1:01.000')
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
    expect(display.getTimeString()).toBe('0:00.000')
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
    expect(timeOnly.getTimeString()).toBe('1:05.000')
    timeOnly.destroy({ children: true })
  })

  it('NXD-09: update(NaN) / update(負値) は例外なく、経過時間も差分の時計も進めない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(80)
    expect(() => display!.update(Number.NaN, true)).not.toThrow()
    expect(() => display!.update(-100, true)).not.toThrow()
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('0:00.000')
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
    expect(display.getTimeString()).toBe('1:05.000')
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[0][0]).toBe('1:05.000')

    // 小数 ms は整形で切り捨てられ表示文字列が不変 (1:05.000 のまま)
    // なら、値は更新されるが再描画しない (Issue #236 で再描画の
    // 単位は秒からミリ秒精度の文字列へ細かくなった)。
    display.setElapsedMs(65_000.5)
    expect(display.getElapsedMs()).toBe(65_000.5)
    expect(display.getTimeString()).toBe('1:05.000')
    expect(setSpy).toHaveBeenCalledTimes(1)

    display.setElapsedMs(66_000)
    expect(display.getElapsedMs()).toBe(66_000)
    expect(display.getTimeString()).toBe('1:06.000')
    expect(setSpy).toHaveBeenCalledTimes(2)
    expect(setSpy.mock.calls[1][0]).toBe('1:06.000')
  })

  it('NXD-23: setElapsedMs は非有限・負の値を 0 にクランプする', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.setElapsedMs(65_000)
    expect(display.getElapsedMs()).toBe(65_000)

    display.setElapsedMs(-100)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('0:00.000')
    expect(internals(display).fallbackTime?.text).toBe('0:00.000')

    display.setElapsedMs(65_000)
    display.setElapsedMs(Number.NaN)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('0:00.000')

    display.setElapsedMs(65_000)
    display.setElapsedMs(Number.POSITIVE_INFINITY)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('0:00.000')
  })

  it('NXD-24: setElapsedMs は同値 (表示文字列が不変) では再描画しない', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    const text = internals(display).fallbackTime!
    const setSpy = vi.spyOn(text, 'text', 'set')

    // 初期表示 (0:00.000) と同値では書き換えない。
    display.setElapsedMs(0)
    expect(setSpy).not.toHaveBeenCalled()

    display.setElapsedMs(65_000)
    expect(setSpy).toHaveBeenCalledTimes(1)
    display.setElapsedMs(65_000)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(display.getElapsedMs()).toBe(65_000)
  })

  it('NXD-37: 差分は 0 埋めせず、上限 100 の手数は 007/100 になる (Issue #236)', () => {
    display = new NixieScoreDisplay({ mode: 'full' })
    display.notifyGain(180)
    expect(display.getDeltaString()).toBe('+180')
    expect(internals(display).fallbackDelta?.text).toBe('+180')
    display.setMoves(7, 100)
    expect(display.getMovesString()).toBe('007/100')
    expect(internals(display).fallbackMoves?.text).toBe('007/100')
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
 * グリフ配置・欠けた記号のスロット保持・台座の不在 (Issue #241)・識別色の帯・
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
    expect(noColon.getTimeString()).toBe('1:01.000')
    const tWith = artworkInternals(withColon).timeRow!.container
      .children as Sprite[]
    const tWithout = artworkInternals(noColon).timeRow!.container
      .children as Sprite[]
    // '1:01.000' の colon は添字 1 (Issue #236 で分が 0 埋めされなくなった)。
    expect(tWith[1].visible).toBe(true)
    expect(tWithout[1].visible).toBe(false)
    expect(tWithout[2].x).toBe(tWith[2].x)
    expect(artworkInternals(noColon).timeRow!.width).toBe(
      artworkInternals(withColon).timeRow!.width
    )
  })

  it('NXD-12: テクスチャ一式はグリフのみ (台座キー無し) で、台座スプライトも影スプライトも描かれず、識別色の帯は描かれる (Issue #241)', () => {
    // NixieTextureSet に台座は無い (Issue #241 で撤去)。
    expect(artworkTextures()).not.toHaveProperty('base')
    let display: NixieScoreDisplay | null = null
    expect(() => {
      display = make({
        mode: 'full',
        textures: artworkTextures(),
        accentColor: UI_P1,
      })
    }).not.toThrow()
    expect(display!.renderMode).toBe('artwork')
    // 直下の Sprite 子は 1 点も無い: 台座スプライトも背後の影・
    // 背板スプライトも描かれない (艶は jsdom では生成されない)。
    expect(display!.children.filter(c => c instanceof Sprite)).toHaveLength(0)
    // ユニットの外 (負座標) へ広がる子も無い (影はユニットより
    // 大きく敷かれていた)。
    expect(display!.children.some(c => c.x < 0 || c.y < 0)).toBe(false)
    // 識別色の帯は台座撤去後も描かれる。
    expect(accentBarsOf(display!)).toHaveLength(1)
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
    // 右寄せ (Issue #258 でコア右端アンカーへ変更): 行コンテナ x =
    // ユニット幅 − 右パディング − 行幅 + フィラメントコア補正量。
    expect(scoreRow!.container.x).toBeCloseTo(
      display.unitWidth -
        layout.padX -
        scoreRow!.width +
        nixieFilamentCoreRightCompensationPx('000120', 40),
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
    // 下行の予算形 (差分 + 時間 7 グリフ予算) で決まるため、7 桁のスコア行
    // (205.87px) より広く、以前の幅前提では左へあふれていた分が解消した。
    // ユニット自体はスコアの桁では伸びない。
    expect(scoreRow!.container.x).toBeCloseTo(
      display.unitWidth -
        layout.padX -
        scoreRow!.width +
        nixieFilamentCoreRightCompensationPx('1000000', 40),
      10
    )
    expect(scoreRow!.container.x).toBeGreaterThanOrEqual(0)
    expect(display.unitWidth).toBe(unitWidthBefore)
  })

  it('NXD-15: full (scale 1) で差分 (+9999) と 59:59.000 が下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.update(3_599_000, true) // 経過時間を 59:59.000 まで進める。
    display.notifyGain(9999)
    expect(display.getTimeString()).toBe('59:59.000')
    expect(display.getDeltaString()).toBe('+9999')
    const { layout, deltaRow, timeRow } = artworkInternals(display)
    // 時間行のスロット右端の正確なピン (Issue #266 で強化): 右アンカー +
    // コア右端補正 (Issue #258) − 中心揃えの左ずらし (Issue #266)。
    expect(timeRow!.container.x + timeRow!.width).toBeCloseTo(
      display.unitWidth -
        layout.padX +
        nixieFilamentCoreRightCompensationPx('59:59.000', 22) -
        nixieFilamentCoreCentreAlignmentShiftPx(40, 22),
      10
    )
    const deltaRight = deltaRow!.container.x + deltaRow!.width
    const timeLeft = timeRow!.container.x
    expect(deltaRight).toBeLessThanOrEqual(timeLeft)
  })

  it('NXD-16: 経過 60 分は 60:00.000 で左へ伸びても、差分 (+9999) と下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    display.update(3_600_000, true)
    expect(display.getTimeString()).toBe('60:00.000')
    const { layout, deltaRow, timeRow } = artworkInternals(display)
    // 時間行は右寄せのまま左方向へ伸びる。幅は 9 文字ぶんで、`.` は
    // 細いグリフ (NIXIE_DOT_GLYPH_WIDTH_RATIO) として数える。
    const expectedTimeWidth =
      nixieRowWidthPx(9, 22) -
      (1 - NIXIE_DOT_GLYPH_WIDTH_RATIO) * 22 * NIXIE_GLYPH_ASPECT
    expect(timeRow!.width).toBeCloseTo(expectedTimeWidth, 10)
    // Issue #258: スロット右端はアンカー + 補正量の位置に来て、
    // フィラメントコアの右端がアンカー (幅 − 右パディング) に一致する。
    // Issue #266: 小さい時間行はさらに中心揃えの左ずらし
    // (shift(40, 22) = 2.75px) を受けるため、コア右端はアンカー −
    // 2.75 の位置に来て、右端桁の中心がスコア行と一致する。
    expect(timeRow!.container.x + timeRow!.width).toBeCloseTo(
      display.unitWidth -
        layout.padX +
        nixieFilamentCoreRightCompensationPx('60:00.000', 22) -
        nixieFilamentCoreCentreAlignmentShiftPx(40, 22),
      10
    )
    // ユニット幅は下行を予算形 (差分 +9999 + 間隔 + 時間 7 グリフ予算)
    // で見積もる。60 分形は予算を超えて伸びるが、+9999 程度の差分とは
    // NXD-15 と同じく重ならない (Issue #266 の左ずらしで 2.75px 余裕が
    // 減っているが、それでも重ならない)。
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

  it('NXD-19: 対戦の time ユニット (scale 0.8) は予算上限形 9:59.999 を左アンカーで出す', () => {
    const display = make({
      mode: 'time',
      scale: 0.8,
      textures: artworkTextures(),
    })
    display.update(599_999, true)
    expect(display.getTimeString()).toBe('9:59.999')
    const { layout, timeRow } = artworkInternals(display)
    // time モードの時間行は左アンカー (x = padX)。幅は 8 文字ぶんで、
    // `.` は細いグリフとして数える。ユニット幅は 7 グリフ予算
    // (NIXIE_TIME_ROW_GLYPH_BUDGET) で決まるため、予算上限形でも
    // 行幅は予算幅を 1 間隔分ほど超える (`.` の細幅と相殺され、
    // ユニット右端からの超過は 1px 未満に収まる — 切り捨てはしない)。
    const expectedTimeWidth =
      nixieRowWidthPx(8, 22 * 0.8) -
      (1 - NIXIE_DOT_GLYPH_WIDTH_RATIO) * (22 * 0.8) * NIXIE_GLYPH_ASPECT
    expect(timeRow!.width).toBeCloseTo(expectedTimeWidth, 10)
    expect(timeRow!.container.x).toBeCloseTo(layout.padX, 10)
    expect(timeRow!.container.x + timeRow!.width).toBeLessThanOrEqual(
      display.unitWidth + 1
    )
  })

  it('NXD-20: 最大級の差分 (+16760) と予算上限形の時間 (9:59.999) が下行で重ならない', () => {
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    // 10:00.000 以上では時間行が予算を超えて左へ伸び、最大級の差分と
    // 重なりうる (scoreDisplay.ts の予算コメントが明記する割り切り)。
    // ここでは予算上限形 (9:59.999) での非重なりを固定する。
    display.update(599_999, true)
    expect(display.getTimeString()).toBe('9:59.999')
    display.notifyGain(16760)
    expect(display.getDeltaString()).toBe('+16760')
    const { layout, deltaRow, timeRow } = artworkInternals(display)
    // 差分行は符号 + 5 桁 = 6 グリフ分の幅を持つ。
    expect(deltaRow!.width).toBeCloseTo(nixieRowWidthPx(6, 22), 10)
    // 時間行のスロット右端の正確なピン (NXD-15 と同じ形、Issue #266):
    // 右アンカー + コア右端補正 (Issue #258) − 中心揃えの左ずらし。
    expect(timeRow!.container.x + timeRow!.width).toBeCloseTo(
      display.unitWidth -
        layout.padX +
        nixieFilamentCoreRightCompensationPx('9:59.999', 22) -
        nixieFilamentCoreCentreAlignmentShiftPx(40, 22),
      10
    )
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
    // 右寄せ (Issue #258 でコア右端アンカーへ変更): フィラメントコアの
    // 右端がユニットの右アンカー (幅 − 右パディング) に一致し、スロット
    // 右端は補正量ぶん右へ出る。左端はユニットの左へ ≈9.1px 伸びる
    // (旧スロットアンカーでは ≈13.6px、DESIGN.md で公認された成長方向)。
    // ユニット幅自体は桁数では変わらない。
    expect(scoreRow!.container.x + scoreRow!.width).toBeCloseTo(
      display.unitWidth -
        layout.padX +
        nixieFilamentCoreRightCompensationPx('1000000', 40 * 0.62),
      10
    )
    expect(scoreRow!.container.x).toBeLessThan(0)
    expect(scoreRow!.container.x).toBeCloseTo(-9.08, 2)
    expect(display.unitWidth).toBe(unitWidthBefore)
  })

  it('NXD-18: artwork のスコア行フリッカーは alpha 0.92〜1.0 の範囲に収まる', () => {
    // Issue #177 で観測点をコンテナ alpha からスプライト alpha へ移した:
    // 明滅は行コンテナではなく桁スプライトごとに掛かる (コンテナ alpha は
    // 常に 1)。意図 (フリッカーが穏やかな範囲に収まる) は従来どおりで、
    // 厳密な帯域 [0.98, 1.0] と変動の固定は NXD-28 が担う。
    const display = make({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    const { scoreRow } = artworkInternals(display)
    const alphas: number[] = []
    for (let i = 0; i < 100; i++) {
      display.update(16, false)
      alphas.push(...visibleSprites(scoreRow!).map(s => s.alpha))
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

  it('M176-NXD-03: 上限付きは 07/10、上限を外すと 007 に戻る', () => {
    const d = make({ mode: 'full' })
    d.setMoves(7, 10)
    expect(d.getMovesString()).toBe('07/10')
    expect(internals(d).fallbackMoves?.text).toBe('07/10')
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
    expect(setSpy.mock.calls[1][0]).toBe('07/10')

    d.setMoves(7, 20)
    expect(setSpy).toHaveBeenCalledTimes(3)
    expect(setSpy.mock.calls[2][0]).toBe('07/20')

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
    // Issue #258: コア右端アンカー — スロット右端はアンカー + 補正量。
    // Issue #266: 小さい手数行はさらに中心揃えの左ずらし
    // (shift(40 × 0.62, 22 × 0.62) = 1.705px) を受けるため、
    // スロット右端はアンカー + 補正量 − 1.705 の位置に来る
    // (高さは scale 済みのリテラルで書くこと)。
    expect(movesRow!.container.x + movesRow!.width).toBeCloseTo(
      d.unitWidth -
        layout.padX +
        nixieFilamentCoreRightCompensationPx('007', 22 * 0.62) -
        nixieFilamentCoreCentreAlignmentShiftPx(40 * 0.62, 22 * 0.62),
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
    expect(d.getMovesString()).toBe('07/10')
    // 上限形 (07/10) の中心揃えの正確なピンは N266-NXD-04 が担う
    // (Issue #266)。ここでは非重なりだけを見る。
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
    expect(noSlash.getMovesString()).toBe('07/10')

    const rowNo = artworkInternals(noSlash).movesRow!
    const rowWith = artworkInternals(withSlash).movesRow!
    const spritesNo = rowNo.container.children as Sprite[]
    const spritesWith = rowWith.container.children as Sprite[]
    // '07/10' は 5 グリフ。'/' (添字 2) だけが不可視になり、
    // 後続グリフ (添字 3, 4) の x は slash 有りの表示と一致する
    // (= スロット幅が保持され桁位置がずれない)。
    expect(spritesNo).toHaveLength(5)
    expect(spritesNo[2].visible).toBe(false)
    expect(spritesWith[2].visible).toBe(true)
    expect(spritesNo[3].x).toBe(spritesWith[3].x)
    expect(spritesNo[4].x).toBe(spritesWith[4].x)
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
    expect(d.getMovesString()).toBe('07/10')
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

/**
 * NixieScoreDisplay の質感処理 (Issue #177): 数字の濃さ (ColorMatrix)、
 * 桁ごとの明滅 (ユニット背後の柔らかい影は Issue #241 で撤去済みで、
 * 付かないこともここで固定する)。描画だけの処理であり、レイアウト・
 * 表示文字列・差分の窓には触れないことを、スプライトの実状態から固定する。
 */
describe('NixieScoreDisplay 質感 (Issue #177)', () => {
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

  /** 行の全スプライト (不可視のプール分を含む)。 */
  function allSprites(row: GlyphRowInternals): Sprite[] {
    return row.container.children as Sprite[]
  }

  /** 行の表示中スプライトの alpha を左から順に返す。 */
  function alphasOf(row: GlyphRowInternals): number[] {
    return visibleSprites(row).map(s => s.alpha)
  }

  /** null でない行 (score / delta / time) を順に返す。 */
  function rowsOf(d: NixieScoreDisplay): GlyphRowInternals[] {
    const { scoreRow, deltaRow, timeRow } = artworkInternals(d)
    return [scoreRow, deltaRow, timeRow].filter(
      (r): r is GlyphRowInternals => r !== null
    )
  }

  /** 行コンテナに強化 ColorMatrix フィルタが 1 つだけ掛かっていること。 */
  function expectStrengthFilter(row: GlyphRowInternals): void {
    const filters = row.container.filters ?? []
    expect(filters).toHaveLength(1)
    expect(filters[0]).toBeInstanceOf(ColorMatrixFilter)
    const matrix = Array.from(
      (filters[0] as ColorMatrixFilter).matrix as ArrayLike<number>
    )
    const expected = nixieDigitStrengthMatrix()
    expect(matrix).toHaveLength(20)
    matrix.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 10))
  }

  it('NXD-25: artwork の全行 (full / score / time) に強化 ColorMatrix フィルタが 1 つだけ掛かる', () => {
    const cases = [
      ['full', 3],
      ['score', 2],
      ['time', 1],
    ] as const
    for (const [mode, rowCount] of cases) {
      const d = make({ mode, textures: artworkTextures() })
      const rows = rowsOf(d)
      expect(rows).toHaveLength(rowCount)
      for (const row of rows) expectStrengthFilter(row)
    }
  })

  it('NXD-26: jsdom では例外なく構築でき、台座・影は付かず、子の数と順序は行コンテナのみの構成通り (手数行を含む、Issue #241)', () => {
    // artwork: 行コンテナ 6 点 + 識別ラベル 2 点 (台座・影は
    // Issue #241 で撤去済み、艶も jsdom では生成されない)。行は
    // #109 の 3 行に #176 の手数行と #42 の補助行 2 行を加えた 6 行で、
    // 既存 4 行の子順序は従来通り先頭に保たれる。
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { scoreRow, deltaRow, movesRow, timeRow } = artworkInternals(d)
    expect(d.children).toHaveLength(8)
    expect(d.children[0]).toBe(scoreRow!.container)
    expect(d.children[1]).toBe(deltaRow!.container)
    expect(d.children[2]).toBe(movesRow!.container)
    expect(d.children[3]).toBe(timeRow!.container)
    // 台座スプライトも、ユニットの外 (負座標) へ広がる影スプライトも
    // 存在しない: 直下の Sprite 子は 0 点。
    expect(d.children.some(c => c.x < 0 || c.y < 0)).toBe(false)
    expect(d.children.filter(c => c instanceof Sprite)).toHaveLength(0)

    // fallback (既定テクスチャ): テキスト 6 点のみ (従来 4 点 + #42 の
    // 補助行 2 点)、台座・影は付かない。
    const f = make({ mode: 'full' })
    expect(f.renderMode).toBe('fallback')
    expect(f.children).toHaveLength(6)
    expect(f.children.filter(c => c instanceof Sprite)).toHaveLength(0)
    expect(f.children[0]).toBe(internals(f).fallbackScore)
    expect(f.children[1]).toBe(internals(f).fallbackDelta)
    expect(f.children[2]).toBe(internals(f).fallbackMoves)
    expect(f.children[3]).toBe(internals(f).fallbackTime)
  })

  it('NXD-28: スコア行の明滅はスプライト alpha [0.98, 1.0] の帯域で変動し、コンテナ alpha は 1 のまま、桁ごとに異なる', () => {
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { scoreRow } = artworkInternals(d)
    const perStep: number[][] = []
    for (let i = 0; i < 200; i++) {
      d.update(16, false)
      expect(scoreRow!.container.alpha).toBe(1)
      perStep.push(alphasOf(scoreRow!))
    }
    const flat = perStep.reduce<number[]>((acc, s) => acc.concat(s), [])
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0.98)
    expect(Math.max(...flat)).toBeLessThanOrEqual(1.0)
    // 明滅は実際に変動している (定数ではない)。
    expect(Math.min(...flat)).toBeLessThan(Math.max(...flat))
    // 桁ごとに位相が違う: 少なくとも 1 ステップでは桁同士の alpha が一致しない。
    expect(perStep.some(step => new Set(step).size > 1)).toBe(true)
  })

  it('NXD-29: 差分・時間行も同じ帯域で明滅し、同一入力の 2 台は完全同期し、異常な deltaMS では位相が進まず、running=false でも明滅は進む', () => {
    // 差分・時間行の帯域 (差分はフェードのプラトー域で見る)。
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { deltaRow, timeRow } = artworkInternals(d)
    d.notifyGain(80)
    d.update(500, false) // age 500: フェードイン完了後、フェードアウト前のプラトー。
    for (let i = 0; i < 100; i++) {
      d.update(16, false)
      for (const a of [...alphasOf(deltaRow!), ...alphasOf(timeRow!)]) {
        expect(a).toBeGreaterThanOrEqual(0.98)
        expect(a).toBeLessThanOrEqual(1.0)
      }
    }

    // running=false でも明滅は進む (経過時間は進まない)。
    const d2 = make({ mode: 'full', textures: artworkTextures() })
    const { scoreRow: scoreRow2 } = artworkInternals(d2)
    const series: number[][] = []
    for (let i = 0; i < 50; i++) {
      d2.update(16, false)
      series.push(alphasOf(scoreRow2!))
    }
    expect(d2.getElapsedMs()).toBe(0)
    const flat2 = series.reduce<number[]>((acc, s) => acc.concat(s), [])
    expect(Math.min(...flat2)).toBeLessThan(Math.max(...flat2))

    // 決定性: 同一構築・同一入力列の 2 台は全ステップで alpha が一致する。
    const a1 = make({ mode: 'full', textures: artworkTextures() })
    const a2 = make({ mode: 'full', textures: artworkTextures() })
    a1.setScore(120)
    a2.setScore(120)
    a1.notifyGain(80)
    a2.notifyGain(80)
    for (let i = 0; i < 60; i++) {
      const running = i % 2 === 0
      a1.update(16, running)
      a2.update(16, running)
      for (const key of ['scoreRow', 'deltaRow', 'timeRow'] as const) {
        expect(alphasOf(artworkInternals(a1)[key]!)).toEqual(
          alphasOf(artworkInternals(a2)[key]!)
        )
      }
    }

    // update(NaN) / update(負値): 例外なく、明滅の位相も経過時間も進まない。
    const before = alphasOf(scoreRow2!)
    expect(() => {
      d2.update(Number.NaN, true)
      d2.update(-100, true)
    }).not.toThrow()
    expect(alphasOf(scoreRow2!)).toEqual(before)
    expect(d2.getElapsedMs()).toBe(0)
  })

  it('NXD-30: 差分行の alpha はフェード × 明滅の合成になり、窓切れでは位相によらず全スプライト 0 になる', () => {
    const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
    const expectedAlphas = (shownAtMs: number, nowMs: number): number[] =>
      Array.from({ length: 3 }, (_, i) =>
        clamp01(
          deltaAlphaAt({ value: 80, shownAtMs }, nowMs) *
            nixieFlickerAt(nowMs, i)
        )
      )

    const d = make({ mode: 'full', textures: artworkTextures() })
    const { deltaRow } = artworkInternals(d)
    d.notifyGain(80) // shownAtMs = 0、差分文字列は '+80' (3 グリフ)。
    // フェードイン域 (age 60 → フェード 0.5) でも合成式どおり。
    d.update(60, false)
    allSprites(deltaRow!)
      .slice(0, 3)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(expectedAlphas(0, 60)[i], 10)
      )
    // プラトー (age 1060 → フェード 1)。
    d.update(1000, false)
    allSprites(deltaRow!)
      .slice(0, 3)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(expectedAlphas(0, 1060)[i], 10)
      )
    const plateau = alphasOf(deltaRow!)
    // フェードアウト域 (age 2900 → フェード 1/6): 合成式どおりで、
    // プラトーの最小値より厳密に小さい。
    d.update(1840, false)
    allSprites(deltaRow!)
      .slice(0, 3)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(expectedAlphas(0, 2900)[i], 10)
      )
    const fadingOut = alphasOf(deltaRow!)
    expect(Math.max(...fadingOut)).toBeLessThan(Math.min(...plateau))
    // 窓切れ: 行が消え、全スプライト (プールの不可視分を含む) が 0。
    d.update(200, false)
    expect(d.getDeltaString()).toBeNull()
    for (const s of allSprites(deltaRow!)) expect(s.alpha).toBe(0)

    // どの明滅位相で窓が切れても同じ (開始位相をずらして繰り返す)。
    for (const preAdvance of [137, 291, 1000]) {
      const dd = make({ mode: 'full', textures: artworkTextures() })
      const row = artworkInternals(dd).deltaRow!
      dd.update(preAdvance, false)
      dd.notifyGain(80)
      dd.update(DELTA_VISIBLE_MS + 100, false)
      expect(dd.getDeltaString()).toBeNull()
      for (const s of allSprites(row)) expect(s.alpha).toBe(0)
    }
  })

  it('NXD-31: 対戦ユニット (score scale 0.62 + accent / 共有 time scale 0.8) も同じ処理を受け、台座・影スプライトは付かない (Issue #241)', () => {
    const compact = make({
      mode: 'score',
      scale: 0.62,
      accentColor: UI_P1,
      textures: artworkTextures(),
    })
    const ci = artworkInternals(compact)
    expect(ci.scoreRow).not.toBeNull()
    expect(ci.deltaRow).not.toBeNull()
    expect(ci.timeRow).toBeNull()
    for (const row of rowsOf(compact)) expectStrengthFilter(row)
    const series: number[][] = []
    for (let i = 0; i < 100; i++) {
      compact.update(16, false)
      series.push(alphasOf(ci.scoreRow!))
    }
    const flat = series.reduce<number[]>((acc, s) => acc.concat(s), [])
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0.98)
    expect(Math.max(...flat)).toBeLessThanOrEqual(1.0)
    expect(Math.min(...flat)).toBeLessThan(Math.max(...flat))

    // 台座・影は対戦ユニットにも付かない (Issue #241): 直下の
    // Sprite 子は無く (艶は jsdom では生成されない)、ユニットの外
    // (負座標) へ広がる子も無い。識別色の帯だけが Graphics として
    // 残る。
    expect(compact.children.filter(c => c instanceof Sprite)).toHaveLength(0)
    expect(compact.children.some(c => c.x < 0 || c.y < 0)).toBe(false)
    expect(accentBarsOf(compact)).toHaveLength(1)
    // レイアウトにも台座の矩形は無い。
    expect(nixieUnitLayout(0.62, 'score')).not.toHaveProperty('base')
    expect(nixieUnitLayout(0.8, 'time')).not.toHaveProperty('base')

    // 共有 time ユニット (スコア・差分行なし) も壊れず、その行が明滅する。
    const shared = make({
      mode: 'time',
      scale: 0.8,
      textures: artworkTextures(),
    })
    const si = artworkInternals(shared)
    expect(si.scoreRow).toBeNull()
    expect(si.deltaRow).toBeNull()
    expect(si.timeRow).not.toBeNull()
    expectStrengthFilter(si.timeRow!)
    const tSeries: number[][] = []
    expect(() => {
      for (let i = 0; i < 100; i++) {
        shared.update(16, true)
        tSeries.push(alphasOf(si.timeRow!))
      }
    }).not.toThrow()
    const tFlat = tSeries.reduce<number[]>((acc, s) => acc.concat(s), [])
    expect(Math.min(...tFlat)).toBeGreaterThanOrEqual(0.98)
    expect(Math.max(...tFlat)).toBeLessThanOrEqual(1.0)
    expect(Math.min(...tFlat)).toBeLessThan(Math.max(...tFlat))
  })

  it('NXD-32: fallback でも明滅は同じ帯域で掛かり、差分はフェード × 明滅になり、フィルタも影も付かない', () => {
    const d = make({ mode: 'full' })
    expect(d.renderMode).toBe('fallback')
    const { fallbackScore, fallbackDelta, fallbackTime } = internals(d)
    // ColorMatrix フィルタは付かない (数字の濃さはアートワーク専用)。
    for (const t of [fallbackScore!, fallbackDelta!, fallbackTime!]) {
      const filters = (t as unknown as { filters: unknown[] | null }).filters
      expect(filters == null || filters.length === 0).toBe(true)
    }
    // 台座・影のスプライトは付かない (Issue #241 で撤去済み。
    // 艶も jsdom では生成されない)。
    expect(d.children.filter(c => c instanceof Sprite)).toHaveLength(0)

    const scoreAlphas: number[] = []
    const timeAlphas: number[] = []
    for (let i = 0; i < 100; i++) {
      d.update(16, false)
      scoreAlphas.push(fallbackScore!.alpha)
      timeAlphas.push(fallbackTime!.alpha)
    }
    for (const a of [...scoreAlphas, ...timeAlphas]) {
      expect(a).toBeGreaterThanOrEqual(0.98)
      expect(a).toBeLessThanOrEqual(1.0)
    }
    expect(Math.min(...scoreAlphas)).toBeLessThan(Math.max(...scoreAlphas))
    expect(Math.min(...timeAlphas)).toBeLessThan(Math.max(...timeAlphas))

    // 差分: alpha = min(1, フェード × 明滅 (添字 1))、窓切れでちょうど 0。
    let nowMs = 1600 // 上のループで進んだ表示器の蓄積時計。
    d.notifyGain(80)
    d.update(500, false)
    nowMs += 500 // age 500: プラトー (フェード 1)。
    const fade = deltaAlphaAt({ value: 80, shownAtMs: 1600 }, nowMs)
    expect(fade).toBe(1)
    expect(fallbackDelta!.alpha).toBeCloseTo(
      Math.min(1, fade * nixieFlickerAt(nowMs, 1)),
      10
    )
    d.update(DELTA_VISIBLE_MS, false)
    expect(d.getDeltaString()).toBeNull()
    expect(fallbackDelta!.alpha).toBe(0)
  })

  it('NXD-33: 質感処理はレイアウト寸法・行位置・表示文字列・再描画抑制に触れない', () => {
    const d = make({ mode: 'full', textures: artworkTextures() })
    const ai = artworkInternals(d)
    const before = {
      unitWidth: d.unitWidth,
      unitHeight: d.unitHeight,
      layoutWidth: ai.layout.width,
      layoutHeight: ai.layout.height,
      scorePos: { x: ai.scoreRow!.container.x, y: ai.scoreRow!.container.y },
      deltaPos: { x: ai.deltaRow!.container.x, y: ai.deltaRow!.container.y },
      timePos: { x: ai.timeRow!.container.x, y: ai.timeRow!.container.y },
      score: d.getScoreString(),
      time: d.getTimeString(),
    }
    d.notifyGain(80)
    for (let i = 0; i < 300; i++) d.update(16, false)
    expect(d.unitWidth).toBe(before.unitWidth)
    expect(d.unitHeight).toBe(before.unitHeight)
    expect(ai.layout.width).toBe(before.layoutWidth)
    expect(ai.layout.height).toBe(before.layoutHeight)
    expect(ai.scoreRow!.container.x).toBe(before.scorePos.x)
    expect(ai.scoreRow!.container.y).toBe(before.scorePos.y)
    expect(ai.deltaRow!.container.x).toBe(before.deltaPos.x)
    expect(ai.deltaRow!.container.y).toBe(before.deltaPos.y)
    expect(ai.timeRow!.container.x).toBe(before.timePos.x)
    expect(ai.timeRow!.container.y).toBe(before.timePos.y)
    expect(d.getScoreString()).toBe(before.score)
    expect(d.getTimeString()).toBe(before.time)

    // 再描画抑制 (同値 setScore / 同文字列 setElapsedMs) は大量の update
    // の後も効く (fallback の text setter で観測)。
    const f = make({ mode: 'full' })
    const scoreText = internals(f).fallbackScore!
    const timeText = internals(f).fallbackTime!
    const scoreSpy = vi.spyOn(scoreText, 'text', 'set')
    const timeSpy = vi.spyOn(timeText, 'text', 'set')
    f.setScore(120)
    expect(scoreSpy).toHaveBeenCalledTimes(1)
    f.setElapsedMs(65_000)
    expect(timeSpy).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 100; i++) f.update(16, false)
    f.setScore(120)
    expect(scoreSpy).toHaveBeenCalledTimes(1)
    f.setElapsedMs(65_000.5) // 小数 ms は切り捨てられ、表示文字列は 1:05.000 のまま。
    expect(timeSpy).toHaveBeenCalledTimes(1)
  })

  it('NXD-34: notifyGain の直後 (update を挟まない) の差分 alpha はプラトー alpha を引きずらずフェード 0 の合成値に戻る (artwork / fallback 両方)', () => {
    const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
    // このテストが固定する範囲: 通知直後の差分 alpha が前フレームの
    // プラトー alpha を引きずらず、フェード 0 の合成値に戻ること。
    // 両区間とも新規差分は age 0 でフェードが 0 のため、明滅の値その
    // ものは結果に効かず、このテスト単独では notify 経路での明滅の
    // 再評価の欠落は検出できない。その固定は NXD-35 が担う。
    // artwork: 蓄積時計を prior update で既知の値 (1000ms) へ進めてから
    // notifyGain し、update を挟まずにスプライト alpha を見る。
    // 新規差分は shownAtMs = 1000 で age 0 のためフェードは 0 で、
    // 合成値も 0 — 通知フレームで差分が素の alpha で閃いてはならない。
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { deltaRow } = artworkInternals(d)
    d.update(1000, false)
    d.notifyGain(80)
    const fadeAtNotify = deltaAlphaAt({ value: 80, shownAtMs: 1000 }, 1000)
    allSprites(deltaRow!)
      .slice(0, 3)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(
          clamp01(fadeAtNotify * nixieFlickerAt(1000, i)),
          10
        )
      )
    // プラトーまで進めた後の再通知でも同じく、通知直後の alpha は
    // 前フレームのプラトー alpha を引きずらず合成値 (フェード 0) になる。
    d.update(500, false)
    expect(Math.max(...alphasOf(deltaRow!))).toBeGreaterThan(0.9)
    d.notifyGain(20) // nowMs = 1500、差分は +100 に合算され窓が張り直される。
    const fadeAtSecond = deltaAlphaAt({ value: 100, shownAtMs: 1500 }, 1500)
    allSprites(deltaRow!)
      .slice(0, 4)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(
          clamp01(fadeAtSecond * nixieFlickerAt(1500, i)),
          10
        )
      )

    // fallback: alpha は min(1, フェード × 明滅 (添字 1)) に一致する。
    const f = make({ mode: 'full' })
    const { fallbackDelta } = internals(f)
    f.update(1000, false)
    f.notifyGain(80)
    expect(fallbackDelta!.alpha).toBeCloseTo(
      Math.min(1, fadeAtNotify * nixieFlickerAt(1000, 1)),
      10
    )
    f.update(500, false)
    f.notifyGain(20)
    expect(fallbackDelta!.alpha).toBeCloseTo(
      Math.min(1, fadeAtSecond * nixieFlickerAt(1500, 1)),
      10
    )
  })

  it('NXD-35: refreshDeltaRow は現在の蓄積時計で明滅を評価し直す (前フレームの位相で stale にならない)', () => {
    // notifyGain 経路のフェードは新規・合算とも age 0 で 0 になるため、
    // 明滅の再評価そのものは「時計だけが進み、差分はプラトー (フェード
    // 1) にある状態で refreshDeltaRow を再実行する」形で固定する。
    // 蓄積時計の前進は内部状態の直接設定で再現する (壁時計は使わない)。
    // refreshDeltaRow から applyFlicker(nowMs) を落とすと、スプライトは
    // 前フレーム (500ms) の位相のままになり、このテストが落ちる。
    const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
    interface RefreshInternals {
      nowMs: number
      refreshDeltaRow: () => void
    }
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { deltaRow } = artworkInternals(d)
    d.notifyGain(80) // shownAtMs = 0。
    d.update(500, false) // age 500: プラトー (フェード 1)、位相は 500ms。
    const ri = d as unknown as RefreshInternals
    ri.nowMs = 1060
    ri.refreshDeltaRow()
    allSprites(deltaRow!)
      .slice(0, 3)
      .forEach((s, i) =>
        expect(s.alpha).toBeCloseTo(
          clamp01(
            deltaAlphaAt({ value: 80, shownAtMs: 0 }, 1060) *
              nixieFlickerAt(1060, i)
          ),
          10
        )
      )
    // 前フレーム (500ms) の位相とは実際に異なる値になっている。
    expect(alphasOf(deltaRow!)).not.toEqual(
      Array.from({ length: 3 }, (_, i) =>
        clamp01(
          deltaAlphaAt({ value: 80, shownAtMs: 0 }, 500) *
            nixieFlickerAt(500, i)
        )
      )
    )

    // fallback 差分も同じ再評価を受ける (添字 1)。
    const f = make({ mode: 'full' })
    const { fallbackDelta } = internals(f)
    f.notifyGain(80)
    f.update(500, false)
    const rf = f as unknown as RefreshInternals
    rf.nowMs = 1060
    rf.refreshDeltaRow()
    expect(fallbackDelta!.alpha).toBeCloseTo(
      Math.min(
        1,
        deltaAlphaAt({ value: 80, shownAtMs: 0 }, 1060) *
          nixieFlickerAt(1060, 1)
      ),
      10
    )

    // fallback の識別ケース: 上の 1060ms では明滅倍率が 1 を超え、
    // min(1, …) で 1 に張り付くため、再評価を落としても alpha が
    // 変わらず欠落を検出できない。倍率が 1 未満になる位相なら、
    // 再評価の有無が alpha の差として観測できる。shownAtMs = 0 の
    // プラトー (フェード 1) のまま蓄積時計を 150ms の位相で評価し直す
    // ケースがそれで、倍率は nixieFlickerAt(150, 1) ≈ 0.9932 < 1。
    // 前段の 500ms 時点の alpha は倍率 1.0083… がクランプされた 1 で、
    // 再評価を落とすとこの 1 が stale に残り、下の合成値と食い違う。
    const g = make({ mode: 'full' })
    const { fallbackDelta: gDelta } = internals(g)
    g.notifyGain(80) // shownAtMs = 0。
    g.update(500, false)
    expect(gDelta!.alpha).toBe(1) // クランプされた stale 値 (前提)。
    expect(nixieFlickerAt(150, 1)).toBeLessThan(1) // 識別ケースの前提。
    const rg = g as unknown as RefreshInternals
    rg.nowMs = 150
    rg.refreshDeltaRow()
    expect(gDelta!.alpha).toBeCloseTo(
      Math.min(
        1,
        deltaAlphaAt({ value: 80, shownAtMs: 0 }, 150) * nixieFlickerAt(150, 1)
      ),
      10
    )
    expect(gDelta!.alpha).toBeLessThan(1)
  })

  it('NXD-36: 構築直後 (update 前) の fallback スコア・時間行は nowMs = 0 の明滅を合成済みである', () => {
    const f = make({ mode: 'full' })
    expect(f.renderMode).toBe('fallback')
    const { fallbackScore, fallbackTime } = internals(f)
    expect(fallbackScore!.alpha).toBeCloseTo(
      Math.min(1, nixieFlickerAt(0, 0)),
      10
    )
    expect(fallbackTime!.alpha).toBeCloseTo(
      Math.min(1, nixieFlickerAt(0, 2)),
      10
    )
    // 時間行 (添字 2) は位相がずれているため、素の 1 ではない。
    expect(fallbackTime!.alpha).toBeLessThan(1)
    expect(fallbackTime!.alpha).toBeGreaterThanOrEqual(0.98)
  })

  it('M176-NXD-13: 手数行も全行明滅 (Issue #177) を受け、artwork / fallback とも alpha が蓄積時計で進む (Issue #176 / #177)', () => {
    // artwork: 手数行の各グリフが他行と同じく桁ごとの明滅を受ける。
    const d = make({ mode: 'full', textures: artworkTextures() })
    const { movesRow } = artworkInternals(d)
    expect(movesRow).not.toBeNull()
    const perStep: number[][] = []
    for (let step = 1; step <= 100; step++) {
      d.update(16, false)
      const nowMs = step * 16
      expect(movesRow!.container.alpha).toBe(1)
      const alphas = alphasOf(movesRow!)
      expect(alphas).toHaveLength(3) // 手数 '000'
      alphas.forEach((a, i) =>
        expect(a).toBeCloseTo(Math.min(1, nixieFlickerAt(nowMs, i)), 10)
      )
      perStep.push(alphas)
    }
    const flat = perStep.reduce<number[]>((acc, s) => acc.concat(s), [])
    expect(Math.min(...flat)).toBeGreaterThanOrEqual(0.98)
    expect(Math.max(...flat)).toBeLessThanOrEqual(1.0)
    // 明滅は実際に変動している (setText 時の静的な alpha のままではない)。
    expect(Math.min(...flat)).toBeLessThan(Math.max(...flat))

    // fallback: 手数 text も同じ明滅を受ける (行 = 1 グリフ扱い、添字 3)。
    const f = make({ mode: 'full' })
    expect(f.renderMode).toBe('fallback')
    const { fallbackMoves } = internals(f)
    // 構築 (refresh) の時点でも、最初の update 前から明滅が合成されている
    // (スコア行・時間行の refresh と同じ。nowMs = 0、添字 3 では 1)。
    expect(fallbackMoves!.alpha).toBeCloseTo(
      Math.min(1, nixieFlickerAt(0, 3)),
      10
    )
    const movesAlphas: number[] = []
    for (let step = 1; step <= 100; step++) {
      f.update(16, false)
      const nowMs = step * 16
      expect(fallbackMoves!.alpha).toBeCloseTo(
        Math.min(1, nixieFlickerAt(nowMs, 3)),
        10
      )
      movesAlphas.push(fallbackMoves!.alpha)
    }
    for (const a of movesAlphas) {
      expect(a).toBeGreaterThanOrEqual(0.98)
      expect(a).toBeLessThanOrEqual(1.0)
    }
    expect(Math.min(...movesAlphas)).toBeLessThan(Math.max(...movesAlphas))

    // refresh 時点の合成を固定する識別ケース: 構築直後 (nowMs = 0、
    // 添字 3) では明滅倍率が約 1.0169 で、min(1, …) で 1 に張り付くため、
    // 上の構築時主張だけでは refreshMovesRow の明滅合成を落としても
    // alpha が Pixi Text の既定値 1 と一致してしまい欠落を検出できない。
    // そこで倍率が 1 未満になる位相まで蓄積時計を進めてから、
    // alpha をセンチネル値で上書きし、update を挟まずに refresh を
    // 起こす (setMoves の値変化が refreshMovesRow を呼ぶ)。refresh 側の
    // 合成が無ければセンチネル値がそのまま残り、この主張が落ちる。
    const g = make({ mode: 'full' })
    expect(g.renderMode).toBe('fallback')
    const { fallbackMoves: gMoves } = internals(g)
    for (let step = 1; step <= 20; step++) g.update(16, false)
    const refreshNowMs = 20 * 16 // 320ms: 倍率 ≈ 0.9831 < 1 の位相。
    expect(nixieFlickerAt(refreshNowMs, 3)).toBeLessThan(1)
    gMoves!.alpha = 0.5
    g.setMoves(1)
    expect(g.getMovesString()).toBe('001')
    expect(gMoves!.alpha).toBeCloseTo(
      Math.min(1, nixieFlickerAt(refreshNowMs, 3)),
      10
    )
    expect(gMoves!.alpha).toBeLessThan(1)
    expect(gMoves!.alpha).not.toBe(0.5)
  })
})

describe('NixieScoreDisplay 台座・影の不在 (Issue #241)', () => {
  it('NXD-27: Canvas 2D が使える環境でも台座スプライトも影スプライトも描かれず、残る Sprite 子は艶だけ', async () => {
    // jsdom には Canvas 2D の実装が無いため、実 canvas 要素の
    // getContext だけをスタブへ差し替える (plates.test.ts と同じ流儀)。
    // スタブは no-op ではなく alpha バッファと塗り記録を持つ最小限の
    // シミュレーション: 影テクスチャ生成が復活すれば、旧影キャンバス
    // (192×96) の生成と destination-out の削り塗りが記録に現れ、
    // このテストが落ちる (台座・四角い背板の回帰検出)。
    // 艶テクスチャはモジュール内でキャッシュされるため、
    // resetModules + 動的 import で新しいモジュール実体に対して構築する。
    interface SimStop {
      offset: number
      alpha: number
    }
    class SimGradient {
      readonly stops: SimStop[] = []

      constructor(
        readonly x0: number,
        readonly y0: number,
        readonly x1: number,
        readonly y1: number
      ) {}

      addColorStop(offset: number, color: string): void {
        const m = /rgba?\(([^)]+)\)/.exec(color)
        const parts = m ? m[1].split(',').map(s => Number(s.trim())) : []
        this.stops.push({ offset, alpha: parts.length >= 4 ? parts[3] : 1 })
      }

      /** 画素中心 (x, y) におけるグラデーションの alpha (端でクランプ)。 */
      alphaAt(x: number, y: number): number {
        const dx = this.x1 - this.x0
        const dy = this.y1 - this.y0
        const len2 = dx * dx + dy * dy
        let t =
          len2 === 0 ? 0 : ((x - this.x0) * dx + (y - this.y0) * dy) / len2
        t = Math.min(1, Math.max(0, t))
        const stops = [...this.stops].sort((a, b) => a.offset - b.offset)
        if (stops.length === 0) return 0
        if (t <= stops[0].offset) return stops[0].alpha
        for (let i = 1; i < stops.length; i++) {
          if (t <= stops[i].offset) {
            const prev = stops[i - 1]
            const span = stops[i].offset - prev.offset
            const f = span === 0 ? 0 : (t - prev.offset) / span
            return prev.alpha + (stops[i].alpha - prev.alpha) * f
          }
        }
        return stops[stops.length - 1].alpha
      }
    }
    interface SimFill {
      gco: string
      gradient: SimGradient | null
    }
    class SimContext {
      readonly alpha: Float32Array
      readonly fills: SimFill[] = []
      fillStyle: string | SimGradient = ''
      globalCompositeOperation = 'source-over'

      constructor(
        readonly width: number,
        readonly height: number
      ) {
        this.alpha = new Float32Array(width * height)
      }

      createLinearGradient(
        x0: number,
        y0: number,
        x1: number,
        y1: number
      ): SimGradient {
        return new SimGradient(x0, y0, x1, y1)
      }

      fillRect(x: number, y: number, w: number, h: number): void {
        const gradient =
          this.fillStyle instanceof SimGradient ? this.fillStyle : null
        this.fills.push({ gco: this.globalCompositeOperation, gradient })
        const xFrom = Math.max(0, x)
        const yFrom = Math.max(0, y)
        const xTo = Math.min(this.width, x + w)
        const yTo = Math.min(this.height, y + h)
        for (let py = yFrom; py < yTo; py++) {
          for (let px = xFrom; px < xTo; px++) {
            const i = py * this.width + px
            if (this.globalCompositeOperation === 'destination-out') {
              const src = gradient ? gradient.alphaAt(px + 0.5, py + 0.5) : 1
              this.alpha[i] *= 1 - src
            } else if (this.globalCompositeOperation === 'destination-in') {
              // 既存 alpha にソース alpha を乗算する (色は不問)。
              // 艶の横方向の端落とし (Issue #250) はこの合成で
              // 初めて効くため、未実装だと旧グラデーションとの
              // 区別がつかない (S3 の実ピンが依拠する経路)。
              const src = gradient ? gradient.alphaAt(px + 0.5, py + 0.5) : 1
              this.alpha[i] *= src
            } else if (gradient) {
              this.alpha[i] = gradient.alphaAt(px + 0.5, py + 0.5)
            } else {
              this.alpha[i] = 1
            }
          }
        }
      }

      alphaAt(px: number, py: number): number {
        return this.alpha[py * this.width + px]
      }
    }
    const contexts: SimContext[] = []
    const originalCreateElement = document.createElement.bind(document)
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((
      tag: string
    ) => {
      const el = originalCreateElement(tag)
      if (tag === 'canvas') {
        const canvas = el as HTMLCanvasElement
        canvas.getContext = (() => {
          const ctx = new SimContext(canvas.width, canvas.height)
          contexts.push(ctx)
          return ctx
        }) as never
      }
      return el
    }) as never)
    vi.resetModules()
    try {
      const mod = await import('./NixieScoreDisplay')
      const pixi = await import('pixi.js')
      const d = new mod.NixieScoreDisplay({
        mode: 'full',
        textures: artworkTextures(),
      })
      const battle: InstanceType<typeof mod.NixieScoreDisplay>[] = []
      try {
        const layout = (d as unknown as ArtworkInternals).layout
        // 台座スプライトも影スプライトも最背面に無い: 子の先頭は
        // スコア行コンテナで、ユニットの外 (負座標) へ広がる子は無い。
        expect(d.children[0]).not.toBeInstanceOf(pixi.Sprite)
        expect(d.children.filter(c => c.x < 0 || c.y < 0)).toHaveLength(0)
        // 直下の Sprite 子は艶 (スコア行 alpha 0.35 / 小表示行
        // alpha 0.3 / 補助行 alpha 0.3、Issue #42) の 3 枚だけで、
        // いずれもユニットの内側に収まる。
        const sprites = d.children.filter(
          (c): c is InstanceType<typeof pixi.Sprite> => c instanceof pixi.Sprite
        )
        expect(sprites.map(s => s.alpha).sort()).toEqual([0.3, 0.3, 0.35])
        for (const s of sprites) {
          expect(s.x).toBeGreaterThanOrEqual(0)
          expect(s.y).toBeGreaterThanOrEqual(0)
          expect(s.x + s.width).toBeLessThanOrEqual(layout.width + 1e-9)
          expect(s.y + s.height).toBeLessThanOrEqual(layout.height + 1e-9)
        }
        // 影テクスチャは生成すらされない: 旧影キャンバス (192×96) は
        // 作られず、destination-out の削り塗りはどのキャンバスにも無い。
        expect(contexts.some(c => c.width === 192 && c.height === 96)).toBe(
          false
        )
        for (const ctx of contexts) {
          expect(
            ctx.fills.filter(f => f.gco === 'destination-out')
          ).toHaveLength(0)
        }

        // S3 (Issue #250 レビュー修正): 艶グラデーションの端落とし
        // の実ピン。艶キャンバス (高さ 64 の唯一のキャンバス) は
        // destination-in の塗りを持ち、SimContext がその合成を
        // 実装したことで alpha バッファに端落としが現れる:
        // 縦方向は最上行・最下行、横方向は左右端の列で、ピーク行
        // (y = 12、縦グラデーションの 0.18 ストップ付近) の
        // alpha がほぼ 0 へ落ち、中央は艶として残る。旧
        // グラデーション (4×64、上端 alpha 0.5、端落とし無し) に
        // 戻すと、destination-in の塗りが無く上端も端列も
        // alpha が残るため、このピンが落ちる (差し替えて確認済み)。
        const sheenCtx = contexts.find(c => c.height === 64)
        expect(sheenCtx).toBeDefined()
        const sc = sheenCtx!
        expect(
          sc.fills.filter(f => f.gco === 'destination-in')
        ).not.toHaveLength(0)
        const midX = Math.floor(sc.width / 2)
        const peakY = 12
        expect(sc.alphaAt(midX, peakY)).toBeGreaterThan(0.3)
        expect(sc.alphaAt(midX, 0)).toBeLessThan(0.05)
        expect(sc.alphaAt(midX, sc.height - 1)).toBeLessThan(0.05)
        expect(sc.alphaAt(0, peakY)).toBeLessThan(0.05)
        expect(sc.alphaAt(sc.width - 1, peakY)).toBeLessThan(0.05)

        // 対戦構成 (コンパクト score / 共有 time) も、テクスチャが
        // 生成できる環境で台座・影スプライトを受け取らない
        // (NXD-31 の jsdom 側の確認に加え、実物の有無をここで固定する)。
        for (const [mode, scale] of [
          ['score', 0.62],
          ['time', 0.8],
        ] as const) {
          const v = new mod.NixieScoreDisplay({
            mode,
            scale,
            textures: artworkTextures(),
          })
          battle.push(v)
          expect(v.children[0]).not.toBeInstanceOf(pixi.Sprite)
          expect(v.children.filter(c => c.x < 0 || c.y < 0)).toHaveLength(0)
          // 残る Sprite 子は艶 (alpha 0.35 / 0.3) だけ。
          const vSprites = v.children.filter(
            (c): c is InstanceType<typeof pixi.Sprite> =>
              c instanceof pixi.Sprite
          )
          for (const s of vSprites) {
            expect([0.3, 0.35]).toContain(s.alpha)
          }
        }
      } finally {
        d.destroy({ children: true })
        for (const v of battle) v.destroy({ children: true })
      }
    } finally {
      spy.mockRestore()
    }
  })
})

describe('NixieGlyphRow のドットグリフ (Issue #228)', () => {
  function dotTextures(): NixieTextureSet {
    return { ...artworkTextures(), dot: fakeTexture('dot') }
  }

  it('N228-NX-01: NIXIE_DOT_GLYPH_WIDTH_RATIO は 0.45 で、"." を含む行幅は細幅ぶんだけ狭くなる', () => {
    expect(NIXIE_DOT_GLYPH_WIDTH_RATIO).toBe(0.45)
    const h = 30
    const full = h * NIXIE_GLYPH_ASPECT
    const gap = h * NIXIE_GLYPH_GAP_RATIO
    const row = new NixieGlyphRow(dotTextures())
    row.setText('1:01.001', h)
    // グリフ幅の手計算: 数字と ':' は全幅、'.' だけ細幅。
    const expected = full * 7 + full * NIXIE_DOT_GLYPH_WIDTH_RATIO + gap * 7
    expect(row.width).toBeCloseTo(expected, 6)
    // '.' を全幅で数えた幅より細幅ぶん (1 − 0.45) × 全幅だけ狭い。
    const allFull = full * 8 + gap * 7
    expect(row.width).toBeCloseTo(
      allFull - full * (1 - NIXIE_DOT_GLYPH_WIDTH_RATIO),
      6
    )
    expect(row.width).toBeLessThan(allFull)
    // ':' は全幅のまま (細幅なのは '/' と '.' だけ)。
    const colonRow = new NixieGlyphRow(dotTextures())
    colonRow.setText('0:00', h)
    expect(colonRow.width).toBeCloseTo(full * 4 + gap * 3, 6)
  })

  it('N228-NX-02: ドットテクスチャが注入された行では "." のスプライトが可視になり、子スプライト数は文字列長と一致する', () => {
    const row = new NixieGlyphRow(dotTextures())
    row.setText('1:01.001', 30)
    const sprites = row.container.children as unknown as {
      visible: boolean
      texture: { label?: string }
    }[]
    expect(sprites).toHaveLength(8)
    expect(sprites.every(s => s.visible)).toBe(true)
    expect(sprites[4].texture.label).toBe('dot')
    expect(NixieGlyphRow.artworkReady(dotTextures())).toBe(true)
  })

  it('N228-NX-03: artworkReady は数字だけでなく行が必要とする ":" / "." グリフの欠落でも false になる (Issue #228 レビュー修正)', () => {
    const full = dotTextures()
    expect(NixieGlyphRow.artworkReady(full, '1:01.001')).toBe(true)
    // コロン欠落: TIME 文字列 (":" を含む) では false、数字だけの行では true。
    const noColon: NixieTextureSet = { ...full, colon: null }
    expect(NixieGlyphRow.artworkReady(noColon, '1:01.001')).toBe(false)
    expect(NixieGlyphRow.artworkReady(noColon, '001200')).toBe(true)
    expect(NixieGlyphRow.artworkReady(noColon)).toBe(false)
    // ドット欠落: "." を含む文字列では false、含まない行では true。
    const noDot: NixieTextureSet = { ...full, dot: null }
    expect(NixieGlyphRow.artworkReady(noDot, '1:01.001')).toBe(false)
    expect(NixieGlyphRow.artworkReady(noDot, '1:01')).toBe(true)
    expect(NixieGlyphRow.artworkReady(noDot)).toBe(false)
    // 数字欠落は従来通り false。
    const noDigit: NixieTextureSet = {
      ...full,
      digits: full.digits.map((d, i) => (i === 3 ? null : d)),
    }
    expect(NixieGlyphRow.artworkReady(noDigit, '001200')).toBe(false)
  })
})

describe('NixieGlyphRow の文字グリフ (Issue #330)', () => {
  /** 数字 + 記号 + 文字が全点そろったテクスチャ一式。 */
  function letterTextures(): NixieTextureSet {
    return {
      ...artworkTextures(),
      dot: fakeTexture('dot'),
      letters: ['c', 'h', 'a', 'i', 'n'].map(c => fakeTexture(`letter-${c}`)),
    }
  }

  it('N330-NXD-01: letters を注入した行で "CHAIN" は letter-c/h/a/i/n の 5 点が順に並び、行幅は全幅グリフの手計算と一致する', () => {
    const row = new NixieGlyphRow(letterTextures())
    row.setText('CHAIN', 30)
    const sprites = visibleSprites(row as unknown as GlyphRowInternals)
    expect(sprites).toHaveLength(5)
    expect(sprites.map(textureLabel)).toEqual([
      'letter-c',
      'letter-h',
      'letter-a',
      'letter-i',
      'letter-n',
    ])
    // 文字は '/'・'.' の細幅対象ではない: グリフ幅 30 × (96/144)
    // = 20、gap 30 × 0.08 = 2.4、合計 5×20 + 4×2.4 = 109.6
    // (N228-NX-01 の手計算流儀)。
    const full = 30 * NIXIE_GLYPH_ASPECT
    const gap = 30 * NIXIE_GLYPH_GAP_RATIO
    expect(full).toBeCloseTo(20, 10)
    expect(row.width).toBeCloseTo(5 * full + 4 * gap, 6)
    expect(row.width).toBeCloseTo(109.6, 6)
  })

  it('N330-NXD-02: letters の H だけ null では H のスプライトだけ不可視になり、行幅は不変 (桁位置がずれない)', () => {
    const textures = letterTextures()
    textures.letters = textures.letters!.map((t, i) => (i === 1 ? null : t))
    const row = new NixieGlyphRow(textures)
    row.setText('CHAIN', 30)
    const all = row.container.children as Sprite[]
    expect(all).toHaveLength(5)
    expect(all.map(s => s.visible)).toEqual([true, false, true, true, true])
    expect(visibleSprites(row as unknown as GlyphRowInternals)).toHaveLength(4)
    // 行幅は N330-NXD-01 と不変 (M176-NXD-08 / NXD-11 と同じ契約)。
    const fullRow = new NixieGlyphRow(letterTextures())
    fullRow.setText('CHAIN', 30)
    expect(row.width).toBeCloseTo(fullRow.width, 10)
  })

  it('N330-NXD-03: letters フィールドを持たない集合では解決が getNixieLetterTextures() へ委ねられ、テスト環境 (全点 null) では全スプライト不可視・行幅不変・例外なし', () => {
    // dot の `set.dot ?? getNixieDotTexture()` と同型の委ね。
    // jsdom では getter が全点 null のため全点不可視になる。
    const row = new NixieGlyphRow(artworkTextures())
    expect(() => row.setText('CHAIN', 30)).not.toThrow()
    const all = row.container.children as Sprite[]
    expect(all).toHaveLength(5)
    expect(all.every(s => !s.visible)).toBe(true)
    const fullRow = new NixieGlyphRow(letterTextures())
    fullRow.setText('CHAIN', 30)
    expect(row.width).toBeCloseTo(fullRow.width, 10)
  })

  it('N330-NXD-04: artworkReady は text に含まれる文字も要求するが、数字だけの text と既定 text では文字を要求しない (N228-NX-03 の行列拡張)', () => {
    const full = letterTextures()
    expect(NixieGlyphRow.artworkReady(full, 'CHAIN')).toBe(true)
    // letters の 1 点 (N) だけ null → 'CHAIN' は false。
    const noN: NixieTextureSet = {
      ...full,
      letters: full.letters!.map((t, i) => (i === 4 ? null : t)),
    }
    expect(NixieGlyphRow.artworkReady(noN, 'CHAIN')).toBe(false)
    // letters フィールド自体が無く getter も null (テスト環境の
    // 既定) → 'CHAIN' は false。
    const noLettersField: NixieTextureSet = {
      digits: full.digits,
      plus: full.plus,
      colon: full.colon,
      dot: full.dot,
    }
    expect(NixieGlyphRow.artworkReady(noLettersField, 'CHAIN')).toBe(false)
    // 数字だけの text では文字を要求しない (スコア表示側の
    // 不変条件): letters が全点 null でも true。
    const allLettersNull: NixieTextureSet = {
      ...full,
      letters: [null, null, null, null, null],
    }
    expect(NixieGlyphRow.artworkReady(allLettersNull, '12')).toBe(true)
    // 混在 text 'C2' は数字と文字の両方を要求する。
    expect(NixieGlyphRow.artworkReady(full, 'C2')).toBe(true)
    expect(NixieGlyphRow.artworkReady(noN, 'C2')).toBe(true) // N は含まない
    const noC: NixieTextureSet = {
      ...full,
      letters: full.letters!.map((t, i) => (i === 0 ? null : t)),
    }
    expect(NixieGlyphRow.artworkReady(noC, 'C2')).toBe(false)
    const noDigit2: NixieTextureSet = {
      ...full,
      digits: full.digits.map((d, i) => (i === 2 ? null : d)),
    }
    expect(NixieGlyphRow.artworkReady(noDigit2, 'C2')).toBe(false)
    // 既定 text (省略時) は文字を要求しない: letters が全点 null
    // でも数字 + colon + dot が揃えば true (ResultInfoDisplay /
    // NixieScoreDisplay の既定判定の意味論を変えない)。
    expect(NixieGlyphRow.artworkReady(allLettersNull)).toBe(true)
    expect(NixieGlyphRow.artworkReady(noLettersField)).toBe(true)
    // colon / dot の既存条項 (N228-NX-03) は不変。
    const noColon: NixieTextureSet = { ...full, colon: null }
    expect(NixieGlyphRow.artworkReady(noColon)).toBe(false)
    const noDot: NixieTextureSet = { ...full, dot: null }
    expect(NixieGlyphRow.artworkReady(noDot)).toBe(false)
  })

  it('N330-NXD-05: 小文字 "chain" は字形が無く、スプライトは不可視でスロット幅だけ残る', () => {
    const row = new NixieGlyphRow(letterTextures())
    row.setText('chain', 30)
    const all = row.container.children as Sprite[]
    expect(all).toHaveLength(5)
    expect(all.every(s => !s.visible)).toBe(true)
    const upperRow = new NixieGlyphRow(letterTextures())
    upperRow.setText('CHAIN', 30)
    expect(row.width).toBeCloseTo(upperRow.width, 10)
  })
})

/**
 * 右アンカー行同士のフィラメントコアの不変条件 (Issue #258、Issue #266)。
 *
 * 個別行の絶対位置のピンは NXD-13/14/16/21 と M176-NXD-07 が担う。
 * ここでは「行をまたいだ関係」そのものを固定する。
 *
 * - スコア行 (基準行) は Issue #258 のまま: フィラメントコアの右端が
 *   ユニットの右マージン線 (layout.width − padX = unitWidth − padX、
 *   fitScale は既定 1) に一致する。
 * - 小さい右アンカー行 (full の時間行、score の手数行) は、大きさの
 *   違う行については Issue #266 が #258 の右端揃えを置き換える:
 *   コア右端はマージン線 − 中心揃えの左ずらし
 *   (`nixieFilamentCoreCentreAlignmentShiftPx(基準行の高さ, 自行の高さ)`)
 *   の位置に来て、代わりに右端桁のコア中心がスコア行と一致する。
 *
 * コア右端は
 *   row.container.x + row.width
 *     − nixieFilamentCoreRightCompensationPx(text, glyphHeight)
 * で計算する (スロット右端から末尾グリフの内側余白を差し引いた位置)。
 * コア中心はコア右端 − コア幅/2
 * (コア幅 = 高さ × NIXIE_GLYPH_ASPECT ×
 * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO)。
 * どれか 1 行でも補正・ずらしを落とす / 誤ると、その行のコアだけが
 * ずれて等号が崩れる。
 */
describe('NixieScoreDisplay 右アンカー行のコア中心不変条件 (Issue #266、#258 を置き換え)', () => {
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

  /** フィラメントコアの右端 [px] (ユニット左上原点)。 */
  function coreRightEnd(
    row: GlyphRowInternals,
    text: string,
    glyphHeightPx: number
  ): number {
    return (
      row.container.x +
      row.width -
      nixieFilamentCoreRightCompensationPx(text, glyphHeightPx)
    )
  }

  /** フィラメントコアの中心 [px] (ユニット左上原点、Issue #266)。 */
  function coreCentre(
    row: GlyphRowInternals,
    text: string,
    glyphHeightPx: number
  ): number {
    return (
      coreRightEnd(row, text, glyphHeightPx) -
      (glyphHeightPx *
        NIXIE_GLYPH_ASPECT *
        NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
        2
    )
  }

  /**
   * 手数行の実効グリフ高さ [px]。行幅はグリフ高さに比例する
   * (nixieMovesRowWidthPx は高さの一次式) ため、実測の行幅から
   * フィット後の高さを逆算する (フィット縮小が掛かっても正しい)。
   */
  function effectiveMovesGlyphHeight(
    row: GlyphRowInternals,
    text: string
  ): number {
    return row.width / nixieMovesRowWidthPx(text, 1)
  }

  it('N266-NXD-01: full (scale 1) ではスコア行のコア右端が右マージン線上にあり、時間行は中心揃えで右端桁の中心がスコア行と一致する (時間文字列の幅がスコア行と異なる場合)', () => {
    // 旧 N258-NXD-01 (Issue #266 で右端一致から中心一致へ変更)。
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(120)
    d.setElapsedMs(6_683)
    expect(d.getScoreString()).toBe('000120')
    expect(d.getTimeString()).toBe('0:06.683')
    const { layout, scoreRow, timeRow } = artworkInternals(d)
    // 前提: 2 行は幅もグリフ高さも違う (同じ形同士の自明な一致ではない)。
    expect(scoreRow!.width).not.toBeCloseTo(timeRow!.width, 5)
    expect(layout.scoreRow!.height).not.toBe(layout.smallRow.height)

    const margin = d.unitWidth - layout.padX
    const shift = nixieFilamentCoreCentreAlignmentShiftPx(40, 22)
    expect(shift).toBeCloseTo(2.75, 10)
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCore = coreRightEnd(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    // スコア行は #258 の右端ルールのままマージン線上。
    expect(scoreCore).toBeCloseTo(margin, 10)
    // 時間行のコア右端はマージン線 − ずらし (2.75px) の位置で、
    // スコア行のコア右端とは一致しない。
    expect(timeCore).toBeCloseTo(margin - shift, 10)
    expect(scoreCore).not.toBeCloseTo(timeCore, 5)
    // 代わりに右端桁のコア中心が一致する: 中心はマージン線 −
    // コア幅(40)/2 = マージン線 − 6.1111… の位置。
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCentre = coreCentre(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(timeCentre).toBeCloseTo(scoreCentre, 10)
    expect(scoreCentre).toBeCloseTo(
      margin -
        (40 * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) / 2,
      10
    )
  })

  it('N266-NXD-02: full (scale 1) で経過時間が 10 分以上 (文字列がさらに長く) になっても、時間行の右端桁の中心はスコア行と一致する', () => {
    // 旧 N258-NXD-02 (Issue #266 で右端一致から中心一致へ変更)。
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(120)
    d.setElapsedMs(612_345)
    expect(d.getTimeString()).toBe('10:12.345')
    const { layout, scoreRow, timeRow } = artworkInternals(d)
    expect(timeRow!.width).toBeGreaterThan(
      nixieRowWidthPx(7, layout.smallRow.height)
    )

    const margin = d.unitWidth - layout.padX
    const shift = nixieFilamentCoreCentreAlignmentShiftPx(40, 22)
    expect(shift).toBeCloseTo(2.75, 10)
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCore = coreRightEnd(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(scoreCore).toBeCloseTo(margin, 10)
    expect(timeCore).toBeCloseTo(margin - shift, 10)
    expect(scoreCore).not.toBeCloseTo(timeCore, 5)
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCentre = coreCentre(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(timeCentre).toBeCloseTo(scoreCentre, 10)
    expect(scoreCentre).toBeCloseTo(
      margin -
        (40 * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) / 2,
      10
    )
  })

  it('N266-NXD-03: full (scale 1) でスコアが 7 桁 (1,000,000 以上) へ伸びてもスコア行のコア右端は右マージン線上のままで、時間行の中心はスコア行と一致する (ずらしは高さだけに依存する)', () => {
    // 旧 N258-NXD-03 (Issue #266 で右端一致から中心一致へ変更)。
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(1_234_567)
    d.setElapsedMs(6_683)
    expect(d.getScoreString()).toBe('1234567')
    expect(d.getScoreString().length).toBe(7)
    const { layout, scoreRow, timeRow } = artworkInternals(d)

    const margin = d.unitWidth - layout.padX
    // スコアが 7 桁へ伸びてもずらしは 2.75px のまま (高さだけに依存)。
    const shift = nixieFilamentCoreCentreAlignmentShiftPx(40, 22)
    expect(shift).toBeCloseTo(2.75, 10)
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCore = coreRightEnd(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(scoreCore).toBeCloseTo(margin, 10)
    expect(timeCore).toBeCloseTo(margin - shift, 10)
    expect(scoreCore).not.toBeCloseTo(timeCore, 5)
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCentre = coreCentre(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(timeCentre).toBeCloseTo(scoreCentre, 10)
    expect(scoreCentre).toBeCloseTo(
      margin -
        (40 * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) / 2,
      10
    )
  })

  it('N266-NXD-04: score (scale 0.62) ではスコア行のコア右端が右マージン線上にあり、手数行は中心揃えで右端桁の中心がスコア行と一致する', () => {
    // 旧 N258-NXD-04 (Issue #266 で右端一致から中心一致へ変更)。
    const d = make({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    d.setScore(120)
    d.setMoves(7)
    expect(d.getScoreString()).toBe('000120')
    expect(d.getMovesString()).toBe('007')
    const { layout, scoreRow, movesRow } = artworkInternals(d)
    // 前提: 2 行は幅もグリフ高さも違う。
    expect(scoreRow!.width).not.toBeCloseTo(movesRow!.width, 5)
    const movesHeight = effectiveMovesGlyphHeight(movesRow!, d.getMovesString())
    expect(movesHeight).toBeCloseTo(layout.movesRow!.height, 10)
    expect(movesHeight).not.toBeCloseTo(layout.scoreRow!.height, 5)

    const margin = d.unitWidth - layout.padX
    // ずらしは shift(24.8, 13.64) = 1.705px。
    const shift = nixieFilamentCoreCentreAlignmentShiftPx(
      layout.scoreRow!.height,
      movesHeight
    )
    expect(shift).toBeCloseTo(1.705, 10)
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCore = coreRightEnd(movesRow!, d.getMovesString(), movesHeight)
    // スコア行は #258 の右端ルールのままマージン線上。
    expect(scoreCore).toBeCloseTo(margin, 10)
    // 手数行のコア右端はマージン線 − ずらし (1.705px) の位置で、
    // スコア行のコア右端とは一致しない。
    expect(movesCore).toBeCloseTo(margin - shift, 10)
    expect(scoreCore).not.toBeCloseTo(movesCore, 5)
    // 代わりに右端桁のコア中心が一致する: 中心はマージン線 −
    // コア幅(24.8)/2 = マージン線 − 3.7889… の位置。
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCentre = coreCentre(movesRow!, d.getMovesString(), movesHeight)
    expect(movesCentre).toBeCloseTo(scoreCentre, 10)
    expect(scoreCentre).toBeCloseTo(
      margin -
        (layout.scoreRow!.height *
          NIXIE_GLYPH_ASPECT *
          NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
          2,
      10
    )

    // 上限形 (07/10、末尾は数字) でも同じ中心揃えが成り立つ。
    d.setMoves(7, 10)
    expect(d.getMovesString()).toBe('07/10')
    const rows2 = artworkInternals(d)
    const movesHeight2 = effectiveMovesGlyphHeight(
      rows2.movesRow!,
      d.getMovesString()
    )
    const movesCore2 = coreRightEnd(
      rows2.movesRow!,
      d.getMovesString(),
      movesHeight2
    )
    const scoreCore2 = coreRightEnd(
      rows2.scoreRow!,
      d.getScoreString(),
      rows2.layout.scoreRow!.height
    )
    expect(scoreCore2).toBeCloseTo(d.unitWidth - rows2.layout.padX, 10)
    expect(movesCore2).toBeCloseTo(d.unitWidth - rows2.layout.padX - shift, 10)
    expect(scoreCore2).not.toBeCloseTo(movesCore2, 5)
    const scoreCentre2 = coreCentre(
      rows2.scoreRow!,
      d.getScoreString(),
      rows2.layout.scoreRow!.height
    )
    const movesCentre2 = coreCentre(
      rows2.movesRow!,
      d.getMovesString(),
      movesHeight2
    )
    expect(movesCentre2).toBeCloseTo(scoreCentre2, 10)
  })

  it('N266-NXD-05: score (scale 0.62) で手数行がフィット縮小 (fit < 1) しても、補正と中心揃えのずらしはフィット後の高さで計算され、右端桁の中心が一致する', () => {
    // 旧 N258-NXD-05 (Issue #266 で右端一致から中心一致へ変更)。
    const d = make({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    d.setScore(120)
    // フィットを強制するための合成ケース: score モードの手数行の
    // 利用可能幅はユニット内容幅 (≈109px) しかなく、通常の手数
    // 文字列は等倍で収まるため、13 桁の手数で自然幅を上回らせる。
    d.setMoves(9_999_999_999_999)
    expect(d.getMovesString()).toBe('9999999999999')
    const { layout, scoreRow, movesRow } = artworkInternals(d)

    // 前提: 手数行の実効グリフ高さは設計値より厳密に小さい
    // (= フィット縮小が実際に掛かっている)。
    const movesHeight = effectiveMovesGlyphHeight(movesRow!, d.getMovesString())
    expect(movesHeight).toBeLessThan(layout.movesRow!.height)

    const margin = d.unitWidth - layout.padX
    // ずらしはフィット後の高さで計算される: フィットで手数行が
    // 小さくなるぶん、等倍時の 1.705px より大きい (≈2.057px)。
    const shiftFit = nixieFilamentCoreCentreAlignmentShiftPx(
      layout.scoreRow!.height,
      movesHeight
    )
    expect(shiftFit).toBeGreaterThan(1.705)
    expect(shiftFit).toBeCloseTo(2.057, 3)
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCore = coreRightEnd(movesRow!, d.getMovesString(), movesHeight)
    expect(scoreCore).toBeCloseTo(margin, 10)
    expect(movesCore).toBeCloseTo(margin - shiftFit, 10)
    expect(scoreCore).not.toBeCloseTo(movesCore, 5)
    // 右端桁のコア中心はフィット後でも一致する。
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCentre = coreCentre(movesRow!, d.getMovesString(), movesHeight)
    expect(movesCentre).toBeCloseTo(scoreCentre, 10)
    expect(scoreCentre).toBeCloseTo(
      margin -
        (layout.scoreRow!.height *
          NIXIE_GLYPH_ASPECT *
          NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
          2,
      10
    )
  })

  it('N266-NXD-06: full (scale 1) で両行とも右端桁が 0 のとき、右端桁 0 の中心同士が一致する (ユーザーの基準そのもの、Issue #266)', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(120)
    d.setElapsedMs(60_000)
    expect(d.getScoreString()).toBe('000120')
    expect(d.getTimeString()).toBe('1:00.000')
    // 前提: 両行とも右端桁は '0' で、グリフ高さは違う (40 ≠ 22)。
    expect(d.getScoreString().endsWith('0')).toBe(true)
    expect(d.getTimeString().endsWith('0')).toBe(true)
    const { layout, scoreRow, timeRow } = artworkInternals(d)
    expect(layout.scoreRow!.height).toBe(40)
    expect(layout.smallRow.height).toBe(22)
    expect(layout.scoreRow!.height).not.toBe(layout.smallRow.height)

    const margin = d.unitWidth - layout.padX
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCentre = coreCentre(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    // 右端桁 0 の中心同士が一致する (Δ = 0)。
    expect(timeCentre).toBeCloseTo(scoreCentre, 10)
    // スコア行の中心はマージン線 − コア幅(40)/2 の位置。
    expect(scoreCentre).toBeCloseTo(
      margin -
        (40 * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) / 2,
      10
    )
    // コア右端同士は中心揃えのずらし (2.75px) だけ離れている。
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const timeCore = coreRightEnd(
      timeRow!,
      d.getTimeString(),
      layout.smallRow.height
    )
    expect(timeCore).toBeCloseTo(scoreCore - 2.75, 10)
  })

  it('N266-NXD-07: score (scale 0.62) で両行とも右端桁が 0 のとき、右端桁 0 の中心同士が一致する (ユーザーの基準そのもの、Issue #266)', () => {
    const d = make({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    d.setScore(120)
    d.setMoves(10)
    expect(d.getScoreString()).toBe('000120')
    expect(d.getMovesString()).toBe('010')
    // 前提: 両行とも右端桁は '0' で、グリフ高さは違う (24.8 ≠ 13.64)。
    expect(d.getScoreString().endsWith('0')).toBe(true)
    expect(d.getMovesString().endsWith('0')).toBe(true)
    const { layout, scoreRow, movesRow } = artworkInternals(d)
    const movesHeight = effectiveMovesGlyphHeight(movesRow!, d.getMovesString())
    expect(movesHeight).toBeCloseTo(13.64, 10)
    expect(layout.scoreRow!.height).toBeCloseTo(24.8, 10)
    expect(movesHeight).not.toBeCloseTo(layout.scoreRow!.height, 5)

    const margin = d.unitWidth - layout.padX
    const scoreCentre = coreCentre(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCentre = coreCentre(movesRow!, d.getMovesString(), movesHeight)
    // 右端桁 0 の中心同士が一致する (Δ = 0)。
    expect(movesCentre).toBeCloseTo(scoreCentre, 10)
    // スコア行の中心はマージン線 − コア幅(24.8)/2 (= マージン線 − 3.7889…)。
    expect(scoreCentre).toBeCloseTo(
      margin -
        (layout.scoreRow!.height *
          NIXIE_GLYPH_ASPECT *
          NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
          2,
      10
    )
    // コア右端同士は中心揃えのずらし (1.705px) だけ離れている。
    const scoreCore = coreRightEnd(
      scoreRow!,
      d.getScoreString(),
      layout.scoreRow!.height
    )
    const movesCore = coreRightEnd(movesRow!, d.getMovesString(), movesHeight)
    expect(movesCore).toBeCloseTo(scoreCore - 1.705, 10)
  })

  it('N317-NXD-01: ライブ配置式で置いた表示器のスコア行の芯右端 (ビュー座標) は landscape でビュー右端 − 8px、portrait では上限 0.85 で − 6.8px (Issue #317 受入条件 + 追加指示の直接測定)', () => {
    // GameScene.layoutScoreDisplay と同じ式 (上限の受け渡し込み) で
    // artwork 表示器を配置し、GlyphRow の実配置から測った芯右端を
    // ビュー座標へ合成する。芯右端距離は padX × 実効スケール:
    // landscape は等倍で 8px、portrait は上限 0.85 で 6.8px。時間行は
    // #266 の中心揃えぶん内側 (10.75px × 実効スケール)。
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.setScore(120)
    d.setElapsedMs(6_683)
    const { layout, scoreRow, timeRow } = artworkInternals(d)
    for (const mode of ['landscape', 'portrait'] as const) {
      const view = singleLayout(mode, 240, 480)
      const pos = scoreDisplayAnchor(view.viewW, view.boardX, view.boardY)
      const maxScale = singleNixieScaleMaxForMode(mode)
      d.fitToBandHeight(view.boardY - SCORE_TOP_PX, maxScale)
      const eff = maxScale
      expect(d.unitWidth).toBeCloseTo(layout.width * eff, 10)
      d.x = pos.x - d.unitWidth
      d.y = pos.y
      // GlyphRow のローカル座標は表示器の scale (eff) で描画されるため
      // ビュー座標への合成では eff 倍する。
      const scoreCoreView =
        view.boardX +
        d.x +
        coreRightEnd(scoreRow!, d.getScoreString(), layout.scoreRow!.height) *
          eff
      expect(scoreCoreView).toBeCloseTo(view.viewW - 8 * eff, 10)
      expect(view.viewW - scoreCoreView).toBeCloseTo(8 * eff, 10)
      expect(view.viewW - scoreCoreView).toBeCloseTo(
        mode === 'portrait' ? 6.8 : 8,
        10
      )
      const timeCoreView =
        view.boardX +
        d.x +
        coreRightEnd(timeRow!, d.getTimeString(), layout.smallRow.height) * eff
      expect(view.viewW - timeCoreView).toBeCloseTo(10.75 * eff, 10)
      expect(view.viewW - timeCoreView).toBeCloseTo(
        mode === 'portrait' ? 9.1375 : 10.75,
        10
      )
    }
  })

  it('N317R-S-03: fitToBandHeight の上限適用 — 帯が十分広くても実効スケールは 0.85 を超えず、unitWidth = 205.7227 / unitHeight = 79.9', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    // portrait 実帯 (185.796) でも広帯 (10000) でも上限が効く。
    for (const band of [185.796, 10000]) {
      d.fitToBandHeight(band, singleNixieScaleMaxForMode('portrait'))
      expect(d.scale.x).toBe(0.85)
      expect(d.unitWidth).toBeCloseTo(205.7227, 4)
      expect(d.unitHeight).toBeCloseTo(79.9, 10)
    }
  })

  it('N317R-S-04: 帯が狭ければ帯フィット優先 — 帯 47 では上限より小さい 0.5、帯 79.9 ちょうどでは 0.85 (= min(帯フィット, 上限) の順序)', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    d.fitToBandHeight(47, 0.85)
    expect(d.scale.x).toBe(0.5)
    d.fitToBandHeight(79.9, 0.85)
    expect(d.scale.x).toBe(0.85)
  })

  it('N317R-S-05: 横長では上限 1 — landscape 実帯・広帯とも実効スケール 1 で、上限引数を省略した従来形の呼び出しも同一', () => {
    const d = make({ mode: 'full', scale: 1, textures: artworkTextures() })
    for (const band of [95.796, 10000]) {
      d.fitToBandHeight(band, singleNixieScaleMaxForMode('landscape'))
      expect(d.scale.x).toBe(1)
      expect(d.unitWidth).toBeCloseTo(242.0267, 4)
      expect(d.unitHeight).toBeCloseTo(94, 10)
    }
    // 従来形 (第 2 引数省略 = 上限なし扱いではなく既定上限 1) でも
    // 横長相当の結果は同一。
    d.fitToBandHeight(10000)
    expect(d.scale.x).toBe(1)
    expect(d.unitHeight).toBeCloseTo(94, 10)
  })
})

describe('NixieScoreDisplay setRenderScale (Issue #314)', () => {
  let displays: NixieScoreDisplay[] = []

  afterEach(() => {
    for (const d of displays) d.destroy({ children: true })
    displays = []
    vi.restoreAllMocks()
  })

  function makeScore(): NixieScoreDisplay {
    const d = new NixieScoreDisplay({ mode: 'score', scale: 0.62 })
    displays.push(d)
    return d
  }

  function makeTime(): NixieScoreDisplay {
    const d = new NixieScoreDisplay({ mode: 'time', scale: 0.8 })
    displays.push(d)
    return d
  }

  it('NX314-N-01: 生成直後は等倍で、実効寸法は構築時スケールの寸法そのもの', () => {
    const score = makeScore()
    expect(score.scale.x).toBe(1)
    expect(score.scale.y).toBe(1)
    expect(score.unitWidth).toBeCloseTo(119.04, 10)
    expect(score.unitHeight).toBeCloseTo(58.28, 10)
    const time = makeTime()
    expect(time.scale.x).toBe(1)
    expect(time.scale.y).toBe(1)
    expect(time.unitWidth).toBeCloseTo(103.38133333333333, 10)
    expect(time.unitHeight).toBeCloseTo(20.8, 10)
  })

  it('NX314-N-02: setRenderScale(1) は等倍のまま (繰り返しても同じ)', () => {
    const score = makeScore()
    score.setRenderScale(1)
    expect(score.scale.x).toBe(1)
    expect(score.scale.y).toBe(1)
    expect(score.unitWidth).toBeCloseTo(119.04, 10)
    expect(score.unitHeight).toBeCloseTo(58.28, 10)
    score.setRenderScale(1)
    expect(score.scale.x).toBe(1)
    expect(score.scale.y).toBe(1)
    expect(score.unitWidth).toBeCloseTo(119.04, 10)
    expect(score.unitHeight).toBeCloseTo(58.28, 10)
  })

  it('NX314-N-03: スコア表示へ 1/0.62 を掛けると scale 1 相当の寸法になる', () => {
    const score = makeScore()
    score.setRenderScale(1 / 0.62)
    expect(score.scale.x).toBeCloseTo(1.612903, 6)
    expect(score.scale.y).toBeCloseTo(1.612903, 6)
    expect(score.unitWidth).toBeCloseTo(192.0, 10)
    expect(score.unitHeight).toBeCloseTo(94.0, 10)
  })

  it('NX314-N-04: 経過時間表示へ 1.25 を掛けると scale 1 相当の寸法になる', () => {
    const time = makeTime()
    time.setRenderScale(1.25)
    expect(time.unitWidth).toBeCloseTo(129.22666666666666, 10)
    expect(time.unitHeight).toBeCloseTo(26.0, 10)
  })

  it('NX314-N-05: 中間倍率 ((0.496/0.6)/0.62) では寸法も比例する', () => {
    const score = makeScore()
    score.setRenderScale(0.496 / 0.6 / 0.62)
    expect(score.scale.x).toBeCloseTo(1.333333, 6)
    expect(score.unitWidth).toBeCloseTo(158.72, 10)
    expect(score.unitHeight).toBeCloseTo(77.7067, 4)
  })

  it('NX314-N-06: 拡大後に setRenderScale(1) で基準寸法と scale ちょうど 1 へ戻る', () => {
    const score = makeScore()
    score.setRenderScale(1 / 0.62)
    score.setRenderScale(1)
    expect(score.scale.x).toBe(1)
    expect(score.scale.y).toBe(1)
    expect(score.unitWidth).toBeCloseTo(119.04, 10)
    expect(score.unitHeight).toBeCloseTo(58.28, 10)
  })

  it('NX314-N-07: 繰り返し呼んでも累積せず、最後の倍率がそのまま効く (絶対設定)', () => {
    const score = makeScore()
    score.setRenderScale(1.25)
    score.setRenderScale(1.25)
    expect(score.scale.x).toBeCloseTo(1.25, 10)
    expect(score.scale.x).not.toBeCloseTo(1.5625, 10)
    score.setRenderScale(1.612903)
    expect(score.unitWidth).toBeCloseTo(192.0, 4)
    expect(score.unitHeight).toBeCloseTo(94.0, 4)
  })

  it('NX314-N-08: 退化した倍率 (0 / 負 / 非有限) は等倍として扱われる', () => {
    const score = makeScore()
    for (const factor of [0, -1.5, NaN, Infinity, -Infinity]) {
      score.setRenderScale(1.612903)
      score.setRenderScale(factor)
      expect(score.scale.x).toBe(1)
      expect(score.scale.y).toBe(1)
      expect(score.unitWidth).toBeCloseTo(119.04, 10)
      expect(score.unitHeight).toBeCloseTo(58.28, 10)
    }
  })

  it('NX314-N-09: 1 未満の倍率もそのまま効く (この層ではクランプしない)', () => {
    const score = makeScore()
    score.setRenderScale(0.5)
    expect(score.unitWidth).toBeCloseTo(59.52, 10)
    expect(score.unitHeight).toBeCloseTo(29.14, 10)
  })

  it('NX314-N-10: 倍率変更はスコア文字列・表示位置・内部レイアウト寸法を変えない', () => {
    const score = makeScore()
    score.setScore(1230)
    score.x = 12
    score.y = 34
    score.setRenderScale(1.612903)
    expect(score.getScoreString()).toBe('001230')
    expect(score.x).toBe(12)
    expect(score.y).toBe(34)
    expect(artworkInternals(score).layout.width).toBeCloseTo(119.04, 10)

    // アートワーク表示でも同じ (内部レイアウトは構築時のまま、実効寸法だけが倍率に従う)。
    const art = new NixieScoreDisplay({
      mode: 'score',
      scale: 0.62,
      textures: artworkTextures(),
    })
    displays.push(art)
    art.setScore(1230)
    art.setRenderScale(1.612903)
    expect(art.getScoreString()).toBe('001230')
    expect(artworkInternals(art).layout.width).toBeCloseTo(119.04, 10)
    expect(art.unitWidth).toBeCloseTo(192.0, 4)
    expect(art.unitHeight).toBeCloseTo(94.0, 4)
  })

  it('NX314-N-11: setRenderScale と fitToBandHeight は同じ倍率フィールドを共有し、後の呼び出しが勝つ', () => {
    // 本番経路は分離している (対戦: setRenderScale のみ / シングル:
    // fitToBandHeight のみ)。ここでは共有フィールドであること自体を固定する。
    const full = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    displays.push(full)
    full.setRenderScale(2)
    expect(full.unitHeight).toBeCloseTo(188, 10)
    full.fitToBandHeight(10000)
    expect(full.unitHeight).toBeCloseTo(94, 10)
    expect(full.scale.x).toBe(1)
    expect(full.scale.y).toBe(1)
  })
})
