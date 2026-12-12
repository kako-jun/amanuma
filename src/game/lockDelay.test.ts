/**
 * ロックディレイの純粋関数テスト (Issue #141)。
 *
 * - 着地判定 (`isPieceGrounded`) は従来の即時固定パスと同じ条件
 *   (findLandingRow が求まり、アンカー行が着地行以上)。
 * - タイマーは「着地で始動 (着地 step の delta も数える) → 減算 → 満了」、
 *   浮けばキャンセル、接地中の操作成功で全量リセット (上限なし)。
 * - 復元導出は着地済みなら全量 (安全側)。
 */
import { describe, expect, it } from 'vitest'
import {
  LOCK_DELAY_MS,
  isPieceGrounded,
  lockDelayOnRestore,
  refreshLockDelayOnAction,
  stepLockDelay,
} from './lockDelay'
import { createInitialGameState, type GameState } from '../types/GameState'

/** 空盤面 + 指定位置の落下ブロック (1 セル) の state。 */
function fallingState(row: number, col = 2): GameState {
  const state = createInitialGameState()
  state.fallingBlock = { value: 1, col, row, velocity: 0 }
  return state
}

describe('LOCK_DELAY_MS', () => {
  it('LD-P01: 500ms (テトリス系の標準的な長さ) で、単一定数として公開される', () => {
    expect(LOCK_DELAY_MS).toBe(500)
  })
})

describe('isPieceGrounded', () => {
  it('LD-P02: 空盤面の最下段 (row=9) では着地している', () => {
    expect(isPieceGrounded(fallingState(9))).toBe(true)
  })

  it('LD-P03: 空中 (row=5) では着地していない', () => {
    expect(isPieceGrounded(fallingState(5))).toBe(false)
  })

  it('LD-P04: スタックの 1 つ上では着地し、その上では着地しない', () => {
    const state = fallingState(8)
    state.board[9][2] = 3
    expect(isPieceGrounded(state)).toBe(true)
    state.fallingBlock!.row = 7.5
    expect(isPieceGrounded(state)).toBe(false)
  })

  it('LD-P05: fallingBlock が無ければ false', () => {
    const state = createInitialGameState()
    state.fallingBlock = null
    expect(isPieceGrounded(state)).toBe(false)
  })
})

describe('stepLockDelay', () => {
  it('LD-P06: 着地した step でタイマーが始動し、その step の delta も残りから引かれる', () => {
    const step = stepLockDelay(fallingState(9), null, 16)
    expect(step).toEqual({
      remainingMs: LOCK_DELAY_MS - 16,
      justGrounded: true,
      expired: false,
    })
  })

  it('LD-P06b: 着地 step の delta が全量以上でも残りは 0 で止まり、満了は次の step で返る', () => {
    const first = stepLockDelay(fallingState(9), null, 600)
    expect(first).toEqual({
      remainingMs: 0,
      justGrounded: true,
      expired: false,
    })
    const second = stepLockDelay(fallingState(9), first.remainingMs, 16)
    expect(second).toEqual({
      remainingMs: null,
      justGrounded: false,
      expired: true,
    })
  })

  it('LD-P07: 始動済みは deltaMs ぶん減る', () => {
    const step = stepLockDelay(fallingState(9), LOCK_DELAY_MS, 100)
    expect(step).toEqual({
      remainingMs: LOCK_DELAY_MS - 100,
      justGrounded: false,
      expired: false,
    })
  })

  it('LD-P08: 残りが尽きたら expired (残りは null に戻る)', () => {
    const step = stepLockDelay(fallingState(9), 100, 100)
    expect(step).toEqual({
      remainingMs: null,
      justGrounded: false,
      expired: true,
    })
  })

  it('LD-P09: 浮いている間はタイマーがキャンセルされ、満了もしない', () => {
    const step = stepLockDelay(fallingState(5), 100, 1000)
    expect(step).toEqual({
      remainingMs: null,
      justGrounded: false,
      expired: false,
    })
  })

  it('LD-P10: fallingBlock が無ければキャンセル扱い', () => {
    const state = createInitialGameState()
    state.fallingBlock = null
    const step = stepLockDelay(state, 100, 16)
    expect(step).toEqual({
      remainingMs: null,
      justGrounded: false,
      expired: false,
    })
  })

  it('LD-P11: 異常な deltaMs (負・NaN) ではタイマーが進まない', () => {
    expect(stepLockDelay(fallingState(9), 100, -50).remainingMs).toBe(100)
    expect(stepLockDelay(fallingState(9), 100, NaN).remainingMs).toBe(100)
  })

  it('LD-P12: 通し — 始動 → 減算 → 満了の遷移が LOCK_DELAY_MS 分の delta で起きる', () => {
    const state = fallingState(9)
    let remaining: number | null = null
    let expiredAt = -1
    let elapsed = 0
    for (let i = 0; i < 100; i++) {
      const step = stepLockDelay(state, remaining, 16)
      remaining = step.remainingMs
      elapsed += 16
      if (step.expired) {
        expiredAt = elapsed
        break
      }
    }
    // 着地 step の delta も数えるため、満了は 500ms を 16ms step で
    // 消化し切る 32 step 目 (512ms) に起きる。
    expect(expiredAt).toBeGreaterThan(LOCK_DELAY_MS)
    expect(expiredAt).toBeLessThanOrEqual(LOCK_DELAY_MS + 16)
  })
})

describe('refreshLockDelayOnAction', () => {
  it('LD-P13: 接地中の操作成功で全量へリセットされる', () => {
    expect(refreshLockDelayOnAction(fallingState(9), 120)).toBe(LOCK_DELAY_MS)
  })

  it('LD-P14: 操作で浮いたらキャンセルされる', () => {
    expect(refreshLockDelayOnAction(fallingState(5), 120)).toBeNull()
  })

  it('LD-P15: タイマーが動いていなければ null のまま (始動は stepLockDelay の責務)', () => {
    expect(refreshLockDelayOnAction(fallingState(9), null)).toBeNull()
  })
})

describe('lockDelayOnRestore', () => {
  it('LD-P16: 着地済みのピースは全量で再開する (安全側)', () => {
    expect(lockDelayOnRestore(fallingState(9))).toBe(LOCK_DELAY_MS)
  })

  it('LD-P17: 浮いているピース / ピース無しでは null', () => {
    expect(lockDelayOnRestore(fallingState(5))).toBeNull()
    const state = createInitialGameState()
    state.fallingBlock = null
    expect(lockDelayOnRestore(state)).toBeNull()
  })
})
