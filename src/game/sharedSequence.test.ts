/**
 * 対戦用共有乱数列のユニットテスト (Issue #147)。
 *
 * 対象: `src/game/sharedSequence.ts`。
 * - `mulberry32`: 同シードで同列・[0, 1) の範囲。
 * - `createSharedStream`: 消費者の進行速度が違っても、n 番目に引く値は
 *   共通列の n 番目と一致する (インデックス方式)。reset で全消費者の
 *   カーソルが戻り、同じ列が再生される。
 * - ピース列とお邪魔値列は独立: 一方を引いても他方はずれない。
 */
import { describe, expect, it } from 'vitest'
import {
  createSharedStream,
  createVersusSharedStreams,
  deriveStreamSeed,
  generateMatchSeed,
  mulberry32,
  resetVersusSharedStreams,
} from './sharedSequence'

/** rng を n 回引いて配列で返す。 */
function draw(rng: () => number, n: number): number[] {
  return Array.from({ length: n }, () => rng())
}

describe('mulberry32', () => {
  it('同じシードでは同じ列を返す', () => {
    expect(draw(mulberry32(12345), 16)).toEqual(draw(mulberry32(12345), 16))
  })

  it('値は [0, 1) の範囲に収まる', () => {
    for (const v of draw(mulberry32(999), 256)) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('違うシードでは違う列になる', () => {
    expect(draw(mulberry32(1), 8)).not.toEqual(draw(mulberry32(2), 8))
  })
})

describe('deriveStreamSeed', () => {
  it('ストリーム番号が違えばシードも違う', () => {
    expect(deriveStreamSeed(42, 0)).not.toBe(deriveStreamSeed(42, 1))
  })

  it('マッチシードが違えばシードも違う', () => {
    expect(deriveStreamSeed(1, 0)).not.toBe(deriveStreamSeed(2, 0))
  })
})

describe('createSharedStream の消費者カーソル', () => {
  it('進行速度が違っても n 番目の値は共通列の n 番目と一致する', () => {
    const stream = createSharedStream(777)
    const fast = stream.createConsumer()
    const slow = stream.createConsumer()

    // fast だけ先に 5 個引いても、slow の列は 1 番目から始まる。
    const fastDraws = draw(fast, 5)
    const slowDraws = draw(slow, 5)
    expect(slowDraws).toEqual(fastDraws)
    // 共通列そのもの (mulberry32 の素の列) とも一致する。
    expect(fastDraws).toEqual(draw(mulberry32(777), 5))
    // 続きも一致し続ける。
    expect(draw(fast, 3)).toEqual(draw(slow, 3))
  })

  it('reset で全消費者のカーソルが戻り、同じ列が再生される', () => {
    const stream = createSharedStream(31337)
    const a = stream.createConsumer()
    const b = stream.createConsumer()
    const firstA = draw(a, 4)
    draw(b, 2)
    stream.reset()
    expect(draw(a, 4)).toEqual(firstA)
    expect(draw(b, 4)).toEqual(firstA)
  })

  it('reset に新しいシードを渡すと列が差し替わる', () => {
    const stream = createSharedStream(1)
    const a = stream.createConsumer()
    const before = draw(a, 4)
    stream.reset(2)
    const after = draw(a, 4)
    expect(after).toEqual(draw(mulberry32(2), 4))
    expect(after).not.toEqual(before)
  })
})

describe('対戦用共有ストリーム (ピース列 / お邪魔値列)', () => {
  it('お邪魔列を引いてもピース列はずれない (逆も同じ)', () => {
    const streams = createVersusSharedStreams(20261212)
    const piece = streams.piece.createConsumer()
    const garbage = streams.garbage.createConsumer()

    draw(garbage, 7)
    const pieceDraws = draw(piece, 6)
    draw(piece, 3)
    const garbageDraws = draw(garbage, 6)

    const fresh = createVersusSharedStreams(20261212)
    expect(pieceDraws).toEqual(draw(fresh.piece.createConsumer(), 6))
    // garbage は先に 7 個引いているので、その続きが返る。
    const freshGarbage = fresh.garbage.createConsumer()
    draw(freshGarbage, 7)
    expect(garbageDraws).toEqual(draw(freshGarbage, 6))
  })

  it('両プレイヤーの消費者は同じ列を引く', () => {
    const streams = createVersusSharedStreams(555)
    const p1 = streams.piece.createConsumer()
    const p2 = streams.piece.createConsumer()
    draw(p1, 10)
    expect(draw(p2, 10)).toEqual(
      draw(createVersusSharedStreams(555).piece.createConsumer(), 10)
    )
    expect(draw(p1, 4)).toEqual(draw(p2, 4))
  })

  it('resetVersusSharedStreams で開始時と同じ列に戻る', () => {
    const streams = createVersusSharedStreams(8080)
    const piece = streams.piece.createConsumer()
    const garbage = streams.garbage.createConsumer()
    const firstPiece = draw(piece, 5)
    const firstGarbage = draw(garbage, 5)
    draw(piece, 5)
    draw(garbage, 5)
    resetVersusSharedStreams(streams, 8080)
    expect(draw(piece, 5)).toEqual(firstPiece)
    expect(draw(garbage, 5)).toEqual(firstGarbage)
  })
})

describe('generateMatchSeed', () => {
  it('rng の値を 32bit 整数へ写す', () => {
    expect(generateMatchSeed(() => 0)).toBe(0)
    expect(generateMatchSeed(() => 0.5)).toBe(2147483648)
    const seed = generateMatchSeed(() => 0.999999)
    expect(Number.isInteger(seed)).toBe(true)
    expect(seed).toBeGreaterThanOrEqual(0)
    expect(seed).toBeLessThan(4294967296)
  })
})
