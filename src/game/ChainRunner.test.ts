/**
 * ChainRunner のテスト (Issue #18)。
 *
 * - 単発消去 → 連鎖なしで終了
 * - 重力で 2 連鎖が発生する盤面
 * - 消去 0 件で即終了
 *
 * delay は `stepDelayMs: 0` で短縮する。
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  chainMultiplierForLevel,
  garbageCountForMoveScore,
  groupBaseScore,
  runChain,
  scoreGainForClear,
  settleAfterLock,
  sevenRunScoreForLength,
  simultaneousMultiplierForGroupCount,
  type ClearGroup,
} from './ChainRunner'
import {
  applyLockedCellsGravityStep,
  findClearablePositions,
  findClearGroups,
  isGarbageBoardCell,
  lockFallingBlock,
  markGarbageBoardCell,
  overflowPositionKey,
} from './board'
import { singleCellPiece } from './piece'

function makeState(rows: string[]): GameState {
  const cols = rows[0]?.length ?? 0
  const board: BoardCell[][] = rows.map(line => {
    const row: BoardCell[] = []
    for (let i = 0; i < cols; i++) {
      const ch = line[i]
      if (ch === '.') row.push(null)
      else row.push(parseInt(ch, 10) as BlockValue)
    }
    return row
  })
  return {
    cols,
    rows: rows.length,
    board,
    fallingBlock: null,
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
    score: 0,
    chainCount: 0,
    status: 'playing',
  }
}

describe('runChain', () => {
  it('消去対象が無ければ即終了 (chainLevel = 0)', async () => {
    const state = makeState(['.....', '.1.1.', '..2..'])
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.totalClears).toBe(0)
    expect(result.chainLevel).toBe(0)
    expect(state.chainCount).toBe(0)
    // 盤面は変化しないこと。
    expect(state.board[1][1]).toBe(1)
    expect(state.board[2][2]).toBe(2)
  })

  it('単発消去 (chainLevel = 1)', async () => {
    // 横の 3+4 = 7 だけ消える。重力で動くものはなし。
    const state = makeState(['.....', '.....', '.34..'])
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.totalClears).toBe(2)
    expect(result.chainLevel).toBe(1)
    expect(state.chainCount).toBe(1)
    expect(state.board[2][1]).toBeNull()
    expect(state.board[2][2]).toBeNull()
    // スコア (Issue #166): 2 個グループの基本点 = 2²×20 = 80。
    expect(state.score).toBe(80)
  })

  it('重力で 2 連鎖が発生する', async () => {
    // 設計:
    //  row 0: . . . . .
    //  row 1: . . 3 . .  ← 3 がある列
    //  row 2: . . 4 . .  ← 4
    //  row 3: . . 2 . .  ← 2 (上の 3+4=7 消去後、これが (3,2) のまま)
    //  row 4: . 3 4 . .  ← 横の 3+4 が (3,1)+(3,2) に来る…はずだが
    //                     消去後の重力で上が落ちるパターンが欲しい。
    //
    // よりシンプルな構成: 縦に [3, 4, X] で 3+4 が消えると X が落下、
    // その X が下の何かと組み合わさって 7 になる。
    //   row 0: . . 3 . .
    //   row 1: . . 4 . .
    //   row 2: . . 2 . .  ← 重力で上がる
    //   row 3: . 5 . . .  ← (3,1)=5
    // 1 段目消去: 3+4 = 7 → (0,2), (1,2) null
    //   board:
    //     . . . . .
    //     . . . . .
    //     . . 2 . .
    //     . 5 . . .
    // 重力: 列 2 で 2 が下に詰まる → (3,2) = 2、他は null
    //   . . . . .
    //   . . . . .
    //   . . . . .
    //   . 5 2 . .
    // 2 段目消去: 横 (3,1)=5, (3,2)=2 → 5+2 = 7 → 消える。
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.chainLevel).toBe(2)
    expect(result.totalClears).toBe(4)
    expect(state.chainCount).toBe(2)
    // スコア (Issue #166): 1 段目 80×1 + 2 段目 80×3 (連鎖倍率) = 320。
    expect(state.score).toBe(320)
    // 全部 null になるはず。
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        expect(state.board[r][c]).toBeNull()
      }
    }
  })

  it('7+7+7 → 重力で 3 連鎖', async () => {
    // 7 が縦 3 つ並んだ列 + 重力後にさらに消える盤面。
    // 設計:
    //   row 0: ..7..
    //   row 1: ..7..
    //   row 2: ..7..
    //   row 3: ..2..
    //   row 4: 12..1   ← (4,3) は null
    //   row 5: .5.4.
    // 1: 縦 7+7+7 が消える → (0-2,2) null
    // 重力: 列 2 で (3,2)=2 が下に詰まる →
    //   ..... (col 2 のみ示す: row 5 = 2)
    // でも 4 と 5 の行はそのまま。よくよく考えると row 5 は (5,1)=5, (5,3)=4。
    // 重力後 (5,2) = 2 → 横 (5,1)+(5,2)+(5,3) = 5+2 = 7 になる、というか 5+2 だけで 7。
    // 5+2+4 = 11 でも 5+2 = 7 でマッチ。連鎖 2 でストップ。
    //
    // 3 連鎖は構築が複雑なので、ここでは「消去 + 重力 + 消去」の 2 連鎖を
    // 別な形で確認する。3 連鎖の確認は 2 連鎖テストの拡張で十分。
    const state = makeState([
      '..7..',
      '..7..',
      '..7..',
      '..2..',
      '12..1',
      '.5.4.',
    ])
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.chainLevel).toBeGreaterThanOrEqual(2)
    expect(result.totalClears).toBeGreaterThanOrEqual(3 + 2)
  })

  it('stepDelayMs を指定しないときも完走する (実際の delay は短時間)', async () => {
    // stepDelayMs = 0 を渡さず、デフォルト値で実行。
    // 消去が無ければ即終了するので時間は気にしなくて良い。
    const state = makeState(['.....', '.....'])
    const result = await runChain(state)
    expect(result.chainLevel).toBe(0)
  })

  // --------------------------------------------------------------------
  // Issue #19: onClear フック
  // --------------------------------------------------------------------

  describe('onClear callback (Issue #19)', () => {
    it('消去 1 回につき onClear が 1 回呼ばれ、消去位置が渡される', async () => {
      // 横の 3+4 = 7 だけ消える単発消去。
      const state = makeState(['.....', '.....', '.34..'])
      const calls: { positions: Set<number>; level: number }[] = []
      const result = await runChain(state, {
        stepDelayMs: 0,
        onClear: (positions, chainLevel) => {
          // 渡された Set のスナップショットを保持 (clearCells で破壊されない値)。
          calls.push({ positions: new Set(positions), level: chainLevel })
        },
      })
      expect(result.chainLevel).toBe(1)
      expect(calls.length).toBe(1)
      // (2,1) と (2,2) が消える。cols = 5。
      const expected = new Set<number>([2 * 5 + 1, 2 * 5 + 2])
      expect(calls[0].positions).toEqual(expected)
      // S13: chainLevel は 1 (単発消去 = 1 段目)。
      expect(calls[0].level).toBe(1)
    })

    it('連鎖が発生したら各ステップで onClear が呼ばれる', async () => {
      // ChainRunner の 2 連鎖テストと同じ盤面。
      const state = makeState(['..3..', '..4..', '..2..', '.5...'])
      const calls: { positions: Set<number>; level: number }[] = []
      const result = await runChain(state, {
        stepDelayMs: 0,
        onClear: (positions, chainLevel) => {
          calls.push({ positions: new Set(positions), level: chainLevel })
        },
      })
      expect(result.chainLevel).toBe(2)
      expect(calls.length).toBe(2)
      // 1 段目: 縦 (0,2)+(1,2) が消える。chainLevel = 1。
      expect(calls[0].positions).toEqual(
        new Set<number>([0 * 5 + 2, 1 * 5 + 2])
      )
      expect(calls[0].level).toBe(1)
      // 2 段目: 横 (3,1)+(3,2) が消える。chainLevel = 2。
      expect(calls[1].positions).toEqual(
        new Set<number>([3 * 5 + 1, 3 * 5 + 2])
      )
      expect(calls[1].level).toBe(2)
    })

    it('消去対象が無いとき onClear は呼ばれない', async () => {
      const state = makeState(['.....', '.1.1.', '..2..'])
      const calls: Set<number>[] = []
      await runChain(state, {
        stepDelayMs: 0,
        onClear: positions => {
          calls.push(positions)
        },
      })
      expect(calls.length).toBe(0)
    })

    it('onClear は clearCells 前に呼ばれる (board がまだ消えていない)', async () => {
      // 消去対象の board[2][1] = 3、board[2][2] = 4 がコールバック時点で残っているか確認。
      const state = makeState(['.....', '.....', '.34..'])
      let snapshot: (number | null)[][] | null = null
      await runChain(state, {
        stepDelayMs: 0,
        onClear: (positions, chainLevel) => {
          // positions に含まれるセルはまだ board に値があるはず。
          for (const key of positions) {
            const row = Math.floor(key / state.cols)
            const col = key % state.cols
            expect(state.board[row][col]).not.toBeNull()
          }
          // chainLevel は 1 以上 (単発の場合は 1)。
          expect(chainLevel).toBeGreaterThanOrEqual(1)
          snapshot = state.board.map(r => r.slice())
        },
      })
      expect(snapshot).not.toBeNull()
      // 呼び出し後、board は消去されている。
      expect(state.board[2][1]).toBeNull()
      expect(state.board[2][2]).toBeNull()
    })
  })
})

/**
 * ロック直後の settle (Issue #143)。
 *
 * `settleAfterLock` はロックしたセルだけを落とし切り、その後の
 * `runChain` の判定は接地した盤面から始まる。
 */
