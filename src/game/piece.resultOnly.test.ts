/**
 * 結果のみで判定する回転 (Issue #141) の純粋関数テスト。
 *
 * `rotateFallingBlock` は回転後の最終セル配置に対してだけ衝突判定し、
 * 回転途中の掃引経路 (中間姿勢) は一切判定しない。中間姿勢では固定済み
 * ブロックと重なる軌道でも、最終セルが全て空なら回転は成功する。
 */
import { describe, expect, it } from 'vitest'
import { rotateFallingBlock } from './piece'
import { createInitialGameState, type GameState } from '../types/GameState'

describe('rotateFallingBlock の結果のみ判定 (Issue #141)', () => {
  it('ROT-V01: 掃引中間姿勢が固定済みペグと重なる軌道でも、最終セルが空なら回転が成功する', () => {
    const state: GameState = createInitialGameState()
    // 縦ドミノ (アンカー (2,5)、もう 1 セルは (2,6))。
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 5,
      velocity: 1.5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
      ],
    }
    // ペグ: CCW 回転で下セルが (2,6) → (3,5) へ移る際、その掃引軌道の
    // 対角セル (3,6) に固定済みブロックを置く。最終セル (2,5) / (3,5)
    // とは重ならない。
    state.board[6][3] = 5

    expect(rotateFallingBlock(state, 'left')).toBe(true)

    // キック 0 の結果配置そのもの (列は動かない)。
    expect(state.fallingBlock?.col).toBe(2)
    expect(state.fallingBlock?.cells).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
    ])
    // 行と速度は回転で触られない。
    expect(state.fallingBlock?.row).toBe(5)
    expect(state.fallingBlock?.velocity).toBe(1.5)
    // ペグはそのまま残っている。
    expect(state.board[6][3]).toBe(5)
  })

  it('ROT-V01b: 最終セルのいずれかがペグと重なる場合は、軌道が空でも回転は失敗する', () => {
    const state: GameState = createInitialGameState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 5,
      velocity: 1.5,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
      ],
    }
    // 最終セル (3,5) 自体を塞ぐ。キック -1 の先 (1,5) / (2,5) は
    // アンカーセル (2,5) と重なるため成立せず、キック +1 の先も
    // (3,5) を含むため全キック失敗になる配置として、(1,5) も塞ぐ。
    state.board[5][3] = 5
    state.board[5][1] = 6
    const before = JSON.stringify(state.fallingBlock)

    expect(rotateFallingBlock(state, 'left')).toBe(false)
    expect(JSON.stringify(state.fallingBlock)).toBe(before)
  })
})
