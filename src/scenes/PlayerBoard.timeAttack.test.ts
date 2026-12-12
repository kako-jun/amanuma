/**
 * タイムアタック / スコアアタックの PlayerBoard 統合テスト (Issue #108)。
 *
 * - タイムアタック: 777 を形成する消去ステップでランが終了する
 *   (status='cleared'、onTimeAttackComplete 発火、次スポーンなし)。
 * - お題モードで同じ消去をしても終了しない (モード直交性)。
 * - 経過時間は playing の間だけ進み、ポーズで止まる。
 * 連鎖は chainStepDelayMs=0 の DI で即時完了させる (既存テストと同じ流儀)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { PlayerBoard } from './PlayerBoard'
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

/**
 * col2 の row7/row8 に 7 があり、落下中の 7 が row6 に着地すると
 * 縦に 777 が成立する盤面。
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

describe('PlayerBoard のゲームモード (Issue #108)', () => {
  let pb: PlayerBoard | null = null
  afterEach(() => {
    if (pb && !pb.destroyed) pb.destroy()
    pb = null
  })

  it('TA-01: タイムアタックで 777 を成立させるとランが終了する', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = sevenSetup('timeAttack')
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
    // 777 は消えている。
    expect(state.board[7][2]).toBeNull()
    expect(state.board[8][2]).toBeNull()
  })

  it('TA-02: お題モードで同じ 777 消去をしても終了せず、次スポーンして続く', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('puzzle')
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-03: スコアアタックで 777 消去をしても終了しない (エンドレス)', async () => {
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

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-04: タイムアタックで 777 でない消去では終了しない', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = createInitialGameState()
    state.mode = 'timeAttack'
    // 3+4 の通常消去が着地で成立する盤面。
    state.board[9][0] = 3
    state.fallingBlock = { value: 4, col: 1, row: 9, velocity: 0 }
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.score).toBeGreaterThan(0)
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
   * お邪魔 settle で 777 が成立する盤面 (TD108-VS-02 の単盤版)。
   * col2 は 7,7,3,(空),7。値 4 のお邪魔が col3 の row7 に落ちると
   * row7 の 3+4 が消え、重力で col2 の 7 が縦に 3 つ揃う。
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

  it('TD108-777-01: 777 が連鎖 2 段目で初めて成立してもランが終了する', async () => {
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
    // スコアは両ステップ分 (Issue #166): 1 段目 2 個グループ 80、
    // 2 段目 777 の 600 × 連鎖倍率 3 = 1800。合計 1880。
    expect(state.score).toBe(1880)
    // 3 段目には進まず、次スポーンもしない。
    expect(state.fallingBlock).toBeNull()
  })

  it('TD108-777-02: 777 と水面超過が同じ連鎖で起きると 777 達成が優先される', async () => {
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

  it('TD108-777-03: 777 でない消去 + 残るはみ出しでは gameover になる', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = nonSevenOverflowSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })

  it('TD108-777-10: スコアアタックはトップアウトでランが終了する', async () => {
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

    // 777 は消えるがランは終わらず、残ったはみ出しで gameover。
    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
  })

  it('TD108-777-11: お題モードで 777 消去 + はみ出しが残れば gameover になる', async () => {
    const onGameOver = vi.fn()
    const state = overflowSevenSetup('puzzle')
    pb = new PlayerBoard({ onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
  })

  it('TD108-VS-02 (単盤版): 保留お邪魔の settle 連鎖で 777 が成立すると終了する', async () => {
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

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('TD108-SER-05: 再開したタイムアタック state で 777 を達成でき、経過時間を引き継ぐ', async () => {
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

  it('TD108-SER-05 (旧形式): モード項目が無い state の 777 消去ではランは終わらない', async () => {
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

    // 既定モード (お題) として扱われ、777 が消えても続行する。
    expect(restored.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(restored.fallingBlock).not.toBeNull()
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

  it('TD108-TIME-01: 経過時間は 777 達成の瞬間に凍結される', async () => {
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

  it('TD108-TIME-02: 経過時間は連鎖解決中も進み、達成後に凍結される', async () => {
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

  it('TD108-TIME-03: タイムアタックのトップアウトでは経過時間が凍結される', async () => {
    const onTimeAttackComplete = vi.fn()
    const onGameOver = vi.fn()
    const state = nonSevenOverflowSetup('timeAttack')
    pb = new PlayerBoard({ onTimeAttackComplete, onGameOver }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('gameover')
    expect(onGameOver).toHaveBeenCalledTimes(1)
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    const frozen = state.elapsedMs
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

  it('TD108-DIFF-06: 難易度は物理にも得点にも影響しない', async () => {
    // 物理: 同一初期状態で easy / hard とも落下行と速度が毎フレーム一致。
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
      for (let i = 0; i < 5; i++) {
        easyBoard.update(ticker(16))
        hardBoard.update(ticker(16))
        expect(hardState.fallingBlock?.row).toBe(easyState.fallingBlock?.row)
        expect(hardState.fallingBlock?.velocity).toBe(
          easyState.fallingBlock?.velocity
        )
      }
    } finally {
      easyBoard.destroy()
      hardBoard.destroy()
    }

    // 得点: TA-01 と同じ 777 盤面で、終了・スコア・通知回数が一致。
    const results: { score: number; calls: number; status: string }[] = []
    for (const difficulty of ['easy', 'hard'] as const) {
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
        for (let i = 0; i < 40; i++) board.update(ticker(16)) // Issue #141: ロックディレイを消化。
        await wait(20)
        results.push({
          score: s.score,
          calls: onTimeAttackComplete.mock.calls.length,
          status: s.status,
        })
      } finally {
        board.destroy()
      }
    }
    expect(results[0].status).toBe('cleared')
    expect(results[1]).toEqual(results[0])
  })

  it('TD108-DIFF-07: スコアアタック + hard でも 777 盤面は続行する', async () => {
    const onTimeAttackComplete = vi.fn()
    const state = sevenSetup('scoreAttack')
    state.difficulty = 'hard'
    pb = new PlayerBoard({ onTimeAttackComplete }, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    pb.initWithState(state)

    pb.update(ticker(16))
    for (let i = 0; i < 40; i++) pb.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(20)

    expect(state.status).toBe('playing')
    expect(onTimeAttackComplete).not.toHaveBeenCalled()
    expect(state.fallingBlock).not.toBeNull()
  })

  it('TA-05: 経過時間は playing の間だけ進み、ポーズ中は止まる', () => {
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
 * タイムアタック 777 とピース崩壊の相互作用 (Issue #143)。
 *
 * 777 の判定は settle 後の接地盤面に対してのみ行われる: 落下で初めて
 * 揃う 777 はランを終了させ、ロック位置では揃っていても落下で崩れる
 * 777 は終了させない。他モードでは settle 後の 777 も通常消去である。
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

  it('TA143-01 (観点 7i-i): settle で初めて揃う 777 はタイムアタックのランを終了させる', async () => {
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

    expect(state.status).toBe('cleared')
    expect(onTimeAttackComplete).toHaveBeenCalledTimes(1)
    expect(onGameOver).not.toHaveBeenCalled()
    // 終了後は次スポーンしない。
    expect(state.fallingBlock).toBeNull()
    // 777 は消去されている (Issue #166: 7 連続 3 個の基本点 = 600)。
    expect(state.score).toBe(600)
    expect(state.board[7][3]).toBeNull()
    expect(state.board[8][3]).toBeNull()
    expect(state.board[9][3]).toBeNull()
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

  it('TA143-03 (観点 7i-iii): puzzle / scoreAttack では settle 後の 777 も通常消去で、ランは続く', async () => {
    for (const mode of ['puzzle', 'scoreAttack'] as const) {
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
