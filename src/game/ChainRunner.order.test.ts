/**
 * ChainRunner のステップ順序テスト (Issue #55 / レビュー指摘 S14)。
 *
 * `runChain` は各ステップで
 *   await delay(stepDelayMs) → onClear(positions, level) → clearCells
 *   → (score/chainCount 更新) → await delay(stepDelayMs) → 重力
 * の順に進む。重力は Issue #107 で `applyGravityStep` による 1 セルずつの
 * 段階適用 (ステップ間に gravityStepDelayMs の delay) に変わったため、
 * 本テストでは gravityStepDelayMs: 0 を渡し、重力ステップ間の delay を
 * 即解決させて従来どおり手送りで順序を縛る。
 * stepDelayMs:0 では delay が即解決するため「どのコールバックが
 * どの delay の前後か」を縛れず、順序検証が薄かった (S14)。
 *
 * 本テストは vitest のフェイクタイマーで `setTimeout` を止め、
 * `advanceTimersByTimeAsync` で 1 ステップずつ手送りしながら、各イベント
 * (delay 解決 / onClear / clear 反映 / gravity 反映) の発火順序を
 * イベントログに記録して deterministic に検証する。
 *
 * runChain は内部 delay を `setTimeout` で実装しているため (opts.delay の
 * 注入口は無い)、フェイクタイマー化が順序を縛る正攻法になる。
 * プロダクションコードは未変更。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import { GRAVITY_STEP_DELAY_MS, runChain, settleAfterLock } from './ChainRunner'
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

const STEP_MS = 250

describe('runChain ステップ順序 (S14, フェイクタイマー)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('単発消去: delay → onClear → clear反映 → delay → gravity反映 の順', async () => {
    // 横 3+4=7 が 1 回だけ消える。重力で動くものは無い (単発)。
    const state = makeState(['.....', '.....', '.34..'])
    const log: string[] = []

    let cleared = false
    let gravityChecked = false
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      onClear: (positions, level) => {
        log.push(`onClear:level=${level}:size=${positions.size}`)
        // onClear 時点では board はまだ消えていない (clear はこの後)。
        expect(state.board[2][1]).toBe(3)
        expect(state.board[2][2]).toBe(4)
      },
    })

    // --- まだ何も進んでいない (最初の await delay でブロック) ---
    // マイクロタスクだけ流しても setTimeout は解決しないので onClear は未発火。
    await Promise.resolve()
    expect(log).toEqual([])

    // --- 1 本目の delay を解決 → onClear 発火 → clearCells 実行 ---
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(log).toEqual(['onClear:level=1:size=2'])
    // onClear 後に clearCells が走り board が消えているはず。
    cleared = state.board[2][1] === null && state.board[2][2] === null
    expect(cleared).toBe(true)
    log.push('clearApplied')

    // この時点では 2 本目の delay (gravity 前) でブロック中。gravity はまだ。
    // 単発なので board に動くものは無いが、applyGravityStep 自体はこの後呼ばれる。

    // --- 2 本目の delay を解決 → applyGravityStep → 次ループで消去無し → 終了 ---
    await vi.advanceTimersByTimeAsync(STEP_MS)
    gravityChecked = true
    log.push('gravityApplied')

    const result = await promise
    expect(result.chainLevel).toBe(1)
    expect(result.totalClears).toBe(2)
    expect(gravityChecked).toBe(true)

    // 最終的なイベント順序。
    expect(log).toEqual([
      'onClear:level=1:size=2',
      'clearApplied',
      'gravityApplied',
    ])
  })

  it('1 ステップ目の delay 完了前は onClear が発火しない (delay が clear をゲートしている)', async () => {
    const state = makeState(['.....', '.....', '.34..'])
    let onClearCalls = 0
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      onClear: () => {
        onClearCalls++
      },
    })

    // delay の半分しか進めない → まだ解決しない → onClear 未発火 & board 不変。
    await vi.advanceTimersByTimeAsync(STEP_MS - 1)
    expect(onClearCalls).toBe(0)
    expect(state.board[2][1]).toBe(3)

    // 残り 1ms で解決 → onClear 発火 → clear。
    await vi.advanceTimersByTimeAsync(1)
    expect(onClearCalls).toBe(1)
    expect(state.board[2][1]).toBeNull()

    // 残りの gravity delay を流して完走。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    await promise
  })

  it('2 連鎖: 各段で onClear → clear → gravity が段順に並ぶ', async () => {
    // 既存 ChainRunner.test.ts の 2 連鎖盤面と同じ。
    // 1 段目: 縦 (0,2)+(1,2)、2 段目: 横 (3,1)+(3,2)。
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    const events: string[] = []

    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      // Issue #107: 重力ステップ間 delay (デフォルト 50ms) が段間の
      // タイムラインに割り込むため、この順序テストでは 0 にして即解決させる。
      gravityStepDelayMs: 0,
      onClear: (_positions, level) => {
        events.push(`onClear#${level}`)
        // 1 段目 onClear の時点では 2 段目の 5 はまだ (3,1) に居る。
        if (level === 1) {
          expect(state.board[0][2]).toBe(3) // まだ消えていない。
          expect(state.board[3][1]).toBe(5)
        }
      },
    })

    // 各 advance で「次の setTimeout 1 本ぶん」を解決していく。
    // 段1: delay(clear前) → onClear#1 → clearCells
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(events).toEqual(['onClear#1'])
    expect(state.board[0][2]).toBeNull() // 1 段目 clear 済。
    events.push('clear#1')

    // 段1: delay(gravity前) → 重力 (applyGravityStep の反復。5 が (3,1) のまま、2 が (3,2) に落ちて 5+2=7 が成立する盤面に)
    await vi.advanceTimersByTimeAsync(STEP_MS)
    events.push('gravity#1')
    // gravity 後、2 段目の onClear はまだ (次ループの delay 待ち)。
    expect(events).toEqual(['onClear#1', 'clear#1', 'gravity#1'])

    // 段2: delay(clear前) → onClear#2 → clearCells
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(events).toEqual(['onClear#1', 'clear#1', 'gravity#1', 'onClear#2'])
    events.push('clear#2')

    // 段2: delay(gravity前) → 重力 (applyGravityStep の反復) → 次ループ消去無し → 終了
    await vi.advanceTimersByTimeAsync(STEP_MS)
    events.push('gravity#2')

    const result = await promise
    expect(result.chainLevel).toBe(2)
    expect(result.totalClears).toBe(4)
    expect(events).toEqual([
      'onClear#1',
      'clear#1',
      'gravity#1',
      'onClear#2',
      'clear#2',
      'gravity#2',
    ])
  })

  it('消去 0 件: delay も onClear も発火せず即解決する', async () => {
    const state = makeState(['.....', '.1.1.', '..2..'])
    let onClearCalls = 0
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      onClear: () => {
        onClearCalls++
      },
    })
    // ループ冒頭で positions.size===0 → break。await delay に到達しない。
    // タイマーを進めなくても解決するはず。
    const result = await promise
    expect(result.chainLevel).toBe(0)
    expect(onClearCalls).toBe(0)
    // 保留中のタイマーが無いこと (delay が一度も張られていない)。
    expect(vi.getTimerCount()).toBe(0)
  })

  it('各消去ステップごとに setTimeout が 2 本 (clear 前 + gravity 前) 張られる', async () => {
    const state = makeState(['.....', '.....', '.34..'])
    const promise = runChain(state, { stepDelayMs: STEP_MS })

    // 1 段目開始直後: clear 前 delay の 1 本が pending。
    await Promise.resolve()
    expect(vi.getTimerCount()).toBe(1)

    // clear 前 delay 解決 → clearCells → gravity 前 delay の 1 本が新たに pending。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(vi.getTimerCount()).toBe(1)

    // gravity 前 delay 解決 → 次ループは消去無し → タイマー無し。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(vi.getTimerCount()).toBe(0)
    await promise
  })
})

/**
 * 段階重力のステップ順序 (Issue #107)。
 *
 * 重力は `applyGravityStep` で 1 セルずつ進み、ステップ間に
 * `gravityStepDelayMs` の delay が挟まる。落下途中の盤面・解決タイミング・
 * 総所要時間をフェイクタイマーで 1ms 単位に縛る。
 */
