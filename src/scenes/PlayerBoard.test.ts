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
import { BubbleParticleSystem } from './effects/BubbleParticleSystem'
import { WaterSurface } from './effects/WaterSurface'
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
 * スポーンはビーカー上空 (row=-1) で起き、その時点では波紋も泡も出ない。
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
    expect(state.fallingBlock?.row).toBe(-1)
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
