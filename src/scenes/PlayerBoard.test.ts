/**
 * PlayerBoard のお邪魔ブロック授受テスト (Issue #54 / レビュー指摘 S12)。
 *
 * 対象 (S7 で RNG を constructor DI 済み):
 * - `garbageReceived(count)`: 上から null セルに 1..6 のブロックを最大 count 個詰める。
 *   - status が playing 以外 / 連鎖中 / count<=0 では何もしない。
 *   - 空きが足りなければ詰められるだけで打ち切る。
 *   - 値は `floor(rng() * 6) + 1` で決まる (rng DI で決定論化)。
 * - `consumePendingGarbage()`: 保留量を返し 0 にリセットする。
 *
 * jsdom 環境。PIXI.Container/Text は canvas 無しでも構築できる。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { BoardRenderer } from './BoardRenderer'
import { BoardEffects } from './effects/BoardEffects'
import { BubbleParticleSystem } from './effects/BubbleParticleSystem'
import { WaterSurface } from './effects/WaterSurface'
import { AIR_PHASE_MS, SPAWN_ROW } from '../game/spawn'
import type { SoundManager } from '../audio/SoundManager'
import { DROP_BOOST_VELOCITY } from '../input/constants'
import { CELL_SIZE } from '../constants/colors'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'

function freshState(): GameState {
  return createInitialGameState()
}

/** private pendingGarbageOut を直接読み書きする補助。 */
function getPending(pb: PlayerBoard): number {
  return (pb as unknown as { pendingGarbageOut: number }).pendingGarbageOut
}
function setPending(pb: PlayerBoard, n: number): void {
  ;(pb as unknown as { pendingGarbageOut: number }).pendingGarbageOut = n
}
/** private isChaining を立てる補助 (連鎖中ガードの検証用)。 */
function setChaining(pb: PlayerBoard, v: boolean): void {
  ;(pb as unknown as { isChaining: boolean }).isChaining = v
}

describe('PlayerBoard.garbageReceived (S7 RNG DI)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('空盤面に count 個を上から詰める。値は rng で決まる', () => {
    // rng=0 → floor(0*6)+1 = 1。
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(3)

    const board = pb.getState()!.board
    // cols=5。上段から左→右の順で詰まる: (0,0),(0,1),(0,2)。
    expect(board[0][0]).toBe(1)
    expect(board[0][1]).toBe(1)
    expect(board[0][2]).toBe(1)
    expect(board[0][3]).toBeNull()
    // 合計 3 個だけ。
    expect(board.flat().filter(c => c !== null).length).toBe(3)
  })

  it('rng の値で詰めるブロック値が変わる (1..6 にマップ)', () => {
    // rng を順に返すスタブ。floor(v*6)+1 を確認。
    const seq = [0, 0.99, 0.5, 0.16, 0.34, 0.83]
    let i = 0
    pb = new PlayerBoard({}, null, { rng: () => seq[i++ % seq.length] })
    pb.initWithState(freshState())
    pb.garbageReceived(6)

    const flat = pb
      .getState()!
      .board.flat()
      .filter((c): c is BlockValue => c !== null)
    // floor(0*6)+1=1, floor(0.99*6)+1=6, floor(0.5*6)+1=4,
    // floor(0.16*6)+1=1, floor(0.34*6)+1=3, floor(0.83*6)+1=5
    expect(flat).toEqual([1, 6, 4, 1, 3, 5])
    // お邪魔は 7 にならない (1..6 のみ)。
    expect(flat.every(v => v >= 1 && v <= 6)).toBe(true)
  })

  it('count <= 0 では何もしない', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(0)
    pb.garbageReceived(-3)
    expect(
      pb
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })

  it('既存ブロックがある盤面では空きセルだけ上から埋める', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    const state = freshState()
    // (0,0) を埋めておく → garbage は (0,1) から詰まるはず。
    state.board[0][0] = 7
    pb.initWithState(state)
    pb.garbageReceived(2)

    const board = pb.getState()!.board
    expect(board[0][0]).toBe(7) // 既存は不変。
    expect(board[0][1]).toBe(1)
    expect(board[0][2]).toBe(1)
    expect(board[0][3]).toBeNull()
  })

  it('空きが count より少なければ詰められるだけで打ち切る', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    const state = freshState() // 5 x 10 = 50 セル。
    // 49 セルを埋め、残り 1 セル (最後の (9,4)) だけ空ける。
    for (let r = 0; r < state.rows; r++) {
      for (let c = 0; c < state.cols; c++) {
        state.board[r][c] = 1
      }
    }
    state.board[state.rows - 1][state.cols - 1] = null
    pb.initWithState(state)

    pb.garbageReceived(10) // 10 要求だが空きは 1 個だけ。
    const board = pb.getState()!.board
    expect(board[state.rows - 1][state.cols - 1]).toBe(1) // 1 個詰まった。
    // 盤面は満杯 (null なし)。
    expect(board.flat().every(c => c !== null)).toBe(true)
  })

  it('status が playing 以外なら捨てる (paused)', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    const state = freshState()
    state.status = 'paused'
    pb.initWithState(state)
    pb.garbageReceived(3)
    expect(
      pb
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })

  it('連鎖中 (isChaining) なら捨てる', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    setChaining(pb, true)
    pb.garbageReceived(3)
    expect(
      pb
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })

  it('state 未初期化なら no-op (throw しない)', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    expect(() => pb!.garbageReceived(3)).not.toThrow()
  })
})

