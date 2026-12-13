/**
 * ResultInfoDisplay のユニットテスト (Issue #228, デザイン N2)。
 *
 * 統合情報ブロック: TIME / SCORE / MOVES の 3 行 × プレイヤー数。
 * ラベルは英語固定、値は Nixie グリフ行 (テクスチャ未読込の jsdom では
 * テキストフォールバック)。"/" 複合表記 (旧 "3 手 / SCORE: 1200" 等) は
 * どの行にも現れない。
 */
import { describe, expect, it } from 'vitest'
import { Container, Text } from 'pixi.js'
import {
  RESULT_INFO_LABELS,
  ResultInfoDisplay,
  resultInfoRowStrings,
  type ResultInfoEntry,
} from './ResultInfoDisplay'
import {
  RESULT_INFO_BLOCK_WIDTH_PX,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  RESULT_INFO_LABEL_LEFT_OFFSET_PX,
  resultInfoLayout,
  resultLayout,
} from './layout'
import {
  NIXIE_DOT_GLYPH_WIDTH_RATIO,
  NIXIE_GLYPH_ASPECT,
  NIXIE_GLYPH_GAP_RATIO,
  formatElapsedMs,
  formatMovesDigits,
  formatScoreDigits,
  nixieFilamentCoreRightCompensationPx,
} from '../game/scoreDisplay'

const layout = resultLayout('landscape')

interface PlacedShape {
  obj: Container | Text
  player: number
  row: number
  kind: string
}
const placedOf = (d: ResultInfoDisplay): PlacedShape[] =>
  (d as unknown as { placed: PlacedShape[] }).placed

function labelTexts(d: ResultInfoDisplay): string[] {
  return placedOf(d)
    .filter(p => p.kind === 'label')
    .map(p => (p.obj as Text).text)
}

describe('resultInfoRowStrings (Issue #228)', () => {
  it('N228-I-01: 値の整形は TIME=ドット区切り時刻 / SCORE=6 桁 0 埋め (超過は伸びる) / MOVES=3 桁 0 埋め (上限なし)', () => {
    expect(resultInfoRowStrings({ elapsedMs: 61001 })).toEqual([
      '1:01.001',
      '',
      '',
    ])
    expect(resultInfoRowStrings({ score: 1200 })).toEqual(['', '001200', ''])
    expect(resultInfoRowStrings({ score: 1234567 })).toEqual([
      '',
      '1234567',
      '',
    ])
    expect(resultInfoRowStrings({ moves: 7 })).toEqual(['', '', '007'])
    expect(resultInfoRowStrings({ moves: 1234 })).toEqual(['', '', '1234'])
    expect(
      resultInfoRowStrings({ elapsedMs: 5000, score: 0, moves: 0 })
    ).toEqual(['0:05.000', '000000', '000'])
  })

  it('N228-I-11: 境界値もライブ表示と同一整形 (Issue #236: TIME は時へ繰り上げず、SCORE / MOVES は超過で伸びる)', () => {
    expect(
      resultInfoRowStrings({ elapsedMs: 3661001, score: 1000000, moves: 1000 })
    ).toEqual(['61:01.001', '1000000', '1000'])
    expect(resultInfoRowStrings({ elapsedMs: 0 })).toEqual(['0:00.000', '', ''])
    expect(resultInfoRowStrings({ elapsedMs: 599999 })).toEqual([
      '9:59.999',
      '',
      '',
    ])
    // ライブ表示器と同一の共有関数 (scoreDisplay.formatElapsedMs 等) の
    // 出力と一致すること — 表示箇所ごとの別整形に戻らないための固定。
    expect(resultInfoRowStrings({ elapsedMs: 3661001 })[0]).toBe(
      formatElapsedMs(3661001)
    )
    expect(resultInfoRowStrings({ score: 1000000 })[1]).toBe(
      formatScoreDigits(1000000)
    )
    expect(resultInfoRowStrings({ moves: 1000 })[2]).toBe(
      formatMovesDigits(1000)
    )
  })

  it('N228-I-02: null / undefined の項目は空文字になり、行は常に 3 要素', () => {
    expect(resultInfoRowStrings({})).toEqual(['', '', ''])
    expect(
      resultInfoRowStrings({ elapsedMs: null, score: null, moves: null })
    ).toEqual(['', '', ''])
    expect(resultInfoRowStrings({ elapsedMs: undefined, score: 5 })).toEqual([
      '',
      '000005',
      '',
    ])
  })

  it('N228-I-03: どの項目の組合せでも行文字列に "/" は現れない (旧複合表記の禁止)', () => {
    const entries: ResultInfoEntry[] = [
      {},
      { elapsedMs: 61001 },
      { score: 1200 },
      { moves: 7 },
      { elapsedMs: 61001, score: 1200, moves: 7 },
      { elapsedMs: 3723004, score: 999999, moves: 999 },
    ]
    for (const entry of entries) {
      for (const value of resultInfoRowStrings(entry)) {
        expect(value).not.toContain('/')
      }
    }
  })
})

