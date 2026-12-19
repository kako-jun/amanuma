/**
 * リプレイのハイライト検出のテスト (Issue #346、観点 HL-01〜HL-29)。
 *
 * `detectHighlights` / `sevenRunLabel` は純粋関数なので、実棋譜では
 * なく最小の偽 `KifuRecord` / `KifuSimulation` を手構築して検証する
 * (`kifu.test.ts:sampleRecord`、`replaySpawn.test.ts:baseRecord/moveOf`
 * の流儀)。HL-26〜HL-29 は時刻定義の統合観点として、実棋譜を
 * `simulateKifu` に通した結果で検証する。
 */
import { describe, expect, it } from 'vitest'
import { createInitialGameState, type GameState } from '../types/GameState'
import { CHAIN_POPUP_MIN_LEVEL } from '../game/chainPopup'
import {
  HIGHLIGHT_CHAIN_MIN_LEVEL,
  HIGHLIGHT_STEP_INTERVAL_MS,
  detectHighlights,
  sevenRunLabel,
  type ReplayHighlight,
} from './highlights'
import {
  simulateKifu,
  type ComputedMoveDetail,
  type KifuSimulation,
} from './replay'
import { clipFilename, REPLAY_STEP_INTERVAL_MS } from '../scenes/ReplayScene'
import type { KifuMove, KifuPiece, KifuRecord } from './types'

function moveOf(partial: Partial<KifuMove> = {}): KifuMove {
  return {
    player: 0,
    piece: 0,
    col: 0,
    row: 9,
    cells: [[3, 0, 0]],
    cleared: 0,
    chains: 0,
    score: 0,
    garbageSent: 0,
    garbageDropped: [],
    ...partial,
  }
}

function recordOf(moves: KifuMove[], battle = false): KifuRecord {
  const boards = battle
    ? [
        Array.from({ length: 10 }, () => '.....'),
        Array.from({ length: 10 }, () => '.....'),
      ]
    : [Array.from({ length: 10 }, () => '.....')]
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
    moves,
    result: {
      kind: battle ? 'win' : 'gameover',
      winner: battle ? 0 : null,
      scores: battle ? [0, 0] : [0],
      elapsedMs: 0,
    },
    finalBoards: boards,
  }
}

interface SimEntry {
  chains?: number
  sevenRunLengths?: number[]
  danger?: ComputedMoveDetail['dangerBeforeClear']
}

function stateWithElapsed(elapsedMs: number): GameState {
  const s = createInitialGameState()
  s.elapsedMs = elapsedMs
  return s
}

/**
 * 手ごとの材料から偽の再演結果を組み立てる。
 * snapshots は各手の直後の全プレイヤー局面で、`snapshotElapsed`
 * でプレイヤーごとに異なる elapsedMs を持たせられる。ただし
 * ハイライトの elapsedMs はスナップショットを参照せず
 * stepIndex × 800 で定義されるため、この値は「無関係であることの
 * 材料」である (HL-16 / HL-22)。
 */
function simOf(
  entries: SimEntry[],
  snapshotElapsed: number[][] = []
): KifuSimulation {
  return {
    initialStates: [stateWithElapsed(0)],
    snapshots: snapshotElapsed.map(row => row.map(stateWithElapsed)),
    finalStates: [stateWithElapsed(0)],
    computedOutcomes: entries.map(e => ({
      cleared: 0,
      chains: e.chains ?? 0,
      score: 0,
      garbageSent: 0,
      garbageDropped: [],
    })),
    moveDetails: entries.map(e => ({
      sevenRunLengths: e.sevenRunLengths ?? [],
      dangerBeforeClear: e.danger ?? null,
    })),
  }
}

const kinds = (hs: ReplayHighlight[]): string[] => hs.map(h => h.kind)