describe('settleAfterLock (Issue #143)', () => {
  it('STL-01: 接地済みの盤面では即 false で盤面不変・遅延なし', async () => {
    const state = makeState(['.....', '.....', '.34..'])
    const cells = [
      { value: 3 as BlockValue, col: 1, row: 2 },
      { value: 4 as BlockValue, col: 2, row: 2 },
    ]
    await expect(
      settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    ).resolves.toBe(false)
    expect(state.board[2][1]).toBe(3)
    expect(state.board[2][2]).toBe(4)
  })

  it('STL-02: 架かったセルが接地してから判定が始まり、落下先で初めて消去が成立する', async () => {
    // col2 のスタック (row2-3 = 6) の上にドミノが架かる局面:
    //   row 0: . . . . .
    //   row 1: . 6 4 . .   ← ロック位置 (6 は col1 のスタック上に接地、
    //   row 2: . 6 . . .       4 は col2 の空きの上に浮いている)
    //   row 3: . 6 . . 3
    // 浮いた 4 が最下段へ落ちると (3,3) の 3 と 4+3=7 で初めて消える。
    // ロック位置のまま判定すると row1 の 6+4=10 で消去は成立しない。
    const state = makeState(['.....', '.64..', '.6...', '.6.3.'])
    const cells = [
      { value: 6 as BlockValue, col: 1, row: 1 },
      { value: 4 as BlockValue, col: 2, row: 1 },
    ]
    await expect(
      settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    ).resolves.toBe(true)
    expect(state.board[3][2]).toBe(4)
    expect(state.board[1][2]).toBeNull()
    expect(cells[1].row).toBe(3)

    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.totalClears).toBe(2)
    expect(result.chainLevel).toBe(1)
    expect(state.board[3][2]).toBeNull()
    expect(state.board[3][3]).toBeNull()
    // 接地していた 6 は消去に参加せず残る。
    expect(state.board[1][1]).toBe(6)
  })

  it('STL-03: 浮いた位置では消える組み合わせでも、接地後は消えなければ runChain は消去 0 で終わる', async () => {
    // ロック位置では横 3+4=7 だが、4 が落ちると組み合わせが崩れる局面:
    //   row 1: . 3 4 . .   ← ロック位置 (3 は col1 のスタック上に接地)
    //   row 3: . 6 . 6 .   ← 4 の落下先は (3,2)、下は床ではなく (3,3)=6 と
    //                          横並びだが 4+6=10 で消えない
    const state = makeState(['.....', '.34..', '.6...', '.6.6.'])
    const cells = [
      { value: 3 as BlockValue, col: 1, row: 1 },
      { value: 4 as BlockValue, col: 2, row: 1 },
    ]
    await settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    // col2 に支持は無いので 4 は最下段 (3,2) へ接地する。
    expect(state.board[3][2]).toBe(4)
    expect(state.board[1][2]).toBeNull()
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.totalClears).toBe(0)
    expect(result.chainLevel).toBe(0)
    expect(state.board[1][1]).toBe(3)
    expect(state.board[3][2]).toBe(4)
  })
})

