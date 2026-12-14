/**
 * Issue #42 の表示器・シーン配線テスト (独立テスト役が追加)。
 *
 * 実装側の N42-01〜04 は純粋関数 (scoreDisplay.ts) だけを固定して
 * おり、NixieScoreDisplay の setChainCount / setRemainingTargets の
 * 表示切替と、GameScene / BattleScene が state.chainCount と
 * countSevens を実際に表示器へ渡す配線にはテストが無かった。
 * 本ファイルはその 2 層を既存テストと同じ流儀 (jsdom フォール
 * バック + private アクセス補助 + artwork 偽テクスチャ) で固定する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Container, Text, Texture, Ticker } from 'pixi.js'
import { NixieScoreDisplay, type NixieTextureSet } from './NixieScoreDisplay'
import { GameScene } from './GameScene'
import { BattleScene } from './BattleScene'
import { nixieUnitLayout } from '../game/scoreDisplay'
import { createInitialGameState, type GameState } from '../types/GameState'

function fakeTexture(label: string): Texture {
  return {
    label,
    width: 96,
    height: 144,
    frame: { x: 0, y: 0, width: 96, height: 144 },
    orig: { x: 0, y: 0, width: 96, height: 144 },
    rotate: 0,
    dynamic: false,
  } as unknown as Texture
}

function artworkTextures(): NixieTextureSet {
  return {
    digits: Array.from({ length: 10 }, (_, i) => fakeTexture(`digit-${i}`)),
    plus: fakeTexture('plus'),
    colon: fakeTexture('colon'),
  }
}

interface DisplayInternals {
  fallbackChain: Text | null
  fallbackTargets: Text | null
  chainRow: { container: Container; width: number } | null
  targetsRow: { container: Container; width: number } | null
  chainLabel: Text | null
  targetsLabel: Text | null
}

function internals(d: NixieScoreDisplay): DisplayInternals {
  return d as unknown as DisplayInternals
}

function freshState(): GameState {
  return createInitialGameState()
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

describe('NixieScoreDisplay 補助行の表示切替 (Issue #42、テスト役追加)', () => {
  let display: NixieScoreDisplay | null = null
  afterEach(() => {
    display?.destroy({ children: true })
    display = null
    vi.restoreAllMocks()
  })

  it('N42-D01: fallback では連鎖 0 で隠れ、1 以上で CHAIN 01 が出て、0 へ戻すと消える', () => {
    display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    const fb = internals(display).fallbackChain!
    expect(display.getChainString()).toBeNull()
    expect(fb.visible).toBe(false)

    display.setChainCount(0)
    expect(display.getChainString()).toBeNull()
    expect(fb.visible).toBe(false)

    display.setChainCount(1)
    expect(display.getChainString()).toBe('01')
    expect(fb.visible).toBe(true)
    expect(fb.text).toBe('CHAIN 01')

    display.setChainCount(12)
    expect(fb.text).toBe('CHAIN 12')

    display.setChainCount(0)
    expect(display.getChainString()).toBeNull()
    expect(fb.visible).toBe(false)
  })

  it('N42-D02: fallback では残ターゲット 0 も TARGET 00 として出し、null で消える', () => {
    display = new NixieScoreDisplay({ mode: 'full', scale: 1 })
    const fb = internals(display).fallbackTargets!
    expect(display.getTargetsString()).toBeNull()
    expect(fb.visible).toBe(false)

    display.setRemainingTargets(3)
    expect(display.getTargetsString()).toBe('03')
    expect(fb.visible).toBe(true)
    expect(fb.text).toBe('TARGET 03')

    // 0 は「クリア確定の瞬間」として表示する (N42-02 の表示器側)。
    display.setRemainingTargets(0)
    expect(display.getTargetsString()).toBe('00')
    expect(fb.visible).toBe(true)
    expect(fb.text).toBe('TARGET 00')

    display.setRemainingTargets(null)
    expect(display.getTargetsString()).toBeNull()
    expect(fb.visible).toBe(false)
  })

  it('N42-D03: artwork では補助行コンテナとラベルが連動し、連鎖は auxChainDigitsX、ターゲットは右側に置かれる', () => {
    display = new NixieScoreDisplay({
      mode: 'full',
      scale: 1,
      textures: artworkTextures(),
    })
    const layout = nixieUnitLayout(1, 'full')
    const itn = internals(display)
    expect(itn.chainRow).not.toBeNull()
    expect(itn.targetsRow).not.toBeNull()
    expect(itn.chainRow!.container.visible).toBe(false)
    expect(itn.targetsRow!.container.visible).toBe(false)
    expect(itn.chainLabel!.visible).toBe(false)
    expect(itn.targetsLabel!.visible).toBe(false)

    display.setChainCount(2)
    display.setRemainingTargets(5)
    expect(itn.chainRow!.container.visible).toBe(true)
    expect(itn.targetsRow!.container.visible).toBe(true)
    expect(itn.chainLabel!.visible).toBe(true)
    expect(itn.targetsLabel!.visible).toBe(true)
    expect(itn.chainLabel!.text).toBe('CHAIN')
    expect(itn.targetsLabel!.text).toBe('TARGET')
    // 幾何: 両行とも補助行の y、連鎖数字はラベルスロットの右、
    // ターゲットは連鎖より右でユニット幅の内側に収まる。
    expect(itn.chainRow!.container.y).toBe(layout.auxRow!.y)
    expect(itn.targetsRow!.container.y).toBe(layout.auxRow!.y)
    expect(itn.chainRow!.container.x).toBe(layout.auxChainDigitsX)
    expect(itn.targetsRow!.container.x).toBeGreaterThan(
      itn.chainRow!.container.x + itn.chainRow!.width
    )
    expect(
      itn.targetsRow!.container.x + itn.targetsRow!.width
    ).toBeLessThanOrEqual(layout.width + 1e-6)

    display.setChainCount(0)
    display.setRemainingTargets(null)
    expect(itn.chainRow!.container.visible).toBe(false)
    expect(itn.targetsRow!.container.visible).toBe(false)
  })

  it('N42-D04: time モード (対戦共有時計) には補助行の行もラベルも無い', () => {
    display = new NixieScoreDisplay({
      mode: 'time',
      scale: 1,
      textures: artworkTextures(),
    })
    const itn = internals(display)
    expect(itn.chainRow).toBeNull()
    expect(itn.targetsRow).toBeNull()
    expect(itn.chainLabel).toBeNull()
    expect(itn.targetsLabel).toBeNull()
    expect(nixieUnitLayout(1, 'time').auxRow).toBeNull()
  })

  it('N42-D05: 補助行クラスタは scale 1 / 0.62 の score でも互いに重ならない (幾何)', () => {
    // 純粋レイアウトから導出: 左クラスタ = ラベルスロット 38 + 間隔 5
    // + 2 桁幅、右クラスタ = ラベルスロット 46 + 間隔 5 + 2 桁幅。
    // 2 桁幅は nixieUnitLayout と同じ式 (高さ 18、桁幅 = 高さ*96/144、
    // 間隔 = 高さ*0.08) で計算する。
    for (const scale of [1, 0.62]) {
      const layout = nixieUnitLayout(scale, 'score')
      const glyphH = 18 * scale
      const twoDigits = 2 * glyphH * (96 / 144) + glyphH * 0.08
      const leftEnd = layout.padX + (38 + 5) * scale + twoDigits
      const rightStart =
        layout.width - layout.padX - ((46 + 5) * scale + twoDigits)
      expect(leftEnd).toBeLessThan(rightStart)
      // 補助行は小表示行と重ならず、その下に間隔 5*scale を空ける。
      expect(layout.auxRow!.y).toBeCloseTo(
        layout.smallRow.y + layout.smallRow.height + 5 * scale,
        10
      )
      expect(layout.height).toBeCloseTo(
        layout.auxRow!.y + layout.auxRow!.height,
        10
      )
    }
  })
})

describe('GameScene / BattleScene の補助行配線 (Issue #42、テスト役追加)', () => {
  let scene: GameScene | null = null
  let battle: BattleScene | null = null
  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
    if (battle && !battle.destroyed) battle.destroy()
    battle = null
    vi.restoreAllMocks()
  })

  function gameDisplay(): NixieScoreDisplay {
    return (scene as unknown as { scoreDisplay: NixieScoreDisplay })
      .scoreDisplay
  }

  it('N42-W01: GameScene はタイムアタックで countSevens を残ターゲットとして出し、chainCount を連鎖として出す', () => {
    scene = new GameScene(null)
    const state = freshState() // mode は既定で timeAttack
    state.board[9][0] = 7
    state.board[9][1] = 7
    state.board[8][0] = 7
    state.chainCount = 2
    scene.initWithState(state)
    expect(gameDisplay().getTargetsString()).toBe('03')
    expect(gameDisplay().getChainString()).toBe('02')
  })

  it('N42-W02: GameScene はスコアアタックでは 7 があっても残ターゲットを出さない (連鎖は出す)', () => {
    scene = new GameScene(null)
    const state = freshState()
    state.mode = 'scoreAttack'
    state.board[9][0] = 7
    state.chainCount = 1
    scene.initWithState(state)
    expect(gameDisplay().getTargetsString()).toBeNull()
    expect(gameDisplay().getChainString()).toBe('01')
  })

  it('N42-W03: GameScene は update で chainCount と残ターゲットの変化へ追従する', () => {
    scene = new GameScene(null)
    const state = freshState()
    state.board[9][0] = 7
    scene.initWithState(state)
    expect(gameDisplay().getTargetsString()).toBe('01')
    expect(gameDisplay().getChainString()).toBeNull()

    const live = scene.board.getState()!
    live.chainCount = 3
    live.board[9][1] = 7
    scene.update(ticker(16))
    expect(gameDisplay().getChainString()).toBe('03')
    expect(gameDisplay().getTargetsString()).toBe('02')

    live.chainCount = 0
    scene.update(ticker(16))
    expect(gameDisplay().getChainString()).toBeNull()
  })

  it('N42-W04: GameScene は make777 問題ではタイムアタックでも残ターゲットを出さず、clearTargets 問題では出す', () => {
    scene = new GameScene(null)
    const state = freshState()
    state.board[9][0] = 7
    scene.board.setProblemGoal({ type: 'make777' })
    scene.initWithState(state)
    expect(gameDisplay().getTargetsString()).toBeNull()

    scene.board.setProblemGoal({ type: 'clearTargets' })
    scene.update(ticker(16))
    expect(gameDisplay().getTargetsString()).toBe('01')
  })

  it('N42-W05: BattleScene は各プレイヤー自身の chainCount / countSevens を各表示器へ出し、共有時計には補助行が無い', () => {
    battle = new BattleScene({})
    const p1 = freshState()
    p1.board[9][0] = 7
    p1.board[9][1] = 7
    p1.chainCount = 1
    const p2 = freshState()
    p2.board[9][0] = 7
    p2.chainCount = 0
    battle.initWithStates(p1, p2)
    const b = battle as unknown as {
      p1Display: NixieScoreDisplay
      p2Display: NixieScoreDisplay
      timeDisplay: NixieScoreDisplay
    }
    expect(b.p1Display.getTargetsString()).toBe('02')
    expect(b.p1Display.getChainString()).toBe('01')
    expect(b.p2Display.getTargetsString()).toBe('01')
    expect(b.p2Display.getChainString()).toBeNull()
    // 共有時計は time モードで補助行を持たない。
    expect((b.timeDisplay as unknown as DisplayInternals).chainRow).toBeNull()
  })
})
