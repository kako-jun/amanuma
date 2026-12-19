/**
 * タイムアタック / スコアアタックの PlayerBoard 統合テスト
 * (Issue #108、Issue #148 で全面改訂)。
 *
 * Issue #148 の新仕様:
 * - タイムアタック = お題のゲームそのもの。連鎖 (とお邪魔 settle) が
 *   解決した時点で盤面 + はみ出しの 7 が 0 になっていればクリア
 *   (status='cleared'、onTimeAttackComplete 発火、次スポーンなし)。
 *   ただしトリガーとなったピースの固定前の時点で 7 が無かった盤面は
 *   クリアにならない (ゲート: 固定前に取るスナップショット)。
 * - 777 (7 の 3 連続特別消去) は通常のゲーム内メカニクスに戻った。
 *   777 を消しても最後の 7 が残ればランは続くし、連鎖は 777 の
 *   ステップで打ち切られない。
 * - スコアアタックはエンドレス: 7 を消し切っても終わらず、終了は
 *   水面ルールのトップアウトのみ。
 * 連鎖は chainStepDelayMs=0 の DI で即時完了させる (既存テストと同じ流儀)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
import { createInitialGameState, type GameState } from '../types/GameState'
import { countSevens } from '../game/board'
import { singleCellPiece } from '../game/piece'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/**
 * col2 の row7/row8 に 7 があり、落下中の 7 が row6 に着地すると
 * 縦に 777 が成立する盤面。盤面の 7 はこの 3 個だけなので、777 消去は
 * 同時に「最後の 7 の消去」でもある (777-03 の境界ケース)。
 */
function sevenSetup(mode: GameState['mode']): GameState {
  const state = createInitialGameState()
  state.mode = mode
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 1 // 支え (着地列の最下段)
  // 着地行は row6 (row7 の 7 の上)。row を着地行以上にして即着地させる。
  state.fallingBlock = { value: 7, col: 2, row: 6, velocity: 0 }
  return state
}

/**
 * sevenSetup + 離れた位置 (col0 最下段) の 4 個目の 7。777 消去の後も
 * この 7 が残るため、777 と「最後の 7 の消去」を分離できる (777-01)。
 */
function sevenSetupWithSurvivor(mode: GameState['mode']): GameState {
  const state = sevenSetup(mode)
  state.board[9][0] = 7
  return state
}