describe('PlayerBoard.consumePendingGarbage', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('保留量を返して 0 にリセットする', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    setPending(pb, 5)
    expect(pb.consumePendingGarbage()).toBe(5)
    // 消費後は 0。
    expect(getPending(pb)).toBe(0)
    expect(pb.consumePendingGarbage()).toBe(0)
  })

  it('初期状態 (保留なし) は 0 を返す', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    expect(pb.consumePendingGarbage()).toBe(0)
  })

  it('initWithState で保留がリセットされる', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    setPending(pb, 7)
    // 再初期化すると pendingGarbageOut=0 に戻る。
    pb.initWithState(freshState())
    expect(pb.consumePendingGarbage()).toBe(0)
  })
})

/**
 * 着水スプラッシュの発火タイミング (Issue #68)。
 *
 * スポーンはビーカー上空 (row=SPAWN_ROW=-2) で起き、その時点では波紋も泡も出ない。
 * ブロック中心が水面 (row=-0.5 の閾値) を下向きに跨いだフレームでだけ
 * `BoardEffects.onEnterWater` 経由の控えめなスプラッシュ (0.7) と
 * kind:'spawn' の泡 3 個が 1 回だけ出ることを縛る。
 *
 * 下位演出は WaterSurface / BubbleParticleSystem の prototype spy で観測し、
 * Ticker は { deltaMS } スタブで手動駆動する。
 */
describe('PlayerBoard の着水スプラッシュ (Issue #68)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  function spyEffects(): {
    splash: ReturnType<typeof vi.spyOn>
    emitBubbles: ReturnType<typeof vi.spyOn>
    shake: ReturnType<typeof vi.spyOn>
  } {
    return {
      splash: vi.spyOn(WaterSurface.prototype, 'splash'),
      emitBubbles: vi.spyOn(BubbleParticleSystem.prototype, 'emitBubbles'),
      shake: vi.spyOn(BoardRenderer.prototype, 'shake'),
    }
  }

  it('F1: row=-0.55 から水面を跨ぐ update で splash (0.7) 1 回と spawn 泡 3 個が出て、シェイクは増えない', () => {
    const { splash, emitBubbles, shake } = spyEffects()
    const state = freshState()
    // 下向き速度 5: 50ms で row=-0.55 → -0.29 と閾値 -0.5 を跨ぐ。
    state.fallingBlock = { value: 2, col: 2, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(50))

    expect(splash).toHaveBeenCalledTimes(1)
    expect(splash).toHaveBeenCalledWith(2 * 48 + 24, 0.7)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
    expect(emitBubbles).toHaveBeenCalledWith({
      x: 2 * 48 + 24,
      y: 0,
      kind: 'spawn',
      count: 3,
    })
    expect(shake).not.toHaveBeenCalled()
  })

  it('F2: 水面通過後も update を続けても splash は増えない (1 回だけ)', () => {
    const { splash, emitBubbles } = spyEffects()
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(50)) // 着水フレーム。
    for (let i = 0; i < 5; i++) pb.update(ticker(50))

    expect(splash).toHaveBeenCalledTimes(1)
    expect(emitBubbles).toHaveBeenCalledTimes(1)
  })

  it('F3: 復元直後から既に水中 (row=1.0) のブロックでは splash が出ない', () => {
    const { splash, emitBubbles } = spyEffects()
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: 1.0, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    pb.update(ticker(16))

    expect(splash).not.toHaveBeenCalled()
    expect(emitBubbles).not.toHaveBeenCalled()
  })

  it('F4: 連鎖完了後の次スポーン経路では着水スプラッシュ (0.7 / spawn 泡) は出ない', async () => {
    const { splash, emitBubbles } = spyEffects()
    const state = freshState()
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    // 着地寸前 (landingRow=9) のブロック。着水判定の対象外の行から始まる。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 連鎖シーケンス開始。
    // runChain (消去なし) の継続で次ブロックがスポーンされるまで待つ。
    await new Promise(resolve => setTimeout(resolve, 10))

    // 次ブロックはビーカー上空にスポーンされた (スポーン自体は無演出)。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.status).toBe('playing')
    // 着地の splash (1.0) はあるが、着水 (0.7) は 0 回。
    const enterWaterSplashes = splash.mock.calls.filter(
      (c: unknown[]) => c[1] === 0.7
    )
    expect(enterWaterSplashes).toHaveLength(0)
    const spawnBubbles = emitBubbles.mock.calls.filter(
      (c: unknown[]) => (c[0] as { kind: string }).kind === 'spawn'
    )
    expect(spawnBubbles).toHaveLength(0)
  })

  it('F5: 満杯列の上のはみ出しブロックが連鎖確定後も残ると gameover に遷移し onGameOver が 1 回呼ばれる (Issue #71 水面ルール)', async () => {
    // 旧 F5 は「スポーン位置が埋まっていると gameover」だったが、Issue #71 で
    // スポーン不能による gameover を廃止し水面ルールに置き換えたため、
    // 満杯列へ着地 → はみ出し → 連鎖で救済されず残存 → gameover の
    // シナリオに書き換えた。
    spyEffects()
    const onGameOver = vi.fn()
    const state = freshState()
    // col=1 を満杯にする。値は 6 で統一し、はみ出し (2) とも合計 7 の
    // 連鎖を作らない (2+6=8、6 単独・6+6 は 7 にならない)。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // col=1 の上に着地 (はみ出し) → 連鎖シーケンス開始。
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(state.status).toBe('gameover')
    expect(state.fallingBlock).toBeNull()
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })
})

