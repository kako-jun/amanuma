/**
 * KifuRecorder の単体テスト (Issue #168、観点 #30 / #48 / #51 / #52 / #54)。
 */
import { describe, expect, it } from 'vitest'
import { inferPieceShape } from '../game/piece'
import type { BlockValue, PieceCell } from '../types/GameState'
import { KifuRecorder } from './recorder'

const EMPTY10 = Array.from({ length: 10 }, () => '.....')

function startVersus(rec: KifuRecorder): void {
  rec.startGame({
    mode: 'scoreAttack',
    difficulty: 'normal',
    versus: true,
    cols: 5,
    rows: 10,
    initialBoards: [EMPTY10, EMPTY10],
    playedAt: '2026-12-12T01:30:00.000Z',
  })
}

function startSingle(rec: KifuRecorder): void {
  rec.startGame({
    mode: 'scoreAttack',
    difficulty: 'easy',
    versus: false,
    cols: 5,
    rows: 10,
    initialBoards: [EMPTY10],
    playedAt: '2026-12-12T01:30:00.000Z',
  })
}

const RESULT_VS = {
  kind: 'win' as const,
  winner: 0,
  scores: [100, 40],
  elapsedMs: 5000,
}

describe('KifuRecorder 対戦の交互記録 (#30)', () => {
  it('両プレイヤーの lock/chain/spawn が着手順に並び、piece index はプレイヤーごとに独立', () => {
    const rec = new KifuRecorder()
    startVersus(rec)
    // シーン配線と同じく、スポーン観測は「前の手を現在スコアで確定 →
    // 新ピースを記録」の順で行う。
    const spawn = (
      player: number,
      value: BlockValue,
      currentScore: number
    ): void => {
      rec.closePending(player, currentScore)
      rec.recordSpawn(player, {
        shape: 'single',
        cells: [[value, 0, 0]],
      })
    }
    spawn(0, 3, 0)
    rec.recordLock(0, 1, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    spawn(1, 4, 0)
    rec.recordLock(1, 2, 9, [{ value: 4, dCol: 0, dRow: 0 }], 0)
    spawn(0, 5, 30) // P1 の 1 手目が +30 で確定する。
    spawn(1, 6, 10) // P2 の 1 手目が +10 で確定する。
    rec.recordLock(0, 3, 9, [{ value: 5, dCol: 0, dRow: 0 }], 30)
    const record = rec.finish(RESULT_VS, [EMPTY10, EMPTY10])

    expect(record.moves.map(m => m.player)).toEqual([0, 1, 0])
    expect(record.moves.map(m => m.piece)).toEqual([0, 0, 1])
    expect(record.moves.map(m => m.score)).toEqual([30, 10, 70])
    expect(record.pieces[0]).toHaveLength(2)
    expect(record.pieces[1]).toHaveLength(2)
  })
})

describe('KifuRecorder スコア差分 (#48)', () => {
  it('各手の score はその手の加点であり、合計が最終スコアと一致する', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.closePending(0, 70)
    rec.recordSpawn(0, { shape: 'single', cells: [[4, 0, 0]] })
    rec.recordLock(0, 1, 9, [{ value: 4, dCol: 0, dRow: 0 }], 70)
    const record = rec.finish(
      { kind: 'gameover', winner: null, scores: [190], elapsedMs: 900 },
      [EMPTY10]
    )
    expect(record.moves).toHaveLength(2)
    expect(record.moves[0].score).toBe(70)
    expect(record.moves[1].score).toBe(120)
    expect(record.moves.reduce((a, m) => a + m.score, 0)).toBe(190)
  })
})