describe('PlayerBoard のゲームモード (Issue #148)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('TA-01: タイムアタックで最後の 7 を消すとクリアで終了する', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = sevenSetup('timeAttack')
    state.elapsedMs = 12345 // 経過時間は引き継がれた値から進む。
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    // 終了後は次スポーンしない (fallingBlock は消えたまま)。
    expect(state.fallingBlock).toBeNull()
    // 盤面 + はみ出しの 7 は 0。
    expect(countSevens(state)).toBe(0)
    // 消去のスコアは通常通り付く (Issue #166: 777 の基本点 600 ×
    // 連鎖倍率 1 = 600。旧式の 3 セル・1 段 = 80 から再計算)。
    expect(state.score).toBe(600)
    expect(state.elapsedMs ?? 0).toBeGreaterThanOrEqual(12345)
  })

  it('777-03 (境界): sevenSetup では 777 消去がそのまま最後の 7 の消去になるためクリアになる (原因は countSevens===0)', async () => {
    // 777-01 と対になる境界ケース: このフィクスチャでは 777 の 3 個が
    // 盤面の全ての 7 なので、クリアの原因は「777 を作ったこと」では
    // なく「countSevens が 0 になったこと」である。
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
  })

  it('777-01 (分離): 777 を消しても離れた 7 が残ればランは続き、次スポーンする', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = sevenSetupWithSurvivor('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    // 777 は消えてスコアが付くが、最後の 7 ではないので終了しない。
    // Issue #166: 777 の基本点 600 × 連鎖倍率 1 = 600 (旧式の 80 から再計算)。
    expect(state.score).toBe(600)
    expect(countSevens(state)).toBe(1)
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('777-02: 連鎖は 777 のステップで打ち切られず、後続ステップも実行される', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // 1 段目: col2 の縦 777 (row7-9)。その上の 3 (row6) は 1 段目では
    // 消えず、重力で最下段へ落ちて (9,3) の 4 と 2 段目を作る。
    state.board[6][2] = 3
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.board[9][3] = 4
    // 残存する 7 (どちらのステップにも参加しない)。
    state.board[9][0] = 7
    // 着地しても自分では消えないブロックで連鎖シーケンスを起動する。
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    // 両ステップが実行された: Issue #166 の式では 1 段目 777 の
    // 600 × 連鎖倍率 1 = 600、2 段目 2 個グループ 80 × 連鎖倍率 3
    // = 240 で合計 840 (旧式の 80 + 120 = 200 から再計算)。
    expect(state.chainCount).toBe(2)
    expect(state.score).toBe(840)
    expect(countSevens(state)).toBe(1)
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('SA-01: スコアアタックで全ての 7 を消してもランは終わらず、次スポーンして続く', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('scoreAttack')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-03: 時間が経つだけではタイムアタックは終わらない', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.board[9][4] = 7 // 消されない 7。
    state.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    for (let i = 0; i < 10; i++) {
      pb.update(ticker(60000))
      await wait(5)
    }

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.elapsedMs).toBe(600000)
  })

  it('TA-04: スコアが伸びるだけ (7 でない合計 7 消去 + 残存 7) では終わらない', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.board[9][0] = 3
    state.board[9][4] = 7 // 残存する 7 (消去に参加しない)。
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(state.score).toBeGreaterThan(0)
    expect(countSevens(state)).toBe(1)
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  /** 1 段目 (3+4) の重力で縦 777 が揃い、2 段目で初めて 777 になる盤面。 */
  function chain777Setup(mode: GameState['mode']): GameState {
    const state = createInitialGameState()
    state.mode = mode
    state.board[6][2] = 7
    state.board[7][2] = 7
    state.board[8][2] = 3
    state.board[8][3] = 4
    state.board[9][2] = 7
    // 着地しても自分では消えないブロックで連鎖シーケンスを起動する。
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    return state
  }

  /**
   * sevenSetup + 消えないはみ出し。はみ出しは自列が満杯でないと
   * 重力で盤内へ沈んでしまうため、col0 を値 2 で満たして沈み込みを防ぐ
   * (値 2 の列は合計 7 の部分列を作らない)。
   */
  function overflowSevenSetup(mode: GameState['mode']): GameState {
    const state = sevenSetup(mode)
    for (let r = 0; r < 10; r++) state.board[r][0] = 2
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    return state
  }

  /** 777 でない消去 (3+4) + 消えないはみ出し (満杯の col4 の値 2)。 */
  function nonSevenOverflowSetup(mode: GameState['mode']): GameState {
    const state = createInitialGameState()
    state.mode = mode
    state.board[9][0] = 3
    for (let r = 0; r < 10; r++) state.board[r][4] = 2
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    state.overflowCells = [{ value: 2, col: 4, row: -1 }]
    return state
  }

  /**
   * お邪魔 settle で最後の 7 が消える盤面 (EDGE-06B)。
   * col2 は 7,7,3,(空),7。値 4 のお邪魔が col3 の row7 に落ちると
   * row7 の 3+4 が消え、重力で col2 の 7 が縦に 3 つ揃って消える。
   * 自分の落下ブロック (col4 の 1) 自体は消去を起こさない。
   */
  function garbage777Setup(mode: GameState['mode']): GameState {
    const state = createInitialGameState()
    state.mode = mode
    state.board[5][2] = 7
    state.board[6][2] = 7
    state.board[7][2] = 3
    state.board[9][2] = 7
    state.board[8][3] = 1 // col3 のお邪魔の受け台 (row7 に落ちる)
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    return state
  }

  it('TD108-777-01 (改訂): 最後の 7 が連鎖 2 段目で初めて消えてもクリアになる', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = chain777Setup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.chainCount).toBe(2)
    // スコアは両ステップ分 (Issue #166 の式で再計算): 1 段目
    // 2 個グループ 80 × 連鎖倍率 1 = 80、2 段目 777 の 600 ×
    // 連鎖倍率 3 = 1800。合計 1880。
    expect(state.score).toBe(1880)
    // 次スポーンはしない。
    expect(state.fallingBlock).toBeNull()
  })

  it('EDGE-03 (旧 TD108-777-02): クリアは水面ルールより優先される (全 7 消去 + はみ出し残存でも cleared)', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = overflowSevenSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    // はみ出しは最終盤面に残ったまま (水面判定より前に終了した証拠)。
    expect(state.overflowCells).toEqual([{ value: 2, col: 0, row: -1 }])
  })

  it('TA-05 (旧 TD108-TIME-03): 7 が残るタイムアタックのトップアウトは gameover で、クリアにはならない', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = nonSevenOverflowSetup('timeAttack')
    state.board[0][2] = 7 // 残存する 7 (重力で最下段へ落ちるが消えない)。
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(countSevens(state)).toBe(1)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    // 経過時間は gameover の瞬間に凍結される。
    const frozen = state.elapsedMs
    pb.update(ticker(1000))
    expect(state.elapsedMs).toBe(frozen)
  })

  it('SA-02 (変種, 旧 TD108-777-10): スコアアタックは 777 消去 + はみ出し残存でトップアウトする', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = overflowSevenSetup('scoreAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    // 7 は全て消えるがランは終わらず、残ったはみ出しで gameover。
    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })

  it('EDGE-06B (旧 TD108-VS-02 単盤版): お邪魔 settle の連鎖で最後の 7 が消えるとクリアになる', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = garbage777Setup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      // お邪魔の値は全て 4 (floor(0.5*6)+1)。
      rng: () => 0.5,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    // 着地前に 4 個受け取る (列巡回で col0,1,2,3 へ 1 個ずつ落ちる)。
    pb.garbageReceived(4)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
  })

  // 注 (Issue #148 テスト設計 EDGE-06): お邪魔の値は 1..6 のみで
  // 7 にはならない (Issue #83、garbageReceived が受け取り時に確定する)。
  // したがって settle で 7 が盤面に戻ることは決してなく、自連鎖直後の
  // クリア判定と settle 後のクリア判定は実プレイでは常に一致する。
  // 「settle の連鎖でクリアが完成する」方向は EDGE-06B が固定する。
  it('EDGE-06A: お邪魔は 1..6 のみ (Issue #83) なので、自連鎖で 7 を消し切れば settle を待たずクリアになる', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // 盤面の 7 は col2 の縦 777 だけ。自連鎖で全て消える。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      // お邪魔の値は 4 (floor(0.5*6)+1)。
      rng: () => 0.5,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)
    // 着地前に本物の経路でお邪魔を 1 個受け取る (値は 1..6 の 4)。
    pb.garbageReceived(1)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(30)

    // 自連鎖で全ての 7 が消え、settle で 7 が戻ることもないため
    // クリアが確定する。
    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('EDGE-01: 7 が最初から無い盤面は、消去があっても無くてもクリアにならない (空虚クリアのゲート)', async () => {
    // 変種 A: 合計 7 の消去は起きるが、7 は最初から 1 個も無い。
    const onCompleteA = vi.fn()
    const a = createInitialGameState()
    a.mode = 'timeAttack'
    a.board[9][0] = 3
    a.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    const boardA = new PlayerBoard(
      { onTimeAttackComplete: onCompleteA },
      null,
      {
        rng: () => 0,
        chainStepDelayMs: 0,
      }
    )
    try {
      boardA.initWithState(a)
      boardA.update(ticker(16))
      for (let i = 0; i < 40; i++) boardA.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
      await wait(20)
      expect(a.score).toBeGreaterThan(0)
      expect(a.status).toBe('playing')
      expect(onCompleteA).not.toHaveBeenCalled()
      expect(a.fallingBlock).not.toBeNull()
    } finally {
      boardA.destroy()
    }

    // 変種 B: 消去なしの着地でもクリアにならない。
    const onCompleteB = vi.fn()
    const b = createInitialGameState()
    b.mode = 'timeAttack'
    b.fallingBlock = { value: 1, col: 2, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete: onCompleteB }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(b)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(b.board[9][2]).toBe(1)
    expect(b.status).toBe('playing')
    expect(onCompleteB).not.toHaveBeenCalled()
    expect(b.fallingBlock).not.toBeNull()
  })

  it('EDGE-02: 落下中の 7 が固定されてもクリアにならない', async () => {
    // 開始時点では盤面に 7 は無く、落下中の 7 がそのまま固定される。
    // このケースでクリアにならない本当の理由は、固定された 7 が
    // 消えずに残り、終了時の countSevens が 1 であることであり、
    // スナップショットのタイミング (固定前 = 0 / 固定後 = 1) に
    // よらずクリアにはならない (固定後スナップショット 1 は
    // ゲート (> 0) を満たすが、終了時カウントが 1 のため不成立)。
    // タイミングを識別できるケースは EDGE-09 が固定する。
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.fallingBlock = { value: 7, col: 0, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.board[9][0]).toBe(7)
    expect(countSevens(state)).toBe(1)
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('EDGE-09: 7 が最初から無い盤面で、落下ピース自身の 7 が同連鎖で全消しされてもクリアにならない (ゲートは固定前スナップショット)', async () => {
    // 盤面 + はみ出しに 7 は 1 個も無い。落下ピースは全セル 7 の
    // 横ストレート 3 で、最下段に固定されると横 777 の特別消去が
    // 成立し、自分自身の 7 が同連鎖で全て消える。
    // ゲートのスナップショットを固定後に取ると 3 (> 0) となり、
    // 終了時 0 と合わせて「最後の 7 が消えた」と誤判定してクリアに
    // なってしまう。固定前 (countSevens は落下ピースを数えない) に
    // 取れば 0 であり、お題の 7 が最初から無かった盤面はクリアに
    // ならないのが正しい。
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    expect(countSevens(state)).toBe(0)
    state.fallingBlock = {
      value: 7,
      col: 2,
      row: 9,
      velocity: 0,
      cells: [
        { value: 7, dCol: 0, dRow: 0 },
        { value: 7, dCol: 1, dRow: 0 },
        { value: 7, dCol: 2, dRow: 0 },
      ],
    }
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    // 特別消去自体は起きる (Issue #166: 777 の基本点 600 でスコアが
    // 付き、7 は 0。旧式の 80 から再計算)。
    expect(state.score).toBe(600)
    expect(countSevens(state)).toBe(0)
    // しかしお題の 7 は最初から無かったためクリアにはならず、
    // ランは続き次スポーンする。
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('EDGE-04: はみ出しの 7 が残れば、盤面の 7 を消し切ってもクリアにならない (はみ出しも数える)', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // col1 は満杯 (6 で統一) で、はみ出し 7 は沈まず残る。
    for (let r = 0; r < 10; r++) state.board[r][1] = 6
    state.overflowCells = [{ value: 7, col: 1, row: -1 }]
    // 盤面の 7 は col2 の縦 777 だけ (連鎖で全て消える)。
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(countSevens(state)).toBe(1) // はみ出しの 7 だけが残る。
    expect(state.status).toBe('gameover') // クリアではなく水面ルール。
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.overflowCells).toEqual([{ value: 7, col: 1, row: -1 }])
  })

  it('EDGE-05: 最後の 7 がはみ出し 7 で、それが連鎖消去されればクリアになる (GOV-03 の timeAttack 版)', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.overflowCells = [{ value: 7, col: 1, row: -1 }]
    state.board[0][1] = 7
    state.board[1][1] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(countSevens(state)).toBe(0)
    expect(state.overflowCells ?? []).toEqual([])
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).toBeNull() // 次スポーンしない。
  })

  it('EDGE-07: 落下中 / Next の 7 は数えない — 盤面の最後の 7 が消えれば、Next に 7 があってもクリアになる', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.nextBlocks = [singleCellPiece(7), singleCellPiece(1)]
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(countSevens(state)).toBe(0)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
  })

  it('TD108-SER-05: 再開したタイムアタック state で最後の 7 を消してクリアでき、経過時間を引き継ぐ', async () => {
    const onTimeAttackComplete = vi.fn()
    const original = sevenSetup('timeAttack')
    original.elapsedMs = 5000
    const restored = deserializeGameState(serializeGameState(original))
    expect(restored).not.toBeNull()
    if (!restored) return

    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(restored)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(restored.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(restored.elapsedMs ?? 0).toBeGreaterThanOrEqual(5000)
  })

  it('TD148-SER-05 (旧形式): モード項目が無い state は既定の timeAttack として扱われ、最後の 7 を消すとクリアになる', async () => {
    const onTimeAttackComplete = vi.fn()
    const legacy = sevenSetup('timeAttack')
    delete legacy.mode
    delete legacy.difficulty
    delete legacy.elapsedMs
    const restored = deserializeGameState(serializeGameState(legacy))
    expect(restored).not.toBeNull()
    if (!restored) return
    expect(restored.mode).toBeUndefined()

    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(restored)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    // Issue #148: 既定モードは timeAttack (旧 puzzle ではない) ため、
    // 最後の 7 の消去でクリアになる (SAVE-05 の振る舞い側)。
    expect(restored.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(restored.fallingBlock).toBeNull()
  })

  it('TD108-SER-06: ポーズで復元した state は経過時間が進まず、再開で進む', () => {
    const paused = createInitialGameState()
    paused.mode = 'timeAttack'
    paused.status = 'paused'
    paused.elapsedMs = 1234
    paused.fallingBlock = { value: 1, col: 0, row: 5, velocity: 0 }
    const restored = deserializeGameState(serializeGameState(paused))
    expect(restored).not.toBeNull()
    if (!restored) return

    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(restored)

    pb.update(ticker(500))
    expect(restored.elapsedMs).toBe(1234)
    pb.togglePause()
    expect(restored.status).toBe('playing')
    pb.update(ticker(500))
    expect(restored.elapsedMs).toBe(1734)
  })

  it('TD108-TIME-01: 経過時間はクリアの瞬間に凍結される', async () => {
    const state = sevenSetup('timeAttack')
    let elapsedAtComplete: number | null = null
    const onTimeAttackComplete = vi.fn(() => {
      elapsedAtComplete = state.elapsedMs ?? null
    })
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(elapsedAtComplete).not.toBeNull()
    expect(state.elapsedMs).toBe(elapsedAtComplete)
    pb.update(ticker(1000))
    pb.update(ticker(1000))
    expect(state.elapsedMs).toBe(elapsedAtComplete)
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
  })

  it('TD108-TIME-02: 経過時間は連鎖解決中も進み、クリア後に凍結される', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = chain777Setup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      // 連鎖に実時間の解決期間を持たせ、その間のフレームを観測する。
      chainStepDelayMs: 40,
    })
    pb.initWithState(state)

    pb.update(ticker(100)) // 着地済み (Issue #141: ロックディレイ中)。
    expect(state.status).toBe('playing')
    pb.update(ticker(100)) // 猶予中も playing のため経過時間は進む。
    expect(state.elapsedMs).toBe(200)

    // 猶予 (500ms) を消化し切ると固定 → 連鎖開始。以後も連鎖解決中は
    // playing のため経過時間は進み続ける。
    pb.update(ticker(100))
    pb.update(ticker(100))
    pb.update(ticker(100)) // ここで固定され連鎖が始まる (elapsed=500)。
    pb.update(ticker(100)) // 連鎖解決中。
    pb.update(ticker(100)) // 連鎖解決中。
    expect(state.elapsedMs).toBe(700)
    expect(state.status).toBe('playing')

    await wait(600)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    const frozen = state.elapsedMs
    expect(frozen).toBe(700)
    pb.update(ticker(1000))
    expect(state.elapsedMs).toBe(frozen)
  })

  it('TD108-TIME-07: 経過時間はスコアアタックでも加算される (現行挙動の固定)', () => {
    const state = createInitialGameState()
    state.mode = 'scoreAttack'
    state.fallingBlock = { value: 1, col: 0, row: 5, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(120))
    expect(state.elapsedMs).toBe(120)
  })

  it('DIFF-03: 終了条件は難易度に依らない — TA は全難易度でクリアし、SA は全難易度で続き、スコアも一致する', async () => {
    const difficulties = ['easy', 'normal', 'hard'] as const

    const taScores: number[] = []
    for (const difficulty of difficulties) {
      const onTimeAttackComplete = vi.fn()
      const s = sevenSetup('timeAttack')
      s.difficulty = difficulty
      const board = new PlayerBoard({ onTimeAttackComplete }, null, {
        rng: () => 0,
        chainStepDelayMs: 0,
      })
      try {
        board.initWithState(s)
        board.update(ticker(16))
        for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
        await wait(20)
        expect(s.status).toBe('cleared')
        expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
        taScores.push(s.score)
      } finally {
        board.destroy()
      }
    }
    // Issue #166: 777 の基本点 600 × 連鎖倍率 1 (旧式の 80 から再計算)。
    expect(taScores).toEqual([600, 600, 600])

    const saScores: number[] = []
    for (const difficulty of difficulties) {
      const onTimeAttackComplete = vi.fn()
      const s = sevenSetup('scoreAttack')
      s.difficulty = difficulty
      const board = new PlayerBoard({ onTimeAttackComplete }, null, {
        rng: () => 0,
        chainStepDelayMs: 0,
      })
      try {
        board.initWithState(s)
        board.update(ticker(16))
        for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
        await wait(20)
        expect(s.status).toBe('playing')
        expect(onTimeAttackComplete).not.toHaveBeenCalled()
        expect(s.fallingBlock).not.toBeNull()
        saScores.push(s.score)
      } finally {
        board.destroy()
      }
    }
    expect(saScores).toEqual([600, 600, 600])
  })

  it('TD108-DIFF-06: 難易度は落下速度に影響する (むずかしい方が速く落ちる、Issue #362 で旧仕様から変更)', () => {
    const mkFalling = (difficulty: GameState['difficulty']): GameState => {
      const s = createInitialGameState()
      s.mode = 'timeAttack'
      s.difficulty = difficulty
      s.fallingBlock = { value: 1, col: 2, row: 0, velocity: 0 }
      return s
    }
    const easyState = mkFalling('easy')
    const hardState = mkFalling('hard')
    const easyBoard = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    const hardBoard = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    try {
      easyBoard.initWithState(easyState)
      hardBoard.initWithState(hardState)
      // Issue #362: 水中抵抗が難易度で変わる (やさしい 1.85 / むずかしい
      // 1.40) ため、水中では むずかしい の方が毎フレーム速く・深く落ちる。
      // 初速 0 の 1 フレーム目は抵抗項が 0 で両者一致するため、比較は
      // 2 フレーム目から行う。
      easyBoard.update(ticker(16))
      hardBoard.update(ticker(16))
      for (let i = 0; i < 5; i++) {
        easyBoard.update(ticker(16))
        hardBoard.update(ticker(16))
        expect(hardState.fallingBlock!.velocity).toBeGreaterThan(
          easyState.fallingBlock!.velocity
        )
        expect(hardState.fallingBlock!.row).toBeGreaterThan(
          easyState.fallingBlock!.row
        )
      }
    } finally {
      easyBoard.destroy()
      hardBoard.destroy()
    }
  })

  it('TD148-TIME-PAUSE (旧 TA-05): 経過時間は playing の間だけ進み、ポーズ中は止まる', () => {
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    state.fallingBlock = { value: 1, col: 0, row: 5, velocity: 0 }
    pb = new PlayerBoard({}, null, { rng: () => 0, chainStepDelayMs: 0 })
    pb.initWithState(state)

    pb.update(ticker(100))
    expect(state.elapsedMs).toBe(100)
    pb.update(ticker(50))
    expect(state.elapsedMs).toBe(150)

    state.status = 'paused'
    pb.update(ticker(1000))
    expect(state.elapsedMs).toBe(150)
  })
})