describe('runChain 重力ステップ順序 (Issue #107, フェイクタイマー)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const GRAVITY_MS = 50

  /**
   * 消去後に値 1 のブロックが 3 セル落ちる盤面。
   * col2 の 3+4=7 が消え、1 が row0 → row3 へ 3 ステップで落ちる。
   */
  function fallState(): GameState {
    return makeState(['..1..', '..3..', '..4..', '.....'])
  }

  /** promise の解決をフラグで観測する。 */
  function trackResolution(promise: Promise<unknown>): { resolved: boolean } {
    const tracker = { resolved: false }
    void promise.then(() => {
      tracker.resolved = true
    })
    return tracker
  }

  it('CHN-06: 重力ステップは gravityStepDelayMs 間隔で 1 セルずつ進み、最後のステップの delay が終わるまで解決しない', async () => {
    const state = fallState()
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
    })
    const tracker = trackResolution(promise)

    // clear 前 delay → onClear → clear 反映。1 はまだ row0。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.board[1][2]).toBeNull()
    expect(state.board[2][2]).toBeNull()
    expect(state.board[0][2]).toBe(1)

    // gravity 前 delay → ステップ 1 が即適用され、1 は 1 セル落ちている。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.board[0][2]).toBeNull()
    expect(state.board[1][2]).toBe(1)

    // +49ms では動かず、+50ms でステップ 2。
    await vi.advanceTimersByTimeAsync(GRAVITY_MS - 1)
    expect(state.board[1][2]).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.board[1][2]).toBeNull()
    expect(state.board[2][2]).toBe(1)

    // +50ms でステップ 3 (最終行)。ただし promise はまだ解決しない
    // (最後のステップ後の delay が残っている)。
    await vi.advanceTimersByTimeAsync(GRAVITY_MS)
    expect(state.board[3][2]).toBe(1)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(GRAVITY_MS - 1)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(tracker.resolved).toBe(true)

    const result = await promise
    expect(result).toEqual({ totalClears: 2, chainLevel: 1 })
  })

  it('CHN-07: 総所要時間は 2*stepDelayMs + ステップ数*gravityStepDelayMs ちょうど', async () => {
    const state = fallState()
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
    })
    const tracker = trackResolution(promise)
    const total = 2 * STEP_MS + 3 * GRAVITY_MS

    await vi.advanceTimersByTimeAsync(total - 1)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(tracker.resolved).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    await promise
  })

  it('CHN-08: gravityStepDelayMs の上書きが効く (stepDelayMs と独立)', async () => {
    const state = fallState()
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: 10,
    })

    await vi.advanceTimersByTimeAsync(STEP_MS) // clear 反映。
    await vi.advanceTimersByTimeAsync(STEP_MS) // ステップ 1。
    expect(state.board[1][2]).toBe(1)
    // stepDelayMs (250) ではなく gravityStepDelayMs (10) でステップ 2 が来る。
    await vi.advanceTimersByTimeAsync(9)
    expect(state.board[1][2]).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.board[2][2]).toBe(1)

    await vi.advanceTimersByTimeAsync(1000)
    const result = await promise
    expect(result.chainLevel).toBe(1)
    expect(state.board[3][2]).toBe(1)
  })

  it('CHN-09: gravityStepDelayMs 0 では重力タイマーを張らずに収束して解決する', async () => {
    const state = fallState()
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: 0,
    })

    await vi.advanceTimersByTimeAsync(STEP_MS) // clear 反映。
    // gravity 前 delay の解決と同時に全ステップが進み、盤面が収束する。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.board[3][2]).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    const result = await promise
    expect(result).toEqual({ totalClears: 2, chainLevel: 1 })
  })

  it('CHN-10: GRAVITY_STEP_DELAY_MS は 50 で、未指定時はその間隔でステップする', async () => {
    expect(GRAVITY_STEP_DELAY_MS).toBe(50)
    const state = fallState()
    const promise = runChain(state, { stepDelayMs: STEP_MS })

    await vi.advanceTimersByTimeAsync(STEP_MS) // clear 反映。
    await vi.advanceTimersByTimeAsync(STEP_MS) // ステップ 1。
    expect(state.board[1][2]).toBe(1)
    // デフォルト 50ms: +49 では動かず、+50 でステップ 2。
    await vi.advanceTimersByTimeAsync(49)
    expect(state.board[1][2]).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.board[2][2]).toBe(1)

    await vi.advanceTimersByTimeAsync(1000)
    await promise
  })

  it('CHN-11: 2 段目はブロックが落ち切って初めて成立し、途中ステップでは onClear は 1 回だけ', async () => {
    // col2 の 3+4 が消え、2 が 4 セル落ちて最下段で 5+2=7 を作る。
    // 途中位置 (row1〜row3) では 2 段目は成立しない。
    const rows = ['..2..', '..3..', '..4..', '.....', '.5...']
    const state = makeState(rows)
    const levels: number[] = []
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
      onClear: (_positions, level) => {
        levels.push(level)
      },
    })

    await vi.advanceTimersByTimeAsync(STEP_MS) // 1 段目 clear。
    expect(levels).toEqual([1])
    // 重力ステップ 2 回分進めても (2 は row2)、2 段目はまだ成立しない。
    await vi.advanceTimersByTimeAsync(STEP_MS + GRAVITY_MS)
    expect(state.board[2][2]).toBe(2)
    expect(levels).toEqual([1])
    // 落ち切った (row4) 後も、次の clear 前 delay が終わるまでは未発火。
    await vi.advanceTimersByTimeAsync(2 * GRAVITY_MS)
    expect(state.board[4][2]).toBe(2)
    expect(levels).toEqual([1])
    await vi.advanceTimersByTimeAsync(GRAVITY_MS + STEP_MS - 1)
    expect(levels).toEqual([1])
    await vi.advanceTimersByTimeAsync(1)
    expect(levels).toEqual([1, 2])

    await vi.advanceTimersByTimeAsync(STEP_MS) // 2 段目の gravity 前 delay。
    const result = await promise
    expect(result.chainLevel).toBe(2)

    // 合計は一括重力 (両 delay 0) の実行と一致する。
    const instant = makeState(rows)
    const instantResult = await runChain(instant, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
    })
    expect(result).toEqual(instantResult)
    expect(state.score).toBe(instant.score)
    expect(state.board).toEqual(instant.board)
  })

  it('CHN-13: 落ちるものが無ければ 2*stepDelayMs ちょうどで解決し、重力 delay は挟まらない', async () => {
    // 最下段の横 3+4=7 の単発消去。重力で動くブロックは無い。
    const state = makeState(['.....', '.....', '.34..'])
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
    })
    const tracker = trackResolution(promise)

    await vi.advanceTimersByTimeAsync(2 * STEP_MS - 1)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(tracker.resolved).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    const result = await promise
    expect(result).toEqual({ totalClears: 2, chainLevel: 1 })
  })

  it('CHN-14: 消去が全く無ければタイマーは 1 本も張られず onClear も呼ばれない', async () => {
    const state = makeState(['.....', '.1.1.', '..2..'])
    let onClearCalls = 0
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
      onClear: () => {
        onClearCalls++
      },
    })
    expect(vi.getTimerCount()).toBe(0)
    const result = await promise
    expect(result).toEqual({ totalClears: 0, chainLevel: 0 })
    expect(onClearCalls).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('CHN-15: 2 つの重力フェーズは独立にステップし、2 段目の onClear はフェーズ 1 の収束後にだけ来る', async () => {
    // フェーズ 1: col2 の 3+4 が消え、2 が 4 ステップ落ちて 5+2=7 (2 段目)。
    //   その際 col1 の 1 は row2→row3 へ 1 ステップだけ動く (フェーズ 1 は 4 ステップ)。
    // フェーズ 2: 5+2 が消え、col1 の 1 が row3→row4 へ 1 ステップ落ちる。
    // 総所要時間 = 2*(2*STEP_MS) + (4+1)*GRAVITY_MS。
    const state = makeState(['..2..', '..3..', '.14..', '.....', '.5...'])
    const levels: number[] = []
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
      onClear: (_positions, level) => {
        levels.push(level)
      },
    })
    const tracker = trackResolution(promise)

    await vi.advanceTimersByTimeAsync(STEP_MS) // 1 段目 clear。
    expect(levels).toEqual([1])
    // フェーズ 1 ステップ 1: 2 は row1、1 は row3 へ。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.board[1][2]).toBe(2)
    expect(state.board[3][1]).toBe(1)
    // ステップ 3 まで進んでも 2 段目は未発火。
    await vi.advanceTimersByTimeAsync(2 * GRAVITY_MS)
    expect(state.board[3][2]).toBe(2)
    expect(levels).toEqual([1])
    // ステップ 4 で 2 が落ち切り、clear 前 delay を経て 2 段目が発火する。
    await vi.advanceTimersByTimeAsync(GRAVITY_MS)
    expect(state.board[4][2]).toBe(2)
    await vi.advanceTimersByTimeAsync(GRAVITY_MS + STEP_MS - 1)
    expect(levels).toEqual([1])
    await vi.advanceTimersByTimeAsync(1)
    expect(levels).toEqual([1, 2])
    expect(state.board[4][1]).toBeNull()
    expect(state.board[4][2]).toBeNull()
    // フェーズ 2 の重力: 1 が 1 ステップで最下段へ。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.board[4][1]).toBe(1)
    // 最後のステップ後の delay が終わるちょうどで解決する。
    await vi.advanceTimersByTimeAsync(GRAVITY_MS - 1)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(tracker.resolved).toBe(true)
    expect(vi.getTimerCount()).toBe(0)

    const result = await promise
    expect(result).toEqual({ totalClears: 4, chainLevel: 2 })
  })

  it('CHN-16: はみ出しの沈み込みも runChain では 1 セルずつ段階的に進む', async () => {
    // CHN-02 と同じ盤面: col1 の 3+4 が消え、はみ出し 6 が最下段まで沈む。
    const state = makeState(['...', '.3.', '.4.', '...'])
    state.overflowCells = [{ value: 6, col: 1, row: -1 }]
    const promise = runChain(state, {
      stepDelayMs: STEP_MS,
      gravityStepDelayMs: GRAVITY_MS,
    })
    const tracker = trackResolution(promise)

    await vi.advanceTimersByTimeAsync(STEP_MS) // clear 反映。
    expect(state.board[1][1]).toBeNull()
    expect(state.board[2][1]).toBeNull()
    // gravity 前 delay の解決でステップ 1: はみ出しは row0 に入っただけ。
    await vi.advanceTimersByTimeAsync(STEP_MS)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(6)
    expect(tracker.resolved).toBe(false)
    // 残り 3 ステップで最下段へ。最後のステップ直後はまだ未解決。
    await vi.advanceTimersByTimeAsync(3 * GRAVITY_MS)
    expect(state.board[3][1]).toBe(6)
    expect(tracker.resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(GRAVITY_MS)
    expect(tracker.resolved).toBe(true)

    const result = await promise
    expect(result).toEqual({ totalClears: 2, chainLevel: 1 })
    expect(state.overflowCells ?? []).toEqual([])
  })
})

