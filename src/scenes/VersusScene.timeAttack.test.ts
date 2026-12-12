/**
 * タイムアタック対戦の勝敗テスト (Issue #108、Issue #148 で改訂)。
 *
 * 先に盤面の 7 を全て消した (クリアした) 側が勝ち、専用コールバック
 * (onP1TimeAttackWin / onP2TimeAttackWin) が発火する。777 を消しても
 * 最後の 7 が残れば勝敗は決まらない (VS-05)。
 * スコアアタック対戦は従来通り相手の gameover のみで決まるため、
 * 7 の全消しでも勝敗が確定しないことも確認する (SA-04)。
 * あわせて共有の経過時間表示 (Issue #109) が、タイムアタックでは
 * 両盤面の `state.elapsedMs` の最大値に同期し (state 駆動)、
 * それ以外では従来通り表示器の内部時計で free-run することも固定する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { VersusScene } from './VersusScene'
import { createInitialGameState, type GameState } from '../types/GameState'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** 着地で col2 の 7 が全て消える盤面 (PlayerBoard.timeAttack テストと同型)。盤面の 7 はこの 3 個だけなので、777 消去 = 最後の 7 の消去。 */
function sevenSetup(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 1
  state.fallingBlock = { value: 7, col: 2, row: 6, velocity: 0 }
  return state
}

/**
 * sevenSetup + 離れた位置 (col0 最下段) の 4 個目の 7。777 消去の後も
 * この 7 が残るため、勝敗は決まらない (VS-05)。
 */
function sevenSetupWithSurvivor(mode: GameState['mode']): GameState {
  const state = sevenSetup(mode)
  state.board[9][0] = 7
  return state
}

/** VersusScene の private settled を観測する補助。 */
function isSettled(vs: VersusScene): boolean {
  return (vs as unknown as { settled: boolean }).settled
}

function idleState(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  // 空中フェーズ (SPAWN_ROW) のまま止めておく (テスト中に着地しない)。
  state.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
  return state
}

/** はみ出しが残る着地でトップアウトする盤面 (消去は起きない)。 */
function topOutSetup(mode: GameState['mode'], score = 0): GameState {
  const state = createInitialGameState()
  state.mode = mode
  state.score = score
  // はみ出しは自列が満杯でないと重力で沈んでしまうため col0 を満たす
  // (値 2 の列は合計 7 の部分列を作らない)。
  for (let r = 0; r < 10; r++) state.board[r][0] = 2
  state.overflowCells = [{ value: 2, col: 0, row: -1 }]
  state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
  return state
}

/**
 * P2 のお邪魔 settle で P2 の 7 が全て消える盤面 (VS-04)。
 * col2 は 7,7,3,(空),7 で、値 4 のお邪魔が col3 の row7 に落ちると
 * 3+4 が消え、重力で 777 が揃って消える (P2 の 7 はこれで全部)。
 * 自分の落下ブロックは消去を起こさない。
 */
function garbage777SetupP2(): GameState {
  const state = createInitialGameState()
  state.mode = 'timeAttack'
  state.board[5][2] = 7
  state.board[6][2] = 7
  state.board[7][2] = 3
  state.board[9][2] = 7
  state.board[8][3] = 1
  state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
  return state
}

/**
 * 1 ステップで大量消去してお邪魔を送る P1 盤面 (VS-04)。
 * 3 行とも 77734: 横の特別消去 + 3+4 と、縦の 777 が同時に成立する。
 * P1 自身が勝ってしまわないよう、P1 側はスコアアタックの state にする
 * (盤面ごとにモードは独立、TD108-SER-09 と同じ前提)。
 */
function garbageSenderSetupP1(): GameState {
  const state = createInitialGameState()
  state.mode = 'scoreAttack'
  for (const r of [7, 8, 9]) {
    state.board[r] = [7, 7, 7, 3, 4]
  }
  state.fallingBlock = { value: 1, col: 0, row: 6, velocity: 0 }
  return state
}

