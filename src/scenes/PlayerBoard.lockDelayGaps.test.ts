/**
 * ロックディレイの統合テスト — 境界・漏れ・失敗入力・復元まわりの
 * 追加観点 (Issue #141、テスト設計パスの GAP 項目)。
 *
 * 既存の `PlayerBoard.lockDelay.test.ts` (LD-01〜LD-08) が基本フローを
 * 固定しているのに対し、本ファイルは以下を固定する:
 * - 正確な 500ms 境界と単一フレームのオーバーシュート (LD-V03)
 * - 猶予中のピン留め (行・速度) と支え除去後の静止からの再落下 (LD-V04)
 * - 次ピースへのタイマー漏れが無いこと (LD-V05 / LD-V17)
 * - 失敗した移動・回転ではタイマーがリセットされないこと (LD-V09 / LD-V10、
 *   保留お邪魔が原因の回転棄却を含む LD-V10b)
 * - 空中での操作がタイマーを先行始動・先行消費しないこと (LD-V11)
 * - 回転で支えを失うとキャンセルされ、再着地で着地音が再発すること (LD-V14)
 * - 段差を跨いだまま支えが移る移動はリセット (キャンセルではない) (LD-V15)
 * - 猶予中の fast-fall が早期固定も加速もしないこと (LD-V19)
 * - 結果のみ回転の接地版 (ROT-V02)
 * - 復元された空中ピース / 支えを外された復元ピース (RS-V02 / RS-V03)
 * - 連鎖中・終端状態での入力がタイマー状態を作らないこと (PS-V03)
 * - 異常な deltaMS (0 / 負 / NaN) でタイマーが進まないこと (PS-V04)
 * - 1 セルピースの回転も成功操作としてリセットされること (SC-V01)
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { BoardEffects } from './effects/BoardEffects'
import { LOCK_DELAY_MS } from '../game/lockDelay'
import { hasEnteredWater } from '../game/spawn'
import type { SoundManager } from '../audio/SoundManager'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function freshState(): GameState {
  return createInitialGameState()
}

interface PlayerBoardInternals {
  lockDelayRemainingMs: number | null
  fastFallHeld: boolean
}

describe('PlayerBoard のロックディレイ追加観点 (Issue #141)', () => {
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

  function internals(): PlayerBoardInternals {
    return pb as unknown as PlayerBoardInternals
  }

  function landSfxCount(playSfx: ReturnType<typeof vi.fn>): number {
    return playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
      .length
  }

  /** 着地寸前 (空盤面の最下段へ) の 1 セルピース。 */
  function aboutToLandState(col = 2): GameState {
    const state = freshState()
    state.fallingBlock = { value: 1, col, row: 8.99, velocity: 5 }
    return state
  }

  /** 非同期の連鎖継続 (次スポーン) が進むまで実時間で待つ。 */
  async function flushChain(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 10))
  }

  /**
   * スポーン済みの次ピースを fast-fall で落とし、着地音が targetCount 回に
   * なるまで update を回す。着地したフレームで止まる。
   *
   * Issue #174: 着水前の startFastFall は no-op のため、スポーン直後に
   * 押しても落ちない。まず通常の update で空中フェーズと落下を進め、
   * 最下セルが着水した (hasEnteredWater) 時点で初めて startFastFall を
   * 1 回だけ押し、以後は保持したまま fast-fall で高速に配送する
   * (held は着地で自動解除されるため保持しっぱなしでよい, Issue #363)。
   */
  function dropUntilLandClick(
    playSfx: ReturnType<typeof vi.fn>,
    targetCount: number
  ): void {
    let dropped = false
    for (let i = 0; i < 1000 && landSfxCount(playSfx) < targetCount; i++) {
      const falling = pb!.getState()?.fallingBlock ?? null
      if (!dropped && falling !== null && hasEnteredWater(falling)) {
        pb!.startFastFall()
        dropped = true
      }
      pb!.update(ticker(16))
    }
    expect(landSfxCount(playSfx)).toBe(targetCount)
  }

  it('LD-V03: シーンレベルの正確な境界 — 着地後 499ms では固定されず、+1ms で固定される (着地 step の delta も数える)', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地 (タイマー始動、着地 step の 16ms も数える)。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    pb!.update(ticker(200))
    pb!.update(ticker(283)) // 着地 step から合計 499ms。
    expect(internals().lockDelayRemainingMs).toBe(1)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull()

    pb!.update(ticker(1)) // 合計 500ms で満了。
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][2]).toBe(1)
  })

  it('LD-V03b: 新規タイマーへの単一フレーム 600ms オーバーシュートはちょうど 1 回だけ固定し、次ピースへ残り時間を持ち越さない', async () => {
    const playSfx = vi.fn()
    const state = aboutToLandState()
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // 着地。
    pb!.update(ticker(600)) // 1 フレームで猶予を大きく超える。
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][2]).toBe(1)
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(1)
    expect(landSfxCount(playSfx)).toBe(1)

    await flushChain() // 連鎖継続で次ピースがスポーンする。
    expect(state.fallingBlock).not.toBeNull()
    expect(internals().lockDelayRemainingMs).toBeNull()
  })

  it('LD-V04: 猶予中はピースが着地行にピン留めされ (行・速度とも安定)、支えを失うと静止から落ち直す', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.board[9][2] = 6 // col=2 の最下段だけに足場。
    state.fallingBlock = { value: 1, col: 2, row: 7.99, velocity: 5 }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // 足場の上 (row=8) へ着地。
    expect(state.fallingBlock?.row).toBe(8)
    expect(state.fallingBlock?.velocity).toBe(0)

    // 多数のフレームにわたって行も速度も安定している (めり込み・蓄積なし)。
    for (let i = 0; i < 20; i++) {
      pb!.update(ticker(16))
      expect(state.fallingBlock?.row).toBe(8)
      expect(state.fallingBlock?.velocity).toBe(0)
    }
    expect(landSfxCount(playSfx)).toBe(1)

    // 支えを取り除くと、溜まった速度ではなく静止から落ち直す。
    state.board[9][2] = null
    pb!.update(ticker(16))
    expect(internals().lockDelayRemainingMs).toBeNull() // タイマーはキャンセル。
    expect(state.fallingBlock!.row).toBeGreaterThan(8)
    expect(state.fallingBlock!.row).toBeLessThan(8.5)
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(2)

    // 最下段へ再着地し、着地音がもう 1 回鳴る。
    for (let i = 0; i < 200 && landSfxCount(playSfx) < 2; i++) {
      pb!.update(ticker(16))
    }
    expect(landSfxCount(playSfx)).toBe(2)
    expect(state.fallingBlock?.row).toBe(9)
  })

  it('LD-V05: タイマーを部分消費したピースがハードドロップで固定されても、次ピースは自前の着地から全量 500ms と自前の着地音を持つ', async () => {
    const playSfx = vi.fn()
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = aboutToLandState()
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // ピース A 着地 (着地音 1 回目)。
    pb!.update(ticker(200)) // タイマーを 200ms だけ消費。
    expect(internals().lockDelayRemainingMs).toBe(284)
    pb!.tryHardDrop() // 残り 284ms を抱えたまま固定される。
    expect(state.board[9][2]).toBe(1)
    expect(state.fallingBlock).toBeNull()
    // 着地フィードバックは着地の瞬間の 1 回だけ: 猶予中のハードドロップが
    // 着地音・onLand を二重に発火しない (Issue #141 レビュー)。
    expect(landSfxCount(playSfx)).toBe(1)
    expect(onLand).toHaveBeenCalledTimes(1)
    expect(onLand).toHaveBeenCalledWith(9, 2)

    await flushChain() // ピース B がスポーンする。
    expect(state.fallingBlock).not.toBeNull()
    expect(internals().lockDelayRemainingMs).toBeNull()

    const clicksBeforeB = landSfxCount(playSfx)
    dropUntilLandClick(playSfx, clicksBeforeB + 1) // B 自身の着地音はちょうど 1 回。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    pb!.update(ticker(483))
    expect(state.board[8][2]).toBeNull() // A の上にまだ固定されない。
    pb!.update(ticker(1))
    expect(state.board[8][2]).toBe(1)
  })

  it('LD-V09: 猶予中の失敗した移動 (壁) ではタイマーはリセットされず、元のスケジュールで固定される', () => {
    const state = aboutToLandState(0) // 左壁際の列で着地させる。
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    pb!.tryMove(-1) // 壁で失敗する。
    expect(state.fallingBlock?.col).toBe(0)
    expect(internals().lockDelayRemainingMs).toBe(100) // リセットされていない。

    pb!.update(ticker(99))
    expect(state.board[9][0]).toBeNull()
    pb!.update(ticker(1)) // 着地からの合計 500ms で固定 (900ms ではない)。
    expect(state.board[9][0]).toBe(1)
  })

  it('LD-V10: 猶予中の失敗した回転 (全キック衝突) ではタイマーはリセットされず、状態はバイト同一で、元のスケジュールで固定される', () => {
    const state = freshState()
    // 床の上の横 straight。CW 回転するとセルが盤面外 (row >= 10) へ出る
    // ため、キック [0, -1, +1] の全てが失敗する。
    state.fallingBlock = {
      value: 2,
      col: 1,
      row: 8.99,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 0 },
        { value: 4, dCol: 2, dRow: 0 },
      ],
    }
    makeBoard(state)

    pb!.update(ticker(16)) // 着地 (アンカー row=9)。
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    const before = JSON.stringify({
      falling: state.fallingBlock,
      board: state.board,
    })
    pb!.tryRotate('right') // 全キック失敗。
    expect(
      JSON.stringify({ falling: state.fallingBlock, board: state.board })
    ).toBe(before)
    expect(internals().lockDelayRemainingMs).toBe(100)

    pb!.update(ticker(99))
    expect(state.board[9][1]).toBeNull()
    pb!.update(ticker(1))
    // 回転していない元の形で固定される。
    expect(state.board[9][1]).toBe(2)
    expect(state.board[9][2]).toBe(3)
    expect(state.board[9][3]).toBe(4)
  })

  it('LD-V10b: 猶予中の回転が保留お邪魔干渉で棄却された場合はタイマーはリセットされず、状態はバイト同一で、元のスケジュールで固定される (対照: お邪魔無しでは同じ回転が成功する)', () => {
    // 高いスタック (col=1 の row 1..9) の上に乗った縦ドミノ。アンカー
    // row=-1 で接地し、下セル (1,0) がスタックに支えられる。CW 回転の
    // 結果セルは (1,-1) / (0,-1) で保留お邪魔の占有行 (row -1) にかかり、
    // キック -1 / +1 の結果セルもそれぞれ (0,-1) / (2,-1) を含むため、
    // 保留お邪魔 3 個 (col 0..2, row -1) で全キックがお邪魔だけを理由に
    // 塞がれる (回転結果セルは盤面セルとは一切重ならない)。
    function stackedDominoState(): GameState {
      const state = freshState()
      for (let r = 1; r < state.rows; r++) state.board[r][1] = 6
      state.fallingBlock = {
        value: 2,
        col: 1,
        row: -1,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 0, dRow: 1 },
        ],
      }
      return state
    }

    // 対照: お邪魔が無ければ同じ接地・同じ残り時間から同じ回転が成功
    // する (棄却の原因が保留お邪魔であることの帰属)。
    const controlState = stackedDominoState()
    makeBoard(controlState)
    // 復元時点で接地しているため、タイマーは全量で再開している。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS)
    pb!.update(ticker(16))
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)
    pb!.tryRotate('right')
    expect(controlState.fallingBlock?.cells).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: -1, dRow: 0 },
    ])
    pb!.destroy()
    pb = null

    // 本体: 保留お邪魔 3 個があると回転は棄却され、タイマーは
    // リフレッシュされない。
    const state = stackedDominoState()
    makeBoard(state)
    pb!.garbageReceived(3) // rng=0 → [1, 1, 1]、占有は (0..2, -1)。
    expect(state.pendingGarbage).toEqual([1, 1, 1])
    pb!.update(ticker(16))
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    const before = JSON.stringify(state)
    pb!.tryRotate('right') // 全キックが保留お邪魔で塞がれ棄却される。
    expect(JSON.stringify(state)).toBe(before)
    expect(internals().lockDelayRemainingMs).toBe(100) // リフレッシュされていない。

    pb!.update(ticker(99))
    expect(state.board[0][1]).toBeNull()
    pb!.update(ticker(1)) // 着地からの合計 500ms で固定 (リフレッシュされていたら 900ms)。
    expect(state.fallingBlock).toBeNull()
    expect(state.board[0][1]).toBe(3)
  })

  it('LD-V11: 空中での移動・回転はタイマーを始動も先行消費もせず、着地から全量 500ms が使える', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 3,
      velocity: 1.5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 0 },
      ],
    }
    makeBoard(state, playSfx)

    pb!.tryMove(1) // 空中の移動成功。
    pb!.tryRotate('right') // 空中の回転成功 (縦ドミノになる)。
    expect(state.fallingBlock?.col).toBe(3)
    expect(internals().lockDelayRemainingMs).toBeNull() // 始動していない。
    expect(landSfxCount(playSfx)).toBe(0)

    // 着地寸前へ進めて着地させる (縦ドミノの着地アンカー行は 8)。
    state.fallingBlock!.row = 7.99
    state.fallingBlock!.velocity = 5
    pb!.update(ticker(16))
    expect(landSfxCount(playSfx)).toBe(1)
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16) // 着地 step 分を引いた残り。

    pb!.update(ticker(483))
    expect(state.board[9][3]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[8][3]).toBe(2)
    expect(state.board[9][3]).toBe(3)
  })

  it('LD-V14: 回転で支えを失うとタイマーはキャンセルされ、再着地で着地音が再発し全量で数え直す', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.board[9][2] = 6 // col=2 の最下段だけに足場。
    // 縦ドミノ。下セル (col=2) が足場に乗って着地する。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: 6.99,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
      ],
    }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // アンカー row=7 で着地。
    expect(state.fallingBlock?.row).toBe(7)
    expect(landSfxCount(playSfx)).toBe(1)
    pb!.update(ticker(200))
    expect(internals().lockDelayRemainingMs).toBe(284)

    // CW 回転で横向きになると、どちらのセルの下にも足場が無くなる。
    pb!.tryRotate('right')
    expect(state.fallingBlock?.cells).toEqual([
      { value: 1, dCol: 0, dRow: 0 },
      { value: 2, dCol: -1, dRow: 0 },
    ])
    expect(internals().lockDelayRemainingMs).toBeNull() // キャンセル。
    expect(landSfxCount(playSfx)).toBe(1) // 回転では鳴らない。

    // 落下して再着地し、着地音がもう 1 回鳴る (アンカー row=8)。
    for (let i = 0; i < 200 && landSfxCount(playSfx) < 2; i++) {
      pb!.update(ticker(16))
    }
    expect(landSfxCount(playSfx)).toBe(2)
    expect(state.fallingBlock?.row).toBe(8)
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    pb!.update(ticker(483))
    expect(state.board[8][2]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[8][2]).toBe(1)
    // (8,1) の 2 は下が空いているため、Issue #143 の settle で
    // (9,1) へ落ちてから判定される。
    expect(state.board[8][1]).toBeNull()
    expect(state.board[9][1]).toBe(2)
  })

  it('LD-V15: 段差を跨いだまま支えが他方のセルへ移る移動は、キャンセルではなくリセットで、着地音は再発しない', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.board[9][3] = 6 // col=3 の最下段だけに段差。
    // 横ドミノ。右セル (col=3) が段差に乗って着地する。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: 7.99,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 1, dRow: 0 },
      ],
    }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // アンカー row=8 で着地 (右セルが支え)。
    expect(state.fallingBlock?.row).toBe(8)
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    // 右へ移動すると支えは左セル (col=3) の下へ移るが、接地したままで、
    // 着地行は新しい支えから再計算されても row=8 のまま (スナップ先は同じ行)。
    pb!.tryMove(1)
    expect(state.fallingBlock?.col).toBe(3)
    expect(state.fallingBlock?.row).toBe(8)
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS) // リセット。
    expect(landSfxCount(playSfx)).toBe(1) // 再着地ではないので鳴らない。

    pb!.update(ticker(499))
    expect(state.board[8][3]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[8][3]).toBe(1)
    // (8,4) の 2 は下が空いているため、Issue #143 の settle で
    // (9,4) へ落ちてから判定される。
    expect(state.board[8][4]).toBeNull()
    expect(state.board[9][4]).toBe(2)
  })

  it('LD-V17: 空中からのハードドロップは即固定し、次ピースへタイマー状態を残さない (自前の全量 + 着地音)', async () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: 3, velocity: 1 }
    makeBoard(state, playSfx)

    pb!.tryHardDrop() // 猶予を経由せず即固定。
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][2]).toBe(1)
    expect(landSfxCount(playSfx)).toBe(1)
    expect(internals().lockDelayRemainingMs).toBeNull()

    await flushChain()
    expect(state.fallingBlock).not.toBeNull()
    dropUntilLandClick(playSfx, 2) // 次ピース自身の着地音。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    pb!.update(ticker(483))
    expect(state.board[8][2]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[8][2]).toBe(1)
  })

  it('LD-V19: 猶予中の fast-fall (startFastFall) は早期固定も接地ピースの加速もせず、満了でのみ固定され、次ピースへ持ち越されない (Issue #363)', async () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    pb!.startFastFall() // 猶予中の fast-fall 入力 (held は立つ)。
    expect(internals().fastFallHeld).toBe(true)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[9][2]).toBeNull()

    pb!.update(ticker(99)) // 満了直前: 固定されず、行・速度もピン留めのまま。
    expect(state.fallingBlock?.row).toBe(9)
    expect(state.fallingBlock?.velocity).toBe(0)
    expect(state.board[9][2]).toBeNull()

    pb!.update(ticker(1)) // 満了で初めて固定される。
    expect(state.board[9][2]).toBe(1)

    await flushChain() // 次ピースへ fast-fall の held は持ち越されない。
    expect(state.fallingBlock).not.toBeNull()
    expect(internals().fastFallHeld).toBe(false)
  })

  it('ROT-V02: 接地中の掃引衝突回転 (結果のみ判定) は猶予中に成功し、タイマーをリセットする', () => {
    const playSfx = vi.fn()
    const state = freshState()
    // 床の上の縦ドミノ。CCW 回転で下セルが (2,9) → (3,8) へ移る際の
    // 対角セル (3,9) にペグを置く (最終セル (2,8) / (3,8) とは重ならない)。
    state.board[9][3] = 5
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: 7.99,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
      ],
    }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // アンカー row=8 で着地。
    expect(landSfxCount(playSfx)).toBe(1)
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    pb!.tryRotate('left') // 掃引経路はペグと重なるが結果セルのみで成功。
    expect(state.fallingBlock?.cells).toEqual([
      { value: 1, dCol: 0, dRow: 0 },
      { value: 2, dCol: 1, dRow: 0 },
    ])
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS) // リセット。

    pb!.update(ticker(499))
    expect(state.board[8][2]).toBeNull()
    pb!.update(ticker(1))
    // 回転後の形で固定される (ペグはそのまま)。ただし (8,2) の 1 は
    // 下が空いているため、Issue #143 の settle で (9,2) へ落ちてから
    // 判定される。
    expect(state.board[8][2]).toBeNull()
    expect(state.board[8][3]).toBe(2)
    expect(state.board[9][2]).toBe(1)
    expect(state.board[9][3]).toBe(5)
  })

  it('RS-V02: 復元された空中ピースには着地音もタイマーも無く、自然な着地が新規着地として振る舞う', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: 5, velocity: 3 }
    makeBoard(state, playSfx)

    // 空中の間は着地音もタイマーも無い。
    for (let i = 0; i < 5; i++) pb!.update(ticker(16))
    expect(landSfxCount(playSfx)).toBe(0)
    expect(internals().lockDelayRemainingMs).toBeNull()
    expect(state.fallingBlock).not.toBeNull()

    // 着地寸前へ進めて自然に着地させる: 着地音 1 回 + 全量 500ms。
    state.fallingBlock!.row = 8.99
    state.fallingBlock!.velocity = 5
    pb!.update(ticker(16))
    expect(landSfxCount(playSfx)).toBe(1)
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    pb!.update(ticker(483))
    expect(state.board[9][2]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[9][2]).toBe(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('RS-V03: 復元された接地ピースを update 前に支えから外すと、保留中の復元着地音は破棄され、本当の再着地で 1 回だけ鳴る', () => {
    const playSfx = vi.fn()
    const state = freshState()
    state.board[9][2] = 6 // col=2 の最下段だけに足場。
    state.fallingBlock = { value: 1, col: 2, row: 8, velocity: 0 }
    makeBoard(state, playSfx)
    // 復元時点ではタイマーが全量で再開し、着地音は保留されている。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS)

    pb!.tryMove(1) // どの update より前に支えの無い col=3 へ外す。
    expect(internals().lockDelayRemainingMs).toBeNull() // キャンセル。

    // 落下中は復元分の着地音は鳴らない。
    for (let i = 0; i < 5; i++) pb!.update(ticker(16))
    expect(landSfxCount(playSfx)).toBe(0)
    expect(state.fallingBlock!.row).toBeGreaterThan(8)

    // 本当の再着地 (最下段) で初めて 1 回だけ鳴る。
    for (let i = 0; i < 200 && landSfxCount(playSfx) < 1; i++) {
      pb!.update(ticker(16))
    }
    expect(landSfxCount(playSfx)).toBe(1)
    expect(state.fallingBlock?.row).toBe(9)

    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.board[9][3]).toBe(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('PS-V03: 連鎖中の入力はタイマー状態を作らず、次ピースの着地ディレイはきれいな全量 500ms になる', async () => {
    const playSfx = vi.fn()
    const state = freshState()
    // Issue #148: 本テストの意図は連鎖中入力と着地ディレイであり、
    // 7 全消しでランが終了するモードは対象外。既定モードが
    // timeAttack になったため scoreAttack を明示する
    // (timeAttack では同じ盤面がクリアになる)。
    state.mode = 'scoreAttack'
    // 固定すると 7 の列が消える 1 ステップ連鎖の局面。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    makeBoard(state, playSfx)

    pb!.update(ticker(16)) // 着地。
    pb!.update(ticker(500)) // 満了 → 固定 → 連鎖開始 (isChaining は同期的)。
    expect(state.board[9][4]).toBe(1)

    // 連鎖中の入力はすべて封じられ、held もタイマーも作らない。
    pb!.tryMove(1)
    pb!.tryRotate('right')
    pb!.startFastFall()
    pb!.tryHardDrop()
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][4]).toBe(1)
    expect(internals().fastFallHeld).toBe(false)
    expect(internals().lockDelayRemainingMs).toBeNull()

    await flushChain() // 連鎖完了 → 次ピースのスポーン。
    expect(state.fallingBlock).not.toBeNull()

    dropUntilLandClick(playSfx, 2) // 1 回目は先のピースの着地音。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)
    pb!.update(ticker(483))
    expect(state.fallingBlock).not.toBeNull()
    pb!.update(ticker(1))
    expect(state.fallingBlock).toBeNull() // 満了で固定された。
  })

  it('PS-V03b: 終端状態 (gameover) での入力はタイマーも held も作らず、落下ピースを変えない', () => {
    const state = freshState()
    state.status = 'gameover'
    state.fallingBlock = { value: 1, col: 2, row: 3, velocity: 1 }
    makeBoard(state)

    const before = JSON.stringify(state.fallingBlock)
    pb!.tryMove(1)
    pb!.tryRotate('right')
    pb!.startFastFall()
    pb!.tryHardDrop()
    expect(JSON.stringify(state.fallingBlock)).toBe(before)
    expect(internals().fastFallHeld).toBe(false)
    expect(internals().lockDelayRemainingMs).toBeNull()
  })

  it('PS-V04: 異常な deltaMS (0 / 負 / NaN / 巨大な負値) では接地タイマーは進まず・戻らず・満了せず、有効な累積 500ms で固定される', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)

    for (const bad of [0, -100, NaN, -1e9]) {
      pb!.update(ticker(bad))
      expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS - 16)
      expect(state.fallingBlock?.row).toBe(9)
      expect(state.board[9][2]).toBeNull()
    }

    pb!.update(ticker(483))
    expect(state.board[9][2]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[9][2]).toBe(1)
  })

  it('SC-V01: 猶予中の 1 セルピースの回転は成功操作として数えられ、タイマーをリセットする', () => {
    const state = aboutToLandState()
    makeBoard(state)

    pb!.update(ticker(16)) // 着地。
    pb!.update(ticker(384))
    expect(internals().lockDelayRemainingMs).toBe(100)

    pb!.tryRotate('right') // 見た目は変わらないが回転は成功する。
    expect(internals().lockDelayRemainingMs).toBe(LOCK_DELAY_MS)

    pb!.update(ticker(499))
    expect(state.board[9][2]).toBeNull()
    pb!.update(ticker(1))
    expect(state.board[9][2]).toBe(1)
  })
})