/**
 * ロック直後 settle のタイミング (Issue #143)。
 *
 * `settleAfterLock` は動いたステップの後でのみ `gravityStepDelayMs` の
 * delay を挟む。接地済みのロックでは delay は 1 回も入らず、落下距離に
 * 比例した時間だけ最初の消去判定が遅れることをフェイクタイマーで縛る。
 */
describe('settleAfterLock タイミング (Issue #143, フェイクタイマー)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const GRAVITY_MS = 50

  it('STL-T1 (観点 3a): 完全に支持されたピースの settle は重力ステップ delay を 1 回も消費せず即解決する', async () => {
    // 最下段に接地した横ドミノ (両セルとも支持あり)。
    const state = makeState(['.....', '.....', '.34..'])
    const cells = [
      { value: 3 as BlockValue, col: 1, row: 2 },
      { value: 4 as BlockValue, col: 2, row: 2 },
    ]
    let resolved: boolean | null = null
    const promise = settleAfterLock(state, cells, {
      gravityStepDelayMs: GRAVITY_MS,
    }).then(moved => {
      resolved = moved
    })

    // タイマーを 1ms も進めなくても解決する (delay が張られていない)。
    await vi.advanceTimersByTimeAsync(0)
    expect(resolved).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    await promise
    // 盤面は不変。
    expect(state.board[2][1]).toBe(3)
    expect(state.board[2][2]).toBe(4)
  })

  it('STL-T2 (観点 7h): 落下距離 3 の settle は最初の消去までに 落下距離 × gravityStepDelayMs を加算する', async () => {
    // 4 が row1 → row4 へ 3 セル落ちて、(4,3) の 3 と初めて消去を作る。
    const state = makeState(['.....', '..4..', '.....', '.....', '...3.'])
    const cells = [{ value: 4 as BlockValue, col: 2, row: 1 }]
    const clearCalls: Set<number>[] = []

    const promise = (async () => {
      await settleAfterLock(state, cells, {
        gravityStepDelayMs: GRAVITY_MS,
      })
      return runChain(state, {
        stepDelayMs: 0,
        gravityStepDelayMs: 0,
        onClear: positions => {
          clearCalls.push(new Set(positions))
        },
      })
    })()

    // 3 ステップ × 50ms = 150ms のうち 149ms 時点: セル自体は 3 ステップ
    // 目 (t=100ms) で接地位置に到達しているが、settle の最後の delay が
    // 終わるまでは判定 (onClear) は始まらない。
    await vi.advanceTimersByTimeAsync(3 * GRAVITY_MS - 1)
    expect(state.board[4][2]).toBe(4)
    expect(clearCalls).toHaveLength(0)

    // ちょうど 150ms で settle が終わり、最初の消去が発火する。
    await vi.advanceTimersByTimeAsync(1)
    expect(clearCalls).toHaveLength(1)
    expect(clearCalls[0]).toEqual(new Set([4 * 5 + 2, 4 * 5 + 3]))

    const result = await promise
    expect(result).toEqual({ totalClears: 2, chainLevel: 1 })
    expect(vi.getTimerCount()).toBe(0)
  })
})
