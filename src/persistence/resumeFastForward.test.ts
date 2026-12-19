/**
 * 問題ソース早送り / 共有ストリーム位置復元の網羅テスト (Issue #372)。
 *
 * テスト設計書 H-01 / H-02 / H-03 / H-05 / H-06 / H-07 / H-08 と
 * I-03 / I-04 を固定する。基本分 (H-01/H-02 混合・H-04・I 機構) は
 * resumeCodec.test.ts が固定済み。
 *
 * 復元側の再構築は main.ts の buildRestoredProblemSources と同じ手順
 * (新規生成 → 保存回数だけ早送りして破棄 → 以後は束ねたカウンタで継続)
 * を本ファイルの補助で再現する。計数ラッパと復元構築は main.ts の
 * クロージャ内にあり単体では import できないため、シーン統合側
 * (src/scenes/resume.test.ts) と静的ガード (main.test.ts) が実配線を
 * 固定し、ここでは純粋層の一致そのものを固定する。
 */
import { describe, expect, it } from 'vitest'
import {
  buildGameStateFromProblem,
  createGarbageRng,
  createPieceSource,
  dealtPieceToQueued,
} from '../game/problem'
import { sevenProbabilityForClears } from '../game/randomBlocks'
import { createBattleSharedStreams } from '../game/sharedSequence'
import type { ProblemDefinition } from '../types/Problem'
import type { QueuedPiece } from '../types/GameState'

const DEALT5: ProblemDefinition = {
  version: 1,
  id: 'ff-dealt5',
  cols: 5,
  rows: 10,
  seed: 'ff-seed',
  dealt: [
    { shape: 'single', values: [7] },
    { shape: 'domino', values: [1, 2] },
    { shape: 'single', values: [3] },
    { shape: 'l', values: [4, 5, 6] },
    { shape: 'single', values: [2] },
  ],
  goal: { type: 'make777' },
}

function draw(source: () => QueuedPiece, n: number): QueuedPiece[] {
  return Array.from({ length: n }, () => source())
}

/** main の buildRestoredProblemSources と同じ早送り再構築 (純粋層の再現)。 */
function restoredSource(
  problem: ProblemDefinition,
  pieceCalls: number,
  counter?: { clearsSinceSeven: number }
): () => QueuedPiece {
  const source = createPieceSource(
    problem,
    counter
      ? {
          sevenProbabilityOf: () =>
            sevenProbabilityForClears(counter.clearsSinceSeven),
        }
      : undefined
  )
  for (let i = 0; i < pieceCalls; i++) source()
  return source
}

