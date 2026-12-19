/**
 * PlayerBoard のお邪魔ブロック授受テスト (Issue #54 / レビュー指摘 S12)。
 *
 * 対象 (S7 で RNG を constructor DI 済み):
 * - `garbageReceived(count)`: 盤面へは書かず、保留キューに 1..6 のブロックを
 *   count 個積む (Issue #83 で保留キュー化。即書き込み前提の旧テストは新仕様に
 *   書き換えた)。
 *   - 終端状態 (gameover / cleared) / count<=0 では何もしない。連鎖中・
 *     ポーズ中でも破棄せずキューに入れる。
 *   - 値は `floor(rng() * 6) + 1` で決まる (rng DI で決定論化)。
 * - `consumePendingGarbage()`: 保留量を返し 0 にリセットする。
 *
 * jsdom 環境。PIXI.Container/Text は canvas 無しでも構築できる。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Graphics as PixiGraphics, type Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { BoardRenderer } from './BoardRenderer'
import { BoardEffects } from './effects/BoardEffects'
import { BubbleParticleSystem } from './effects/BubbleParticleSystem'
import { SplashDropletSystem } from './effects/SplashDropletSystem'
import { WaterSurface } from './effects/WaterSurface'
import {
  AIR_PHASE_MS,
  SPAWN_ROW,
  WATER_ENTRY_ROW,
  hasEnteredWater,
} from '../game/spawn'
import { LOCK_DELAY_MS } from '../game/lockDelay'
import { freeFallVelocityAtRow } from '../physics/UnderwaterPhysics'
import {
  findClearablePositions,
  findLandingRow,
  isGarbageBoardCell,
  markGarbageBoardCell,
} from '../game/board'
import type { SoundManager } from '../audio/SoundManager'
import { FAST_FALL_VELOCITY } from '../input/constants'
import {
  BLOCK_COLORS,
  CELL_SIZE,
  GARBAGE_BLOCK_COLOR,
} from '../constants/colors'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'
import {
  createEmptyBoard,
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'
import { singleCellPiece } from '../game/piece'
import { spawnColumn, spawnNextBlock } from '../game/spawn'
import type { PreviewPose } from '../game/nextAnimation'
import type { NextPanel } from './NextPanel'

function freshState(): GameState {
  const state = createInitialGameState()
  // Issue #362: 落下速度 (空中フェーズ / 水中抵抗) が難易度依存になった
  // ため、難易度自体を検証対象としない本ファイルの局面は従来物理の
  // ふつうに固定する (createInitialGameState の既定は やさしい =
  // 空中 2600ms / 抵抗 1.85 で、本ファイルのタイミング前提とずれる)。
  state.difficulty = 'normal'
  return state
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

describe('PlayerBoard.garbageReceived (S7 RNG DI / Issue #83 保留キュー)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('盤面へは書かず、保留キューに count 個積む。値は rng で決まる', () => {
    // rng=0 → floor(0*6)+1 = 1。
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(3)

    // 保留中は盤面セルではない (着地・連鎖・水面判定の対象外)。
    expect(
      pb
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])
  })

  it('rng の値で保留ブロック値が変わる (1..6 にマップ)', () => {
    // rng を順に返すスタブ。floor(v*6)+1 を確認。
    const seq = [0, 0.99, 0.5, 0.16, 0.34, 0.83]
    let i = 0
    pb = new PlayerBoard({}, null, { rng: () => seq[i++ % seq.length] })
    pb.initWithState(freshState())
    pb.garbageReceived(6)

    // floor(0*6)+1=1, floor(0.99*6)+1=6, floor(0.5*6)+1=4,
    // floor(0.16*6)+1=1, floor(0.34*6)+1=3, floor(0.83*6)+1=5
    expect(pb.getPendingGarbageIn()).toEqual([1, 6, 4, 1, 3, 5])
    // お邪魔は 7 にならない (1..6 のみ)。
    expect(pb.getPendingGarbageIn().every(v => v >= 1 && v <= 6)).toBe(true)
  })

  it('count <= 0 では何もしない', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(0)
    pb.garbageReceived(-3)
    expect(pb.getPendingGarbageIn()).toEqual([])
  })

  it('複数回受け取るとキューに積み増される', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(2)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1, 1, 1])
  })

  it('status が paused でも破棄せずキューに入れる (Issue #83)', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    const state = freshState()
    state.status = 'paused'
    pb.initWithState(state)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])
    expect(state.board.flat().every(c => c === null)).toBe(true)
  })

  it('終端状態 (gameover) では無視する', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    const state = freshState()
    state.status = 'gameover'
    pb.initWithState(state)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([])
  })

  it('連鎖中 (isChaining) でも破棄せずキューに入れる (Issue #83)', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    setChaining(pb, true)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])
    expect(
      pb
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })

  it('initWithState で保留キューがリセットされる', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(3)
    pb.initWithState(freshState())
    expect(pb.getPendingGarbageIn()).toEqual([])
  })

  it('state 未初期化なら no-op (throw しない)', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    expect(() => pb!.garbageReceived(3)).not.toThrow()
  })

  it('リザルト凍結中 (Issue #150) は status が playing でも受け取らない', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    pb.garbageReceived(2)
    pb.freezeForResult()
    // 勝者側は status='playing' のまま凍結される。決着後の到着分が
    // 保留キュー (と保留表示) を変えてはならない。
    expect(pb.getState()!.status).toBe('playing')
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1])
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

  it('リザルト凍結中 (Issue #150) は 0 を返し、保留量を排出しない', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())
    setPending(pb, 5)
    pb.freezeForResult()
    // 唯一の呼び出し側 (BattleScene.transferGarbage) は戻り値を
    // 「今すぐ相手へ流す量」として使うため、凍結中は 0 を返して
    // 転送自体を起こさず、保留量も凍結時点のまま保持する。
    expect(pb.consumePendingGarbage()).toBe(0)
    expect(getPending(pb)).toBe(5)
  })
})

/**
 * 着水スプラッシュの発火タイミング (Issue #68)。
 *
 * スポーンはビーカー上空 (row=SPAWN_ROW=-2) で起き、その時点では波紋も水滴も出ない。
 * ブロック中心が水面 (row=-0.5 の閾値) を下向きに跨いだフレームでだけ
 * `BoardEffects.onEnterWater` 経由の控えめなスプラッシュ (0.7) と
 * 水滴 8 個が 1 回だけ出ることを縛る (Issue #82: 着水泡は廃止し水滴に置換)。
 *
 * 下位演出は WaterSurface / BubbleParticleSystem / SplashDropletSystem の
 * prototype spy で観測し、Ticker は { deltaMS } スタブで手動駆動する。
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
    emitDroplets: ReturnType<typeof vi.spyOn>
    shake: ReturnType<typeof vi.spyOn>
  } {
    return {
      splash: vi.spyOn(WaterSurface.prototype, 'splash'),
      emitBubbles: vi.spyOn(BubbleParticleSystem.prototype, 'emitBubbles'),
      emitDroplets: vi.spyOn(SplashDropletSystem.prototype, 'emitDroplets'),
      shake: vi.spyOn(BoardRenderer.prototype, 'shake'),
    }
  }

  it('F1: row=-0.55 から水面を跨ぐ update で splash (0.7) 1 回と水滴 8 個が出て、泡とシェイクは出ない', () => {
    const { splash, emitBubbles, emitDroplets, shake } = spyEffects()
    const state = freshState()
    // 下向き速度 5: 50ms で row=-0.55 → -0.29 と閾値 -0.5 を跨ぐ。
    state.fallingBlock = { value: 2, col: 2, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(50))

    expect(splash).toHaveBeenCalledTimes(1)
    expect(splash).toHaveBeenCalledWith(2 * 48 + 24, 0.7)
    // Issue #82: 着水では泡は出さず、水滴しぶきを出す。
    expect(emitBubbles).not.toHaveBeenCalled()
    expect(emitDroplets).toHaveBeenCalledTimes(1)
    expect(emitDroplets).toHaveBeenCalledWith({
      x: 2 * 48 + 24,
      y: 0,
      count: 8,
    })
    expect(shake).not.toHaveBeenCalled()
  })

  it('F2: 水面通過後も update を続けても splash は増えない (1 回だけ)', () => {
    const { splash, emitDroplets } = spyEffects()
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(50)) // 着水フレーム。
    for (let i = 0; i < 5; i++) pb.update(ticker(50))

    expect(splash).toHaveBeenCalledTimes(1)
    expect(emitDroplets).toHaveBeenCalledTimes(1)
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

  it('F6: 着水の瞬間に着水音 (block-splash) が 1 回だけ鳴り、通過後も増えない (Issue #131)', () => {
    spyEffects()
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(50)) // 着水フレーム。
    const splashCalls = (): unknown[][] =>
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-splash')
    expect(splashCalls()).toHaveLength(1)

    for (let i = 0; i < 5; i++) pb.update(ticker(50))
    expect(splashCalls()).toHaveLength(1)
  })

  it('F7: 復元直後から既に水中のブロックでは着水音は鳴らない (Issue #131)', () => {
    spyEffects()
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: 1.0, velocity: 0 }
    pb = new PlayerBoard({}, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    pb.update(ticker(16))

    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-splash')
    ).toHaveLength(0)
  })

  it('F4: 連鎖完了後の次スポーン経路では着水スプラッシュ (0.7 / 水滴) は出ない', async () => {
    const { splash, emitDroplets } = spyEffects()
    const state = freshState()
    state.board[0][0] = 7 // 7 が残っているので cleared にならない。
    // 着地寸前 (landingRow=9) のブロック。着水判定の対象外の行から始まる。
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地 (Issue #141: ここではまだ固定されない)。
    // ロックディレイ (500ms) を消化して固定 → 連鎖シーケンス開始まで進める。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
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
    // Issue #82: 着水の水滴も出ない (スポーン自体は無演出)。
    expect(emitDroplets).not.toHaveBeenCalled()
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

    pb.update(ticker(16)) // col=1 の上に着地 (はみ出し)。
    // Issue #141: ロックディレイ (500ms) を消化して固定 → 連鎖開始まで進める。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(state.status).toBe('gameover')
    expect(state.fallingBlock).toBeNull()
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })
})

/**
 * 着水スプラッシュのピース単位ラッチ (Issue #110 レビュー round3)。
 *
 * 着水判定は最下セルの行のエッジ検知のため、着水後に回転で最下セルが
 * 水面より上へ戻る (L/J の縦→平たい回転) と、再び跨いだときに同じ
 * ピースで二重発火しうる。発火はピースごとに最大 1 回にラッチされ、
 * ロック後の次ピースでは通常通り発火することを固定する。
 */
