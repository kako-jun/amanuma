/**
 * BattleScene の一時停止オーバーレイ配線テスト (Issue #43)。
 *
 * 対戦のポーズ表示は盤面ごとではなくシーン全体を覆う 1 枚だけ。
 * 可視は両盤面の現在 status から駆動される (BattleScene.update /
 * initWithStates の syncPauseOverlay: どちらか一方でも paused なら
 * 表示)。本ファイルではオーバーレイを直接 setPaused で叩かず、
 * 各盤面の togglePause / status 経由でのみ状態を変えて固定する:
 * - 両盤面プレイ中は非表示。
 * - P1 / P2 のどちらか一方のポーズでも表示され、両方再開で消える。
 * - どちらかが 'paused' で始まる局面を initWithStates で初期化すると
 *   update 前から表示される。
 * - オーバーレイの実体はシーン全体でちょうど 1 つで、シーンの
 *   最前面 (最後の子) に載る。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { BattleScene } from './BattleScene'
import { PauseOverlay } from './PauseOverlay'
import { createInitialGameState, type GameState } from '../types/GameState'

function freshState(): GameState {
  return createInitialGameState()
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

/** シーンの全子孫から PauseOverlay の実体を集める。 */
function collectOverlays(root: unknown): PauseOverlay[] {
  const out: PauseOverlay[] = []
  const walk = (obj: unknown): void => {
    if (obj instanceof PauseOverlay) out.push(obj)
    const o = obj as { children?: unknown[] }
    for (const c of o.children ?? []) walk(c)
  }
  walk(root)
  return out
}