describe('detectHighlights: 連鎖 (HL-01〜HL-03)', () => {
  it('HL-01: chains=2 では chain ハイライトは出ない', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ chains: 2 }])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-02: chains=3 で 1 件、chainLevel=3、stepIndex=moveIndex+1', () => {
    const record = recordOf([moveOf(), moveOf()])
    const sim = simOf([{ chains: 0 }, { chains: 3 }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({
      kind: 'chain',
      moveIndex: 1,
      stepIndex: 2,
      chainLevel: 3,
      player: 0,
    })
  })

  it('HL-03: chains=4 でも 1 件で chainLevel=4', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ chains: 4 }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ kind: 'chain', chainLevel: 4 })
  })
})

describe('detectHighlights: セブンラン (HL-04〜HL-06)', () => {
  it('HL-04: sevenRunLengths=[] では sevenRun は出ない', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ sevenRunLengths: [] }])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-05: [3,5,4] は最大値 5 で 1 件だけ出る', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ sevenRunLengths: [3, 5, 4] }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ kind: 'sevenRun', sevenRunLength: 5 })
  })

  it('HL-06: [4] は長さ 4 で 1 件出る', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ sevenRunLengths: [4] }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ kind: 'sevenRun', sevenRunLength: 4 })
  })

  it('HL-06b: [3] (最小のセブンラン) でも 1 件出る', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ sevenRunLengths: [3] }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ kind: 'sevenRun', sevenRunLength: 3 })
  })
})

describe('detectHighlights: ピンチ脱出 DT-1 (HL-07〜HL-13)', () => {
  it('HL-07: dangerBeforeClear=null (消去なし) では overflow/topmost によらず出ない', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: null }])
    expect(kinds(detectHighlights(record, sim))).not.toContain('pinch')
  })

  it('HL-08: 消去あり + overflowCount=1 + topmostRow=3 で出る (B のみ)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 1, topmostRow: 3 } }])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-09: 消去あり + overflowCount=0 + topmostRow=0 で出る (C のみ)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 0, topmostRow: 0 } }])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-10: 消去あり + overflowCount=1 + topmostRow=0 で出る (B・C 両方)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 1, topmostRow: 0 } }])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-11: 消去あり + overflowCount=0 + topmostRow=1 では出ない', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 0, topmostRow: 1 } }])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-12: 消去あり + overflowCount=0 + topmostRow=null では出ない (C は × 扱い)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 0, topmostRow: null } }])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-13: overflowCount=2 でも pinch は 1 件だけ', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ danger: { overflowCount: 2, topmostRow: 0 } }])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0].kind).toBe('pinch')
  })
})

describe('detectHighlights: 並びと経過時間 (HL-14〜HL-18)', () => {
  it('HL-14: 同一手に 3 種類そろうと chain → sevenRun → pinch の順', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      {
        chains: 3,
        sevenRunLengths: [4],
        danger: { overflowCount: 1, topmostRow: 5 },
      },
    ])
    expect(kinds(detectHighlights(record, sim))).toEqual([
      'chain',
      'sevenRun',
      'pinch',
    ])
  })

  it('HL-15: 複数手は moveIndex 昇順に並ぶ', () => {
    const record = recordOf([moveOf(), moveOf(), moveOf()])
    const sim = simOf([{ chains: 3 }, { chains: 0 }, { chains: 5 }])
    const hs = detectHighlights(record, sim)
    expect(hs.map(h => h.moveIndex)).toEqual([0, 2])
  })

  it('HL-16: elapsedMs は stepIndex × 800 で、スナップショットの値には依存しない', () => {
    const record = recordOf([moveOf({ player: 0 })], true)
    // player=0・stepIndex=1 の手: 期待値は 1 × 800 = 800。
    const withA = detectHighlights(
      record,
      simOf([{ chains: 3 }], [[1111, 9999]])
    )
    expect(withA).toHaveLength(1)
    expect(withA[0].elapsedMs).toBe(800)
    // スナップショット値を別の値に変えても結果は同一であることまで
    // 固定する (スナップショット非依存の証明)。
    const withB = detectHighlights(record, simOf([{ chains: 3 }], [[0, 0]]))
    expect(withB).toEqual(withA)
    expect(withB[0].elapsedMs).toBe(800)
  })

  it('HL-17: 対戦で P1 の手は player=1 を持ち、elapsedMs は stepIndex × 800', () => {
    const record = recordOf([moveOf({ player: 1 })], true)
    const sim = simOf([{ chains: 4 }], [[1111, 2222]])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ player: 1, chainLevel: 4, elapsedMs: 800 })
  })

  it('HL-18: snapshots が欠落した手も elapsedMs = stepIndex × 800 で検出は行われる', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ chains: 3 }], [])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0].elapsedMs).toBe(800)
  })
})