describe('PlayerBoard の着水スプラッシュのピース単位ラッチ (Issue #110 レビュー round3)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** 着水スプラッシュ (強さ 0.7) の発火回数。着地の 1.0 と区別する。 */
  function enterWaterSplashCount(splash: ReturnType<typeof vi.spyOn>): number {
    return splash.mock.calls.filter((c: unknown[]) => c[1] === 0.7).length
  }

  it('EW3-1: L が着水後に回転で最下セルが水面より上へ戻り再び跨いでも splash は 1 回のまま。ロック後の次ピースは通常通り着水で発火する', async () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const state = freshState()
    // 縦向き L (最下セル dRow=1)。アンカー -1.55 → 最下セル行 -0.55 で、
    // 水面の閾値 (-0.5) の直上から開始する。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: -1.55,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    // 1 フレームで最下セルが水面を跨ぐ → 着水 splash (0.7) 1 回。
    pb.update(ticker(50))
    expect(enterWaterSplashCount(splash)).toBe(1)

    // CCW 回転で平たくする: 最下セルはアンカー行そのものになり、
    // 水面より上 (閾値 -0.5 未満) へ戻る。
    pb.tryRotate('left')
    const flat = state.fallingBlock!
    expect(Math.max(...flat.cells!.map(c => c.dRow))).toBe(0)
    expect(flat.row).toBeLessThan(-0.5)

    // 再び落下して水面を跨ぎ直しても、同じピースでは二重発火しない。
    for (let i = 0; i < 5; i++) pb.update(ticker(50))
    expect(state.fallingBlock).toBe(flat)
    expect(flat.row).toBeGreaterThan(-0.5) // 跨ぎ直したことの裏付け。
    expect(enterWaterSplashCount(splash)).toBe(1)

    // ハードドロップで固定 → 連鎖継続で次ピース (single) がスポーンする。
    // 既に水中のピースなので、ハードドロップ自体は着水を発火しない。
    pb.tryHardDrop()
    expect(enterWaterSplashCount(splash)).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock).not.toBe(flat)

    // 次ピースは空中フェーズ明けに落下し、着水で通常通り発火する
    // (ラッチはピース単位なので次のピースへは持ち越されない)。
    pb.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 30; i++) pb.update(ticker(50))
    expect(enterWaterSplashCount(splash)).toBe(2)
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

  it('AIR-08: 空中 startFastFall は無効で、タイマーも velocity も変わらない (Issue #174 / #363)', () => {
    const state = initAirborne()
    pb!.startFastFall()
    expect(state.fallingBlock?.velocity).toBe(0)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    // タイマーが消費されていない: 1999ms ではまだ落ちない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('AIR-09: 空中 startFastFall を 2 回押しても何も起きず、満了後は通常落下になる (Issue #174 / #363)', () => {
    const state = initAirborne()
    pb!.startFastFall()
    pb!.startFastFall()
    expect(state.fallingBlock?.velocity).toBe(0)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    // 保持状態も持ち越されず、静止からの自由落下 (a=18) になる。
    expect(state.fallingBlock?.velocity).toBeCloseTo(18 * 0.016, 6)
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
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

  it('AIR-12: 連鎖中の startFastFall は held を立てず、タイマーも velocity も変えない (Issue #363)', () => {
    const state = initAirborne()
    setChaining(pb!, true)
    pb!.startFastFall()
    expect((pb! as unknown as { fastFallHeld: boolean }).fastFallHeld).toBe(
      false
    )
    expect(state.fallingBlock?.velocity).toBe(0)
    setChaining(pb!, false)
    // タイマーが残っていれば 1999ms では落ちない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('AIR-13: 空中明けの落下で enteredWater スプラッシュがちょうど 1 回だけ出る (スポーン時 0 回・着水時 1 回)', () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const emitBubbles = vi.spyOn(BubbleParticleSystem.prototype, 'emitBubbles')
    const emitDroplets = vi.spyOn(SplashDropletSystem.prototype, 'emitDroplets')
    const state = initAirborne()
    pb!.update(ticker(AIR_PHASE_MS)) // 空中満了フレーム。
    // スポーン〜空中フェーズではスプラッシュも泡も水滴も出ない。
    expect(splash).not.toHaveBeenCalled()
    expect(emitBubbles).not.toHaveBeenCalled()
    expect(emitDroplets).not.toHaveBeenCalled()

    for (let i = 0; i < 30; i++) pb!.update(ticker(50))
    const enterWaterSplashes = splash.mock.calls.filter(
      (c: unknown[]) => c[1] === 0.7
    )
    expect(enterWaterSplashes).toHaveLength(1)
    // Issue #82: 着水では泡ではなく水滴がちょうど 1 回出る。
    expect(emitDroplets).toHaveBeenCalledTimes(1)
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

    pb.update(ticker(16)) // 着地。
    // Issue #141: ロックディレイ (500ms) を消化して固定 → 連鎖 → 次スポーンへ。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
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

  /** Issue #141: 着地後のロックディレイ (500ms) を消化し、固定・連鎖開始まで進める。 */
  function driveLockDelay(): void {
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
  }

  /** col=1 が満杯 (6 で統一) で、着地寸前のブロックがはみ出しになる F5 系の土台。 */
  function overflowLandingState(): GameState {
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    return state
  }

  it('SA-02 (旧 GOV-02, Issue #83 / #148): スコアアタックでは盤面の 7 が連鎖で全て消えても cleared にならず、残ったはみ出しで水面ルールの gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // Issue #148: 既定モードが timeAttack に変わったため、この局面の
    // 意図 (エンドレスでの水面ルール) を保つには scoreAttack を明示する。
    // 同じ盤面の timeAttack 版は EDGE-03 (PlayerBoard.timeAttack.test.ts)。
    state.mode = 'scoreAttack'
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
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
    driveLockDelay()
    await wait(10) // chainStepDelayMs=0 (DI) のため連鎖は Promise 解決のみで完了する。

    // 7 全消しは得点のみで終了条件ではない (スコア制)。はみ出しが残るため
    // 水面ルールで gameover になる。
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('GOV-03 (Issue #83, #148 で scoreAttack 明示): はみ出し 7 が最後の 7 として連鎖消去されても cleared にならず、次スポーンして playing が続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // Issue #148: timeAttack ではこの局面はクリアになる (EDGE-05)。
    // エンドレスの意図を保つため scoreAttack を明示する。
    state.mode = 'scoreAttack'
    state.overflowCells = [{ value: 7, col: 1, row: -1 }]
    state.board[0][1] = 7
    state.board[1][1] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    driveLockDelay()
    await wait(10)

    expect(state.status).toBe('playing')
    expect(state.overflowCells ?? []).toEqual([])
    expect(onGameOver).not.toHaveBeenCalled()
    // 次ブロックが空中へスポーンされている。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('GOV-04: はみ出しの下が消えて盤面内へ沈み込めば gameover にならず、次スポーンして playing が続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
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
    driveLockDelay()
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[9][1]).toBe(2)
    // 次ブロックが空中へスポーンされている。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('GOV-05: 他列の消去だけでは沈まず、はみ出しが残って gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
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
    driveLockDelay()
    await wait(10)

    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('GOV-06: gameover 確定後に update を繰り返しても onGameOver は増えず、スポーンもしない', async () => {
    const onGameOver = vi.fn()
    const state = overflowLandingState()
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16)) // はみ出し着地。
    driveLockDelay() // Issue #141: 固定 → 連鎖 (消去なし) → gameover。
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
    driveLockDelay() // Issue #141: 固定まで進める。
    await wait(10)

    // 着地自体は起きて、はみ出しとして固定されている。
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(onLand).not.toHaveBeenCalled()
  })

  it('GOV-09: gameover 時も overflowBlock は state に保持されたままになる', async () => {
    const state = overflowLandingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    driveLockDelay()
    await wait(10)
    expect(state.status).toBe('gameover')
    pb.update(ticker(16))
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('SPN-04: 連鎖完了 → スポーンで Next キューが 1 つ進む', async () => {
    const state = freshState()
    state.board[0][0] = 7 // cleared にならないための残 7。
    state.nextBlocks = [singleCellPiece(4), singleCellPiece(5)]
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地。
    driveLockDelay() // Issue #141: 固定 → 連鎖 (消去なし) → スポーン。
    await wait(10)

    // キュー先頭 (4) がスポーンし、キューは [5, 補充] に進む。
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.nextBlocks[0]).toEqual(singleCellPiece(5))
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
    state.overflowCells = [{ value: 3, col: 1, row: -1 }]
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    expect(() => pb!.garbageReceived(3)).not.toThrow()
    // Issue #83: お邪魔は盤面へ即書き込みされず保留キューに入る。
    const placed = state.board.flat().filter(c => c !== null)
    expect(placed).toHaveLength(0)
    expect(pb.getPendingGarbageIn()).toHaveLength(3)
    // 空中ブロックと、はみ出しはそのまま保持される。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.overflowCells).toEqual([{ value: 3, col: 1, row: -1 }])
  })

  it('REG-03: リスタート (再初期化) ではみ出し・空中タイマーが持ち越されない', () => {
    const first = freshState()
    first.fallingBlock = { value: 2, col: 2, row: SPAWN_ROW, velocity: 0 }
    first.overflowCells = [{ value: 3, col: 1, row: -1 }]
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(first)
    pb.update(ticker(1500)) // 空中タイマーを途中まで消費。

    const second = freshState()
    second.fallingBlock = { value: 4, col: 2, row: 3.5, velocity: 0 }
    pb.initWithState(second)
    expect(pb.getState()).toBe(second)
    expect(second.overflowCells ?? []).toEqual([])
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
    // Issue #141: ロックディレイ (500ms) ぶん余分にステップが要るため、
    // 反復上限を旧 10 回から広げている (落下 → はみ出し着地 → 猶予 →
    // 固定 → 連鎖開始)。
    for (let i = 0; i < 40 && state.status === 'playing'; i++) {
      pb.update(ticker(50))
      await wait(10)
    }
    expect(state.status).toBe('gameover')
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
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

    pb.update(ticker(16)) // 1 個目が着地。
    // Issue #141: ロックディレイ (500ms) を消化して固定 → 連鎖 → 次スポーンへ。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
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
 * no-op になり fallingBlock が残る。ただし startChainSequence は起動し、
 * 既存はみ出しの確定判定 (残存すれば gameover) まで進むことを固定する。
 *
 * Issue #141 での変更: 着地音 (block-land) は「固定できた場合」ではなく
 * 「着地の瞬間」に鳴らす仕様になったため、lock が no-op になる局面でも
 * block-land は 1 回鳴る (旧 N3 の「出ない」は #141 で上書きされた)。
 * onLand ははみ出し着地 (最下セルが盤面より上) では従来通り出ない。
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

  it('N3-01: 着地先のはみ出し位置が既存はみ出しと重なると lock は no-op になるが、block-land は着地時に鳴り (Issue #141)、連鎖継続で gameover まで確定する', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const onGameOver = vi.fn()
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    // 既存はみ出し (col=1)。col=1 は満杯 (6 で統一) で、連鎖の重力でも
    // 沈まず残存する。はみ出し (2) とも合計 7 の連鎖を作らない。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    // 別の満杯列 col=3 (6 で統一)。
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    state.board[9][0] = 7 // 7 が残っているので cleared にならない。
    // Issue #110: はみ出しがリスト化され、別列のはみ出し位置は空いている
    // ため no-op にはならない。no-op になるのは、着地先のはみ出し位置
    // (col=1, row=-1) が既存はみ出しと重なる場合だけである。
    state.fallingBlock = { value: 3, col: 1, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, soundManager, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // col=1 の上へ着地 (Issue #141: まだ固定されない)。

    // 着地時点: fallingBlock は固定されず残り、既存はみ出しも不変。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.col).toBe(1)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    // (a) Issue #141: block-land SFX は着地の瞬間に 1 回鳴る (固定の成否は
    // 待たない。init の block-spawn は対象外)。
    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
    ).toHaveLength(1)
    // (b) BoardEffects.onLand は呼ばれない (はみ出し着地は盤面より上)。
    expect(onLand).not.toHaveBeenCalled()

    // ロックディレイ満了で lock を試行するが no-op (はみ出し位置が重なる)。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])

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
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
  })

  it('N3-04: lock が no-op でも連鎖で既存はみ出しが沈んで救済された場合、同じピースに着地音は二度鳴らず、2 回目の全量ディレイ無しで即座に固定を再試行する (Issue #141 レビュー)', async () => {
    const onGameOver = vi.fn()
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const state = freshState()
    // 既存はみ出し (col=1, row=-1)。着地先のはみ出し位置がこれと重なる
    // ため、満了時の lock は no-op になる (N3-01 と同じ土台)。
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    // col=1: row=0 は 3、row=1..9 は 6。row=0 の 3 は横の 4 (col=2) と
    // 合計 7 で連鎖消去され、既存はみ出しが row=0 へ沈み込む (救済)。
    // 縦の部分列では合計 7 は作らない (2+3=5、3+6=9、6 単独・連続とも不可)。
    state.board[0][1] = 3
    for (let r = 1; r < state.rows; r++) state.board[r][1] = 6
    state.board[0][2] = 4
    state.fallingBlock = { value: 3, col: 1, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    const landCount = (): number =>
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land').length

    pb.update(ticker(16)) // col=1 の上 (row=-1) へ着地。
    expect(landCount()).toBe(1)
    const piece = state.fallingBlock
    expect(piece).not.toBeNull()

    // ディレイ満了 → lock は no-op → 連鎖が起動する。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    await wait(10) // 連鎖完了: row=0 が消え、既存はみ出しが沈む。

    // 救済された: はみ出しは盤内 (row=0) へ沈み、gameover にならない。
    // 未固定の同じピースが着地行 (row=-1) に残ったまま通常ループへ戻る。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(2)
    expect(state.fallingBlock).toBe(piece)
    expect(landCount()).toBe(1)

    // 次の update で固定が再試行される: ピースは一度も支えを失って
    // いないため、着地音は二度鳴らず、全量 500ms の再ディレイも無い。
    // はみ出し位置 (col=1, row=-1) は空いたため今度は固定できる。
    pb.update(ticker(16))
    expect(state.fallingBlock).toBeNull()
    expect(state.overflowCells).toEqual([{ value: 3, col: 1, row: -1 }])
    expect(landCount()).toBe(1)

    // 再試行で固定されたはみ出しは沈まず残るため、連鎖継続で gameover。
    await wait(10)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(landCount()).toBe(1)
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

    pb.update(ticker(16)) // 満杯列の上へ着地。
    // Issue #141: ロックディレイ (500ms) を消化してはみ出しとして固定。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    await wait(10)

    // 固定自体は成功している (はみ出しとして保持される)。
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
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

    pb.update(ticker(16)) // 着地。
    // Issue #141: ロックディレイ (500ms) を消化して固定。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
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
/**
 * 水滴サブシステムの配線 (Issue #82、RG-05)。
 *
 * PlayerBoard が BoardEffects 経由で所有する SplashDropletSystem は、
 * 毎フレームの update と、PlayerBoard.destroy 時の destroy が
 * prototype レベルで実際に届くことを固定する。
 */
describe('PlayerBoard の水滴配線 (Issue #82 RG-05)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  it('RG-05: pb.update で SplashDropletSystem.update が呼ばれ、pb.destroy で destroy が呼ばれる', () => {
    const update = vi.spyOn(SplashDropletSystem.prototype, 'update')
    const destroy = vi.spyOn(SplashDropletSystem.prototype, 'destroy')
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(freshState())

    pb.update(ticker(16))
    expect(update).toHaveBeenCalled()
    expect(update.mock.calls.some(c => c[0] === 16)).toBe(true)

    pb.destroy()
    expect(destroy).toHaveBeenCalled()
  })
})

/**
 * null テクスチャ環境での全ループ (Issue #82、NF-04)。
 *
 * 本ファイルは assets/effects をモックしないため、jsdom では全エフェクト
 * テクスチャが null のまま (未読み込み状態)。その環境でも
 * 着水 → 着地 → 連鎖消去の一連が例外なく進むことを固定する。
 */
describe('PlayerBoard の null テクスチャ全ループ (Issue #82 NF-04)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  it('NF-04: テクスチャ無しでも 着水→着地→消去 の一連が例外なく進み、消去が成立する', async () => {
    const state = freshState()
    state.board[0][4] = 7 // 別列に 7 が残っているので cleared にならない。
    state.board[9][0] = 3 // 落下ブロック (4) と合計 7 で消える。
    // 空中を終え、水面を跨いで着地するブロック。
    state.fallingBlock = { value: 4, col: 0, row: -0.55, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    // 着水 → 落下 → 着地まで進める (例外が出ないこと)。
    expect(() => {
      for (let i = 0; i < 40; i++) pb!.update(ticker(50))
    }).not.toThrow()
    // 連鎖シーケンス (実 delay) が消去まで進むのを待つ。
    // Issue #107 で重力が 1 セルずつ (50ms/セル) になったため、別列の 7 が
    // 9 セル落ちる分 (450ms) を step delay (250ms × 2) に加えた約 950ms が
    // 公称値。タイマー遅延の実測マージン込みで長めに待つ。
    await new Promise(resolve => setTimeout(resolve, 2500))

    // 3 + 4 のペアは消去され、次ブロックがスポーンして playing が続く。
    expect(state.board[9][0]).toBeNull()
    expect(state.status).toBe('playing')
    expect(state.fallingBlock).not.toBeNull()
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
    // Issue #148: DT-1 の意図は「7 全消しでも終わらないエンドレス」。
    // 既定モードが timeAttack になったため scoreAttack を明示する
    // (timeAttack では同じ盤面がクリアになる — 777-03 が固定する)。
    state.mode = 'scoreAttack'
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

    pb.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10) // chainStepDelayMs=0 (DI) のため連鎖は Promise 解決のみで完了する。

    // 連鎖は実際に走り、盤面の 7 は全て消えている。
    expect(state.board.flat().filter(c => c === 7)).toHaveLength(0)
    // それでも cleared にはならず (終了条件ではない)、gameover でもない。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('QA83-02: 7 全消しの連鎖解決後も次ブロックが SPAWN_ROW にスポーンし Next キューが 1 つ進む', async () => {
    const state = sevenOnlyState()
    state.nextBlocks = [singleCellPiece(4), singleCellPiece(5)]
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(state.status).toBe('playing')
    // キュー先頭 (4) が空中へスポーンし、キューは [5, 補充] に進む。
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.nextBlocks[0]).toEqual(singleCellPiece(5))
    expect(state.nextBlocks).toHaveLength(2)
  })

  it('QA83-03: 7 全消しでは score に 777 の置き換え基本点 (600) だけが加算される', async () => {
    const state = sevenOnlyState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    // Issue #166: 7 連続 3 個の基本点は 600 (置き換え)。終了ボーナス等は無い。
    expect(state.score).toBe(600)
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
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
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
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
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

    pb.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(50)

    expect(state.board[9][2]).toBe(1) // 着地ブロックは盤面に残る。
    expect(state.score).toBe(0)
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })
})

/**
 * お邪魔確定と onChain / onMoveComplete 発火の順序 (Issue #83 DT-2 を
 * Issue #166 改定で書き換え)。
 *
 * 旧契約 (ステップごとに floor(N/3) を加算し、onChain の中で即時排出
 * する) は Issue #166 で廃止された。新契約:
 * - onChain の時点では consumePendingGarbage() は常に 0 (ステップごとの
 *   換算・転送は行わない)。加点は「1 手の合計スコア」へ積まれるだけ。
 * - 手の完了時に onMoveComplete が 1 回だけ発火し、その時点で初めて
 *   合計スコア → しきい値ラダーの換算量が pending に確定する。
 * ここでは実連鎖経由で onChain 内の consume と、onMoveComplete 内の
 * consume (BattleScene の transferGarbage と同じ読み方) を固定する。
 */
describe('PlayerBoard のお邪魔確定順序 (Issue #166 改定)', () => {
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
   * onChain と onMoveComplete の内側で consumePendingGarbage() を呼ぶ
   * 盤面を作る。consumed にはステップごとの onChain 内 consume 結果が、
   * moveTotals には onMoveComplete 内 consume 結果 (= その手の確定量)
   * が順に記録される。
   */
  function boardRecordingConsume(state: GameState): {
    board: PlayerBoard
    consumed: number[]
    moveTotals: number[]
  } {
    const consumed: number[] = []
    const moveTotals: number[] = []
    const board = new PlayerBoard(
      {
        onChain: () => {
          consumed.push(board.consumePendingGarbage())
        },
        onMoveComplete: () => {
          moveTotals.push(board.consumePendingGarbage())
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    board.initWithState(state)
    pb = board
    return { board, consumed, moveTotals }
  }

  /** 着地ブロック (値 1、空の col=4 の最下段へ) を持たせる。 */
  function withLanding(state: GameState): GameState {
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-07: onChain 時点の consume は全ステップ 0 で、手の完了時に初めて 1800 点分 (2 個) が確定する', async () => {
    // N=6 の局面 (QA83-11 と同じ土台)。2 つの 777 が同時消しされ、
    // 手の合計スコアは (600+600)×1.5 = 1800 → ラダー 2 個。
    // onChain 内で 2 回 consume しても両方 0 (ステップ時点では未確定)、
    // 確定は onMoveComplete の 1 回だけであることを固定する。
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const consumed: number[] = []
    const secondConsumed: number[] = []
    const moveTotals: number[] = []
    const board = new PlayerBoard(
      {
        onChain: () => {
          consumed.push(board.consumePendingGarbage())
          secondConsumed.push(board.consumePendingGarbage())
        },
        onMoveComplete: () => {
          moveTotals.push(board.consumePendingGarbage())
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb = board
    board.initWithState(state)

    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(state.score).toBe(1800)
    expect(consumed).toEqual([0]) // onChain 時点では未確定。
    expect(secondConsumed).toEqual([0])
    expect(moveTotals).toEqual([2]) // 完了時に 1 回だけ 2 個が確定。
    // 確定後は pending は 0 (滞留なし)。
    expect(board.consumePendingGarbage()).toBe(0)
  })

  it('QA83-08: 777 (600 点) では onChain 時点の consume が 0、完了時に 1 個が確定する', async () => {
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    withLanding(state)
    const { consumed, moveTotals } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(consumed).toEqual([0])
    expect(moveTotals).toEqual([1])
  })

  it('QA83-09: 2 セル消去 (80 点) では onChain 時点も完了時も consume が 0 で、onMoveComplete は 1 回発火する', async () => {
    const state = freshState()
    state.board[9][0] = 3
    state.board[9][1] = 4 // 3+4=7 で 2 セル消去 (80 点、しきい値 200 未満)。
    withLanding(state)
    const { consumed, moveTotals } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(consumed).toEqual([0])
    // 確定量は 0 だが、onMoveComplete 自体はちょうど 1 回発火している
    // (moveTotals への記録が 1 件 = 発火 1 回)。
    expect(moveTotals).toEqual([0])
  })

  it('QA83-10: 777 + 3+4 の同時消し (1020 点) では onChain 時点 0、完了時に 2 個が確定する', async () => {
    const state = freshState()
    // 縦 7+7+7 (777 = 600) + 横 3+4 (80) が同一ステップで消える:
    // (600+80)×1.5 = 1020 → ラダー 2 個。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.board[9][0] = 3
    state.board[9][1] = 4
    withLanding(state)
    const { consumed, moveTotals } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(state.score).toBe(1020)
    expect(consumed).toEqual([0])
    expect(moveTotals).toEqual([2])
  })

  it('QA83-11: 777×2 の同時消し (1800 点) では onChain 時点 0、完了時に 2 個が確定する', async () => {
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const { consumed, moveTotals } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    expect(state.score).toBe(1800)
    expect(consumed).toEqual([0])
    expect(moveTotals).toEqual([2])
  })

  it('QA83-12: 777×3 の同時消し (3600 点) では onChain 時点 0、完了時に 4 個が確定する', async () => {
    const state = freshState()
    for (const r of [7, 8, 9]) {
      state.board[r][0] = 7
      state.board[r][1] = 7
      state.board[r][3] = 7
    }
    withLanding(state)
    const { consumed, moveTotals } = boardRecordingConsume(state)

    pb!.update(ticker(16))
    for (let i = 0; i < 40; i++) pb!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化。
    await wait(10)

    // (600×3)×2 (G=3 の同時消し倍率) = 3600 → ラダー 4 個。
    expect(state.score).toBe(3600)
    expect(consumed).toEqual([0])
    expect(moveTotals).toEqual([4])
  })
})

/**
 * 対戦お邪魔の保留キュー化 (Issue #83、ぷよぷよ式) のターン境界まわり。
 *
 * 既存の garbageReceived 単体テスト (冒頭の describe) は「キューに積む」
 * までしか見ておらず、BattleScene の QA83-16 は実配線経由の到達を見る。
 * ここでは PlayerBoard 単体で、保留が盤面セルでないこと (着地・連鎖・
 * 水面判定への不関与) と、ターン境界での落下・救済・再配置・確定
 * gameover を固定する。連鎖は chainStepDelayMs DI で制御し、完了待ちは
 * 実時間ではなく状態変化 (waitForCondition) で行う。
 */
describe('PlayerBoard の保留お邪魔ターン境界 (Issue #83 QA83-G)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** 状態変化ベースの完了待ち (BattleScene.test.ts の waitForCondition と同型)。 */
  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  /** rng を順に返すスタブ。尽きたら最後の値を繰り返す。 */
  function rngSeq(seq: number[]): () => number {
    let i = 0
    return () => seq[Math.min(i++, seq.length - 1)]
  }

  function boardWith(
    state: GameState,
    callbacks: { onGameOver?: () => void; onChain?: () => void } = {},
    options: { rng?: () => number; chainStepDelayMs?: number } = {}
  ): PlayerBoard {
    const board = new PlayerBoard(callbacks, null, {
      rng: options.rng ?? (() => 0),
      chainStepDelayMs: options.chainStepDelayMs ?? 0,
    })
    board.initWithState(state)
    pb = board
    return board
  }

  it('QA83-G01: 落下ブロックの列の最上段を埋めるお邪魔 2 個を空中・落下中に受けても gameover にならず、着地計算に影響しない (kako 再現)', () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=2 のスタック (最上段 row=2)。即書き込み仕様なら保留 2 個が
    // row=1, row=0 を埋めて列が満杯になり、落下ブロックははみ出して
    // gameover になりうる局面。
    for (let r = 2; r < state.rows; r++) state.board[r][2] = 6
    state.fallingBlock = { value: 2, col: 2, row: SPAWN_ROW, velocity: 0 }
    const board = boardWith(state, { onGameOver }, { rng: () => 0 })

    // 空中フェーズ (操作中) に受け取る。
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    // 保留は盤面セルではない: 最上段の上の 2 セルは空のまま。
    expect(state.board[0][2]).toBeNull()
    expect(state.board[1][2]).toBeNull()
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(8)
    // 着地計算は保留を数えず、スタック最上部の 1 つ上 (row=1) のまま。
    expect(findLandingRow(state)).toBe(1)

    // 操作 (左右移動) も保留の影響を受けない。
    board.tryMove(1)
    expect(state.fallingBlock?.col).toBe(3)
    board.tryMove(-1)
    expect(state.fallingBlock?.col).toBe(2)

    // 空中満了後の落下中も同じ: まだ落ち切らず、判定は一切変わらない。
    board.update(ticker(AIR_PHASE_MS))
    board.update(ticker(50))
    board.update(ticker(50))
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock!.row).toBeGreaterThan(SPAWN_ROW)
    expect(state.fallingBlock!.row).toBeLessThan(1)
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.board[1][2]).toBeNull()
    expect(findLandingRow(state)).toBe(1)
  })

  it('QA83-G02: ターン境界での落下 — 自連鎖の解決が終わるまで盤面に現れず、解決後に列巡回で各列スタック最上部へ、受け取り時に確定した値で落ちる', async () => {
    const state = freshState()
    // 自ブロックの連鎖で消えるペア (3+4) と、お邪魔の着地先になる
    // col=2 のスタック。
    state.board[9][0] = 3
    state.board[9][1] = 4
    state.board[9][2] = 6
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // rng: 0.2→2, 0.4→3, 0.5→4。受け取り時に値が確定する。
    const board = boardWith(
      state,
      {},
      { rng: rngSeq([0.2, 0.4, 0.5]), chainStepDelayMs: 100 }
    )
    board.garbageReceived(3)
    const confirmed = board.getPendingGarbageIn()
    expect(confirmed).toEqual([2, 3, 4])
    // 受け取り時点では盤面に現れない。
    expect(state.board[8][2]).toBeNull()
    expect(state.board[9][1]).toBe(4)

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // 自連鎖の消去が起きた時点でも、保留分はまだ盤面に現れていない。
    await waitForCondition(() => state.board[9][0] === null)
    expect(board.getPendingGarbageIn()).toEqual([2, 3, 4])
    expect(state.board[9][1]).toBeNull() // お邪魔 3 の着地先 (消えた 4 の跡)。
    expect(state.board[8][2]).toBeNull() // お邪魔 4 の着地先。

    // ターン境界まで進むと、列巡回 (0,1,2) でスタック最上部へ落ちる。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )
    expect(state.board[9][0]).toBe(confirmed[0]) // col=0: 空列の最下段。
    expect(state.board[9][1]).toBe(confirmed[1]) // col=1: 空列の最下段。
    expect(state.board[8][2]).toBe(confirmed[2]) // col=2: 6 の上 (row=8)。
    expect(state.board[9][2]).toBe(6)
    expect(state.status).toBe('playing')
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('QA83-G03: 確定お邪魔による正当な gameover — 全列満杯で未配置が残れば確定盤面でのみ gameover になり、保留のままではならない', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=0,1,3,4 は満杯。col=2 は row=0 だけ空き、落下ブロックが
    // そこへ着地して全列満杯になる。
    for (const c of [0, 1, 3, 4]) {
      for (let r = 0; r < state.rows; r++) state.board[r][c] = 6
    }
    for (let r = 1; r < state.rows; r++) state.board[r][2] = 6
    state.fallingBlock = { value: 2, col: 2, row: 8.99, velocity: 5 }
    // rng: 0.34→3。
    const board = boardWith(state, { onGameOver }, { rng: () => 0.34 })
    board.garbageReceived(3)

    // 保留のままでは gameover にならない (対の確認)。
    expect(board.getPendingGarbageIn()).toEqual([3, 3, 3])
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    // 落下先の列 (0,1,2) は全て満杯で 1 個も入らず、未配置が残るため
    // 確定盤面で gameover。お邪魔自体は盤面に書かれずキューに残る。
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(board.getPendingGarbageIn()).toEqual([3, 3, 3])
    expect(state.board.flat().filter(c => c === 3)).toHaveLength(0)
    expect(state.fallingBlock).toBeNull()
  })

  it('QA83-G04: お邪魔連鎖での救済 — 落としたお邪魔の連鎖で自列の下が消え、現在ブロックの overflowBlock が沈み込めば gameover にならず次スポーンする', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=1 は満杯 (下段だけ 3、他は 6)。落下ブロックははみ出しになる。
    for (let r = 0; r < state.rows - 1; r++) state.board[r][1] = 6
    state.board[9][1] = 3
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    // お邪魔 [4,5,6]: 4 が col=0 最下段、6 が col=2 最下段に落ち、
    // 4+3 (col=1 最下段) の横連鎖で col=1 の下が消える。5 は col=1 が
    // はみ出し占有で初回は未配置になり、沈み込み後の再配置で落ちる。
    const board = boardWith(
      state,
      { onGameOver },
      { rng: rngSeq([0.5, 0.7, 0.99]) }
    )
    board.garbageReceived(3)
    expect(board.getPendingGarbageIn()).toEqual([4, 5, 6])

    board.update(ticker(16)) // はみ出し着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    // はみ出しは盤面内へ沈み込んで解消した (col=1 の最上段に値 2)。
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[0][1]).toBe(2)
    // 再配置された 5 は col=0 最下段 (連鎖で空いた先頭列) に落ちている。
    expect(state.board[9][0]).toBe(5)
    expect(state.board[9][2]).toBe(6)
    // 次ブロックがスポーンしている。
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('QA83-G05: 救済されないケース — お邪魔連鎖が他列だけで起きても overflowBlock は沈まず gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=1 は満杯 (6 で統一)。落下ブロックははみ出しになる。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    // col=0 最下段の 3 は、お邪魔 4 が上に落ちると 4+3 で消える (他列連鎖)。
    state.board[9][0] = 3
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    const board = boardWith(state, { onGameOver }, { rng: () => 0.5 })
    board.garbageReceived(1)
    expect(board.getPendingGarbageIn()).toEqual([4])

    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    // お邪魔連鎖自体は起きた (col=0 が消去され、スコアが付いた)。
    expect(state.board[8][0]).toBeNull()
    expect(state.board[9][0]).toBeNull()
    expect(state.score).toBe(80) // Issue #166: 2 個グループの基本点 = 2²×20。
    expect(board.getPendingGarbageIn()).toEqual([])
    // しかし col=1 には触れていないため、はみ出しは沈まず残る。
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('QA83-G06: 連鎖中の受け取り — 連鎖中に届いたお邪魔が破棄されずキューに入り、そのターンの境界で落ちる (PlayerBoard 単体)', async () => {
    const state = freshState()
    state.board[9][0] = 3
    state.board[9][1] = 4 // 自連鎖で消えるペア。
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // rng: 0.2→2, 0.4→3。
    const board = boardWith(
      state,
      {},
      { rng: rngSeq([0.2, 0.4]), chainStepDelayMs: 100 }
    )

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定 → 連鎖開始 (stepDelay 100ms で連鎖中) まで進める。
    expect((board as unknown as { isChaining: boolean }).isChaining).toBe(true)
    // 連鎖の真っ最中に受け取る: 破棄されずキューに入り、盤面には出ない。
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([2, 3])
    expect(state.board[9][0]).toBe(3) // 自連鎖の消去もまだ起きていない。

    // そのターンの境界で、消去で空いた col=0 / col=1 の最下段へ落ちる。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )
    expect(state.board[9][0]).toBe(2)
    expect(state.board[9][1]).toBe(3)
    expect(state.status).toBe('playing')
  })

  it('QA83-G07: 再配置ループ — お邪魔連鎖の重力で満杯列に空きができ、未配置分が再配置される', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=0 は満杯 (下段だけ 3、他は 6)。お邪魔の初回配分では col=0 に
    // 入らないが、col=1 に落ちた 4 と最下段 3 の横連鎖 (3+4) で
    // col=0 の下が消え、重力で最上段に空きができる。
    for (let r = 0; r < state.rows - 1; r++) state.board[r][0] = 6
    state.board[9][0] = 3
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // お邪魔 [5,4,6]: 5 が未配置 → 連鎖後 col=0 の空きへ再配置される。
    const board = boardWith(
      state,
      { onGameOver },
      { rng: rngSeq([0.7, 0.5, 0.99]) }
    )
    board.garbageReceived(3)
    expect(board.getPendingGarbageIn()).toEqual([5, 4, 6])

    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    // 再配置された 5 は col=0 の最上段 (重力で空いた row=0) にある。
    expect(state.board[0][0]).toBe(5)
    expect(state.board[9][0]).toBe(6) // 沈んだスタックの最下段。
    expect(state.board[9][1]).toBeNull() // 連鎖で消えた 4 の跡。
    expect(state.board[9][2]).toBe(6)
  })

  it('QA83-G07b: 再配置ループの打ち切り — 空きができなければ未配置として残り、確定盤面で gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=0 は満杯 (6 で統一)。お邪魔連鎖は col=1 だけで起き、col=0 には
    // 空きができない。
    for (let r = 0; r < state.rows; r++) state.board[r][0] = 6
    state.board[9][1] = 3
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // お邪魔 [6,4]: 6 は col=0 満杯で未配置。4 は col=1 の 3 の上に
    // 落ちて 4+3 で消えるが、col=0 は満杯のままなので再配置は進まず
    // 有界に打ち切られる。
    const board = boardWith(state, { onGameOver }, { rng: rngSeq([0.99, 0.5]) })
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([6, 4])

    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    // お邪魔連鎖は起きた (col=1 が空き、スコアが付いた)。
    expect(state.board[9][1]).toBeNull()
    expect(state.score).toBe(80)
    // 未配置の 6 はキューに残ったまま、確定盤面で gameover。
    expect(board.getPendingGarbageIn()).toEqual([6])
    expect(state.board.flat().filter(c => c === 6)).toHaveLength(10)
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('QA83-G10: settle 中の新規到着は未配置に数えない — settle 開始後に届いたお邪魔は配置試行されず保留のまま次ターンへ持ち越され、gameover にならない', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=1..4 は 6 で満杯。col=0 は rows 2..9 が 6 で、落下ブロック (3) が
    // row=1 に着地する。
    for (const c of [1, 2, 3, 4]) {
      for (let r = 0; r < state.rows; r++) state.board[r][c] = 6
    }
    for (let r = 2; r < state.rows; r++) state.board[r][0] = 6
    state.fallingBlock = { value: 3, col: 0, row: 8.99, velocity: 5 }
    let injected = false
    const board = boardWith(
      state,
      {
        onGameOver,
        onChain: () => {
          // settle 中のお邪魔連鎖の最中に、対戦相手から新規お邪魔が到着
          // する状況を再現する (Battle の 2 盤面は並行連鎖するのが通常)。
          // 自連鎖では消去が起きないため、発火は settle の連鎖が最初。
          if (injected) return
          injected = true
          board.garbageReceived(3)
        },
      },
      // rng: スナップショット分は 0.5→4、新規到着分は 0.99→6。
      { rng: rngSeq([0.5, 0.99]) }
    )
    // settle の対象 (スナップショット) は 1 個 (値 4)。col=0 の row=0 に
    // 落ち、row=1 の 3 と 4+3=7 で消える。
    board.garbageReceived(1)
    expect(board.getPendingGarbageIn()).toEqual([4])

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock.row === SPAWN_ROW
    )

    expect(injected).toBe(true)
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    // スナップショット分 (4) は配置され、落下ブロック (3) と一緒に消えた。
    expect(state.board[0][0]).toBeNull()
    expect(state.board[1][0]).toBeNull()
    expect(state.board[2][0]).toBe(6)
    // settle 中に届いた 3 個は一度も配置試行されず盤面にも書かれず、
    // 保留キューのまま次のターン境界へ持ち越される (未配置に数えない)。
    expect(board.getPendingGarbageIn()).toEqual([6, 6, 6])
    expect(state.board.flat().filter(c => c === 6)).toHaveLength(48)
  })

  it('QA83-G13: settle 中の表示・観測は合算 — 未配置残分が連鎖ステップ中も getPendingGarbageIn と表示同期から消えず、新規到着分と合算される (レビュー N-1)', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // QA83-G07b と同じ局面: col=0 は満杯 (6 で統一)、col=1 最下段の 3 は
    // お邪魔 4 と消える。お邪魔 [6, 4] のうち 6 は初回配置で未配置になり、
    // settle の連鎖ステップ中も再配置待ちの残分として残る。
    for (let r = 0; r < state.rows; r++) state.board[r][0] = 6
    state.board[9][1] = 3
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    const setPendingSpy = vi.spyOn(BoardRenderer.prototype, 'setPendingGarbage')
    let observed = false
    let pendingDuringSettle: readonly BlockValue[] = []
    let pendingAfterArrival: readonly BlockValue[] = []
    let displayAfterUpdate: readonly BlockValue[] = []
    const board = boardWith(
      state,
      {
        onGameOver,
        onChain: () => {
          // settle の連鎖ステップ中 (未配置残分 6 が再配置待ち) に観測する。
          // 自連鎖では消去が起きないため、発火は settle の連鎖が最初。
          if (observed) return
          observed = true
          pendingDuringSettle = board.getPendingGarbageIn()
          // settle 中の新規到着 (rng 3 回目 0.2 → 2)。
          board.garbageReceived(1)
          pendingAfterArrival = board.getPendingGarbageIn()
          // Ticker 経由の表示同期が合算を上書きで消さないことも見る。
          setPendingSpy.mockClear()
          board.update(ticker(16))
          const calls = setPendingSpy.mock.calls
          displayAfterUpdate = calls[calls.length - 1]?.[0] ?? []
        },
      },
      // rng: スナップショット分は 0.99→6, 0.5→4、新規到着分は 0.2→2。
      { rng: rngSeq([0.99, 0.5, 0.2]), chainStepDelayMs: 100 }
    )
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([6, 4])

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    expect(observed).toBe(true)
    // settle 中、未配置残分 6 は保留観測から消えない (旧実装は新規到着分
    // のみを返し、残分が見えなくなっていた)。
    expect(pendingDuringSettle).toEqual([6])
    // 新規到着分は残分の後ろに合算される。
    expect(pendingAfterArrival).toEqual([6, 2])
    // update() の表示同期も合算で呼ばれる。
    expect(displayAfterUpdate).toEqual([6, 2])
    // settle 終了後は残分がキュー先頭へ戻り、新規到着分と合わせて残る。
    // 未配置が残るため確定盤面で gameover (QA83-G07b と同じ帰結)。
    expect(board.getPendingGarbageIn()).toEqual([6, 2])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('QA83-G09: 保留中のお邪魔は連鎖判定に参加しない — 盤面と合わせて合計 7 になる値でも保留のままでは消去が起きず、境界で落ちて初めて消える', async () => {
    const state = freshState()
    state.board[9][0] = 3 // 保留の 4 と縦に合わされば 4+3=7 になる配置。
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // 自連鎖の観測用: col=2 の縦ペア (3+4) が自ターンで消える。
    const snapshots: { col0: unknown; pending: number[] }[] = []
    const board = boardWith(
      state,
      {
        onChain: () => {
          snapshots.push({
            col0: state.board[9][0],
            pending: [...board.getPendingGarbageIn()],
          })
        },
      },
      { rng: () => 0.5 } // 0.5→4。
    )
    board.garbageReceived(1)
    expect(board.getPendingGarbageIn()).toEqual([4])

    // 保留は GameState の外にあるため、消去判定の対象にそもそも入らない。
    expect(findClearablePositions(state).size).toBe(0)
    expect(state.board[9][0]).toBe(3)

    // 自連鎖 (col=2 のペア消去) が走るターンでも、保留中の 4 は
    // col=0 の 3 と合わさって消去を起こさない。
    state.board[8][2] = 3
    state.board[9][2] = 4
    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )

    // 1 ステップ目 (自連鎖) の発火時点では col=0 の 3 は残り、保留も
    // そのままだった。
    expect(snapshots.length).toBeGreaterThanOrEqual(1)
    expect(snapshots[0].col0).toBe(3)
    expect(snapshots[0].pending).toEqual([4])
    // 境界で 4 が盤面セルになって初めて 4+3 の消去が起き、col=0 は空く。
    expect(state.board[9][0]).toBeNull()
    expect(state.board[8][0]).toBeNull()
    expect(state.status).toBe('playing')
  })

  it('QA83-G11: ポーズ中の受け取り — paused で届いたお邪魔が破棄されずキューに入り、ポーズ中は落ちず、再開後のターン境界で盤面へ落ちる', async () => {
    const state = freshState()
    state.status = 'paused'
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    // rng=0 → 値 1。単体テスト (冒頭 describe) は「paused でもキューに
    // 入る」までしか見ていないため、ここでは再開→境界落下の通しを固定する。
    const board = boardWith(state, {}, { rng: () => 0 })

    // ポーズ中に受け取る: 破棄されずキューに入り、盤面には現れない。
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.board.flat().every(c => c === null)).toBe(true)

    // ポーズ中の update では落下ブロックも保留も一切進まない。
    board.update(ticker(16))
    expect(state.status).toBe('paused')
    expect(state.fallingBlock?.row).toBe(8.99)
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.board.flat().every(c => c === null)).toBe(true)

    // 再開すると通常通り着地し、そのターン境界で保留が落ちる。
    board.togglePause()
    expect(state.status).toBe('playing')
    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null && board.getPendingGarbageIn().length === 0
    )
    expect(state.board[9][0]).toBe(1) // col=0: 空列の最下段。
    expect(state.board[9][1]).toBe(1) // col=1: 空列の最下段。
    expect(state.board[9][4]).toBe(2) // 自ブロックの着地先。
    expect(state.status).toBe('playing')
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('QA83-G12: 終端状態での無視 — gameover で届いたお邪魔はキューにも入らず、update を回しても盤面に現れない', () => {
    const onGameOver = vi.fn()
    const state = freshState()
    state.status = 'gameover'
    state.board[9][0] = 3
    const boardBefore = state.board.map(row => [...row])
    // 単体テスト (冒頭 describe) は受け取り直後のキュー空までしか見て
    // いないため、ここでは update 後も完全に無視されることを固定する。
    const board = boardWith(state, { onGameOver }, { rng: () => 0 })

    board.garbageReceived(3)
    expect(board.getPendingGarbageIn()).toEqual([])
    expect(state.board).toEqual(boardBefore)

    // 終端では update を回しても保留の落下・再判定は起きない。
    board.update(ticker(16))
    board.update(ticker(16))
    expect(state.status).toBe('gameover')
    expect(board.getPendingGarbageIn()).toEqual([])
    expect(state.board).toEqual(boardBefore)
    expect(state.fallingBlock).toBeNull()
    expect(onGameOver).not.toHaveBeenCalled()
  })
})

/**
 * ハードドロップ (Issue #84)。
 *
 * tryHardDrop は落下ブロックを着地行まで瞬間移動させ、あとは通常着地
 * パスと同一の結果 (着水・着地演出・SFX・連鎖起動) になることを固定する。
 * 演出は BoardEffects.prototype の spy と SoundManager モックで観測し、
 * 連鎖は chainStepDelayMs=0 の DI で即時完了させる。
 */
describe('PlayerBoard.tryHardDrop (Issue #84)', () => {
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

  /** private fastFallHeld の読み書き補助 (Issue #363 でラッチから移行)。 */
  function getHeld(board: PlayerBoard): boolean {
    return (board as unknown as { fastFallHeld: boolean }).fastFallHeld
  }
  function setHeld(board: PlayerBoard, v: boolean): void {
    const internals = board as unknown as {
      fastFallHeld: boolean
      fastFallHeldBlock: unknown
      state: { fallingBlock: unknown } | null
    }
    internals.fastFallHeld = v
    // 保持は対象ブロック参照と対で効くため、立てる場合は現在の
    // 落下ブロックを束縛する (startFastFall の実状態と同じ形)。
    internals.fastFallHeldBlock = v
      ? (internals.state?.fallingBlock ?? null)
      : null
  }
  function getChaining(board: PlayerBoard): boolean {
    return (board as unknown as { isChaining: boolean }).isChaining
  }

  /** soundManager モック付きで初期化し、playSfx モックを返す。 */
  function makeBoard(
    state: GameState,
    callbacks: { onGameOver?: () => void } = {}
  ): ReturnType<typeof vi.fn> {
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    pb = new PlayerBoard(callbacks, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    return playSfx
  }

  function landSfxCount(playSfx: ReturnType<typeof vi.fn>): number {
    return playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-land')
      .length
  }

  /** 空盤面 + 落下ブロックの state (board[0][0]=7 は cleared 抑止の常套)。 */
  function fallingState(falling: {
    value: BlockValue
    col: number
    row: number
    velocity: number
  }): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { ...falling }
    return state
  }

  it('HD-01: 空中から tryHardDrop すると同期的に着地・固定され、onEnterWater / onLand / block-land が各 1 回出る', async () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()

    // 同期的完了: await を挟まずに着地・固定まで終わっている。
    expect(state.board[9][2]).toBe(1)
    expect(state.fallingBlock).toBeNull()
    expect(onEnterWater).toHaveBeenCalledTimes(1)
    expect(onEnterWater).toHaveBeenCalledWith(2)
    expect(onLand).toHaveBeenCalledTimes(1)
    expect(onLand).toHaveBeenCalledWith(9, 2)
    expect(landSfxCount(playSfx)).toBe(1)

    // 連鎖継続で次ブロックがスポーンする。
    await wait(10)
    expect(state.status).toBe('playing')
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('HD-01b: ハードドロップの着水でも着水音 (block-splash) が 1 回出る (Issue #131)', () => {
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()

    expect(
      playSfx.mock.calls.filter((c: unknown[]) => c[0] === 'block-splash')
    ).toHaveLength(1)
  })

  it('HD-02: row=-0.51 (水面より上) からでは onEnterWater が 1 回出る', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = fallingState({ value: 1, col: 2, row: -0.51, velocity: 0 })
    makeBoard(state)

    pb!.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(onEnterWater).toHaveBeenCalledTimes(1)
  })

  it('HD-03: row=-0.5 ちょうど (水面跨ぎなし) では onEnterWater が出ない', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({ value: 1, col: 2, row: -0.5, velocity: 0 })
    makeBoard(state)

    pb!.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(onLand).toHaveBeenCalledTimes(1)
  })

  it('HD-04: 水中 row=3.5 からでは onEnterWater は出ず、onLand / block-land が各 1 回出る', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(onLand).toHaveBeenCalledTimes(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('HD-05: 満杯列でははみ出しとして固定され、onEnterWater / onLand は出ないが block-land は 1 回出る (Q2: 現行挙動の固定)', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()

    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(state.fallingBlock).toBeNull()
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(onLand).not.toHaveBeenCalled()
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('HD-06: HD-05 の継続 — 連鎖継続後にはみ出しが残存し gameover が確定する', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    makeBoard(state, { onGameOver })

    pb!.tryHardDrop()
    await wait(10)

    expect(state.status).toBe('gameover')
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('HD-07: 既存はみ出しと着地先が重なる (lock no-op) では fallingBlock が row=-1 で残り、演出・SFX・onEnterWater は全て 0 回で連鎖は起動する', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    state.board[9][0] = 7
    // Issue #110: no-op は着地先のはみ出し位置 (col=1, row=-1) が既存
    // はみ出しと重なる場合に限る (HD-07 の旧前提は単一はみ出し時代のもの)。
    state.fallingBlock = { value: 3, col: 1, row: 8.99, velocity: 5 }
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()

    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.col).toBe(1)
    expect(state.fallingBlock?.row).toBe(-1)
    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(onLand).not.toHaveBeenCalled()
    expect(landSfxCount(playSfx)).toBe(0)
    // startChainSequence は lock no-op でも起動する (通常パスと同じ規則)。
    expect(getChaining(pb!)).toBe(true)
  })

  it('HD-08: HD-07 の後、次フレーム update でも onEnterWater が誤発火しない', async () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.overflowCells = [{ value: 2, col: 1, row: -1 }]
    for (let r = 0; r < state.rows; r++) state.board[r][3] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 3, col: 3, row: 8.99, velocity: 5 }
    makeBoard(state)

    pb!.tryHardDrop()
    // prevFallingRow が着地行 (-1) に同期されているため、row=-1 の残存
    // ブロックに対して着水判定が誤発火しない。
    pb!.update(ticker(16))
    pb!.update(ticker(16))
    await wait(10)
    pb!.update(ticker(16))

    expect(onEnterWater).not.toHaveBeenCalled()
  })

  it('HD-09: HD-01 の後、次スポーンのブロックの着水で onEnterWater がちょうど 1 回増える', async () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    makeBoard(state)

    pb!.tryHardDrop()
    expect(onEnterWater).toHaveBeenCalledTimes(1)
    await wait(10)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)

    // 次ブロックを自然落下させ、着水の瞬間に止める。
    for (let i = 0; i < 200 && onEnterWater.mock.calls.length < 2; i++) {
      pb!.update(ticker(50))
    }
    expect(onEnterWater).toHaveBeenCalledTimes(2)
  })

  it('HD-10: findLandingRow が null (col 範囲外) では row・盤面・演出・連鎖・空中タイマー・保持状態すべて不変 (Q1 修正の固定)', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = freshState()
    state.fallingBlock = { value: 2, col: 99, row: SPAWN_ROW, velocity: 0 }
    const playSfx = makeBoard(state)
    setHeld(pb!, true)
    const boardBefore = JSON.stringify(state.board)
    const overflowBefore = state.overflowCells

    pb!.tryHardDrop()

    expect(state.fallingBlock).toEqual({
      value: 2,
      col: 99,
      row: SPAWN_ROW,
      velocity: 0,
    })
    expect(JSON.stringify(state.board)).toBe(boardBefore)
    expect(state.overflowCells).toBe(overflowBefore)
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(onLand).not.toHaveBeenCalled()
    expect(landSfxCount(playSfx)).toBe(0)
    expect(getChaining(pb!)).toBe(false)
    expect(getHeld(pb!)).toBe(true)
    // 空中タイマーも消費されていない: 1999ms では落下が始まらない。
    pb!.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('HD-11: paused では no-op', () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    makeBoard(state)
    pb!.togglePause()
    expect(state.status).toBe('paused')

    pb!.tryHardDrop()

    expect(state.fallingBlock?.row).toBe(3.5)
    expect(state.board[9][2]).toBeNull()
    expect(onLand).not.toHaveBeenCalled()
  })

  it('HD-12a: cleared では no-op', () => {
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    state.status = 'cleared'
    makeBoard(state)

    pb!.tryHardDrop()

    expect(state.fallingBlock?.row).toBe(3.5)
    expect(state.board[9][2]).toBeNull()
  })

  it('HD-12b: gameover では no-op', () => {
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    state.status = 'gameover'
    makeBoard(state)

    pb!.tryHardDrop()

    expect(state.fallingBlock?.row).toBe(3.5)
    expect(state.board[9][2]).toBeNull()
  })

  it('HD-13: 連鎖中では no-op', () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    makeBoard(state)
    setChaining(pb!, true)

    pb!.tryHardDrop()

    expect(state.fallingBlock?.row).toBe(3.5)
    expect(state.board[9][2]).toBeNull()
    expect(onLand).not.toHaveBeenCalled()
  })

  it('HD-14: fallingBlock が null では no-op (例外なし)', () => {
    const state = freshState()
    makeBoard(state)

    expect(() => pb!.tryHardDrop()).not.toThrow()
    expect(state.board.flat().every(c => c === null)).toBe(true)
  })

  it('HD-15: initWithState 前では例外なく no-op', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    expect(() => pb!.tryHardDrop()).not.toThrow()
    expect(pb.getState()).toBeNull()
  })

  it('HD-16: tryHardDrop を 2 回連続で呼んでも 1 回分だけ (2 回目は連鎖中ガード)', () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    const playSfx = makeBoard(state)

    pb!.tryHardDrop()
    pb!.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(onLand).toHaveBeenCalledTimes(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('HD-17: 対照 — 同一盤面で自然着地と tryHardDrop の最終盤面・overflow・演出回数が一致する', async () => {
    const setup = (): GameState =>
      fallingState({ value: 1, col: 2, row: 8.99, velocity: 5 })

    // 自然着地パス。
    const onEnterWaterA = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLandA = vi.spyOn(BoardEffects.prototype, 'onLand')
    const stateA = setup()
    const playSfxA = makeBoard(stateA)
    pb!.update(ticker(16))
    // Issue #141: 自然着地側はロックディレイ (500ms) を消化してから
    // 固定される。ハードドロップ側は即固定のため、最終結果の一致を
    // 見るには自然側の猶予を消化し切る必要がある。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    await wait(10)
    const resultA = {
      board: JSON.stringify(stateA.board),
      overflow: stateA.overflowCells,
      enterWater: onEnterWaterA.mock.calls.length,
      land: onLandA.mock.calls.length,
      landSfx: landSfxCount(playSfxA),
    }
    pb!.destroy()
    pb = null
    vi.restoreAllMocks()

    // ハードドロップパス。
    const onEnterWaterB = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLandB = vi.spyOn(BoardEffects.prototype, 'onLand')
    const stateB = setup()
    const playSfxB = makeBoard(stateB)
    pb!.tryHardDrop()
    await wait(10)
    const resultB = {
      board: JSON.stringify(stateB.board),
      overflow: stateB.overflowCells,
      enterWater: onEnterWaterB.mock.calls.length,
      land: onLandB.mock.calls.length,
      landSfx: landSfxCount(playSfxB),
    }

    expect(resultB).toEqual(resultA)
    // 対照が空転していないこと (実際に着地が起きた盤面であること)。
    expect(stateB.board[9][2]).toBe(1)
    expect(resultB.land).toBe(1)
  })

  it('HD-18: startFastFall で held を立て → tryHardDrop で held が解除され、次ブロックは通常速度 (velocity が 12 に引き上げられない)', async () => {
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    pb!.tryHardDrop()
    expect(getHeld(pb!)).toBe(false)

    await wait(10)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS)) // 空中満了フレーム。
    pb!.update(ticker(16)) // 初回落下ステップ。
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('HD-19: HD-01 のフロー通しで console.error / warn が出ない', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    makeBoard(state)

    pb!.tryHardDrop()
    await wait(10)
    pb!.update(ticker(16))

    // jsdom の canvas 未実装通知 (canvas テクスチャ生成経路が叩く
    // getContext) は環境ノイズでありアプリのログではないため除外し、
    // それ以外の console.error / warn が無いことを固定する
    // (GameScene QA83-34 と同じ流儀。ノイズが実際に来た場合でも、
    // フィルタ後のリストが空であることを assert するので検証は有効)。
    const isJsdomCanvasNoise = (c: unknown[]): boolean =>
      String(c[0]).includes("Not implemented: HTMLCanvasElement's getContext()")
    const appErrors = errSpy.mock.calls.filter(
      (c: unknown[]) => !isJsdomCanvasNoise(c)
    )
    const appWarns = warnSpy.mock.calls.filter(
      (c: unknown[]) => !isJsdomCanvasNoise(c)
    )
    expect(appErrors).toHaveLength(0)
    expect(appWarns).toHaveLength(0)
  })
})