describe('VersusScene のタイムアタック (Issue #108)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
    vi.restoreAllMocks()
  })

  it('VS-01 (旧 VS108-01): P1 が先に最後の 7 を消すと P1 のタイムアタック勝ちになり、勝者の elapsedMs が結果に載る', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    let elapsedAtWin: number | null = null
    const p1 = sevenSetup('timeAttack')
    p1.elapsedMs = 42000 // 勝者の記録として結果表示へ渡る経過時間。
    const onP1TimeAttackWin = vi.fn(() => {
      elapsedAtWin = p1.elapsedMs ?? null
    })
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(p1.status).toBe('cleared')
    expect(isSettled(vs)).toBe(true)
    // 結果が携えるのは勝者 P1 の elapsedMs (main.ts が ResultScene へ
    // 渡す値そのもの)。コールバック時点で確定し、以後は凍結する。
    // Issue #141 適応: 固定までの 41 フレーム (初回 + 猶予消化 40 回) は
    // 全て playing のため経過時間が進む (猶予中も進むのが正典の意味論)。
    expect(elapsedAtWin).toBe(42000 + 41 * 16)
    expect(p1.elapsedMs).toBe(elapsedAtWin)
  })

  it('VS-03: 敗者の盤面は決着で一切変わらない (盤面・スコア・残り 7・status)', async () => {
    const onP1TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = sevenSetup('timeAttack')
    const p2 = idleState('timeAttack')
    p2.score = 300
    p2.board[9][4] = 7 // 敗者側に残る 7。
    const p2BoardBefore = p2.board.map(row => [...row])
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(isSettled(vs)).toBe(true) // 敗北の記録はシーン側の settled のみ。
    expect(p2.status).toBe('playing')
    expect(p2.score).toBe(300)
    expect(p2.board).toEqual(p2BoardBefore)
    expect(p2.board.flat().filter(c => c === 7)).toHaveLength(1)
  })

  it('SA-04 (旧 VS108-02): スコアアタックでは 7 を全消ししても勝敗は確定しない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win, onP1TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = sevenSetup('scoreAttack')
    const p2 = idleState('scoreAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p1.status).toBe('playing')
    expect(isSettled(vs)).toBe(false)
  })

  it('VS-02 (旧 TD108-VS-01): P2 が先に最後の 7 を消すと P2 のタイムアタック勝ちになる (VS-01 の対称)', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = idleState('timeAttack')
    const p2 = sevenSetup('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p2.status).toBe('cleared')
    expect(p1.status).toBe('playing')
  })

  it('VS-04 (旧 TD108-VS-02): P2 が受けたお邪魔の settle 連鎖で P2 の 7 が全て消えると P2 の勝ちになる', async () => {
    // お邪魔の値を固定する (Issue #147): 共有列化で Math.random
    // の stub は盤面へ届かなくなったため、matchSeed: 7086 のピン留めに
    // 替える (共有お邪魔列の先頭 6 個が全て 4 で、settle の成立に必要な
    // 値 4 が最初に届く。前提は下の toEqual で 20 個全て縛る)。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0, matchSeed: 7086 }
    )
    const p1 = garbageSenderSetupP1()
    const p2 = garbage777SetupP2()
    vs.initWithStates(p1, p2)

    // P1 の大消去 → お邪魔が P2 の保留キューへ届く。
    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)
    // Issue #166: 送信側の手のスコアは 9 グループ同時消しで
    // (600×6 + 80×3) × 5 (G=9 の同時消し倍率) = 19200 点 →
    // ラダー 20 個がちょうど届く (旧ルールの 5 個から再計算)。
    expect(p1.score).toBe(19200)
    // Issue #147: 値の前提は届いた 20 個全てを正確に縛る
    // (matchSeed: 7086 の共有お邪魔列から P2 が引く先頭 20 個)。
    expect(vs.p2.getPendingGarbageIn()).toEqual([
      4, 4, 4, 4, 4, 4, 2, 2, 3, 4, 3, 2, 2, 2, 6, 1, 2, 1, 6, 5,
    ])
    expect(p1.status).toBe('playing')

    // P2 の着地 → settle 連鎖で最後の 7 が消える。
    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p2.status).toBe('cleared')
  })

  it('GB166-VS07 (§10): お邪魔 settle 連鎖で最後の 7 が消える手は、TA 勝ち通知より前に合計分 (1880 点 → 2 個) が相手へフラッシュされる', async () => {
    // お邪魔の値を全て 4 に固定する (Issue #147): 共有列化で
    // Math.random の stub は盤面へ届かなくなったため、matchSeed:
    // 7086 のピン留めに替える (共有お邪魔列の先頭 6 個が全て 4)。
    let pendingAtWinCallback = -1
    const onP2TimeAttackWin = vi.fn(() => {
      pendingAtWinCallback = vs!.p1.getPendingGarbageIn().length
    })
    vs = new VersusScene({ onP2TimeAttackWin }, null, {
      chainStepDelayMs: 0,
      matchSeed: 7086,
    })
    const p1 = idleState('scoreAttack')
    const p2 = garbage777SetupP2()
    vs.initWithStates(p1, p2)
    // 列巡回で col0,1,2,3 へ 1 個ずつ落ち、col3 の row7 の 4 が鍵になる。
    vs.p2.garbageReceived(4)

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    expect(p2.status).toBe('cleared')
    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
    // 手の合計: settle 1 段目のお邪魔込みペア 80 + 2 段目 777 の
    // 600×3 = 1800 で 1880 点 → ラダー 2 個。
    expect(p2.score).toBe(1880)
    // フラッシュは TA 勝ちコールバックより前に完了している。
    expect(pendingAtWinCallback).toBe(2)
    expect(vs.p1.getPendingGarbageIn()).toHaveLength(2)
    expect(vs.p2.consumePendingGarbage()).toBe(0)
  })

  it('VS-04 (変種, 旧 TD108-VS-03): settle で未配置のお邪魔が残っても、7 が全て消えれば勝ち (クリア判定が gameover 判定より先)', async () => {
    // お邪魔の値を全て 4 に固定する (Issue #147): 共有列化で Math.random
    // の stub は盤面へ届かなくなったため、matchSeed: 7086 のピン留めに
    // 替える (共有お邪魔列の先頭 6 個が全て 4)。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win, onP2TimeAttackWin }, null, {
      chainStepDelayMs: 0,
      matchSeed: 7086,
    })
    const p1 = idleState('timeAttack')
    const p2 = garbage777SetupP2()
    // col0 は満杯 (値 2 の列は合計 7 の部分列を作らない)。
    for (let r = 0; r < 10; r++) p2.board[r][0] = 2
    vs.initWithStates(p1, p2)
    // 列巡回で 1 個目は満杯の col0 へ向かい未配置になる。
    vs.p2.garbageReceived(4)
    // 前提条件: 受け取ったお邪魔が想定通り全て 4 である (Issue #147)。
    expect(vs.p2.getPendingGarbageIn()).toEqual([4, 4, 4, 4])

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    // col0 へ向かった 1 個は未配置のまま残るが、クリアが優先される。
    expect(p2.status).toBe('cleared')
    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('TD108-VS-04a: P1 の TA 勝ちで確定した後は P2 が gameover しても追加通知は無い', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = sevenSetup('timeAttack')
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)

    // 勝敗確定後に P2 をトップアウトさせても、何も追加で発火しない。
    const p2b = topOutSetup('timeAttack')
    vs.p2.initWithState(p2b)
    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(p2b.status).toBe('gameover')
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('TD108-VS-04b: P2 の gameover で P1 の通常勝ちが確定した後は P1 が最後の 7 を消しても TA 勝ち通知は無い', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win, onP1TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = idleState('timeAttack')
    const p2 = topOutSetup('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)
    expect(onP1Win).toHaveBeenCalledTimes(1)

    const p1b = sevenSetup('timeAttack')
    vs.p1.initWithState(p1b)
    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(p1b.status).toBe('cleared')
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('VS-07 (旧 TD108-VS-05): 両盤面が同じ tick で最後の 7 を消すと勝者は先に観測された P1 で通知は 1 回だけ', async () => {
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1TimeAttackWin, onP2TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = sevenSetup('timeAttack')
    const p2 = sevenSetup('timeAttack')
    vs.initWithStates(p1, p2)

    vs.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.update(ticker(16)) // Issue #141: 両盤面のロックディレイを消化。
    await wait(30)

    expect(p1.status).toBe('cleared')
    expect(p2.status).toBe('cleared')
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
  })

  it('TD108-VS-06: スコアアタック対戦は高スコア側がトップアウトしても相手の勝ち (スコア比較なし)', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = topOutSetup('scoreAttack', 9999)
    const p2 = idleState('scoreAttack')
    p2.score = 10
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
  })

  it('TD108-VS-06 (鏡像): スコアアタック対戦で P2 がトップアウトすると P1 の勝ち', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = idleState('scoreAttack')
    const p2 = topOutSetup('scoreAttack', 9999)
    p1.score = 10
    vs.initWithStates(p1, p2)

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('VS-06 (旧 TD108-VS-07): タイムアタック対戦のトップアウトは通常勝ちで、TA 勝ち通知は出ない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = topOutSetup('timeAttack')
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
  })

  it('VS-05 (旧 TD108-VS-08 を置換): 対戦で 777 を消しても最後の 7 が残れば勝敗は決まらない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 0 }
    )
    const p1 = sevenSetupWithSurvivor('timeAttack')
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    // 777 は消えた (スコアが付いた) が、4 個目の 7 が残るため無決着。
    // Issue #166: 777 の基本点 600 × 連鎖倍率 1 = 600 (旧式の 80 から再計算)。
    expect(p1.score).toBe(600)
    expect(p1.board.flat().filter(c => c === 7)).toHaveLength(1)
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(isSettled(vs)).toBe(false)
    expect(p1.status).toBe('playing')
    expect(p2.status).toBe('playing')
    expect(p1.fallingBlock).not.toBeNull()
  })

  it('TD108-VS-09: onP1TimeAttackWin 未指定時は onP1Win で代替される', async () => {
    const onP1Win = vi.fn()
    vs = new VersusScene({ onP1Win }, null, { chainStepDelayMs: 0 })
    const p1 = sevenSetup('timeAttack')
    const p2 = idleState('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(p1.status).toBe('cleared')
  })

  it('TD108-VS-09 (鏡像): onP2TimeAttackWin 未指定時は onP2Win で代替される', async () => {
    const onP2Win = vi.fn()
    vs = new VersusScene({ onP2Win }, null, { chainStepDelayMs: 0 })
    const p1 = idleState('timeAttack')
    const p2 = sevenSetup('timeAttack')
    vs.initWithStates(p1, p2)

    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(p2.status).toBe('cleared')
  })
})

