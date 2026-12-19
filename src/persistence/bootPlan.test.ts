/**
 * planBootRestore のユニットテスト (Issue #133 / #372)。
 *
 * 検証観点:
 * - 起動プランは `pendingContinue` / `continueFromUrl` のみで構成される
 *   (タイトル表示は呼び出し側の固定挙動で、プランのフィールドではない)。
 * - Issue #372 で候補の型は ResumeSave になった。ローカル候補は検証済み
 *   ResumeSave がそのまま候補になる。
 * - URL `?state=` 候補は従来通り単一 GameState で、single 相当として
 *   包まれてローカル候補より優先される。終端の URL 候補は採用されない。
 * - continueFromUrl は URL 候補が実際に採用されたときだけ true。
 */
import { describe, expect, it } from 'vitest'
import { planBootRestore } from './bootPlan'
import { createInitialGameState, type GameState } from '../types/GameState'
import {
  GAME_STATE_FORMAT_VERSION,
  deserializeGameState,
  serializeGameState,
} from './gameStateCodec'
import { deserializeResumeSave, serializeResumeSave } from './resumeCodec'
import {
  makeBattleSave,
  makeProblemBattleSave,
  makeProblemSingleSave,
} from './resumeFixtures'
import type { ResumeSave } from './resumeCodec'
import { emptyKifuRecorderSnapshot } from '../kifu/recorder'
import { gameModeOf, isTimeAttack } from '../game/mode'

function stateWithStatus(status: GameState['status']): GameState {
  return { ...createInitialGameState(), status }
}

function singleSave(status: GameState['status'] = 'playing'): ResumeSave {
  return {
    kind: 'single',
    state: stateWithStatus(status),
    kifu: emptyKifuRecorderSnapshot(),
  }
}

describe('planBootRestore (Issue #133 / #372)', () => {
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

  it('BP-02: localStorage の ResumeSave 候補は pendingContinue になる (自動開始はしない)', () => {
    const local = singleSave('playing')
    const plan = planBootRestore(null, local)
    expect(plan.pendingContinue).toBe(local)
    expect(plan.continueFromUrl).toBe(false)
  })

  it('BP-03: paused の single save も候補になる', () => {
    const local = singleSave('paused')
    expect(planBootRestore(null, local).pendingContinue).toBe(local)
  })

  it('BP-04: 終端状態の URL 候補は pendingContinue にならない (終端 save は codec が棄却済み)', () => {
    for (const status of ['cleared', 'gameover'] as const) {
      const plan = planBootRestore(stateWithStatus(status), null)
      expect(plan.pendingContinue).toBeNull()
      expect(plan.continueFromUrl).toBe(false)
    }
  })

  it('BP-05: URL 候補が localStorage 候補より優先され、single 相当として包まれる', () => {
    const url = stateWithStatus('playing')
    const local = singleSave('playing')
    const plan = planBootRestore(url, local)
    expect(plan.pendingContinue?.kind).toBe('single')
    if (plan.pendingContinue?.kind === 'single') {
      expect(plan.pendingContinue.state).toBe(url)
    }
    expect(plan.continueFromUrl).toBe(true)
  })

  it('BP-06: URL 候補が終端なら localStorage 候補にフォールバックし、continueFromUrl は立たない', () => {
    const url = stateWithStatus('gameover')
    const local = singleSave('playing')
    const plan = planBootRestore(url, local)
    expect(plan.pendingContinue).toBe(local)
    expect(plan.continueFromUrl).toBe(false)
  })

  it('BP-08: URL の paused 候補も pendingContinue になり、continueFromUrl が立つ (TC133-06)', () => {
    const url = stateWithStatus('paused')
    const plan = planBootRestore(url, null)
    expect(plan.pendingContinue?.kind).toBe('single')
    expect(plan.continueFromUrl).toBe(true)
  })

  it('SAVE-06: mode=puzzle の旧セーブは URL 候補として復元候補になり、読み替え後は timeAttack として扱われる', () => {
    // 生の v3 エンベロープ (codec テストの encodeRaw と同じ流儀)。
    // Issue #372 以降、旧 GameState エンベロープはレジュームスロット
    // としては読み捨てられるため、本回帰は `?state=` / GameState codec
    // 側の話として URL 候補経由で固定する。
    const raw = encodeURIComponent(
      JSON.stringify({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...createInitialGameState(), mode: 'puzzle' },
      })
    )
    const restored = deserializeGameState(raw)
    expect(restored).not.toBeNull()
    if (!restored) return
    expect(restored.mode).toBe('timeAttack')

    const plan = planBootRestore(restored, null)
    expect(plan.pendingContinue?.kind).toBe('single')
    if (plan.pendingContinue?.kind === 'single') {
      expect(gameModeOf(plan.pendingContinue.state)).toBe('timeAttack')
      expect(isTimeAttack(plan.pendingContinue.state)).toBe(true)
    }
    // 注: main.ts の bootstrap 自体はこのハーネスでは振る舞いテスト
    // できないため、復元時のラン選択が gameModeOf 経由であることは
    // main.test.ts の静的ガード (TD148-S01) が固定する。
  })

  it('BP-07: URL 候補が終端でローカル候補も無ければ pendingContinue は null', () => {
    const plan = planBootRestore(stateWithStatus('cleared'), null)
    expect(plan.pendingContinue).toBeNull()
    expect(plan.continueFromUrl).toBe(false)
  })

  it('L-01: 妥当な save は 4 variant のどれでも候補として返るだけ (タイトル着地・自動開始なし)', () => {
    const locals: ResumeSave[] = [
      singleSave('playing'),
      makeProblemSingleSave(),
      makeBattleSave(),
      makeProblemBattleSave(),
    ]
    for (const local of locals) {
      const plan = planBootRestore(null, local)
      // プランは候補と由来フラグのみで構成され、開始指示を持たない。
      expect(Object.keys(plan).sort()).toEqual([
        'continueFromUrl',
        'pendingContinue',
      ])
      expect(plan.pendingContinue).toBe(local)
      expect(plan.pendingContinue?.kind).toBe(local.kind)
      expect(plan.continueFromUrl).toBe(false)
    }
  })

  it('L-04 / C-04: 終端を含む手作り save と旧形式は load 相当で null になり候補化されない', () => {
    // 終端 state を含む save は codec が棄却する (B-06) ため候補にならない。
    const terminal = deserializeResumeSave(
      serializeResumeSave(singleSave('gameover'))
    )
    expect(terminal).toBeNull()
    expect(planBootRestore(null, terminal).pendingContinue).toBeNull()
    // 旧形式 (GameState エンベロープ) も resume としては棄却され候補なし。
    const legacy = deserializeResumeSave(
      serializeGameState(stateWithStatus('playing'))
    )
    expect(legacy).toBeNull()
    expect(planBootRestore(null, legacy).pendingContinue).toBeNull()
  })

  it('L-03 (純粋性): プラン決定は I/O を持たず、URL 優先でもローカル候補オブジェクトを書き換えない', () => {
    const local = singleSave('playing')
    const before = JSON.stringify(local)
    const plan = planBootRestore(stateWithStatus('playing'), local)
    expect(plan.continueFromUrl).toBe(true)
    expect(JSON.stringify(local)).toBe(before)
    // 本テストファイルは node 環境 (localStorage 不在) で動くため、
    // プラン関数がストレージへ触れれば例外になること自体が純粋性の証拠。
    expect(typeof localStorage).toBe('undefined')
  })
})
