/**
 * 棋譜リプレイのスポーン復元テスト (Issue #199、観点 A)。
 *
 * `simulateKifu` が初期局面と各スナップショットへ載せる落下ピース /
 * Next キュー (applySpawnedPieces) と、終端 (クリア / 水面ルール
 * gameover) でスポーン復元が起きないことを固定する。
 */
import { describe, expect, it } from 'vitest'
import { SPAWN_ROW, spawnColumn } from '../game/spawn'
import { anchorCellValue, pieceMaxDRow, pieceSpawnColumn } from '../game/piece'
import type { FallingBlock, QueuedPiece } from '../types/GameState'
import { simulateKifu } from './replay'
import type { KifuMove, KifuPiece, KifuRecord } from './types'

const EMPTY_BOARD: string[] = Array.from({ length: 10 }, () => '.....')

const P0: KifuPiece = {
  shape: 'domino',
  cells: [
    [2, 0, 0],
    [3, 1, 0],
  ],
}
const P1: KifuPiece = { shape: 'single', cells: [[5, 0, 0]] }
const P2: KifuPiece = {
  shape: 'l',
  cells: [
    [1, 0, 0],
    [2, 0, 1],
    [3, 1, 1],
  ],
}
const P3: KifuPiece = { shape: 'single', cells: [[4, 0, 0]] }

function queuedOf(piece: KifuPiece): QueuedPiece {
  return {
    shape: piece.shape,
    cells: piece.cells.map(([value, dCol, dRow]) => ({ value, dCol, dRow })),
  }
}

/** applySpawnedPieces が作るはずの落下ピース (実プレイのスポーン規則)。 */
function fallingOf(piece: KifuPiece, cols: number): FallingBlock {
  const cells = queuedOf(piece).cells
  return {
    value: anchorCellValue(cells),
    col: pieceSpawnColumn(cols, cells, spawnColumn(cols)),
    row: SPAWN_ROW - pieceMaxDRow(cells),
    velocity: 0,
    cells,
  }
}

function baseRecord(overrides: Partial<KifuRecord> = {}): KifuRecord {
  const battle = overrides.battle ?? false
  const boards = battle ? [EMPTY_BOARD, EMPTY_BOARD] : [EMPTY_BOARD]
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt: '2026-12-12T01:30:00.000Z',
    mode: 'scoreAttack',
    difficulty: 'normal',
    battle,
    cols: 5,
    rows: 10,
    initialBoards: boards,
    pieces: battle ? [[], []] : [[]],
    moves: [],
    result: {
      kind: battle ? 'win' : 'gameover',
      winner: battle ? 0 : null,
      scores: battle ? [0, 0] : [0],
      elapsedMs: 0,
    },
    finalBoards: boards,
    ...overrides,
  }
}

function moveOf(
  partial: Partial<KifuMove> & { cells: KifuPiece['cells'] }
): KifuMove {
  return {
    player: 0,
    piece: 0,
    col: 0,
    row: 9,
    cleared: 0,
    chains: 0,
    score: 0,
    garbageSent: 0,
    garbageDropped: [],
    ...partial,
  }
}

/** P0 (domino 2+3) を最下段左端へ置く非終端の手 (合計 5 で消えない)。 */
const DOMINO_MOVE = moveOf({ piece: 0, col: 0, row: 9, cells: P0.cells })