/**
 * fast-fall の保持 (Issue #84、Issue #363 で長押し一本化)。
 *
 * startFastFall で立つ保持状態 (held) は、endFastFall・着地・スポーン・
 * initWithState で解除されるまで毎 update の物理ステップ前に velocity を
 * FAST_FALL_VELOCITY (12.0) へ引き上げる。旧来のラッチ式 tryDrop は
 * Issue #363 で撤去され、本 describe は保持ベースで同じ境界を固定する。
 * ステップ後の velocity は水中物理 (重力・浮力・抵抗) で決まるため、
 * 引き上げの観測は物理式からの期待値で行う:
 * - 深水 (row=3.0、ENTRY_DRAG ゾーン外): a = 18-6-1.6v。
 *   v=12 → 1 ステップ (16ms) 後は 12 + (12-19.2)*0.016 = 11.8848。
 */
describe('PlayerBoard の fast-fall 保持 (Issue #84 / #363)', () => {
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

  function getHeld(board: PlayerBoard): boolean {
    return (board as unknown as { fastFallHeld: boolean }).fastFallHeld
  }
  function setHeld(board: PlayerBoard, v: boolean): void {
    const internals = board as unknown as {
      fastFallHeld: boolean
      fastFallHeldBlock: unknown
      state: { fallingBlock: unknown } | null
    }
    internals.fastFallHeld = v
    // 保持は対象ブロック参照と対で効くため、立てる場合は現在の
    // 落下ブロックを束縛する (startFastFall の実状態と同じ形)。
    internals.fastFallHeldBlock = v
      ? (internals.state?.fallingBlock ?? null)
      : null
  }

  function makeBoard(state: GameState): void {
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
  }

  function fallingState(
    falling: { value: BlockValue; col: number; row: number; velocity: number },
    withSentinel = true
  ): GameState {
    const state = freshState()
    if (withSentinel) state.board[0][0] = 7
    state.fallingBlock = { ...falling }
    return state
  }

  /** 落下ブロックが固定されるまで 16ms ステップを回す。 */
  function fallUntilLanded(state: GameState, maxSteps = 500): void {
    for (let i = 0; i < maxSteps && state.fallingBlock !== null; i++) {
      pb!.update(ticker(16))
    }
    expect(state.fallingBlock).toBeNull()
  }

  it('FF-01: 水面より上 (row=-1.5) の startFastFall は破棄され、着水後の startFastFall で初めて held が立つ (Issue #174 / #363)', () => {
    const state = fallingState({ value: 2, col: 2, row: -1.5, velocity: 0 })
    makeBoard(state)

    // 着水前の押下は保持状態を残さず破棄される (即時ブーストも無い)。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(state.fallingBlock!.velocity).toBe(0)

    // 通常落下で着水するまで進める。空中区間の押下が持ち越されていない
    // ため、着水しても速度下限は効かない (着水速度は自由落下の約 6)。
    for (let i = 0; i < 100 && state.fallingBlock!.row < -0.5; i++) {
      pb!.update(ticker(16))
    }
    expect(state.fallingBlock!.row).toBeGreaterThanOrEqual(-0.5)
    expect(getHeld(pb!)).toBe(false)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)

    // 着水後に改めて押せば held が立つ (この時点では即時ブーストは無く、
    // 速度下限は次の update から効く)。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)

    // 入水ゾーン (深さ 1.5) を抜けた後は、深水の速度下限パターン
    // (ステップ前に 12.0 へ引き上げ → ステップ後 11.8848) が続く。
    for (let i = 0; i < 100 && state.fallingBlock!.row <= 1.0; i++) {
      pb!.update(ticker(16))
    }
    expect(state.fallingBlock!.row).toBeGreaterThan(1.0)
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    expect(getHeld(pb!)).toBe(true)
  })

  it('FF-02a: 境界 — velocity 11.99 はステップ前に 12.0 へ引き上げられる (ステップ後 11.8848)', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 11.99 })
    makeBoard(state)
    // setHeld のダミーではなく startFastFall で立てた実状態で検証する。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)

    pb!.update(ticker(16))

    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
  })

  it('FF-02b: 境界 — velocity 12.0 は不変 (ステップ後 11.8848)', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 12.0 })
    makeBoard(state)
    setHeld(pb!, true)

    pb!.update(ticker(16))

    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
  })

  it('FF-02c: 境界 — velocity 12.01 は引き下げられない (ステップ後 11.894544)', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 12.01 })
    makeBoard(state)
    setHeld(pb!, true)

    pb!.update(ticker(16))

    expect(state.fallingBlock!.velocity).toBeCloseTo(11.894544, 4)
  })

  it('FF-03: 着地で held が解除され、次ブロックは通常落下する', async () => {
    const state = fallingState({ value: 1, col: 2, row: 8.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    fallUntilLanded(state)
    expect(getHeld(pb!)).toBe(false)

    await wait(10)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('FF-04: 連鎖を挟んだスポーンにも held は持ち越されない', async () => {
    const state = freshState()
    state.board[9][1] = 4 // 落下ブロック (3) と隣接して 3+4=7 の消去連鎖になる。
    state.fallingBlock = { value: 3, col: 2, row: 8.5, velocity: 0 }
    makeBoard(state)

    pb!.startFastFall()
    fallUntilLanded(state)
    await wait(10)

    // 連鎖で 4 と 3 が消え、次ブロックがスポーンしている。
    expect(state.board[9][1]).toBeNull()
    expect(state.board[9][2]).toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(getHeld(pb!)).toBe(false)

    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('FF-05: initWithState の差し替えで held が解除される', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)

    const next = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    pb!.initWithState(next)
    expect(getHeld(pb!)).toBe(false)

    // held が漏れていれば 11.8848 になるはずが、通常加速の 0.192 に留まる。
    pb!.update(ticker(16))
    expect(next.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
  })

  it('FF-07: 保持中でも ENTRY_DRAG ゾーン通過時のステップ後 velocity は 12.0 未満に落ちる (クッション共存)', () => {
    const state = fallingState({ value: 2, col: 2, row: -0.4, velocity: 0 })
    makeBoard(state)
    // row=-0.4 は着水済みのため startFastFall で held が立つ。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)

    pb!.update(ticker(16))

    // ステップ前に 12.0 へ引き上げられても、入水ゾーンの追加抵抗で
    // ステップ後は約 11.127 まで減速する (物理式からの期待値)。
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.1266, 3)
  })

  it('FF-08: 保持中の tryMove でも held が維持され、移動先の列で高速落下が継続する', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.tryMove(1)
    expect(state.fallingBlock?.col).toBe(3)
    expect(getHeld(pb!)).toBe(true)

    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    // 次のステップでも再び 12.0 へ引き上げられてから物理が進む。
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    expect(state.fallingBlock?.col).toBe(3)
  })

  it('FF-09: startFastFall を複数回呼んでも held は単一で、着地で 1 回だけ解除される', async () => {
    const state = fallingState({ value: 1, col: 2, row: 8.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.startFastFall()
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)

    fallUntilLanded(state)
    expect(getHeld(pb!)).toBe(false)

    await wait(10)
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('FF-10: 落下時間 — startFastFall を着地まで保持し続けた場合の着地ステップ数 M は無入力 N の 0.8 倍未満で、絶対レンジ (ロックディレイ込み) に収まる', () => {
    function countSteps(useDrop: boolean): number {
      const state = fallingState(
        { value: 2, col: 2, row: -1.5, velocity: 0 },
        false
      )
      const board = new PlayerBoard({}, null, {
        rng: () => 0,
        chainStepDelayMs: 0,
      })
      board.initWithState(state)
      let n = 0
      while (state.fallingBlock !== null && n < 1000) {
        // Issue #174: 着水前の ↓ は無効なため、着水した最初のステップで
        // 1 回だけ押す (プレイヤーが着水を見て押す最速の入力)。着水の
        // 判定はゲートと同じく最下セル基準 (hasEnteredWater) で行う。
        if (useDrop && hasEnteredWater(state.fallingBlock)) {
          // 着水した最初のステップで 1 回だけ押し始め、着地まで保持
          // し続ける (endFastFall は呼ばない)。
          board.startFastFall()
          useDrop = false
        }
        board.update(ticker(16))
        n++
      }
      board.destroy()
      return n
    }

    const n = countSteps(false)
    const m = countSteps(true)
    expect(m).toBeLessThan(n * 0.8)
    // Issue #141: 着地ステップ数にはロックディレイ (500ms ≈ 32 ステップ
    // @16ms) が無入力・保持の双方へ一律に加わるため、絶対レンジは
    // 旧 45〜75 から 32 ステップぶん広げている (比率条件は不変)。
    expect(m).toBeGreaterThanOrEqual(45 + 32)
    expect(m).toBeLessThanOrEqual(75 + 32)
  })

  it('FF-11: 保持したままポーズを挟んでも held は維持され、再開後も高速落下する', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.togglePause()
    pb!.update(ticker(16))
    pb!.update(ticker(16))
    // ポーズ中は落下も held 解除も起きない。
    expect(state.fallingBlock?.row).toBe(3.0)
    expect(getHeld(pb!)).toBe(true)

    pb!.togglePause()
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
  })

  it('FF-12a: 連鎖中の startFastFall は held を立てない', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)
    setChaining(pb!, true)

    pb!.startFastFall()

    expect(getHeld(pb!)).toBe(false)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('FF-12b: paused 中の startFastFall は held を立てない', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)
    pb!.togglePause()

    pb!.startFastFall()

    expect(getHeld(pb!)).toBe(false)
    expect(state.fallingBlock?.velocity).toBe(0)
  })

  it('FF-12c: fallingBlock が無いときの startFastFall は held を立てない', () => {
    const state = freshState()
    makeBoard(state)

    pb!.startFastFall()

    expect(getHeld(pb!)).toBe(false)
  })
})

/**
 * 長押し fast-fall (Issue #105)。
 *
 * `startFastFall` / `endFastFall` は「押している間だけ加速」を担う対 API。
 * 加速は開始時点の落下ブロックの参照 (`fastFallHeldBlock`) に束縛され、
 * 着地・スポーン・ハードドロップ・initWithState で解除される
 * (Issue #363 でラッチ式は撤去され、この保持が唯一の fast-fall 経路)。
 *
 * 速度オラクル (row=3.0、16ms ステップ、既存 FF 系と同一):
 * - 速度下限が効いたステップ後: 11.8848
 * - 下限なし・velocity 0 から: 0.192
 */
describe('PlayerBoard の長押し fast-fall (Issue #105)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /**
   * 条件が真になるまでポーリングで待つ (Issue #105 レビュー N2)。
   *
   * 連鎖・スポーンの完了待ちを固定長の実時間 wait(10) から状態変化の
   * 観測に移すための補助。タイムアウト時は条件未達として失敗させる。
   */
  async function waitFor(
    condition: () => boolean,
    timeoutMs = 5000
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error('waitFor: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  type Falling = NonNullable<GameState['fallingBlock']>
  interface FastFallInternals {
    fastFallHeld: boolean
    fastFallHeldBlock: Falling | null
  }
  function internals(board: PlayerBoard): FastFallInternals {
    return board as unknown as FastFallInternals
  }
  function getHeld(board: PlayerBoard): boolean {
    return internals(board).fastFallHeld
  }

  function makeBoard(
    state: GameState,
    callbacks: { onGameOver?: () => void } = {}
  ): void {
    pb = new PlayerBoard(callbacks, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
  }

  /** 空盤面 + 落下ブロックの state (board[0][0]=7 は cleared 抑止の常套)。 */
  function fallingState(falling: {
    value: BlockValue
    col: number
    row: number
    velocity: number
  }): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { ...falling }
    return state
  }

  /** 落下ブロックが固定されるまで 16ms ステップを回す。 */
  function fallUntilLanded(state: GameState, maxSteps = 500): void {
    for (let i = 0; i < maxSteps && state.fallingBlock !== null; i++) {
      pb!.update(ticker(16))
    }
    expect(state.fallingBlock).toBeNull()
  }

  it('FF105-01: startFastFall は即時ブーストせず、次の update で速度下限が効く (row=3.0 で 11.8848)', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)
    // 開始直後は velocity はまだ 0 (ブーストは update のステップ前適用)。
    expect(state.fallingBlock!.velocity).toBe(0)

    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
  })

  it('FF105-02: endFastFall 後は速度下限が外れ、velocity は再引き上げされず減衰する', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    // 保持中は毎ステップ下限へ戻るため同じ値が続く。
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)

    pb!.endFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    pb!.update(ticker(16))
    // 下限が外れたので 12 へは戻らず、水中物理の減衰軌道 (11.7725) を辿る。
    expect(state.fallingBlock!.velocity).toBeCloseTo(11.7725, 3)
    expect(state.fallingBlock!.velocity).toBeLessThan(11.8848)
  })

  it('FF105-03: 着地・スポーンで長押し状態は解除され、次ブロックは通常速度で落下する', async () => {
    const state = fallingState({ value: 1, col: 2, row: 8.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    fallUntilLanded(state)
    expect(getHeld(pb!)).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    await waitFor(() => state.fallingBlock !== null)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('FF105-04: endFastFall を呼ばずに着地・スポーンしても次ブロックへ漏れず、遅れて呼んだ end は安全な no-op', async () => {
    const state = fallingState({ value: 1, col: 2, row: 8.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    fallUntilLanded(state)
    await waitFor(() => state.fallingBlock !== null)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)

    // 前ブロック宛ての end が遅れて届いても新ブロックには影響しない。
    expect(() => pb!.endFastFall()).not.toThrow()
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    expect(getHeld(pb!)).toBe(false)
  })

  it('FF105-05: fallingBlock を直接差し替えると (解除経路の取りこぼし)、長押しは新ブロックに適用されない', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)
    pb!.startFastFall()

    // clearFastFall を通さない直接差し替えで持ち越しを再現する。
    state.fallingBlock = { value: 2, col: 2, row: 3.0, velocity: 0 }
    pb!.update(ticker(16))

    expect(state.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
    // 不一致を検出した update が長押し状態そのものも掃除する (レビュー N1)。
    expect(getHeld(pb!)).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()
  })

  it('FF105-09: 長押し中の tryHardDrop はその場で着地し、長押しが解除され、次ブロックは通常速度', async () => {
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(state.fallingBlock).toBeNull()
    expect(getHeld(pb!)).toBe(false)

    await waitFor(() => state.fallingBlock !== null)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    pb!.update(ticker(AIR_PHASE_MS))
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('FF105-10: initWithState の差し替えで長押しと対象参照が解除される', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)

    const next = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    pb!.initWithState(next)

    expect(getHeld(pb!)).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    pb!.update(ticker(16))
    expect(next.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
  })

  it('FF105-11: ガード — 連鎖中 / ポーズ中 / fallingBlock なし / gameover では startFastFall は何も立てず、後続の end も安全', () => {
    // 連鎖中。
    const chainingState = fallingState({
      value: 2,
      col: 2,
      row: 3.0,
      velocity: 0,
    })
    makeBoard(chainingState)
    setChaining(pb!, true)
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(chainingState.fallingBlock!.velocity).toBe(0)
    expect(() => pb!.endFastFall()).not.toThrow()
    pb!.destroy()
    pb = null

    // ポーズ中 (status = 'paused')。
    const pausedState = fallingState({
      value: 2,
      col: 2,
      row: 3.0,
      velocity: 0,
    })
    makeBoard(pausedState)
    pb!.togglePause()
    expect(pausedState.status).toBe('paused')
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(pausedState.fallingBlock!.velocity).toBe(0)
    expect(() => pb!.endFastFall()).not.toThrow()
    pb!.destroy()
    pb = null

    // fallingBlock が無い。
    const emptyState = freshState()
    makeBoard(emptyState)
    expect(() => pb!.startFastFall()).not.toThrow()
    expect(getHeld(pb!)).toBe(false)
    expect(() => pb!.endFastFall()).not.toThrow()
    pb!.destroy()
    pb = null

    // gameover。
    const overState = fallingState({
      value: 2,
      col: 2,
      row: 3.0,
      velocity: 0,
    })
    overState.status = 'gameover'
    makeBoard(overState)
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(overState.fallingBlock!.velocity).toBe(0)
    expect(() => pb!.endFastFall()).not.toThrow()
  })

  it('FF105-12: 空中フェーズの startFastFall は破棄され、空中は通常通り満了する (Issue #174)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    makeBoard(state)

    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    pb!.update(ticker(16))
    // 空中タイマーは消費されず、ピースは留まり続ける。
    expect(state.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(state.fallingBlock!.velocity).toBe(0)
  })

  it('FF105-18: 空中で押し始めた長押しは着水を跨いでも加速せず、着水後の押し直しで初めて効く (Issue #174)', () => {
    const state = fallingState({ value: 2, col: 2, row: -1.5, velocity: 0 })
    makeBoard(state)

    // 水面より上で押し始める: 押下自体が破棄され、保持状態は立たない。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(false)

    // 押し続けている相当のまま着水させても速度下限は効かない
    // (着水速度は自由落下の約 6 で、12 へは引き上げられない)。
    for (let i = 0; i < 100 && state.fallingBlock!.row < -0.5; i++) {
      pb!.update(ticker(16))
    }
    expect(state.fallingBlock!.row).toBeGreaterThanOrEqual(-0.5)
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    expect(getHeld(pb!)).toBe(false)

    // 着水後に改めて押し始めれば従来通り効く。
    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)
  })

  it('FF105-13: 長押し中に満杯列へ着地して gameover になっても長押しは解除され、再初期化後のブロックは通常速度', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    makeBoard(state, { onGameOver })

    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    pb!.update(ticker(16)) // はみ出しとして着地 (Issue #141: 長押しは着地で解除)。
    expect(getHeld(pb!)).toBe(false)
    // ロックディレイ (500ms) を消化すると、はみ出しとして固定される。
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
    expect(state.fallingBlock).toBeNull()

    await waitFor(() => state.status === 'gameover')
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    // gameover 後の end は安全な no-op。
    expect(() => pb!.endFastFall()).not.toThrow()

    // 再初期化 (リスタート相当) 後のブロックへは漏れない。
    const next = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    pb!.initWithState(next)
    pb!.update(ticker(16))
    expect(next.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
  })

  it('FF105-14: startFastFall を 2 回呼んでも endFastFall 1 回で完全に解除される', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    pb!.startFastFall()
    pb!.endFastFall()

    expect(getHeld(pb!)).toBe(false)
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
  })

  it('FF105-15: start 無しの endFastFall は例外なく、落下は通常軌道のまま', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    expect(() => pb!.endFastFall()).not.toThrow()
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(0.192, 3)
  })

  it('FF105-16: startFastFall 後に destroy しても例外は出ない', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.0, velocity: 0 })
    makeBoard(state)

    pb!.startFastFall()
    expect(() => pb!.destroy()).not.toThrow()
    expect(getHeld(pb!)).toBe(false)
  })

  it('FF105-17: 空中で endFastFall すると速度はその row の通常自由落下速度へ戻り、12 に張り付かない (レビュー S1)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: -1.5,
      velocity: 0,
    })
    // Issue #174: 単セルでは水面より上で startFastFall できないため、
    // 最下セル (-0.5) が着水済みでアンカー (-1.5) だけ水面より上に
    // ある縦ドミノで「アンカー基準では空中区間」の局面を作る。
    state.fallingBlock!.cells = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 2, dCol: 0, dRow: 1 },
    ]
    makeBoard(state)

    pb!.startFastFall()
    expect(getHeld(pb!)).toBe(true)
    pb!.update(ticker(16))
    // 保持中は空中区間 (アンカー row < -0.5) でも速度下限が効き 12 に張り付く。
    expect(state.fallingBlock!.velocity).toBe(FAST_FALL_VELOCITY)
    expect(state.fallingBlock!.row).toBeLessThan(-0.5)

    pb!.endFastFall()
    expect(getHeld(pb!)).toBe(false)
    // 離した row から導かれる通常自由落下速度へ明示的にクランプされる。
    const expected = freeFallVelocityAtRow(state.fallingBlock!.row)
    expect(expected).toBeGreaterThan(0)
    expect(expected).toBeLessThan(FAST_FALL_VELOCITY)
    expect(state.fallingBlock!.velocity).toBeCloseTo(expected, 10)

    // 以後の update は通常重力で加速し、12 へは戻らない。
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeCloseTo(expected + 18 * 0.016, 6)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })
})

