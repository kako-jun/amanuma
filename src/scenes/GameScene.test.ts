/**
 * GameScene のスコア表示テスト (Issue #83、スコア制)。
 *
 * 対象:
 * - スコア Text の初期文言・スタイル (DESIGN.md §3 Typography の Scores
 *   規約: Inter 24px / weight 700 / text-primary)。
 * - `refreshScoreText` の追従規則 (DT-4): 未初期化では何もしない、
 *   score 不変では再代入しない、変化時のみ 1 回再代入する、
 *   initWithState で lastShownScore がリセットされ同値でも再代入する。
 * - 旧互換モード (app 有) の内部 Ticker 経路でも表示が追従すること。
 * - 連鎖継続中の state 差し替え race と、GameScene 経由フローのログ不在。
 *
 * jsdom 環境。PIXI.Text は canvas 無しでも構築できる (VersusScene.test.ts
 * と同じ前提)。Text の再代入回数は `text` setter のスパイで数える
 * (スパイ下では getter が読めなくなるため、文言は setter の呼出引数で見る)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Application, Text, Ticker } from 'pixi.js'
import { GameScene } from './GameScene'
import { PlayerBoard } from './PlayerBoard'
import { KeyboardManager } from '../input/KeyboardManager'
import { TouchManager } from '../input/TouchManager'
import { SCORE_TOP_PX, scoreDisplayAnchor, singleLayout } from './layout'
import { UI_TEXT_PRIMARY } from '../constants/colors'
import { SPAWN_ROW } from '../game/spawn'
import { createInitialGameState, type GameState } from '../types/GameState'
import { buildGameStateFromPuzzle } from '../data/loadPuzzle'
import type { PuzzleDefinition } from '../types/Puzzle'

function freshState(): GameState {
  return createInitialGameState()
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** private scoreText へアクセスするための補助。 */
function scoreTextOf(scene: GameScene): Text {
  return (scene as unknown as { scoreText: Text }).scoreText
}

/** 盤面のみの 7+7+7 が消える局面 (PlayerBoard.test.ts の QA83 系と同型)。 */
function sevenOnlyState(): GameState {
  const state = freshState()
  state.board[7][2] = 7
  state.board[8][2] = 7
  state.board[9][2] = 7
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  return state
}