describe('VersusScene の共有経過時間表示 (Issue #108 × #109)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
    vi.restoreAllMocks()
  })

  function timeDisplayOf(s: VersusScene) {
    return (
      s as unknown as {
        timeDisplay: import('./NixieScoreDisplay').NixieScoreDisplay
      }
    ).timeDisplay
  }

  it('VS108-TIME-01: 復元したタイムアタック対戦は update 前から両盤面 elapsedMs の最大値を表示する', () => {
    vs = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1 = idleState('timeAttack')
    p1.elapsedMs = 30_000
    const p2 = idleState('timeAttack')
    p2.elapsedMs = 65_000
    vs.initWithStates(p1, p2)

    // initWithStates の reset → 最大値への同期で、update 前から 01:05。
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(65_000)
    expect(timeDisplayOf(vs).getTimeString()).toBe('01:05')
  })

  it('VS108-TIME-02: 片方の盤面が終端して elapsedMs が凍結しても、共有表示はプレイ中の盤面 (最大値) に追随する', () => {
    vs = new VersusScene({}, null, { chainStepDelayMs: 0 })
    // P1 は終端済み: elapsedMs は 90 秒で凍結している。
    const p1 = idleState('timeAttack')
    p1.elapsedMs = 90_000
    p1.status = 'gameover'
    // P2 はプレイ中: elapsedMs は 0 から進む。
    const p2 = idleState('timeAttack')
    p2.elapsedMs = 0
    vs.initWithStates(p1, p2)
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(90_000)

    // P2 が 10 秒進んでも最大値は凍結した P1 の 90 秒のまま。
    // 表示器の内部時計が free-run していたら 90 + 10 = 100 秒になる。
    vs.update(ticker(10_000))
    expect(p2.elapsedMs).toBe(10_000)
    expect(p1.elapsedMs).toBe(90_000)
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(90_000)
    expect(timeDisplayOf(vs).getTimeString()).toBe('01:30')

    // プレイ中の P2 が P1 を追い越したら、表示は P2 に追随する。
    p2.elapsedMs = 95_000
    vs.update(ticker(16))
    expect(p2.elapsedMs).toBe(95_016)
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(95_016)
    expect(timeDisplayOf(vs).getTimeString()).toBe('01:35')
  })

  it('VS108-TIME-03: タイムアタック以外 (スコアアタック) の対戦では共有表示は従来通り内部時計で free-run する', () => {
    vs = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1 = idleState('scoreAttack')
    p1.elapsedMs = 60_000
    const p2 = idleState('scoreAttack')
    p2.elapsedMs = 60_000
    vs.initWithStates(p1, p2)

    // state.elapsedMs へは同期せず、表示器の内部時計は 0 から始まる。
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(0)
    expect(timeDisplayOf(vs).getTimeString()).toBe('00:00')

    // フレーム時間ぶんだけ内部時計が進む (state 側は 65 秒になるが、
    // 表示はそちらには同期しない)。
    vs.update(ticker(5_000))
    expect(p1.elapsedMs).toBe(65_000)
    expect(timeDisplayOf(vs).getElapsedMs()).toBe(5_000)
    expect(timeDisplayOf(vs).getTimeString()).toBe('00:05')
  })
})

