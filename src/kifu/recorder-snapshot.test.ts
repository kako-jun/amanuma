/**
 * KifuRecorder snapshot / restore の単体テスト (Issue #372、J 系の基本分)。
 */
import { describe, expect, it } from 'vitest'
import { KifuRecorder, emptyKifuRecorderSnapshot } from './recorder'
import { parseKifuYaml, serializeKifuYaml } from './yaml'
import { KIFU_FORMAT, KIFU_VERSION } from './types'
import type { BlockValue } from '../types/GameState'

const EMPTY10 = Array.from({ length: 10 }, () => '.....')

function startSingle(rec: KifuRecorder): void {
  rec.startGame({
    mode: 'scoreAttack',
    difficulty: 'easy',
    battle: false,
    cols: 5,
    rows: 10,
    initialBoards: [EMPTY10],
    playedAt: '2026-12-20T00:00:00.000Z',
  })
}

function spawn(rec: KifuRecorder, value: BlockValue, score: number): void {
  rec.closePending(0, score)
  rec.recordSpawn(0, { shape: 'single', cells: [[value, 0, 0]] })
}

describe('KifuRecorder snapshot/restore (Issue #372)', () => {
  it('J-01: 記録途中の snapshot → restore → finish が未中断と deep-equal', () => {
    const live = new KifuRecorder()
    startSingle(live)
    spawn(live, 3, 0)
    live.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    live.recordChainStep(0, 2, 1)

    const restored = new KifuRecorder()
    restored.restore(live.snapshot())
    // 両者とも同じ操作で終える。
    for (const rec of [live, restored]) {
      spawn(rec, 5, 30)
      rec.recordLock(0, 1, 9, [{ value: 5, dCol: 0, dRow: 0 }], 30)
    }
    const result = {
      kind: 'gameover' as const,
      winner: null,
      scores: [80],
      elapsedMs: 4000,
    }
    expect(restored.finish(result, [EMPTY10])).toEqual(
      live.finish(result, [EMPTY10])
    )
  })

  it('J-04: snapshot は深いコピーで、元レコーダの進行に影響されない', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    spawn(rec, 3, 0)
    const snap = rec.snapshot()
    spawn(rec, 4, 0)
    const restored = new KifuRecorder()
    restored.restore(snap)
    expect(restored.snapshot().pieces[0]).toHaveLength(1)
    expect(rec.snapshot().pieces[0]).toHaveLength(2)
  })

  it('J-05: 未開始レコーダの snapshot/restore は未記録状態を再現する', () => {
    const rec = new KifuRecorder()
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    expect(restored.isRecording).toBe(false)
    expect(restored.snapshot()).toEqual(emptyKifuRecorderSnapshot())
    expect(() =>
      restored.finish(
        { kind: 'gameover', winner: null, scores: [0], elapsedMs: 0 },
        [EMPTY10]
      )
    ).toThrow()
  })

  it('J-02: pending が開いたまま (連鎖・お邪魔落下の蓄積あり) でも restore 後の確定が未中断と一致する', () => {
    const live = new KifuRecorder()
    startSingle(live)
    spawn(live, 3, 0)
    live.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    live.recordChainStep(0, 2, 1)
    live.recordGarbageSent(0, 1)
    live.recordGarbageDropped(0, [{ value: 5, col: 1 }])

    const restored = new KifuRecorder()
    restored.restore(live.snapshot())
    // 両者とも同じ最終スコアで pending を閉じる。
    live.closePending(0, 40)
    restored.closePending(0, 40)
    expect(restored.snapshot().moves).toEqual(live.snapshot().moves)
    expect(restored.snapshot().moves[0]).toMatchObject({
      cleared: 2,
      chains: 1,
      score: 40,
      garbageSent: 1,
      garbageDropped: [[[5, 1]]],
    })
  })

  it('J-03 (継続): seal 済みプレイヤーは restore 後も記録を無視し、他方は記録を継続できる', () => {
    const rec = new KifuRecorder()
    rec.startGame({
      mode: 'scoreAttack',
      difficulty: 'normal',
      battle: true,
      cols: 5,
      rows: 10,
      initialBoards: [EMPTY10, EMPTY10],
      playedAt: '2026-12-20T00:00:00.000Z',
    })
    rec.recordSpawn(1, { shape: 'single', cells: [[4, 0, 0]] })
    rec.sealPlayer(1, 10)
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    // seal 済みの P2 への記録は無視される。
    restored.recordSpawn(1, { shape: 'single', cells: [[5, 0, 0]] })
    expect(restored.snapshot().pieces[1]).toHaveLength(1)
    // P1 は記録を継続できる。
    restored.recordSpawn(0, { shape: 'single', cells: [[6, 0, 0]] })
    expect(restored.snapshot().pieces[0]).toHaveLength(1)
  })

  it('J-04 (snapshot 側 mutate): snapshot オブジェクトを書き換えても元レコーダに影響しない', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    spawn(rec, 3, 0)
    const snap = rec.snapshot()
    snap.pieces[0].push({ shape: 'single', cells: [[7, 0, 0]] })
    snap.moves.push({
      player: 0,
      piece: 0,
      col: 0,
      row: 0,
      cells: [[7, 0, 0]],
      cleared: 0,
      chains: 0,
      score: 0,
      garbageSent: 0,
      garbageDropped: [],
    })
    expect(rec.snapshot().pieces[0]).toHaveLength(1)
    expect(rec.snapshot().moves).toHaveLength(0)
    // restore 後に引数側を書き換えても復元側に影響しない。
    const restored = new KifuRecorder()
    const snap2 = rec.snapshot()
    restored.restore(snap2)
    snap2.pieces[0].push({ shape: 'single', cells: [[7, 0, 0]] })
    expect(restored.snapshot().pieces[0]).toHaveLength(1)
  })

  it('J-06: finish 済みレコーダの snapshot/restore で finishedRecord が等しく、再 finish は冪等', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    spawn(rec, 3, 0)
    rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const result = {
      kind: 'gameover' as const,
      winner: null,
      scores: [30],
      elapsedMs: 2000,
    }
    const record = rec.finish(result, [EMPTY10])
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    expect(restored.finishedRecord).toEqual(record)
    expect(restored.finish(result, [EMPTY10])).toEqual(record)
    expect(restored.isRecording).toBe(false)
  })

  it('J-07: restore 後の次の recordSpawn は正しいインデックスを割り当て、次のロックがそれを参照する', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    spawn(rec, 3, 0)
    rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    restored.recordSpawn(0, { shape: 'single', cells: [[5, 0, 0]] })
    const snap = restored.snapshot()
    expect(snap.pieces[0]).toHaveLength(2)
    expect(snap.currentPieceIndex[0]).toBe(1)
    restored.recordLock(0, 1, 9, [{ value: 5, dCol: 0, dRow: 0 }], 0)
    expect(restored.snapshot().pending[0]?.pieceIndex).toBe(1)
  })

  it('J-08 / M-04: restore 経由で finish したレコードは version 1 のまま YAML 往復を通り、snapshot 由来の追加フィールドを持たない', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    spawn(rec, 3, 0)
    rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    spawn(restored, 5, 30)
    restored.recordLock(0, 1, 9, [{ value: 5, dCol: 0, dRow: 0 }], 30)
    const record = restored.finish(
      { kind: 'gameover', winner: null, scores: [80], elapsedMs: 4000 },
      [EMPTY10]
    )
    expect(record.format).toBe(KIFU_FORMAT)
    expect(record.version).toBe(KIFU_VERSION)
    expect(KIFU_VERSION).toBe(1)
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
    // snapshot の内部フィールドは棋譜レコードへ漏れない。
    for (const key of ['pending', 'sealed', 'currentPieceIndex', 'header']) {
      expect(record).not.toHaveProperty(key)
    }
  })

  it('J-03: seal 状態が snapshot/restore を往復する', () => {
    const rec = new KifuRecorder()
    rec.startGame({
      mode: 'scoreAttack',
      difficulty: 'normal',
      battle: true,
      cols: 5,
      rows: 10,
      initialBoards: [EMPTY10, EMPTY10],
      playedAt: '2026-12-20T00:00:00.000Z',
    })
    rec.sealPlayer(1, 10)
    const restored = new KifuRecorder()
    restored.restore(rec.snapshot())
    expect(restored.isSealed(1)).toBe(true)
    expect(restored.isSealed(0)).toBe(false)
  })
})