describe('GameScene のスコア表示 (Issue #83)', () => {
  let scene: GameScene | null = null

  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  it('QA83-26: 初期文言は SCORE: 0 で、anchor (1, 0) と Inter / 24px / 700 / text-primary のスタイルを持つ', () => {
    scene = new GameScene(null)
    const text = scoreTextOf(scene)

    expect(text.text).toBe('SCORE: 0')
    expect(text.anchor.x).toBe(1)
    expect(text.anchor.y).toBe(0)
    expect(text.style.fontFamily).toContain('Inter')
    expect(text.style.fontSize).toBe(24)
    expect(text.style.fontWeight).toBe('700')
    expect(text.style.fill).toBe(UI_TEXT_PRIMARY)
    // スコア表示は盤面の子として載る (盤面ローカル座標で右上を保つため)。
    expect(scene.board.children).toContain(text)
  })

  it('QA83-35: initWithState 後は scoreText が盤面の最前面 (最後の子) に固定される', () => {
    scene = new GameScene(null)
    const text = scoreTextOf(scene)
    // コンストラクタ時点では最初の子 (最下層)。盤面の子は initWithState で
    // 後から追加されるため、このままでは背面に埋もれる。
    expect(scene.board.children[0]).toBe(text)

    scene.initWithState(freshState())

    // セットアップ完了後は末尾 = 最前面に来る (Issue #83 レビュー nit)。
    const children = scene.board.children
    expect(children.length).toBeGreaterThan(1)
    expect(children[children.length - 1]).toBe(text)
  })

  it('QA83-27: スコア帯 (上端 8 〜 約 32) は Next パネル上端と重ならない (幾何のみ)', () => {
    // Text の実幅・実高は jsdom で測れないため、ここではフォントサイズ
    // 24px を帯の高さとする幾何だけを固定する (実幅は目視確認に分離)。
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, 240, 480)
      const pos = scoreDisplayAnchor(layout.viewW, layout.boardX, layout.boardY)
      const scoreTopAbs = layout.boardY + pos.y
      expect(scoreTopAbs).toBeCloseTo(SCORE_TOP_PX, 10)
      const scoreBandBottomAbs = scoreTopAbs + 24
      // Next パネルの上端は盤面上端 (nextPanelY = boardY) と一致する。
      expect(layout.nextPanelY).toBeCloseTo(layout.boardY, 10)
      expect(scoreBandBottomAbs).toBeLessThan(layout.nextPanelY)
    }
  })

  it('QA83-28: score 不変の update 繰り返しでは再代入せず、変化後の update で 1 回だけ SCORE: {n} に更新する', () => {
    scene = new GameScene(null)
    const setSpy = vi.spyOn(scoreTextOf(scene), 'text', 'set')
    const state = freshState()
    state.score = 10
    scene.initWithState(state)
    // initWithState 時点で新しい state の値が 1 回だけ設定される。
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe('SCORE: 10')

    scene.update(ticker(16))
    scene.update(ticker(16))
    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(1) // 不変なら再代入なし。

    state.score = 20
    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(2)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe('SCORE: 20')

    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(2)
  })

  it('QA83-29: state 未初期化で update しても例外なく初期文言を維持する', () => {
    scene = new GameScene(null)
    expect(scene.getState()).toBeNull()
    expect(() => scene!.update(ticker(16))).not.toThrow()
    expect(scoreTextOf(scene).text).toBe('SCORE: 0')
  })

  it('QA83-30: 前局面と同 score 値の新 state で initWithState しても表示が再設定される', () => {
    scene = new GameScene(null)
    const setSpy = vi.spyOn(scoreTextOf(scene), 'text', 'set')

    const first = freshState()
    first.score = 100
    scene.initWithState(first)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe(
      'SCORE: 100'
    )

    // 同値 (100) の別 state に差し替えても、lastShownScore のリセットに
    // より表示は出し直される。
    const second = freshState()
    second.score = 100
    scene.initWithState(second)
    expect(setSpy).toHaveBeenCalledTimes(2)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe(
      'SCORE: 100'
    )
  })

  it('QA83-31: score が桁増加 (0 → 100000) しても右アンカー x は不変で文言が正しく更新される', () => {
    scene = new GameScene(null)
    const state = freshState()
    scene.initWithState(state)
    const text = scoreTextOf(scene)
    // 外部統合モードの既定 (landscape) 配置: x は盤面ローカル 472。
    const anchorX = text.x
    expect(anchorX).toBe(472)

    state.score = 100000
    scene.update(ticker(16))

    expect(text.text).toBe('SCORE: 100000')
    // 右端アンカーなので、文言が長くなっても x (右端位置) は動かない。
    expect(text.x).toBe(anchorX)
    expect(text.anchor.x).toBe(1)
  })

  it('QA83-32: 旧互換モード (app 有) の内部 Ticker 経路でプレイ中の score 変化が表示へ反映される', () => {
    const tickerCallbacks: ((t: Ticker) => void)[] = []
    const app = {
      stage: { addChild: vi.fn() },
      screen: { width: 800, height: 650 },
      ticker: {
        add: vi.fn((fn: (t: Ticker) => void) => {
          tickerCallbacks.push(fn)
        }),
        remove: vi.fn(),
      },
    } as unknown as Application
    scene = new GameScene(app)
    const state = freshState()
    scene.initWithState(state)

    // 互換モードでは内部 Ticker が 1 本だけ登録され、それが唯一の進行経路。
    expect(tickerCallbacks).toHaveLength(1)
    expect(scoreTextOf(scene).text).toBe('SCORE: 0')

    // 外部から update を呼ばず、内部 Ticker だけで進めても追従する。
    state.score = 777
    tickerCallbacks[0](ticker(16))
    expect(scoreTextOf(scene).text).toBe('SCORE: 777')
  })

  it('QA83-33: 連鎖継続中に initWithState で別 state へ差し替えても、旧連鎖の継続が新 state を gameover にしたりスポーンしたりしない', async () => {
    scene = new GameScene(null)
    const onGameOver = vi.fn()
    scene.onGameOver = onGameOver

    const oldState = sevenOnlyState()
    scene.initWithState(oldState)
    scene.update(ticker(16)) // 着地 → 連鎖開始 (解決は約 500ms 後)。

    // 連鎖の継続が返る前に別 state へ差し替える。
    const newState = freshState()
    newState.fallingBlock = { value: 3, col: 2, row: SPAWN_ROW, velocity: 0 }
    scene.initWithState(newState)

    await wait(1200) // 旧連鎖の継続が全て返るまで。

    // 旧連鎖は旧 state 上では完走している (score が付いている)。
    expect(oldState.score).toBe(80)
    // 新 state は一切巻き込まれない: 終了せず、スポーンも書き換えも無い。
    expect(newState.status).toBe('playing')
    expect(newState.score).toBe(0)
    expect(newState.fallingBlock?.value).toBe(3)
    expect(newState.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('QA83-34: GameScene 経由 (スコア Text 付き) の一連フローで console.error / warn が出ない', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    scene = new GameScene(null)
    const state = sevenOnlyState()
    scene.initWithState(state)

    scene.update(ticker(16)) // 着地 → 連鎖 → スコア加算 → 次スポーン。
    await wait(1000)
    scene.update(ticker(16)) // 完了後のフレームでスコア表示を追従させる。

    expect(state.status).toBe('playing')
    // スコア表示まで含めたフローが完走している。
    expect(scoreTextOf(scene).text).toBe('SCORE: 80')
    // jsdom の canvas 未実装通知 (PIXI.Text の計測が叩く getContext) は
    // 環境ノイズでありアプリのログではないため除外し、それ以外の
    // console.error / warn が無いことを固定する (REG-06 の対)。
    const appErrors = errorSpy.mock.calls.filter(
      (c: unknown[]) =>
        !String(c[0]).startsWith('Not implemented: HTMLCanvasElement')
    )
    expect(appErrors).toHaveLength(0)
    expect(warnSpy).not.toHaveBeenCalled()
  })
})

