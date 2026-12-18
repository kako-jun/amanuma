/**
 * PlayerBoard の連鎖ポップアップ配線テスト (Issue #44)。
 *
 * 実連鎖を PlayerBoard の通常経路 (着地 → ロックディレイ → 連鎖
 * シーケンス) で駆動し、ポップアップの出現を盤面の子 / ポップアップ
 * インスタンスから観測する:
 * - ライブ盤面で本物の 2 連鎖が起きるとポップアップが出る。
 * - 単発消去 (1 連鎖) では出ない。
 * - リプレイ用 snapRenderer 盤面では、同じ 2 連鎖でも生成すらしない。
 *
 * 盤面は ChainRunner.test.ts の 2 連鎖フィクスチャ
 * ('..3../..4../..2../.5...') を 5 列 × 10 行盤面の下段へ移したもの。
 * 連鎖の駆動は既存 PlayerBoard テストの流儀 (chainStepDelayMs: 0 の
 * 注入 + ロックディレイ消化の update 反復 + 実時間の短い待機)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { ChainPopup } from './ChainPopup'
import { createInitialGameState, type GameState } from '../types/GameState'
import { setLanguage } from '../lib/language'

interface PopupInternals {
  fallbackText: { text: string } | null
}

function popupTextOf(p: ChainPopup): string | null {
  return (p as unknown as PopupInternals).fallbackText?.text ?? null
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

interface BoardInternals {
  chainPopup: ChainPopup | null
}

function popupOf(pb: PlayerBoard): ChainPopup | null {
  return (pb as unknown as BoardInternals).chainPopup
}

function popupChildOf(pb: PlayerBoard): ChainPopup | undefined {
  return pb.children.find((c): c is ChainPopup => c instanceof ChainPopup)
}

/**
 * 2 連鎖フィクスチャ盤面 + 着地寸前の無関係ブロック (col=4, 値 1)。
 * 1 段目: col=2 の 3+4 が消える → 2 が落下して最下段で 5 と並び
 * 2 段目: 5+2 が消える (ChainRunner.test.ts と同じ構造)。
 */
function twoChainState(): GameState {
  const state = createInitialGameState()
  state.board[6][2] = 3
  state.board[7][2] = 4
  state.board[8][2] = 2
  state.board[9][1] = 5
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  return state
}

/** 単発消去 (1 連鎖) だけが起きる盤面。 */
function singleClearState(): GameState {
  const state = createInitialGameState()
  state.board[9][1] = 3
  state.board[9][2] = 4
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  return state
}