describe('ResultInfoDisplay (フォールバック経路, Issue #228)', () => {
  it('N228-I-04: ラベルは [TIME, SCORE, MOVES] の順で英語固定 (RESULT_INFO_LABELS と一致)', () => {
    expect([...RESULT_INFO_LABELS]).toEqual(['TIME', 'SCORE', 'MOVES'])
    const d = new ResultInfoDisplay([{ score: 1 }], layout)
    expect(labelTexts(d)).toEqual(['TIME', 'SCORE', 'MOVES'])
    d.destroy()
  })

  it('N228-I-05: jsdom (テクスチャ未読込) では renderMode は fallback で、値テキストは右寄せアンカー', () => {
    const d = new ResultInfoDisplay(
      [{ elapsedMs: 61001, score: 1200, moves: 7 }],
      layout
    )
    expect(d.renderMode).toBe('fallback')
    const digits = placedOf(d).filter(p => p.kind === 'fallbackDigits')
    expect(digits.map(p => (p.obj as Text).text)).toEqual([
      '1:01.001',
      '001200',
      '007',
    ])
    for (const p of digits) {
      expect((p.obj as Text).anchor.x).toBe(1)
      expect((p.obj as Text).anchor.y).toBe(0.5)
    }
    d.destroy()
  })

  it('N228-I-06: シングルではプレイヤーヘッダは不可視、対戦では P1 / P2 が可視で、ブロックは左右対称 (中心 ±172、右端は数字インク基準のクリアランス上限 +332)', () => {
    const single = new ResultInfoDisplay([{ score: 1 }], layout)
    const singleHeader = placedOf(single).find(p => p.kind === 'header')
    expect(singleHeader?.obj.visible).toBe(false)
    single.destroy()

    const versus = new ResultInfoDisplay(
      [
        { elapsedMs: 5000, score: 100, moves: 3 },
        { elapsedMs: 7000, score: 200, moves: 5 },
      ],
      layout
    )
    const headers = placedOf(versus).filter(p => p.kind === 'header')
    expect(headers.map(p => (p.obj as Text).text)).toEqual(['P1', 'P2'])
    for (const h of headers) expect(h.obj.visible).toBe(true)
    // 対称性: resultInfoLayout のブロック中心は -172 / +172 で、
    // ラベルの x も中心対称になる。右端 (= 中心 + 幅/2)
    // は数字インク基準のクリアランス上限
    // (RESULT_INFO_VERSUS_MAX_RIGHT_X_PX = +332) に一致する
    // (ブロック端ではなく末尾数字のフィラメントインク端で
    // 「度」インク開始 +327 と約 3.7px の間隔を保つ上限。
    // Issue #245 のグリフ拡大で中心・右端とも旧値 ±169 / +329 から
    // 3px 外側へ移った)。
    // Issue #248: ラベルはブロック左端そのものではなく、ラベル =
    // ブロック左端 − RESULT_INFO_LABEL_LEFT_OFFSET_PX (12) という
    // 新しい導出になったため、ラベル左端は P1 −344 / P2 0 になる
    // (ブロック幅 320・中心 ±172・右端 +332 は不変)。
    const blocks = resultInfoLayout(layout, 2)
    expect(blocks.map(b => b.centerX)).toEqual([-172, 172])
    expect(blocks[1].centerX + 320 / 2).toBe(332)
    const labels = placedOf(versus).filter(p => p.kind === 'label')
    const p1LabelX = labels.filter(p => p.player === 0).map(p => p.obj.x)
    const p2LabelX = labels.filter(p => p.player === 1).map(p => p.obj.x)
    expect(p1LabelX).toEqual([-344, -344, -344])
    expect(p2LabelX).toEqual([0, 0, 0])
    // 鏡像対称: P2 のラベル x = -(P1 のラベル x) - ブロック幅 320
    // - 2 × ずらし量 12 (ずらしは両ブロックとも左方向に効く:
    // P1 には外向き、P2 には中央向き。鏡像式には両ブロック分の
    // ずらしが入る。Issue #248)。
    expect(p2LabelX).toEqual(
      p1LabelX.map(
        x =>
          -x - RESULT_INFO_BLOCK_WIDTH_PX - 2 * RESULT_INFO_LABEL_LEFT_OFFSET_PX
      )
    )
    // 両プレイヤーとも同じ 3 行構造 (行中心 Y が一致)。
    expect(blocks[0].rowCenterYs).toEqual(blocks[1].rowCenterYs)
    // データ行の実配置 y はシングルと完全に同一で、ヘッダは TIME 行の
    // 上に置かれる (Issue #228 レビュー修正)。
    const singleLabels = placedOf(single).filter(p => p.kind === 'label')
    const versusLabels = placedOf(versus).filter(p => p.kind === 'label')
    expect(versusLabels.filter(p => p.player === 0).map(p => p.obj.y)).toEqual(
      singleLabels.map(p => p.obj.y)
    )
    expect(versusLabels.filter(p => p.player === 1).map(p => p.obj.y)).toEqual(
      singleLabels.map(p => p.obj.y)
    )
    for (const h of headers) {
      expect(h.obj.y).toBeLessThan(singleLabels[0].obj.y)
    }
    expect(versus.getRowStrings()).toEqual([
      ['0:05.000', '000100', '003'],
      ['0:07.000', '000200', '005'],
    ])
    versus.destroy()
  })

  it('N248-I-01: ラベル列はシングルでもブロック左端 − 12、対戦ヘッダも同じずらしを受け、数字 (fallbackDigits) の x は従来通りブロック右端 (Issue #248)', () => {
    expect(RESULT_INFO_LABEL_LEFT_OFFSET_PX).toBe(12)
    // シングル: ブロック中心 0 なので左端 −160、ラベル = 左端 − 12。
    const single = new ResultInfoDisplay([{ score: 1 }], layout)
    const singleBlocks = resultInfoLayout(layout, 1)
    expect(singleBlocks.map(b => b.centerX)).toEqual([0])
    const singleLabels = placedOf(single).filter(p => p.kind === 'label')
    expect(singleLabels.map(p => p.obj.x)).toEqual([-172, -172, -172])
    // 導出: ラベル = ブロック左端 (中心 − 幅/2) − ずらし量 (Issue #248)。
    const singleLabelExpected =
      singleBlocks[0].centerX -
      RESULT_INFO_BLOCK_WIDTH_PX / 2 -
      RESULT_INFO_LABEL_LEFT_OFFSET_PX
    expect(singleLabelExpected).toBe(-172)
    for (const p of singleLabels) expect(p.obj.x).toBe(singleLabelExpected)
    // 数字は動かない: フォールバック数字の x はブロック右端 (+160)。
    const singleDigits = placedOf(single).filter(
      p => p.kind === 'fallbackDigits'
    )
    expect(singleDigits.map(p => p.obj.x)).toEqual([160, 160, 160])
    single.destroy()

    const versus = new ResultInfoDisplay(
      [
        { elapsedMs: 5000, score: 100, moves: 3 },
        { elapsedMs: 7000, score: 200, moves: 5 },
      ],
      layout
    )
    // ヘッダ (P1 / P2) もラベルと同じ左端の列なので同じずらしを受ける:
    // ヘッダ x は各プレイヤーのラベル x と一致する (P1 −344 / P2 0)。
    const headers = placedOf(versus).filter(p => p.kind === 'header')
    expect(headers.map(p => p.obj.x)).toEqual([-344, 0])
    const versusLabels = placedOf(versus).filter(p => p.kind === 'label')
    for (const player of [0, 1]) {
      expect(headers[player].obj.x).toBe(
        versusLabels.find(p => p.player === player)?.obj.x
      )
    }
    // 数字は動かない: P1 の右端 −12 / P2 の右端 +332 のまま。
    const versusDigits = placedOf(versus).filter(
      p => p.kind === 'fallbackDigits'
    )
    expect(versusDigits.filter(p => p.player === 0).map(p => p.obj.x)).toEqual([
      -12, -12, -12,
    ])
    expect(versusDigits.filter(p => p.player === 1).map(p => p.obj.x)).toEqual([
      332, 332, 332,
    ])
    versus.destroy()
  })

  it('N228-I-07: update(delta) の明滅で getRowStrings() は変わらない', () => {
    const d = new ResultInfoDisplay(
      [{ elapsedMs: 61001, score: 1200, moves: 7 }],
      layout
    )
    const before = d.getRowStrings()
    d.update(16)
    d.update(1000)
    d.update(0)
    expect(d.getRowStrings()).toEqual(before)
    d.destroy()
  })

  it('N228-I-08: applyLayout の往復 (portrait → landscape) で行文字列とラベル順は不変', () => {
    const d = new ResultInfoDisplay([{ score: 42, moves: 1 }], layout)
    const before = d.getRowStrings()
    d.applyLayout(resultLayout('portrait'))
    d.applyLayout(resultLayout('landscape'))
    expect(d.getRowStrings()).toEqual(before)
    expect(labelTexts(d)).toEqual(['TIME', 'SCORE', 'MOVES'])
    d.destroy()
  })
})