/**
 * 着水ゲートの追加観点 (Issue #174、テスト設計パスの不足分)。
 *
 * 既存の AIR-08/09・FF-01・FF105-12/17/18・W1–W5 が基本を固定済みで、
 * ここでは境界の内訳 (述語のみ / スプラッシュラッチのみ)、多セル
 * ピースの最下セル判定、破棄された押下の副作用ゼロ、軌道等価性、
 * 凍結との相互作用を追加で固定する。
 */
describe('PlayerBoard の着水ゲート追加観点 (Issue #174)', () => {
  let pb: PlayerBoard | null = null
  let extra: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    if (extra && !extra.destroyed) extra.destroy()
    extra = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  type Falling = NonNullable<GameState['fallingBlock']>
  interface GateInternals {
    fastFallHeld: boolean
    fastFallHeldBlock: Falling | null
    enteredWaterBlock: Falling | null
  }
  function internals(board: PlayerBoard): GateInternals {
    return board as unknown as GateInternals
  }

  function makeBoard(state: GameState): void {
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
  }

  /** 空盤面 + 落下ブロックの state (board[0][0]=7 は cleared 抑止の常套)。 */
  function fallingState(falling: {
    value: BlockValue
    col: number
    row: number
    velocity: number
    cells?: Falling['cells']
  }): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { ...falling }
    return state
  }

  it('N174-04: 最下セルだけが着水した縦ドミノ (アンカー -1.5 / 最下セル -0.5) の startFastFall は held が立ち次 update で速度下限が効き、横向き (maxDRow 0) の -0.51 は全破棄 (Issue #363)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: -1.5,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
      ],
    })
    makeBoard(state)
    // アンカーは水面より上でも、最下セルがちょうど WATER_ENTRY_ROW に
    // 達していれば着水済みとして扱われる。
    expect(hasEnteredWater(state.fallingBlock!)).toBe(true)

    pb!.startFastFall()
    expect(internals(pb!).fastFallHeld).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)
    // 即時ブーストは無い: velocity はまだ 0 で、下限は次の update で効く。
    expect(state.fallingBlock!.velocity).toBe(0)
    pb!.update(ticker(16))
    expect(state.fallingBlock!.velocity).toBeGreaterThan(5)
    pb!.destroy()
    pb = null

    // 対照: 横向きピース (最下セル = アンカー行) が -0.51 では未着水で、
    // startFastFall は保持状態を残さず完全に破棄される。
    const flat = fallingState({
      value: 2,
      col: 2,
      row: -0.51,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 2, dCol: 1, dRow: 0 },
      ],
    })
    makeBoard(flat)
    expect(hasEnteredWater(flat.fallingBlock!)).toBe(false)

    pb!.startFastFall()
    expect(flat.fallingBlock!.velocity).toBe(0)
    expect(internals(pb!).fastFallHeld).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()
  })

  it('N174-05: 単セルがちょうど -0.5 (スプラッシュラッチ無し) でも述語だけで startFastFall の held が立つ (Issue #363)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: WATER_ENTRY_ROW,
      velocity: 0,
    })
    makeBoard(state)
    // initWithState 直後は着水スプラッシュを踏んでいないため、判定は
    // 位置述語 (hasEnteredWater) 側だけで立つ局面であることを固定する。
    expect(internals(pb!).enteredWaterBlock).toBeNull()
    expect(hasEnteredWater(state.fallingBlock!)).toBe(true)

    pb!.startFastFall()
    // 即時ブーストは無く、述語だけで held (+対象参照) が立つ。
    expect(state.fallingBlock!.velocity).toBe(0)
    expect(internals(pb!).fastFallHeld).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)
  })

  it('N174-06: 着水 1 ステップ手前 (-0.51) の押下は破棄され、そのステップで跨いでも速度は無ブーストのまま', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: -0.51,
      velocity: 1.0,
    })
    makeBoard(state)

    pb!.startFastFall()
    expect(state.fallingBlock!.velocity).toBe(1.0)
    expect(internals(pb!).fastFallHeld).toBe(false)

    // 空中区間 (a=18) の 1 ステップで水面を跨ぐ: v = 1.0 + 18*0.016、
    // row = -0.51 + v*0.016 = -0.489392。跨いだ事実をもって破棄された
    // 押下が遡って効くことはない。
    pb!.update(ticker(16))
    expect(state.fallingBlock!.row).toBeGreaterThanOrEqual(WATER_ENTRY_ROW)
    expect(state.fallingBlock!.row).toBeCloseTo(-0.489392, 6)
    expect(state.fallingBlock!.velocity).toBeCloseTo(1.288, 6)
    expect(state.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    // 跨いでも held は立たない (着水後に押し直しが必要)。
    expect(internals(pb!).fastFallHeld).toBe(false)
  })

  it('N174-07: スプラッシュラッチのみで立つ局面 (着水後に回転して最下セルが水面より上へ戻った縦ドミノ) でも startFastFall が効く (Issue #363)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: -1.8,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
      ],
    })
    makeBoard(state)
    const falling = state.fallingBlock!

    // 自然落下で着水させ、スプラッシュラッチが対象ピースに立つ。
    for (
      let i = 0;
      i < 200 && internals(pb!).enteredWaterBlock !== falling;
      i++
    ) {
      pb!.update(ticker(16))
    }
    expect(internals(pb!).enteredWaterBlock).toBe(falling)
    expect(hasEnteredWater(falling)).toBe(true)

    // 横向きへ回転すると最下セル = アンカー行になり、水面より上へ戻る
    // (述語は false)。残る着水根拠はスプラッシュラッチだけになる。
    pb!.tryRotate('right')
    expect(falling.cells).toHaveLength(2)
    expect(hasEnteredWater(falling)).toBe(false)
    expect(internals(pb!).enteredWaterBlock).toBe(falling)

    // OR ゲートのラッチ側だけで startFastFall が効くこと (enteredWaterBlock
    // 側だけで held が立つ)。即時ブーストは無いため velocity は不変。
    const velocityBefore = falling.velocity
    pb!.startFastFall()
    expect(falling.velocity).toBe(velocityBefore)
    expect(internals(pb!).fastFallHeld).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(falling)
  })

  it('N174-10: 空中・水面上の ↓ 連打は無入力と完全等価 (毎ステップの速度・着地ステップ数まで一致)', () => {
    const mkState = (): GameState => {
      const s = freshState()
      s.board[0][0] = 7
      s.fallingBlock = { value: 2, col: 2, row: SPAWN_ROW, velocity: 0 }
      return s
    }
    const stateA = mkState()
    const stateB = mkState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(stateA)
    extra = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    extra.initWithState(stateB)

    // A だけ、ホバー中と水面より上の落下中に毎ステップ ↓ を押す。
    // B は無入力。両者は各ステップで row / velocity が完全一致し、
    // 同じステップ数で固定 (fallingBlock 消滅) するはずである。
    let steps = 0
    while (stateA.fallingBlock !== null && steps < 2000) {
      if (stateA.fallingBlock.row < WATER_ENTRY_ROW) pb.startFastFall()
      pb.update(ticker(16))
      extra.update(ticker(16))
      steps++
      expect(stateB.fallingBlock === null).toBe(stateA.fallingBlock === null)
      if (stateA.fallingBlock !== null && stateB.fallingBlock !== null) {
        expect(stateA.fallingBlock.row).toBe(stateB.fallingBlock.row)
        expect(stateA.fallingBlock.velocity).toBe(stateB.fallingBlock.velocity)
      }
    }
    expect(stateA.fallingBlock).toBeNull()
    expect(stateB.fallingBlock).toBeNull()
    expect(steps).toBeGreaterThan(0)
    expect(internals(pb).fastFallHeld).toBe(false)
  })

  it('N174-11: 破棄された押下はスプラッシュ副作用を持たず、自然な着水でちょうど 1 回だけ出る', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = fallingState({
      value: 2,
      col: 2,
      row: -1.5,
      velocity: 0,
    })
    makeBoard(state)
    const falling = state.fallingBlock!

    pb!.startFastFall()
    // 押下時点ではスプラッシュも着水ラッチも一切出ない。
    expect(onEnterWater).not.toHaveBeenCalled()
    expect(internals(pb!).enteredWaterBlock).toBeNull()

    // 自然に跨ぐまではラッチは null のまま。
    while (falling.row < WATER_ENTRY_ROW) {
      pb!.update(ticker(16))
      if (falling.row < WATER_ENTRY_ROW) {
        expect(internals(pb!).enteredWaterBlock).toBeNull()
        expect(onEnterWater).not.toHaveBeenCalled()
      }
    }
    // 跨いだステップでちょうど 1 回だけ発火し、ラッチが立つ。
    expect(onEnterWater).toHaveBeenCalledTimes(1)
    expect(internals(pb!).enteredWaterBlock).toBe(falling)

    // その後も二重発火しない。
    for (let i = 0; i < 10; i++) pb!.update(ticker(16))
    expect(onEnterWater).toHaveBeenCalledTimes(1)
  })

  it('N174-12: 空中で破棄された startFastFall の後の endFastFall は速度をクランプも変更もしない', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: -1.5,
      velocity: 3.0,
    })
    makeBoard(state)

    pb!.startFastFall()
    expect(internals(pb!).fastFallHeld).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    // 保持が立っていない以上、end 側の空中クランプ (自由落下速度への
    // 切り下げ) も走らない: 自然速度 3.0 はそのまま残る。
    expect(() => pb!.endFastFall()).not.toThrow()
    expect(internals(pb!).fastFallHeld).toBe(false)
    expect(state.fallingBlock!.velocity).toBe(3.0)
  })

  it('N174-13: freezeForResult は startFastFall の held を対象参照ごと解除し、以後 state は不変 (Issue #363)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: 3.0,
      velocity: 0,
    })
    makeBoard(state)

    pb!.startFastFall()
    expect(internals(pb!).fastFallHeld).toBe(true)
    expect(internals(pb!).fastFallHeldBlock).toBe(state.fallingBlock)

    pb!.freezeForResult()
    expect(internals(pb!).fastFallHeld).toBe(false)
    expect(internals(pb!).fastFallHeldBlock).toBeNull()

    const frozen = JSON.parse(JSON.stringify(state)) as GameState
    for (let i = 0; i < 20; i++) pb!.update(ticker(16))
    expect(pb!.getState()).toEqual(frozen)
  })
})

/**
 * 重力ステップ delay の DI 受け渡し (Issue #107)。
 *
 * PlayerBoard は chainStepDelayMs を runChain の stepDelayMs だけでなく
 * gravityStepDelayMs にも渡す。渡し忘れると重力 1 セルごとにデフォルト
 * 50ms かかり、落下距離の大きい連鎖は wait(10) の窓では終わらない。
 * ここでは落下距離 9 の盤面で、間接的に受け渡しを固定する
 * (経過時間そのものは測らない)。
 */
describe('PlayerBoard の重力ステップ DI (Issue #107)', () => {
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

  it('PB-107-01: chainStepDelayMs: 0 では落下距離 9 の重力も短い窓で完了し、次ブロックがスポーンする', async () => {
    const state = freshState()
    // 着地ブロック (4) と (8,0) の 3 で 3+4=7 の消去が成立する。
    state.board[8][0] = 3
    // 別列の 7 は消去後、最上段から最下段まで 9 セル落ちる。
    state.board[0][4] = 7
    state.fallingBlock = { value: 4, col: 0, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地。
    // Issue #141: ロックディレイ (500ms) を消化して固定 → 連鎖開始。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    await wait(10)

    // 重力ステップ (9 セル分) まで完了し、7 が最下段へ落ち切っている。
    expect(state.board[9][4]).toBe(7)
    expect(state.chainCount).toBe(1)
    // 連鎖が完了して次ブロックが空中へスポーンされている。
    // gravityStepDelayMs へ渡し忘れると 9 * 50ms 以上かかり、
    // この窓では fallingBlock は null のままになる。
    expect(state.status).toBe('playing')
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('PB-107-02: chainStepDelayMs: 40 では非ゼロの重力ステップ delay が効き、約 200ms 時点では連鎖が完了していない', async () => {
    const state = freshState()
    // PB-107-01 と同じ盤面: 着地ブロック (4) と (8,0) の 3 で消去が成立し、
    // 別列の 7 は消去後、最上段から最下段まで 9 セル落ちる。
    state.board[8][0] = 3
    state.board[0][4] = 7
    state.fallingBlock = { value: 4, col: 0, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 40 })
    pb.initWithState(state)

    pb.update(ticker(16)) // 着地。
    // Issue #141: ロックディレイ (500ms、ticker 時間) を同期的に消化して
    // 固定 → 連鎖開始。以後の実時間の公称値は従来通り。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    // 公称値: step delay (40ms × 2) + 重力ステップ (40ms × 9) = 約 440ms。
    // gravityStepDelayMs が 0 に固定されていたら約 80ms で完了してしまう。
    // タイマーは早く発火しないため、200ms 時点で未完了であることは
    // 正しい実装では決して外れない。
    await wait(200)
    expect(state.fallingBlock).toBeNull()
    expect(state.board[9][4]).toBeNull()

    // 余裕を持って待てば (開始から合計約 2500ms、NF-04 と同じ流儀)
    // 連鎖は完了し、次ブロックがスポーンする。
    await wait(2300)
    expect(state.board[9][4]).toBe(7)
    expect(state.chainCount).toBe(1)
    expect(state.status).toBe('playing')
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })
})

/**
 * 多セルピースの着地・回転・お邪魔の統合 (Issue #110)。
 *
 * PlayerBoard の実フロー (update の着地 → 連鎖 → 水面ルール判定 /
 * tryHardDrop / tryRotate / お邪魔のターン境界) を多セルピースで固定する。
 */
describe('PlayerBoard の多セルピース統合 (Issue #110)', () => {
  let pb: PlayerBoard | null = null
  let pb2: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    if (pb2 && !pb2.destroyed) pb2.destroy()
    pb = null
    pb2 = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await wait(5)
    }
  }

  function boardWith(
    state: GameState,
    callbacks: { onGameOver?: () => void } = {},
    options: { rng?: () => number } = {}
  ): PlayerBoard {
    const board = new PlayerBoard(callbacks, null, {
      rng: options.rng ?? (() => 0),
      chainStepDelayMs: 0,
    })
    board.initWithState(state)
    pb = board
    return board
  }

  it('GOV-M1: 満杯列への縦ドミノ着地は 2 セルともはみ出しになり、消去が無ければ gameover が 1 回だけ確定する', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][2] = 6
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 8.99,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
      ],
    }
    const board = boardWith(state, { onGameOver })

    board.update(ticker(16)) // 着地 (landing=-2)。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    expect(onGameOver).toHaveBeenCalledTimes(1)
    // 両はみ出しセルが確定盤面に残っていることが gameover の根拠。
    expect(state.overflowCells).toEqual([
      { value: 2, col: 2, row: -2 },
      { value: 3, col: 2, row: -1 },
    ])
    expect(state.fallingBlock).toBeNull()
  })

  it('GOV-M2: 別列のはみ出しのうち、直下で消去が起きた列のものだけが沈み、残った方で gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col1 は満杯 (全部 6)。col3 は row0=2 / row1=5 の下に 6 のスタック。
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[0][3] = 2
    state.board[1][3] = 5
    for (let r = 2; r < state.rows; r++) state.board[r][3] = 6
    // 横ドミノが row=-1 に着地し、(1,-1) と (3,-1) にはみ出す。
    state.fallingBlock = {
      value: 4,
      col: 1,
      row: -0.99,
      velocity: 5,
      cells: [
        { value: 4, dCol: 0, dRow: 0 },
        { value: 5, dCol: 2, dRow: 0 },
      ],
    }
    const board = boardWith(state, { onGameOver })

    board.update(ticker(16))
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    // col3 でははみ出し 5 + row0 の 2 (+ row1 の 5) が消え、はみ出しは
    // 解消する。col1 のはみ出し 4 は消去が無く残るため gameover。
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(state.overflowCells).toEqual([{ value: 4, col: 1, row: -1 }])
    expect(state.board[0][3]).toBeNull()
    expect(state.board[1][3]).toBeNull()
    expect(state.board[2][3]).toBe(6)
  })

  it('HD-M1: 多セルピース (L) の自然着地と tryHardDrop で最終盤面・スコア・演出回数が一致する', async () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')

    // 高さの違う 2 列 (col2 top=7、col3 top=5) の上に L が着地する局面。
    function fixture(): GameState {
      const state = freshState()
      for (let r = 7; r < 10; r++) state.board[r][2] = 6
      for (let r = 5; r < 10; r++) state.board[r][3] = 6
      state.fallingBlock = {
        value: 2,
        col: 2,
        row: 3.9,
        velocity: 5,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 0, dRow: 1 },
          { value: 5, dCol: 1, dRow: 1 },
        ],
      }
      return state
    }

    // 自然着地: landing=3 に既に差し掛かっているため次の update で着地。
    const naturalState = fixture()
    const natural = boardWith(naturalState)
    natural.update(ticker(16))
    for (let i = 0; i < 40; i++) natural.update(ticker(16)) // Issue #141: ロックディレイを消化して固定。
    await wait(10)
    const naturalSplash = onEnterWater.mock.calls.length
    const naturalLand = onLand.mock.calls.length

    // ハードドロップ: 同じ初期局面から tryHardDrop。
    const dropState = fixture()
    pb2 = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb2.initWithState(dropState)
    pb2.tryHardDrop()
    await wait(10)

    expect(dropState.board).toEqual(naturalState.board)
    expect(dropState.overflowCells ?? []).toEqual(
      naturalState.overflowCells ?? []
    )
    expect(dropState.score).toBe(naturalState.score)
    // 着地セルは両経路とも同じ最終位置に落ち着く。Issue #143 以前は
    // ロック位置 (2,3)=2 / (2,4)=3 / (3,4)=5 の剛体のままだったが、
    // ロックで連結が解けるため、col2 の 2 セルは隙間 (rows 5-6) へ
    // セル単位で落ちて (5,2)=2 / (6,2)=3 になり、接地している
    // (4,3)=5 だけがその場に残る。
    expect(naturalState.board[5][2]).toBe(2)
    expect(naturalState.board[6][2]).toBe(3)
    expect(naturalState.board[4][3]).toBe(5)
    expect(naturalState.board[3][2]).toBeNull()
    expect(naturalState.board[4][2]).toBeNull()
    // 水中からの着地なので着水は両経路とも 0 回、着地演出は各 1 回。
    expect(naturalSplash).toBe(0)
    expect(onEnterWater.mock.calls.length).toBe(0)
    expect(naturalLand).toBe(1)
    expect(onLand.mock.calls.length).toBe(2)
  })

  it('DS143-01: 架かったドミノの浮いたセルは接地してから判定され、落下先で初めて消去が成立する (Issue #143)', async () => {
    const state = freshState()
    // col2 のスタック (rows 5-9 = 6) と、最下段 col4 の 3。
    for (let r = 5; r < 10; r++) state.board[r][2] = 6
    state.board[9][4] = 3
    // 横ドミノ (6, 4): 着地行は col2 基準の 4 で、6 は (4,2) に接地するが
    // 4 は空の col3 の上 (4,3) に浮いたままロックされる。
    state.fallingBlock = {
      value: 6,
      col: 2,
      row: 0,
      velocity: 5,
      cells: [
        { value: 6, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const board = boardWith(state)
    board.tryHardDrop()
    // 連鎖解決が終わり次ピースがスポーンするまで待つ。
    await waitForCondition(() => state.fallingBlock !== null)

    // 4 は最下段 (9,3) へ落ちてから判定され、(9,4) の 3 と 4+3=7 で消えた。
    // ロック位置 (4,3) のまま判定されていたら消去は成立しない (6+4=10)。
    expect(state.score).toBe(80) // Issue #166: 2 個グループの基本点 = 2²×20。
    expect(state.chainCount).toBe(1)
    expect(state.board[9][3]).toBeNull()
    expect(state.board[9][4]).toBeNull()
    // 接地していた 6 は消去に参加せず (4,2) に残る。
    expect(state.board[4][2]).toBe(6)
    expect(state.status).toBe('playing')
  })

  it('DS143-02: 浮いた位置では合計 7 でも、接地後に崩れる組み合わせは消えない (Issue #143)', async () => {
    const state = freshState()
    for (let r = 5; r < 10; r++) state.board[r][2] = 6
    state.board[9][3] = 6
    // 横ドミノ (3, 4): ロック位置 (4,2)=3 / (4,3)=4 のままなら横 3+4=7
    // で消えるが、4 は col3 のスタック (top row 9) の上 (8,3) へ落ちる。
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: 0,
      velocity: 5,
      cells: [
        { value: 3, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const board = boardWith(state)
    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    // 落下途中のセルは判定されないため消去は起きず、両セルとも残る。
    expect(state.score).toBe(0)
    expect(state.chainCount).toBe(0)
    expect(state.board[4][2]).toBe(3)
    expect(state.board[4][3]).toBeNull()
    expect(state.board[8][3]).toBe(4)
    expect(state.status).toBe('playing')
  })

  it('PB-R1a: ポーズ中の tryRotate は state を変えない', () => {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 3,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state)
    board.togglePause()
    expect(state.status).toBe('paused')
    const before = JSON.stringify(state)
    board.tryRotate('right')
    board.tryRotate('left')
    expect(JSON.stringify(state)).toBe(before)
  })

  it('PB-R1b: 連鎖中の tryRotate は state を変えない', () => {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 3,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state)
    setChaining(board, true)
    const before = JSON.stringify(state)
    board.tryRotate('right')
    expect(JSON.stringify(state)).toBe(before)
  })

  it('PB-R1c: fallingBlock が null の tryRotate は throw しない', () => {
    const state = freshState()
    state.fallingBlock = null
    const board = boardWith(state)
    expect(() => board.tryRotate('right')).not.toThrow()
    expect(() => board.tryRotate('left')).not.toThrow()
  })

  it('PB-R1d: 空中フェーズでの回転成功は空中タイマーをリセットしない (AIR-02 と同じ境界)', () => {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state)
    // t=0 で回転が成功する (セル配置が CW 写像になる)。
    board.tryRotate('right')
    const pairs = (state.fallingBlock?.cells ?? []).map(
      c => `${c.dCol},${c.dRow}`
    )
    expect(pairs).toEqual(['0,0', '-1,0', '-1,1'])
    // タイマーがリセットされていなければ、累積 1999ms では落ちない。
    board.update(ticker(1999))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    // 累積 2000ms のフレームも空中として消費され、その次で落ち始める。
    board.update(ticker(1))
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    board.update(ticker(16))
    expect(state.fallingBlock?.row).toBeGreaterThan(SPAWN_ROW)
  })

  it('VS-G1: 空中フェーズの多セルピース飛行中に受けたお邪魔は、着地・連鎖解決後のターン境界でだけ盤面へ落ちる', async () => {
    // お邪魔の値は rng で確定する: 0.2 → 2、0.4 → 3。
    const seq = [0.2, 0.4]
    let i = 0
    const rng = (): number => seq[Math.min(i++, seq.length - 1)]
    const state = freshState()
    state.board[8][0] = 6
    state.board[9][0] = 6
    // 空中フェーズ (スポーン直後) の L ピース。
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: -3,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 6, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state, {}, { rng })
    // セル総数の基準: 盤面 2 + 落下ピース 3 + お邪魔 2 = 7。
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toEqual([2, 3])

    // ハードドロップで即着地させる。lock 自体は保留お邪魔に触れない。
    board.tryHardDrop()
    expect(state.fallingBlock).toBeNull()
    expect(board.getPendingGarbageIn()).toEqual([2, 3])
    expect(state.board[7][0]).toBeNull()

    // 連鎖解決 (消去なし) → ターン境界でお邪魔が列巡回で落ちる。
    await waitForCondition(() => state.fallingBlock !== null)
    expect(board.getPendingGarbageIn()).toEqual([])
    // お邪魔 2 は col0 のスタック (top row8) の上 = row7 へ。
    expect(state.board[7][0]).toBe(2)
    // お邪魔 3 は col1 (空列) の最下段へ。
    expect(state.board[9][1]).toBe(3)
    // ピースのセルも盤面にある。
    expect(state.board[8][2]).toBe(2)
    expect(state.board[9][2]).toBe(3)
    expect(state.board[9][3]).toBe(6)
    // セル総数 (盤面 + はみ出し) は保存される。
    const total =
      state.board.flat().filter(c => c !== null).length +
      (state.overflowCells?.length ?? 0)
    expect(total).toBe(7)
    expect(state.status).toBe('playing')
  })
})

/**
 * Next パネル飛行アニメーションと PlayerBoard の連携 (Issue #103)。
 *
 * - スポーン到達点の注入式: パネルローカル x = spawnColumn(cols) * CELL_SIZE
 *   - (盤面幅 + NEXT_PANEL_GAP_PX)、y = SPAWN_ROW * CELL_SIZE、size = CELL_SIZE。
 * - 飛行中だけ BoardRenderer の fallingBlock 描画が抑止され、完了と
 *   同フレームで解除される。enterSecond では抑止されない。
 * - キュー進行のシグナルは値から推測せず、実際の spawnNextBlock で
 *   新しい fallingBlock が生成されたこと (オブジェクト同一性の変化) で
 *   伝える (Issue #103 レビュー must-1)。そのため C 系の進行テストは
 *   nextBlocks の直接書き換えではなく、本物の spawnNextBlock を駆動する。
 *   直接書き換えは「スポーンでない書き換え」として飛行しないことも
 *   C3 が固定する。
 * - 到達点は毎フレーム、レンダラが落下ブロックを実際に描く位置
 *   (バネ追随 + sin 横揺れ込み、レビュー S-1) で注入し直される。
 *   描画位置がまだ無いスポーン直後のフレームだけ論理位置から導く
 *   (レビュー should-1、C11)。
 */
interface PlayerBoard103Internals {
  nextPanel: NextPanel | null
  renderer: BoardRenderer | null
}

interface Renderer103Internals {
  fallingSuppressed: boolean
}

interface Panel103Internals {
  spawnPose: PreviewPose
}

function pb103(pb: PlayerBoard): PlayerBoard103Internals {
  return pb as unknown as PlayerBoard103Internals
}