/**
 * GameScene の hardDrop 配線 (Issue #84)。
 *
 * キーボード / タッチどちらの 'hardDrop' コマンドも board.tryHardDrop へ
 * 転送されることと、既存コマンド (left / right / drop) の転送が壊れて
 * いないことを、実 Manager 経由で固定する。
 */
describe('GameScene の hardDrop 配線 (Issue #84)', () => {
  let scene: GameScene | null = null
  let keyboard: KeyboardManager | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (touch) touch.detach()
    touch = null
    if (keyboard) keyboard.detach()
    keyboard = null
    if (canvas) canvas.remove()
    canvas = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function fireKey(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  function makeTouchCanvas(): HTMLCanvasElement {
    const el = document.createElement('canvas')
    el.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
    document.body.appendChild(el)
    return el
  }

  function firePointer(
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    x: number,
    y: number
  ): void {
    canvas!.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        clientX: x,
        clientY: y,
      })
    )
  }

  /** 上スワイプ (= hardDrop ジェスチャ)。 */
  function swipeUp(): void {
    firePointer('pointerdown', 100, 300)
    firePointer('pointermove', 100, 200)
    firePointer('pointerup', 100, 200)
  }

  function setupScene(): void {
    scene = new GameScene(null)
    scene.initWithState(freshState())
  }

  it('GS-01: キーボード hardDrop (ArrowUp) で board.tryHardDrop が呼ばれる', () => {
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    fireKey('ArrowUp')

    expect(tryHardDrop).toHaveBeenCalledTimes(1)
  })

  it('GS-02: タッチ hardDrop (上スワイプ) で board.tryHardDrop が呼ばれる', () => {
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()
    canvas = makeTouchCanvas()
    touch = new TouchManager()
    touch.attach(canvas)
    unsub = scene!.attachInputs(null, touch)

    swipeUp()

    expect(tryHardDrop).toHaveBeenCalledTimes(1)
  })

  it('GS-03: キーボード left / right / drop の転送が従来通り (回帰)', () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const tryDrop = vi.spyOn(PlayerBoard.prototype, 'tryDrop')
    setupScene()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    fireKey('ArrowLeft')
    fireKey('ArrowRight')
    fireKey('ArrowDown')

    expect(tryMove).toHaveBeenCalledTimes(2)
    expect(tryMove).toHaveBeenNthCalledWith(1, -1)
    expect(tryMove).toHaveBeenNthCalledWith(2, 1)
    expect(tryDrop).toHaveBeenCalledTimes(1)
  })

  it('GS-04: タッチ left / right / drop の転送が従来通り (回帰)', () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const tryDrop = vi.spyOn(PlayerBoard.prototype, 'tryDrop')
    setupScene()
    canvas = makeTouchCanvas()
    touch = new TouchManager()
    touch.attach(canvas)
    unsub = scene!.attachInputs(null, touch)

    // 左半分タップ → left、右半分タップ → right、下スワイプ → drop。
    firePointer('pointerdown', 50, 100)
    firePointer('pointerup', 50, 100)
    firePointer('pointerdown', 300, 100)
    firePointer('pointerup', 300, 100)
    firePointer('pointerdown', 100, 100)
    firePointer('pointermove', 100, 200)
    firePointer('pointerup', 100, 200)

    expect(tryMove).toHaveBeenCalledTimes(2)
    expect(tryMove).toHaveBeenNthCalledWith(1, -1)
    expect(tryMove).toHaveBeenNthCalledWith(2, 1)
    expect(tryDrop).toHaveBeenCalledTimes(1)
  })
})