describe('KifuRecorder 連鎖集計 (#52)', () => {
  it('2 段連鎖は cleared 合計 / chains 最大値で集計される', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.recordChainStep(0, 2, 1)
    rec.recordChainStep(0, 3, 2)
    rec.closePending(0, 200)
    const record = rec.finish(
      { kind: 'gameover', winner: null, scores: [200], elapsedMs: 1 },
      [EMPTY10]
    )
    expect(record.moves[0].cleared).toBe(5)
    expect(record.moves[0].chains).toBe(2)
  })

  it('お邪魔由来の連鎖 (同じ手への後続ステップ) も同じ手に畳まれる', () => {
    const rec = new KifuRecorder()
    startVersus(rec)
    rec.recordSpawn(1, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(1, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.recordChainStep(1, 2, 1) // 通常連鎖
    rec.recordGarbageDropped(1, [{ value: 4, col: 0 }])
    rec.recordChainStep(1, 2, 1) // お邪魔由来連鎖 (段数は別シーケンスで 1)
    rec.recordChainStep(1, 2, 2)
    rec.closePending(1, 300)
    const record = rec.finish(RESULT_VS, [EMPTY10, EMPTY10])
    const move = record.moves.find(m => m.player === 1)!
    expect(move.cleared).toBe(6)
    expect(move.chains).toBe(2)
    expect(move.garbageDropped).toEqual([[[4, 0]]])
  })

  it('お邪魔は試行ごとに分かれて記録され、(値, 列) が保持される (round 3)', () => {
    const rec = new KifuRecorder()
    startVersus(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    // 試行 1: 3@列1 と 4@列2。試行 2: 6@列0。
    rec.recordGarbageDropped(0, [
      { value: 3, col: 1 },
      { value: 4, col: 2 },
    ])
    rec.recordGarbageDropped(0, [{ value: 6, col: 0 }])
    // 空の試行は記録されない。
    rec.recordGarbageDropped(0, [])
    rec.closePending(0, 0)
    const record = rec.finish(RESULT_VS, [EMPTY10, EMPTY10])
    expect(record.moves[0].garbageDropped).toEqual([
      [
        [3, 1],
        [4, 2],
      ],
      [[6, 0]],
    ])
  })
})

describe('KifuRecorder ライフサイクル (#54)', () => {
  it('startGame 前のイベントは no-op で、finish は throw する', () => {
    const rec = new KifuRecorder()
    expect(rec.isRecording).toBe(false)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.recordChainStep(0, 2, 1)
    rec.recordGarbageSent(0, 1)
    rec.recordGarbageDropped(0, [{ value: 4, col: 0 }])
    rec.closePending(0, 10)
    expect(() =>
      rec.finish(
        { kind: 'gameover', winner: null, scores: [0], elapsedMs: 0 },
        [EMPTY10]
      )
    ).toThrow()
  })

  it('finish 後のイベントは no-op で、2 回目の finish は同じレコードを返す', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const first = rec.finish(
      { kind: 'gameover', winner: null, scores: [50], elapsedMs: 3 },
      [EMPTY10]
    )
    expect(rec.isRecording).toBe(false)
    rec.recordSpawn(0, { shape: 'single', cells: [[4, 0, 0]] })
    rec.recordLock(0, 1, 9, [{ value: 4, dCol: 0, dRow: 0 }], 50)
    const second = rec.finish(
      { kind: 'gameover', winner: null, scores: [999], elapsedMs: 9 },
      [EMPTY10]
    )
    expect(second).toBe(first)
    expect(second.moves).toHaveLength(1)
    expect(second.pieces[0]).toHaveLength(1)
    expect(rec.finishedRecord).toBe(first)
  })

  it('startGame は前の対戦の記録をリセットする', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.finish({ kind: 'gameover', winner: null, scores: [50], elapsedMs: 3 }, [
      EMPTY10,
    ])
    startSingle(rec)
    expect(rec.isRecording).toBe(true)
    const record = rec.finish(
      { kind: 'gameover', winner: null, scores: [0], elapsedMs: 0 },
      [EMPTY10]
    )
    expect(record.moves).toEqual([])
    expect(record.pieces).toEqual([[]])
  })

  it('finish は観測中の手を result.scores[player] で確定する', () => {
    const rec = new KifuRecorder()
    startVersus(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordSpawn(1, { shape: 'single', cells: [[4, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 10)
    rec.recordLock(1, 0, 9, [{ value: 4, dCol: 0, dRow: 0 }], 20)
    const record = rec.finish(
      { kind: 'win', winner: 1, scores: [110, 220], elapsedMs: 7 },
      [EMPTY10, EMPTY10]
    )
    expect(record.moves).toHaveLength(2)
    expect(record.moves.find(m => m.player === 0)!.score).toBe(100)
    expect(record.moves.find(m => m.player === 1)!.score).toBe(200)
  })
})

describe('KifuRecorder row / 封緘 (PR #171 レビュー #6 / #3)', () => {
  it('#6: recordLock のアンカー行が着手の row にそのまま残る', () => {
    const rec = new KifuRecorder()
    startSingle(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 2, 7, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const record = rec.finish(
      { kind: 'gameover', winner: null, scores: [0], elapsedMs: 0 },
      [EMPTY10]
    )
    expect(record.moves[0].row).toBe(7)
    expect(record.moves[0].col).toBe(2)
  })

  it('#3: sealPlayer は観測中の手を確定し、以後のそのプレイヤーの観測を無視する', () => {
    const rec = new KifuRecorder()
    startVersus(rec)
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordSpawn(1, { shape: 'single', cells: [[4, 0, 0]] })
    rec.recordLock(0, 0, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.recordChainStep(0, 2, 1)
    rec.sealPlayer(0, 70)
    expect(rec.isSealed(0)).toBe(true)
    expect(rec.isSealed(1)).toBe(false)
    // 封緘後の P1 の観測 (新しい手の開始・消去・スポーン) は混入しない。
    rec.recordLock(0, 1, 9, [{ value: 5, dCol: 0, dRow: 0 }], 70)
    rec.recordChainStep(0, 3, 1)
    rec.recordSpawn(0, { shape: 'single', cells: [[5, 0, 0]] })
    rec.recordLock(1, 0, 9, [{ value: 4, dCol: 0, dRow: 0 }], 0)
    const record = rec.finish(RESULT_VS, [EMPTY10, EMPTY10])
    const p1Moves = record.moves.filter(m => m.player === 0)
    expect(p1Moves).toHaveLength(1)
    expect(p1Moves[0].score).toBe(70)
    expect(p1Moves[0].cleared).toBe(2)
    expect(record.pieces[0]).toHaveLength(1)
    expect(record.moves.filter(m => m.player === 1)).toHaveLength(1)
  })
})

describe('inferPieceShape (#51)', () => {
  const cells = (list: [number, number][]): PieceCell[] =>
    list.map(([dCol, dRow]) => ({ value: 1, dCol, dRow }))

  it('5 つの正規形を識別する', () => {
    expect(inferPieceShape(cells([[0, 0]]))).toBe('single')
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [1, 0],
        ])
      )
    ).toBe('domino')
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [0, 1],
          [1, 1],
        ])
      )
    ).toBe('l')
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [0, 1],
          [-1, 1],
        ])
      )
    ).toBe('j')
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [1, 0],
          [2, 0],
        ])
      )
    ).toBe('straight')
  })

  it('セルの順序に依存しない', () => {
    expect(
      inferPieceShape(
        cells([
          [1, 1],
          [0, 0],
          [0, 1],
        ])
      )
    ).toBe('l')
  })

  it('正規形でないセル集合は single に倒れる', () => {
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [2, 0],
        ])
      )
    ).toBe('single')
    expect(
      inferPieceShape(
        cells([
          [0, 0],
          [1, 1],
        ])
      )
    ).toBe('single')
  })
})
