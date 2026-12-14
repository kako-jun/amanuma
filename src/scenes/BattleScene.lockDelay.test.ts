/**
 * 対戦におけるロックディレイの統合テスト (Issue #141、テスト設計パスの
 * GAP 項目 VS-V01〜VS-V03)。
 *
 * 固定が LOCK_DELAY_MS ぶん遅れても、対戦のターン境界規則
 * (お邪魔は自分の固定後の連鎖解決後・次スポーン前にだけ盤面へ落ち、
 * 送信は消去ステップごとに即時に相手の保留キューへ届く) が
 * ディレイの窓の内側で破れないことを固定する:
 * - VS-V01: P1 のディレイ窓の間は連鎖も送信もお邪魔 settle も起きない
 *   (負の主張を窓の内側で取る)。満了後は従来通り振る舞う。
 * - VS-V02: 両者のディレイは独立。P2 が固定・連鎖・送信する間も
 *   P1 は粘り続けることができ、届いたお邪魔は P1 の保留に留まる。
 * - VS-V03: 対戦でもハードドロップはディレイを経由せず即固定し、
 *   従来と同じ連鎖シーケンスで送信まで進む。
 *
 * Issue #287 での現行仕様への追随: 局面は 777 の消去を使うが、
 * `createInitialGameState` の既定モードは Issue #148 で timeAttack に
 * 変わり、そちらでは全 7 消去でランが 'cleared' 終了して次スポーンも
 * 送信後の進行も起きない (送信量も Issue #166 で「1 手の合計スコアの
 * ラダー」になった)。本ファイルの対象はロックディレイの窓の規則なので、
 * 各テストはスコアアタック (エンドレス) を明示して従来の観測を維持する
 * (BattleScene.garbage166.test.ts の GB166-VS01 等と同型)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { BattleScene } from './BattleScene'
import { createInitialGameState, type GameState } from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function freshState(): GameState {
  return createInitialGameState()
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

/** 盤面に置かれたブロックの個数。 */
function settledCount(state: GameState): number {
  return state.board.flat().filter(c => c !== null).length
}

/** 1 ステップで 7+7+7 (N=3) が消える局面。着地ブロックは col=4。 */
function oneStepChainState(): GameState {
  const state = freshState()
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 7
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  return state
}

describe('BattleScene のロックディレイ (Issue #141)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  it('VS-V01: P1 のディレイ窓の間は連鎖・送信・お邪魔 settle のいずれも起きず、満了後に従来通り進む', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState()
    const p2State = freshState()
    // Issue #148: 777 全消去でクリア終了しないようスコアアタックを明示。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    scene.initWithStates(p1State, p2State)
    scene.p1.garbageReceived(1) // P1 宛のお邪魔を先に保留させておく (1 個なら値によらず単独では消えない)。
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(1)

    scene.p1.update(ticker(16)) // P1 着地 (ディレイ窓の開始)。
    // 窓の内側 (約 400ms 分) を進めながら負の主張を取り続ける。
    for (let i = 0; i < 25; i++) {
      scene.p1.update(ticker(16))
      // まだ固定されていない (連鎖は始まっていない)。
      expect(p1State.fallingBlock).not.toBeNull()
      expect(p1State.board[9][4]).toBeNull()
      expect(settledCount(p1State)).toBe(3) // 7 の列だけが盤面にある。
      // お邪魔は P1 の盤面へ settle していない (保留のまま)。
      expect(scene.p1.getPendingGarbageIn()).toHaveLength(1)
      // P2 へは何も送られていない。
      expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
      expect(settledCount(p2State)).toBe(0)
      expect(scene.p1.consumePendingGarbage()).toBe(0)
    }

    // 満了後は従来通り: 固定 → 連鎖 → 送信と settle がターン境界で進む。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16))
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 1 &&
        p1State.fallingBlock !== null
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1) // Issue #166 ラダー: 777 の 1 手 600 点 → 1 個。
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0) // settle 済み。
    // P1 盤面: 固定した 1 個 + settle したお邪魔 1 個 (7 の列は消去済み)。
    expect(p1State.board[9][4]).toBe(1)
    expect(settledCount(p1State)).toBe(2)
    expect(p1State.status).toBe('playing')
  })

  it('VS-V02: ディレイは独立 — P2 が固定・連鎖・送信する間も P1 は粘り続け、届いたお邪魔は P1 の保留に留まる', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    p1State.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    const p2State = oneStepChainState()
    // Issue #148: 777 全消去でクリア終了しないようスコアアタックを明示。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    scene.initWithStates(p1State, p2State)
    const p1Piece = p1State.fallingBlock

    scene.p1.update(ticker(16)) // P1 着地。
    scene.p2.update(ticker(16)) // P2 着地。

    // P1 は約 400ms 進めてから移動でリセットし、粘り続ける。
    for (let i = 0; i < 25; i++) scene.p1.update(ticker(16))
    scene.p1.tryMove(1)
    expect(p1State.fallingBlock).toBe(p1Piece)

    // その間に P2 は満了・固定・連鎖し、P1 へ 1 個送る。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16))
    await waitForCondition(
      () =>
        scene!.p1.getPendingGarbageIn().length === 1 &&
        p2State.fallingBlock !== null
    )

    // P1 はまだ固定されておらず、操作も効く。お邪魔は保留に留まり、
    // P1 の盤面には落ちていない。
    expect(p1State.fallingBlock).toBe(p1Piece)
    expect(settledCount(p1State)).toBe(0)
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(1)
    scene.p1.tryMove(-1) // 粘りの操作がまだ効く (リセットもされる)。
    expect(p1State.fallingBlock?.col).toBe(2)

    // P1 が満了すると、固定 → 連鎖 → お邪魔 settle まで従来通り進む。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16))
    await waitForCondition(
      () => p1State.fallingBlock !== null && p1State.fallingBlock !== p1Piece
    )
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    expect(p1State.board[9][2]).toBe(1) // P1 のピース。
    expect(settledCount(p1State)).toBe(2) // + settle したお邪魔 1 個。
    expect(p1State.status).toBe('playing')
  })

  it('VS-V03: 対戦のハードドロップはディレイを経由せず即固定し、同じ連鎖シーケンスで送信まで進む', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState()
    const p2State = freshState()
    // Issue #148: 777 全消去でクリア終了しないようスコアアタックを明示。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    scene.initWithStates(p1State, p2State)

    scene.p1.tryHardDrop() // update を挟まず即固定される。
    expect(p1State.fallingBlock).toBeNull()
    expect(p1State.board[9][4]).toBe(1)

    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 1 &&
        p1State.fallingBlock !== null
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(settledCount(p2State)).toBe(0) // 相手盤面へは保留止まり。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(p1State.status).toBe('playing')
  })
})
