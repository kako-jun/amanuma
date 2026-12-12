/**
 * 重力セルの描画補間引き継ぎマッチングの単体テスト (Issue #164)。
 *
 * `matchGravityVisualTransfers` は前フレーム → 今フレームの列内セル
 * 並びから「同じブロックが下へ動いた」対応付けだけを計算する純粋関数。
 * ここでは重力 (board.ts の applyGravityStep /
 * applyLockedCellsGravityStep) が実際に作る遷移パターンと、引き継ぎを
 * 認めてはいけないケース (ジャンプ・値違い・新規出現) を固定する。
 */
import { describe, expect, it } from 'vitest'
import {
  GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS,
  matchGravityVisualTransfers,
  type GravityCellRef,
} from './gravityVisualTransfer'

const cells = (pairs: [number, number][]): GravityCellRef[] =>
  pairs.map(([row, value]) => ({
    row,
    value: value as GravityCellRef['value'],
  }))

describe('matchGravityVisualTransfers (Issue #164)', () => {
  it('GVT-01: 動いていないセルは同じ row 同士で対応付く', () => {
    expect(
      matchGravityVisualTransfers(cells([[9, 5]]), cells([[9, 5]]))
    ).toEqual([{ fromRow: 9, toRow: 9 }])
  })

  it('GVT-02: 1 セル沈んだセルは自分の visual を引き継ぐ', () => {
    expect(
      matchGravityVisualTransfers(cells([[8, 5]]), cells([[9, 5]]))
    ).toEqual([{ fromRow: 8, toRow: 9 }])
  })

  it('GVT-03: 積み重なったランが一斉に沈むとき、各セルが順序通り自分の visual を保つ', () => {
    const prev = cells([
      [6, 1],
      [7, 2],
      [8, 3],
    ])
    const next = cells([
      [7, 1],
      [8, 2],
      [9, 3],
    ])
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: 6, toRow: 7 },
      { fromRow: 7, toRow: 8 },
      { fromRow: 8, toRow: 9 },
    ])
  })

  it('GVT-04: 同値のランでも順序対応で取り違えない', () => {
    const prev = cells([
      [7, 3],
      [8, 3],
    ])
    const next = cells([
      [8, 3],
      [9, 3],
    ])
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: 7, toRow: 8 },
      { fromRow: 8, toRow: 9 },
    ])
  })

  it('GVT-05: 下のセルだけが沈み、上のセルは接地して止まる (settle の典型)', () => {
    const prev = cells([
      [7, 2],
      [8, 4],
    ])
    const next = cells([
      [7, 2],
      [9, 4],
    ])
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: 7, toRow: 7 },
      { fromRow: 8, toRow: 9 },
    ])
  })

  it('GVT-06: 値が違うセル同士は対応付けない', () => {
    expect(
      matchGravityVisualTransfers(cells([[8, 5]]), cells([[9, 4]]))
    ).toEqual([])
  })

  it('GVT-07: 上限を超えるジャンプ (手構築・復元の差し替え) は引き継がない', () => {
    const far = 8 + GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS + 1
    expect(
      matchGravityVisualTransfers(cells([[8, 5]]), cells([[far, 5]]))
    ).toEqual([])
    // 上限ちょうど (フレーム落ちで 2 ステップ進んだケース) は引き継ぐ。
    const just = 8 + GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS
    expect(
      matchGravityVisualTransfers(cells([[8, 5]]), cells([[just, 5]]))
    ).toEqual([{ fromRow: 8, toRow: just }])
  })

  it('GVT-08: 今フレームに新規出現したセル (着地ピース等) には対応が無い', () => {
    const prev = cells([[9, 3]])
    const next = cells([
      [8, 3],
      [9, 3],
    ])
    // 既存セルは同位置で対応付き、新規の (8,3) は結果に現れない。
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: 9, toRow: 9 },
    ])
  })

  it('GVT-09: 消えたセルは結果に現れず、残ったセルは正しく対応付く', () => {
    const prev = cells([
      [8, 3],
      [9, 4],
    ])
    const next = cells([[9, 4]])
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: 9, toRow: 9 },
    ])
  })

  it('GVT-10: はみ出しセル (負 row) が盤面内へ沈む遷移も引き継ぐ', () => {
    const prev = cells([
      [-1, 2],
      [9, 5],
    ])
    const next = cells([
      [0, 2],
      [9, 5],
    ])
    expect(matchGravityVisualTransfers(prev, next)).toEqual([
      { fromRow: -1, toRow: 0 },
      { fromRow: 9, toRow: 9 },
    ])
  })

  it('GVT-11: 空の列・片側だけの列では何も対応付けない', () => {
    expect(matchGravityVisualTransfers([], [])).toEqual([])
    expect(matchGravityVisualTransfers(cells([[9, 5]]), [])).toEqual([])
    expect(matchGravityVisualTransfers([], cells([[9, 5]]))).toEqual([])
  })

  it('GVT-12: 入力を mutate しない', () => {
    const prev = cells([
      [7, 1],
      [8, 2],
    ])
    const next = cells([
      [8, 1],
      [9, 2],
    ])
    const prevCopy = structuredClone(prev)
    const nextCopy = structuredClone(next)
    matchGravityVisualTransfers(prev, next)
    expect(prev).toEqual(prevCopy)
    expect(next).toEqual(nextCopy)
  })
})
