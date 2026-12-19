/**
 * GameScene の一時停止オーバーレイ配線テスト (Issue #43)。
 *
 * オーバーレイの可視はキーハンドラから直接ではなく盤面 (PlayerBoard)
 * の現在 status から駆動される (GameScene.update / initWithState の
 * syncPauseOverlay)。そのため本ファイルではオーバーレイを直接
 * setPaused で叩かず、盤面の togglePause / status 経由でのみ状態を
 * 変え、表示が追従することを固定する:
 * - プレイ中は非表示、ポーズで表示、再開で再び非表示。
 * - 'paused' で保存された局面を initWithState で復元すると、
 *   update を待たず初期化直後から表示される。
 * - 重なり順の契約: 表示中はオーバーレイが盤面の最前面 (最後の子)。
 *   非表示の初期状態だけでなくポーズ→再開の後も、ニキシー管スコア
 *   表示が最後の子に戻る (QA109-35 の不変条件と両立すること)。
 *
 * PauseOverlay 自体の単体挙動は PauseOverlay.test.ts /
 * PauseOverlay.assets.test.ts が固定する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { GameScene } from './GameScene'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { PauseOverlay } from './PauseOverlay'
import { createInitialGameState, type GameState } from '../types/GameState'

function freshState(): GameState {
  return createInitialGameState()
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

/** private scoreDisplay へアクセスするための補助 (GameScene.test.ts と同じ)。 */
function scoreDisplayOf(scene: GameScene): NixieScoreDisplay {
  return (scene as unknown as { scoreDisplay: NixieScoreDisplay }).scoreDisplay
}

describe('GameScene の一時停止オーバーレイ (Issue #43)', () => {
  let scene: GameScene | null = null

  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  it('P43-G01: オーバーレイは盤面の子として 1 つだけ載り、プレイ中は非表示で、スコア表示が盤面の最後の子 (QA109-35 と両立)', () => {
    scene = new GameScene(null)
    scene.initWithState(freshState())

    expect(scene.pauseOverlay).toBeInstanceOf(PauseOverlay)
    expect(scene.pauseOverlay.parent).toBe(scene.board)
    const overlays = scene.board.children.filter(c => c instanceof PauseOverlay)
    expect(overlays).toEqual([scene.pauseOverlay])

    expect(scene.board.getState()?.status).toBe('playing')
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
    // 非表示の間は重なり順を主張しない: 最後の子はスコア表示のまま。
    const children = scene.board.children
    expect(children[children.length - 1]).toBe(scoreDisplayOf(scene))
  })

  it('P43-G02: 盤面がポーズに入ると update 経由で表示され、オーバーレイが盤面の最前面 (最後の子) になる', () => {
    scene = new GameScene(null)
    scene.initWithState(freshState())

    scene.board.togglePause()
    expect(scene.board.getState()?.status).toBe('paused')
    scene.update(ticker(16))

    expect(scene.pauseOverlay.visible).toBe(true)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)
    const children = scene.board.children
    expect(children[children.length - 1]).toBe(scene.pauseOverlay)
  })

  it('P43-G03: 再開すると update 経由で再び非表示になり、盤面の最後の子はスコア表示に戻る (QA109-35)', () => {
    scene = new GameScene(null)
    scene.initWithState(freshState())

    scene.board.togglePause()
    scene.update(ticker(16))
    expect(scene.pauseOverlay.isPausedShown).toBe(true)
    // 前提: ポーズ中はオーバーレイが最後の子 (最前面) に来ている。
    // ここから togglePause + update のみで再開する (initWithState を
    // 挟むとそちらがスコア表示を末尾へ戻してしまい、再開経路の
    // 復帰漏れを覆い隠すため、再初期化は経由しない)。
    let children = scene.board.children
    expect(children[children.length - 1]).toBe(scene.pauseOverlay)

    scene.board.togglePause()
    expect(scene.board.getState()?.status).toBe('playing')
    scene.update(ticker(16))
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
    // 非表示に戻ったら重なり順も元通り: 最後の子はスコア表示で、
    // オーバーレイは最後の子ではない (盤面の子のまま残る)。
    children = scene.board.children
    expect(children[children.length - 1]).toBe(scoreDisplayOf(scene))
    expect(children[children.length - 1]).not.toBe(scene.pauseOverlay)
    expect(scene.pauseOverlay.parent).toBe(scene.board)
  })

  it('P43-G04: paused で保存された局面を initWithState で復元すると、update 前から表示され最前面に来る', () => {
    scene = new GameScene(null)
    const restored = freshState()
    restored.status = 'paused'
    scene.initWithState(restored)

    // update を一切呼ばなくても、初期化時の同期で表示される。
    expect(scene.pauseOverlay.visible).toBe(true)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)
    const children = scene.board.children
    expect(children[children.length - 1]).toBe(scene.pauseOverlay)
  })

  it('T342-11: pauseIfPlaying で playing→paused になり、update を回さなくても即座に表示される (Issue #342)', () => {
    scene = new GameScene(null)
    scene.initWithState(freshState())
    expect(scene.pauseOverlay.isPausedShown).toBe(false)

    scene.pauseIfPlaying()

    expect(scene.board.getState()?.status).toBe('paused')
    // 委譲先がその場で syncPauseOverlay するため、次フレームを待たない。
    expect(scene.pauseOverlay.visible).toBe(true)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)
  })

  it('T342-12: pauseIfPlaying は既に paused の局面を維持し、表示もそのまま (Issue #342)', () => {
    scene = new GameScene(null)
    const paused = freshState()
    paused.status = 'paused'
    scene.initWithState(paused)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)

    scene.pauseIfPlaying()

    // 再開側へ倒れず、表示も維持される。
    expect(scene.board.getState()?.status).toBe('paused')
    expect(scene.pauseOverlay.visible).toBe(true)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)
  })

  it('T342-13: pauseIfPlaying は state なし (未初期化) では例外なく無変化でオーバーレイ非表示 (Issue #342)', () => {
    scene = new GameScene(null)
    expect(scene.getState()).toBeNull()
    expect(() => scene!.pauseIfPlaying()).not.toThrow()
    expect(scene.getState()).toBeNull()
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
  })

  it('T342-34: pauseIfPlaying は終端局面 (gameover) では無変化でオーバーレイ非表示 (Issue #342)', () => {
    scene = new GameScene(null)
    const over = freshState()
    over.status = 'gameover'
    scene.initWithState(over)
    scene.pauseIfPlaying()
    expect(scene.board.getState()?.status).toBe('gameover')
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
  })

  it('T342-35: pauseIfPlaying は終端局面 (cleared) では無変化でオーバーレイ非表示 (Issue #342)', () => {
    scene = new GameScene(null)
    const cleared = freshState()
    cleared.status = 'cleared'
    scene.initWithState(cleared)
    scene.pauseIfPlaying()
    expect(scene.board.getState()?.status).toBe('cleared')
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
  })

  it('P43-G05: プレイ中局面の復元・再初期化では表示されない (前局面のポーズ表示を持ち越さない)', () => {
    scene = new GameScene(null)
    const paused = freshState()
    paused.status = 'paused'
    scene.initWithState(paused)
    expect(scene.pauseOverlay.isPausedShown).toBe(true)

    scene.initWithState(freshState())
    expect(scene.pauseOverlay.visible).toBe(false)
    expect(scene.pauseOverlay.isPausedShown).toBe(false)
    // 再初期化後の最後の子はスコア表示に戻る (QA109-35)。
    const children = scene.board.children
    expect(children[children.length - 1]).toBe(scoreDisplayOf(scene))
  })
})