/**
 * GameScene の長押しソフトドロップ配線 (Issue #105)。
 *
 * タッチの 'dropStart' / 'dropEnd' が board.startFastFall / endFastFall へ
 * 対で転送されることを、実 TouchManager 経由で固定する。シーン単体
 * テストでは tap split provider は既定では設定されないため、長押し系は
 * main.ts と同様に provider を明示設定する (固定矩形で分類する)。
 * fake timers はこの describe 内に閉じて使う。
 */
describe('GameScene の長押し配線 (Issue #105)', () => {
  let scene: GameScene | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  const BELOW = { x: 184, y: 300 }
  const ABOVE = { x: 184, y: 100 }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (touch) touch.detach()
    touch = null
    if (canvas) canvas.remove()
    canvas = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function firePointer(
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    x: number,
    y: number
  ): void {
    canvas!.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        clientX: x,
        clientY: y,
      })
    )
  }

  function setupScene(): void {
    scene = new GameScene(null)
    scene.initWithState(freshState())
    canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = (): DOMRect =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        toJSON() {
          return {}
        },
      }) as DOMRect
    document.body.appendChild(canvas)
    touch = new TouchManager()
    touch.attach(canvas)
    // main.ts と同様、シーン側で tap split provider を明示設定する。
    touch.setTapSplitProvider(() => RECT)
    unsub = scene.attachInputs(null, touch)
  }

  it('GS105-01: 下ゾーン長押しで startFastFall がタイマー満了時に 1 回、endFastFall が離した時に 1 回呼ばれ、tryDrop は呼ばれない', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    const tryDrop = vi.spyOn(PlayerBoard.prototype, 'tryDrop')
    setupScene()

    firePointer('pointerdown', BELOW.x, BELOW.y)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()

    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(tryDrop).not.toHaveBeenCalled()
  })

  it('GS105-02: 下ゾーンのクイックタップと下スワイプは従来通り tryDrop 1 回ずつで、start/end は呼ばれない', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    const tryDrop = vi.spyOn(PlayerBoard.prototype, 'tryDrop')
    setupScene()

    // クイックタップ (タイマー満了前に離す)。
    firePointer('pointerdown', BELOW.x, BELOW.y)
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(tryDrop).toHaveBeenCalledTimes(1)

    // 下スワイプ。
    firePointer('pointerdown', BELOW.x, BELOW.y)
    firePointer('pointermove', BELOW.x, BELOW.y + 100)
    firePointer('pointerup', BELOW.x, BELOW.y + 100)
    expect(tryDrop).toHaveBeenCalledTimes(2)

    expect(start).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
  })

  it('GS105-03: 上ゾーンを 500ms 長押ししても保持中は何も起きず、離した時点で tryHardDrop が 1 回だけ呼ばれ、start は呼ばれない', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()

    firePointer('pointerdown', ABOVE.x, ABOVE.y)
    vi.advanceTimersByTime(500)
    expect(tryHardDrop).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()

    firePointer('pointerup', ABOVE.x, ABOVE.y)
    expect(tryHardDrop).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  it('GS105-04: 長押し中に attachInputs の unsubscribe で teardown すると endFastFall が 1 回だけ届く (レビュー S2)', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene()

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)

    // 本番のシーン切替経路: main.ts は TouchManager.detach ではなく
    // attachInputs の戻り値 (unsubscribe) を呼ぶだけなので、そちらで
    // 長押しが終わることを固定する。
    unsub!()
    expect(end).toHaveBeenCalledTimes(1)

    // unsubscribe の繰り返し呼び出しは安全で、二重には届かない。
    expect(() => unsub!()).not.toThrow()
    expect(end).toHaveBeenCalledTimes(1)

    // 購読解除後の pointerup では二重に届かない。
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('GS105-05: 長押し中に touch.detach() で teardown しても endFastFall が 1 回だけ届く', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene()

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)

    touch!.detach()
    expect(end).toHaveBeenCalledTimes(1)

    // detach 後の pointerup では二重に届かない。
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
  })
})

