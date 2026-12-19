/**
 * リプレイのハイライト検出のテスト (Issue #346、観点 HL-01〜HL-25)。
 *
 * `detectHighlights` / `sevenRunLabel` は純粋関数なので、実棋譜では
 * なく最小の偽 `KifuRecord` / `KifuSimulation` を手構築して検証する
 * (`kifu.test.ts:sampleRecord`、`replaySpawn.test.ts:baseRecord/moveOf`
 * の流儀)。
 */
import { describe, expect, it } from 'vitest'
import { createInitialGameState, type GameState } from '../types/GameState'
import { CHAIN_POPUP_MIN_LEVEL } from '../game/chainPopup'
import {
  HIGHLIGHT_CHAIN_MIN_LEVEL,
  detectHighlights,
  sevenRunLabel,
  type ReplayHighlight,
} from './highlights'
import type { ComputedMoveDetail, KifuSimulation } from './replay'
import type { KifuMove, KifuRecord } from './types'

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
    ? [Array.from({ length: 10 }, () => '.....'), Array.from({ length: 10 }, () => '.....')]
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
  /** danger を明示的に null にしたい場合 (未指定と区別しないが意図の明示用)。 */
  hasDanger?: boolean
}

function stateWithElapsed(elapsedMs: number): GameState {
  const s = createInitialGameState()
  s.elapsedMs = elapsedMs
  return s
}

/**
 * 手ごとの材料から偽の再演結果を組み立てる。
 * snapshots は各手の直後の全プレイヤー局面で、elapsedMs は
 * プレイヤーごとに異なる値を持てる。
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
      dangerBeforeClear:
        e.danger !== undefined ? e.danger : e.hasDanger ? null : null,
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
    const sim = simOf([
      { danger: { overflowCount: 1, topmostRow: 3 } },
    ])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-09: 消去あり + overflowCount=0 + topmostRow=0 で出る (C のみ)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      { danger: { overflowCount: 0, topmostRow: 0 } },
    ])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-10: 消去あり + overflowCount=1 + topmostRow=0 で出る (B・C 両方)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      { danger: { overflowCount: 1, topmostRow: 0 } },
    ])
    expect(kinds(detectHighlights(record, sim))).toEqual(['pinch'])
  })

  it('HL-11: 消去あり + overflowCount=0 + topmostRow=1 では出ない', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      { danger: { overflowCount: 0, topmostRow: 1 } },
    ])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-12: 消去あり + overflowCount=0 + topmostRow=null では出ない (C は × 扱い)', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      { danger: { overflowCount: 0, topmostRow: null } },
    ])
    expect(detectHighlights(record, sim)).toEqual([])
  })

  it('HL-13: overflowCount=2 でも pinch は 1 件だけ', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([
      { danger: { overflowCount: 2, topmostRow: 0 } },
    ])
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

  it('HL-16: elapsedMs は snapshots[moveIndex][move.player].elapsedMs (他プレイヤーの値を使わない)', () => {
    const record = recordOf([moveOf({ player: 0 })], true)
    const sim = simOf([{ chains: 3 }], [[1111, 9999]])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0].elapsedMs).toBe(1111)
  })

  it('HL-17: 対戦で P1 の手は player=1 を持ち、相手ではなく自分のスナップショットを参照する', () => {
    const record = recordOf([moveOf({ player: 1 })], true)
    const sim = simOf([{ chains: 4 }], [[1111, 2222]])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0]).toMatchObject({ player: 1, chainLevel: 4, elapsedMs: 2222 })
  })

  it('HL-18: snapshots が欠落した手は elapsedMs=0 で検出は行われる', () => {
    const record = recordOf([moveOf()])
    const sim = simOf([{ chains: 3 }], [])
    const hs = detectHighlights(record, sim)
    expect(hs).toHaveLength(1)
    expect(hs[0].elapsedMs).toBe(0)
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
    const sim = simOf(
      [
        {
          chains: 3,
          sevenRunLengths: [3, 5],
          danger: { overflowCount: 1, topmostRow: 0 },
        },
        { chains: 0 },
      ],
      [[100, 200], [300, 400]]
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