/**
 * 空中フェーズ (Issue #71)。
 *
 * スポーンしたブロックは AIR_PHASE_MS (2000ms) の間、空中に留まって
 * 左右移動だけができ、満了後に落下フェーズへ移る。満了フレーム自体は
 * 空中として消費され、落下は次フレームから始まる (現行実装の意味論)。
 * Ticker は { deltaMS } スタブで手動投入し、累積時間で境界を固定する。
 */
describe('PlayerBoard の空中フェーズ (Issue #71)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** 空中 (row=SPAWN_ROW) の fallingBlock を持つ state で初期化する。 */
  function initAirborne(
    overrides: Partial<{
      value: BlockValue
      col: number
      row: number
      velocity: number
    }> = {}
  ): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      ...overrides,
    }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    return state
  }

  it('AIR-01: スポーン直後の update(16ms) では row=SPAWN_ROW のままで velocity も変化しない', () => {
    const state = initAirborne()
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('AIR-02: 累積 1999ms (境界 -1) では落下が始まらない', () => {
    const state = initAirborne()
    pb!.update(ticker(1000))
    pb!.update(ticker(999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('AIR-03: 累積ちょうど 2000ms のフレームでも落下は始まらない (満了フレームは空中として消費)', () => {
    const state = initAirborne()
    pb!.update(ticker(AIR_PHASE_MS))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('AIR-04: 累積 2000ms を超えた次のフレームで初めて row > SPAWN_ROW になる', () => {
    const state = initAirborne()
    pb!.update(ticker(AIR_PHASE_MS))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(1))
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })

  it('AIR-05: 空中の tryMove では col のみ変化し、row とタイマーは不変', () => {
    const state = initAirborne()
    pb!.update(ticker(1000)) // タイマーを半分消費。
    pb!.tryMove(1)
    expect(state.fallingBlock?.col).toBe(3)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    // タイマーがリセットされていなければ、残り 1000ms で満了する。
    pb!.update(ticker(1000))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW) // 満了フレームは空中。
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })

  it('AIR-06: 空中の端列では盤外へ出ない', () => {
    const state = initAirborne({ col: 0 })
    pb!.tryMove(-1)
    expect(state.fallingBlock?.col).toBe(0)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-07: 空中は満杯列の上でも tryMove で進入できる', () => {
    const state = initAirborne({ col: 2 })
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    pb!.tryMove(1)
    expect(state.fallingBlock?.col).toBe(3)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-08: 空中 tryDrop でタイマーが 0 化し、次 update から落下し、velocity に DROP_BOOST が加算される', () => {
    const state = initAirborne()
    pb!.tryDrop()
    expect(state.fallingBlock?.velocity).toBe(DROP_BOOST_VELOCITY)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })

  it('AIR-09: 空中 tryDrop を 2 回押してもタイマーは 0 のままで、velocity は 2 回分加算される', () => {
    const state = initAirborne()
    pb!.tryDrop()
    pb!.tryDrop()
    expect(state.fallingBlock?.velocity).toBe(DROP_BOOST_VELOCITY * 2)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-10: ポーズ中はタイマーが減らない (ポーズ → update 複数回 → 再開)', () => {
    const state = initAirborne()
    pb!.togglePause()
    expect(state.status).toBe('paused')
    pb!.update(ticker(500))
    pb!.update(ticker(500))
    pb!.togglePause()
    expect(state.status).toBe('playing')
    // ポーズ中の 1000ms が消費されていなければ、再開後 1999ms では落ちない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-11: 連鎖中はタイマーが減らない', () => {
    const state = initAirborne()
    setChaining(pb!, true)
    pb!.update(ticker(1000))
    pb!.update(ticker(1000))
    setChaining(pb!, false)
    // 連鎖中の 2000ms が消費されていなければ、解除後 1999ms では落ちない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-12: 連鎖中の tryDrop はタイマーも velocity も変えない', () => {
    const state = initAirborne()
    setChaining(pb!, true)
    pb!.tryDrop()
    expect(state.fallingBlock?.velocity).toBe(0)
    setChaining(pb!, false)
    // タイマーが残っていれば 1999ms では落ちない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-13: 空中明けの落下で enteredWater スプラッシュがちょうど 1 回だけ出る (スポーン時 0 回・着水時 1 回)', () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const emitBubbles = vi.spyOn(BubbleParticleSystem.prototype, 'emitBubbles')
    const state = initAirborne()
    pb!.update(ticker(AIR_PHASE_MS)) // 空中満了フレーム。
    // スポーン〜空中フェーズではスプラッシュも泡も出ない。
    expect(splash).not.toHaveBeenCalled()
    expect(emitBubbles).not.toHaveBeenCalled()

    for (let i = 0; i < 30; i++) pb!.update(ticker(50))
    const enterWaterSplashes = splash.mock.calls.filter(
      (c: unknown[]) => c[1] === 0.7
    )
    expect(enterWaterSplashes).toHaveLength(1)
    const spawnBubbles = emitBubbles.mock.calls.filter(
      (c: unknown[]) => (c[0] as { kind: string }).kind === 'spawn'
    )
    expect(spawnBubbles).toHaveLength(1)
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })

  it('AIR-14: 空中フェーズ中はスプラッシュ・泡・シェイクが出ない', () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const emitBubbles = vi.spyOn(BubbleParticleSystem.prototype, 'emitBubbles')
    const shake = vi.spyOn(BoardRenderer.prototype, 'shake')
    initAirborne()
    pb!.update(ticker(1000))
    pb!.update(ticker(999))
    expect(splash).not.toHaveBeenCalled()
    expect(emitBubbles).not.toHaveBeenCalled()
    expect(shake).not.toHaveBeenCalled()
  })

  it('AIR-15: deltaMS=0 では不変で例外なし', () => {
    const state = initAirborne()
    expect(() => pb!.update(ticker(0))).not.toThrow()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('AIR-16: 連鎖完了後の次スポーンではタイマーが全量に戻る', async () => {
    const state = freshState()
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 連鎖 (消去なし) → 次スポーン。
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)

    // 新ブロックのタイマーが全量 (2000ms) なら 1999ms では落ちない。
    pb.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })
})

/**
 * 空中タイマーの復元導出 (Issue #71)。
 *
 * GameState にはタイマーを持たせず、`initWithState` が fallingBlock.row から
 * 導出する: `row <= SPAWN_ROW` なら空中 (タイマー全量)、それより下なら
 * 落下フェーズ (タイマー 0)。境界と再初期化時のリセットを固定する。
 */
describe('PlayerBoard の空中タイマー復元 (Issue #71)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  function initWith(row: number, velocity = 0): GameState {
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row, velocity }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    return state
  }

  it('RST-01: row=SPAWN_ROW で init すると空中扱い (1999ms では落ちない)', () => {
    const state = initWith(SPAWN_ROW)
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('RST-02: row=-0.9999 で init すると初回 update から落下する', () => {
    const state = initWith(-0.9999)
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(-0.9999)
  })

  it('RST-03: row=3.5 で init すると初回から落下し、空中待ちはない', () => {
    const state = initWith(3.5)
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(3.5)
  })

  it('RST-04: row=-0.5 で init すると落下フェーズ扱いで、着水スプラッシュが誤発火しない', () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const state = initWith(-0.5)
    pb!.update(ticker(50))
    pb!.update(ticker(50))
    pb!.update(ticker(50))
    expect(state.fallingBlock?.row).toBeGreaterThan(-0.5)
    expect(splash).not.toHaveBeenCalled()
  })

  it('RST-05: fallingBlock=null で init すると、前盤面の空中残り時間が漏れない', () => {
    // 前盤面でタイマーを 1500ms 消費する (残り 500ms)。
    const first = initWith(SPAWN_ROW)
    pb!.update(ticker(1500))
    expect(first.fallingBlock?.row).toBe(SPAWN_ROW)
    // fallingBlock=null で再初期化した後、水中のブロックが現れても
    // 前盤面の残り 500ms で空中待ちにならないこと。
    const second = freshState()
    pb!.initWithState(second)
    second.fallingBlock = { value: 2, col: 2, row: 3.5, velocity: 0 }
    pb!.update(ticker(16))
    expect(second.fallingBlock?.row).toBeGreaterThan(3.5)
  })

  it('RST-06: 空中途中の盤面を init し直すとタイマーが全量リセットされる', () => {
    initWith(SPAWN_ROW)
    pb!.update(ticker(1500)) // 残り 500ms まで消費。
    const state = initWith(SPAWN_ROW) // 別盤面で再初期化。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('RST-07: row=-2 で init しても空中扱い (<= SPAWN_ROW 判定)', () => {
    const state = initWith(-2)
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(-2)
  })
})

/**
 * 水面ルールの gameover 判定 (Issue #71、デシジョンテーブル B2)。
 *
 * 判定は runChain 継続内のみで、順序は ① 水面ルール (overflowBlock 残存)
 * → ② 次スポーン。Issue #83 で cleared 終了は撤去され、合計 7 の消去は
 * 得点のみ (GOV-02 / GOV-03 がその回帰防止)。
 * 消去ステップがあるシナリオは runChain の実 delay (250ms × 2 / step) を
 * 実時間で待つ。
 */
describe('PlayerBoard の水面ルール優先順位 (Issue #71 B2)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  /** col=1 が満杯 (6 で統一) で、着地寸前のブロックがはみ出しになる F5 系の土台。 */
  function overflowLandingState(): GameState {
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    return state
  }

  it('GOV-02 (Issue #83): 盤面の 7 が連鎖で全て消えても cleared にならず、残ったはみ出しで水面ルールの gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowBlock = { value: 2, col: 1 }
    // col=1 は満杯 (6 で統一) にして、連鎖の重力でも、はみ出しが沈まず
    // 終端まで残存する前提にする (空列だと沈み込んで解消してしまう)。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    // 盤面の 7 は col=2 の縦 3 連続だけ。これが連鎖で全て消える。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    // 着地して連鎖を起動するブロック (col=4 の最下段へ)。
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10) // chainStepDelayMs=0 (DI) のため連鎖は Promise 解決のみで完了する。

    // 7 全消しは得点のみで終了条件ではない (スコア制)。はみ出しが残るため
    // 水面ルールで gameover になる。
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
  })

  it('GOV-03 (Issue #83): はみ出し 7 が最後の 7 として連鎖消去されても cleared にならず、次スポーンして playing が続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowBlock = { value: 7, col: 1 }
    state.board[0][1] = 7
    state.board[1][1] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    expect(state.overflowBlock).toBeNull()
    expect(onGameOver).not.toHaveBeenCalled()
    // 次ブロックが空中へスポーンされている。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('GOV-04: はみ出しの下が消えて盤面内へ沈み込めば gameover にならず、次スポーンして playing が続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowBlock = { value: 2, col: 1 }
    state.board[8][1] = 3
    state.board[9][1] = 4 // 3+4=7 で消え、はみ出しが最下段へ沈む。
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.overflowBlock).toBeNull()
    expect(state.board[9][1]).toBe(2)
    // 次ブロックが空中へスポーンされている。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('GOV-05: 他列の消去だけでは沈まず、はみ出しが残って gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowBlock = { value: 2, col: 1 }
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6 // col=1 は満杯。
    state.board[8][3] = 3
    state.board[9][3] = 4 // 他列 (col=3) の消去だけが起きる。
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
  })

  it('GOV-06: gameover 確定後に update を繰り返しても onGameOver は増えず、スポーンもしない', async () => {
    const onGameOver = vi.fn()
    const state = overflowLandingState()
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16)) // はみ出し着地 → 連鎖 (消去なし) → gameover。
    await wait(10)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)

    for (let i = 0; i < 5; i++) pb.update(ticker(16))
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.fallingBlock).toBeNull()
    expect(state.status).toBe('gameover')
  })

  it('GOV-08: はみ出し着地では BoardEffects.onLand が呼ばれない', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = overflowLandingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 満杯列の上へ着地 (landingRow=-1)。
    await wait(10)

    // 着地自体は起きて、はみ出しとして固定されている。
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
    expect(onLand).not.toHaveBeenCalled()
  })

  it('GOV-09: gameover 時も overflowBlock は state に保持されたままになる', async () => {
    const state = overflowLandingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)
    expect(state.status).toBe('gameover')
    pb.update(ticker(16))
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
  })

  it('SPN-04: 連鎖完了 → スポーンで Next キューが 1 つ進む', async () => {
    const state = freshState()
    state.board[0][0] = 7 // cleared にならないための残 7。
    state.nextBlocks = [4, 5]
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 連鎖 (消去なし) → スポーン。
    await wait(10)

    // キュー先頭 (4) がスポーンし、キューは [5, 補充] に進む。
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.nextBlocks[0]).toBe(5)
    expect(state.nextBlocks).toHaveLength(2)
  })

  it('VS-05: 空中 / はみ出しを保有中に garbageReceived を受けても例外なく処理される', () => {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    }
    state.overflowBlock = { value: 3, col: 1 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    expect(() => pb!.garbageReceived(3)).not.toThrow()
    const placed = state.board.flat().filter(c => c !== null)
    expect(placed).toHaveLength(3)
    // 空中ブロックと、はみ出しはそのまま保持される。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.overflowBlock).toEqual({ value: 3, col: 1 })
  })

  it('REG-03: リスタート (再初期化) ではみ出し・空中タイマーが持ち越されない', () => {
    const first = freshState()
    first.fallingBlock = { value: 2, col: 2, row: SPAWN_ROW, velocity: 0 }
    first.overflowBlock = { value: 3, col: 1 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(first)
    pb.update(ticker(1500)) // 空中タイマーを途中まで消費。

    const second = freshState()
    second.fallingBlock = { value: 4, col: 2, row: 3.5, velocity: 0 }
    pb.initWithState(second)
    expect(pb.getState()).toBe(second)
    expect(second.overflowBlock ?? null).toBeNull()
    // 前盤面の空中残り時間が残っていれば落下が止まるが、持ち越されない。
    pb.update(ticker(16))
    expect(second.fallingBlock?.row).toBeGreaterThan(3.5)
  })

  it('REG-06: 一連のフロー (空中 → 落下 → はみ出し → 連鎖 → gameover) で console.error / warn が出ない', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 2, col: 1, row: SPAWN_ROW, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(AIR_PHASE_MS)) // 空中満了。
    for (let i = 0; i < 10 && state.status === 'playing'; i++) {
      pb.update(ticker(50)) // 落下 → はみ出し着地 → 連鎖開始。
      await wait(10)
    }
    expect(state.status).toBe('gameover')
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
  })
})