function ticker103(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function suppressedOf(pb: PlayerBoard): boolean {
  const renderer = pb103(pb).renderer
  if (!renderer) throw new Error('renderer が初期化されていない')
  return (renderer as unknown as Renderer103Internals).fallingSuppressed
}

describe('PlayerBoard の Next 飛行連携 (Issue #103)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('C1: スポーン到達点は盤面列数から導かれる (cols=5 → x=-156、4 → -108、7 → -204)', () => {
    const cases: [number, number][] = [
      [5, -156],
      [4, -108],
      [7, -204],
    ]
    for (const [cols, expectedX] of cases) {
      const state = freshState()
      state.cols = cols
      state.board = createEmptyBoard(state.rows, cols)
      state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
      const board = new PlayerBoard({}, null, { rng: () => 0 })
      board.initWithState(state)
      const panel = pb103(board).nextPanel
      if (!panel) throw new Error('nextPanel が初期化されていない')
      const spawnPose = (panel as unknown as Panel103Internals).spawnPose
      expect(spawnPose).toEqual({
        x: spawnColumn(cols) * CELL_SIZE - (cols * CELL_SIZE + 12),
        y: SPAWN_ROW * CELL_SIZE,
        size: CELL_SIZE,
        alpha: 1,
      })
      expect(spawnPose.x).toBe(expectedX)
      expect(spawnPose.y).toBe(-96)
      board.destroy()
    }
  })

  it('C2: 飛行中は毎フレーム抑止され、累積 300ms に達したフレームで解除される', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    expect(suppressedOf(pb)).toBe(false)

    // 実際のスポーンでキューを進める (rng=0 の補充値は 7)。
    // 新しい fallingBlock の出現が進行シグナルになり、次フレームの
    // 表示同期で飛行が始まる。
    expect(spawnNextBlock(state, () => 0)).toBe(true)
    expect(state.nextBlocks).toEqual([singleCellPiece(5), singleCellPiece(7)])
    pb.update(ticker103(150))
    expect(suppressedOf(pb)).toBe(true)
    pb.update(ticker103(150))
    // 累積 300ms に達したこのフレームで飛行完了と同時に抑止が解ける。
    expect(suppressedOf(pb)).toBe(false)
  })

  it('C3: enterSecond (2 つ目だけの変化) では一度も抑止されない', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    // スポーンを伴わないキューの直接書き換え (2 つ目だけの変化)。
    // 進行シグナルは立たないため enterSecond になり、抑止は起きない。
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(7)]
    for (let i = 0; i < 4; i++) {
      pb.update(ticker103(150))
      expect(suppressedOf(pb)).toBe(false)
    }
  })

  it('C4: キューが変化しなければ 300ms を超えて update を続けても抑止されない', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    for (let i = 0; i < 5; i++) {
      pb.update(ticker103(200))
      expect(suppressedOf(pb)).toBe(false)
    }
  })

  it('C9: 対戦分離 — P1 の飛行・抑止は P2 のレンダラへ伝播しない', () => {
    const state1 = freshState()
    state1.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state1.fallingBlock = null
    const state2 = freshState()
    state2.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state2.fallingBlock = null
    const p1 = new PlayerBoard({}, null, { rng: () => 0 })
    const p2 = new PlayerBoard({}, null, { rng: () => 0 })
    p1.initWithState(state1)
    p2.initWithState(state2)
    try {
      // P1 だけ実際にスポーンしてキューを進める。
      expect(spawnNextBlock(state1, () => 0)).toBe(true)
      p1.update(ticker103(150))
      p2.update(ticker103(150))
      expect(suppressedOf(p1)).toBe(true)
      expect(suppressedOf(p2)).toBe(false)
    } finally {
      p1.destroy()
      p2.destroy()
    }
  })

  it('C10: 同値進行 [3,3]→[3,3] でも実際のスポーンなら飛行し抑止される (must-1)', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(3)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    expect(suppressedOf(pb)).toBe(false)

    // 補充値が 3 になる rng (0.4 → 3) で、キュー値が全く変わらない
    // スポーンを行う。値推測では検出不能だったケース。
    expect(spawnNextBlock(state, () => 0.4)).toBe(true)
    expect(state.nextBlocks).toEqual([singleCellPiece(3), singleCellPiece(3)])
    pb.update(ticker103(150))
    expect(suppressedOf(pb)).toBe(true)
    pb.update(ticker103(150))
    expect(suppressedOf(pb)).toBe(false)
  })

  it('C11: 飛行中に列を動かすと到達点が現在の列へリターゲットされる (should-1)', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)

    expect(spawnNextBlock(state, () => 0)).toBe(true)
    // スポーン列は中央 (cols=5 → col 2)。
    expect(pb.getState()?.fallingBlock?.col).toBe(2)
    pb.update(ticker103(16))
    expect(suppressedOf(pb)).toBe(true)
    const panel = pb103(pb).nextPanel
    if (!panel) throw new Error('nextPanel が初期化されていない')
    expect((panel as unknown as Panel103Internals).spawnPose.x).toBe(
      2 * CELL_SIZE - (state.cols * CELL_SIZE + 12)
    )

    // 空中フェーズの間にプレイヤーが 1 列右へ動かす。
    pb.tryMove(1)
    expect(pb.getState()?.fallingBlock?.col).toBe(3)
    pb.update(ticker103(16))
    // 到達点はレンダラの描画位置から導かれる (レビュー S-1) ため、
    // 移動直後のフレームではまだ前フレームに描かれた列 (col 2) の
    // 描画位置 (sin 横揺れ ±2.4px 込み) を指す。論理列へ即座に跳ぶ
    // ことはない (旧・論理位置導出の期待値から変更)。
    const poseAfterMove = (panel as unknown as Panel103Internals).spawnPose
    expect(
      Math.abs(
        poseAfterMove.x - (2 * CELL_SIZE - (state.cols * CELL_SIZE + 12))
      )
    ).toBeLessThanOrEqual(2.4 + 0.01)
    expect(suppressedOf(pb)).toBe(true)
    // 到達点は、その時点でレンダラが実際に描いている位置そのものと
    // 一致する (S-1 の契約)。描画位置はバネで新しい列へ寄っていく
    // ため、到達点もそれに追随してリターゲットされる (should-1) が、
    // レンダラの時刻は実時間 (performance.now) でテスト内の連続
    // update では dt がほぼ 0 になるため、ここでは「描画位置との
    // 一致」までを固定し、列への収束そのものは固定しない。
    const renderer = pb103(pb).renderer
    if (!renderer) throw new Error('renderer が初期化されていない')
    const drawn = renderer.fallingBlockDrawnPosition
    expect(drawn).not.toBeNull()
    expect(
      Math.abs(
        poseAfterMove.x +
          (state.cols * CELL_SIZE + 12) -
          (drawn?.x ?? Number.NaN)
      )
    ).toBeLessThan(1)
    expect(Math.abs(poseAfterMove.y - (drawn?.y ?? Number.NaN))).toBeLessThan(1)
    pb.update(ticker103(300))
    expect(suppressedOf(pb)).toBe(false)
  })
})

/**
 * 飛行とドロップ操作の干渉・シグナル消費順序
 * (Issue #103 レビュー round 2 should-2 / nit-1)。
 *
 * - ソフトドロップでブロックがスポーン行から降下したら、飛行の到達点は
 *   実際のブロック位置へ追随し、多セル分の引き継ぎジャンプは出ない。
 * - ハードドロップでブロックがロックされたら、飛行と描画抑止はその場で
 *   終わり、ロックされたブロックは確定セルとして 1 つだけ描かれる
 *   (飛行プレビューとの二重表示なし)。
 * - キューが不完全なフレームでは進行シグナルを消費せず、キューが
 *   揃ったフレームで飛行が始まる。
 */
describe('PlayerBoard の飛行とドロップの干渉 (Issue #103 レビュー round 2)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function panelOf(board: PlayerBoard): NextPanel {
    const panel = pb103(board).nextPanel
    if (!panel) throw new Error('nextPanel が初期化されていない')
    return panel
  }

  it('C12: 飛行中のソフトドロップで到達点が降下中のブロックへ追随し、多セルジャンプなく引き継ぐ (should-2)', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    const panel = panelOf(pb)

    expect(spawnNextBlock(state, () => 0)).toBe(true)
    pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(true)
    expect(suppressedOf(pb)).toBe(true)

    // 飛行中にソフトドロップを試行する。呼び出し時点はスポーン直後
    // (着水前) のため、旧 tryDrop も着水ゲート (Issue #174) で no-op
    // だった。startFastFall も同じゲートで no-op となり軌跡は不変
    // (Issue #363 の setup 置換)。
    pb.startFastFall()
    pb.update(ticker103(16))
    pb.update(ticker103(16))
    const falling = pb.getState()?.fallingBlock ?? null
    expect(falling).not.toBeNull()
    // ブロックはスポーン行から降下している。
    expect(falling!.row).toBeGreaterThan(SPAWN_ROW)
    // 到達点は降下したブロックの現在行へ追随している (スポーン行の
    // まま固定されていたら、多セル分の引き継ぎジャンプになる)。
    const spawnPose = (panel as unknown as Panel103Internals).spawnPose
    expect(spawnPose.y).toBeGreaterThan(SPAWN_ROW * CELL_SIZE)
    // 同期は物理ステップ前に行うため、到達点は最後に完了した draw
    // 時点の描画位置に基づいており最終フレーム (群) 分の移動差は
    // 残りうるが、現在行との差は 1 セル未満に収まる。
    expect(Math.abs(spawnPose.y - falling!.row * CELL_SIZE)).toBeLessThan(
      CELL_SIZE
    )

    // 飛行が終わるまで進める: 抑止は完了と同時に解け、ブロックは
    // まだ落下中 (着地・ロックしていない) のまま引き継がれる。
    for (let i = 0; i < 20; i++) pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb)).toBe(false)
    const fallingAfter = pb.getState()?.fallingBlock ?? null
    expect(fallingAfter).not.toBeNull()
    expect(fallingAfter!.row).toBeGreaterThan(SPAWN_ROW + 1)
  })

  it('C13: 飛行中のハードドロップで飛行と抑止が即時に終わり、二重表示にならない (should-2)', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    const panel = panelOf(pb)

    expect(spawnNextBlock(state, () => 0)).toBe(true)
    pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(true)
    expect(suppressedOf(pb)).toBe(true)

    const col = state.fallingBlock!.col
    const landingRow = findLandingRow(state)
    expect(landingRow).not.toBeNull()
    pb.tryHardDrop()

    // ロックは同期的: ブロックは確定セルになり、飛行と抑止は
    // 次の update を待たずその場で終わっている。
    expect(state.fallingBlock).toBeNull()
    expect(state.board[landingRow!][col]).toBe(3)
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb)).toBe(false)

    // 次の update でも飛行は再開せず、抑止も戻らない (stale な飛行なし)。
    pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb)).toBe(false)
  })

  it('C14: 不完全なキューではシグナルを消費せず、キューが揃ったフレームで飛行が始まる (nit-1)', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    const panel = panelOf(pb)

    expect(spawnNextBlock(state, () => 0)).toBe(true)
    expect(state.nextBlocks).toEqual([singleCellPiece(5), singleCellPiece(7)])
    // スポーン直後にキューが一時的に不完全になった状況を模す:
    // setQueue は要素不足を no-op で弾くが、シグナルまで失われては
    // そのスポーンは二度と飛ばなくなる。
    state.nextBlocks = [singleCellPiece(5)]
    pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb)).toBe(false)

    // キューが揃ったフレームで、保持されていたシグナルにより飛行が始まる。
    state.nextBlocks = [singleCellPiece(5), singleCellPiece(7)]
    pb.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(true)
    expect(suppressedOf(pb)).toBe(true)
    pb.update(ticker103(300))
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb)).toBe(false)
  })
})

/**
 * 飛行到達点 = レンダラ描画位置の導出の精密検証
 * (Issue #103 レビュー S-1 の修正ラウンド)。
 *
 * spawnTargetPose は BoardRenderer.fallingBlockDrawnPosition (バネ追随 +
 * sin 横揺れ込みの実際に描く左上) を優先し、描画位置がまだ無いフレーム
 * だけ論理位置へフォールバックする。本 describe はその優先・フォール
 * バック・切り替えの連続性と、高速降下 (バネ遅れが大きい状況) でも
 * 引き継ぎが描画位置を追うことを固定する。
 *
 * レンダラは実時刻 (performance.now) で駆動されるため、テスト内の
 * 連続 update ではレンダラの dt はほぼ 0 になりバネはほぼ動かない。
 * 一方 PlayerBoard の物理はフェイク Ticker の deltaMS で進む。この
 * 非対称がバネ遅れを決定論的に作る (M1 の前提条件で明示的に検証する)。
 * 注意: M1 の ≤2px という bound はこのテスト環境 (フェイク Ticker に
 * 対し実レンダラの dt がほぼ 0) の産物であり、本番の保証ではない。
 * 本番では到達点は前フレームの draw が記録した位置であり、完了
 * フレームの描画位置との残差は最終フレーム (群) の移動量以下に
 * 収まる (高速落下が続く場合は y で ~10–19px 程度になりうる)。
 */
interface Panel103FlightInternals {
  spawnPose: PreviewPose
  flyPose: PreviewPose
}

describe('PlayerBoard の飛行到達点の描画位置導出 (Issue #103 S-1 修正ラウンド)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function panelOf(board: PlayerBoard): NextPanel {
    const panel = pb103(board).nextPanel
    if (!panel) throw new Error('nextPanel が初期化されていない')
    return panel
  }

  function rendererOf(board: PlayerBoard): BoardRenderer {
    const renderer = pb103(board).renderer
    if (!renderer) throw new Error('renderer が初期化されていない')
    return renderer
  }

  function posesOf(board: PlayerBoard): Panel103FlightInternals {
    return panelOf(board) as unknown as Panel103FlightInternals
  }

  /** パネルローカル → 盤面ローカル変換の x オフセット (cols*48 + 12)。 */
  function panelOffsetX(state: GameState): number {
    return state.cols * CELL_SIZE + 12
  }

  /** M1 系の土台: 空盤面 + キュー [3, 5] + 実スポーンで飛行を開始する。 */
  function setupFlight(): GameState {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    expect(spawnNextBlock(state, () => 0)).toBe(true)
    return state
  }

  it('M1: 高速降下中の飛行は論理位置ではなく描画位置で引き継がれる', () => {
    const state = setupFlight()
    const panel = panelOf(pb!)
    const renderer = rendererOf(pb!)

    pb!.update(ticker103(16)) // 飛行開始 + 抑止開始 (経過 16ms)。
    expect(panel.isFlightActive()).toBe(true)
    expect(suppressedOf(pb!)).toBe(true)

    // C12 の軌跡: 飛行中にソフトドロップを試行し (スポーン直後の
    // 着水前ゲートで no-op、軌跡は C12 と同一)、空盤面を降下させる
    // (約 20 フレームでは着地・ロックしない)。
    pb!.startFastFall()

    // 経過 288ms (18 フレーム目) まで進める。前提条件を毎フレーム確認し、
    // テストが空転して通ることを防ぐ: 抑止中も描画位置は生きており、
    // バネ遅れが 20px を超えるフレームが実在する。
    let sawLagOver20 = false
    for (let frame = 2; frame <= 18; frame++) {
      pb!.update(ticker103(16))
      const drawn = renderer.fallingBlockDrawnPosition
      expect(drawn).not.toBeNull()
      expect(suppressedOf(pb!)).toBe(true)
      const falling = state.fallingBlock
      expect(falling).not.toBeNull()
      if (Math.abs(drawn!.y - falling!.row * CELL_SIZE) > 20) {
        sawLagOver20 = true
      }
    }
    expect(sawLagOver20).toBe(true)
    expect(panel.isFlightActive()).toBe(true)

    // 完了直前フレーム (経過 288ms) の飛行ポーズと到達点を捕捉する。
    const { spawnPose, flyPose } = posesOf(pb!)
    const targetPose = { ...spawnPose }
    // 飛行ポーズ自体も到達点へほぼ収束している (残り 12ms)。
    expect(Math.abs(flyPose.x - targetPose.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(flyPose.y - targetPose.y)).toBeLessThanOrEqual(2)

    // 完了フレーム (経過 304ms)。
    pb!.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb!)).toBe(false)

    // Assertion A: 最終到達点は、そのフレームにレンダラが実際に描く
    // 位置と一致する (パネル → 盤面へ戻した座標で両軸 ≤2px)。
    // この ≤2px はテスト環境固有の bound (上記 describe の注意参照)
    // であり、本番の引き継ぎ残差の保証ではない。
    const drawnAtCompletion = renderer.fallingBlockDrawnPosition
    expect(drawnAtCompletion).not.toBeNull()
    expect(
      Math.abs(targetPose.x + panelOffsetX(state) - drawnAtCompletion!.x)
    ).toBeLessThanOrEqual(2)
    expect(Math.abs(targetPose.y - drawnAtCompletion!.y)).toBeLessThanOrEqual(2)

    // Assertion B (反回帰): 最終到達点は論理位置から 20px 以上離れて
    // おり、旧・論理位置導出のポーズとは一致しない。
    const falling = state.fallingBlock
    expect(falling).not.toBeNull()
    const logicalPose: PreviewPose = {
      x: falling!.col * CELL_SIZE - panelOffsetX(state),
      y: falling!.row * CELL_SIZE,
      size: CELL_SIZE,
      alpha: 1,
    }
    expect(Math.abs(targetPose.y - logicalPose.y)).toBeGreaterThanOrEqual(20)
    expect(targetPose).not.toEqual(logicalPose)
  })

  it('PB1: バネ遅れがある状況では毎フレーム描画位置由来のポーズが注入される', () => {
    const state = setupFlight()
    const renderer = rendererOf(pb!)
    pb!.update(ticker103(16))
    pb!.startFastFall()
    pb!.update(ticker103(16))
    // 連続 3 フレームで、注入済み到達点がそのフレームの描画位置と
    // 両軸 <1px で一致する (注入は前フレームの描画位置を読むが、
    // レンダラの実時刻 dt≈0 のため描画位置はほぼ不動)。
    for (let i = 0; i < 3; i++) {
      pb!.update(ticker103(16))
      const drawn = renderer.fallingBlockDrawnPosition
      expect(drawn).not.toBeNull()
      const { spawnPose } = posesOf(pb!)
      expect(
        Math.abs(spawnPose.x + panelOffsetX(state) - drawn!.x)
      ).toBeLessThan(1)
      expect(Math.abs(spawnPose.y - drawn!.y)).toBeLessThan(1)
    }
  })

  it('PB2: スポーン直後の最初のフレームは論理位置へフォールバックする', () => {
    const state = setupFlight()
    // レンダラは新ブロックをまだ描いていない (init の draw は
    // fallingBlock=null の盤面だった) ため、描画位置は無い。
    expect(rendererOf(pb!).fallingBlockDrawnPosition).toBeNull()
    // 注入は update の先頭 (物理ステップ前) に行われるため、比較は
    // スポーン時点の論理位置とする (update 後は物理で row が進む)。
    const fallingAtSpawn = state.fallingBlock
    expect(fallingAtSpawn).not.toBeNull()
    const spawnCol = fallingAtSpawn!.col
    const spawnRow = fallingAtSpawn!.row
    pb!.update(ticker103(16))
    expect(posesOf(pb!).spawnPose).toEqual({
      x: spawnCol * CELL_SIZE - panelOffsetX(state),
      y: spawnRow * CELL_SIZE,
      size: CELL_SIZE,
      alpha: 1,
    })
    expect(posesOf(pb!).spawnPose).toEqual({
      x: 2 * CELL_SIZE - (5 * CELL_SIZE + 12),
      y: SPAWN_ROW * CELL_SIZE,
      size: CELL_SIZE,
      alpha: 1,
    })
  })

  it('PB3: フォールバック → 描画位置への切り替えでポーズは跳ばない', () => {
    const state = setupFlight()
    const renderer = rendererOf(pb!)
    pb!.update(ticker103(16))
    const fallbackPose = { ...posesOf(pb!).spawnPose }
    // このフレームの終わりにレンダラが初めて新ブロックを描いた。
    const drawn = renderer.fallingBlockDrawnPosition
    expect(drawn).not.toBeNull()

    pb!.update(ticker103(16))
    const switchedPose = posesOf(pb!).spawnPose
    // 描画位置由来の値へ切り替わっている。
    expect(
      Math.abs(switchedPose.x + panelOffsetX(state) - drawn!.x)
    ).toBeLessThan(1)
    expect(Math.abs(switchedPose.y - drawn!.y)).toBeLessThan(1)
    // フォールバックからの移動は横揺れ振幅 (2.4px) + バネ 1 ステップ
    // 以内 (生成直後の補間状態は論理位置そのものから始まるため、
    // 実質の差は横揺れだけ)。
    expect(Math.abs(switchedPose.x - fallbackPose.x)).toBeLessThanOrEqual(
      2.4 + 1
    )
    expect(Math.abs(switchedPose.y - fallbackPose.y)).toBeLessThanOrEqual(
      2.4 + 1
    )
  })

  it('PB4: fallingBlock が無い間はスポーン列・スポーン行の導出のまま再注入されない', () => {
    const state = freshState()
    state.nextBlocks = [singleCellPiece(3), singleCellPiece(5)]
    state.fallingBlock = null
    pb = new PlayerBoard({}, null, { rng: () => 0 })
    pb.initWithState(state)
    const expected: PreviewPose = {
      x: spawnColumn(state.cols) * CELL_SIZE - panelOffsetX(state),
      y: SPAWN_ROW * CELL_SIZE,
      size: CELL_SIZE,
      alpha: 1,
    }
    expect(posesOf(pb!).spawnPose).toEqual(expected)
    for (let i = 0; i < 5; i++) {
      pb!.update(ticker103(16))
      expect(state.fallingBlock).toBeNull()
      expect(posesOf(pb!).spawnPose).toEqual(expected)
    }
  })

  it('REG1: 通常 (非ドロップ) の引き継ぎでは到達点が描画位置とも論理位置とも一致する', () => {
    const state = setupFlight()
    const panel = panelOf(pb!)
    const renderer = rendererOf(pb!)
    // 直接スポーンでは空中タイマーが立たないため、空中フェーズを
    // 内部状態へ戻して「空中で飛行が終わる」通常経路を再現する。
    ;(pb as unknown as { airPhaseRemainingMs: number }).airPhaseRemainingMs =
      AIR_PHASE_MS

    let targetPose: PreviewPose | null = null
    for (let frame = 1; frame <= 19; frame++) {
      pb!.update(ticker103(16))
      if (frame === 18) targetPose = { ...posesOf(pb!).spawnPose }
    }
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb!)).toBe(false)
    // ブロックは空中フェーズのまま (スポーン行に留まる)。
    const falling = state.fallingBlock
    expect(falling).not.toBeNull()
    expect(falling!.row).toBe(SPAWN_ROW)

    const drawn = renderer.fallingBlockDrawnPosition
    expect(drawn).not.toBeNull()
    // 到達点 vs 描画位置: 両軸 ≤2px。
    expect(
      Math.abs(targetPose!.x + panelOffsetX(state) - drawn!.x)
    ).toBeLessThanOrEqual(2)
    expect(Math.abs(targetPose!.y - drawn!.y)).toBeLessThanOrEqual(2)
    // 到達点 vs 論理位置: 横揺れ (±2.4px) + 小さい epsilon 以内。
    expect(
      Math.abs(targetPose!.x - (falling!.col * CELL_SIZE - panelOffsetX(state)))
    ).toBeLessThanOrEqual(2.4 + 0.01)
    expect(
      Math.abs(targetPose!.y - falling!.row * CELL_SIZE)
    ).toBeLessThanOrEqual(2.4 + 0.01)
  })

  it('REG2: 飛行中の物理ステップでロックすると同じサイクルで飛行と抑止が終わる', () => {
    const state = setupFlight()
    const panel = panelOf(pb!)
    pb!.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(true)
    expect(suppressedOf(pb!)).toBe(true)

    // 着地行 (空盤面では最下段) の 1 ステップ上まで落とし、ソフト
    // ドロップの保持で次の物理ステップで確実に着地させる (着地行
    // -0.1 は着水済みのため startFastFall が効く。held は着地で
    // 自動解除されるので endFastFall は不要)。
    const falling = state.fallingBlock
    expect(falling).not.toBeNull()
    const col = falling!.col
    const landingRow = findLandingRow(state)
    expect(landingRow).toBe(state.rows - 1)
    falling!.row = landingRow! - 0.1
    pb!.startFastFall()

    pb!.update(ticker103(16))
    // Issue #141: 着地してもロックディレイ (500ms) の間は固定されない。
    // 飛行と抑止は「ロックするまで」続くのが #141 後の正しい姿で、
    // ロックした update のサイクル内で終わることは変わらない。
    expect(state.fallingBlock).not.toBeNull()
    expect(panel.isFlightActive()).toBe(true)
    for (let i = 0; i < 40; i++) pb!.update(ticker103(16))
    // ロックした同じ update の直後で全て終わっている。
    expect(state.fallingBlock).toBeNull()
    expect(panel.isFlightActive()).toBe(false)
    expect(suppressedOf(pb!)).toBe(false)
    expect(state.board[landingRow!][col]).toBe(3)
  })

  it('REG3: 降下中のリターゲットでも飛行ポーズは連続し、到達点 y は毎フレーム動く', () => {
    setupFlight()
    pb!.update(ticker103(16))
    pb!.startFastFall()
    let prevFly = { ...posesOf(pb!).flyPose }
    let prevTargetY = posesOf(pb!).spawnPose.y
    for (let frame = 2; frame <= 18; frame++) {
      pb!.update(ticker103(16))
      const { flyPose, spawnPose } = posesOf(pb!)
      if (frame >= 3) {
        // 最初の区間を過ぎたら、連続フレーム間の飛行ポーズ移動は
        // 1 セルの半分未満 (NextPanel R2/R3 と同じ流儀の連続性 bound)。
        expect(Math.abs(flyPose.x - prevFly.x)).toBeLessThan(CELL_SIZE / 2)
        expect(Math.abs(flyPose.y - prevFly.y)).toBeLessThan(CELL_SIZE / 2)
      }
      // 到達点は降下する描画位置へ毎フレーム追随する (単調に増加)。
      expect(spawnPose.y).toBeGreaterThan(prevTargetY)
      prevFly = { ...flyPose }
      prevTargetY = spawnPose.y
    }
  })

  it('B3: 前ブロックの描画が残っていても、新ブロックの初回到達点はその論理位置になる', () => {
    const state = setupFlight()
    const panel = panelOf(pb!)
    const renderer = rendererOf(pb!)
    pb!.update(ticker103(16))
    pb!.update(ticker103(16))
    expect(panel.isFlightActive()).toBe(true)
    // 前ブロック (A) はレンダラに描画済みで、描画位置が存在する。
    const drawnA = renderer.fallingBlockDrawnPosition
    expect(drawnA).not.toBeNull()

    // 同じ inter-update ギャップで A をハードドロップでロックし、
    // 次ブロック (B) をスポーンする。レンダラの補間状態はまだ A の
    // もの (owner が A) で、B は一度も描かれていない。
    pb!.tryHardDrop()
    expect(state.fallingBlock).toBeNull()
    expect(spawnNextBlock(state, () => 0)).toBe(true)
    const fallingB = state.fallingBlock
    expect(fallingB).not.toBeNull()
    expect(fallingB!.value).toBe(5)

    pb!.update(ticker103(16))
    // B の飛行が始まり、その初回到達点は B の論理位置 (フォール
    // バック) そのもので、A の最後の描画位置ではない。
    expect(panel.isFlightActive()).toBe(true)
    expect(posesOf(pb!).spawnPose).toEqual({
      x: fallingB!.col * CELL_SIZE - panelOffsetX(state),
      y: fallingB!.row * CELL_SIZE,
      size: CELL_SIZE,
      alpha: 1,
    })
    expect(posesOf(pb!).spawnPose.y).toBe(SPAWN_ROW * CELL_SIZE)
  })
})

/**
 * スポーンサイクル反復の同一性 (Issue #129)。
 *
 * FF-03 / FF-04 は「ラッチが次ブロックへ持ち越されない」ことを 1 サイクル
 * ぶんで固定しているが、サイクルを跨いだ状態漏れは漏れる量・現れ方が
 * 累積しうる。ここでは無入力でスポーン → 落下 → 着地を 5 回連続させ、
 * 全サイクルで「スポーン瞬間は row=SPAWN_ROW・velocity=0」「静止からの
 * 落下軌跡が完全一致」を固定し、跨ぎ漏れを一般形で抑える。
 *
 * スポーンは連鎖継続側が `spawnNextBlock(state)` を rng 無しで呼ぶため
 * キュー末尾の補充は決定論化できない。そのため各サイクルで
 * `state.nextBlocks` を値 1 の single 2 個に差し替えてから着地させ、
 * 実際にスポーンするピース (キュー先頭) を全サイクル同一にする。
 * スポーン列は中央 (col=2) に積み上がるが、値 1 が 5 個までの連結合計は
 * 最大 5 で消去 (合計 7) には届かない。
 * 軌跡の記録は row < 4 の区間に限る: 積み上がりで着地行がサイクルごとに
 * 上がる (最遅サイクルの着地行は 5) ため、それより上では軌跡は着地の
 * 影響を受けず、静止落下の物理だけで決まる。
 */