describe('detectHighlights: 欠落と純粋性 (HL-19〜HL-23)', () => {
  it('HL-19: computedOutcomes が欠落した手はスキップされる', () => {
    const record = recordOf([moveOf(), moveOf()])
    const sim = simOf([{ chains: 0 }])
    sim.moveDetails.push({
      sevenRunLengths: [5],
      dangerBeforeClear: { overflowCount: 1, topmostRow: 0 },
    })
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-20: moveDetails が欠落した手は chain 条件を満たしてもスキップされる (現行契約)', () => {
    const record = recordOf([moveOf(), moveOf()])
    const sim = simOf([{ chains: 5 }])
    sim.computedOutcomes.push({
      cleared: 0,
      chains: 5,
      score: 0,
      garbageSent: 0,
      garbageDropped: [],
    })
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0].moveIndex).toBe(0)
  })

  it('HL-21: moves が空なら空配列', () => {
    const record = recordOf([])
    const sim = simOf([])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-22: 2 回呼んで deep-equal で、入力は不変 (決定性・純粋性)', () => {
    const record = recordOf([moveOf(), moveOf()])
    // snapshotElapsed ([100, 200] / [300, 400]) はハイライトの
    // elapsedMs (stepIndex × 800) とは無関係であることの材料:
    // 値が入っていても結果は stepIndex 由来のまま変わらない。
    const sim = simOf(
      [
        {
          chains: 3,
          sevenRunLengths: [3, 5],
          danger: { overflowCount: 1, topmostRow: 0 },
        },
        { chains: 0 },
      ],
      [
        [100, 200],
        [300, 400],
      ]
    )
    const before = JSON.stringify({ record, sim })
    const first = detectHighlights(record, sim)
    const second = detectHighlights(record, sim)
    expect(second).toEqual(first)
    expect(JSON.stringify({ record, sim })).toBe(before)
  })

  it('HL-23: HIGHLIGHT_CHAIN_MIN_LEVEL = CHAIN_POPUP_MIN_LEVEL + 1 = 3', () => {
    expect(HIGHLIGHT_CHAIN_MIN_LEVEL).toBe(CHAIN_POPUP_MIN_LEVEL + 1)
    expect(HIGHLIGHT_CHAIN_MIN_LEVEL).toBe(3)
  })
})

describe('sevenRunLabel (HL-24〜HL-25)', () => {
  it('HL-24: 3→777 / 4→7777 / 5→77777 / 6→77777 (上限 5)', () => {
    expect(sevenRunLabel(3)).toBe('777')
    expect(sevenRunLabel(4)).toBe('7777')
    expect(sevenRunLabel(5)).toBe('77777')
    expect(sevenRunLabel(6)).toBe('77777')
  })

  it("HL-25: 2→'77' / 0→'' (現行契約の固定)", () => {
    expect(sevenRunLabel(2)).toBe('77')
    expect(sevenRunLabel(0)).toBe('')
  })
})