/**
 * タイムアタック 777 とピース崩壊の相互作用 (Issue #143、#148 適応)。
 *
 * 777 の消去判定は settle 後の接地盤面に対してのみ行われる (#143)。
 * #148 以降、777 は通常のゲーム内メカニクスであり、それ自体ではランは
 * 終わらない: タイムアタックが終わるのは全ての 7 が消えたときだけ。
 * ロック位置では揃っていても落下で崩れる 777 は消去自体が起きない。
 */
describe('PlayerBoard の 777 とピース崩壊 (Issue #143)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  /**
   * 横ドミノ (7, 7) が col2 のスタックに架かり、浮いた 7 が col3 へ
   * 落ちて初めて縦 7,7,7 が揃う盤面。ロック位置 (row 4) では 777 は
   * どこにも成立していない。
   */
  function settleSevenSetup(mode: GameState['mode']): GameState {
    const state = createInitialGameState()
    state.mode = mode
    for (let r = 5; r < 10; r++) state.board[r][2] = 6
    state.board[8][3] = 7
    state.board[9][3] = 7
    state.fallingBlock = {
      value: 7,
      col: 2,
      row: 0,
      velocity: 5,
      cells: [
        { value: 7, dCol: 0, dRow: 0 },
        { value: 7, dCol: 1, dRow: 0 },
      ],
    }
    return state
  }

  it('TA143-01 (観点 7i-i, #148 適応): settle で初めて揃う 777 は通常の特別消去として判定され、7 が残ればランは続く', async () => {
    // Issue #148 適応: 777 の成立はもはやランを終了させない。ランが
    // 終わるのは全ての 7 が消えたときだけ。この盤面ではドミノのもう
    // 一方の 7 が col2 のスタック上に残るため、ランは続く。
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = settleSevenSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.tryHardDrop()
    await wait(10)

    // 777 は settle 後の接地盤面で判定され、通常の特別消去として
    // 消える (Issue #148)。スコアは Issue #166 の式: 7 連続 3 個の
    // 基本点 600 × 連鎖倍率 1 = 600 (旧式の 80 から再計算)。
    expect(state.score).toBe(600)
    expect(state.board[7][3]).toBeNull()
    expect(state.board[8][3]).toBeNull()
    expect(state.board[9][3]).toBeNull()
    // ドミノのもう一方の 7 が col2 のスタック上に残っている。
    expect(countSevens(state)).toBe(1)
    expect(state.board[4][2]).toBe(7)
    // 7 が残るためランは続き、次スポーンする。
    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(onGameOver).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA143-02 (観点 7i-ii): ロック位置では 777 でも、落下で崩れるならランは終了しない', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // row 4 に既存の 7 (col0) があり、col0 / col1 とも top row 5 のスタック。
    for (let r = 5; r < 10; r++) {
      state.board[r][0] = 6
      state.board[r][1] = 6
    }
    state.board[4][0] = 7
    // 横ドミノ (7, 7): ロック位置では row 4 に 7,7,7 が並ぶが、
    // (4,2) の 7 は空の col2 へ落ちて組み合わせが崩れる。
    state.fallingBlock = {
      value: 7,
      col: 1,
      row: 0,
      velocity: 5,
      cells: [
        { value: 7, dCol: 0, dRow: 0 },
        { value: 7, dCol: 1, dRow: 0 },
      ],
    }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.tryHardDrop()
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    // 消去自体が起きておらず、次スポーンして続く。
    expect(state.score).toBe(0)
    expect(state.fallingBlock).not.toBeNull()
    expect(state.board[4][0]).toBe(7)
    expect(state.board[4][1]).toBe(7)
    expect(state.board[4][2]).toBeNull()
    expect(state.board[9][2]).toBe(7)
  })

  it('TA143-03 (観点 7i-iii): scoreAttack では settle 後の 777 も通常消去で、ランは続く', async () => {
    // Issue #148: モードは timeAttack / scoreAttack の 2 種のみ
    // (旧 puzzle は廃止)。timeAttack での同シナリオは TA143-01 が固定する。
    for (const mode of ['scoreAttack'] as const) {
      const onTimeAttackComplete = vi.fn()
      const state = settleSevenSetup(mode)
      pb = new PlayerBoard({ onTimeAttackComplete }, null, {
        rng: () => 0,
        chainStepDelayMs: 0,
      })
      pb.initWithState(state)

      pb.tryHardDrop()
      await wait(10)

      expect(state.status).toBe('playing')
      expect(onTimeAttackComplete).not.toHaveBeenCalled()
      // 通常消去として加点され、次スポーンして続く (777 = 600、Issue #166)。
      expect(state.score).toBe(600)
      expect(state.chainCount).toBe(1)
      expect(state.fallingBlock).not.toBeNull()
      expect(state.board[8][3]).toBeNull()

      pb.destroy()
      pb = null
    }
  })
})