describe('PlayerBoard のスポーンサイクル反復の同一性 (Issue #129)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  async function waitFor(
    condition: () => boolean,
    timeoutMs = 5000
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error('waitFor: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  it('PB129-01: 無入力で 5 回連続スポーン→落下→着地しても、スポーン瞬間は常に velocity=0 で静止落下軌跡が全サイクル同一', async () => {
    const state = freshState()
    // 1 サイクル目はスポーン済み相当 (空中フェーズ全量) のブロックから始める。
    state.fallingBlock = { value: 1, col: 2, row: SPAWN_ROW, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0.1, chainStepDelayMs: 0 })
    pb.initWithState(state)

    const trajectories: Array<Array<[number, number]>> = []
    let current = state.fallingBlock
    for (let cycle = 0; cycle < 5; cycle++) {
      // スポーン瞬間の不変条件: 位置は SPAWN_ROW、速度は必ず 0。
      expect(current).not.toBeNull()
      expect(current!.row).toBe(SPAWN_ROW)
      expect(current!.velocity).toBe(0)

      // 次にスポーンするピースを全サイクル同一 (値 1 の single) に揃える。
      state.nextBlocks = [singleCellPiece(1), singleCellPiece(1)]

      // 空中フェーズを満了させる (満了フレームは空中として消費され、
      // その間も静止のまま)。
      pb.update(ticker(AIR_PHASE_MS))
      expect(current!.row).toBe(SPAWN_ROW)
      expect(current!.velocity).toBe(0)

      // 静止からの落下軌跡を row < 4 の区間だけ記録する。
      const trajectory: Array<[number, number]> = []
      let guard = 0
      while (current!.row < 4) {
        if (++guard > 1000) throw new Error('PB129-01: 落下が進まない')
        pb.update(ticker(16))
        trajectory.push([current!.row, current!.velocity])
        expect(current!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
      }
      expect(trajectory.length).toBeGreaterThan(0)
      trajectories.push(trajectory)

      // 着地まで進める (fallingBlock が null になる)。
      const landed = current
      guard = 0
      while (state.fallingBlock === landed) {
        if (++guard > 1000) throw new Error('PB129-01: 着地しない')
        pb.update(ticker(16))
      }
      expect(state.fallingBlock).toBeNull()

      // 次サイクルのスポーンを待つ (最終サイクルは着地まででよい)。
      if (cycle < 4) {
        await waitFor(
          () => state.fallingBlock !== null && state.fallingBlock !== landed
        )
        current = state.fallingBlock
      }
    }

    // 全サイクルの静止落下軌跡が完全一致する。サイクル跨ぎの状態漏れ
    // (ラッチ・速度・タイマー残り等) があれば、初速か軌跡のどこかに
    // 差として現れる。
    expect(trajectories).toHaveLength(5)
    for (let cycle = 1; cycle < 5; cycle++) {
      expect(trajectories[cycle]).toEqual(trajectories[0])
    }
  })
})

/**
 * 着水音 (block-splash) の境界・ラッチ共有の追加観点 (Issue #131 テスト設計)。
 *
 * 視覚スプラッシュで固定済みの境界 (HD-02〜HD-05)・多セルピース・
 * 回転再跨ぎ・経路間ラッチ共有について、音側の発火回数を mock
 * SoundManager で固定する。あわせて initWithState リセット、着水前
 * の無音、soundManager = null、複数盤面の独立性も固定する。
 */
describe('PlayerBoard の着水音の追加観点 (Issue #131)', () => {
  const boards: PlayerBoard[] = []

  afterEach(() => {
    while (boards.length > 0) {
      const b = boards.pop()!
      if (!b.destroyed) b.destroy()
    }
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  /** soundManager モック付きの盤面を作り、playSfx モックを返す。 */
  function makeBoard(state: GameState): ReturnType<typeof vi.fn> {
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const board = new PlayerBoard({}, soundManager, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    boards.push(board)
    board.initWithState(state)
    return playSfx
  }

  function sfxCount(playSfx: ReturnType<typeof vi.fn>, key: string): number {
    return playSfx.mock.calls.filter((c: unknown[]) => c[0] === key).length
  }
  const splashSfxCount = (playSfx: ReturnType<typeof vi.fn>): number =>
    sfxCount(playSfx, 'block-splash')
  const landSfxCount = (playSfx: ReturnType<typeof vi.fn>): number =>
    sfxCount(playSfx, 'block-land')

  /** 着水の視覚スプラッシュ (強さ 0.7) の発火回数。着地の 1.0 と区別する。 */
  function enterWaterVisualCount(splash: ReturnType<typeof vi.spyOn>): number {
    return splash.mock.calls.filter((c: unknown[]) => c[1] === 0.7).length
  }

  /** 空盤面 + 落下ブロックの state (board[0][0]=7 は cleared 抑止の常套)。 */
  function fallingState(falling: {
    value: BlockValue
    col: number
    row: number
    velocity: number
  }): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { ...falling }
    return state
  }

  it('観点25 (HD-02 対応): row=-0.51 から tryHardDrop すると着水音がちょうど 1 回出る', () => {
    const state = fallingState({ value: 1, col: 2, row: -0.51, velocity: 0 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(1)
  })

  it('観点25 (HD-03 対応): row=-0.5 ちょうどでは着水音は出ないが block-land は鳴る', () => {
    const state = fallingState({ value: 1, col: 2, row: -0.5, velocity: 0 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(0)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('観点25 (HD-04 対応): 既に水中の row=3.5 からでは着水音は出ず、block-land が 1 回出る', () => {
    const state = fallingState({ value: 1, col: 2, row: 3.5, velocity: 0 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.tryHardDrop()

    expect(state.board[9][2]).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(0)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('観点25 (HD-05 対応): 満杯列へのハードドロップ (着地行が盤面外) では着水音は出ない', () => {
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][1] = 6
    state.board[9][0] = 7
    state.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.tryHardDrop()

    expect(state.overflowCells).toEqual([{ value: 2, col: 1, row: -1 }])
    expect(splashSfxCount(playSfx)).toBe(0)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('観点26: 多セルピース (L) はアンカーが水面より上でも最下セルが 1 フレームで跨げば着水音と視覚が各 1 回出る', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = freshState()
    state.board[0][0] = 7
    // 縦向き L (最下セル dRow=1)。アンカー -1.55 は水面閾値 (-0.5) より
    // 上だが、最下セル行 -0.55 が 1 回の update で閾値を跨ぐ。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: -1.55,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.update(ticker(50))

    expect(splashSfxCount(playSfx)).toBe(1)
    expect(onEnterWater).toHaveBeenCalledTimes(1)
  })

  it('観点27: 回転で最下セルが水面より上へ戻って再び跨いでも、視覚・着水音とも 1 回のまま (EW3-1 の音版)', () => {
    const splash = vi.spyOn(WaterSurface.prototype, 'splash')
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: -1.55,
      velocity: 5,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.update(ticker(50)) // 着水フレーム。
    expect(enterWaterVisualCount(splash)).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(1)

    // CCW 回転で平たくし、最下セルを水面より上へ戻す。
    board.tryRotate('left')
    const flat = state.fallingBlock!
    expect(Math.max(...flat.cells!.map(c => c.dRow))).toBe(0)
    expect(flat.row).toBeLessThan(-0.5)

    // 再び落下して跨ぎ直しても、同じピースでは視覚・音とも増えない。
    for (let i = 0; i < 5; i++) board.update(ticker(50))
    expect(state.fallingBlock).toBe(flat)
    expect(flat.row).toBeGreaterThan(-0.5) // 跨ぎ直したことの裏付け。
    expect(enterWaterVisualCount(splash)).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(1)
  })

  it('観点28 (i): update で着水した同じピースを tryHardDrop しても着水音は 1 回のまま (経路間ラッチ共有)', () => {
    const state = fallingState({ value: 2, col: 2, row: -0.55, velocity: 5 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.update(ticker(50)) // 着水フレーム。
    expect(splashSfxCount(playSfx)).toBe(1)

    board.tryHardDrop()
    expect(state.fallingBlock).toBeNull() // ロックされた。
    expect(splashSfxCount(playSfx)).toBe(1)
    expect(landSfxCount(playSfx)).toBe(1)
  })

  it('観点28 (ii): ハードドロップで着水・固定したピースは、連鎖解決と次スポーン後の update でも余分に鳴らない', async () => {
    const state = fallingState({
      value: 1,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.tryHardDrop()
    expect(splashSfxCount(playSfx)).toBe(1)
    expect(state.fallingBlock).toBeNull()

    await wait(10) // 連鎖継続で次ピースがスポーンする。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)

    // 次ピースの空中フェーズの間、固定済みピース由来の着水音は出ない。
    board.update(ticker(50))
    board.update(ticker(50))
    board.update(ticker(50))
    expect(splashSfxCount(playSfx)).toBe(1)
  })

  it('観点29: ラッチは次のピースに持ち越されない (ピース 2 の着水で合計ちょうど 2 回)', async () => {
    const state = fallingState({ value: 2, col: 2, row: -0.55, velocity: 5 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    board.update(ticker(50)) // ピース 1 の着水。
    expect(splashSfxCount(playSfx)).toBe(1)
    const firstPiece = state.fallingBlock

    board.tryHardDrop() // ピース 1 を固定。
    await wait(10)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock).not.toBe(firstPiece)

    // ピース 2 を空中フェーズ明けから落下させ、着水させる。
    board.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 200 && splashSfxCount(playSfx) < 2; i++) {
      board.update(ticker(50))
    }
    expect(splashSfxCount(playSfx)).toBe(2)
    // その後も同じピースでは増えない。
    board.update(ticker(50))
    board.update(ticker(50))
    expect(splashSfxCount(playSfx)).toBe(2)
  })

  it('観点30: initWithState でラッチがリセットされる (新規ピースは鳴り、水中ピースは鳴らない)', () => {
    const first = fallingState({ value: 2, col: 2, row: -0.55, velocity: 5 })
    const playSfx = makeBoard(first)
    const board = boards[boards.length - 1]

    board.update(ticker(50))
    expect(splashSfxCount(playSfx)).toBe(1)

    // (i) 水面より上の新規ピースで再初期化すると、跨いだときに 1 回だけ鳴る。
    const second = fallingState({ value: 3, col: 3, row: -0.55, velocity: 5 })
    board.initWithState(second)
    board.update(ticker(50))
    expect(splashSfxCount(playSfx)).toBe(2)
    board.update(ticker(50))
    expect(splashSfxCount(playSfx)).toBe(2)

    // (ii) 既に水中のピースで再初期化すると鳴らない。
    const third = fallingState({ value: 4, col: 2, row: 1.0, velocity: 0 })
    board.initWithState(third)
    board.update(ticker(16))
    board.update(ticker(16))
    expect(splashSfxCount(playSfx)).toBe(2)
  })

  it('観点31: 跨ぐ前は着水音が出ない (init で block-spawn 1 回、空中・水面上落下中は 0 回、跨いだフレームで 1 回)', () => {
    const state = fallingState({
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    // init 時点: スポーン音は 1 回、着水音は 0 回。
    expect(sfxCount(playSfx, 'block-spawn')).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(0)

    board.update(ticker(AIR_PHASE_MS)) // 空中フェーズ満了フレーム。
    expect(splashSfxCount(playSfx)).toBe(0)
    board.update(ticker(50)) // 落下開始直後もまだ水面より上。
    expect(splashSfxCount(playSfx)).toBe(0)
    expect(state.fallingBlock?.row).toBeLessThan(-0.5)

    for (let i = 0; i < 200 && splashSfxCount(playSfx) < 1; i++) {
      board.update(ticker(50))
    }
    expect(splashSfxCount(playSfx)).toBe(1)
  })

  it('観点32 (i): soundManager = null でも着水→着地の全周期が例外なく進み、視覚 onEnterWater は 1 回出る', () => {
    const onEnterWater = vi.spyOn(BoardEffects.prototype, 'onEnterWater')
    const state = fallingState({ value: 2, col: 2, row: -0.55, velocity: 5 })
    const board = new PlayerBoard({}, null, { rng: () => 0 })
    boards.push(board)
    board.initWithState(state)

    let guard = 0
    while (state.fallingBlock !== null && guard < 300) {
      board.update(ticker(50))
      guard++
    }
    expect(state.fallingBlock).toBeNull() // 着地・固定まで進んだ。
    expect(onEnterWater).toHaveBeenCalledTimes(1)
  })

  it('観点32 (ii): 水中から復元されたピースが着地すると block-land は鳴るが block-splash は鳴らない', () => {
    const state = fallingState({ value: 2, col: 2, row: 3.5, velocity: 5 })
    const playSfx = makeBoard(state)
    const board = boards[boards.length - 1]

    let guard = 0
    while (state.fallingBlock !== null && guard < 300) {
      board.update(ticker(50))
      guard++
    }
    expect(state.fallingBlock).toBeNull()
    expect(landSfxCount(playSfx)).toBe(1)
    expect(splashSfxCount(playSfx)).toBe(0)
  })

  it('観点33: 2 つの盤面を交互に update しても、着水音は跨いだ盤面のマネージャにだけ記録される', () => {
    const playA = vi.fn()
    const playB = vi.fn()
    const boardA = new PlayerBoard(
      {},
      { playSfx: playA } as unknown as SoundManager,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    const boardB = new PlayerBoard(
      {},
      { playSfx: playB } as unknown as SoundManager,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    boards.push(boardA, boardB)
    const stateA = fallingState({ value: 2, col: 2, row: -0.55, velocity: 5 })
    const stateB = fallingState({
      value: 3,
      col: 3,
      row: SPAWN_ROW,
      velocity: 0,
    })
    boardA.initWithState(stateA)
    boardB.initWithState(stateB)

    // 交互に進める: A だけが水面を跨ぐ。
    boardA.update(ticker(50))
    boardB.update(ticker(50))
    boardA.update(ticker(50))
    boardB.update(ticker(50))
    expect(splashSfxCount(playA)).toBe(1)
    expect(splashSfxCount(playB)).toBe(0)

    // 次に B を空中明けから落下させて跨がせる (A も交互に進め続ける)。
    boardB.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 200 && splashSfxCount(playB) < 1; i++) {
      boardB.update(ticker(50))
      boardA.update(ticker(50))
    }
    expect(splashSfxCount(playB)).toBe(1)
    expect(splashSfxCount(playA)).toBe(1)
  })
})

/**
 * リザルト表示用の盤面凍結 (Issue #150)。
 *
 * `freezeForResult()` は対戦の決着時に BattleScene から両盤面へ呼ばれる
 * ランタイムフラグで、status は書き換えない (勝者は 'playing' のまま)。
 * そのため凍結の検証はフラグの読み出しではなく振る舞いで行う:
 * 凍結時点の `getState()` をディープコピーで控え、tick / 入力 API を
 * 駆動しても state がバイト単位で変わらないことを縛る。
 *
 * 連鎖については、凍結が止めるのは「連鎖シーケンスの継続」
 * (お邪魔 settle → 水面判定 → 次スポーン) であり、実行中の runChain
 * ステップそのものは割り込まない (実装コメント参照)。TC-150-16 の
 * ディープ一致は、その継続境界 (着地済み・連鎖シーケンス進行中・
 * 継続未実行) に凍結を差し込む構成で固定する。
 */
describe('PlayerBoard のリザルト凍結 (Issue #150)', () => {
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

  /** state のディープコピー (凍結時点スナップショット)。 */
  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  /** 水中 (row=3) を落下中の単セルブロックを持つ playing state。 */
  function fallingState(): GameState {
    const state = freshState()
    state.fallingBlock = { value: 2, col: 2, row: 3, velocity: 0 }
    return state
  }

  function isChaining(board: PlayerBoard): boolean {
    return (board as unknown as { isChaining: boolean }).isChaining
  }

  it('TC-150-11: 凍結中は落下ブロックが何 tick 進めても動かず、state が凍結時点と一致する', () => {
    const state = fallingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.freezeForResult()
    const frozen = snapshot(state)

    for (let i = 0; i < 100; i++) pb.update(ticker(16))

    expect(state.fallingBlock?.row).toBe(3)
    expect(pb.getState()).toEqual(frozen)
  })

  it('TC-150-12: 凍結中は elapsedMs が既知の deltaMS を積んでも進まない', () => {
    const state = fallingState()
    state.elapsedMs = 1234
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.freezeForResult()

    for (let i = 0; i < 10; i++) pb.update(ticker(100))

    expect(state.elapsedMs).toBe(1234)
  })

  it('TC-150-13: 凍結中は移動・回転・ドロップ系の入力 API が全て no-op', () => {
    const state = freshState()
    // 回転が観測できるよう L 字ピースにする (単セルでは回転が元々 no-op)。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: 3,
      velocity: 0,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 2, dCol: 0, dRow: 1 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.freezeForResult()
    const frozen = snapshot(state)

    const inputs: [string, () => void][] = [
      ['tryMove(-1)', () => pb!.tryMove(-1)],
      ['tryMove(+1)', () => pb!.tryMove(1)],
      ["tryRotate('left')", () => pb!.tryRotate('left')],
      ["tryRotate('right')", () => pb!.tryRotate('right')],
      ['tryHardDrop()', () => pb!.tryHardDrop()],
      ['startFastFall()', () => pb!.startFastFall()],
      ['endFastFall()', () => pb!.endFastFall()],
    ]
    for (const [name, act] of inputs) {
      act()
      expect(pb.getState(), name).toEqual(frozen)
    }
    // 入力後に tick を回しても fast-fall 等の持ち越しで動き出さない。
    for (let i = 0; i < 10; i++) pb.update(ticker(16))
    expect(pb.getState()).toEqual(frozen)
  })

  it('TC-150-14: 凍結中は togglePause() が no-op で status は playing のまま', () => {
    const state = fallingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.freezeForResult()
    const frozen = snapshot(state)

    pb.togglePause()

    expect(state.status).toBe('playing')
    expect(pb.getState()).toEqual(frozen)
  })

  it('TC-150-15: 凍結は進行中の fast-fall を解除し、凍結後の endFastFall() も no-op', () => {
    const state = freshState()
    // アンカーが水面より上 (row < WATER_ENTRY_ROW) のブロックで長押し
    // fast-fall を効かせる。endFastFall の速度クランプが効く区間なので、
    // 凍結後に endFastFall が漏れると velocity の変化として観測できる。
    // Issue #174 以降、単セルでは水面より上で長押しを開始できないため、
    // 最下セル (-0.5) が着水済みの縦ドミノでこの局面を作る。
    state.fallingBlock = {
      value: 1,
      col: 2,
      row: -1.5,
      velocity: 0,
      cells: [
        { value: 1, dCol: 0, dRow: 0 },
        { value: 1, dCol: 0, dRow: 1 },
      ],
    }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.startFastFall()
    pb.update(ticker(16))
    // fast-fall が効いて速度下限 (FAST_FALL_VELOCITY) まで上がっている。
    expect(state.fallingBlock!.velocity).toBeGreaterThanOrEqual(
      FAST_FALL_VELOCITY
    )
    expect(state.fallingBlock!.row).toBeLessThan(-0.5)
    // 凍結しなければ endFastFall がこの速度を自由落下速度へ戻すはずの値
    // より速いこと (= no-op が観測可能であること) を前提として固定する。
    expect(state.fallingBlock!.velocity).toBeGreaterThan(
      freeFallVelocityAtRow(state.fallingBlock!.row)
    )

    pb.freezeForResult()
    const frozen = snapshot(state)

    pb.endFastFall()
    expect(pb.getState()).toEqual(frozen)

    // 凍結後は fast-fall 速度で落ち続けることもない (全く動かない)。
    for (let i = 0; i < 50; i++) pb.update(ticker(16))
    expect(pb.getState()).toEqual(frozen)
  })

  it('TC-150-16: 連鎖シーケンス進行中に凍結すると、継続のお邪魔 settle が走らず state が凍結時点と一致する', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // 着地しても消去が起きないブロック (連鎖シーケンス自体は起動し、
    // 継続でお邪魔 settle → 次スポーンへ進むはずの局面)。
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])

    pb.update(ticker(16)) // 着地 (#141 のロックディレイ開始)
    pb.update(ticker(LOCK_DELAY_MS)) // ディレイ満了 → 固定 → 連鎖シーケンス起動 (継続は非同期)
    expect(isChaining(pb)).toBe(true)
    expect(state.fallingBlock).toBeNull()

    // 継続 (マイクロタスク) が再開する前に凍結する。
    pb.freezeForResult()
    const frozen = snapshot(state)

    await wait(50)
    for (let i = 0; i < 10; i++) pb.update(ticker(16))

    // 保留お邪魔は盤面へ置かれず、キューに残ったまま。
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])
    expect(state.board.flat().filter(c => c !== null)).toEqual([1])
    // 次スポーンも水面判定も起きていない。
    expect(state.fallingBlock).toBeNull()
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(pb.getState()).toEqual(frozen)
  })

  it('TC-150-17: 凍結した継続は水面判定にも次スポーンにも進まない (はみ出しが残る局面)', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col0 を満杯にしてはみ出しを残す: 継続が走れば水面ルールで
    // gameover が確定する局面 (TD108-777-03 と同型)。
    for (let r = 0; r < 10; r++) state.board[r][0] = 2
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.garbageReceived(2)

    pb.update(ticker(16)) // 着地 (#141 のロックディレイ開始)
    pb.update(ticker(LOCK_DELAY_MS)) // ディレイ満了 → 固定 → 連鎖シーケンス起動
    expect(isChaining(pb)).toBe(true)
    pb.freezeForResult()

    await wait(50)
    for (let i = 0; i < 10; i++) pb.update(ticker(16))

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).toBeNull() // 次スポーンなし
    expect(pb.getPendingGarbageIn()).toEqual([1, 1]) // settle されていない
  })

  it('TC-150-17 (settle 中凍結): お邪魔 settle の最中に凍結しても、その後の水面判定・次スポーンへ進まない', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // 自分の着地では消去なし。保留お邪魔 (全て値 4) が settle で落ちると
    // col3 の 3+4 が消える = settle 内の連鎖が時間を持つ局面にし、
    // その最中へ凍結を差し込む。
    state.board[7][2] = 3
    state.board[9][2] = 7
    state.board[8][3] = 1 // col3 のお邪魔の受け台 (row7 に落ちる)
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0.5, // お邪魔の値は全て 4
      chainStepDelayMs: 250,
    })
    pb.initWithState(state)
    pb.garbageReceived(4)

    pb.update(ticker(16)) // 着地 (#141 のロックディレイ開始)
    pb.update(ticker(LOCK_DELAY_MS)) // ディレイ満了 → 固定 → 継続 → settle 開始 (お邪魔が盤面へ落ちる)

    // お邪魔が盤面へ配置される (settle 進行中) のを観測してから凍結する。
    const deadline = Date.now() + 5000
    while (state.board[7][3] !== 4) {
      if (Date.now() > deadline) throw new Error('settle が始まらなかった')
      await wait(5)
    }
    pb.freezeForResult()

    await wait(1200)
    for (let i = 0; i < 10; i++) pb.update(ticker(16))

    // settle 内の連鎖自体は完走してよいが、その先 (水面判定でのはみ出し
    // 確定 / 次スポーン) へは進まない。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).toBeNull()
  })

  it('TC-150-28: settle の複数イテレーション途中で凍結すると、未配置分は凍結後に再配置されない (Issue #150 レビュー M1)', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col0 を 6 で満杯にする: settle 1 回目では col0 宛のお邪魔は
    // 入り切らず未配置になる (TC-150-17 の settle 中凍結とは違い、
    // 初回で全量配置されない多イテレーション構成)。
    for (let r = 0; r < 10; r++) state.board[r][0] = 6
    // 自分の着地ブロック (col4 row9 の 2) 自体では消去は起きない。
    state.fallingBlock = { value: 2, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0, // お邪魔の値は全て 1
      chainStepDelayMs: 250,
    })
    pb.initWithState(state)
    pb.garbageReceived(5)

    pb.update(ticker(16)) // 着地 (#141 のロックディレイ開始)
    pb.update(ticker(LOCK_DELAY_MS)) // ディレイ満了 → 固定 → 継続 → settle 開始

    // settle 1 回目: col0 宛 (先頭) は未配置、他 4 個は row9/row8 へ
    // 配置される。その連鎖で最下段の 6+1 が消え、重力で col0 が
    // 1 セル沈んで row0 が空く (ここで空いた場所へ、凍結が無ければ
    // 2 回目のイテレーションが未配置の 1 を再配置してしまう)。
    // 重力適用直後〜連鎖解決完了までの窓で凍結を差し込む。
    const deadline = Date.now() + 5000
    while (!(state.board[0][0] === null && state.board[1][0] === 6)) {
      if (Date.now() > deadline) {
        throw new Error('settle 内の連鎖 (消去・重力) に到達しなかった')
      }
      await wait(5)
    }
    // 凍結の前提: 1 回目の配置は済み、未配置分が 1 個残っている。
    expect(state.board[9][2]).toBe(1)
    expect(pb.getPendingGarbageIn()).toEqual([1])

    pb.freezeForResult()
    const frozen = snapshot(state)

    await wait(1500)
    for (let i = 0; i < 10; i++) pb.update(ticker(16))

    // 凍結後に新たなお邪魔セルは 1 個も置かれず、盤面は凍結時点と
    // 一致する (進行中だった連鎖ステップの完走分は凍結時点までに
    // 反映済み)。未配置分は保留キューへ戻ったまま保持される。
    // Issue #360 の例外が 1 つだけある: 凍結時点で進行中だった settle
    // 連鎖は完走し、その消去 2 件 (最下段の 6+1) は連鎖完了時の継続で
    // clearsSinceSeven へ加算される (消えた事実は凍結後でも変わらない
    // ため、加算は仕様どおり正しい)。よって期待値は凍結スナップショット
    // に clearsSinceSeven: 2 を織り込んだものになる。
    expect(state.board[0][0]).toBeNull()
    expect(pb.getState()).toEqual({ ...frozen, clearsSinceSeven: 2 })
    expect(pb.getPendingGarbageIn()).toEqual([1])
    // 継続側の水面判定・次スポーンにも進まない。
    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).toBeNull()
  })

  it('TC-150-18: 凍結されても自盤面の 777 達成は確定し、通知は 1 回だけ、お邪魔 settle / スポーンは続かない', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = freshState()
    state.mode = 'timeAttack'
    // 1 段目 (3+4) の重力で縦 777 が揃い、2 段目でその 777 が消えて
    // 盤面の 7 が全て無くなる盤面 (Issue #148 のクリア条件)。ステップ
    // 間に実時間の遅延を持たせ、2 段目の消去の直後に凍結する。クリア
    // 確定は継続側の finishTimeAttackIfCleared が凍結チェックより先に
    // 行うため、凍結されても自盤面のクリアは確定する。
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 3
    state.board[8][3] = 4
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 100,
    })
    pb.initWithState(state)
    pb.garbageReceived(2)

    pb.update(ticker(16)) // 着地 (#141 のロックディレイ開始)
    pb.update(ticker(LOCK_DELAY_MS)) // ディレイ満了 → 固定 → 連鎖開始

    // 2 段目の消去でスコアが 200 (= 70 + 130) になるまで待つ。
    // スコアの変化が見えた時点で 2 段目の消去は起きており、ステップ
    // 解決中 (重力 / 次ステップ待ち) に凍結を差し込める。
    const deadline = Date.now() + 5000
    while (state.score < 200) {
      if (Date.now() > deadline) throw new Error('2 段目の消去に到達しなかった')
      await wait(5)
    }
    pb.freezeForResult()

    await wait(800)

    // 自盤面の達成は凍結より優先して確定する。
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    // 達成確定の先 (お邪魔 settle・次スポーン) へは進まない。
    expect(pb.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.fallingBlock).toBeNull()
  })

  it('TC-150-19: initWithState で凍結が解除され、新しい盤面は落下・経過時間・移動が効く', () => {
    const state = fallingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.freezeForResult()
    pb.update(ticker(100))
    expect(state.elapsedMs ?? 0).toBe(0)

    const fresh = fallingState()
    pb.initWithState(fresh)

    pb.update(ticker(100))
    expect(fresh.elapsedMs).toBe(100)
    const rowAfterTick = fresh.fallingBlock!.row
    expect(rowAfterTick).toBeGreaterThan(3)
    pb.tryMove(1)
    expect(fresh.fallingBlock!.col).toBe(3)
  })

  it('TC-150-33: 凍結中のお邪魔 API は保留量を変えず、consumePendingGarbage は 0 を返して排出しない', () => {
    const state = fallingState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    pb.garbageReceived(2)
    setPending(pb, 5)
    pb.freezeForResult()
    const frozen = snapshot(state)

    // 凍結後の到着分は保留キュー (と state) を変えない。
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1])
    expect(pb.getState()).toEqual(frozen)

    // 凍結中の消費は 0 を返し、保留量は凍結時点のまま保持される。
    expect(pb.consumePendingGarbage()).toBe(0)
    expect(getPending(pb)).toBe(5)
    expect(pb.getState()).toEqual(frozen)
  })
})

/**
 * 乱数源の分離 (Issue #147 テスト設計 TD147-16 / TD147-17)。
 *
 * - TD147-16: コンストラクタオプションの `spawnRng` (スポーン用) と
 *   `rng` (お邪魔用) は別系統として効き、互いに混線しない。
 * - TD147-17: どちらも無指定なら従来通り Math.random 駆動 (シングル不変)。
 *   既定値 `options.rng ?? Math.random` は構築時点で評価されるため、
 *   stub は構築前に差し替える。
 */
describe('PlayerBoard の乱数源分離 (Issue #147)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  async function waitFor(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error('waitFor: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  function isChaining(board: PlayerBoard): boolean {
    return (board as unknown as { isChaining: boolean }).isChaining
  }

  /** 現在の fallingBlock を着地させ、次のスポーンが完了するまで待つ。 */
  async function landAndWaitSpawn(
    board: PlayerBoard,
    state: GameState
  ): Promise<void> {
    const prev = state.fallingBlock
    board.update(ticker(16))
    // Issue #141 のロックディレイを満了させて固定 → 連鎖 → スポーンへ進める。
    board.update(ticker(LOCK_DELAY_MS))
    await waitFor(
      () =>
        state.fallingBlock !== null &&
        state.fallingBlock !== prev &&
        !isChaining(board)
    )
  }

  it('TD147-16(i): spawnRng と rng は別系統として効き、互いに混線しない', async () => {
    // spawnRng = 0 → 補充ピースは single(7) (形抽選 0 < 0.5、値抽選 0 < 0.02 で 7)。
    // rng = 0.99 → お邪魔値は floor(0.99*6)+1 = 6。
    pb = new PlayerBoard({}, null, {
      rng: () => 0.99,
      spawnRng: () => 0,
      chainStepDelayMs: 0,
    })
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb.initWithState(state)

    pb.garbageReceived(2)
    expect(pb.getPendingGarbageIn()).toEqual([6, 6])

    await landAndWaitSpawn(pb, state)
    // スポーンはキューの先頭 (single(1))、末尾の補充は spawnRng 由来の
    // single(7)。お邪魔側の 0.99 が混線していれば値は 6 系になる。
    expect(state.fallingBlock!.value).toBe(1)
    expect(state.nextBlocks).toEqual([singleCellPiece(2), singleCellPiece(7)])
  })

  it('TD147-17: rng / spawnRng 無指定では従来通り Math.random 駆動になる', async () => {
    // 既定値は構築時点で評価されるため、構築前に stub する。
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    pb = new PlayerBoard({}, null, { chainStepDelayMs: 0 })
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb.initWithState(state)

    // お邪魔: 0.5 → floor(0.5*6)+1 = 4 (従来の S7 テストと同じ写像)。
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([4, 4, 4])

    await landAndWaitSpawn(pb, state)
    // スポーン補充も stub 由来: generatePiece(0.5) は domino(3,3)
    // (形抽選 0.5 は domino、値抽選 0.5 は 3)。
    expect(state.fallingBlock!.value).toBe(1)
    expect(state.nextBlocks).toEqual([
      singleCellPiece(2),
      {
        shape: 'domino',
        cells: [
          { value: 3, dCol: 0, dRow: 0 },
          { value: 3, dCol: 1, dRow: 0 },
        ],
      },
    ])
  })
})