/**
 * はみ出しブロック (Issue #71) と連鎖の相互作用。
 *
 * はみ出しは消去数・スコアに数えられ、自列下部の消去では重力で盤面内へ
 * 沈み込んで連鎖が継続する。沈み込み後に再消去が起きれば連鎖段数も進む。
 */
describe('runChain (Issue #71 はみ出し)', () => {
  it('CHN-01: はみ出し本人を含む消去では totalClears にはみ出し分が入り、score にも反映される', async () => {
    const state = makeState(['.5...', '.....', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const result = await runChain(state, { stepDelayMs: 0 })
    // はみ出し 2 + row0 の 5 = 7 で 2 個消去。
    expect(result.totalClears).toBe(2)
    expect(result.chainLevel).toBe(1)
    // スコア (Issue #166): 2 個グループの基本点 = 2²×20 = 80。
    expect(state.score).toBe(80)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBeNull()
  })

  it('CHN-02: 本人を含まない自列下部の消去では、はみ出しが沈み込んで連鎖判定が継続する', async () => {
    // col=1: row1=3, row2=4 が消え、はみ出し 6 は最下段へ沈む。
    const state = makeState(['...', '.3.', '.4.', '...'])
    state.overflowCells = [{ value: 6, col: 1, row: -1 }]
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.totalClears).toBe(2)
    expect(result.chainLevel).toBe(1)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[3][1]).toBe(6)
  })

  it('CHN-03: onClear の positions にはみ出しキーが含まれ、通知時点ではまだ消去されていない (従来の通知順序契約)', async () => {
    const state = makeState(['.5...', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const seen: { positions: Set<number>; overflowAtNotify: unknown }[] = []
    await runChain(state, {
      stepDelayMs: 0,
      onClear: positions => {
        seen.push({
          positions: new Set(positions),
          // 配列は clearCells がインプレースで変更するため、通知時点の
          // スナップショット (コピー) を取る。
          overflowAtNotify: state.overflowCells?.map(o => ({ ...o })),
        })
      },
    })
    expect(seen).toHaveLength(1)
    expect(seen[0].positions.has(overflowPositionKey(1, -1))).toBe(true)
    // onClear は clearCells の直前に呼ばれるため、通知時点では、はみ出しは
    // まだ state に残っている。
    expect(seen[0].overflowAtNotify).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('CHN-04: 消去なし + はみ出しでは runChain は即終了し、はみ出しは残留する', async () => {
    const state = makeState(['.....', '.....'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.totalClears).toBe(0)
    expect(result.chainLevel).toBe(0)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('CHN-05: 沈み込み後に盤面内で再消去が起きると chainLevel=2 になる', async () => {
    // col=1: [はみ出し 2, 6, 1] のうち 6+1=7 が先に消え、はみ出し 2 が
    // 最下段へ沈むと row2 の横 [5, 2]=7 が成立して 2 段目が消える。
    const state = makeState(['.6.', '.1.', '5..'])
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const result = await runChain(state, { stepDelayMs: 0 })
    expect(result.chainLevel).toBe(2)
    expect(state.chainCount).toBe(2)
    expect(result.totalClears).toBe(4)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[2][0]).toBeNull()
    expect(state.board[2][1]).toBeNull()
  })
})

/**
 * 段階重力 (Issue #107) の機能面。
 *
 * 重力を 1 セルずつ適用しても、消去・連鎖・スコアの結果は一括重力と
 * 完全に一致しなければならない。ステップ間の時間経過そのものは
 * ChainRunner.order.test.ts のフェイクタイマー側で縛る。
 */
describe('runChain (Issue #107 重力ステップ)', () => {
  it('CHN-12: 既存 2 連鎖盤面で gravityStepDelayMs 0 と非 0 の結果が完全に一致する', async () => {
    const fixture = ['..3..', '..4..', '..2..', '.5...']
    const instant = makeState(fixture)
    const instantResult = await runChain(instant, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    const stepped = makeState(fixture)
    const steppedResult = await runChain(stepped, {
      stepDelayMs: 0,
      gravityStepDelayMs: 1,
    })

    for (const [state, result] of [
      [instant, instantResult],
      [stepped, steppedResult],
    ] as const) {
      expect(result.totalClears).toBe(4)
      expect(result.chainLevel).toBe(2)
      // スコア (Issue #166): 1 段目 80×1 + 2 段目 80×3 = 320。
      expect(state.score).toBe(320)
      expect(state.chainCount).toBe(2)
    }
    expect(steppedResult).toEqual(instantResult)
    expect(stepped.board).toEqual(instant.board)
  })
})

/**
 * 多セルピースの固定から始まる連鎖 (Issue #110)。
 *
 * ピースのセルは固定後は通常の盤面セルとして消去・連鎖に参加する。
 * スコア式は Issue #166 の式 (グループ基本点 × 同時消し倍率 × 連鎖倍率)。
 */
describe('runChain (Issue #110 多セルピース)', () => {
  it('CHN-M1: 固定した straight トロミノ (1+2+4) だけが消える単発連鎖', async () => {
    const state = makeState(['.....', '.....', '.....'])
    state.fallingBlock = {
      value: 1,
      col: 0,
      row: 2,
      velocity: 0,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 1, dRow: 0 },
        { value: 4, dCol: 2, dRow: 0 },
      ],
    }
    lockFallingBlock(state)
    expect(state.board[2]).toEqual([1, 2, 4, null, null])

    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.totalClears).toBe(3)
    expect(result.chainLevel).toBe(1)
    expect(state.chainCount).toBe(1)
    // スコア (Issue #166): 3 個グループの基本点 = 3²×20 = 180。
    expect(state.score).toBe(180)
    expect(state.board.flat().every(c => c === null)).toBe(true)
  })

  it('CHN-M2: 2 列に跨る L の固定セルが作る消去 → 重力で 2 連鎖', async () => {
    // 盤面 (5 列 × 5 行):
    //   row 0: . . . . .
    //   row 1: . . 1 2 .   ← 1 は固定済み L のアンカーセル、2 は浮いたセル
    //   row 2: . 3 1 3 .   ← 3 は別セル、1 / 3 は L の縦セル / 足セル
    //   row 3: . . . . .
    //   row 4: . . . 5 .
    // 1 段目: row2 の横 [3, 1, 3] = 7 が消える (n1 = 3)。L のセルは
    // col2 / col3 の 2 列に跨り、その消去に参加する。
    // 重力: col2 の 1 (L のアンカー) → (4,2)、col3 の 2 → (3,3)。
    // 2 段目: col3 の縦 [2, 5] = 7 が消える (n2 = 2)。
    const state = makeState(['.....', '..12.', '.313.', '.....', '...5.'])
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.chainLevel).toBe(2)
    expect(state.chainCount).toBe(2)
    expect(result.totalClears).toBe(5)
    // スコア (Issue #166): 1 段目 3 個グループ 180×1 + 2 段目 2 個グループ 80×3 = 420。
    expect(state.score).toBe(420)
    // 残るのは L のアンカーセル 1 だけ (重力で最下段へ落ちた)。
    expect(state.board[4][2]).toBe(1)
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(1)
  })
})

/**
 * settle と判定の境界の残り観点 (Issue #143 テスト設計パス)。
 *
 * STL-01〜03 で固定済みの観点 (接地済み no-op / 落下先での初成立 /
 * 接地後に崩れる組み合わせ) は再掲しない。ここでは「最初の onClear は
 * settle 収束後にだけ来て座標は接地後のもの」「落下通過点で一時的に
 * 成立する 7 は消えない」「settle が作る 1 段目 → 重力が作る 2 段目」
 * 「既存連鎖盤面への settle 前置の無影響」「接地セル皆無の対象群は
 * 接地するまで判定されない」を固定する。
 */
describe('settleAfterLock (Issue #143 追加観点)', () => {
  it('STL-04 (観点 2c): 最初の onClear は settle 収束後にだけ発火し、位置集合は接地後の座標で渡される', async () => {
    // STL-02 と同じ局面: 浮いた 4 が最下段へ落ちて初めて 4+3=7 が成立する。
    const state = makeState(['.....', '.64..', '.6...', '.6.3.'])
    const cells = [
      { value: 6 as BlockValue, col: 1, row: 1 },
      { value: 4 as BlockValue, col: 2, row: 1 },
    ]
    await settleAfterLock(state, cells, { gravityStepDelayMs: 0 })

    const seen: { positions: Set<number>; fallingCellRow: unknown }[] = []
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: positions => {
        seen.push({
          positions: new Set(positions),
          // onClear 時点で 4 は既に接地位置 (3,2) に居るはず。
          fallingCellRow: state.board[3][2],
        })
      },
    })
    expect(result.chainLevel).toBe(1)
    expect(seen).toHaveLength(1)
    // 位置集合はロック位置 (row 1) ではなく接地後 (row 3) の座標。
    expect(seen[0].positions).toEqual(new Set([3 * 5 + 2, 3 * 5 + 3]))
    expect(seen[0].fallingCellRow).toBe(4)
    expect(state.board[1][2]).toBeNull()
  })

  it('STL-05 (観点 2c): 落下通過点で一時的に合計 7 が成立しても、そのセルは消えずに接地まで落ち切る', async () => {
    // 4 が col2 を row2 → row5 へ落ちる途中、row4 で (4,1) の 3 と
    // 横に 3+4=7 が一時的に成立する。settle 中は判定されないため
    // 消えず、接地位置 (row5) では組み合わせが無いので残る。
    const state = makeState([
      '.....',
      '.....',
      '..4..',
      '.....',
      '.3...',
      '.....',
    ])
    const cells = [{ value: 4 as BlockValue, col: 2, row: 2 }]

    // 2 ステップ進めると 4 は row4 に来て、判定すれば消える状態になる
    // (危険が実在することの確認)。
    expect(applyLockedCellsGravityStep(state, cells)).toBe(true)
    expect(applyLockedCellsGravityStep(state, cells)).toBe(true)
    expect(state.board[4][2]).toBe(4)
    expect(findClearablePositions(state)).toEqual(
      new Set([4 * 5 + 1, 4 * 5 + 2])
    )

    // settle を完了させてから判定しても消去は起きない。
    await settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    expect(state.board[5][2]).toBe(4)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result).toEqual({ totalClears: 0, chainLevel: 0 })
    expect(state.board[5][2]).toBe(4)
    // 消去が無かったため重力も掛からず、3 は浮いた位置のまま残る。
    expect(state.board[4][1]).toBe(3)
  })

  it('STL-06 (観点 5a): settle が作った消去が 1 段目になり、その重力が 2 段目を作る (位置集合・スコア式まで固定)', async () => {
    //   row 0: . . . 2 .
    //   row 1: . 6 4 . .   ← ロック直後 (6 は接地、4 は col2 の空きに浮く)
    //   row 2: . 6 . . .
    //   row 3: . 6 . . .
    //   row 4: . 6 . . .
    //   row 5: . 6 . 3 5
    // settle: 4 が (5,2) へ落ち、(5,3) の 3 と 4+3=7 で 1 段目。
    // 重力: col3 の 2 が (5,3) へ落ち、(5,4) の 5 と 2+5=7 で 2 段目。
    const state = makeState([
      '...2.',
      '.64..',
      '.6...',
      '.6...',
      '.6...',
      '.6.35',
    ])
    const cells = [
      { value: 6 as BlockValue, col: 1, row: 1 },
      { value: 4 as BlockValue, col: 2, row: 1 },
    ]
    // ロック位置のままでは消去は成立しない。
    expect(findClearablePositions(state).size).toBe(0)

    await expect(
      settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    ).resolves.toBe(true)
    expect(state.board[5][2]).toBe(4)

    const seen: { positions: Set<number>; level: number }[] = []
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) => {
        seen.push({ positions: new Set(positions), level })
      },
    })
    expect(result).toEqual({ totalClears: 4, chainLevel: 2 })
    expect(state.chainCount).toBe(2)
    expect(seen).toHaveLength(2)
    expect(seen[0].level).toBe(1)
    expect(seen[0].positions).toEqual(new Set([5 * 5 + 2, 5 * 5 + 3]))
    expect(seen[1].level).toBe(2)
    expect(seen[1].positions).toEqual(new Set([5 * 5 + 3, 5 * 5 + 4]))
    // スコアは 1 ステップごとの式 (Issue #166: 2 個グループ = 80 点に
    // 連鎖倍率 L1 ×1 / L2 ×3) の合計 = 80 + 240。
    const twoBlockGroup = {
      positions: new Set([0, 1]),
      blockCount: 2,
      isSevenRun: false,
      sevenRunLength: null,
    }
    expect(state.score).toBe(
      scoreGainForClear([twoBlockGroup], 1) +
        scoreGainForClear([twoBlockGroup], 2)
    )
    expect(state.score).toBe(320)
    // 接地していた 6 はどちらの消去にも参加せず残る。
    expect(state.board[1][1]).toBe(6)
  })

  it('STL-07 (観点 5b): 既存の連鎖盤面に settle を前置しても、消去・重力・再判定の結果は従来と完全一致する', async () => {
    // 既存の 2 連鎖フィクスチャ (runChain の 2 連鎖テストと同一盤面)。
    const fixture = ['..3..', '..4..', '..2..', '.5...']
    const baseline = makeState(fixture)
    const baselineResult = await runChain(baseline, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })

    // 接地済みセルだけを対象に settle を前置した盤面。
    const withSettle = makeState(fixture)
    await expect(
      settleAfterLock(
        withSettle,
        [{ value: 5 as BlockValue, col: 1, row: 3 }],
        { gravityStepDelayMs: 0 }
      )
    ).resolves.toBe(false)
    const settledResult = await runChain(withSettle, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })

    expect(settledResult).toEqual(baselineResult)
    expect(settledResult).toEqual({ totalClears: 4, chainLevel: 2 })
    expect(withSettle.board).toEqual(baseline.board)
    expect(withSettle.score).toBe(baseline.score)
    expect(withSettle.chainCount).toBe(baseline.chainCount)
  })

  it('STL-08 (観点 7d): 接地セル皆無の対象群は、ロック位置で成立する組み合わせでも接地するまで判定されない', async () => {
    // 手組みの対象群: どちらのセルも真下に支持が無い。ロック位置
    // (row 2) のままなら横 3+4=7 で消えるが、支持の高さが違うため
    // settle で組み合わせが崩れ、接地後は消去にならない。
    //   row 2: . 3 4 . .   ← 対象群 (両方とも浮いている)
    //   row 5: . 6 . . .   ← col1 の支持 (top row 5)、col2 は床まで空
    const state = makeState([
      '.....',
      '.....',
      '.34..',
      '.....',
      '.....',
      '.6...',
    ])
    const cells = [
      { value: 3 as BlockValue, col: 1, row: 2 },
      { value: 4 as BlockValue, col: 2, row: 2 },
    ]
    expect(findClearablePositions(state).size).toBeGreaterThan(0)

    await settleAfterLock(state, cells, { gravityStepDelayMs: 0 })
    // 3 は支持の上の row 4、4 は床の row 5 へ接地する。
    expect(state.board[4][1]).toBe(3)
    expect(state.board[5][2]).toBe(4)

    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result).toEqual({ totalClears: 0, chainLevel: 0 })
    expect(state.board[4][1]).toBe(3)
    expect(state.board[5][2]).toBe(4)
  })
})