/**
 * 描画ポップバック非回帰 (Issue #68) の空中フェーズ経由版 (Issue #71)。
 *
 * 空中フェーズ (2000ms) を挟んでも、スポーンされた新ブロックの描画は
 * 前ブロックの着地位置ではなくスポーン位置 (y=-CELL_SIZE) から始まる。
 */
describe('PlayerBoard の描画ポップバック非回帰 (Issue #71 RND-10)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  interface RendererView {
    fallingVisual: { y: number; owner: unknown } | null
  }
  function fallingVisualOf(board: PlayerBoard): RendererView['fallingVisual'] {
    const renderer = (board as unknown as { renderer: BoardRenderer | null })
      .renderer
    return (renderer as unknown as RendererView).fallingVisual
  }

  it('RND-10: 空中 2000ms 経過後の落下 → 着地 → 次スポーンでも描画 y がスポーン位置から始まる', async () => {
    const state = freshState()
    state.board[0][0] = 7 // cleared にならないための残 7。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 1 個目が着地 → 連鎖 → 次スポーン (空中)。
    await new Promise(resolve => setTimeout(resolve, 10))
    const second = state.fallingBlock
    expect(second?.row).toBe(SPAWN_ROW)

    pb.update(ticker(16))
    // 2 個目の描画はスポーン位置から始まる (着地位置 ≈432 ではない)。
    expect(fallingVisualOf(pb)?.owner).toBe(second)
    expect(fallingVisualOf(pb)?.y).toBe(SPAWN_ROW * CELL_SIZE)

    // 空中を満了させ、落下 → 着地 → 3 個目のスポーンまで進める。
    pb.update(ticker(AIR_PHASE_MS))
    for (
      let i = 0;
      i < 200 && (state.fallingBlock === second || state.fallingBlock === null);
      i++
    ) {
      pb.update(ticker(50))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    const third = state.fallingBlock
    expect(third).not.toBeNull()
    expect(third).not.toBe(second)
    expect(third?.row).toBe(SPAWN_ROW)

    pb.update(ticker(16))
    expect(fallingVisualOf(pb)?.owner).toBe(third)
    expect(fallingVisualOf(pb)?.y).toBe(SPAWN_ROW * CELL_SIZE)
  })
})