describe('ResultInfoDisplay フィラメントコア右端の監査ピン (Issue #258)', () => {
  /**
   * グリフ行の理論幅 [px] (GlyphRow の幅計算と同じ規則を純粋に再現):
   * 通常グリフは高さ × NIXIE_GLYPH_ASPECT、'.' だけ細幅、間隔は
   * 高さ × NIXIE_GLYPH_GAP_RATIO。フォールバック経路では Text の
   * 実測幅が jsdom で取れないため、行幅はこちらで導出する。
   */
  function glyphRowWidthPx(text: string, glyphHeightPx: number): number {
    if (text.length <= 0) return 0
    const full = glyphHeightPx * NIXIE_GLYPH_ASPECT
    const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
    let width = 0
    for (const ch of text) {
      width += ch === '.' ? full * NIXIE_DOT_GLYPH_WIDTH_RATIO : full
    }
    return width + (text.length - 1) * gap
  }

  it('N258-RI-01: 全行 (TIME / SCORE / MOVES、対戦では両プレイヤー) のフィラメントコア右端はプレイヤーブロック内で同一 (グリフ高さ 48 で補正量も同一)', () => {
    // 監査結論のピン (Issue #258): リザルト情報ブロックは全行が同じ
    // グリフ高さ (RESULT_INFO_GLYPH_HEIGHT_PX = 48) で、表示文字列は
    // いずれも数字で終わるため、末尾グリフの内側余白 (= 補正量) も
    // 全行同一になる。よってスロット右端アンカーのままでもコア右端は
    // 揃っており、本ブロックは #258 の修正対象外 (意図的に不変)。
    expect(RESULT_INFO_GLYPH_HEIGHT_PX).toBe(48)
    const versus = new ResultInfoDisplay(
      [
        { elapsedMs: 61001, score: 1200, moves: 7 },
        { elapsedMs: 5000, score: 100, moves: 3 },
      ],
      layout
    )
    const blocks = resultInfoLayout(layout, 2)
    const strings = versus.getRowStrings()
    expect(strings).toEqual([
      ['1:01.001', '001200', '007'],
      ['0:05.000', '000100', '003'],
    ])
    const digits = placedOf(versus).filter(p => p.kind === 'fallbackDigits')
    expect(digits).toHaveLength(6)

    const coreByPlayer: number[][] = [[], []]
    for (const p of digits) {
      const text = strings[p.player][p.row]
      expect(text.length).toBeGreaterThan(0)
      const compensation = nixieFilamentCoreRightCompensationPx(
        text,
        RESULT_INFO_GLYPH_HEIGHT_PX
      )
      // 全行で補正量が同一であること自体が監査の前提 (同じ高さ 48、
      // 末尾は通常幅の数字グリフ)。
      expect(compensation).toBeCloseTo(
        nixieFilamentCoreRightCompensationPx(
          '0',
          RESULT_INFO_GLYPH_HEIGHT_PX
        ),
        10
      )
      // フォールバック数字は anchor.x = 1 で x がスロット右端そのもの。
      // アートワーク経路では行コンテナ x はスロット左端になるため、
      // コア右端は一般形では
      //   digits.x + rowWidth − compensation
      // であり、フォールバックでは digits.x = 左端 + rowWidth と
      // 置き直して同じ式で評価する。
      const rowWidth = glyphRowWidthPx(text, RESULT_INFO_GLYPH_HEIGHT_PX)
      const artworkLeftX = p.obj.x - rowWidth
      const coreRight = artworkLeftX + rowWidth - compensation
      coreByPlayer[p.player].push(coreRight)
      // 各行のコア右端はそのプレイヤーブロックの右端から補正量だけ
      // 内側の位置に一致する。
      const blockRight =
        blocks[p.player].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2
      expect(p.obj.x).toBeCloseTo(blockRight, 10)
      expect(coreRight).toBeCloseTo(blockRight - compensation, 10)
    }
    // プレイヤーブロック内では全行のコア右端が同一。
    for (const cores of coreByPlayer) {
      expect(cores).toHaveLength(3)
      expect(cores[1]).toBeCloseTo(cores[0], 10)
      expect(cores[2]).toBeCloseTo(cores[0], 10)
    }
    // 対戦の 2 ブロックは左右対称なので、コア右端の差はブロック
    // 中心の差 (344) に一致する (絶対位置まで同一ではない)。
    expect(coreByPlayer[1][0] - coreByPlayer[0][0]).toBeCloseTo(
      blocks[1].centerX - blocks[0].centerX,
      10
    )
    versus.destroy()

    // シングルでも同じ: 3 行のコア右端はすべて同一で、ブロック右端
    // (+160) から同一の補正量だけ内側にある。
    const single = new ResultInfoDisplay(
      [{ elapsedMs: 61001, score: 1200, moves: 7 }],
      layout
    )
    const singleDigits = placedOf(single).filter(
      p => p.kind === 'fallbackDigits'
    )
    const singleStrings = single.getRowStrings()[0]
    const singleCores = singleDigits.map(p => {
      const text = singleStrings[p.row]
      const compensation = nixieFilamentCoreRightCompensationPx(
        text,
        RESULT_INFO_GLYPH_HEIGHT_PX
      )
      const rowWidth = glyphRowWidthPx(text, RESULT_INFO_GLYPH_HEIGHT_PX)
      return p.obj.x - rowWidth + rowWidth - compensation
    })
    expect(singleCores).toHaveLength(3)
    expect(singleCores[1]).toBeCloseTo(singleCores[0], 10)
    expect(singleCores[2]).toBeCloseTo(singleCores[0], 10)
    expect(singleCores[0]).toBeCloseTo(
      RESULT_INFO_BLOCK_WIDTH_PX / 2 -
        nixieFilamentCoreRightCompensationPx(
          '0',
          RESULT_INFO_GLYPH_HEIGHT_PX
        ),
      10
    )
    single.destroy()
  })
})