describe('PlayerBoard の連鎖ポップアップ配線 (Issue #44)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  /** 着地 → ロックディレイ消化 → 連鎖完了まで進める。 */
  async function driveChain(board: PlayerBoard): Promise<void> {
    board.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) board.update(ticker(16))
    await wait(20) // chainStepDelayMs=0 のため Promise 解決のみで完了。
  }

  it('CPW-01: ライブ盤面の実 2 連鎖でポップアップが出る (段 2・盤面中央寄り配置)', async () => {
    const levels: number[] = []
    const state = twoChainState()
    pb = new PlayerBoard(
      {
        onChain: (_cleared, chainLevel) => {
          levels.push(chainLevel)
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb.initWithState(state)

    // 初期状態: ポップアップは生成されているが不可視。
    const popup = popupOf(pb)
    expect(popup).not.toBeNull()
    expect(popupChildOf(pb)).toBe(popup)
    expect(popup!.visible).toBe(false)
    // 配置: 盤面幅 240 (5 列 × 48) の中央 × 高さ 480 (10 行 × 48) の 0.40。
    expect(popup!.x).toBe(120)
    expect(popup!.y).toBeCloseTo(192, 10)

    await driveChain(pb)

    // 連鎖が本当に 2 段進んだことの裏付け (空振り防止)。
    expect(levels).toEqual([1, 2])
    expect(state.chainCount).toBe(2)
    expect(state.score).toBe(320)

    expect(popup!.visible).toBe(true)
    expect(popup!.currentChainLevel).toBe(2)

    // 盤面の update を 900ms 進めると時間軸が完走して消える。
    pb.update(ticker(1000))
    expect(popup!.visible).toBe(false)
  })

  it('CPW-02: 単発消去 (1 連鎖) ではポップアップは出ない', async () => {
    const levels: number[] = []
    const state = singleClearState()
    pb = new PlayerBoard(
      {
        onChain: (_cleared, chainLevel) => {
          levels.push(chainLevel)
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    pb.initWithState(state)
    const popup = popupOf(pb)
    expect(popup).not.toBeNull()

    await driveChain(pb)

    // 消去自体は本当に起きている (1 連鎖のみ)。
    expect(levels).toEqual([1])
    expect(state.chainCount).toBe(1)

    expect(popup!.visible).toBe(false)
    expect(popup!.currentChainLevel).toBe(0)
    // 時間を進めても出てこない。
    pb.update(ticker(100))
    expect(popup!.visible).toBe(false)
  })

  it('CPW-04: ポップアップは PlayerBoard の最後の子 (最前面) である', () => {
    const state = twoChainState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    const popup = popupOf(pb)
    expect(popup).not.toBeNull()
    expect(pb.children[pb.children.length - 1]).toBe(popup)
  })

  it('CPW-05: 表示中に initWithState で再初期化すると、旧ポップアップの尾も段も残らない', async () => {
    const state = twoChainState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    await driveChain(pb)
    const before = popupOf(pb)
    expect(before!.visible).toBe(true)
    expect(before!.currentChainLevel).toBe(2)

    pb.initWithState(createInitialGameState())
    const after = popupOf(pb)
    expect(after).not.toBeNull()
    expect(after!.visible).toBe(false)
    expect(after!.currentChainLevel).toBe(0)
    // 時間を進めても旧表示が蘇ることはない。
    pb.update(ticker(100))
    expect(after!.visible).toBe(false)
    expect(after!.currentChainLevel).toBe(0)
  })

  it('CPW-06: 表示中に showReplayState へ差し替えるとポップアップは隠れる', async () => {
    const state = twoChainState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    await driveChain(pb)
    const popup = popupOf(pb)
    expect(popup!.visible).toBe(true)
    expect(popup!.currentChainLevel).toBe(2)

    pb.showReplayState(createInitialGameState())
    expect(popup!.visible).toBe(false)
    expect(popup!.currentChainLevel).toBe(0)
  })

  it('CPW-03: snapRenderer (リプレイ) 盤面では同じ 2 連鎖でもポップアップを生成しない', async () => {
    const levels: number[] = []
    const state = twoChainState()
    pb = new PlayerBoard(
      {
        onChain: (_cleared, chainLevel) => {
          levels.push(chainLevel)
        },
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0, snapRenderer: true }
    )
    pb.initWithState(state)

    expect(popupOf(pb)).toBeNull()
    expect(popupChildOf(pb)).toBeUndefined()

    await driveChain(pb)

    // 連鎖そのものはライブ盤面と同じく 2 段進む。
    expect(levels).toEqual([1, 2])
    expect(state.chainCount).toBe(2)

    expect(popupOf(pb)).toBeNull()
    expect(popupChildOf(pb)).toBeUndefined()
  })
})

describe('PlayerBoard 経由のラベル (Issue #315)', () => {
  let pb: PlayerBoard | null = null

  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
    setLanguage('ja')
    vi.restoreAllMocks()
  })

  it('QA315-25: 盤面経由の実 2 連鎖でも ja で fallback テキストは "2 CHAIN" (本番配線は常に fallback 経路)', async () => {
    setLanguage('ja')
    const state = twoChainState()
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)
    const popup = popupOf(pb)
    expect(popup).not.toBeNull()
    // PlayerBoard は textures を渡さないため本番は常に fallback。
    expect(popup!.renderMode).toBe('fallback')

    pb.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) pb.update(ticker(16))
    await wait(20)

    expect(state.chainCount).toBe(2)
    expect(popup!.visible).toBe(true)
    expect(popupTextOf(popup!)).toBe('2 CHAIN')
  })
})