/**
 * lock が no-op のときの着地演出 (Issue #71 レビュー N3)。
 *
 * 既にはみ出しがある状態で別の満杯列へ着地すると、lockFallingBlock は
 * no-op になり fallingBlock が残る。この場合、固定されていないので
 * block-land SFX と BoardEffects.onLand は出さない。ただし
 * startChainSequence は起動し、既存はみ出しの確定判定 (残存すれば
 * gameover) まで進むことを固定する。
 */
describe('PlayerBoard の lock no-op 時の着地演出 (Issue #71 レビュー N3)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  it('N3-01: 既存はみ出しがある状態で別の満杯列へ着地すると、block-land と onLand は出ないが連鎖継続で gameover まで確定する', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const onGameOver = vi.fn()
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    // 既存はみ出し (col=1)。col=1 は満杯 (6 で統一) で、連鎖の重力でも
    // 沈まず残存する。はみ出し (2) とも合計 7 の連鎖を作らない。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.overflowBlock = { value: 2, col: 1 }
    // 別の満杯列 col=3 (6 で統一)。ここへ着地すると lock が no-op になる。
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 3, col: 3, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // col=3 の上へ着地試行 → lock は no-op。

    // lock が no-op: fallingBlock は固定されず残り、既存はみ出しも不変。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.col).toBe(3)
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
    // (a) block-land SFX は呼ばれない (init の block-spawn は対象外)。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
    ).toHaveLength(0)
    // (b) BoardEffects.onLand は呼ばれない。
    expect(onLand).not.toHaveBeenCalled()

    // (c) それでも連鎖継続が起動し、既存はみ出しの残存で gameover が
    // 確定する (game-over SFX と onGameOver で継続の到達を固定する)。
    await wait(10)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'game-over')
    ).toHaveLength(1)
    // 終端でも未固定の fallingBlock と既存はみ出しはそのまま保持される。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
  })
})