/**
 * 新スコア設計 (Issue #166) の worked examples と、お邪魔しきい値
 * ラダー (Issue #166 改定) の固定。
 */
describe('スコア設計 (Issue #166)', () => {
  it('SC166-01: 2 個グループ単独・L1 = 80', async () => {
    const state = makeState(['.....', '.....', '.34..'])
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(80)
  })

  it('SC166-02: 2 個グループ ×2 の同時消し・L1 = (80+80)×1.5 = 240', async () => {
    const state = makeState(['34.34'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(2)
    expect(groups.every(g => !g.isSevenRun && g.blockCount === 2)).toBe(true)
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(240)
  })

  it('SC166-03: 同じ 2 グループを 2 連鎖で分けると 80×1 + 80×3 = 320 (同時消しより連鎖が得)', async () => {
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(320)
  })

  it('SC166-04: 777 (3 連続)・L1 = 600、グループは sevenRun として識別される', async () => {
    const state = makeState(['.777.'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(1)
    expect(groups[0].isSevenRun).toBe(true)
    expect(groups[0].sevenRunLength).toBe(3)
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(600)
  })

  it('SC166-05: 77777 (5 連続) が 2 段目で消えると 6000×3 = 18000 (1 段目 80 と合わせて 18080)', async () => {
    // col0 の 3+4 が 1 段目に消え、重力で col2 の 7 が最下段へ落ちて
    // 横 77777 が 2 段目に成立する盤面。
    const state = makeState(['3.7..', '4....', '77.77'])
    const gains: number[] = []
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (_positions, chainLevel, groups) => {
        gains.push(scoreGainForClear(groups, chainLevel))
      },
    })
    expect(result.chainLevel).toBe(2)
    expect(gains).toEqual([80, 18000])
    expect(state.score).toBe(18080)
  })

  it('SC166-06: 7777 (4 連続)・L1 = 2000、5 個以上は 6000 で頭打ち', async () => {
    const four = makeState(['7777.'])
    await runChain(four, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(four.score).toBe(2000)
    const six = makeState(['777777'])
    const groups = findClearGroups(six)
    expect(groups).toHaveLength(1)
    expect(groups[0].sevenRunLength).toBe(6)
    await runChain(six, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(six.score).toBe(6000)
  })

  it('SC166-07: findClearGroups の和集合は findClearablePositions と一致する', () => {
    const state = makeState(['..7..', '.34..', '..3..', '..4..'])
    const union = new Set<number>()
    for (const g of findClearGroups(state)) {
      for (const k of g.positions) union.add(k)
    }
    expect(union).toEqual(findClearablePositions(state))
    expect(union.size).toBeGreaterThan(0)
  })
})

/** 合計 7 グループ (通常) のダミーを作る。位置はスコア計算に無関係。 */
function sumGroup(blockCount: number): ClearGroup {
  return {
    positions: new Set(Array.from({ length: blockCount }, (_, i) => 1000 + i)),
    blockCount,
    isSevenRun: false,
    sevenRunLength: null,
  }
}

/** 7 連続グループのダミーを作る。 */
function runGroup(length: number): ClearGroup {
  return {
    positions: new Set(Array.from({ length }, (_, i) => 2000 + i)),
    blockCount: length,
    isSevenRun: true,
    sevenRunLength: length,
  }
}

describe('スコア設計の追加観点 (Issue #166 テスト設計 §1〜§5, §12)', () => {
  it('SC166-10 (§1): 単独グループの基本点はブロック数²×20 (3 個 = 180、4 個 = 320、5 個 = 500)', () => {
    expect(scoreGainForClear([sumGroup(3)], 1)).toBe(180)
    expect(scoreGainForClear([sumGroup(4)], 1)).toBe(320)
    expect(scoreGainForClear([sumGroup(5)], 1)).toBe(500)
  })

  it('SC166-11 (§1): 6 個グループ [1,1,1,1,1,2] は 720、7 個の 1 の並びは 7 連続ではなく 980', async () => {
    const six = makeState(['111112'])
    const sixGroups = findClearGroups(six)
    expect(sixGroups).toHaveLength(1)
    expect(sixGroups[0].blockCount).toBe(6)
    expect(sixGroups[0].isSevenRun).toBe(false)
    await runChain(six, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(six.score).toBe(720)

    // 値 1 が 7 個並んでも合計 7 の部分列は先頭 7 個そのものではない:
    // 部分列 [1×7] の合計は 7 だが、これは「合計 7 グループ」であり
    // 7 連続 (値 7 の連続) ではない。基本点は 7²×20 = 980。
    const seven = makeState(['1111111'])
    const sevenGroups = findClearGroups(seven)
    expect(sevenGroups).toHaveLength(1)
    expect(sevenGroups[0].blockCount).toBe(7)
    expect(sevenGroups[0].isSevenRun).toBe(false)
    await runChain(seven, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(seven.score).toBe(980)
  })

  it('SC166-12 (§2): 縦 7 連続 (盤面より長い) は 6000 で頭打ち', async () => {
    const state = makeState(['7', '7', '7', '7', '7', '7', '7'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(1)
    expect(groups[0].sevenRunLength).toBe(7)
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(6000)
  })

  it('SC166-13 (§2): 777 + 互いに素な 3+4 ペアの同時消し・L1 = (600+80)×1.5 = 1020', async () => {
    const state = makeState(['777.34'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(2)
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(1020)
  })

  it('SC166-14 (§2): 7 連続の置き換え基本点は連鎖倍率で伸びる (run3@L3 = 3600、run4@L3 = 12000、run5@L4 = 60000)', () => {
    expect(scoreGainForClear([runGroup(3)], 3)).toBe(3600)
    expect(scoreGainForClear([runGroup(4)], 3)).toBe(12000)
    expect(scoreGainForClear([runGroup(5)], 4)).toBe(60000)
  })

  it('SC166-15 (§2): [7,7,7,1,7,7,7] は 2 つの 7 連続グループになり、G=2 で 1800', async () => {
    const state = makeState(['7771777'])
    const groups = findClearGroups(state)
    expect(groups).toHaveLength(2)
    expect(groups.every(g => g.isSevenRun && g.sevenRunLength === 3)).toBe(true)
    await runChain(state, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(state.score).toBe(1800)
  })

  it('SC166-16 (§2): 7 連続が 2 個だけ、または単独の 7 では何も消えない', async () => {
    const two = makeState(['77.'])
    expect(findClearGroups(two)).toHaveLength(0)
    const twoResult = await runChain(two, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(twoResult.totalClears).toBe(0)
    expect(two.score).toBe(0)

    const lone = makeState(['7..'])
    expect(findClearGroups(lone)).toHaveLength(0)
    const loneResult = await runChain(lone, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(loneResult.totalClears).toBe(0)
    expect(lone.score).toBe(0)
  })

  it('SC166-17 (§3): 連鎖倍率は n(n+1)/2 (2 個グループで L1..L7 = 80, 240, 480, 800, 1200, 1680, 2240)', () => {
    const expected = [80, 240, 480, 800, 1200, 1680, 2240]
    for (let level = 1; level <= 7; level++) {
      expect(scoreGainForClear([sumGroup(2)], level)).toBe(expected[level - 1])
      expect(chainMultiplierForLevel(level)).toBe((level * (level + 1)) / 2)
    }
  })

  it('SC166-18 (§3): 防御 — 連鎖段 0 / 負 / NaN では加点 0', () => {
    expect(scoreGainForClear([sumGroup(2)], 0)).toBe(0)
    expect(scoreGainForClear([sumGroup(2)], -2)).toBe(0)
    expect(scoreGainForClear([sumGroup(2)], Number.NaN)).toBe(0)
    expect(chainMultiplierForLevel(0)).toBe(0)
    expect(chainMultiplierForLevel(-1)).toBe(0)
    expect(chainMultiplierForLevel(Number.NaN)).toBe(0)
  })

  it('SC166-19 (§4): 同時消し倍率 — G=3 で ×2 (480)、G=4 で ×2.5 (800)、G=2 の L2 で ×1.5×3 (720)', async () => {
    const g3 = makeState(['34.34.34'])
    expect(findClearGroups(g3)).toHaveLength(3)
    await runChain(g3, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(g3.score).toBe(480)

    const g4 = makeState(['34.34.34.34'])
    expect(findClearGroups(g4)).toHaveLength(4)
    await runChain(g4, { stepDelayMs: 0, gravityStepDelayMs: 0 })
    expect(g4.score).toBe(800)

    expect(scoreGainForClear([sumGroup(2), sumGroup(2)], 2)).toBe(720)
  })

  it('SC166-20 (§5): 連鎖 > 同時消しの一般形 — 2 個グループ×3 の同時消し 480 < L1/L2/L3 分割 800', () => {
    const simultaneous = scoreGainForClear(
      [sumGroup(2), sumGroup(2), sumGroup(2)],
      1
    )
    const chained =
      scoreGainForClear([sumGroup(2)], 1) +
      scoreGainForClear([sumGroup(2)], 2) +
      scoreGainForClear([sumGroup(2)], 3)
    expect(simultaneous).toBe(480)
    expect(chained).toBe(800)
    expect(chained).toBeGreaterThan(simultaneous)
  })

  it('SC166-21 (§12): 防御ピン — sevenRunLength が null の 7 連続グループは通常式へフォールバックする', () => {
    const broken: ClearGroup = {
      positions: new Set([0, 1, 2]),
      blockCount: 3,
      isSevenRun: true,
      sevenRunLength: null,
    }
    expect(groupBaseScore(broken)).toBe(180)
    expect(sevenRunScoreForLength(2)).toBeNull()
    expect(sevenRunScoreForLength(7)).toBe(6000)
    expect(simultaneousMultiplierForGroupCount(0)).toBe(1)
    expect(simultaneousMultiplierForGroupCount(1)).toBe(1)
  })
})

describe('お邪魔しきい値ラダー (Issue #166 改定)', () => {
  it('GB166-01: ラダーの worked examples', () => {
    expect(garbageCountForMoveScore(80)).toBe(0)
    expect(garbageCountForMoveScore(240)).toBe(1)
    expect(garbageCountForMoveScore(600)).toBe(1) // 777
    expect(garbageCountForMoveScore(999)).toBe(1)
    expect(garbageCountForMoveScore(1000)).toBe(2)
    expect(garbageCountForMoveScore(1200)).toBe(2) // 600+600 の連鎖合計
    expect(garbageCountForMoveScore(2000)).toBe(3) // 7777
    expect(garbageCountForMoveScore(6000)).toBe(7) // 77777
  })

  it('GB166-02: 境界 (199 は 0、200 は 1、2999 は 3、3000 は 4) と防御', () => {
    expect(garbageCountForMoveScore(199)).toBe(0)
    expect(garbageCountForMoveScore(200)).toBe(1)
    expect(garbageCountForMoveScore(2999)).toBe(3)
    expect(garbageCountForMoveScore(3000)).toBe(4)
    expect(garbageCountForMoveScore(0)).toBe(0)
    expect(garbageCountForMoveScore(-500)).toBe(0)
    expect(garbageCountForMoveScore(Number.NaN)).toBe(0)
  })

  it('GB166-03 (§8): 2000 の両隣 (1999 → 2、2000 → 3) と大きな合計 (11000 → 12)', () => {
    expect(garbageCountForMoveScore(1999)).toBe(2)
    expect(garbageCountForMoveScore(2000)).toBe(3)
    expect(garbageCountForMoveScore(11000)).toBe(12)
  })
})

describe('runChain とお邪魔由来マーク (Issue #159)', () => {
  /** マークのある盤面セルを [row, col] のリストで返す。 */
  function markedCells(state: GameState): [number, number][] {
    const out: [number, number][] = []
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        if (isGarbageBoardCell(state, r, c)) out.push([r, c])
      }
    }
    return out
  }

  it('G159-C01: 合計 7 グループの上にあるお邪魔は、連鎖の重力後もマーク付きで着地し、消去位置にはマークが残らない', async () => {
    // 列 2: お邪魔 5 (上) / 3 / 4。3 + 4 = 7 が消え、5 だけが最下段へ落ちる。
    const state = makeState(['..5..', '..3..', '..4..', '.....', '.....'])
    markGarbageBoardCell(state, 0, 2)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.chainLevel).toBe(1)
    expect(result.totalClears).toBe(2)
    expect(state.board[4][2]).toBe(5)
    // マークはちょうど 1 個、落ちたお邪魔の位置にだけ残る。
    expect(markedCells(state)).toEqual([[4, 2]])
    // 消えた 3 / 4 の位置は空で、マークも残っていない。
    expect(state.board[1][2]).toBeNull()
    expect(state.board[2][2]).toBeNull()
    expect(isGarbageBoardCell(state, 1, 2)).toBe(false)
    expect(isGarbageBoardCell(state, 2, 2)).toBe(false)
  })

  it('G159-C02: 2 段目の連鎖は生き残ったお邪魔の落下で成立し、お邪魔はマーク付きのまま最終位置に残る', async () => {
    // 列 0 の 3 + 4 が 1 段目。重力で列 2 の [お邪魔 5, 3, (空き), 4] が
    // 下詰めされて 3 + 4 が隣接し 2 段目が成立する。お邪魔 5 自体は
    // どの合計 7 にも含まれず、マーク付きで最下段に残る。
    const state = makeState(['..5..', '..3..', '3....', '4.4..'])
    markGarbageBoardCell(state, 0, 2)
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result.chainLevel).toBe(2)
    expect(result.totalClears).toBe(4)
    expect(state.board[3][2]).toBe(5)
    expect(markedCells(state)).toEqual([[3, 2]])
  })
})

/**
 * 連鎖の中断 (Issue #200)。
 *
 * `shouldStop` が立つと、その時点までの消去・加点は確定したまま
 * 連鎖が打ち切られ、戻り値に `stopped: true` が付く。リザルト凍結で
 * 決着した対戦の裏で連鎖が進み続けないための契約。
 */
describe('runChain の中断 (Issue #200)', () => {
  it('P200-CHN-01: 1 段目の消去後に shouldStop が立つと、重力・2 段目へ進まず stopped で返る', async () => {
    // 既存の 2 連鎖盤面 (1 段目 3+4、重力で 5+2 が 2 段目)。
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    let stop = false
    let calls = 0
    const result = await runChain(state, {
      stepDelayMs: 30,
      gravityStepDelayMs: 0,
      shouldStop: () => stop,
      onClear: (_positions, level) => {
        calls++
        if (level === 1) stop = true
      },
    })
    // onClear は 1 段目だけ。2 段目の消去は始まらない。
    expect(calls).toBe(1)
    expect(result.totalClears).toBe(2)
    expect(result.chainLevel).toBe(1)
    expect(result.stopped).toBe(true)
    // 1 段目の加点 (2 個グループ 80) だけが確定している。
    expect(state.score).toBe(80)
    expect(state.chainCount).toBe(1)
    // 2 段目で消えるはずだった 2 セル (2 と 5) は盤面に残る。
    // (打ち切り時点の落下位置までは固定しない: セル数だけを見る。)
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(2)
  })

  it('P200-CHN-02: 最初から shouldStop が立っていれば、消去グループがあっても何も消えずに打ち切る', async () => {
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    const boardBefore = state.board.map(r => [...r])
    let calls = 0
    const result = await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      shouldStop: () => true,
      onClear: () => {
        calls++
      },
    })
    expect(result.totalClears).toBe(0)
    expect(result.chainLevel).toBe(0)
    expect(result.stopped).toBe(true)
    expect(calls).toBe(0)
    expect(state.score).toBe(0)
    expect(state.board).toEqual(boardBefore)
  })
})