describe('VersusScene の再開時の盤面独立性 (TD108, Issue #108)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
  })

  it('TD108-SER-09: 対戦の再開では盤面ごとに異なるモードの state をそのまま使える', async () => {
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1TimeAttackWin, onP2TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    // P1 はタイムアタック、P2 はスコアアタックという不一致な組で再開する。
    const p1 = sevenSetup('timeAttack')
    const p2 = sevenSetup('scoreAttack')
    const r1 = deserializeGameState(serializeGameState(p1))
    const r2 = deserializeGameState(serializeGameState(p2))
    expect(r1).not.toBeNull()
    expect(r2).not.toBeNull()
    if (!r1 || !r2) return
    vs.initWithStates(r1, r2)

    // P2 (スコアアタック) が先に 7 を全消ししても勝敗は確定しない。
    vs.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)
    expect(r2.status).toBe('playing')
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()

    // P1 (タイムアタック) の最後の 7 の消去は P1 の勝ちになる。
    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)
    expect(r1.status).toBe('cleared')
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
  })
})

/**
 * タイムアタック決着時の両盤面凍結 (Issue #150)。
 *
 * TA 勝ちが確定した瞬間に両盤面が freezeForResult され、敗者側の
 * 進行中だった連鎖の継続 (お邪魔 settle / 次スポーン) が止まることと、
 * 同時達成時に凍結された側の自盤面 777 確定だけは完走することを固定する。
 * 非勝者側の盤面は 2 段連鎖 (遅い) + スコアアタックモード (自盤面の
 * 777 確定が絡まない) にし、勝者側の 1 段 777 (速い) が連鎖の途中で
 * 凍結を差し込むタイミングを再現する。
 */