describe('問題の配布列の早送り正確性 (Issue #372)', () => {
  it('H-01: dealt 区間内 (pieceCalls=2) の復元列は dealt[2..4] の後に生成区間へ続く未中断列と一致する', () => {
    const uninterrupted = draw(createPieceSource(DEALT5), 10)
    const restored = restoredSource(DEALT5, 2)
    const after = draw(restored, 8)
    expect(after).toEqual(uninterrupted.slice(2))
    // dealt 残区間は明示配布そのもの。
    expect(after[0]).toEqual(dealtPieceToQueued(DEALT5.dealt![2]))
    expect(after[1]).toEqual(dealtPieceToQueued(DEALT5.dealt![3]))
    expect(after[2]).toEqual(dealtPieceToQueued(DEALT5.dealt![4]))
  })

  it('H-02: dealt を尽きた先 (pieceCalls > dealt 長) でも以後 20 ピースが未中断列と完全一致する', () => {
    const uninterrupted = draw(createPieceSource(DEALT5), 30)
    const restored = restoredSource(DEALT5, 9)
    expect(draw(restored, 20)).toEqual(uninterrupted.slice(9, 29))
  })

  it('H-03: 干ばつ閾値 (15) を跨ぐ軌跡でも、復元ソースは保存カウンタに束ねられ未中断ランと一致する', () => {
    // 未中断ラン: カウンタは 12 から 1 ピースごとに +3 進み、閾値 15 を
    // 2 ピース目で跨ぐ。保存は 5 ピース消費時点 (カウンタ 27)。
    const liveCounter = { clearsSinceSeven: 12 }
    const live = createPieceSource(DEALT5, {
      sevenProbabilityOf: () =>
        sevenProbabilityForClears(liveCounter.clearsSinceSeven),
    })
    const all: QueuedPiece[] = []
    for (let i = 0; i < 25; i++) {
      all.push(live())
      liveCounter.clearsSinceSeven += 3
    }
    // 復元: 早送り中はカウンタを進めない (保存値 27 に束ね直す)。
    const restoredCounter = { clearsSinceSeven: 27 }
    const restored = restoredSource(DEALT5, 5, restoredCounter)
    const after: QueuedPiece[] = []
    for (let i = 0; i < 20; i++) {
      after.push(restored())
      restoredCounter.clearsSinceSeven += 3
    }
    expect(after).toEqual(all.slice(5))
    expect(restoredCounter.clearsSinceSeven).toBe(liveCounter.clearsSinceSeven)
  })

  it('H-05 (既知の制限): シードなし問題は復元が throw せず、dealt 残区間は正確で、以後は通常生成で継続できる', () => {
    const seedless: ProblemDefinition = {
      version: 1,
      id: 'ff-seedless',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '12...',
      ],
      dealt: [
        { shape: 'single', values: [5] },
        { shape: 'domino', values: [2, 3] },
      ],
      goal: { type: 'clearTargets' },
    }
    expect(seedless.seed).toBeUndefined()
    // 生成区間の値は assert しない (Math.random のため再現不能が既知の制限)。
    const restored = restoredSource(seedless, 1)
    const next = draw(restored, 6)
    expect(next[0]).toEqual(dealtPieceToQueued(seedless.dealt![1]))
    for (const piece of next.slice(1)) {
      expect(piece.cells.length).toBeGreaterThanOrEqual(1)
      for (const cell of piece.cells) {
        expect(Number.isInteger(cell.value)).toBe(true)
        expect(cell.value).toBeGreaterThanOrEqual(1)
        expect(cell.value).toBeLessThanOrEqual(7)
      }
    }
    // お邪魔 RNG (シードなし) も throw せず値を返し続ける。
    const garbage = createGarbageRng(undefined)
    for (let i = 0; i < 5; i++) {
      const v = garbage()
      expect(Number.isFinite(v)).toBe(true)
    }
  })

  it('H-06: buildGameStateFromProblem の初期キューはちょうど 2 回の消費で作られる', () => {
    const built = buildGameStateFromProblem(DEALT5)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.value.state.nextBlocks).toEqual([
      dealtPieceToQueued(DEALT5.dealt![0]),
      dealtPieceToQueued(DEALT5.dealt![1]),
    ])
    // 3 件目はビルド後のソースの先頭 = ビルド時の消費は 2 回ちょうど。
    // (レジューム保存の pieceCalls 初期値 2 はこの消費に一致する。)
    expect(built.value.pieceSource()).toEqual(
      dealtPieceToQueued(DEALT5.dealt![2])
    )
    // お邪魔 RNG の消費はピース列と干渉しない (独立ストリーム)。
    const withGarbage = buildGameStateFromProblem(DEALT5)
    if (!withGarbage.ok) throw new Error('build failed')
    for (let i = 0; i < 5; i++) withGarbage.value.garbageRng()
    expect(withGarbage.value.pieceSource()).toEqual(
      dealtPieceToQueued(DEALT5.dealt![2])
    )
  })

  it('H-07 (純粋層): プレイヤーごとに進みがずれても、各復元列はそれぞれの未中断参照と一致する', () => {
    const p1All = draw(createPieceSource(DEALT5), 27)
    const p2All = draw(createPieceSource(DEALT5), 23)
    const p1Restored = restoredSource(DEALT5, 7)
    const p2Restored = restoredSource(DEALT5, 3)
    expect(draw(p1Restored, 20)).toEqual(p1All.slice(7, 27))
    expect(draw(p2Restored, 20)).toEqual(p2All.slice(3, 23))
  })

  it('H-08 (純粋層): 復元 → 再保存 → 再復元でも以後列は単回復元と一致する (早送りの二重適用なし)', () => {
    const all = draw(createPieceSource(DEALT5), 25)
    const once = restoredSource(DEALT5, 5)
    const firstLeg = draw(once, 5)
    expect(firstLeg).toEqual(all.slice(5, 10))
    // 再保存時点の消費回数は 5 + 5 = 10。そこからの再復元が単回復元と一致。
    const twice = restoredSource(DEALT5, 10)
    expect(draw(twice, 15)).toEqual(all.slice(10, 25))
  })
})

describe('共有ストリームのお邪魔列 / 非対称カーソル (Issue #372)', () => {
  it('I-03: お邪魔列はピース列の消費と独立に、advance 復元で未中断列と一致する', () => {
    const live = createBattleSharedStreams(20261220)
    const livePiece = live.piece.createTrackedConsumer()
    const liveGarbage = live.garbage.createTrackedConsumer()
    const garbageAll: number[] = []
    for (let i = 0; i < 24; i++) {
      if (i % 3 === 0) livePiece.draw() // ピース消費を挟んでもずれない。
      garbageAll.push(liveGarbage.draw())
    }
    const restored = createBattleSharedStreams(20261220)
    const rGarbage = restored.garbage.createTrackedConsumer()
    rGarbage.advance(6)
    expect(Array.from({ length: 18 }, () => rGarbage.draw())).toEqual(
      garbageAll.slice(6)
    )
  })

  it('I-04: 非対称カーソル (P1 先行 / P2 遅行) のまま復元され、互いに影響しない', () => {
    const live = createBattleSharedStreams(777)
    const p1 = live.piece.createTrackedConsumer()
    const p2 = live.piece.createTrackedConsumer()
    const p1All = Array.from({ length: 30 }, () => p1.draw())
    const p2All = Array.from({ length: 23 }, () => p2.draw())
    // 保存時点: p1 は 10 個目まで、p2 は 3 個目まで消費した非対称状態。
    const restored = createBattleSharedStreams(777)
    const r1 = restored.piece.createTrackedConsumer()
    const r2 = restored.piece.createTrackedConsumer()
    r1.advance(10)
    r2.advance(3)
    expect(r1.cursor()).toBe(10)
    expect(r2.cursor()).toBe(3)
    expect(Array.from({ length: 20 }, () => r1.draw())).toEqual(
      p1All.slice(10, 30)
    )
    expect(Array.from({ length: 20 }, () => r2.draw())).toEqual(
      p2All.slice(3, 23)
    )
  })
})