/**
 * lock 成功時の着地演出 (Issue #71 レビュー第2巡 nit)。
 *
 * N3-01 は lock が no-op のときに演出が出ないこと (負側) を固定したが、
 * 固定成功時に演出が本当に出ること (正側) は未固定だった。block-land
 * 呼出を丸ごと消しても全テストが緑になる穴を塞ぐため、正側を固定する。
 * - はみ出し固定成功時: block-land SFX は 1 回出るが、onLand は出ない
 *   (GOV-08 の対)。
 * - 通常着地時: onLand が 1 回、block-land SFX も 1 回出る。
 */
describe('PlayerBoard の lock 成功時の着地演出 (Issue #71 レビュー第2巡)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  it('N3-02: 満杯列へ着地してはみ出しとして固定されると block-land が 1 回呼ばれ、onLand は呼ばれない', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    // col=1 は満杯 (6 で統一)。ここへ着地すると landingRow=-1 で
    // はみ出しとして固定される (GOV-08 と同じ土台)。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 満杯列の上へ着地 → はみ出しとして固定。
    await wait(10)

    // 固定自体は成功している (はみ出しとして保持される)。
    expect(state.overflowBlock).toEqual({ value: 2, col: 1 })
    expect(state.fallingBlock).toBeNull()
    // 固定成功したので block-land SFX は 1 回出る (init の block-spawn は対象外)。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
    ).toHaveLength(1)
    // はみ出し着地は水に触れていないため onLand は出ない (GOV-08 と対)。
    expect(onLand).not.toHaveBeenCalled()
  })

  it('N3-03: 満杯でない列へ通常着地すると onLand が 1 回呼ばれ、block-land も 1 回呼ばれる', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    // 空の col=2 の最下段 (row=9) へ通常着地する。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 固定。
    await wait(10)

    // 固定自体は成功している (盤面に置かれ、落下ブロックは消える)。
    expect(state.board[9][2]).toBe(1)
    expect(state.fallingBlock).not.toBeNull() // 連鎖後に次ブロックがスポーン済み。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    // 着地演出: onLand が着地セル (row=9, col=2) で 1 回出る。
    expect(onLand).toHaveBeenCalledTimes(1)
    expect(onLand).toHaveBeenCalledWith(9, 2)
    // block-land SFX も 1 回出る (init の block-spawn は対象外)。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
    ).toHaveLength(1)
  })
})