describe('VersusScene のタイムアタック決着と凍結 (Issue #150)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
    vi.restoreAllMocks()
  })

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  /**
   * 2 段連鎖が起きる盤面 (PlayerBoard.timeAttack の chain777Setup と同型)。
   * 1 段目 (3+4) の重力で縦 777 が揃い 2 段目で消えるため、1 段だけの
   * sevenSetup より連鎖の完走が遅い。モードはスコアアタックにして、
   * 2 段目の 777 が自盤面の TA 達成にならないようにする。
   */
  function slowChainSetup(): GameState {
    const state = createInitialGameState()
    state.mode = 'scoreAttack'
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 3
    state.board[8][3] = 4
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    return state
  }

  it('TC-150-21: P1 の TA 勝ちで両盤面が凍結され、P2 の進行中の連鎖は settle / スポーンへ進まない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 40 }
    )
    const p1 = sevenSetup('timeAttack')
    const p2 = slowChainSetup()
    vs.initWithStates(p1, p2)
    vs.p2.garbageReceived(3)

    // Issue #141 のロックディレイ (500ms) を消化して両盤面とも固定・連鎖開始まで進める。
    for (let i = 0; i < 40; i++) vs.update(ticker(16))
    await wait(600)

    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p1.status).toBe('cleared')
    // Issue #200: P2 の連鎖は 1 段目 (3+4) の消去の後、重力の途中で
    // 凍結により打ち切られる。重力で揃うはずだった縦 777 は消えず、
    // 継続 (settle / 次スポーン) へも進まない。
    expect(p2.status).toBe('playing')
    expect(p2.fallingBlock).toBeNull() // 次スポーンなし
    expect(p2.score).toBe(80) // 1 段目 (2 個グループ) の分だけ。
    expect(p2.chainCount).toBe(1)
    // settle されていない: 保留キューは残り (勝者の消去ステップから
    // 決着前に届いた分が加わりうるため件数は下限で見る)、盤面のセルは
    // 着地した 1 と消えなかった 7 が 3 個 = [7, 7, 1, 7] (行順)。
    expect(vs.p2.getPendingGarbageIn().length).toBeGreaterThanOrEqual(3)
    expect(p2.board.flat().filter(c => c !== null)).toEqual([7, 7, 1, 7])
    const pendingP2AfterDecision = [...vs.p2.getPendingGarbageIn()]

    const frozenP1 = snapshot(p1)
    const frozenP2 = snapshot(p2)
    for (let i = 0; i < 10; i++) vs.update(ticker(100))
    vs.p2.tryMove(1)
    vs.p2.tryDrop()
    vs.p2.tryHardDrop()
    vs.p2.togglePause()
    for (let i = 0; i < 10; i++) vs.update(ticker(100))

    expect(vs.p1.getState()).toEqual(frozenP1)
    expect(vs.p2.getState()).toEqual(frozenP2)
    expect([...vs.p2.getPendingGarbageIn()]).toEqual(pendingP2AfterDecision)
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
  })

  it('TC-150-21 (鏡像): P2 の TA 勝ちで両盤面が凍結され、P1 の進行中の連鎖は settle / スポーンへ進まない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene(
      { onP1Win, onP2Win, onP1TimeAttackWin, onP2TimeAttackWin },
      null,
      { chainStepDelayMs: 40 }
    )
    const p1 = slowChainSetup()
    const p2 = sevenSetup('timeAttack')
    vs.initWithStates(p1, p2)
    vs.p1.garbageReceived(3)

    // Issue #141 のロックディレイ (500ms) を消化して両盤面とも固定・連鎖開始まで進める。
    for (let i = 0; i < 40; i++) vs.update(ticker(16))
    await wait(600)

    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP1TimeAttackWin).not.toHaveBeenCalled()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(p2.status).toBe('cleared')
    expect(p1.status).toBe('playing')
    expect(p1.fallingBlock).toBeNull()
    // Issue #200: P1 の連鎖も 1 段目で打ち切られる (TC-150-21 本体と
    // 同じ見方: スコア 80 / 1 連鎖、残るセルは [7, 7, 1, 7])。
    expect(p1.score).toBe(80)
    expect(p1.chainCount).toBe(1)
    expect(vs.p1.getPendingGarbageIn().length).toBeGreaterThanOrEqual(3)
    expect(p1.board.flat().filter(c => c !== null)).toEqual([7, 7, 1, 7])
    const pendingP1AfterDecision = [...vs.p1.getPendingGarbageIn()]

    const frozenP1 = snapshot(p1)
    const frozenP2 = snapshot(p2)
    for (let i = 0; i < 10; i++) vs.update(ticker(100))
    vs.p1.tryMove(1)
    vs.p1.tryDrop()
    vs.p1.tryHardDrop()
    vs.p1.togglePause()
    for (let i = 0; i < 10; i++) vs.update(ticker(100))

    expect(vs.p1.getState()).toEqual(frozenP1)
    expect(vs.p2.getState()).toEqual(frozenP2)
    expect([...vs.p1.getPendingGarbageIn()]).toEqual(pendingP1AfterDecision)
    expect(onP2TimeAttackWin).toHaveBeenCalledTimes(1)
  })

  it('TC-150-23: 同時 777 達成では通知は P1 勝ち 1 回だけ、P2 も cleared に確定し、両盤面とも settle / スポーンしない', async () => {
    const onP1TimeAttackWin = vi.fn()
    const onP2TimeAttackWin = vi.fn()
    vs = new VersusScene({ onP1TimeAttackWin, onP2TimeAttackWin }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = sevenSetup('timeAttack')
    const p2 = sevenSetup('timeAttack')
    vs.initWithStates(p1, p2)
    // 両盤面とも保留お邪魔を持つ: 決着後に settle されてはならない。
    vs.p1.garbageReceived(2)
    vs.p2.garbageReceived(2)

    // Issue #141 のロックディレイ (500ms) を消化して両盤面とも固定・連鎖開始まで進める。
    for (let i = 0; i < 40; i++) vs.update(ticker(16))
    await wait(30)

    // 通知の先着 1 回性は TD108-VS-05 で固定済み。ここでは凍結側の
    // 帰結を見る: P1 の決着で凍結された P2 も、自盤面の 777 確定
    // (finishTimeAttackIfCleared) だけは完走して 'cleared' になる。
    expect(onP1TimeAttackWin).toHaveBeenCalledTimes(1)
    expect(onP2TimeAttackWin).not.toHaveBeenCalled()
    expect(p1.status).toBe('cleared')
    expect(p2.status).toBe('cleared')
    // どちらの盤面もお邪魔 settle も次スポーンもしていない。
    // 保留キューは残ったまま (相手の消去ステップから決着前に届いた分が
    // 加わりうるため件数は下限で見る) で、盤面のセルは 777 消去後に
    // 残る支えの 1 個だけ = お邪魔は 1 個も落ちていない。
    expect(vs.p1.getPendingGarbageIn().length).toBeGreaterThanOrEqual(2)
    expect(vs.p2.getPendingGarbageIn().length).toBeGreaterThanOrEqual(2)
    expect(p1.board.flat().filter(c => c !== null)).toHaveLength(1)
    expect(p2.board.flat().filter(c => c !== null)).toHaveLength(1)
    expect(p1.fallingBlock).toBeNull()
    expect(p2.fallingBlock).toBeNull()
    const pendingP1AfterDecision = [...vs.p1.getPendingGarbageIn()]
    const pendingP2AfterDecision = [...vs.p2.getPendingGarbageIn()]

    const frozenP1 = snapshot(p1)
    const frozenP2 = snapshot(p2)
    for (let i = 0; i < 10; i++) vs.update(ticker(100))
    expect(vs.p1.getState()).toEqual(frozenP1)
    expect(vs.p2.getState()).toEqual(frozenP2)
    expect([...vs.p1.getPendingGarbageIn()]).toEqual(pendingP1AfterDecision)
    expect([...vs.p2.getPendingGarbageIn()]).toEqual(pendingP2AfterDecision)
  })
})

