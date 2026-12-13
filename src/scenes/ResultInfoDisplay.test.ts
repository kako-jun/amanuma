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
import { resultInfoLayout, resultLayout } from './layout'
import {
  formatElapsedMs,
  formatMovesDigits,
  formatScoreDigits,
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
    // ラベルの x (ブロック左端) も中心対称になる。右端 (= 中心 + 幅/2)
    // は数字インク基準のクリアランス上限
    // (RESULT_INFO_VERSUS_MAX_RIGHT_X_PX = +332) に一致する
    // (ブロック端ではなく末尾数字のフィラメントインク端で
    // 「度」インク開始 +327 と約 3.7px の間隔を保つ上限。
    // Issue #245 のグリフ拡大で中心・右端とも旧値 ±169 / +329 から
    // 3px 外側へ移ったため、ラベル左端も P1 −332 / P2 +12 になる)。
    const blocks = resultInfoLayout(layout, 2)
    expect(blocks.map(b => b.centerX)).toEqual([-172, 172])
    expect(blocks[1].centerX + 320 / 2).toBe(332)
    const labels = placedOf(versus).filter(p => p.kind === 'label')
    const p1LabelX = labels.filter(p => p.player === 0).map(p => p.obj.x)
    const p2LabelX = labels.filter(p => p.player === 1).map(p => p.obj.x)
    expect(p1LabelX).toEqual([-332, -332, -332])
    expect(p2LabelX).toEqual([12, 12, 12])
    // 鏡像対称: P2 の左端 = -(P1 の左端) - ブロック幅 320。
    expect(p2LabelX).toEqual(p1LabelX.map(x => -x - 320))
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