describe('simulateKifu のスポーン復元 (Issue #199)', () => {
  it('A1: 初期局面の fallingBlock は pieces[0] の変換、nextBlocks は pieces[1..2] のキュー変換', async () => {
    const record = baseRecord({ pieces: [[P0, P1, P2, P3]] })
    const sim = await simulateKifu(record)
    const initial = sim.initialStates[0]
    // 多セルピース (domino) を含む変換であること。
    expect(P0.cells.length).toBeGreaterThan(1)
    expect(initial.fallingBlock).toEqual(fallingOf(P0, record.cols))
    expect(initial.fallingBlock?.cells).toEqual(queuedOf(P0).cells)
    expect(initial.fallingBlock?.value).toBe(
      anchorCellValue(queuedOf(P0).cells)
    )
    expect(initial.nextBlocks).toEqual([queuedOf(P1), queuedOf(P2)])
  })

  it('A2: P0 の非終端の 1 手後、fallingBlock は p1、nextBlocks は [p2, p3] になる', async () => {
    const record = baseRecord({
      pieces: [[P0, P1, P2, P3]],
      moves: [DOMINO_MOVE],
    })
    const sim = await simulateKifu(record)
    const snap = sim.snapshots[0][0]
    expect(snap.status).toBe('playing')
    expect(snap.fallingBlock).toEqual(fallingOf(P1, record.cols))
    expect(snap.nextBlocks).toEqual([queuedOf(P2), queuedOf(P3)])
  })

  it('A3: 対戦で P0 だけが着手した場合、P1 の fallingBlock / nextBlocks は初期のまま保持される', async () => {
    const q0: KifuPiece = { shape: 'single', cells: [[6, 0, 0]] }
    const q1: KifuPiece = { shape: 'single', cells: [[1, 0, 0]] }
    const q2: KifuPiece = { shape: 'single', cells: [[2, 0, 0]] }
    const record = baseRecord({
      battle: true,
      pieces: [
        [P0, P1],
        [q0, q1, q2],
      ],
      moves: [DOMINO_MOVE],
    })
    const sim = await simulateKifu(record)
    const p1Initial = sim.initialStates[1]
    expect(p1Initial.fallingBlock).toEqual(fallingOf(q0, record.cols))
    expect(p1Initial.nextBlocks).toEqual([queuedOf(q1), queuedOf(q2)])
    const p1Snap = sim.snapshots[0][1]
    expect(p1Snap.fallingBlock).toEqual(p1Initial.fallingBlock)
    expect(p1Snap.nextBlocks).toEqual(p1Initial.nextBlocks)
  })

  it('A4: ピースが末尾で尽きたら nextBlocks は残数ちょうど (捏造しない)', async () => {
    const record = baseRecord({
      pieces: [[P0, P1]],
      moves: [DOMINO_MOVE],
    })
    const sim = await simulateKifu(record)
    // 初期: falling = p0、キューは残り 1 個 (p1) だけ。
    expect(sim.initialStates[0].nextBlocks).toHaveLength(1)
    expect(sim.initialStates[0].nextBlocks).toEqual([queuedOf(P1)])
    // 1 手後: falling = p1、キューは残り 0 個。
    const snap = sim.snapshots[0][0]
    expect(snap.fallingBlock).toEqual(fallingOf(P1, record.cols))
    expect(snap.nextBlocks).toHaveLength(0)
    expect(snap.nextBlocks).toEqual([])
  })

  it('A5: タイムアタックのクリア手では最終スナップショットが cleared で fallingBlock は null', async () => {
    const seven: KifuPiece = { shape: 'single', cells: [[7, 0, 0]] }
    const board = [...EMPTY_BOARD.slice(0, 9), '77...']
    const record = baseRecord({
      mode: 'timeAttack',
      initialBoards: [board],
      pieces: [[seven, P1]],
      moves: [moveOf({ piece: 0, col: 2, row: 9, cells: seven.cells })],
      result: { kind: 'timeAttack', winner: null, scores: [600], elapsedMs: 1 },
    })
    const sim = await simulateKifu(record)
    const final = sim.snapshots[0][0]
    expect(final.status).toBe('cleared')
    expect(final.fallingBlock).toBeNull()
    // 注: 終端ステップで nextBlocks が空になることは仕様外 (コードは
    // 着手前のキューをそのまま残す) ため、ここでは assert しない。
  })

  it('A6: 水面ルール終端 — はみ出しが残る手は gameover で fallingBlock は null、はみ出しは保持される', async () => {
    const seven: KifuPiece = { shape: 'single', cells: [[7, 0, 0]] }
    const fullCol = Array.from({ length: 10 }, () => '2....')
    const record = baseRecord({
      initialBoards: [fullCol],
      pieces: [[seven, P1]],
      moves: [moveOf({ piece: 0, col: 0, row: -1, cells: seven.cells })],
    })
    const sim = await simulateKifu(record)
    const final = sim.snapshots[0][0]
    expect(final.status).toBe('gameover')
    expect(final.fallingBlock).toBeNull()
    expect(final.overflowCells).toEqual([{ value: 7, col: 0, row: -1 }])
  })

  it('A7: はみ出しが連鎖で解消する手は playing のままで、スポーン復元も起きる', async () => {
    const three: KifuPiece = { shape: 'single', cells: [[3, 0, 0]] }
    // (0, 0) の 4 と、はみ出しの 3 が縦に並んで合計 7 で消える。
    const board = ['4....', ...EMPTY_BOARD.slice(0, 9)]
    const record = baseRecord({
      initialBoards: [board],
      pieces: [[three, P1, P2]],
      moves: [moveOf({ piece: 0, col: 0, row: -1, cells: three.cells })],
    })
    const sim = await simulateKifu(record)
    const snap = sim.snapshots[0][0]
    expect(snap.status).toBe('playing')
    expect(snap.overflowCells ?? []).toHaveLength(0)
    expect(snap.fallingBlock).toEqual(fallingOf(P1, record.cols))
    expect(snap.nextBlocks).toEqual([queuedOf(P2)])
  })

  it('A7b: 通常の非終端の手でも playing のままでスポーン復元が起きる', async () => {
    const record = baseRecord({
      pieces: [[P0, P1, P2]],
      moves: [DOMINO_MOVE],
    })
    const sim = await simulateKifu(record)
    const snap = sim.snapshots[0][0]
    expect(snap.status).toBe('playing')
    expect(snap.fallingBlock).toEqual(fallingOf(P1, record.cols))
    expect(snap.nextBlocks).toEqual([queuedOf(P2)])
  })
})
