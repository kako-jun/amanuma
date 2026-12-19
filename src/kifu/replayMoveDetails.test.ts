/**
 * `simulateKifu` の `moveDetails` のテスト (Issue #346、観点 MD-01〜MD-10)。
 *
 * ハイライト検出の材料 (セブンラン長・最初の消去直前の危険度) が
 * 再演の過程で正しく収集されることを、手構築した最小の棋譜で検証する
 * (`replaySpawn.test.ts:baseRecord/moveOf` の流儀)。
 */
import { describe, expect, it } from 'vitest'
import { encodeBoardRows } from './boardCodec'
import { simulateKifu, verifyKifu } from './replay'
import type { KifuMove, KifuPiece, KifuRecord } from './types'

const EMPTY_ROW = '.....'

function boardOf(rows: Record<number, string>): string[] {
  return Array.from({ length: 10 }, (_, i) => rows[i] ?? EMPTY_ROW)
}

function baseRecord(overrides: Partial<KifuRecord> = {}): KifuRecord {
  const battle = overrides.battle ?? false
  const boards = battle
    ? [boardOf({}), boardOf({})]
    : [boardOf({})]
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

function single(value: number): KifuPiece {
  return { shape: 'single', cells: [[value as never, 0, 0]] }
}

function moveOf(partial: Partial<KifuMove> & { cells: KifuPiece['cells'] }): KifuMove {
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

/**
 * 2 段連鎖で 2 回セブンランが消える棋譜 (MD-03 / MD-05 / MD-10 共用)。
 *
 * 盤面 (5 列 × 10 行、row 9 が最下段):
 * - col2: row5=7, row6..8=2, row9=1 → 2+2+2+1=7 の合計グループ (1 段目)
 * - col3: row7..9=7 → セブンラン 3 (1 段目)
 * - col0/col1: row8..9=7 → 1 段目消去後の落下で row9 に 7 が 3 つ
 *   並びセブンラン 3 (2 段目)
 * 着手は col4 へ 1 を置く無害な手。
 */
function twoStepSevenRunRecord(): KifuRecord {
  return baseRecord({
    initialBoards: [
      boardOf({
        5: '..7..',
        6: '..2..',
        7: '..27.',
        8: '7727.',
        9: '7717.',
      }),
    ],
    pieces: [[single(1)]],
    moves: [moveOf({ piece: 0, col: 4, row: 9, cells: [[1, 0, 0]] })],
  })
}

describe('simulateKifu の moveDetails (Issue #346)', () => {
  it('MD-01: 消去の無い手は sevenRunLengths=[] かつ dangerBeforeClear=null', async () => {
    const record = baseRecord({
      pieces: [[single(3)]],
      moves: [moveOf({ piece: 0, col: 0, row: 9, cells: [[3, 0, 0]] })],
    })
    const sim = await simulateKifu(record)
    expect(sim.computedOutcomes[0].cleared).toBe(0)
    expect(sim.moveDetails[0]).toEqual({
      sevenRunLengths: [],
      dangerBeforeClear: null,
    })
  })

  it('MD-02: セブンラン消去の手は sevenRunLengths にその長さが入る', async () => {
    const record = baseRecord({
      initialBoards: [boardOf({ 9: '77...' })],
      pieces: [[single(7)]],
      moves: [moveOf({ piece: 0, col: 2, row: 9, cells: [[7, 0, 0]] })],
    })
    const sim = await simulateKifu(record)
    expect(sim.moveDetails[0].sevenRunLengths).toEqual([3])
    expect(sim.moveDetails[0].dangerBeforeClear).not.toBeNull()
  })

  it('MD-03: 複数ステップ・複数グループのセブンランが消去順に全て集まる', async () => {
    const sim = await simulateKifu(twoStepSevenRunRecord())
    // 1 段目 (col3 の縦ラン) → 2 段目 (row9 の横ラン) の順に 3, 3。
    expect(sim.moveDetails[0].sevenRunLengths).toEqual([3, 3])
    expect(sim.computedOutcomes[0].chains).toBe(2)
  })

  it('MD-04: 合計 7 グループ (isSevenRun でない消去) は sevenRunLengths に集まらない', async () => {
    const record = baseRecord({
      initialBoards: [boardOf({ 9: '6....' })],
      pieces: [[single(1)]],
      moves: [moveOf({ piece: 0, col: 1, row: 9, cells: [[1, 0, 0]] })],
    })
    const sim = await simulateKifu(record)
    expect(sim.computedOutcomes[0].cleared).toBe(2)
    expect(sim.moveDetails[0].sevenRunLengths).toEqual([])
    expect(sim.moveDetails[0].dangerBeforeClear).not.toBeNull()
  })

  it('MD-05: dangerBeforeClear は最初の消去直前の盤面で取られ、2 段目以降で上書きされない', async () => {
    const sim = await simulateKifu(twoStepSevenRunRecord())
    // 最初の消去直前は col2 の row5 が最上段。2 段目の時点では
    // 盤面は row8 以降まで下がっているため、上書きされていれば
    // topmostRow は 5 にならない。
    expect(sim.moveDetails[0].dangerBeforeClear).toEqual({
      overflowCount: 0,
      topmostRow: 5,
    })
  })

  it('MD-06: お邪魔 settle 連鎖で初めて消えた手は、その時点 (お邪魔配置後) が dangerBeforeClear になる', async () => {
    // 初手の連鎖では消えず、お邪魔 5 が col1 (row9=2 の上 = row8) へ
    // 落ちて初めて 5+2=7 で消える。配置前の最上段は row9 だが、
    // 配置後は row8 が最上段になる。
    const record = baseRecord({
      initialBoards: [boardOf({ 9: '62...' })],
      pieces: [[single(3)]],
      moves: [
        moveOf({
          piece: 0,
          col: 4,
          row: 9,
          cells: [[3, 0, 0]],
          garbageDropped: [[[5, 1]]],
        }),
      ],
    })
    const sim = await simulateKifu(record)
    expect(sim.computedOutcomes[0].cleared).toBe(2)
    expect(sim.moveDetails[0].dangerBeforeClear).toEqual({
      overflowCount: 0,
      topmostRow: 8,
    })
  })

  it('MD-07: overflowCount が実数と一致し、はみ出し未設定では 0', async () => {
    const withOverflow = baseRecord({
      initialBoards: [['1....', ...boardOf({ 9: '6....' })]],
      pieces: [[single(1)]],
      moves: [moveOf({ piece: 0, col: 1, row: 9, cells: [[1, 0, 0]] })],
    })
    const simA = await simulateKifu(withOverflow)
    expect(simA.moveDetails[0].dangerBeforeClear?.overflowCount).toBe(1)

    const withoutOverflow = baseRecord({
      initialBoards: [boardOf({ 9: '6....' })],
      pieces: [[single(1)]],
      moves: [moveOf({ piece: 0, col: 1, row: 9, cells: [[1, 0, 0]] })],
    })
    const simB = await simulateKifu(withoutOverflow)
    expect(simB.moveDetails[0].dangerBeforeClear?.overflowCount).toBe(0)
  })

  it('MD-08: topmostRow はその手のプレイヤーの盤面だけが対象 (対戦)', async () => {
    // P0 の盤面は row0 まで積み上がっているが、P1 の手の危険度は
    // P1 の盤面 (最上段 row9) で測る。
    const record = baseRecord({
      battle: true,
      initialBoards: [boardOf({ 0: '1....' }), boardOf({ 9: '6....' })],
      pieces: [[], [single(1)]],
      moves: [
        moveOf({
          player: 1,
          piece: 0,
          col: 1,
          row: 9,
          cells: [[1, 0, 0]],
        }),
      ],
    })
    const sim = await simulateKifu(record)
    expect(sim.moveDetails[0].dangerBeforeClear).toEqual({
      overflowCount: 0,
      topmostRow: 9,
    })
  })

  it('MD-09: moveDetails は moves と同じ長さ・順序で、verifyKifu の照合結果は従来通り', async () => {
    // 再演結果から記録値を組み立てた棋譜は、従来通り照合が ok に
    // なる (moveDetails の追加が照合契約を変えていないこと)。
    const record = twoStepSevenRunRecord()
    const sim0 = await simulateKifu(record)
    record.moves[0].cleared = sim0.computedOutcomes[0].cleared
    record.moves[0].chains = sim0.computedOutcomes[0].chains
    record.moves[0].score = sim0.computedOutcomes[0].score
    record.moves[0].garbageSent = sim0.computedOutcomes[0].garbageSent
    record.finalBoards = [encodeBoardRows(sim0.finalStates[0])]
    record.result.scores = [sim0.finalStates[0].score]

    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(true)
    const sim = verification.simulation
    expect(sim.moveDetails).toHaveLength(record.moves.length)
    expect(sim.moveDetails[0].sevenRunLengths).toEqual([3, 3])
    expect(sim.moveDetails[0].dangerBeforeClear).toEqual({
      overflowCount: 0,
      topmostRow: 5,
    })
  })

  it('MD-10: 同じ棋譜を 2 回 simulateKifu すると moveDetails 含め deep-equal (決定性)', async () => {
    const record = twoStepSevenRunRecord()
    const first = await simulateKifu(record)
    const second = await simulateKifu(record)
    expect(second.moveDetails).toEqual(first.moveDetails)
    expect(second.computedOutcomes).toEqual(first.computedOutcomes)
  })
})