/**
 * 決着後の完全凍結 (Issue #200)。
 *
 * シングルでも、クリア / ゲームオーバーの決着後は盤面・スコア・
 * 経過時間・落下ブロック・連鎖数が一切変わらず、終了コールバックが
 * 再発火しないことを固定する。
 */
describe('PlayerBoard の決着後凍結 (Issue #200)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  it('P200-PB-07 [PRES]: タイムアタックのクリア後は elapsedMs を含めて完全に凍結する', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイを消化。
    await wait(10)
    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)

    const frozen = snapshot(state)
    for (let i = 0; i < 50; i++) pb.update(ticker(1000))
    pb.tryMove(1)
    pb.startFastFall()
    pb.tryHardDrop()
    pb.togglePause()
    await wait(50)
    for (let i = 0; i < 50; i++) pb.update(ticker(1000))

    expect(state).toEqual(frozen)
    expect(state.score).toBe(frozen.score)
    expect(state.elapsedMs).toBe(frozen.elapsedMs)
    expect(state.fallingBlock).toEqual(frozen.fallingBlock)
    expect(state.chainCount).toBe(frozen.chainCount)
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
  })

  it('P200-PB-08 [PRES]: 水面ルールの gameover 後ははみ出しセルを含めて完全に凍結する', async () => {
    const onGameOver = vi.fn()
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // 満杯の col4 の上に値 2 のはみ出しが残るトップアウト局面
    // (PlayerBoard.timeAttack の nonSevenOverflowSetup と同型)。
    state.board[9][0] = 3
    for (let r = 0; r < 10; r++) state.board[r][4] = 2
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    state.overflowCells = [{ value: 2, col: 4, row: -1 }]
    pb = new PlayerBoard({ onGameOver, onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.tryHardDrop()
    await wait(20)
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.overflowCells).toEqual([{ value: 2, col: 4, row: -1 }])

    const frozen = snapshot(state)
    for (let i = 0; i < 50; i++) pb.update(ticker(1000))
    pb.tryMove(1)
    pb.startFastFall()
    pb.tryHardDrop()
    pb.togglePause()
    await wait(50)
    for (let i = 0; i < 50; i++) pb.update(ticker(1000))

    expect(state).toEqual(frozen)
    expect(state.score).toBe(frozen.score)
    expect(state.elapsedMs).toBe(frozen.elapsedMs)
    expect(state.fallingBlock).toEqual(frozen.fallingBlock)
    expect(state.chainCount).toBe(frozen.chainCount)
    expect(state.overflowCells).toEqual([{ value: 2, col: 4, row: -1 }])
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })
})