/**
 * 空中タイマーの復元導出の #75 境界ピン (SPAWN_ROW = -2 再定義後)。
 *
 * 既存 RST-01〜RST-07 (Issue #71) は row=SPAWN_ROW での空中扱いと
 * row=-0.9999 での落下開始を固定している。ここでは #75 の確定値として
 * 「row=-1 は落下フェーズとして再開する (空中にならない)」境界ちょうどと、
 * 「row <= SPAWN_ROW ではタイマー全量」を満了フレームまで含めて固定する。
 */
describe('PlayerBoard の空中タイマー復元 (Issue #75 境界)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  function initWith(row: number): GameState {
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    return state
  }

  it('RST75-01: row=-1 で復元すると空中フェーズにならず初回 update から落下する', () => {
    const state = initWith(-1)
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(-1)
    expect(state.fallingBlock?.velocity).toBeGreaterThan(0)
  })

  it('RST75-02: row=SPAWN_ROW (-2) で復元するとタイマー全量の空中フェーズになり、満了翌フレームから落ちる', () => {
    const state = initWith(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS)) // 満了フレームは空中として消費される。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })
})

/**
 * cleared 撤去とスコア制への是正 (Issue #83、デシジョンテーブル DT-1)。
 *
 * 合計 7 の消去は得点にのみ効き、ターゲット 7 を全消ししてもゲームは
 * 終わらない。終了条件は水面ルール (はみ出し残存) のみ。DT-1 行3 / 行4
 * (はみ出し残存 → gameover) は GOV-05 / GOV-02 が既にカバーするため、
 * ここでは行1 / 行2 (はみ出し無し → playing 継続) とその周辺を固定する。
 * 消去ステップがあるシナリオは runChain の実 delay (250ms × 2 / step) を
 * 実時間で待つ (GOV 系と同じ流儀)。
 */
