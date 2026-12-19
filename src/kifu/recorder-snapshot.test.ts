/**
 * KifuRecorder snapshot / restore の単体テスト (Issue #372、J 系の基本分)。
 */
import { describe, expect, it } from 'vitest'
import { KifuRecorder, emptyKifuRecorderSnapshot } from './recorder'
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
