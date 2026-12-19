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

/** private isChaining を読み書きする補助 (PlayerBoard.test.ts の流儀)。 */
function isChaining(pb: PlayerBoard): boolean {
  return (pb as unknown as { isChaining: boolean }).isChaining
}
function setChaining(pb: PlayerBoard, v: boolean): void {
  ;(pb as unknown as { isChaining: boolean }).isChaining = v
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

  it('T342-33: 連鎖中 (isChaining) の局面を paused 化すると、update を回しても連鎖・局面が進まない', () => {
    const state = fallingState()
    const board = makeBoard(state)
    setChaining(board, true)
    expect(isChaining(board)).toBe(true)

    board.pauseIfPlaying()
    expect(state.status).toBe('paused')
    const paused = snapshot(state)

    for (let i = 0; i < 100; i++) board.update(ticker(16))

    expect(isChaining(board)).toBe(true)
    expect(board.getState()).toEqual(paused)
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
