/**
 * お邪魔送信の新ルール (Issue #166 改定) の結合テスト。
 *
 * - 送信量は「1 手 (1 ロックから始まる連鎖シーケンス全体) の合計スコア」
 *   が到達したしきい値の数 (ラダー: 200 / 1000 / 以降 +1000 ごと)。
 * - 転送はステップごとではなく、手の完了時にまとめて 1 回だけ行われ、
 *   相手の保留キューへ届く。
 * - gameover で手が終わる場合も、終了通知より前にフラッシュされる。
 *
 * 駆動方法は VersusScene.test.ts の実配線テストと同じ (着地 → ロック
 * ディレイ消化 → 状態変化のポーリング)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { VersusScene } from './VersusScene'
import { createInitialGameState, type GameState } from '../types/GameState'

function freshState(): GameState {
  return createInitialGameState()
}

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

describe('VersusScene お邪魔送信 (Issue #166 改定)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  /** P1 の落下ブロックを着地させ、連鎖シーケンス完了 (次スポーン) まで進める。 */
  async function driveP1Move(state: GameState): Promise<void> {
    scene!.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene!.update(ticker(16)) // ロックディレイ消化。
    await waitForCondition(() => state.score > 0 && state.fallingBlock !== null)
    scene!.update(ticker(16))
  }

  /** P2 版の driveP1Move (GB166-VS10 の対称ケース用)。 */
  async function driveP2Move(state: GameState): Promise<void> {
    scene!.p2.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene!.p2.update(ticker(16)) // ロックディレイ消化。
    await waitForCondition(() => state.score > 0 && state.fallingBlock !== null)
    scene!.p2.update(ticker(16))
  }

  it('GB166-VS01: 777 (600 点) の 1 手で相手の保留キューへ 1 個届き、送信側は消費済み', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // Issue #148: createInitialGameState の既定モードが timeAttack に
    // 変わったため、本テスト (お邪魔送信の検証) はスコアアタックを明示
    // する (777 が全 7 消去でもクリア終了しない)。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    // P1: 縦 777 が着地後の連鎖で消える (600 点 → ラダー 1 個)。
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP1Move(p1State)

    expect(p1State.score).toBe(600)
    // 手の完了時にまとめて転送され、相手の保留キューに 1 個積まれる。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    // 送信側の保留は転送で消費済み (二重送信しない)。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS02: 2 連鎖の合計 (180 + 240 = 420) で判定する — ステップ別 (1+1=2) ではなく合計で 1 個', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // 1 段目: col2 縦 [1,2,4] = 7 (3 個グループ = 180 点)。
    // 重力で col2 の 2 が最下段へ落ち、横 [5,2] = 7 が 2 段目
    // (2 個グループ 80 × 連鎖倍率 3 = 240 点)。合計 420 → ラダー 1 個。
    p1State.board[6][2] = 2
    p1State.board[7][2] = 1
    p1State.board[8][2] = 2
    p1State.board[9][1] = 5
    p1State.board[9][2] = 4
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP1Move(p1State)

    expect(p1State.score).toBe(420)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS03: 80 点の 1 手では 0 個 (しきい値 200 未満)', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // P1: 横 3+4 = 7 (2 個グループ = 80 点) だけが消える。
    p1State.board[9][1] = 3
    p1State.board[9][2] = 4
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP1Move(p1State)

    expect(p1State.score).toBe(80)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
  })

  it('GB166-VS05 (§9 SHARP): ステップ別では 1+1=2 になる合計 (240 + 240 = 480) でも、合計で判定して相手へは 1 個だけ届く', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // 1 段目: 最下段の互いに素な 3+4 ペア ×2 の同時消し = 240 点。
    // 2 段目: col2 の 6 が重力で着地ブロック (1) の上に落ち、縦 6+1 の
    // ペアが L2 で消える = 80×3 = 240 点。合計 480 → ラダー 1 個。
    // (ステップごとにラダーを適用すると 1 + 1 = 2 個になってしまう。)
    p1State.board[9][0] = 3
    p1State.board[9][1] = 4
    p1State.board[9][3] = 3
    p1State.board[9][4] = 4
    p1State.board[6][2] = 6
    p1State.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP1Move(p1State)

    expect(p1State.score).toBe(480)
    expect(p1State.chainCount).toBe(2)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS06 (§9): 777@L1 (600) + 3 個グループ@L2 (540) = 1140 点の手で相手へ 2 個届く', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // Issue #148: 既定モード変更に合わせスコアアタックを明示 (VS01 と同じ)。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    // 1 段目: col2 の縦 777 = 600 点。2 段目: col2 の 4 が最下段へ落ち、
    // [1,2,4] の 3 個グループが L2 で消える = 180×3 = 540 点。
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.board[6][2] = 4
    p1State.board[9][0] = 1
    p1State.board[9][1] = 2
    p1State.fallingBlock = { value: 6, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP1Move(p1State)

    expect(p1State.score).toBe(1140)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(2)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS08 (§10): お邪魔 settle の連鎖も同じ手に合算される (初期連鎖 80 + settle 連鎖 180 = 260 → 1 個)', async () => {
    // お邪魔の値を 4 に固定する (Issue #147): 共有列化で Math.random
    // の stub は盤面へ届かなくなったため、matchSeed: 7086 のピン留めに
    // 替える (共有お邪魔列の先頭は 4)。
    scene = new VersusScene({}, null, {
      chainStepDelayMs: 0,
      matchSeed: 7086,
    })
    const p1State = freshState()
    const p2State = freshState()
    // 初期連鎖: 着地する 4 と (9,3) の 3 のペア = 80 点 (単独では
    // しきい値 200 未満で 0 個)。settle 連鎖: 落ちたお邪魔 4 が
    // (9,1)=1, (9,2)=2 と [4,1,2] の 3 個グループを作る = 180 点。
    p1State.board[9][1] = 1
    p1State.board[9][2] = 2
    p1State.board[9][3] = 3
    p1State.fallingBlock = { value: 4, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    scene.p1.garbageReceived(1)
    expect(scene.p1.getPendingGarbageIn()).toEqual([4])

    await driveP1Move(p1State)

    expect(p1State.score).toBe(260)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    vi.restoreAllMocks()
  })

  it('GB166-VS09 (§10): タイムアタックで 777 達成とはみ出し残存が重なってもフラッシュは 1 回だけで、相手へは 1 個だけ届く', async () => {
    const onP1TimeAttackWin = vi.fn()
    scene = new VersusScene({ onP1TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = freshState()
    const p2State = freshState()
    p1State.mode = 'timeAttack'
    // col0 は値 2 で満杯 (合計 7 の部分列を作らない)。その上のはみ出しは
    // 沈めずに残るが、タイムアタック達成が水面ルールより優先される。
    for (let r = 0; r < p1State.rows; r++) p1State.board[r][0] = 2
    p1State.overflowCells = [{ value: 2, col: 0, row: -1 }]
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.update(ticker(16))
    await waitForCondition(() => p1State.status === 'cleared')
    scene.update(ticker(16))

    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    // 二重フラッシュが起きていれば 2 個届くところ、ちょうど 1 個。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS10 (§10): P2 → P1 の対称 — P2 の 777 (600 点) で P1 の保留キューへ 1 個届き、P2 側は消費済み', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // Issue #148: 既定モード変更に合わせスコアアタックを明示 (VS01 と同じ)。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    // GB166-VS01 の鏡像: P2 に縦 777。
    p2State.board[7][2] = 7
    p2State.board[8][2] = 7
    p2State.board[9][2] = 7
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    await driveP2Move(p2State)

    expect(p2State.score).toBe(600)
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
  })

  it('GB166-VS04: gameover で終わる手でもお邪魔はフラッシュされ、勝敗確定より前に相手へ届く', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = freshState()
    const p2State = freshState()
    // Issue #148: 既定モード変更に合わせスコアアタックを明示する
    // (timeAttack では全 7 消去のクリアが gameover より優先されてしまう)。
    p1State.mode = 'scoreAttack'
    p2State.mode = 'scoreAttack'
    // P1: 縦 777 (600 点 → 1 個) が消えるが、満杯の col0 (全部 6、
    // 消えない) の上のはみ出しが沈めずに残るため同じ手で gameover に
    // なる (空の列へのはみ出しは重力で沈んでしまうので、満杯列を使う)。
    for (let r = 0; r < p1State.rows; r++) p1State.board[r][0] = 6
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.overflowCells = [{ value: 2, col: 0, row: -1 }]
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.update(ticker(16))
    await waitForCondition(() => p1State.status === 'gameover')
    scene.update(ticker(16))

    // P1 の gameover で P2 勝ちが確定し、かつ P2 の保留キューには
    // この手のお邪魔 1 個が既に届いている (フラッシュが終了通知より前)。
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })
})