describe('detectHighlights: 実棋譜での時刻定義の統合 (HL-26〜HL-29)', () => {
  function boardOf(rows: Record<number, string>): string[] {
    return Array.from({ length: 10 }, (_, i) => rows[i] ?? '.....')
  }

  function single(value: number): KifuPiece {
    return { shape: 'single', cells: [[value as never, 0, 0]] }
  }

  /**
   * ハイライトが step5 / step6 に連続して出る実棋譜
   * (`replayMoveDetails.test.ts` の盤面 fixture の流儀)。
   *
   * - col0 / col2 に 7 の縦ペア (row8・row9) を用意する。ペアだけ
   *   では消えない (セブンランは 3 以上、合計も 14)。
   * - 1〜4 手目は col4 へ 3 を積むだけの無害な手 (消去なし)。
   * - 5 手目で col0 のペアの上 (row7) へ 7 を置きセブンラン消去、
   *   6 手目で col2 も同様に消去する。
   * よってハイライトは sevenRun が stepIndex 5 (4000ms) と
   * stepIndex 6 (4800ms) の 2 件だけになる。
   */
  function step56Record(): KifuRecord {
    const record = recordOf([
      moveOf({ piece: 0, col: 4, row: 9, cells: [[3, 0, 0]] }),
      moveOf({ piece: 1, col: 4, row: 8, cells: [[3, 0, 0]] }),
      moveOf({ piece: 2, col: 4, row: 7, cells: [[3, 0, 0]] }),
      moveOf({ piece: 3, col: 4, row: 6, cells: [[3, 0, 0]] }),
      moveOf({ piece: 4, col: 0, row: 7, cells: [[7, 0, 0]] }),
      moveOf({ piece: 5, col: 2, row: 7, cells: [[7, 0, 0]] }),
    ])
    record.initialBoards = [boardOf({ 8: '7.7..', 9: '7.7..' })]
    record.finalBoards = record.initialBoards
    record.pieces = [
      [single(3), single(3), single(3), single(3), single(7), single(7)],
    ]
    return record
  }

  it('HL-26: 実棋譜の全ハイライトで elapsedMs === stepIndex × 800 かつ stepIndex === moveIndex + 1', async () => {
    const record = step56Record()
    const sim = await simulateKifu(record)
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(2)
    for (const h of hs) {
      expect(h.stepIndex).toBe(h.moveIndex + 1)
      expect(h.elapsedMs).toBe(h.stepIndex * 800)
    }
    expect(hs.map(h => h.stepIndex)).toEqual([5, 6])
  })

  it('HL-27: sim のスナップショットの elapsedMs は全て 0 でも、ハイライトは stepIndex × 800 (非0) になる', async () => {
    const record = step56Record()
    const sim = await simulateKifu(record)
    // 前提の固定: 再演スナップショット側の elapsedMs は全て 0
    // (ハイライト時刻の材料にはならない)。
    expect(sim.snapshots.length).toBeGreaterThan(0)
    expect(sim.snapshots.flat().every(s => s.elapsedMs === 0)).toBe(true)
    const hs = detectHighlights(record, sim)
    expect(hs.map(h => h.elapsedMs)).toEqual([4000, 4800])
    for (const h of hs) {
      expect(h.stepIndex).toBeGreaterThanOrEqual(1)
      expect(h.elapsedMs).toBeGreaterThan(0)
    }
  })

  it('HL-28: 異なる step のハイライトの clipFilename は互いに異なり、step5/step6 の組 (4000/4800ms) を含む', async () => {
    const record = step56Record()
    const sim = await simulateKifu(record)
    const hs = detectHighlights(record, sim)
    const names = hs.map(h => clipFilename(h, 'gif'))
    expect(new Set(names).size).toBe(names.length)
    // step5 = 4000ms → 0m04s0、step6 = 4800ms → 0m04s8。
    // 1/10 秒桁が無ければ両方とも 0m04s になり衝突する組である。
    expect(names).toContain('amanuma-clip-sevenRun-0m04s0.gif')
    expect(names).toContain('amanuma-clip-sevenRun-0m04s8.gif')
  })

  it('HL-29: HIGHLIGHT_STEP_INTERVAL_MS と REPLAY_STEP_INTERVAL_MS はともに 800 で一致する', () => {
    expect(HIGHLIGHT_STEP_INTERVAL_MS).toBe(800)
    expect(REPLAY_STEP_INTERVAL_MS).toBe(800)
    expect(HIGHLIGHT_STEP_INTERVAL_MS).toBe(REPLAY_STEP_INTERVAL_MS)
  })
})