describe('PlayerBoard の cleared 撤去 (Issue #83 DT-1)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  /**
   * kako 再現局面の土台: 盤面の 7 は col=2 の縦 3 連続 (7+7+7 特別消去)
   * だけ。はみ出しは無し。着地ブロック (値 1) は空の col=4 の最下段へ。
   */
  function sevenOnlyState(): GameState {
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-01: 盤面のみの 7+7+7 特別消去 (はみ出し無し) で連鎖解決後も status は playing のまま', async () => {
    const onGameOver = vi.fn()
    const state = sevenOnlyState()
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 連鎖 (7+7+7 消去)。
    await wait(10) // chainStepDelayMs=0 (DI) のため連鎖は Promise 解決のみで完了する。

    // 連鎖は実際に走り、盤面の 7 は全て消えている。
    expect(state.board.flat().filter(c => c === 7)).toHaveLength(0)
    // それでも cleared にはならず (終了条件ではない)、gameover でもない。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('QA83-02: 7 全消しの連鎖解決後も次ブロックが SPAWN_ROW にスポーンし Next キューが 1 つ進む', async () => {
    const state = sevenOnlyState()
    state.nextBlocks = [4, 5]
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.status).toBe('playing')
    // キュー先頭 (4) が空中へスポーンし、キューは [5, 補充] に進む。
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.nextBlocks[0]).toBe(5)
    expect(state.nextBlocks).toHaveLength(2)
  })

  it('QA83-03: 7 全消しでは score に 消去数×10 + 連鎖段数×50 だけが加算される', async () => {
    const state = sevenOnlyState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    // 3 セル消去 × 10 + 1 連鎖 × 50 = 80。終了ボーナス等は無い。
    expect(state.score).toBe(80)
    expect(state.chainCount).toBe(1)
    expect(state.status).toBe('playing')
  })

  it('QA83-04: 7 全消し時に puzzle-cleared SFX が鳴らない', async () => {
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = sevenOnlyState()
    pb = new PlayerBoard({}, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    // 連鎖自体は走っている (block-clear が 1 回鳴る)。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-clear')
    ).toHaveLength(1)
    // cleared 撤去により puzzle-cleared は一切鳴らない。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'puzzle-cleared')
    ).toHaveLength(0)
    expect(state.status).toBe('playing')
  })

  it('QA83-05: 残り 7 が 1 個の局面で連鎖解決しても playing 継続・スポーンする (境界+1)', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.board[0][0] = 7 // 消えずに残る唯一の 7。
    state.board[9][1] = 3
    state.board[9][2] = 4 // 3+4=7 で消える (7 そのものは消えない)。
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    await wait(10)

    expect(state.board.flat().filter(c => c === 7)).toHaveLength(1) // 7 は 1 個残ったまま (重力で落下はする)。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('QA83-06: 初期盤面に 7 が 1 個も無い局面で着地→消去なし連鎖でも終了せずスポーンする', async () => {
    const onGameOver = vi.fn()
    const state = freshState() // 空盤面 (7 は 0 個)。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 → 連鎖 (消去なし) → 次スポーン。
    await wait(50)

    expect(state.board[9][2]).toBe(1) // 着地ブロックは盤面に残る。
    expect(state.score).toBe(0)
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })
})

/**
 * お邪魔加算と onChain 発火の順序 (Issue #83、デシジョンテーブル DT-2)。
 *
 * VersusScene の transferGarbage は onChain の中で consumePendingGarbage()
 * を即時排出するため、「そのステップの floor(N/3) が onChain 時点で既に
 * pending に含まれている」ことが順序の芯になる。ここでは実連鎖経由で
 * onChain コールバック内から consume し、境界値 N ごとの量を固定する。
 * 既存の VersusScene.transferGarbage テストは pending を直接積むため
 * この順序は検出できない。
 */
describe('PlayerBoard のお邪魔加算順序 (Issue #83 DT-2)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  /**
   * onChain の内側で consumePendingGarbage() を呼ぶ盤面を作る。
   * consumed にはステップごとの consume 結果が順に記録される。
   */
  function boardRecordingConsume(state: GameState): {
    board: PlayerBoard
    consumed: number[]
  } {
    const consumed: number[] = []
    const board = new PlayerBoard(
      {
        onChain: () => {
          consumed.push(board.consumePendingGarbage())
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    board.initWithState(state)
    pb = board
    return { board, consumed }
  }

  /** 着地ブロック (値 1、空の col=4 の最下段へ) を持たせる。 */
  function withLanding(state: GameState): GameState {
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-07: onChain コールバック内の consume にそのステップ分の floor(N/3) が既に含まれ、二重 consume は 0', async () => {
    // N=6 の局面 (QA83-11 と同じ土台)。onChain 内で 2 回 consume し、
    // 1 回目に全量が取れて 2 回目が 0 になることで「発火前に加算済み」
    // かつ「滞留・二重計上なし」を同時に固定する。
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const consumed: number[] = []
    const secondConsumed: number[] = []
    const board = new PlayerBoard(
      {
        onChain: () => {
          consumed.push(board.consumePendingGarbage())
          secondConsumed.push(board.consumePendingGarbage())
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb = board
    board.initWithState(state)

    board.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([2]) // floor(6/3) が発火時点で既に入っている。
    expect(secondConsumed).toEqual([0])
    // 連鎖終了後も pending は 0 (滞留なし)。
    expect(board.consumePendingGarbage()).toBe(0)
  })

  it('QA83-08: N=3 の消去では onChain 時点の consume が 1 (floor(3/3))', async () => {
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    withLanding(state)
    const { consumed } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([1])
  })

  it('QA83-09: N=2 の消去では onChain 時点の consume が 0 (floor(2/3)、境界下)', async () => {
    const state = freshState()
    state.board[9][0] = 3
    state.board[9][1] = 4 // 3+4=7 で 2 セル消去。
    withLanding(state)
    const { consumed } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([0])
  })

  it('QA83-10: N=5 の消去では onChain 時点の consume が 1 (floor(5/3))', async () => {
    const state = freshState()
    // 縦 7+7+7 (3 セル) + 横 3+4 (2 セル) が同一ステップで消える。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.board[9][0] = 3
    state.board[9][1] = 4
    withLanding(state)
    const { consumed } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([1])
  })

  it('QA83-11: N=6 の消去では onChain 時点の consume が 2 (floor(6/3))', async () => {
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const { consumed } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([2])
  })

  it('QA83-12: N=9 の消去では onChain 時点の consume が 3 (floor(9/3))', async () => {
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][0] = 7
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const { consumed } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    await wait(10)

    expect(consumed).toEqual([3])
  })
})