/**
 * ピース崩壊の残り観点 (Issue #143 テスト設計パス)。
 *
 * DS143-01 / 02 (架かりドミノの消去成立 / 不成立) と HD-M1 (L の
 * 自然着地・ハードドロップ一致) で固定済みの観点は再掲しない。
 * ここでは完全支持ドミノ、架かりドミノでの経路一致とスポーン順序、
 * 水面ルールの settle 後判定、保留お邪魔との非干渉、消去なし settle の
 * 簿記 (chainCount / score / お邪魔送信量 / スポーン回数) を固定する。
 */
describe('PlayerBoard のピース崩壊 (Issue #143 追加観点)', () => {
  let pb: PlayerBoard | null = null
  let pb2: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    if (pb2 && !pb2.destroyed) pb2.destroy()
    pb = null
    pb2 = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await wait(5)
    }
  }

  function boardWith(
    state: GameState,
    callbacks: {
      onGameOver?: () => void
      onChain?: (clearedCount: number, chainLevel: number) => void
    } = {}
  ): PlayerBoard {
    const board = new PlayerBoard(callbacks, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    board.initWithState(state)
    pb = board
    return board
  }

  it('DS143-03 (観点 3b): 段差のあるスタックに完全支持されたドミノは動かず、消去なしで次スポーンが通常通り来る', async () => {
    const state = freshState()
    // col1 は top row 5、col2 は top row 6 の段差スタック。
    for (let r = 5; r < 10; r++) state.board[r][1] = 6
    for (let r = 6; r < 10; r++) state.board[r][2] = 6
    // 段差に沿った形のドミノ: 着地行 4 で (4,1) は col1 の支持に、
    // (5,2) は col2 の支持に、それぞれ直接接地する。
    state.fallingBlock = {
      value: 2,
      col: 1,
      row: 0,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state)
    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    // 両セルともロック位置のまま (settle で動いていない)。
    expect(state.board[4][1]).toBe(2)
    expect(state.board[5][2]).toBe(3)
    expect(state.score).toBe(0)
    expect(state.chainCount).toBe(0)
    expect(state.status).toBe('playing')
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })

  it('DS143-04 (観点 7f): 架かりドミノは自然着地とハードドロップで最終盤面・スコア・連鎖数が一致し、スポーンは settle + 判定の後でのみ来る', async () => {
    const onLand = vi.spyOn(BoardEffects.prototype, 'onLand')

    // col2 のスタック (rows 6-9 = 6) に架かる横ドミノ。6 は (5,2) に
    // 接地し、4 は空の col3 の上 (5,3) に浮いてロックされる。
    // 4 は (9,3) へ落ちて (9,4) の 3 と 4+3=7 で消える。
    function fixture(): GameState {
      const state = freshState()
      for (let r = 6; r < 10; r++) state.board[r][2] = 6
      state.board[9][4] = 3
      state.fallingBlock = {
        value: 6,
        col: 2,
        row: 5.5,
        velocity: 5,
        cells: [
          { value: 6, dCol: 0, dRow: 0 },
          { value: 4, dCol: 1, dRow: 0 },
        ],
      }
      return state
    }

    // 自然着地。
    const naturalState = fixture()
    const naturalOnChain = vi.fn()
    const natural = boardWith(naturalState, { onChain: naturalOnChain })
    // Issue #141 のロックディレイ (500ms) を消化してロックさせる。
    for (let i = 0; i < 100 && naturalState.fallingBlock !== null; i++) {
      natural.update(ticker(16))
    }
    // ロック直後の同期時点: スポーンはまだ無く、判定もまだ始まらない
    // (4 は接地位置 (9,3) に到達していない)。
    expect(naturalState.fallingBlock).toBeNull()
    expect(naturalState.score).toBe(0)
    expect(naturalState.board[9][3]).toBeNull()
    await waitForCondition(() => naturalState.fallingBlock !== null)
    const naturalLandCalls = onLand.mock.calls.length

    // ハードドロップ。
    const dropState = fixture()
    const dropOnChain = vi.fn()
    pb2 = new PlayerBoard({ onChain: dropOnChain }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb2.initWithState(dropState)
    pb2.tryHardDrop()
    expect(dropState.fallingBlock).toBeNull()
    expect(dropState.score).toBe(0)
    expect(dropState.board[9][3]).toBeNull()
    await waitForCondition(() => dropState.fallingBlock !== null)

    // 両経路で最終状態が一致する。
    expect(dropState.board).toEqual(naturalState.board)
    expect(dropState.score).toBe(naturalState.score)
    expect(dropState.score).toBe(80) // Issue #166: 2 個グループの基本点 = 2²×20。
    expect(dropState.chainCount).toBe(naturalState.chainCount)
    expect(dropState.chainCount).toBe(1)
    // 消去ステップの通知と着地演出は両経路ともちょうど 1 回ずつ。
    expect(naturalOnChain).toHaveBeenCalledTimes(1)
    expect(dropOnChain).toHaveBeenCalledTimes(1)
    expect(naturalLandCalls).toBe(1)
    expect(onLand.mock.calls.length).toBe(2)
    // 接地していた 6 は残り、落ちた 4 と相手の 3 は消えている。
    expect(naturalState.board[5][2]).toBe(6)
    expect(naturalState.board[9][3]).toBeNull()
    expect(naturalState.board[9][4]).toBeNull()
  })

  it('DS143-05 (観点 6d-i): はみ出しセルが settle で盤内へ沈めば水面ルールは発動せず、プレイが続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col1 は row 1 から満杯気味 (top row 1)。col0 は空。
    for (let r = 1; r < 10; r++) state.board[r][1] = 6
    // 着地行は col1 基準の -1: (0,-1) と (0,0) の縦 2 セルと、(0,1) の足。
    // ロック直後は (0,0)=3 と (0,1)=4 で横 3+4=7 が見えるが判定は
    // settle 後であり、縦 2 セルが col0 の床へ落ちるため消去にも
    // 水面ルールにもならない。
    state.fallingBlock = {
      value: 2,
      col: 0,
      row: -1,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state, { onGameOver })
    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.status).toBe('playing')
    // はみ出しは解消し、縦 2 セルは col0 の床に順序を保って接地した。
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[8][0]).toBe(2)
    expect(state.board[9][0]).toBe(3)
    // 足セルは col1 の支持の上に接地したまま。
    expect(state.board[0][1]).toBe(4)
    expect(state.score).toBe(0)
  })

  it('DS143-06 (観点 6d-ii): settle 後もはみ出しが残れば gameover がちょうど 1 回だけ確定する', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col1 は完全な満杯列。col0 は空。
    for (let r = 0; r < 10; r++) state.board[r][1] = 6
    // 着地行は col1 基準の -2: col0 の縦 2 セルは settle で盤内へ
    // 沈むが、col1 の足セルは満杯列の上のはみ出しとして残る。
    state.fallingBlock = {
      value: 2,
      col: 0,
      row: -2,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const board = boardWith(state, { onGameOver })
    board.tryHardDrop()
    await waitForCondition(() => state.status === 'gameover')

    expect(onGameOver).toHaveBeenCalledTimes(1)
    // settle 自体は完走している (col0 の 2 セルは床に接地)。
    expect(state.board[8][0]).toBe(2)
    expect(state.board[9][0]).toBe(3)
    // 残ったはみ出しだけが gameover の根拠として保持される。
    expect(state.overflowCells).toEqual([{ value: 4, col: 1, row: -1 }])
    expect(state.fallingBlock).toBeNull()
    // 確定後の update でも gameover は再発火しない。
    board.update(ticker(16))
    board.update(ticker(16))
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('DS143-07 (観点 6c): 保留お邪魔は支持にならず settle もされず、ターン境界で初めて盤面へ落ちる', async () => {
    const state = freshState()
    for (let r = 5; r < 10; r++) state.board[r][2] = 4
    state.board[9][3] = 6
    // 横ドミノ (2, 4): 2 は (4,2) に接地し、4 は col3 の上 (4,3) に
    // 浮いてロックされ、(8,3) へ落ちる。
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 0,
      velocity: 5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const board = boardWith(state)
    board.garbageReceived(2)
    // rng = () => 0 で値は 1。保留中は盤面に現れない。
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
    expect(state.board[9][0]).toBeNull()

    board.tryHardDrop()
    // ロック + settle 開始の同期時点でも、お邪魔は盤面に落ちていない。
    expect(board.getPendingGarbageIn()).toHaveLength(2)
    expect(state.board[9][0]).toBeNull()

    await waitForCondition(() => state.fallingBlock !== null)
    // ターン境界で初めて各列の最下段へ落ち、キューは空になる。
    expect(state.board[9][0]).toBe(1)
    expect(state.board[9][1]).toBe(1)
    expect(board.getPendingGarbageIn()).toHaveLength(0)
    // 4 は保留お邪魔を支持として扱わず、col3 のスタック上へ接地した。
    expect(state.board[8][3]).toBe(4)
    expect(state.board[4][2]).toBe(2)
    expect(state.status).toBe('playing')
  })

  it('DS143-08 (観点 7j): 消去なし settle の簿記 — chainCount は 0 に戻り、score と送信量は不変で、次スポーンはちょうど 1 回', async () => {
    const state = freshState()
    for (let r = 5; r < 10; r++) state.board[r][2] = 6
    state.board[9][3] = 6
    // 前ターンの残値を持たせ、連鎖解決でリセットされることを見る。
    state.chainCount = 3
    state.score = 100
    // DS143-02 と同じ「接地後に崩れる」ドミノ (消去なし)。
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: 0,
      velocity: 5,
      cells: [
        { value: 3, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const headPiece = state.nextBlocks[0]
    const secondPiece = state.nextBlocks[1]
    const onChain = vi.fn()
    const board = boardWith(state, { onChain })
    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    expect(onChain).not.toHaveBeenCalled()
    expect(state.chainCount).toBe(0)
    expect(state.score).toBe(100)
    expect(getPending(board)).toBe(0)
    // スポーンはちょうど 1 回: キューの先頭ピースが落ちてきて、
    // キューは 1 つだけ進んでいる。
    expect(state.fallingBlock?.cells).toEqual(headPiece.cells)
    expect(state.nextBlocks[0]).toBe(secondPiece)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(state.status).toBe('playing')
  })
})

/**
 * PlayerBoard.tryRotate の終端状態ガード (Issue #142)。
 *
 * PB-R1a (ポーズ) / PB-R1b (連鎖中) と同じ入力封じが、終端状態
 * (gameover / cleared) と未初期化 (state === null) でも効くことを固定する。
 */
describe('PlayerBoard の tryRotate 終端ガード (Issue #142)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function fallingLState(): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 3,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    return state
  }

  it('PB-R2: gameover / cleared の tryRotate は両方向とも state を変えない', () => {
    for (const status of ['gameover', 'cleared'] as const) {
      const state = fallingLState()
      pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
      pb.initWithState(state)
      state.status = status
      const before = JSON.stringify(state)
      pb.tryRotate('right')
      pb.tryRotate('left')
      expect(JSON.stringify(state)).toBe(before)
      pb.destroy()
      pb = null
    }
  })

  it('PB-R3: state 未初期化 (null) の tryRotate は両方向とも throw せず no-op', () => {
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    expect(pb.getState()).toBeNull()
    expect(() => pb!.tryRotate('right')).not.toThrow()
    expect(() => pb!.tryRotate('left')).not.toThrow()
    expect(pb.getState()).toBeNull()
  })
})

/**
 * Issue #166 の追加観点 (テスト設計 §6, §9, §10)。
 *
 * - §6: お邪魔由来ブロックを含むグループも通常ブロックだけのグループと
 *   同じスコアになる (由来で区別しない)。
 * - §9: お邪魔送信量は「手の合計スコア」で決まり、手をまたいで合算
 *   (プーリング) されない。消去なしの手でも onMoveComplete は 1 回。
 * - §10: state 差し替えで中断された手はフラッシュされず、例外で中断
 *   された手も送られない。タイムアタックの初期連鎖で全ての 7 が
 *   消えた場合は (Issue #148 のクリア判定)、保留お邪魔の settle を
 *   待たず初期連鎖分だけが終了通知より前にフラッシュされる。
 */
describe('PlayerBoard の Issue #166 追加観点 (§6, §9, §10)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await wait(5)
    }
  }

  function seedPendingGarbageIn(
    board: PlayerBoard,
    values: BlockValue[]
  ): void {
    ;(board as unknown as { pendingGarbageIn: BlockValue[] }).pendingGarbageIn =
      [...values]
  }

  it('SC166-40 (§6): お邪魔由来ブロックを含む 3 個グループも、通常ブロックだけの双子盤面と同じ 180 点になる', async () => {
    // 双子 A: お邪魔由来の 2 が settle で (9,0) に落ち、通常の 3, 2 と
    // [2,3,2] の 3 個グループを作る。
    const stateA = freshState()
    stateA.board[9][1] = 3
    stateA.board[9][2] = 2
    stateA.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    const boardA = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb = boardA
    boardA.initWithState(stateA)
    seedPendingGarbageIn(boardA, [2])
    boardA.tryHardDrop()
    await waitForCondition(() => stateA.fallingBlock !== null)
    expect(stateA.score).toBe(180)
    boardA.destroy()
    pb = null

    // 双子 B: 最初から通常ブロックで [2,3,2] が揃っている盤面。
    const stateB = freshState()
    stateB.board[9][0] = 2
    stateB.board[9][1] = 3
    stateB.board[9][2] = 2
    stateB.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    const boardB = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb = boardB
    boardB.initWithState(stateB)
    boardB.tryHardDrop()
    await waitForCondition(() => stateB.fallingBlock !== null)
    expect(stateB.score).toBe(180)
    // お邪魔由来かどうかでスコアは変わらない。
    expect(stateA.score).toBe(stateB.score)
  })

  /** 240 点の手 (互いに素な 3+4 ペア ×2 の同時消し) を state に仕込む。 */
  function setupTwoPairMove(state: GameState): void {
    state.board = createEmptyBoard()
    state.board[9][0] = 3
    state.board[9][1] = 4
    state.board[9][3] = 3
    state.board[9][4] = 4
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
  }

  /** 180 点の手 (最下段 [1,2,4] の 3 個グループ) を state に仕込む。 */
  function setupThreeGroupMove(state: GameState): void {
    state.board = createEmptyBoard()
    state.board[9][0] = 1
    state.board[9][1] = 2
    state.board[9][2] = 4
    state.fallingBlock = { value: 6, col: 4, row: 8.99, velocity: 5 }
  }

  it('SC166-41 (§9): 手をまたいだプーリングは無い — 180 点の手 ×2 ではどちらも 0、240 点の手 ×2 では各手 1 個ずつ確定する', async () => {
    let moveCompleteCount = 0
    const board = new PlayerBoard(
      {
        onMoveComplete: () => {
          moveCompleteCount++
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb = board
    const state = freshState()
    setupThreeGroupMove(state)
    board.initWithState(state)

    // 手 A: 180 点 → しきい値 200 未満で 0 個。
    board.tryHardDrop()
    await waitForCondition(() => moveCompleteCount === 1)
    expect(state.score).toBe(180)
    expect(getPending(board)).toBe(0)

    // 手 B: 再び 180 点 → 合算すれば 360 点で 1 個になるところ、
    // 手ごとに判定するため、やはり 0 個 (プーリングなし)。
    setupThreeGroupMove(state)
    board.tryHardDrop()
    await waitForCondition(() => moveCompleteCount === 2)
    expect(state.score).toBe(360)
    expect(getPending(board)).toBe(0)

    // 手 C / D: 240 点の手は各手で 1 個ずつ確定し、保留は 1 → 2 と積もる。
    setupTwoPairMove(state)
    board.tryHardDrop()
    await waitForCondition(() => moveCompleteCount === 3)
    expect(getPending(board)).toBe(1)
    setupTwoPairMove(state)
    board.tryHardDrop()
    await waitForCondition(() => moveCompleteCount === 4)
    expect(getPending(board)).toBe(2)
    expect(board.consumePendingGarbage()).toBe(2)
  })

  it('SC166-42 (§9): 消去なしの手 (ロックのみ) でも onMoveComplete はちょうど 1 回発火し、送信量は 0', async () => {
    const onMoveComplete = vi.fn()
    const board = new PlayerBoard({ onMoveComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb = board
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    board.initWithState(state)

    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    expect(state.score).toBe(0)
    expect(onMoveComplete).toHaveBeenCalledTimes(1)
    expect(board.consumePendingGarbage()).toBe(0)
  })

  it('SC166-43 (§10): 連鎖の途中で state を差し替えると旧手はフラッシュされず、新 state の最初の手は自分のスコア分だけを送る', async () => {
    const onMoveComplete = vi.fn()
    const board = new PlayerBoard({ onMoveComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 100,
    })
    pb = board
    // 旧 state: 777 (600 点) の手を開始する (ステップ間 delay 100ms)。
    const oldState = freshState()
    oldState.board[7][2] = 7
    oldState.board[8][2] = 7
    oldState.board[9][2] = 7
    oldState.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    board.initWithState(oldState)
    board.tryHardDrop()

    // 連鎖が完了する前に別 state へ差し替える。
    const newState = freshState()
    board.initWithState(newState)
    await wait(600) // 旧連鎖の継続が全て流れ切るまで。

    // 旧手 (600 点) のフラッシュは起きず、お邪魔はどこにも無い。
    expect(onMoveComplete).not.toHaveBeenCalled()
    expect(board.consumePendingGarbage()).toBe(0)
    expect(board.getPendingGarbageIn()).toHaveLength(0)
    expect(newState.score).toBe(0)

    // 新 state の最初の手 (240 点) は、その手の分だけをフラッシュする
    // (旧手の 600 点が混ざれば 840 点 → 1 個のままではあるが、
    // onMoveComplete の回数と確定量の内訳で切り分ける)。
    setupTwoPairMove(newState)
    board.tryHardDrop()
    await waitForCondition(() => onMoveComplete.mock.calls.length === 1)
    expect(newState.score).toBe(240)
    expect(getPending(board)).toBe(1)
    expect(board.consumePendingGarbage()).toBe(1)
  })

  it('SC166-44 (§10): onChain コールバックが例外を投げると手は破棄され、onMoveComplete は発火せず連鎖フラグも残らない', async () => {
    const onMoveComplete = vi.fn()
    const board = new PlayerBoard(
      {
        onChain: () => {
          throw new Error('boom')
        },
        onMoveComplete,
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb = board
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    board.initWithState(state)

    board.tryHardDrop()
    await wait(50)

    expect(onMoveComplete).not.toHaveBeenCalled()
    expect(board.consumePendingGarbage()).toBe(0)
    expect((board as unknown as { isChaining: boolean }).isChaining).toBe(false)
  })

  it('SC166-45 (§10): タイムアタックの初期連鎖で全ての 7 が消えると (777 が盤面の全 7)、保留お邪魔の settle を待たず初期連鎖分だけが終了通知より前にフラッシュされる', async () => {
    const order: string[] = []
    const board = new PlayerBoard(
      {
        onMoveComplete: () => {
          order.push('onMoveComplete')
        },
        onTimeAttackComplete: () => {
          order.push('onTimeAttackComplete')
        },
      },
      null,
      { rng: () => 0.5, chainStepDelayMs: 0 }
    )
    pb = board
    const state = freshState()
    state.mode = 'timeAttack'
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    board.initWithState(state)
    // 保留お邪魔が待っているが、全 7 消去のクリアで settle は走らない。
    board.garbageReceived(2)
    expect(board.getPendingGarbageIn()).toHaveLength(2)

    board.tryHardDrop()
    await waitForCondition(() => state.status === 'cleared')

    // フラッシュ (初期連鎖 600 点 → 1 個) が終了通知より前。
    expect(order).toEqual(['onMoveComplete', 'onTimeAttackComplete'])
    expect(board.consumePendingGarbage()).toBe(1)
    // settle は走っていない: 保留お邪魔はキューのまま、盤面に落ちた
    // お邪魔セルも無い (残っているのは着地した 1 だけ)。
    expect(board.getPendingGarbageIn()).toHaveLength(2)
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(1)
    expect(state.board[9][4]).toBe(1)
  })
})

/**
 * Issue #145: PlayerBoard 側の空中回転 (PB-A5/PB-A6) と保留お邪魔の
 * モデル同期 (PB-GS*)。
 *
 * - PB-A5/A6: PlayerBoard が `airPhaseRemainingMs > 0` を inAirPhase として
 *   純粋関数へ渡すこと (タイマー満了後は落下フェーズ扱い)。
 * - PB-GS*: garbageReceived / settle / initWithState の各タイミングで
 *   `state.pendingGarbage` (回転検証のモデル側参照元) が運用キューと
 *   一致すること。空のときはプロパティ自体が無い (RISK-3)。
 *   レンダラ側コピーの一致は update() 1 ティック後に見る (RISK-2)。
 */
describe('PlayerBoard の Issue #145 空中回転と保留お邪魔同期', () => {
  const boards: PlayerBoard[] = []

  afterEach(() => {
    while (boards.length > 0) {
      const b = boards.pop()!
      if (!b.destroyed) b.destroy()
    }
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  function makeBoard(
    state: GameState,
    opts: {
      rng?: () => number
      callbacks?: { onChain?: (cleared: number, level: number) => void }
    } = {}
  ): PlayerBoard {
    const board = new PlayerBoard(opts.callbacks ?? {}, null, {
      rng: opts.rng ?? (() => 0),
      chainStepDelayMs: 0,
    })
    boards.push(board)
    board.initWithState(state)
    return board
  }

  function airMs(board: PlayerBoard): number {
    return (board as unknown as { airPhaseRemainingMs: number })
      .airPhaseRemainingMs
  }
  function zeroAirTimer(board: PlayerBoard): void {
    ;(board as unknown as { airPhaseRemainingMs: number }).airPhaseRemainingMs =
      0
  }
  function rendererGarbage(board: PlayerBoard): readonly BlockValue[] {
    const renderer = (board as unknown as { renderer: BoardRenderer | null })
      .renderer
    if (!renderer) throw new Error('renderer が初期化されていない')
    return renderer.pendingGarbageValues
  }

  /** 落下フェーズの横ドミノ @ (0,−2) を持つ state。 */
  function dominoState(): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 0,
      row: -2,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 0 },
      ],
    }
    return state
  }

  /** 空中フェーズの横 straight @ (2, SPAWN_ROW) を持つ state。 */
  function straightAirState(): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 0 },
        { value: 4, dCol: 2, dRow: 0 },
      ],
    }
    return state
  }

  it('PB-A5: 空中フェーズの straight は tryRotate(right) がバイト同一で棄却されタイマーも不変、tryRotate(left) は成功する', () => {
    const state = straightAirState()
    const board = makeBoard(state)
    expect(airMs(board)).toBe(AIR_PHASE_MS)
    const before = JSON.stringify(state)
    board.tryRotate('right') // CW は沈水で棄却 (PB-R1d の straight 版)。
    expect(JSON.stringify(state)).toBe(before)
    expect(airMs(board)).toBe(AIR_PHASE_MS)

    board.tryRotate('left') // CCW は成功する。
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: -1 },
      { value: 4, dCol: 0, dRow: -2 },
    ])
    expect(state.fallingBlock?.col).toBe(2)
    expect(airMs(board)).toBe(AIR_PHASE_MS)
  })

  it('PB-A6: 空中タイマー満了後の straight は tryRotate(right) が成功する (PlayerBoard は inAirPhase:false を渡す)', () => {
    const state = straightAirState()
    const board = makeBoard(state)
    board.update(ticker(AIR_PHASE_MS)) // 満了フレームは空中として消費。
    expect(airMs(board)).toBe(0)
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)

    board.tryRotate('right')
    expect(state.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 0, dRow: 2 },
    ])
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('PB-GS1: garbageReceived 直後 (update 前) に state.pendingGarbage が同期され、ドミノの回転が棄却される。対照盤面では成功する', () => {
    const state = dominoState()
    const board = makeBoard(state)
    zeroAirTimer(board) // 落下フェーズとして固定する。
    board.garbageReceived(2) // rng=0 → [1, 1]。
    // RISK-3: スナップショットは最後の同期トリガ (garbageReceived) の後に取る。
    expect(state.pendingGarbage).toEqual([1, 1])
    const before = JSON.stringify(state)
    board.tryRotate('right')
    expect(JSON.stringify(state)).toBe(before)

    const controlState = dominoState()
    const control = makeBoard(controlState)
    zeroAirTimer(control)
    control.tryRotate('right')
    expect(controlState.fallingBlock?.col).toBe(0)
    expect(controlState.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ])
    expect('pendingGarbage' in controlState).toBe(false)
  })

  it('PB-GS2: garbageReceived(0) / (−3) と gameover 盤面への garbageReceived(2) では pendingGarbage プロパティは付かない', () => {
    const state = freshState()
    const board = makeBoard(state)
    board.garbageReceived(0)
    board.garbageReceived(-3)
    expect('pendingGarbage' in state).toBe(false)
    expect(board.getPendingGarbageIn()).toEqual([])

    const overState = freshState()
    overState.status = 'gameover'
    const overBoard = makeBoard(overState)
    overBoard.garbageReceived(2)
    expect('pendingGarbage' in overState).toBe(false)
    expect(overBoard.getPendingGarbageIn()).toEqual([])
  })

  it('PB-GS3: garbageReceived(2) の後に (3) を受けると state.pendingGarbage は [batch1…, batch2…] の長さ 5 になる', () => {
    // rng 列 → 値: 0→1, 0.2→2, 0.4→3, 0.6→4, 0.8→5。
    const seq = [0, 0.2, 0.4, 0.6, 0.8]
    let i = 0
    const rng = (): number => seq[Math.min(i++, seq.length - 1)]
    const state = freshState()
    const board = makeBoard(state, { rng })
    board.garbageReceived(2)
    expect(state.pendingGarbage).toEqual([1, 2])
    board.garbageReceived(3)
    expect(state.pendingGarbage).toEqual([1, 2, 3, 4, 5])
    expect(board.getPendingGarbageIn()).toEqual([1, 2, 3, 4, 5])
  })

  it('PB-GS4a: ターン境界 settle で全て配置されると pendingGarbage プロパティが消える', async () => {
    const state = freshState()
    state.board[8][0] = 6
    state.board[9][0] = 6
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: -3,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 6, dCol: 1, dRow: 1 },
      ],
    }
    const seq = [0.2, 0.4]
    let i = 0
    const rng = (): number => seq[Math.min(i++, seq.length - 1)]
    const board = makeBoard(state, { rng })
    board.garbageReceived(2)
    expect(state.pendingGarbage).toEqual([2, 3])

    board.tryHardDrop()
    await waitForCondition(() => state.fallingBlock !== null)

    expect(board.getPendingGarbageIn()).toEqual([])
    expect('pendingGarbage' in state).toBe(false)
    expect(state.board[7][0]).toBe(2)
    expect(state.board[9][1]).toBe(3)
    expect(state.status).toBe('playing')
  })

  it('PB-GS4b: 部分配置の settle では state.pendingGarbage は「未配置の残分 → settle 中の新規到着分」の順になる', async () => {
    const state = freshState()
    // col0 / col1 は満杯 (6 で統一、合計 7 の消去は作らない)。
    for (let r = 0; r < state.rows; r++) {
      state.board[r][0] = 6
      state.board[r][1] = 6
    }
    // col2 は最下段に 3。配置されたお邪魔 4 がその上に乗り 3+4=7 で消え、
    // その消去の onChain (settle 中) で新規お邪魔が 1 個到着する。
    state.board[9][2] = 3
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    // rng 列 → 値: 1, 1, 4 (初期 3 個)、到着分は 0.2 → 2。
    const seq = [0, 0, 0.5, 0.2]
    let i = 0
    const rng = (): number => seq[Math.min(i++, seq.length - 1)]
    let arrived = false
    const board = makeBoard(state, {
      rng,
      callbacks: {
        onChain: () => {
          // 初期ピースの連鎖は消去なしのため、ここに来るのは settle 中の
          // お邪魔消去のステップだけ。到着はスナップショット後になる。
          if (arrived) return
          arrived = true
          boardRef.garbageReceived(1)
        },
      },
    })
    const boardRef = board
    board.garbageReceived(3)
    expect(state.pendingGarbage).toEqual([1, 1, 4])

    // Issue #141 のロックディレイ (500ms) が入ったため、着地しただけでは
    // 固定されない。ディレイ満了まで update を回して固定 → 連鎖 →
    // ターン境界 settle へ進める (本テストの前提は settle の順序のみ)。
    for (let i = 0; i < 40; i++) board.update(ticker(16))
    await waitForCondition(() => arrived && state.status === 'gameover')

    // 未配置の残分 [1, 1] (col0/col1 満杯) の後ろに、settle 中の到着分 [2]。
    expect(state.pendingGarbage).toEqual([1, 1, 2])
    expect(board.getPendingGarbageIn()).toEqual([1, 1, 2])
    // 未配置が残るため水面ルールで gameover (次スポーンなし)。
    expect(state.fallingBlock).toBeNull()
  })

  it('PB-GS5: initWithState の pendingGarbage=[2,2,2] だけで回転が棄却され、update 1 ティック後もフィールドは保持される', () => {
    const state = dominoState()
    state.pendingGarbage = [2, 2, 2]
    const board = makeBoard(state)
    zeroAirTimer(board)
    // RISK-2: モデルフィールドは init 直後に即 assert する。
    expect(state.pendingGarbage).toEqual([2, 2, 2])
    const before = JSON.stringify(state)
    board.tryRotate('right') // (0..2,−1) と重なる回転は garbageReceived 無しでも棄却。
    expect(JSON.stringify(state)).toBe(before)

    board.update(ticker(16))
    expect(state.pendingGarbage).toEqual([2, 2, 2])
  })

  it('PB-GS6: お邪魔を受けた盤面を pendingGarbage 無しの state で再初期化するとフィールドが消え、塞がれていた回転が成功する', () => {
    const state = dominoState()
    const board = makeBoard(state)
    zeroAirTimer(board)
    board.garbageReceived(2)
    expect(state.pendingGarbage).toEqual([1, 1])

    const next = dominoState()
    board.initWithState(next)
    zeroAirTimer(board)
    expect('pendingGarbage' in next).toBe(false)
    expect(board.getPendingGarbageIn()).toEqual([])
    board.tryRotate('right')
    expect(next.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ])
  })

  it('PB-GS7: garbageReceived(2) の後に素の update を繰り返してもフィールドは複製されず不変', () => {
    const state = freshState() // fallingBlock 無し: settle は走らない。
    const board = makeBoard(state)
    board.garbageReceived(2)
    expect(state.pendingGarbage).toEqual([1, 1])
    for (let k = 0; k < 5; k++) board.update(ticker(16))
    expect(state.pendingGarbage).toEqual([1, 1])
    expect(board.getPendingGarbageIn()).toEqual([1, 1])
  })

  it('PB-GS8: レンダラ側コピーは受け取り後・settle 後のいずれも update 1 ティック後にモデルと一致する', async () => {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: SPAWN_ROW, velocity: 0 }
    const board = makeBoard(state)
    board.garbageReceived(2)
    // モデルは即時、レンダラ parity は 1 ティック後に見る (RISK-2)。
    expect(state.pendingGarbage).toEqual([1, 1])
    board.update(ticker(16))
    expect(rendererGarbage(board)).toEqual([1, 1])

    board.tryHardDrop() // 着地 → 連鎖 → settle で 2 個とも配置される。
    await waitForCondition(() => state.fallingBlock !== null)
    expect('pendingGarbage' in state).toBe(false)
    board.update(ticker(16))
    expect(rendererGarbage(board)).toEqual([])
  })
})