describe('BattleScene の一時停止オーバーレイ (Issue #43)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function makeScene(): BattleScene {
    scene = new BattleScene({ onP1Win: vi.fn(), onP2Win: vi.fn() })
    return scene
  }

  it('P43-B01: オーバーレイはシーン全体でちょうど 1 つだけ、シーンの最後の子 (最前面) に載り、両盤面プレイ中は非表示', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())

    expect(s.pauseOverlay).toBeInstanceOf(PauseOverlay)
    expect(collectOverlays(s)).toEqual([s.pauseOverlay])
    expect(s.pauseOverlay.parent).toBe(s)
    const children = s.children
    expect(children[children.length - 1]).toBe(s.pauseOverlay)

    expect(s.p1.getState()?.status).toBe('playing')
    expect(s.p2.getState()?.status).toBe('playing')
    expect(s.pauseOverlay.visible).toBe(false)
    expect(s.pauseOverlay.isPausedShown).toBe(false)
  })

  it('P43-B02: P1 だけがポーズしても update 経由で表示され、P1 の再開で消える', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())

    s.p1.togglePause()
    expect(s.p1.getState()?.status).toBe('paused')
    expect(s.p2.getState()?.status).toBe('playing')
    s.update(ticker(16))
    expect(s.pauseOverlay.isPausedShown).toBe(true)

    s.p1.togglePause()
    s.update(ticker(16))
    expect(s.pauseOverlay.visible).toBe(false)
    expect(s.pauseOverlay.isPausedShown).toBe(false)
  })

  it('P43-B03: P2 だけがポーズしても update 経由で表示され、P2 の再開で消える', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())

    s.p2.togglePause()
    expect(s.p2.getState()?.status).toBe('paused')
    expect(s.p1.getState()?.status).toBe('playing')
    s.update(ticker(16))
    expect(s.pauseOverlay.isPausedShown).toBe(true)

    s.p2.togglePause()
    s.update(ticker(16))
    expect(s.pauseOverlay.visible).toBe(false)
    expect(s.pauseOverlay.isPausedShown).toBe(false)
  })

  it('P43-B04: 片方だけ再開しても、もう片方がポーズ中なら表示は残る', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())

    s.p1.togglePause()
    s.p2.togglePause()
    s.update(ticker(16))
    expect(s.pauseOverlay.isPausedShown).toBe(true)

    s.p1.togglePause()
    s.update(ticker(16))
    expect(s.p1.getState()?.status).toBe('playing')
    expect(s.p2.getState()?.status).toBe('paused')
    expect(s.pauseOverlay.isPausedShown).toBe(true)

    s.p2.togglePause()
    s.update(ticker(16))
    expect(s.pauseOverlay.isPausedShown).toBe(false)
  })

  it('P43-B05: どちらかが paused で始まる局面を initWithStates で初期化すると、update 前から表示される', () => {
    const s = makeScene()
    const p2Paused = freshState()
    p2Paused.status = 'paused'
    s.initWithStates(freshState(), p2Paused)

    expect(s.pauseOverlay.visible).toBe(true)
    expect(s.pauseOverlay.isPausedShown).toBe(true)
    // 表示中も実体は 1 つのまま。
    expect(collectOverlays(s)).toEqual([s.pauseOverlay])
  })

  it('T342-14: pauseIfPlaying で両盤面 playing→paused になり表示される (Issue #342)', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())

    s.pauseIfPlaying()

    expect(s.p1.getState()?.status).toBe('paused')
    expect(s.p2.getState()?.status).toBe('paused')
    expect(s.pauseOverlay.isPausedShown).toBe(true)
  })

  it('T342-15: pauseIfPlaying は混合局面で playing の側だけ止め、終端の側は無変化 (Issue #342)', () => {
    const s = makeScene()
    const p2Over = freshState()
    p2Over.status = 'gameover'
    s.initWithStates(freshState(), p2Over)

    s.pauseIfPlaying()

    expect(s.p1.getState()?.status).toBe('paused')
    expect(s.p2.getState()?.status).toBe('gameover')
    // 片方でも paused なら表示される。
    expect(s.pauseOverlay.isPausedShown).toBe(true)
  })

  it('T342-16: pauseIfPlaying は既に paused の側を維持し、playing の側だけ新たに止める (Issue #342)', () => {
    const s = makeScene()
    const p1Paused = freshState()
    p1Paused.status = 'paused'
    s.initWithStates(p1Paused, freshState())

    s.pauseIfPlaying()

    // p1 は再開側へ倒れず維持、p2 は paused へ。
    expect(s.p1.getState()?.status).toBe('paused')
    expect(s.p2.getState()?.status).toBe('paused')
    expect(s.pauseOverlay.isPausedShown).toBe(true)
  })

  it('T342-17: pauseIfPlaying は凍結盤面 (freezeForResult) を触らず、非凍結の playing だけ止める (Issue #342)', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())
    // 決着後の勝者盤面を模す: status は playing のまま凍結されている。
    s.p1.freezeForResult()

    s.pauseIfPlaying()

    expect(s.p1.getState()?.status).toBe('playing')
    expect(s.p2.getState()?.status).toBe('paused')
    expect(s.pauseOverlay.isPausedShown).toBe(true)

    // 両方凍結なら、どちらも止まらず表示も出ない。
    s.destroy()
    const s2 = makeScene()
    s2.initWithStates(freshState(), freshState())
    s2.p1.freezeForResult()
    s2.p2.freezeForResult()
    s2.pauseIfPlaying()
    expect(s2.p1.getState()?.status).toBe('playing')
    expect(s2.p2.getState()?.status).toBe('playing')
    expect(s2.pauseOverlay.isPausedShown).toBe(false)
  })

  it('T342-18: pauseIfPlaying は両盤面とも終端では無変化で非表示 (Issue #342)', () => {
    const s = makeScene()
    const p1Over = freshState()
    p1Over.status = 'gameover'
    const p2Cleared = freshState()
    p2Cleared.status = 'cleared'
    s.initWithStates(p1Over, p2Cleared)

    s.pauseIfPlaying()

    expect(s.p1.getState()?.status).toBe('gameover')
    expect(s.p2.getState()?.status).toBe('cleared')
    expect(s.pauseOverlay.visible).toBe(false)
    expect(s.pauseOverlay.isPausedShown).toBe(false)
  })

  it('T342-19: pauseIfPlaying の表示は呼び出し直後 (update 前) に即時反映される (Issue #342)', () => {
    const s = makeScene()
    s.initWithStates(freshState(), freshState())
    expect(s.pauseOverlay.isPausedShown).toBe(false)

    s.pauseIfPlaying()

    // update を一切呼ばなくても、委譲時の syncPauseOverlay で表示される。
    expect(s.pauseOverlay.visible).toBe(true)
    expect(s.pauseOverlay.isPausedShown).toBe(true)
  })
})