describe('GameScene のモード別 HUD とリスタート (TD108, Issue #108)', () => {
  let scene: GameScene | null = null
  let keyboard: KeyboardManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    unsub?.()
    unsub = null
    keyboard?.detach()
    keyboard = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function scoreTextOfLocal(s: GameScene): Text {
    return (s as unknown as { scoreText: Text }).scoreText
  }

  it('TD108-TIME-06: HUD はタイムアタックで TIME、お題/スコアアタックで SCORE を出す', () => {
    scene = new GameScene(null)

    const ta = freshState()
    ta.mode = 'timeAttack'
    ta.elapsedMs = 0
    ta.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithState(ta)
    expect(scoreTextOfLocal(scene).text).toBe('TIME: 0:00.000')

    // 経過時間が進むと表示も追随する。
    scene.update(ticker(1500))
    expect(scoreTextOfLocal(scene).text).toBe('TIME: 0:01.500')

    const puzzle = freshState()
    puzzle.mode = 'puzzle'
    puzzle.score = 0
    scene.initWithState(puzzle)
    expect(scoreTextOfLocal(scene).text).toBe('SCORE: 0')

    const sa = freshState()
    sa.mode = 'scoreAttack'
    sa.score = 250
    scene.initWithState(sa)
    expect(scoreTextOfLocal(scene).text).toBe('SCORE: 250')
  })

  it('TD108-SER-08: シングルのリスタートはお題とラン設定を保持し、計測をリセットする', () => {
    const puzzle: PuzzleDefinition = {
      id: 'td108-fixed',
      title: 'td108',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '12345',
      ],
      difficulty: 'hard',
      mode: 'single',
      nextBlocks: [3, 5],
    }
    const build = (): GameState | null => {
      const r = buildGameStateFromPuzzle(puzzle, {
        mode: 'timeAttack',
        difficulty: 'hard',
      })
      return r.ok ? r.state : null
    }
    const expected = build()
    expect(expected).not.toBeNull()
    if (!expected) return

    scene = new GameScene(null)
    scene.setRestartSource({ build })
    const first = build()
    if (!first) return
    scene.initWithState(first)

    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard, null)
    const fireR = (): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'r',
          bubbles: true,
          cancelable: true,
        })
      )
    }

    fireR()
    const afterFirst = scene.board.getState()
    expect(afterFirst).not.toBe(first)
    expect(afterFirst?.board).toEqual(expected.board)
    expect(afterFirst?.mode).toBe('timeAttack')
    expect(afterFirst?.difficulty).toBe('hard')
    expect(afterFirst?.elapsedMs).toBe(0)
    expect(afterFirst?.score).toBe(0)

    fireR()
    const afterSecond = scene.board.getState()
    expect(afterSecond).not.toBe(afterFirst)
    expect(afterSecond?.board).toEqual(expected.board)
    expect(afterSecond?.board).not.toBe(afterFirst?.board)
    expect(afterSecond?.mode).toBe('timeAttack')
    expect(afterSecond?.difficulty).toBe('hard')
    expect(afterSecond?.elapsedMs).toBe(0)
    expect(afterSecond?.score).toBe(0)
  })
})
