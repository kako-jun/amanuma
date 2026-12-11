/**
 * planBootRestore のユニットテスト (Issue #133)。
 *
 * 検証観点:
 * - 起動プランは `pendingContinue` / `continueFromUrl` のみで構成される
 *   (タイトル表示は呼び出し側の固定挙動で、プランのフィールドではない)。
 * - 再開可能な候補 (status 'playing' / 'paused') だけが pendingContinue になる。
 * - 終端状態 (cleared / gameover) や不正で弾かれた候補は pendingContinue にならない。
 * - 優先順位は URL → localStorage (pickResumableState の規則を再利用)。
 * - continueFromUrl は URL 候補が実際に採用されたときだけ true。
 */
import { describe, expect, it } from 'vitest'
import { planBootRestore } from './bootPlan'
import { createInitialGameState, type GameState } from '../types/GameState'

function stateWithStatus(status: GameState['status']): GameState {
  return { ...createInitialGameState(), status }
}

describe('planBootRestore (Issue #133)', () => {
  it('BP-01: 候補が無ければ pendingContinue は null', () => {
    const plan = planBootRestore(null, null)
    expect(plan).not.toHaveProperty('showTitle')
    expect(Object.keys(plan).sort()).toEqual([
      'continueFromUrl',
      'pendingContinue',
    ])
    expect(plan.pendingContinue).toBeNull()
    expect(plan.continueFromUrl).toBe(false)
  })

  it('BP-02: localStorage の playing 候補は pendingContinue になる (自動開始はしない)', () => {
    const local = stateWithStatus('playing')
    const plan = planBootRestore(null, local)
    expect(plan.pendingContinue).toBe(local)
    expect(plan.continueFromUrl).toBe(false)
  })

  it('BP-03: paused も再開可能として pendingContinue になる', () => {
    const local = stateWithStatus('paused')
    expect(planBootRestore(null, local).pendingContinue).toBe(local)
  })

  it('BP-04: 終端状態 (cleared / gameover) は pendingContinue にならない', () => {
    for (const status of ['cleared', 'gameover'] as const) {
      const plan = planBootRestore(null, stateWithStatus(status))
      expect(plan.pendingContinue).toBeNull()
      expect(plan.continueFromUrl).toBe(false)
    }
  })

  it('BP-05: URL 候補が localStorage 候補より優先され、continueFromUrl が立つ', () => {
    const url = stateWithStatus('playing')
    const local = stateWithStatus('playing')
    const plan = planBootRestore(url, local)
    expect(plan.pendingContinue).toBe(url)
    expect(plan.continueFromUrl).toBe(true)
  })

  it('BP-06: URL 候補が終端なら localStorage 候補にフォールバックし、continueFromUrl は立たない', () => {
    const url = stateWithStatus('gameover')
    const local = stateWithStatus('playing')
    const plan = planBootRestore(url, local)
    expect(plan.pendingContinue).toBe(local)
    expect(plan.continueFromUrl).toBe(false)
  })

  it('BP-08: URL の paused 候補も pendingContinue になり、continueFromUrl が立つ (TC133-06)', () => {
    const url = stateWithStatus('paused')
    const plan = planBootRestore(url, null)
    expect(plan.pendingContinue).toBe(url)
    expect(plan.continueFromUrl).toBe(true)
  })

  it('BP-07: 両候補とも終端なら pendingContinue は null', () => {
    const plan = planBootRestore(
      stateWithStatus('cleared'),
      stateWithStatus('gameover')
    )
    expect(plan.pendingContinue).toBeNull()
    expect(plan.continueFromUrl).toBe(false)
  })
})
