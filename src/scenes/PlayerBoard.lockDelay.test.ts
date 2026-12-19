/**
 * ロックディレイの統合テスト (Issue #141)。
 *
 * PlayerBoard の実フローで固定する:
 * - 着地しても即固定されず、着地音 (block-land) は着地の瞬間に鳴る。
 * - 猶予中の移動・回転は可能で、成功するたびにタイマーが全量リセット
 *   される (上限なし = 粘れる)。
 * - 支えを失うと落下が再開してタイマーはキャンセルされ、再着地で
 *   着地音がもう 1 回鳴って数え直しになる。
 * - ハードドロップは猶予を経由せず即固定する。
 * - 復元 (initWithState) で着地済みのピースは全量の猶予で再開する。
 * - ポーズ中はタイマーが進まない。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { LOCK_DELAY_MS } from '../game/lockDelay'
import type { SoundManager } from '../audio/SoundManager'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function freshState(): GameState {
  return createInitialGameState()
}

describe('PlayerBoard のロックディレイ (Issue #141)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function makeBoard(
    state: GameState,
    playSfx?: ReturnType<typeof vi.fn>
  ): void {
    const soundManager =
      playSfx !== undefined ? ({ playSfx } as unknown as SoundManager) : null
    pb = new PlayerBoard({}, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
  }

  function landSfxCount(playSfx: ReturnType<typeof vi.fn>): number {
    return playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
      .length
  }

  /** 着地寸前 (空盤面の最下段へ) の 1 セルピース。 */
  function aboutToLandState(): GameState {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    return state
  }

  it('LD-01: 着地しても即固定されず、着地音は着地の瞬間に鳴り、LOCK_DELAY_MS 経過後に固定される', async () => {
    const playSfx = vi.fn()
    const state = aboutToLandState()
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // 着地 (タイマー始動)。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull() // まだ固定されていない。
    expect(landSfxCount(playSfx)).toBe(1) // 着地音は着地の瞬間。

    // 猶予の途中 (約 480ms) ではまだ固定されない。
    for (let i = 0; i < 30; i++) pb!.update(ticker(16))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull()
    expect(landSfxCount(playSfx)).toBe(1) // 着地音は増えない。

    // 猶予を消化し切ると従来の固定パスで固定される。
    for (let i = 0; i < 10; i++) pb!.update(ticker(16))
    expect(state.board[9][2]).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 10))
    // 連鎖 (消去なし) を経て次ブロックがスポーンしている。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBeLessThan(0)
    expect(LOCK_DELAY_MS).toBe(500)
  })

  it('LD-02: 猶予中の移動成功でタイマーがリセットされ、粘り続けられる (上限なし)', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    const falling = state.fallingBlock
    // 約 400ms ごとに左右へ 1 列ずつ往復する。合計は猶予 (500ms) を
    // 大きく超えるが、移動のたびにリセットされるため固定されない。
    let dir = 1
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < 25; i++) pb!.update(ticker(16))
      pb!.tryMove(dir)
      dir = -dir
      expect(state.fallingBlock).toBe(falling)
      expect(state.board[9][2]).toBeNull()
    }
    // 操作を止めれば猶予ぶんで固定される。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(1)
  })

  it('LD-03: 猶予中に支えを失うと落下が再開してタイマーはキャンセルされ、再着地で数え直しになる', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.board[9][2] = 6 // col=2 の最下段だけに足場。
    state.fallingBlock = { value: 1, col: 2, row: 7.99, velocity: 5 }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // 足場の上 (row=8) へ着地。
    expect(landSfxCount(playSfx)).toBe(1)
    expect(state.fallingBlock?.row).toBe(8)

    // 支えの無い col=3 へ移動すると落下が再開する。
    pb!.tryMove(1)
    for (let i = 0; i < 5; i++) pb!.update(ticker(16))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock!.row).toBeGreaterThan(8)

    // col=3 の最下段へ再着地し、着地音がもう 1 回鳴る。
    for (let i = 0; i < 100 && landSfxCount(playSfx) < 2; i++) {
      pb!.update(ticker(16))
    }
    expect(landSfxCount(playSfx)).toBe(2)
    expect(state.fallingBlock?.row).toBe(9)
    expect(state.board[9][3]).toBeNull() // 再着地直後はまだ固定されない。

    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board[9][3]).toBe(1)
  })

  it('LD-04: 猶予中の回転成功でもタイマーがリセットされる', () => {
    const state = freshState()
    // L ピース (スポーン向き)。平らな床への着地後も、結果セルのみで
    // 判定する回転 (Issue #141) で接地したまま向きを変えられる。
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 7.99,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    makeBoard(state)

    pb!.update(ticker(16)) // L として着地 (アンカー row=8)。
    expect(state.fallingBlock?.row).toBe(8)
    for (let i = 0; i < 25; i++) pb!.update(ticker(16)) // 約 400ms 経過。
    pb!.tryRotate('right') // 接地したまま回転できる。
    expect(state.fallingBlock?.cells).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
      { value: 4, dCol: -1, dRow: 1 },
    ])
    // 回転でリセットされたため、着地から 500ms を超えても固定されない。
    for (let i = 0; i < 25; i++) pb!.update(ticker(16))
    expect(state.board[8][2]).toBeNull()
    expect(state.board[8][1]).toBeNull()
    expect(state.board[9][1]).toBeNull()
    // 猶予を消化すると回転後の形で固定される。ただし (8,2) の 2 は
    // 下が空いているため、Issue #143 の settle で (9,2) へ落ちてから
    // 判定される (ロックしたセルは接地するまで消去判定に参加しない)。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board[8][2]).toBeNull()
    expect(state.board[9][2]).toBe(2)
    expect(state.board[8][1]).toBe(3)
    expect(state.board[9][1]).toBe(4)
  })

  it('LD-05: 猶予中のハードドロップはディレイを経由せず即固定する', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    for (let i = 0; i < 5; i++) pb!.update(ticker(16))
    expect(state.board[9][2]).toBeNull()

    pb!.tryHardDrop()
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][2]).toBe(1)
  })

  it('LD-06: 復元時に着地済みのピースは即固定されず、全量の猶予で再開し着地音が 1 回鳴る', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: 9, velocity: 0 }
    makeBoard(state, playSfx)

    pb!.update(ticker(16))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull()
    expect(landSfxCount(playSfx)).toBe(1)

    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board[9][2]).toBe(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('LD-07: ポーズ中はロックディレイが進まない', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    pb!.togglePause()
    for (let i = 0; i < 60; i++) pb!.update(ticker(16))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull()

    pb!.togglePause()
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board[9][2]).toBe(1)
  })

  it('LD-08: fast-fall の held は固定時ではなく着地時に解除される (Issue #363)', () => {
    const state = aboutToLandState()
    makeBoard(state)
    const heldOf = (): boolean =>
      (pb as unknown as { fastFallHeld: boolean }).fastFallHeld

    pb!.startFastFall()
    expect(heldOf()).toBe(true)
    pb!.update(ticker(16)) // 着地 (まだ固定されていない)。
    expect(state.board[9][2]).toBeNull()
    expect(heldOf()).toBe(false)
  })
})