/**
 * 対戦の gameover 決着後の両盤面凍結 (Issue #200)。
 *
 * TA 勝ち側の凍結は TC-150-21 が固定する。ここでは通常の gameover
 * 決着 (P1 トップアウト → P2 勝ち) でも両盤面が決着時点のまま
 * 完全に止まることを固定する (P200-VS-02)。
 */
describe('VersusScene の gameover 決着と凍結 (Issue #200)', () => {
  let vs: VersusScene | null = null
  afterEach(() => {
    if (vs && !vs.destroyed) vs.destroy()
    vs = null
    vi.restoreAllMocks()
  })

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  it('P200-VS-02 [PRES]: P1 のトップアウトで P2 勝ちが確定した後は両盤面とも完全に凍結する', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    vs = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = topOutSetup('scoreAttack')
    const p2 = idleState('scoreAttack')
    vs.initWithStates(p1, p2)

    vs.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) vs.p1.update(ticker(16)) // Issue #141: ロックディレイを消化。
    await wait(20)

    expect(p1.status).toBe('gameover')
    expect(p1.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()

    const frozenP1 = snapshot(p1)
    const frozenP2 = snapshot(p2)
    for (let i = 0; i < 50; i++) vs.update(ticker(1000))
    vs.p1.tryMove(1)
    vs.p1.tryHardDrop()
    vs.p2.tryMove(1)
    vs.p2.tryDrop()
    vs.p2.tryHardDrop()
    vs.p2.togglePause()
    await wait(50)
    for (let i = 0; i < 50; i++) vs.update(ticker(1000))

    expect(vs.p1.getState()).toEqual(frozenP1)
    expect(vs.p2.getState()).toEqual(frozenP2)
    expect(p1.score).toBe(frozenP1.score)
    expect(p2.score).toBe(frozenP2.score)
    expect(p1.elapsedMs).toBe(frozenP1.elapsedMs)
    expect(p2.elapsedMs).toBe(frozenP2.elapsedMs)
    expect(p2.fallingBlock).toEqual(frozenP2.fallingBlock)
    expect(p1.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
  })
})