/**
 * お邪魔由来マークの実経路 (Issue #159、観点 G159-C03/C04/E02/E03/E04)。
 *
 * garbage.test.ts の純粋関数テストとは別に、ここでは PlayerBoard の
 * 公開経路 (garbageReceived → ターン境界の settle → dropPendingGarbage)
 * を実際に駆動し、マークが「盤面へ入ったお邪魔」にだけ付き、プレイヤー
 * 自身のピース・相手盤面・再初期化後の盤面へは漏れないことを固定する。
 * 駆動の流儀は QA83-G 系 (chainStepDelayMs: 0 + waitForCondition) と同じ。
 */
describe('PlayerBoard のお邪魔由来マーク実経路 (Issue #159)', () => {
  let pb: PlayerBoard | null = null
  let pb2: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    if (pb2 && !pb2.destroyed) pb2.destroy()
    pb = null
    pb2 = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  async function waitForCondition(cond: () => boolean): Promise<void> {
    const deadline = Date.now() + 5000
    while (!cond()) {
      if (Date.now() > deadline) {
        throw new Error('waitForCondition: 条件が満たされなかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  /** rng を順に返すスタブ。尽きたら最後の値を繰り返す。 */
  function rngSeq(seq: number[]): () => number {
    let i = 0
    return () => seq[Math.min(i++, seq.length - 1)]
  }

  function boardWith(
    state: GameState,
    options: { rng?: () => number } = {}
  ): PlayerBoard {
    const board = new PlayerBoard({}, null, {
      rng: options.rng ?? (() => 0),
      chainStepDelayMs: 0,
    })
    board.initWithState(state)
    pb = board
    return board
  }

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

  it('G159-C03: garbageReceived → ターン境界 settle の実経路で、着地したお邪魔だけが列巡回順の値でマークされる', async () => {
    const state = freshState()
    // 既存のプレイヤーセル (マークされてはならない)。
    state.board[9][3] = 6
    state.fallingBlock = { value: 5, col: 4, row: 8.99, velocity: 5 }
    const initialFalling = state.fallingBlock
    // rng: 0→1, 0.34→3, 0.67→5。保留 [1, 3, 5]。
    const board = boardWith(state, { rng: rngSeq([0, 0.34, 0.67]) })
    board.garbageReceived(3)
    expect(board.getPendingGarbageIn()).toEqual([1, 3, 5])
    // 受け取り時点では盤面に現れず、マークもまだ無い。
    expect(state.garbageCells).toBeUndefined()

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null &&
        state.fallingBlock !== initialFalling &&
        board.getPendingGarbageIn().length === 0
    )

    // 列巡回 (0, 1, 2) で各列の最下段へ、受け取り時に確定した値で落ちる。
    expect(state.board[9][0]).toBe(1)
    expect(state.board[9][1]).toBe(3)
    expect(state.board[9][2]).toBe(5)
    // マークは着地したお邪魔 3 セルちょうど。
    expect(markedCells(state)).toEqual([
      [9, 0],
      [9, 1],
      [9, 2],
    ])
    // 既存のプレイヤーセルと、このターンに固定された自ピースは無印。
    expect(state.board[9][3]).toBe(6)
    expect(isGarbageBoardCell(state, 9, 3)).toBe(false)
    expect(state.board[9][4]).toBe(5)
    expect(isGarbageBoardCell(state, 9, 4)).toBe(false)
    expect(state.status).toBe('playing')
  })

  it('G159-C04: 満杯列へ割り当てられたお邪魔は保留に残り、その列には 1 セルも置かれずマークも付かない', async () => {
    const state = freshState()
    for (let r = 0; r < state.rows; r++) state.board[r][0] = 6
    state.fallingBlock = { value: 5, col: 4, row: 8.99, velocity: 5 }
    // rng: 0.5→4。列巡回の先頭 (col=0) が満杯のため配置できない。
    const board = boardWith(state, { rng: () => 0.5 })
    board.garbageReceived(1)
    expect(board.getPendingGarbageIn()).toEqual([4])

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => state.status === 'gameover')

    // 未配置のお邪魔は保留キューのまま残る (QA83-G03 と同じ確定規則)。
    expect(board.getPendingGarbageIn()).toEqual([4])
    // 満杯列は元の値のままで、盤面のどこにもマークは作られていない。
    for (let r = 0; r < state.rows; r++) expect(state.board[r][0]).toBe(6)
    expect(state.board.flat().filter(c => c === 4)).toHaveLength(0)
    expect(markedCells(state)).toEqual([])
    expect(state.garbageCells).toBeUndefined()
  })

  it('G159-E02: お邪魔は受け取って settle した盤面にだけマークされ、もう一方の盤面は無印のまま', async () => {
    // P1: お邪魔 5 を 1 個受け取り、ターン境界で col=0 最下段へ落ちる。
    const state1 = freshState()
    state1.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    const initialFalling1 = state1.fallingBlock
    const p1 = boardWith(state1, { rng: () => 0.7 })
    p1.garbageReceived(1)
    expect(p1.getPendingGarbageIn()).toEqual([5])

    // P2: お邪魔を受け取らない独立した盤面。
    const state2 = freshState()
    pb2 = new PlayerBoard({}, null, { rng: () => 0.7, chainStepDelayMs: 0 })
    pb2.initWithState(state2)

    p1.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state1.fallingBlock !== null &&
        state1.fallingBlock !== initialFalling1 &&
        p1.getPendingGarbageIn().length === 0
    )

    expect(state1.board[9][0]).toBe(5)
    expect(markedCells(state1)).toEqual([[9, 0]])
    // P2 側にはマークもグリッドも保留も一切漏れていない。
    expect(state2.garbageCells).toBeUndefined()
    expect(markedCells(state2)).toEqual([])
    expect(pb2.getPendingGarbageIn()).toEqual([])
    expect(state2.board.flat().every(c => c === null)).toBe(true)
  })

  it('G159-E04: お邪魔 settle 後の次のピースは、お邪魔の真上に固定されてもマークされない', async () => {
    const state = freshState()
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    const initialFalling = state.fallingBlock
    // rng: 0.7→5。お邪魔 5 が col=0 最下段へ落ちる。
    const board = boardWith(state, { rng: () => 0.7 })
    board.garbageReceived(1)

    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        state.fallingBlock !== null &&
        state.fallingBlock !== initialFalling &&
        board.getPendingGarbageIn().length === 0
    )
    expect(state.board[9][0]).toBe(5)
    expect(markedCells(state)).toEqual([[9, 0]])

    // 次ピース (Next 先頭の 1 セル値 1) を col=0 へ寄せてハードドロップ:
    // お邪魔 5 の真上 (8,0) に固定される。
    const piece = state.fallingBlock!
    expect(piece.value).toBe(1)
    while (piece.col > 0) board.tryMove(-1)
    expect(piece.col).toBe(0)
    board.tryHardDrop()
    expect(state.board[8][0]).toBe(1)
    expect(isGarbageBoardCell(state, 8, 0)).toBe(false)
    expect(markedCells(state)).toEqual([[9, 0]])

    // 連鎖シーケンスが完走して次ピースがスポーンするまで待つ。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== piece
    )
    expect(markedCells(state)).toEqual([[9, 0]])
    expect(state.status).toBe('playing')
  })

  it('G159-E03: マーク付き局面は codec 往復 → initWithState でグレーに描かれ、無印局面で再初期化するとグレーも保留表示も残らない', () => {
    const fillSpy = vi.spyOn(PixiGraphics.prototype, 'fill')
    const mainFillColors = (): number[] =>
      fillSpy.mock.calls
        .map(c => c[0] as unknown as { color: number; alpha?: number })
        .filter(f => f.alpha === undefined)
        .map(f => f.color)

    // (A) マーク付き局面を serialize → deserialize → initWithState。
    const marked = freshState()
    marked.board[9][1] = 3
    markGarbageBoardCell(marked, 9, 1)
    marked.board[9][2] = 4 // 無印の対照セル。
    const restored = deserializeGameState(serializeGameState(marked))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toEqual(marked.garbageCells)

    const board = boardWith(restored!)
    fillSpy.mockClear()
    board.update(ticker(16))
    const colorsA = mainFillColors()
    // お邪魔 3 はグレー、通常 4 は値の色。値 3 の通常色は使われない。
    expect(colorsA).toContain(GARBAGE_BLOCK_COLOR)
    expect(colorsA).toContain(BLOCK_COLORS[4])
    expect(colorsA).not.toContain(BLOCK_COLORS[3])

    // (B) 無印局面で再初期化すると、グレーはどこにも残らない。
    const fresh = freshState()
    fresh.board[9][1] = 3 // 同じ値 3 を今度は無印で置く。
    board.initWithState(fresh)
    fillSpy.mockClear()
    board.update(ticker(16))
    const colorsB = mainFillColors()
    expect(colorsB).toContain(BLOCK_COLORS[3])
    expect(colorsB).not.toContain(GARBAGE_BLOCK_COLOR)
    expect(board.getPendingGarbageIn()).toEqual([])
    expect(fresh.garbageCells).toBeUndefined()
  })
})

/**
 * ゲームオーバー判定の精度 (Issue #46)。
 *
 * 判定は「連鎖が全て解決し、保留お邪魔が settle した後の確定盤面」で行い、
 * 水面より上にはみ出したブロックが残っている (overflowCells が空でない)
 * か、未配置のお邪魔が残った場合にのみ gameover になる。列は問わない。
 * 逆に、最上段 (row=0) が混んでいても、はみ出しが無ければ gameover には
 * ならない。旧来のスポーン位置占有による判定では取りこぼす / 誤判定する
 * 2 局面を固定する。
 */
describe('PlayerBoard のゲームオーバー判定の精度 (Issue #46)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** Issue #141: 着地後のロックディレイ (500ms) を消化し、固定・連鎖開始まで進める。 */
  function driveLockDelay(): void {
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
  }

  it('T46-01: スポーン列 (col=2) が空でも、端列 (col=4) のはみ出しが連鎖確定後に残れば gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // 端列 col=4 と col=0 / col=1 を満杯にする。値は 6 で統一し、
    // はみ出し (2) とも合計 7 の連鎖を作らない (2+6=8、6 単独・6+6 は
    // 7 にならない)。
    for (let r = 0; r < state.rows; r++) {
      state.board[r][4] = 6
      state.board[r][0] = 6
      state.board[r][1] = 6
    }
    // スポーン列 col=2 は最下段の番人 7 だけで空けておく (F5 の手口:
    // 孤立した 7 は消えず、タイムアタックのクリアにもならない)。
    state.board[9][2] = 7
    // 前提の固定: 最上段は 5 列中 3 列が埋まり、スポーン列には番人しかない。
    expect(state.board[0].filter(c => c !== null)).toHaveLength(3)
    expect(state.board.map(row => row[2])).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      7,
    ])
    // 満杯の端列 col=4 の上へ着地寸前のブロック → はみ出し (row=-1)。
    state.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // col=4 の上に着地 (はみ出し)。
    driveLockDelay()
    // runChain (消去なし) の継続で gameover が確定するまで待つ。
    await new Promise(resolve => setTimeout(resolve, 10))

    // はみ出しはスポーン列ではなく端列にあるが、水面ルールは列を問わない。
    expect(state.status).toBe('gameover')
    expect(state.overflowCells).toEqual([{ value: 2, col: 4, row: -1 }])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('T46-02: 最上段が半分以上埋まっていても、はみ出しが無ければ gameover にならず次スポーンして playing が続く', async () => {
    const onGameOver = vi.fn()
    const state = freshState()
    // col=0 / col=1 / col=3 を満杯、col=2 は row=0 だけ空けて rows 1..9、
    // col=4 は rows 5..9 の 5 段積み。全て 6 で統一する (単独でも
    // 連続・部分和でも 7 にならないため消去は起きない)。
    for (let r = 0; r < state.rows; r++) {
      state.board[r][0] = 6
      state.board[r][1] = 6
      state.board[r][3] = 6
    }
    for (let r = 1; r < state.rows; r++) state.board[r][2] = 6
    for (let r = 5; r < state.rows; r++) state.board[r][4] = 6
    // 前提の固定: 最上段は 5 列中 3 列 (半分以上) が埋まり、
    // はみ出しはどこにも無い。
    expect(state.board[0].filter(c => c !== null)).toHaveLength(3)
    expect(state.overflowCells ?? []).toEqual([])
    // col=4 の積みの上 (row=4、盤面内) へ着地寸前のブロック。
    state.fallingBlock = { value: 6, col: 4, row: 4.99, velocity: 5 }
    pb = new PlayerBoard({ onGameOver }, null, { rng: () => 0 })
    pb.initWithState(state)

    pb.update(ticker(16)) // col=4 の積みの上 (row=4) に着地。
    driveLockDelay()
    // runChain (消去なし) の継続で次ブロックがスポーンされるまで待つ。
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(state.status).toBe('playing')
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.board[4][4]).toBe(6)
    // 次ブロックがビーカー上空にスポーンされている (F4 と同じ見方)。
    expect(state.fallingBlock).not.toBeNull()
    expect(state.fallingBlock?.row).toBe(SPAWN_ROW)
  })
})

describe('PlayerBoard の干ばつカウンタ加算 (Issue #360 PB)', () => {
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

  /** Issue #141: 着地後のロックディレイ (500ms) を消化し、固定・連鎖開始まで進める。 */
  function driveLockDelay(): void {
    for (let i = 0; i < 40; i++) pb!.update(ticker(16))
  }

  /** rng を順に返すスタブ。尽きたら最後の値を繰り返す。 */
  function rngSeq(seq: number[]): () => number {
    let i = 0
    return () => seq[Math.min(i++, seq.length - 1)]
  }

  /**
   * 着地寸前の単セルブロック (値 1、col=4) で連鎖を起動し、連鎖完了と
   * 次スポーンまで進める共通駆動。spawnRng は補充生成専用に分離する。
   */
  async function runOneMove(
    state: GameState,
    options: {
      spawnRng: () => number
      chainStepDelayMs?: number
    }
  ): Promise<PlayerBoard> {
    pb = new PlayerBoard({}, null, {
      rng: () => 0,
      spawnRng: options.spawnRng,
      chainStepDelayMs: options.chainStepDelayMs ?? 0,
    })
    pb.initWithState(state)
    pb.update(ticker(16))
    driveLockDelay()
    await wait(30)
    return pb
  }

  it('PB-01: 消去 2 個 (3+4 の横ペア) でカウンタが初期値 5 から 7 へ加算される', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 5
    state.board[9][0] = 3
    state.board[9][1] = 4
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    // 補充は single(3) (7 なし) なのでリセットは掛からない。
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.5]) })
    expect(state.fallingBlock).not.toBeNull()
    expect(state.clearsSinceSeven).toBe(7)
  })

  it('PB-02: 4 列 × 縦ペア 2 段の総消去 16 個が合計で加算される', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 0
    for (let c = 0; c < 4; c++) {
      state.board[6][c] = 3
      state.board[7][c] = 4
      state.board[8][c] = 3
      state.board[9][c] = 4
    }
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.5]) })
    expect(state.fallingBlock).not.toBeNull()
    expect(state.clearsSinceSeven).toBe(16)
  })

  it('PB-03: お邪魔由来セルの消去も加算対象になる', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 0
    state.board[9][0] = 3
    markGarbageBoardCell(state, 9, 0)
    state.board[9][1] = 4
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.5]) })
    expect(state.clearsSinceSeven).toBe(2)
  })

  it('PB-04: 統合 — 加算 (16) が次スポーンの確率決定より前に効き、補充の 7 でリセットされる', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 0
    for (let c = 0; c < 4; c++) {
      state.board[6][c] = 3
      state.board[7][c] = 4
      state.board[8][c] = 3
      state.board[9][c] = 4
    }
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    // 補充の値 r=0.03 は、加算後のカウンタ 16 (p=3.5%) で初めて 7 になる。
    // 加算がスポーン後になる実装では補充は single(1) になり検出できる。
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.03]) })
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(7))
    expect(state.clearsSinceSeven).toBe(0)
  })

  it('PB-05: 統合 (7 が出ない版) — 補充は single(3) でカウンタ 16 のまま', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 0
    for (let c = 0; c < 4; c++) {
      state.board[6][c] = 3
      state.board[7][c] = 4
      state.board[8][c] = 3
      state.board[9][c] = 4
    }
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.5]) })
    expect(state.nextBlocks[1]).toEqual(singleCellPiece(3))
    expect(state.clearsSinceSeven).toBe(16)
  })

  it('PB-06: ポーズで中断された連鎖でも、実際に消えた分 (1 段目 8 個) だけが加算される', async () => {
    // 2 段構成の盤面: 各列とも下段ペア (row8=3, row9=4) が 1 段目で
    // 消え (4 列 × 2 = 8 個)、重力で落ちて初めてペアになる上段
    // (row4=3, row6=4、間は空セルで分断) が 2 段目で消える (8 個)。
    // 観点表の PB-02 盤面は隣接した縦ペアが 1 ステップに union され
    // 全 16 個が 1 段で消えてしまうため (ChainRunner 実測で確認)、
    // 「1 段目だけ消えた時点で中断」の前提を作れる本盤面を使う。
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 0
    for (let c = 0; c < 4; c++) {
      state.board[4][c] = 3
      state.board[6][c] = 4
      state.board[8][c] = 3
      state.board[9][c] = 4
    }
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    pb = new PlayerBoard({}, soundManager, {
      rng: () => 0,
      spawnRng: rngSeq([0.1, 0.5]),
      chainStepDelayMs: 100,
    })
    pb.initWithState(state)
    pb.update(ticker(16))
    driveLockDelay()
    // 1 段目の消去 SE が鳴るまで待つ (= 1 段目が実際に消えた証拠)。
    const deadline = Date.now() + 5000
    while (!playSfx.mock.calls.some((c: unknown[]) => c[0] === 'block-clear')) {
      if (Date.now() > deadline) throw new Error('1 段目の消去に到達しなかった')
      await wait(5)
    }
    pb.pauseIfPlaying()
    expect(state.status).toBe('paused')
    // 連鎖シーケンスが打ち切られて静定するまで待つ。
    await wait(700)
    expect((pb as unknown as { isChaining: boolean }).isChaining).toBe(false)
    // 消えたのは 1 段目の 8 個だけ (盤面には上段 8 個 + トリガー 1 個が残る)。
    expect(state.board.flat().filter(c => c !== null)).toHaveLength(9)
    expect(state.clearsSinceSeven).toBe(8)
  })

  it('PB-07: 消去ゼロの手ではカウンタは動かない', async () => {
    const state = freshState()
    state.mode = 'scoreAttack'
    state.clearsSinceSeven = 12
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    await runOneMove(state, { spawnRng: rngSeq([0.1, 0.5]) })
    expect(state.fallingBlock).not.toBeNull()
    expect(state.clearsSinceSeven).toBe(12)
  })

  it('REG-04(b): garbageReceived はカウンタもスポーン RNG も動かさず、お邪魔値は 1〜6 のまま', () => {
    const state = freshState()
    state.clearsSinceSeven = 60
    let spawnCalls = 0
    pb = new PlayerBoard({}, null, {
      rng: () => 0,
      spawnRng: () => {
        spawnCalls++
        return 0.5
      },
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    pb.garbageReceived(3)
    expect(pb.getPendingGarbageIn()).toEqual([1, 1, 1])
    expect(spawnCalls).toBe(0)
    expect(state.clearsSinceSeven).toBe(60)
  })
})

/**
 * Issue #362: PlayerBoard の空中フェーズ配線 (難易度別の落下速度)。
 *
 * スポーン時 (spawnNextBlockWithEffects) と復元時 (initWithState で
 * row <= SPAWN_ROW の fallingBlock を空中フェーズとして再開する経路) の
 * どちらでも、空中フェーズ全量が `airPhaseMsForDifficulty(state.difficulty)`
 * で再導出されることを固定する: easy 2600 / normal 2000 (= AIR_PHASE_MS) /
 * hard 1400、未指定は normal。スポーン経路はポーズ解除時の回復スポーン
 * (togglePause、Issue #342 M-1) を通して駆動する。
 */
describe('PlayerBoard の Issue #362 難易度別空中フェーズ配線', () => {
  const boards: PlayerBoard[] = []

  afterEach(() => {
    while (boards.length > 0) {
      const b = boards.pop()!
      if (!b.destroyed) b.destroy()
    }
    vi.restoreAllMocks()
  })

  function makeBoard(state: GameState): PlayerBoard {
    const board = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    boards.push(board)
    board.initWithState(state)
    return board
  }

  function airMs(board: PlayerBoard): number {
    return (board as unknown as { airPhaseRemainingMs: number })
      .airPhaseRemainingMs
  }

  /** 空中フェーズ位置 (row = SPAWN_ROW) の fallingBlock を持つ復元用 state。 */
  function airRestoreState(
    difficulty: GameState['difficulty']
  ): GameState {
    const state = createInitialGameState()
    state.difficulty = difficulty
    state.fallingBlock = { value: 1, col: 2, row: SPAWN_ROW, velocity: 0 }
    return state
  }

  /** fallingBlock 無し・ポーズ中の state (回復スポーンの入力)。 */
  function pausedEmptyState(
    difficulty: GameState['difficulty']
  ): GameState {
    const state = createInitialGameState()
    state.difficulty = difficulty
    state.fallingBlock = null
    state.status = 'paused'
    return state
  }

  it('DF362-PB1: 復元時 (row=SPAWN_ROW) の空中フェーズ全量は やさしい で 2600ms', () => {
    const board = makeBoard(airRestoreState('easy'))
    expect(airMs(board)).toBe(2600)
  })

  it('DF362-PB2: 復元時の空中フェーズ全量は ふつう で AIR_PHASE_MS (2000ms)', () => {
    const board = makeBoard(airRestoreState('normal'))
    expect(airMs(board)).toBe(AIR_PHASE_MS)
    expect(airMs(board)).toBe(2000)
  })

  it('DF362-PB3: 復元時の空中フェーズ全量は むずかしい で 1400ms', () => {
    const board = makeBoard(airRestoreState('hard'))
    expect(airMs(board)).toBe(1400)
  })

  it('DF362-PB4: 復元時、難易度未指定 (旧 state) は ふつう の 2000ms で再導出される', () => {
    const state = airRestoreState(undefined)
    delete state.difficulty
    const board = makeBoard(state)
    expect(airMs(board)).toBe(AIR_PHASE_MS)
  })

  it('DF362-PB5: 復元時、水中 (row > SPAWN_ROW) の fallingBlock は難易度によらず空中フェーズ無し (0ms)', () => {
    const state = airRestoreState('easy')
    state.fallingBlock = { value: 1, col: 2, row: 0, velocity: 0 }
    const board = makeBoard(state)
    expect(airMs(board)).toBe(0)
  })

  it('DF362-PB6: スポーン時 (回復スポーン) の空中フェーズ全量は やさしい で 2600ms', () => {
    const state = pausedEmptyState('easy')
    const board = makeBoard(state)
    board.togglePause() // ポーズ解除 → 回復スポーン。
    expect(state.status).toBe('playing')
    expect(state.fallingBlock).not.toBeNull()
    expect(airMs(board)).toBe(2600)
  })

  it('DF362-PB7: スポーン時の空中フェーズ全量は ふつう で AIR_PHASE_MS (2000ms)', () => {
    const state = pausedEmptyState('normal')
    const board = makeBoard(state)
    board.togglePause()
    expect(state.fallingBlock).not.toBeNull()
    expect(airMs(board)).toBe(AIR_PHASE_MS)
    expect(airMs(board)).toBe(2000)
  })

  it('DF362-PB8: スポーン時の空中フェーズ全量は むずかしい で 1400ms', () => {
    const state = pausedEmptyState('hard')
    const board = makeBoard(state)
    board.togglePause()
    expect(state.fallingBlock).not.toBeNull()
    expect(airMs(board)).toBe(1400)
  })

  it('DF362-PB9: スポーン時、難易度未指定 (旧 state) は ふつう の 2000ms になる', () => {
    const state = pausedEmptyState(undefined)
    delete state.difficulty
    const board = makeBoard(state)
    board.togglePause()
    expect(state.fallingBlock).not.toBeNull()
    expect(airMs(board)).toBe(AIR_PHASE_MS)
  })
})
