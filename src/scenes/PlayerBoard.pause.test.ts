/**
 * PlayerBoard.pauseIfPlaying の単体テスト (Issue #342)。
 *
 * タイトルへの退出を「中断」にするための一方向の停止 API:
 * - playing のときだけ paused に倒れる。
 * - 既に paused の局面は再開側へ倒れない (本 Issue の核心回帰:
 *   togglePause で代用すると退出のたびにポーズが外れてしまう)。
 * - 終端状態 (cleared / gameover) とリザルト凍結中 (Issue #150) は
 *   togglePause と同じく触らない。
 * - state 未初期化では例外なく no-op。
 *
 * 構築手法は PlayerBoard.test.ts の TC-150 系 (凍結) と同じ:
 * state のディープコピーを控え、呼び出し前後でバイト単位に比較する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { createInitialGameState, type GameState } from '../types/GameState'
import type { SoundManager } from '../audio/SoundManager'
import type { BlockValue } from '../types/GameState'

function freshState(): GameState {
  return createInitialGameState()
}

/** 水中 (row=3) を落下中の単セルブロックを持つ playing state。 */
function fallingState(): GameState {
  const state = freshState()
  state.fallingBlock = { value: 2, col: 2, row: 3, velocity: 0 }
  return state
}

/** state のディープコピー (呼び出し時点スナップショット)。 */
function snapshot(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

/** private isChaining を読む補助 (PlayerBoard.test.ts の流儀)。 */
function isChaining(pb: PlayerBoard): boolean {
  return (pb as unknown as { isChaining: boolean }).isChaining
}

describe('PlayerBoard.pauseIfPlaying (Issue #342)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function makeBoard(state?: GameState): PlayerBoard {
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    if (state !== undefined) pb.initWithState(state)
    return pb
  }

  it('T342-01: playing → paused になり、status 以外のフィールドは不変', () => {
    const state = fallingState()
    state.score = 1200
    state.elapsedMs = 3456
    const board = makeBoard(state)
    const before = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('paused')
    // status を元へ戻せば呼び出し前と完全に一致する = 他は触っていない。
    expect({ ...snapshot(state), status: 'playing' }).toEqual(before)
  })

  it('T342-02: 既に paused の局面は再開側へ倒れない (核心回帰)', () => {
    const state = fallingState()
    state.status = 'paused'
    const board = makeBoard(state)
    const before = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('paused')
    expect(board.getState()).toEqual(before)
  })

  it('T342-03: cleared (終端) では無変化', () => {
    const state = fallingState()
    state.status = 'cleared'
    const board = makeBoard(state)
    const before = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('cleared')
    expect(board.getState()).toEqual(before)
  })

  it('T342-04: gameover (終端) では無変化', () => {
    const state = fallingState()
    state.status = 'gameover'
    const board = makeBoard(state)
    const before = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('gameover')
    expect(board.getState()).toEqual(before)
  })

  it('T342-05: freezeForResult 後は status が playing でも無変化 (TC-150-14 の構築手法)', () => {
    const state = fallingState()
    const board = makeBoard(state)
    board.freezeForResult()
    const frozen = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('playing')
    expect(board.getState()).toEqual(frozen)
  })

  it('T342-06: 凍結中かつ paused でも無変化', () => {
    const state = fallingState()
    state.status = 'paused'
    const board = makeBoard(state)
    board.freezeForResult()
    const frozen = snapshot(state)

    board.pauseIfPlaying()

    expect(state.status).toBe('paused')
    expect(board.getState()).toEqual(frozen)
  })

  it('T342-07: state 未初期化 (null) では例外なく no-op', () => {
    const board = makeBoard()
    expect(board.getState()).toBeNull()

    expect(() => board.pauseIfPlaying()).not.toThrow()
    expect(board.getState()).toBeNull()
  })

  it('T342-08: 冪等 — playing で 2 回呼んでも paused のまま', () => {
    const state = fallingState()
    const board = makeBoard(state)

    board.pauseIfPlaying()
    const once = snapshot(state)
    board.pauseIfPlaying()

    expect(state.status).toBe('paused')
    expect(board.getState()).toEqual(once)
  })

  it('T342-09: paused 化後に update を回しても局面は不変 (描画のみ)', () => {
    const state = fallingState()
    state.elapsedMs = 999
    const board = makeBoard(state)
    board.pauseIfPlaying()
    const paused = snapshot(state)

    for (let i = 0; i < 100; i++) board.update(ticker(16))

    expect(state.fallingBlock?.row).toBe(3)
    expect(board.getState()).toEqual(paused)
  })

  // N-1 (レビュー): 本テストの局面は「スポーン待ち」の代表としては弱い
  // (連鎖を伴わない)。連鎖を伴う実局面での停止は T342-33 が実連鎖で
  // カバーする。
  it('T342-32: fallingBlock が null (次ブロックのスポーン待ち) でも paused 化し、update を回してもスポーンせず局面は不変', () => {
    const state = freshState()
    expect(state.fallingBlock).toBeNull()
    const board = makeBoard(state)

    board.pauseIfPlaying()
    expect(state.status).toBe('paused')
    const paused = snapshot(state)

    for (let i = 0; i < 100; i++) board.update(ticker(16))

    expect(state.fallingBlock).toBeNull()
    expect(board.getState()).toEqual(paused)
  })

  /**
   * 2 連鎖が実時間で進む盤面 (Issue #342 再レビュー M-1 用)。
   *
   * 盤面 (5 列 × 10 行、最下段 = row 9):
   *   row 8: col0=1, col1=5
   *   row 9: col0=3, col1=4, col2=2
   * 1 段目: row 9 の 3+4 が消える → 重力で 1 と 5 が row 9 へ落ちる →
   * 2 段目: row 9 の 5+2 が消える。開始トリガーは col4 へのハード
   * ドロップ (値 6、単体では消えない)。連鎖中は fallingBlock が null
   * になるため、中断局面の保存・復元 (T342-34) の実例にもなる。
   */
  function twoChainState(): GameState {
    const state = freshState()
    const put = (row: number, col: number, v: number) => {
      state.board[row][col] = v as BlockValue
    }
    put(8, 0, 1)
    put(8, 1, 5)
    put(9, 0, 3)
    put(9, 1, 4)
    put(9, 2, 2)
    state.fallingBlock = { value: 6, col: 4, row: 3, velocity: 0 }
    return state
  }

  function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
    const start = Date.now()
    while (!cond()) {
      if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout')
      await sleep(5)
    }
  }

  /**
   * 実連鎖を開始し、1 段目の block-clear 発火後に pauseIfPlaying で
   * 中断した局面を返す (T342-33 / T342-34 の共通構築)。
   */
  async function startChainAndPauseMidway(): Promise<{
    board: PlayerBoard
    state: GameState
    playSfx: ReturnType<typeof vi.fn>
  }> {
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    pb = new PlayerBoard({}, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 50,
    })
    const board = pb
    const state = twoChainState()
    board.initWithState(state)
    board.tryHardDrop()
    expect(isChaining(board)).toBe(true)
    // 1 段目の消去 SE が鳴るまで待つ (= 連鎖が実際に進んでいる証拠)。
    await waitFor(() =>
      playSfx.mock.calls.some((c: unknown[]) => c[0] === 'block-clear')
    )
    board.pauseIfPlaying()
    expect(state.status).toBe('paused')
    return { board, state, playSfx }
  }

  it('T342-33: 実連鎖の途中で paused 化すると、それ以降 SE は発火せず state も進まない (M-1)', async () => {
    const { board, state, playSfx } = await startChainAndPauseMidway()
    const atPause = snapshot(state)
    const callsAtPause = playSfx.mock.calls.length

    // 連鎖が完走するのに十分な実時間を待つ (step 50ms × 数ステップ)。
    await sleep(700)

    // (a) 中断以降、SE (block-clear / chain-up / block-spawn 等) は
    // 一切発火しない。
    expect(playSfx.mock.calls.length).toBe(callsAtPause)
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'chain-up')
    ).toEqual([])
    // (b) 中断時点から state は進まない (2 段目は消えず、次スポーンも無い)。
    // Issue #360 の例外が 1 つだけある: ポーズ前に実際に消えた 1 段目
    // (3+4 = 2 件) は、中断された連鎖でも runChain が返した totalClears
    // として clearsSinceSeven へ加算される (消えた事実は変わらないため)。
    // atPause はポーズ直後のスナップショットで加算前のため、期待値は
    // そこへ clearsSinceSeven: 2 を織り込んだものになる。
    expect(board.getState()).toEqual({ ...atPause, clearsSinceSeven: 2 })
    expect(state.fallingBlock).toBeNull()
    // 連鎖シーケンス自体は打ち切られて終了している (継続側がぶら下がらない)。
    expect(isChaining(board)).toBe(false)
  })

  it('T342-34: 連鎖中断後の state を復元しポーズ解除すると、次ブロックが出て通常プレイが続行できる (ソフトロックしない)', async () => {
    const { state } = await startChainAndPauseMidway()
    // シーケンスが打ち切られて静定するまで待つ。
    await sleep(300)
    const interrupted = snapshot(state)
    expect(interrupted.status).toBe('paused')
    expect(interrupted.fallingBlock).toBeNull()
    const scoreAtInterrupt = interrupted.score

    // 別盤面へ復元する (保存 → つづきから の initWithState 経路)。
    const restored = snapshot(interrupted)
    const board2 = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb = board2
    board2.initWithState(restored)
    expect(restored.fallingBlock).toBeNull()
    const movesBefore = board2.getMovesUsed()

    // ポーズ解除で次ブロックがスポーンする (回復経路)。
    board2.togglePause()
    expect(restored.status).toBe('playing')
    expect(restored.fallingBlock).not.toBeNull()

    // 通常プレイが続行できる: スポーンしたブロックが落下 → ロック
    // (手数が進む) → 連鎖シーケンスが静定し、次ブロックがスポーン
    // するまで進む。fallingBlock=null のまま固まればソフトロック。
    let progressed = false
    for (let i = 0; i < 400 && !progressed; i++) {
      board2.update(ticker(16))
      await sleep(5)
      progressed =
        board2.getMovesUsed() > movesBefore &&
        !isChaining(board2) &&
        restored.fallingBlock !== null
    }
    expect(progressed).toBe(true)
    expect(restored.score).toBeGreaterThanOrEqual(scoreAtInterrupt)
  })

  it('T342-10: pauseIfPlaying の後は togglePause で通常どおり再開できる', () => {
    const state = fallingState()
    const board = makeBoard(state)

    board.pauseIfPlaying()
    expect(state.status).toBe('paused')

    board.togglePause()
    expect(state.status).toBe('playing')

    // 再開後は通常のトグルも往復する。
    board.togglePause()
    expect(state.status).toBe('paused')
  })
})
