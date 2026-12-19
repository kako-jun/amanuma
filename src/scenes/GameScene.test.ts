/**
 * GameScene のスコア表示テスト (Issue #83 で導入、Issue #109 で
 * ニキシー管表示 `NixieScoreDisplay` へ置き換え)。
 *
 * 対象:
 * - 表示器の初期表示と盤面への載せ方 (子として最前面)。
 * - score の追従規則: 未初期化では何もしない、score 不変では再代入
 *   しない、変化時のみ再代入する、initWithState で同値でも再代入する。
 * - 消去時の差分表示 (+N) が PlayerBoard の onChain 経由で届くこと。
 * - 経過時間: initWithState を起点にプレイ中だけ進み、再初期化で 0。
 * - 旧互換モード (app 有) の内部 Ticker 経路でも表示が追従すること。
 * - 連鎖継続中の state 差し替え race と、GameScene 経由フローのログ不在。
 *
 * jsdom 環境ではアートワークが読めないため表示器は plain text
 * フォールバックになり、文言は fallback の Text で観測する。再代入
 * 回数は `text` setter のスパイで数える (スパイ下では getter が
 * 読めなくなるため、文言は setter の呼出引数で見る)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Text, type Application, type Ticker } from 'pixi.js'
import { GameScene } from './GameScene'
import { PlayerBoard } from './PlayerBoard'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { KeyboardManager } from '../input/KeyboardManager'
import { FAST_FALL_VELOCITY } from '../input/constants'
import { TouchManager, type TouchCommand } from '../input/TouchManager'
import {
  SCORE_RIGHT_CLEARANCE_PX,
  SCORE_TOP_PX,
  scoreDisplayAnchor,
  singleLayout,
  singleNixieScaleMaxForMode,
} from './layout'
import { nixieUnitLayout, scoreGainForClear } from '../game/scoreDisplay'
import { AIR_PHASE_MS, SPAWN_ROW, spawnNextBlock } from '../game/spawn'
import { buildGameStateFromProblem, createGarbageRng } from '../game/problem'
import { generateGarbageValue } from '../game/seededRng'
import type { ProblemDefinition } from '../types/Problem'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'
import {
  deserializeGameState,
  serializeGameState,
} from '../persistence/gameStateCodec'
import { buildGameStateFromPuzzle } from '../data/loadPuzzle'
import { singleCellPiece } from '../game/piece'
import type { PuzzleDefinition } from '../types/Puzzle'

function freshState(): GameState {
  const state = createInitialGameState()
  // Issue #362: 落下速度 (空中フェーズ / 水中抵抗) が難易度依存になった
  // ため、難易度自体を検証対象としない本ファイルの局面は従来物理の
  // ふつうに固定する (createInitialGameState の既定は やさしい =
  // 空中 2600ms / 抵抗 1.85 で、本ファイルのタイミング前提とずれる)。
  state.difficulty = 'normal'
  return state
}

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

/** 状態変化ベースの完了待ち (BattleScene.test.ts の waitForCondition と同型)。 */
async function waitForCondition(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!cond()) {
    if (Date.now() > deadline) {
      throw new Error('waitForCondition: 条件が満たされなかった')
    }
    await wait(5)
  }
}

/** private scoreDisplay へアクセスするための補助。 */
function scoreDisplayOf(scene: GameScene): NixieScoreDisplay {
  return (scene as unknown as { scoreDisplay: NixieScoreDisplay }).scoreDisplay
}

/** フォールバック表示のスコア Text へアクセスするための補助。 */
function fallbackScoreTextOf(scene: GameScene): Text {
  return (scoreDisplayOf(scene) as unknown as { fallbackScore: Text })
    .fallbackScore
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

/**
 * 2 連鎖で 190 点になる局面 (NX-15 の盤面を 5×10 盤の下部へ移したもの)。
 * 1 段目: col=2 の 3+4 (70 点)。重力で 2 が最下段へ落ち、2 段目:
 * 最下段の 2+5 (120 点)。落下ブロック (値 1) は空列へ着地するだけ。
 */
function twoChainState(): GameState {
  const state = freshState()
  state.board[6][2] = 3
  state.board[7][2] = 4
  state.board[8][2] = 2
  state.board[9][1] = 5
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  return state
}

describe('GameScene のスコア表示 (Issue #83 / #109)', () => {
  let scene: GameScene | null = null

  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  it('QA109-26: 初期表示は SCORE: 0 (フォールバック) で、表示器は盤面の子として載る', () => {
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)
    // jsdom ではアートワークが読めないためフォールバックになる。
    expect(display.renderMode).toBe('fallback')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 0')
    expect(display.getScoreString()).toBe('000000')
    expect(display.getTimeString()).toBe('0:00.000')
    expect(display.getDeltaString()).toBeNull()
    // スコア表示は盤面の子として載る (盤面ローカル座標で右上を保つため)。
    expect(scene.board.children).toContain(display)
  })

  it('QA109-35: initWithState 後は表示器が盤面の最前面 (最後の子) に固定される', () => {
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)
    // コンストラクタ時点では最初の子 (最下層)。盤面の子は initWithState で
    // 後から追加されるため、このままでは背面に埋もれる。
    expect(scene.board.children[0]).toBe(display)

    scene.initWithState(freshState())

    // セットアップ完了後は末尾 = 最前面に来る (Issue #83 レビュー nit)。
    const children = scene.board.children
    expect(children.length).toBeGreaterThan(1)
    expect(children[children.length - 1]).toBe(display)
  })

  it('QA109-27: 表示器の帯 (上端 8 〜 ユニット下端) は Next パネル上端と重ならない (幾何のみ)', () => {
    scene = new GameScene(null)
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, 240, 480)
      // 実配置を通すことで帯フィットが効いた状態の実効高さで測る。
      scene.layoutScoreDisplay(layout.viewW, layout.boardX, layout.boardY)
      const unitHeight = scoreDisplayOf(scene).unitHeight
      const pos = scoreDisplayAnchor(layout.viewW, layout.boardX, layout.boardY)
      const scoreTopAbs = layout.boardY + pos.y
      expect(scoreTopAbs).toBeCloseTo(SCORE_TOP_PX, 10)
      const scoreBandBottomAbs = scoreTopAbs + unitHeight
      // Next パネルの上端は盤面上端 (nextPanelY = boardY) と一致する。
      expect(layout.nextPanelY).toBeCloseTo(layout.boardY, 10)
      expect(scoreBandBottomAbs).toBeLessThanOrEqual(layout.nextPanelY + 1e-9)
    }
  })

  it('QA109-43: landscape は帯フィット等倍で自然寸法のまま、portrait は帯フィット等倍でも上限 0.85 が効いて実効高さ 79.9 (Issue #317 追加指示)', () => {
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)
    const naturalHeight = nixieUnitLayout(1, 'full').height

    const landscape = singleLayout('landscape', 240, 480)
    scene.layoutScoreDisplay(
      landscape.viewW,
      landscape.boardX,
      landscape.boardY
    )
    const band = landscape.boardY - SCORE_TOP_PX
    // Issue #241 で台座が無くなり自然高さが帯 (≈95.8) に収まる
    // ようになり、Issue #42 の補助行で自然高さ 94 になってもなお
    // 収まるため、landscape でもスケールは 1 (旧値は帯 / 自然高さ
    // ≈0.929 で、実効高さは帯と一致していた)。
    expect(naturalHeight).toBeCloseTo(94, 10)
    expect(band).toBeGreaterThan(naturalHeight)
    expect(display.scale.x).toBe(1)
    expect(display.scale.y).toBe(1)
    // 実効高さは自然高さのままで、下端は盤面上端より上に収まる。
    expect(display.unitHeight).toBeCloseTo(naturalHeight, 10)
    expect(landscape.boardY + display.y + display.unitHeight).toBeLessThan(
      landscape.boardY
    )
    // 右端は等倍でもビュー右端 − SCORE_RIGHT_CLEARANCE_PX のまま
    // (Issue #317 でクリアランス 0 のため、実値はビュー右端 800 ちょうど:
    // スロット右端がビュー右端に一致する。絶対値でも二重に pin する)。
    expect(display.x + display.unitWidth + landscape.boardX).toBeCloseTo(
      landscape.viewW - SCORE_RIGHT_CLEARANCE_PX,
      10
    )
    expect(display.x + display.unitWidth + landscape.boardX).toBeCloseTo(
      800,
      10
    )

    const portrait = singleLayout('portrait', 240, 480)
    scene.layoutScoreDisplay(
      portrait.viewW,
      portrait.boardX,
      portrait.boardY,
      singleNixieScaleMaxForMode('portrait')
    )
    // portrait は帯フィット自体は等倍だが、Issue #317 追加指示の
    // 上限 0.85 が効く (スポーン空域との非重なり): 実効スケール
    // 0.85、実効高さ 79.9 で、下端は盤面上端より上に収まる。
    expect(display.scale.x).toBe(0.85)
    expect(display.scale.y).toBe(0.85)
    expect(display.unitHeight).toBeCloseTo(79.9, 10)
    expect(portrait.boardY + display.y + display.unitHeight).toBeLessThan(
      portrait.boardY
    )
  })

  it('QA109-28: score 不変の update 繰り返しでは再代入せず、変化後の update で SCORE: {n} に更新する', () => {
    scene = new GameScene(null)
    const setSpy = vi.spyOn(fallbackScoreTextOf(scene), 'text', 'set')
    const state = freshState()
    state.score = 10
    scene.initWithState(state)
    // initWithState 時点で新しい state の値が最後に設定される
    // (reset の出し直しを含むため、回数ではなく最終値で見る)。
    const callsAfterInit = setSpy.mock.calls.length
    expect(callsAfterInit).toBeGreaterThanOrEqual(1)
    expect(setSpy.mock.calls[callsAfterInit - 1][0]).toBe('SCORE: 10')

    scene.update(ticker(16))
    scene.update(ticker(16))
    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(callsAfterInit) // 不変なら再代入なし。

    state.score = 20
    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(callsAfterInit + 1)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe('SCORE: 20')

    scene.update(ticker(16))
    expect(setSpy).toHaveBeenCalledTimes(callsAfterInit + 1)
  })

  it('QA109-29: state 未初期化で update しても例外なく初期文言を維持する', () => {
    scene = new GameScene(null)
    expect(scene.getState()).toBeNull()
    expect(() => scene!.update(ticker(16))).not.toThrow()
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 0')
  })

  it('QA109-30: 前局面と同 score 値の新 state で initWithState しても表示が再設定される', () => {
    scene = new GameScene(null)
    const setSpy = vi.spyOn(fallbackScoreTextOf(scene), 'text', 'set')

    const first = freshState()
    first.score = 100
    scene.initWithState(first)
    const callsAfterFirst = setSpy.mock.calls.length
    expect(setSpy.mock.calls[callsAfterFirst - 1][0]).toBe('SCORE: 100')

    // 同値 (100) の別 state に差し替えても、表示器のリセットにより
    // 表示は出し直される。
    const second = freshState()
    second.score = 100
    scene.initWithState(second)
    expect(setSpy.mock.calls.length).toBeGreaterThan(callsAfterFirst)
    expect(setSpy.mock.calls[setSpy.mock.calls.length - 1][0]).toBe(
      'SCORE: 100'
    )
  })

  it('QA109-31: score が桁増加 (0 → 100000) しても表示器の右端 x は不変で表示が正しく更新される', () => {
    scene = new GameScene(null)
    const state = freshState()
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)
    // 外部統合モードの既定 (landscape) 配置: 右端は盤面ローカル 520
    // (Issue #317 でクリアランス 0、盤面 x 280 + 520 = ビュー右端 800)。
    const rightEdge = display.x + display.unitWidth
    expect(rightEdge).toBe(520)
    const displayX = display.x

    state.score = 100000
    scene.update(ticker(16))

    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 100000')
    expect(display.getScoreString()).toBe('100000')
    // 右上アンカーなので、桁が増えても表示器の位置は動かない。
    expect(display.x).toBe(displayX)
    expect(display.x + display.unitWidth).toBe(rightEdge)
  })

  it('QA109-32: 旧互換モード (app 有) の内部 Ticker 経路でプレイ中の score 変化が表示へ反映される', () => {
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
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 0')

    // 外部から update を呼ばず、内部 Ticker だけで進めても追従する。
    state.score = 777
    tickerCallbacks[0](ticker(16))
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 777')
  })

  it('QA109-36: 経過時間は initWithState を起点にプレイ中だけ進み、ポーズで止まり、再初期化で 0 に戻る', () => {
    scene = new GameScene(null)
    const state = freshState()
    // Issue #148 (NIX-04): 本テストは表示器の内部時計の固定。
    // 既定が timeAttack になると state 駆動に切り替わるため、
    // 内部時計が残る scoreAttack を明示する (state 駆動は NIX-02)。
    state.mode = 'scoreAttack'
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)
    expect(display.getElapsedMs()).toBe(0)

    scene.update(ticker(61_000))
    expect(display.getTimeString()).toBe('1:01.000')

    // ポーズ中は進まない (盤面の物理と同じ規則)。
    scene.board.togglePause()
    scene.update(ticker(10_000))
    expect(display.getTimeString()).toBe('1:01.000')
    scene.board.togglePause()

    scene.update(ticker(1000))
    expect(display.getTimeString()).toBe('1:02.000')

    // 再初期化 (R リスタート・復元起動と同じ経路) で 0 に戻る。
    const reinited = freshState()
    reinited.mode = 'scoreAttack'
    scene.initWithState(reinited)
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getTimeString()).toBe('0:00.000')
  })

  it('QA83-33: 連鎖継続中に initWithState で別 state へ差し替えても、旧連鎖の継続が新 state を gameover にしたりスポーンしたりしない', async () => {
    scene = new GameScene(null)
    const onGameOver = vi.fn()
    scene.onGameOver = onGameOver

    const oldState = sevenOnlyState()
    scene.initWithState(oldState)
    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。

    // 連鎖の継続が返る前に別 state へ差し替える。
    const newState = freshState()
    newState.fallingBlock = { value: 3, col: 2, row: SPAWN_ROW, velocity: 0 }
    scene.initWithState(newState)

    await wait(1200) // 旧連鎖の継続が全て返るまで。

    // 旧連鎖は旧 state 上では完走している (score が付いている)。
    expect(oldState.score).toBe(600)
    // 新 state は一切巻き込まれない: 終了せず、スポーンも書き換えも無い。
    expect(newState.status).toBe('playing')
    expect(newState.score).toBe(0)
    expect(newState.fallingBlock?.value).toBe(3)
    expect(newState.fallingBlock?.row).toBe(SPAWN_ROW)
    expect(onGameOver).not.toHaveBeenCalled()
  })

  it('QA109-34: GameScene 経由 (ニキシー管表示付き) の一連フローで console.error / warn が出ない', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    scene = new GameScene(null)
    const state = sevenOnlyState()
    // Issue #148: 本テストの意図 (console ノイズ無しの一連フロー) は
    // モード非依存。既定 timeAttack では 7 全消しでクリア終了し
    // 「次スポーンして playing が続く」前提が崩れるため scoreAttack
    // を明示する。
    state.mode = 'scoreAttack'
    scene.initWithState(state)

    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(1000)
    scene.update(ticker(16)) // 完了後のフレームでスコア表示を追従させる。

    expect(state.status).toBe('playing')
    // スコア表示まで含めたフローが完走している (777・1 段 = 600 点、Issue #166)。
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 600')
    expect(scoreDisplayOf(scene).getScoreString()).toBe('000600')
    // 差分表示にも同じ加点が届いている (表示器の内部時計は update の
    // deltaMS でしか進まないため、この時点ではまだ窓の内側)。
    expect(scoreDisplayOf(scene).getDeltaString()).toBe('+600')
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

  it('QA109-37: 実配線 (PlayerBoard→GameScene) の 2 連鎖で score 320 / 差分 +320 / 表示 000320 になる', async () => {
    scene = new GameScene(null)
    const state = twoChainState()
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)

    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.score === 320 && state.fallingBlock !== null
    )
    scene.update(ticker(16)) // 完了後のフレームでスコア表示を追従させる。

    expect(state.score).toBe(320)
    // 差分は 2 段分 (80 + 240) が窓内で合算された合計になる (Issue #166)。
    expect(display.getDeltaString()).toBe('+320')
    expect(display.getScoreString()).toBe('000320')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 320')
  })

  it('SC166-50 (§7): 単独プレイで 2 グループ同時消しは score +240 が 1 回の notifyGain(240) で届き、差分は +240', async () => {
    const notifyGain = vi.spyOn(NixieScoreDisplay.prototype, 'notifyGain')
    scene = new GameScene(null)
    const state = freshState()
    // 互いに素な 3+4 ペア ×2 が同一ステップで消える (同時消し G=2)。
    state.board[9][0] = 3
    state.board[9][1] = 4
    state.board[9][3] = 3
    state.board[9][4] = 4
    state.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)

    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.score === 240 && state.fallingBlock !== null
    )
    scene.update(ticker(16))

    expect(state.score).toBe(240)
    // 加点通知はステップごとに 1 回だけ、そのステップの合計 240 で
    // 届く (グループごと・セルごとの分割通知ではない)。
    expect(notifyGain).toHaveBeenCalledTimes(1)
    expect(notifyGain).toHaveBeenCalledWith(240)
    expect(display.getDeltaString()).toBe('+240')
    expect(display.getScoreString()).toBe('000240')
  })

  it('QA109-38: 連鎖継続中に initWithState で差し替えると、旧連鎖の差分は新 state の表示へ漏れない', async () => {
    scene = new GameScene(null)
    const oldState = sevenOnlyState()
    scene.initWithState(oldState)
    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。

    // 連鎖の継続が返る前に別 state へ差し替える (QA83-33 と同じ setup)。
    const newState = freshState()
    newState.fallingBlock = { value: 3, col: 2, row: SPAWN_ROW, velocity: 0 }
    scene.initWithState(newState)

    await wait(1200) // 旧連鎖の継続が全て返るまで。
    scene.update(ticker(16))

    const display = scoreDisplayOf(scene)
    expect(display.getDeltaString()).toBeNull()
    expect(display.getScoreString()).toBe('000000')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 0')
  })

  it('QA109-39: 終端 status (gameover / cleared) では経過時間が凍結する', () => {
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)

    const state = freshState()
    state.mode = 'scoreAttack' // Issue #148 (NIX-04): 内部時計の固定のため明示。
    scene.initWithState(state)
    scene.update(ticker(30_000))
    expect(display.getTimeString()).toBe('0:30.000')
    expect(display.getElapsedMs()).toBe(30_000)

    state.status = 'gameover'
    scene.update(ticker(30_000))
    expect(display.getTimeString()).toBe('0:30.000')
    expect(display.getElapsedMs()).toBe(30_000)

    // cleared でも同じく凍結する。
    const clearedState = freshState()
    clearedState.mode = 'scoreAttack'
    scene.initWithState(clearedState)
    scene.update(ticker(30_000))
    expect(display.getTimeString()).toBe('0:30.000')

    clearedState.status = 'cleared'
    scene.update(ticker(30_000))
    expect(display.getTimeString()).toBe('0:30.000')
    expect(display.getElapsedMs()).toBe(30_000)
  })

  it('QA109-40: score 500 の復元 state で initWithState すると時計は 0 から、スコアは 500 で表示される', () => {
    scene = new GameScene(null)
    // Issue #148 (NIX-04): 「時計は 0 から」は内部時計 (scoreAttack) の
    // 固定。timeAttack の復元は保存済み elapsedMs を出す (NIX-03)。
    const first = freshState()
    first.mode = 'scoreAttack'
    scene.initWithState(first)
    scene.update(ticker(61_000)) // 先に時計を進めておく。
    const display = scoreDisplayOf(scene)
    expect(display.getTimeString()).toBe('1:01.000')

    const restored = freshState()
    restored.mode = 'scoreAttack'
    restored.score = 500
    scene.initWithState(restored)

    expect(display.getTimeString()).toBe('0:00.000')
    expect(display.getElapsedMs()).toBe(0)
    expect(display.getScoreString()).toBe('000500')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 500')
  })

  it('QA109-41: portrait では表示器の右端がビュー右端に一致し (Issue #317 でクリアランス 0)、上限 0.85 適用後の左端は 214.28', () => {
    scene = new GameScene(null)
    const layout = singleLayout('portrait', 240, 480)
    scene.layoutScoreDisplay(
      420,
      layout.boardX,
      layout.boardY,
      singleNixieScaleMaxForMode('portrait')
    )
    const display = scoreDisplayOf(scene)
    // ビュー座標での右端 = 盤面ローカル x + 盤面のビュー x + ユニット幅。
    // クリアランス 0 のため右端はビュー右端 (420) に一致する。
    const rightEdgeView = display.x + layout.boardX + display.unitWidth
    expect(rightEdgeView).toBeCloseTo(420 - SCORE_RIGHT_CLEARANCE_PX, 10)
    expect(rightEdgeView).toBeCloseTo(420, 10)
    // 左端もビュー内 (ビュー座標で 0 以上 = 盤面ローカルで −boardX 以上)。
    // 実値は上限 0.85 適用後のユニット幅 205.7227 から 420 − 205.7227
    // ≈ 214.28 (L/J スポーンのアンカー列右端 208 の右に離れる)。
    expect(display.x).toBeGreaterThanOrEqual(-layout.boardX)
    expect(display.x + layout.boardX).toBeCloseTo(420 - display.unitWidth, 10)
    expect(display.x + layout.boardX).toBeCloseTo(214.28, 2)
  })

  it('N317R-S-08: シーン経路 — layoutScoreDisplay を portrait 実値 + 上限で通すと実効 scale = 0.85、左端 = 214.2773、右端 = 420', () => {
    scene = new GameScene(null)
    const layout = singleLayout('portrait', 240, 480)
    scene.layoutScoreDisplay(
      layout.viewW,
      layout.boardX,
      layout.boardY,
      singleNixieScaleMaxForMode('portrait')
    )
    const display = scoreDisplayOf(scene)
    expect(display.scale.x).toBe(0.85)
    expect(display.scale.y).toBe(0.85)
    expect(display.x + layout.boardX).toBeCloseTo(214.2773, 4)
    expect(display.x + layout.boardX + display.unitWidth).toBeCloseTo(420, 10)
  })

  it('QA317-01: layoutScoreDisplay 後のスロット右端 (ビュー座標) は両向きともビュー右端ちょうど (Issue #317)', () => {
    // 実シーン経路の補助 pin: jsdom では表示器が fallback で GlyphRow が
    // 無く芯は測れないため、ここではスロット右端だけを絶対値で固定する。
    // スコア行の芯右端 = viewW − 8 の実測は N317-NXD-01
    // (NixieScoreDisplay.test.ts) と N317-L-01 (layout.test.ts) が担う。
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, 240, 480)
      scene.layoutScoreDisplay(layout.viewW, layout.boardX, layout.boardY)
      expect(display.x + layout.boardX + display.unitWidth).toBeCloseTo(
        layout.viewW,
        10
      )
    }
  })

  it('QA109-42: 旧 plain text スコアは撤去され、盤面の表示器は NixieScoreDisplay 1 点だけ', () => {
    scene = new GameScene(null)
    scene.initWithState(freshState())
    // 旧実装の scoreText フィールドは存在しない。
    expect(
      (scene as unknown as Record<string, unknown>).scoreText
    ).toBeUndefined()
    // 盤面直下の表示器は NixieScoreDisplay がちょうど 1 点。
    const displays = scene.board.children.filter(
      c => c instanceof NixieScoreDisplay
    )
    expect(displays).toHaveLength(1)
    // 盤面直下に `SCORE:` で始まる plain text は無い (表示器内部の
    // フォールバック Text は盤面の直接の子ではない)。
    const scoreTexts = scene.board.children.filter(
      c => c instanceof Text && c.text.startsWith('SCORE:')
    )
    expect(scoreTexts).toHaveLength(0)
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

  it('GS-02: タッチ hardDrop (ストリップ内・矩形より上のタップ) で board.tryHardDrop が呼ばれる (Issue #363)', () => {
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()
    canvas = makeTouchCanvas()
    touch = new TouchManager()
    touch.attach(canvas)
    // main.ts と同様に provider を設定する: ストリップ 160..208、
    // 矩形 top=200 / bottom=248、中心 200。
    touch.setTapSplitProvider(() => ({
      areas: [
        {
          rect: { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 },
          centerPx: 200,
        },
      ],
    }))
    unsub = scene!.attachInputs(null, touch)

    // ストリップ内・矩形より上のタップ → hardDrop。
    firePointer('pointerdown', 184, 100)
    firePointer('pointerup', 184, 100)
    expect(tryHardDrop).toHaveBeenCalledTimes(1)

    // 対照: 開始位置が下ゾーンなら、上方向へ大きくドラッグしても
    // hardDrop にはならない (開始位置で分類する, Issue #363)。
    firePointer('pointerdown', 184, 300)
    firePointer('pointermove', 184, 100)
    firePointer('pointerup', 184, 100)
    expect(tryHardDrop).toHaveBeenCalledTimes(1)
  })

  it('GS-03: キーボード left / right と ↓ の対コマンド (dropStart/dropEnd) の転送 (Issue #363)', () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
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
    // keydown で start が 1 回、keyup で end が 1 回。
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
    )
    expect(end).toHaveBeenCalledTimes(1)
  })

  it("P187-GS-01: 数字キー '4' (select4) はゲーム中は従来通り左移動として board へ届く (Issue #187)", () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    fireKey('4')

    expect(tryMove).toHaveBeenCalledTimes(1)
    expect(tryMove).toHaveBeenCalledWith(-1)
    expect(tryHardDrop).not.toHaveBeenCalled()
  })

  it('GS-04: タッチ left / right の転送と、下方向ドラッグの開始位置分類 (Issue #363)', () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene()
    canvas = makeTouchCanvas()
    touch = new TouchManager()
    touch.attach(canvas)
    unsub = scene!.attachInputs(null, touch)

    // 左半分タップ → left、右半分タップ → right。
    firePointer('pointerdown', 50, 100)
    firePointer('pointerup', 50, 100)
    firePointer('pointerdown', 300, 100)
    firePointer('pointerup', 300, 100)
    // 第 3 ジェスチャ: 下方向ドラッグでも開始位置 (100,100) の左半分
    // タップ分類になり、tryMove の 3 回目 (-1) になる (Issue #363)。
    firePointer('pointerdown', 100, 100)
    firePointer('pointermove', 100, 200)
    firePointer('pointerup', 100, 200)

    expect(tryMove).toHaveBeenCalledTimes(3)
    expect(tryMove).toHaveBeenNthCalledWith(1, -1)
    expect(tryMove).toHaveBeenNthCalledWith(2, 1)
    expect(tryMove).toHaveBeenNthCalledWith(3, -1)
    // ドラッグでは長押し対コマンドは呼ばれない。
    expect(start).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
  })

  it('GS144-01: provider 設定時はコンテナ中心の左右でブロックが動く (中心 100: x=50 → -1、x=150 → +1)', () => {
    // GS-04 は provider 未設定 (画面半分フォールバック) の回帰。
    // ここでは main.ts と同様に provider を設定し、中心を canvas 半分
    // (200) とは違う 100 に置く: x=150 は画面半分ルールなら left、
    // コンテナ中心基準なら right になる判別位置 (Issue #144)。
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    setupScene()
    canvas = makeTouchCanvas()
    touch = new TouchManager()
    touch.attach(canvas)
    touch.setTapSplitProvider(() => ({
      areas: [{ rect: null, centerPx: 100 }],
    }))
    unsub = scene!.attachInputs(null, touch)

    firePointer('pointerdown', 50, 100)
    firePointer('pointerup', 50, 100)
    firePointer('pointerdown', 150, 100)
    firePointer('pointerup', 150, 100)

    expect(tryMove).toHaveBeenCalledTimes(2)
    expect(tryMove).toHaveBeenNthCalledWith(1, -1)
    expect(tryMove).toHaveBeenNthCalledWith(2, 1)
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
    // Issue #144: provider は { areas: [{ rect, centerPx }] } 形式。
    // 中心 200 はこの describe の分類 (ストリップ内ゾーン) では判別に効かない。
    touch.setTapSplitProvider(() => ({
      areas: [{ rect: RECT, centerPx: 200 }],
    }))
    unsub = scene.attachInputs(null, touch)
  }

  it('GS105-01: 下ゾーン長押しで startFastFall がタイマー満了時に 1 回、endFastFall が離した時に 1 回だけ呼ばれる', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene()

    firePointer('pointerdown', BELOW.x, BELOW.y)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()

    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('GS105-02: 下ゾーンのクイックタップと下方向ドラッグはどちらも無発火で、start/end は呼ばれない (Issue #363)', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    setupScene()

    // クイックタップ (タイマー満了前に離す): 何も呼ばれない。
    firePointer('pointerdown', BELOW.x, BELOW.y)
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(start).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
    expect(tryMove).not.toHaveBeenCalled()
    expect(tryHardDrop).not.toHaveBeenCalled()

    // 下方向ドラッグ: 開始位置は下ゾーンなので無発火。
    firePointer('pointerdown', BELOW.x, BELOW.y)
    firePointer('pointermove', BELOW.x, BELOW.y + 100)
    firePointer('pointerup', BELOW.x, BELOW.y + 100)
    expect(start).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
    expect(tryMove).not.toHaveBeenCalled()
    expect(tryHardDrop).not.toHaveBeenCalled()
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

  /**
   * 表示器のフォールバック Text 群へアクセスするための補助。
   *
   * Issue #109 との統合 (マージ解消): HUD は plain text の `scoreText`
   * ではなくニキシー管表示器が担うため、TD108 の観測点も表示器側へ
   * 移した。Issue #148 で表示器は常時 `full` に統一され、タイム
   * アタックでもスコア行を持つ。時刻はタイムアタックでは
   * `state.elapsedMs` 駆動、スコアアタックでは表示器の内部時計。
   * ゲーム中 HUD の時刻整形は表示器の `M:SS.mmm` (Issue #236 で
   * ResultScene の `TIME` 表示と同一形式へ統一)。
   */
  function fallbackRowsOf(s: GameScene): {
    score: Text | null
    time: Text | null
  } {
    const display = scoreDisplayOf(s) as unknown as {
      fallbackScore: Text | null
      fallbackTime: Text | null
    }
    return { score: display.fallbackScore, time: display.fallbackTime }
  }

  it('NIX-01 (旧 TD108-TIME-06): 表示は常時 full で、タイムアタックでもスコア行があり、表示器インスタンスはモードを跨いで同一', () => {
    scene = new GameScene(null)
    const display = scoreDisplayOf(scene)

    const ta = freshState()
    ta.mode = 'timeAttack'
    ta.score = 250
    ta.elapsedMs = 0
    ta.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithState(ta)
    // Issue #148: ニキシー表示は常時 'full'。タイムアタックでも
    // スコア行 (フォールバック 'SCORE: 250' / '000250') と時間行の
    // 両方を持つ (旧仕様の time モード = スコア行なし、は廃止)。
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 250')
    expect(display.getScoreString()).toBe('000250')
    expect(fallbackRowsOf(scene).time?.text).toBe('0:00.000')
    expect(display.getTimeString()).toBe('0:00.000')

    const sa = freshState()
    sa.mode = 'scoreAttack'
    sa.score = 250
    scene.initWithState(sa)
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 250')
    expect(display.getScoreString()).toBe('000250')

    const ta2 = freshState()
    ta2.mode = 'timeAttack'
    ta2.score = 250
    scene.initWithState(ta2)
    // モード切替で表示器は作り直されない (同一インスタンス)。
    expect(scoreDisplayOf(scene)).toBe(display)
  })

  it('NIX-02: タイムアタックの経過時間は state 駆動で、二重加算されず state.elapsedMs と完全一致する', () => {
    scene = new GameScene(null)
    const ta = freshState()
    ta.mode = 'timeAttack'
    ta.score = 250
    ta.elapsedMs = 0
    ta.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithState(ta)
    const display = scoreDisplayOf(scene)

    scene.update(ticker(1500))
    // 表示器の内部時計ではなく state.elapsedMs への同期なので、
    // 1500ms の update で表示はちょうど 1500 (二重加算なら 3000)。
    expect(scene.getState()?.elapsedMs).toBe(1500)
    expect(display.getElapsedMs()).toBe(1500)
    expect(display.getElapsedMs()).toBe(scene.getState()?.elapsedMs)
    expect(display.getTimeString()).toBe('0:01.500')
    // スコア行は現在のスコアを出す。
    expect(display.getScoreString()).toBe('000250')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 250')
  })

  it('NIX-03 (旧 TD108-TIME-07): 復元したタイムアタックは update 前から保存済み elapsedMs とスコアを表示する', () => {
    scene = new GameScene(null)

    const restored = freshState()
    restored.mode = 'timeAttack'
    restored.elapsedMs = 65_000
    restored.score = 500
    restored.fallingBlock = { value: 1, col: 0, row: -2, velocity: 0 }
    scene.initWithState(restored)

    // update() を一切呼ばなくても、initWithState の reset → refresh
    // 同期で表示器は保存時点の経過時間 (65 秒 = 1:05.000) とスコアを
    // 出している。
    expect(scoreDisplayOf(scene).getElapsedMs()).toBe(65_000)
    expect(scoreDisplayOf(scene).getTimeString()).toBe('1:05.000')
    expect(fallbackRowsOf(scene).time?.text).toBe('1:05.000')
    expect(scoreDisplayOf(scene).getScoreString()).toBe('000500')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 500')
  })

  it('NIX-05: タイムアタックでも最後の 7 でない消去の差分 (+N) が表示され、スコア文字列が更新される', async () => {
    scene = new GameScene(null)
    const state = twoChainState()
    state.mode = 'timeAttack'
    // 最後の 7 ではないことを保証する残存 7 (連鎖には参加しない)。
    state.board[0][0] = 7
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)

    scene.update(ticker(16)) // 着地 → 連鎖開始 (QA109-37 と同じ盤面)。
    // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで
    // 進める (QA109-37 と同じ駆動。従来の単発 update では固定に届かず、
    // 本テストは origin/main 時点でもタイムアウトしていた)。
    for (let i = 0; i < 40; i++) scene.update(ticker(16))
    await waitForCondition(
      () => state.score === 320 && state.fallingBlock !== null
    )
    scene.update(ticker(16))

    // 2 連鎖の加点は scoreGainForClear の合計と一致し、差分表示にも届く。
    // Issue #166 の式で再計算: 両ステップとも 2 個グループ (基本点
    // 2²×20 = 80) で、L1 ×1 + L2 ×3 = 80 + 240 = 320 (旧式の 190 から変更)。
    const twoBlockGroup = {
      positions: new Set([0, 1]),
      blockCount: 2,
      isSevenRun: false,
      sevenRunLength: null,
    }
    const expectedGain =
      scoreGainForClear([twoBlockGroup], 1) +
      scoreGainForClear([twoBlockGroup], 2)
    expect(expectedGain).toBe(320)
    expect(state.score).toBe(expectedGain)
    expect(state.status).toBe('playing') // 7 が残るためクリアではない。
    expect(display.getDeltaString()).toBe(`+${expectedGain}`)
    expect(display.getScoreString()).toBe('000320')
    expect(fallbackScoreTextOf(scene).text).toBe('SCORE: 320')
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

/**
 * Issue #129: 「時々いきなり初速が早い落下がある」の再現テスト。
 *
 * 原因: ↓ (または ↑) を押し続けると OS のオートリピート keydown
 * (repeat: true) が連発されるが、KeyboardManager はそれを新しい押下と
 * 区別せず 'drop' / 'hardDrop' を再通知し続けていた。前ブロックを
 * 高速落下させるためにキーを押し続け、着地を見て離すまでの間
 * (反応時間) にスポーンした次ブロックへリピートが届くと、次ブロックは
 * プレイヤーが意図していないのにスポーン直後から高速落下
 * (↑ では即時ハードドロップ) を受けてしまう。着地タイミングと
 * リピート周期の位相で決まるため間欠的に見える。
 *
 * 本 describe は実 KeyboardManager → GameScene.attachInputs → PlayerBoard
 * の配線で、リピートが次ブロックへ漏れないことを固定する。
 */
describe('GameScene の ↓/↑ オートリピートとスポーン直後の初速 (Issue #129)', () => {
  let scene: GameScene | null = null
  let keyboard: KeyboardManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function fireKey(key: string, repeat = false): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        repeat,
        bubbles: true,
        cancelable: true,
      })
    )
  }

  function setupFalling(state: GameState): void {
    scene = new GameScene(null)
    scene.initWithState(state)
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard, null)
  }

  it('GS129-01: ↓ を押し続けて前ブロックを着地させても、リピートで次ブロックが高速落下しない', async () => {
    const state = freshState()
    // 着地直前の落下ブロック (空列・消去なし)。row > SPAWN_ROW なので
    // 空中フェーズではなく落下フェーズから始まる。
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 0 }
    setupFalling(state)
    const blockA = state.fallingBlock

    // ↓ の初回押下: A に保持 (held) がかかる (意図した高速落下)。
    // 即時ブーストは無いため keydown 直後の velocity はまだ 0 で、
    // 加速は update 後に効く: 1 ステップで A は着地する (保持が無ければ
    // 1 ステップでは着地しない位置)。
    fireKey('ArrowDown')
    expect(state.fallingBlock!.velocity).toBe(0)
    expect(
      (scene!.board as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(true)

    // A を着地させ、連鎖継続で B がスポーンするまで待つ。
    scene!.update(ticker(16))
    expect(blockA.row).toBe(9)
    for (let i = 0; i < 40; i++) scene!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== blockA
    )
    const blockB = state.fallingBlock!
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)

    // キーはまだ押し続けられている: オートリピートの keydown が
    // B のスポーン後に届く (プレイヤーはまだ ↓ を離していない)。
    fireKey('ArrowDown', true)
    fireKey('ArrowDown', true)

    // B は空中フェーズのまま静止し続ける (スポーン直後の初速は通常)。
    scene!.update(ticker(16))
    scene!.update(ticker(16))
    expect(state.fallingBlock).toBe(blockB)
    expect(blockB.velocity).toBe(0)
    expect(blockB.row).toBe(SPAWN_ROW)
  })

  it('GS129-02: ↑ を押し続けて前ブロックをハードドロップしても、リピートで次ブロックが即着地しない', async () => {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 3.0, velocity: 0 }
    setupFalling(state)
    const blockA = state.fallingBlock

    // ↑ の初回押下: A が即時着地する (意図したハードドロップ)。
    fireKey('ArrowUp')
    expect(state.board[9][4]).toBe(1)

    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== blockA
    )
    const blockB = state.fallingBlock!
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)

    // 押し続けによるリピートが B へ届いても、B はスポーン位置に留まる。
    fireKey('ArrowUp', true)
    expect(state.fallingBlock).toBe(blockB)
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)
  })

  it('GS129-03: ↓ を 1 回だけ押して A を着地させた後、キーイベントが無くても B は静止からの通常落下になる', async () => {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 0 }
    setupFalling(state)
    const blockA = state.fallingBlock

    // ↓ の初回押下 (repeat: false) 1 回だけ。A には意図通り効く:
    // keydown 直後は即時ブーストが無く velocity は 0 のまま、update を
    // 1 回回すと保持の下限で 1 ステップで着地する。
    fireKey('ArrowDown')
    expect(state.fallingBlock!.velocity).toBe(0)
    expect(
      (scene!.board as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(true)

    scene!.update(ticker(16))
    expect(blockA.row).toBe(9)
    for (let i = 0; i < 40; i++) scene!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== blockA
    )
    const blockB = state.fallingBlock!
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)

    // 以後キーイベントは一切送らない (GS129-01 の「リピートが届く」場合と
    // 対になる「何も届かない」場合)。B は空中フェーズ満了までは静止し、
    // 満了後は静止からの落下曲線をたどり、fast-fall 速度へ引き上げられる
    // ことはない。
    scene!.update(ticker(AIR_PHASE_MS)) // 満了フレームは空中として消費。
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)

    // 初回落下ステップ: 空中区間は自由落下 a=18 → v = 18 * 0.016 = 0.288。
    scene!.update(ticker(16))
    expect(blockB.velocity).toBeCloseTo(0.288, 6)
    expect(blockB.row).toBeGreaterThan(SPAWN_ROW)

    for (let i = 0; i < 20; i++) {
      scene!.update(ticker(16))
      expect(state.fallingBlock).toBe(blockB)
      expect(blockB.velocity).toBeGreaterThan(0)
      expect(blockB.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    }
  })

  it('GS129-04: B のスポーン後に改めて ↓ を押す (repeat: false) と、着水前の押下は gate で破棄され、着水後の押下で B に held がかかる (Issue #363)', async () => {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 0 }
    setupFalling(state)
    const blockA = state.fallingBlock

    const held = (): boolean =>
      (scene!.board as unknown as { fastFallHeld: boolean }).fastFallHeld
    const keyUp = (): void => {
      window.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true })
      )
    }

    fireKey('ArrowDown')
    scene!.update(ticker(16))
    for (let i = 0; i < 40; i++) scene!.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== blockA
    )
    const blockB = state.fallingBlock!
    expect(blockB.row).toBe(SPAWN_ROW)
    expect(blockB.velocity).toBe(0)
    // A 着地で held は解除済み。キーを離して押下記録も落とす。
    expect(held()).toBe(false)
    keyUp()

    // 離してから改めて押した新しい押下は B へ届くが、Issue #174 以降は
    // 着水前の ↓ は無効なため、空中フェーズ中のこの押下は保持状態を
    // 残さず gate で破棄される (fastFallHeld が立たないことで検証する)。
    fireKey('ArrowDown')
    expect(blockB.velocity).toBe(0)
    expect(held()).toBe(false)
    expect(blockB.row).toBe(SPAWN_ROW)
    keyUp()

    // B を着水を過ぎて深水 (ENTRY_DRAG ゾーン外) まで進める。
    scene!.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 200 && blockB.row <= 1.0; i++) {
      scene!.update(ticker(16))
    }
    expect(blockB.row).toBeGreaterThan(1.0)
    expect(held()).toBe(false)

    // 着水後の新しい押下 (repeat: false) で held が立つ。リピート抑止が
    // 本物の再押下まで止めてしまっていないこと (過剰抑止でないこと) を
    // 固定する。即時ブーストは無いため velocity は押下直後も不変で、
    // 次の update で深水の下限パターン (ステップ前に 12.0 へ引き上げ →
    // ステップ後 11.8848) になる。
    const velocityBefore = blockB.velocity
    fireKey('ArrowDown')
    expect(held()).toBe(true)
    expect(blockB.velocity).toBe(velocityBefore)

    scene!.update(ticker(16))
    expect(state.fallingBlock).toBe(blockB)
    expect(blockB.velocity).toBeCloseTo(11.8848, 4)
    expect(blockB.velocity).toBeLessThan(FAST_FALL_VELOCITY)

    // 離せば保持は解除される (押している間だけ加速)。
    keyUp()
    expect(held()).toBe(false)
  })
})

/**
 * 復元ラウンドトリップ (TC133, Issue #133)。
 *
 * codec 単体の往復同一性は gameStateCodec.test.ts が固定している。ここでは
 * 「つづきから」の実経路 — serialize 済みセーブを deserialize し、
 * GameScene.initWithState に渡した結果、getState() が元の state と深く
 * 一致する (初期化で欠落・正規化・補充が起きない) ことを固定する。
 */
describe('GameScene の復元ラウンドトリップ (TC133, Issue #133)', () => {
  let scene: GameScene | null = null

  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
  })

  it('TC133-08: deserialize(serialize(S)) → initWithState → getState() が S と深く一致する (fallingBlock あり)', () => {
    const original = createInitialGameState()
    // 特徴的な盤面 / スコア / ラン設定を持つ局面にする。
    original.board[9][0] = 3
    original.board[9][1] = 4
    original.board[8][1] = 2
    original.fallingBlock = { value: 5, col: 2, row: 3.5, velocity: -1.25 }
    original.score = 12340
    original.chainCount = 2
    original.status = 'paused'
    original.mode = 'timeAttack'
    original.difficulty = 'hard'
    original.elapsedMs = 65_000

    const restored = deserializeGameState(serializeGameState(original))
    if (!restored) throw new Error('deserializeGameState が null を返した')
    expect(restored).toEqual(original)
    expect(restored).not.toBe(original)

    scene = new GameScene(null)
    scene.initWithState(restored)
    // update() を回さない初期化直後の観測: 復元した局面がそのまま保持される。
    expect(scene.getState()).toEqual(original)
  })
})

/**
 * シングルプレイ不変 (Issue #147 テスト設計 TD147-18)。
 *
 * GameScene は PlayerBoard を rng 無指定で作り、リスタートも
 * `spawnNextBlock(nextState, Math.random)` を使う。共有列は対戦専用で、
 * シングルには一切混入しない。Math.random を stub に差し替えると
 * 全スポーンが決定的に再現できることで、そのことを間接的に縛る
 * (シード概念が GameScene の公開面に無いこともあわせて確認する)。
 */
describe('GameScene のシングル不変 (Issue #147)', () => {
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

  function isChaining(board: PlayerBoard): boolean {
    return (board as unknown as { isChaining: boolean }).isChaining
  }

  /** stub (0.5) 由来の補充ピース: generatePiece(0.5) = domino(3,3)。 */
  const stubDomino = {
    shape: 'domino',
    cells: [
      { value: 3, dCol: 0, dRow: 0 },
      { value: 3, dCol: 1, dRow: 0 },
    ],
  }
  const single = (value: number): unknown => ({
    shape: 'single',
    cells: [{ value, dCol: 0, dRow: 0 }],
  })

  it('TD147-18: GameScene 経由のシングルは共有列を使わず、全スポーンが Math.random stub から決定的に再現できる', async () => {
    // PlayerBoard の既定値は構築時点で評価されるため、構築前に stub する。
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    scene = new GameScene(null)
    // シード概念は GameScene の公開面に存在しない。
    expect(
      (scene as unknown as { getMatchSeed?: unknown }).getMatchSeed
    ).toBeUndefined()

    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithState(state)

    // 初期スポーン → 着地 → 次スポーン。
    const firstFalling = state.fallingBlock
    scene.board.update(ticker(16)) // 着地 (Issue #141 のロックディレイ始動)。
    // Issue #141 以降、着地だけでは固定しない: ロックディレイ (500ms) を
    // update の積み重ねで消化して初めて固定 → 連鎖 → 次スポーンへ進む
    // (本ファイルの他の実経路テストと同型の駆動。update 1 回で待つ旧
    // 駆動ではタイマーが進まず、次スポーンが永遠に来なかった)。
    for (let i = 0; i < 40; i++) scene.board.update(ticker(16))
    await waitForCondition(
      () =>
        state.fallingBlock !== null &&
        state.fallingBlock !== firstFalling &&
        !isChaining(scene!.board)
    )
    expect(state.fallingBlock!.value).toBe(1)
    expect(state.nextBlocks).toEqual([single(2), stubDomino])

    // リスタート → スポーン (GameScene.restart の Math.random 経路)。
    scene.setRestartSource({ build: () => freshState() })
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard, null)
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'r',
        bubbles: true,
        cancelable: true,
      })
    )
    const restarted = scene.board.getState()!
    expect(restarted).not.toBe(state)
    expect(restarted.fallingBlock!.value).toBe(1)
    expect(restarted.nextBlocks).toEqual([single(2), stubDomino])

    // リスタート後も着地 → 次スポーンが stub から決定的に進む。
    const restartedFalling = restarted.fallingBlock
    scene.board.tryHardDrop()
    await waitForCondition(
      () =>
        restarted.fallingBlock !== null &&
        restarted.fallingBlock !== restartedFalling &&
        !isChaining(scene!.board)
    )
    expect(restarted.fallingBlock!.value).toBe(2)
    expect(restarted.nextBlocks).toEqual([stubDomino, stubDomino])
  })
})

/**
 * GameScene の回転配線 (Issue #110 / #142)。
 *
 * 実 TouchManager の 2 本指ひねりが GameScene.attachInputs 経由で
 * 落下中ピースへ届くこと (CW / CCW 両方向) と、ポーズ中はコマンドが
 * 発火しても PlayerBoard.tryRotate で拒否されピースが変わらないことを
 * 固定する (VS-R1b と同じ実ジェスチャ経路)。
 */
describe('GameScene の回転配線 (Issue #142)', () => {
  let scene: GameScene | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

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
  })

  /** L ピースが水中落下中の局面を作り、実 TouchManager を配線する。 */
  function setupScene(): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 2,
      row: 3.5,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    scene = new GameScene(null)
    scene.initWithState(state)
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
    unsub = scene.attachInputs(null, touch)
    return state
  }

  function firePointer(
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    pointerId: number,
    x: number,
    y: number
  ): void {
    canvas!.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId,
        clientX: x,
        clientY: y,
      })
    )
  }

  /** pointer1=(100,300) 中心・半径 100 のひねりを合計 ±50° 流す。 */
  function twist(totalDegSteps: number[]): void {
    firePointer('pointerdown', 1, 100, 300)
    firePointer('pointerdown', 2, 200, 300)
    for (const deg of totalDegSteps) {
      const rad = (deg * Math.PI) / 180
      firePointer(
        'pointermove',
        2,
        100 + 100 * Math.cos(rad),
        300 + 100 * Math.sin(rad)
      )
    }
    firePointer('pointerup', 2, 100, 300)
    firePointer('pointerup', 1, 100, 300)
  }

  function offsetPairs(state: GameState): string[] {
    return (state.fallingBlock?.cells ?? []).map(c => `${c.dCol},${c.dRow}`)
  }

  it('GS-R1: 実 TouchManager の +50° ひねりで L ピースが CW 写像になり、アンカー列は不変', () => {
    const state = setupScene()
    twist([10, 20, 30, 40, 50])
    expect(offsetPairs(state)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('GS-R2: 実 TouchManager の -50° ひねりで L ピースが CCW 写像になる', () => {
    const state = setupScene()
    twist([-10, -20, -30, -40, -50])
    // piece.ts rotateCells の CCW 写像: (dCol,dRow) → (dRow,-dCol)。
    expect(offsetPairs(state)).toEqual(['0,0', '1,0', '1,-1'])
    expect(state.fallingBlock?.col).toBe(2)
  })

  it('INT-R1: ポーズ中は +50° ひねりのコマンドが届いてもピースのオフセットは不変 (拒否は PlayerBoard.tryRotate)', () => {
    const state = setupScene()
    scene!.board.togglePause()
    expect(state.status).toBe('paused')
    const before = JSON.stringify(state.fallingBlock)
    twist([10, 20, 30, 40, 50])
    expect(offsetPairs(state)).toEqual(['0,0', '0,1', '1,1'])
    expect(JSON.stringify(state.fallingBlock)).toBe(before)
  })
})

describe('GameScene の問題配線 (Issue #169)', () => {
  let scene: GameScene | null = null
  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
  })

  it('P169-GS-01: setProblemGoal / setSeededSources は盤面へ委譲され、問題終了は onProblemEnd へ同じ結果で転送される', async () => {
    scene = new GameScene(null)
    const state = freshState()
    state.mode = 'scoreAttack'
    state.board[9][1] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 7, col: 3, row: 9, velocity: 0 }
    scene.initWithState(state)

    // 目標の委譲: 盤面側で観測できる。
    scene.setProblemGoal({ type: 'make777' })
    expect(scene.board.getProblemGoal()).toEqual({ type: 'make777' })

    // ソースの委譲: ロック後のスポーン補充がスタブソースに従う。
    const stubPiece = singleCellPiece(6)
    scene.setSeededSources({ pieceSource: () => stubPiece })

    const onProblemEnd = vi.fn()
    scene.onProblemEnd = onProblemEnd

    scene.board.tryHardDrop()
    // GameScene 経由の盤面は chainStepDelayMs の DI を受けないため、
    // 連鎖の実時間解決を状態変化のポーリングで待つ。
    await waitForCondition(() => state.status === 'cleared')

    expect(onProblemEnd).toHaveBeenCalledTimes(1)
    expect(onProblemEnd).toHaveBeenCalledWith({
      success: true,
      movesUsed: 1,
      score: state.score,
    })
  })

  it('P169-GS-01b: setSeededSources の補充ピースが Next キューの末尾に現れる', async () => {
    scene = new GameScene(null)
    const state = freshState()
    state.mode = 'scoreAttack'
    state.fallingBlock = { value: 1, col: 0, row: 9, velocity: 0 }
    scene.initWithState(state)
    const stubPiece = singleCellPiece(6)
    scene.setSeededSources({ pieceSource: () => stubPiece })

    scene.board.tryHardDrop()
    await wait(20)

    expect(state.status).toBe('playing')
    expect(state.nextBlocks[1]).toEqual(stubPiece)
  })

  it('P169-GS-02: R リスタートで盤面のライブソース (配布列 + お邪魔 RNG) が再構築した問題へ再バインドされ、配布列とお邪魔列が先頭から再現される (レビュー MUST-1)', async () => {
    // 盤面は空、配布は 5/6 の単体ピース交互 (合計 7 の消去は起きず、
    // 7 も出ないため問題は終わらない)。シードはお邪魔列を決める。
    const problem: ProblemDefinition = {
      version: 1,
      id: 'rst-single',
      cols: 5,
      rows: 10,
      board: Array.from({ length: 10 }, () => '.....'),
      seed: 'rst-seed',
      dealt: [5, 6, 5, 6, 5, 6, 5, 6].map(v => ({
        shape: 'single' as const,
        values: [v as BlockValue],
      })),
      goal: { type: 'make777' },
    }
    type Sources = {
      pieceSource: () => GameState['nextBlocks'][number]
      garbageRng: () => number
    }
    scene = new GameScene(null)
    // main.ts の配線と同じ形: build が新しいビルドのソース一式を
    // latest へ差し替え、プロバイダがそれを restart へ渡す。
    let latest: Sources | null = null
    scene.setRestartSource({
      build: () => {
        const reb = buildGameStateFromProblem(problem)
        if (!reb.ok) return null
        latest = {
          pieceSource: reb.value.pieceSource,
          garbageRng: reb.value.garbageRng,
        }
        return reb.value.state
      },
    })
    scene.setRestartSourcesProvider(() => latest)
    const built = buildGameStateFromProblem(problem)
    if (!built.ok) throw new Error(built.error)
    latest = {
      pieceSource: built.value.pieceSource,
      garbageRng: built.value.garbageRng,
    }
    scene.setProblemGoal(problem.goal)
    scene.setSeededSources({
      pieceSource: built.value.pieceSource,
      garbageRng: built.value.garbageRng,
    })
    const state = built.value.state
    spawnNextBlock(state, Math.random, built.value.pieceSource)
    scene.initWithState(state)

    // ランを進める: 1 手ロックして配布列を 4 個目まで消費し、
    // お邪魔 RNG も 2 個分進める (リスタート前のソース位置をずらす)。
    scene.board.tryHardDrop()
    await waitForCondition(
      () => scene!.board.getMovesUsed() === 1 && state.fallingBlock !== null
    )
    scene.board.garbageReceived(2)

    const keyboard = new KeyboardManager()
    keyboard.attach(window)
    const unsub = scene.attachInputs(keyboard, null)
    try {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'r',
          bubbles: true,
          cancelable: true,
        })
      )
      const restarted = scene.getState()
      expect(restarted).not.toBeNull()
      expect(restarted).not.toBe(state)
      if (restarted === null) return

      // リスタート直後のキューと落下ピースは、新鮮なビルド + スポーン
      // と完全一致する (配布列が先頭から再現される)。
      const fresh = buildGameStateFromProblem(problem)
      if (!fresh.ok) throw new Error(fresh.error)
      spawnNextBlock(fresh.value.state, Math.random, fresh.value.pieceSource)
      expect(restarted.nextBlocks).toEqual(fresh.value.state.nextBlocks)
      expect(restarted.fallingBlock?.cells).toEqual(
        fresh.value.state.fallingBlock?.cells
      )

      // お邪魔列も先頭から再現される (前ランの続きではない)。
      const freshGarbage = createGarbageRng('rst-seed')
      const expectedGarbage = Array.from({ length: 3 }, () =>
        generateGarbageValue(freshGarbage)
      )
      scene.board.garbageReceived(3)
      expect(scene.board.getPendingGarbageIn()).toEqual(expectedGarbage)

      // リスタート後のロック補充も再バインドされたソースの続き
      // (配布 4 個目 = 6) で、前ランの消費済みソースではない。
      scene.board.tryHardDrop()
      await waitForCondition(
        () =>
          scene!.board.getMovesUsed() === 1 && restarted.fallingBlock !== null
      )
      expect(restarted.nextBlocks).toEqual([
        singleCellPiece(5),
        singleCellPiece(6),
      ])
    } finally {
      unsub()
      keyboard.detach()
    }
  })
})

/**
 * GameScene の着水ゲート配線 (Issue #174、テスト設計パスの不足分)。
 *
 * シングルプレイで、空中フェーズ中のタッチ 'dropStart'、
 * オートリピートを跨いだ ↓、テンキー 2 (Numpad2) がいずれも
 * PlayerBoard の着水ゲートで破棄されることを実 Manager 経由で固定する。
 * 既存の GS129-04 がキーボード ↓ の基本 (空中破棄 → 着水後の再押下で
 * 有効) を固定済みで、ここはその周辺経路の追加観点。
 */
describe('GameScene の着水ゲート配線 (Issue #174)', () => {
  let scene: GameScene | null = null
  let keyboard: KeyboardManager | null = null
  let touch: TouchManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    touch = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function fireKey(key: string, repeat = false, code?: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code,
        repeat,
        bubbles: true,
        cancelable: true,
      })
    )
  }

  function fireKeyUp(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })
    )
  }

  /** TouchManager の private dispatch を直接叩いてコマンドを配線へ流す。 */
  function dispatchTouch(cmd: TouchCommand, areaIndex = 0): void {
    ;(
      touch as unknown as {
        dispatch(c: TouchCommand, a: number): void
      }
    ).dispatch(cmd, areaIndex)
  }

  interface BoardGate {
    fastFallHeld: boolean
    airPhaseRemainingMs: number
  }
  function gate(): BoardGate {
    return scene!.board as unknown as BoardGate
  }

  /** ホバー中 (空中フェーズ) の単セルピースを持つ局面を作る。 */
  function setupHovering(): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { value: 2, col: 2, row: SPAWN_ROW, velocity: 0 }
    scene = new GameScene(null)
    scene.initWithState(state)
    return state
  }

  it('N174-03: 空中フェーズ中のタッチ dropStart は破棄され、空中タイマーも消費されない (Issue #363)', () => {
    const state = setupHovering()
    touch = new TouchManager()
    unsub = scene!.attachInputs(null, touch)
    expect(gate().airPhaseRemainingMs).toBe(AIR_PHASE_MS)

    // Issue #363 でタッチの単発 'drop' コマンド自体が撤去されたため、
    // ここでは dropStart の破棄のみで固定する。
    dispatchTouch('dropStart')
    expect(state.fallingBlock!.velocity).toBe(0)
    expect(state.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(gate().fastFallHeld).toBe(false)
    expect(gate().airPhaseRemainingMs).toBe(AIR_PHASE_MS)
  })

  it('N174-08: 空中で押した ↓ は着水を跨いだオートリピートでも効かず、離して押し直して初めて効く', () => {
    const state = setupHovering()
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)
    const block = state.fallingBlock!

    // 空中フェーズ中の初回押下 (repeat: false) はゲートで破棄される。
    fireKey('ArrowDown')
    expect(block.velocity).toBe(0)
    expect(gate().fastFallHeld).toBe(false)

    // 押し続けたまま着水させる (空中満了 → 自由落下 → 着水)。
    scene!.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 100 && block.row < -0.5; i++) {
      scene!.update(ticker(16))
    }
    expect(block.row).toBeGreaterThanOrEqual(-0.5)
    expect(gate().fastFallHeld).toBe(false)

    // 着水後に届くオートリピート (repeat: true) は新しい押下ではない
    // ため、やはり何も起きない。
    const velocityBefore = block.velocity
    fireKey('ArrowDown', true)
    expect(block.velocity).toBe(velocityBefore)
    expect(gate().fastFallHeld).toBe(false)

    // 離してから改めて押した押下で初めて dropStart が届き held が立つ。
    // 即時ブーストは無いため velocity は押下直後も不変で、次の update で
    // 速度下限が効いて FAST_FALL 付近まで上がる (保持中のみ)。
    fireKeyUp('ArrowDown')
    fireKey('ArrowDown')
    expect(gate().fastFallHeld).toBe(true)
    expect(block.velocity).toBe(velocityBefore)
    scene!.update(ticker(16))
    expect(block.velocity).toBeGreaterThan(10)
    expect(block.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    // 離せば保持は解除される。
    fireKeyUp('ArrowDown')
    expect(gate().fastFallHeld).toBe(false)
  })

  it('N174-09: 空中フェーズ中のテンキー 2 (Numpad2) も ArrowDown と同じく破棄される', () => {
    const state = setupHovering()
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    fireKey('2', false, 'Numpad2')

    // 経路自体は startFastFall まで届いているが、着水ゲートで破棄され
    // held は立たない (velocity も 0 のまま)。
    expect(start).toHaveBeenCalledTimes(1)
    expect(state.fallingBlock!.velocity).toBe(0)
    expect(state.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(gate().fastFallHeld).toBe(false)
    expect(gate().airPhaseRemainingMs).toBe(AIR_PHASE_MS)
  })
})

/**
 * Issue #363 の新規観点: タッチ×着水ゲートの合成と、長押し cancel 系の
 * board 到達。
 *
 * - 空中フェーズ中に下ゾーンを押し始めて保持タイマーが満了すると
 *   dropStart は配線へ出るが board の着水ゲートで破棄され、着水後も
 *   held は立たない (押し直しが必要)。
 * - 下ゾーン長押しで dropStart が立った後の pointercancel / window
 *   blur / detach は、いずれも dropEnd として GameScene 経由で
 *   endFastFall を呼び、held を解除する。
 */
describe('GameScene のタッチ長押しとゲート/キャンセルの合成 (Issue #363)', () => {
  let scene: GameScene | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  const BELOW = { x: 184, y: 300 }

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
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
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

  function held(): boolean {
    return (scene!.board as unknown as { fastFallHeld: boolean }).fastFallHeld
  }

  function setupScene(state: GameState): void {
    scene = new GameScene(null)
    scene.initWithState(state)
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
    touch.setTapSplitProvider(() => ({
      areas: [{ rect: RECT, centerPx: 200 }],
    }))
    unsub = scene.attachInputs(null, touch)
  }

  function stateWithFalling(row: number): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { value: 2, col: 2, row, velocity: 0 }
    return state
  }

  it('GS363-05: 空中フェーズ中に下ゾーンを押し始めてタイマー満了で dropStart が出ても gate で破棄され、着水後も held は立たず押し直しが必要', () => {
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const state = stateWithFalling(SPAWN_ROW)
    setupScene(state)
    const block = state.fallingBlock!

    // 空中フェーズ中に押し始め、保持タイマーを満了させる。
    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    // dropStart は board まで届くが、着水ゲートで破棄される。
    expect(start).toHaveBeenCalledTimes(1)
    expect(held()).toBe(false)

    // 押したまま着水させる (空中満了 → 自由落下 → 着水)。
    scene!.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 200 && block.row < -0.5; i++) {
      scene!.update(ticker(16))
    }
    expect(block.row).toBeGreaterThanOrEqual(-0.5)
    // 保持し続けても held は立たない (破棄された押下は遡って効かない)。
    expect(held()).toBe(false)
    expect(block.velocity).toBeLessThan(FAST_FALL_VELOCITY)

    // 離して押し直すと、今度は着水済みのため held が立つ。
    firePointer('pointerup', BELOW.x, BELOW.y)
    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(2)
    expect(held()).toBe(true)
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(held()).toBe(false)
  })

  it('GS363-06a: 下ゾーン長押しの dropStart 後に pointercancel で dropEnd が届き held が解除される', () => {
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene(stateWithFalling(3.0))

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(held()).toBe(true)

    firePointer('pointercancel', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(held()).toBe(false)
  })

  it('GS363-06b: 下ゾーン長押しの dropStart 後に window blur で dropEnd が届き held が解除される', () => {
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene(stateWithFalling(3.0))

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(held()).toBe(true)

    window.dispatchEvent(new Event('blur'))
    expect(end).toHaveBeenCalledTimes(1)
    expect(held()).toBe(false)
  })

  it('GS363-06c: 下ゾーン長押しの dropStart 後に detach で dropEnd が届き held が解除される', () => {
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    setupScene(stateWithFalling(3.0))

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(held()).toBe(true)

    touch!.detach()
    expect(end).toHaveBeenCalledTimes(1)
    expect(held()).toBe(false)
  })
})

describe('GameScene の手数表示 (Issue #176)', () => {
  let scene: GameScene | null = null

  afterEach(() => {
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  /** フォールバック表示の手数 Text。 */
  function fallbackMovesTextOf(s: GameScene): Text {
    return (scoreDisplayOf(s) as unknown as { fallbackMoves: Text })
      .fallbackMoves
  }

  /** 着地直前の落下ブロックを持つ fresh state。 */
  function landingState(): GameState {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  /** prev とは別のピースがスポーンするまで待つ。 */
  async function waitSpawn(
    state: GameState,
    prev: GameState['fallingBlock']
  ): Promise<void> {
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== prev
    )
  }

  it('M176-GS-01: ハードドロップの手数は update を挟まず同期で表示へ届く (1 手遅れなし)', async () => {
    scene = new GameScene(null)
    const state = landingState()
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)
    expect(display.getMovesString()).toBe('000')
    expect(fallbackMovesTextOf(scene).text).toBe('000')

    const first = state.fallingBlock
    scene.board.tryHardDrop()
    // update を 1 回も呼ばないうちに表示が進んでいること。
    expect(display.getMovesString()).toBe('001')
    expect(fallbackMovesTextOf(scene).text).toBe('001')

    // スポーンした次ピースを落とす (着地位置へ進めてからハードドロップ)。
    await waitSpawn(state, first)
    state.fallingBlock!.row = 8.99
    scene.board.tryHardDrop()
    expect(display.getMovesString()).toBe('002')
    expect(fallbackMovesTextOf(scene).text).toBe('002')
  })

  it('M176-GS-02: ロックディレイ経路でも、カウンタが 1 になった update と同じフレームで表示が 001 になる', async () => {
    scene = new GameScene(null)
    const state = landingState()
    const piece = state.fallingBlock
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)

    const pairs: [number, string][] = []
    for (let i = 0; i < 60; i++) {
      scene.update(ticker(16))
      pairs.push([scene.board.getMovesUsed(), display.getMovesString()])
    }
    // カウンタ 1 のペアはすべて表示も '001' (カウンタだけ先行する
    // フレームが存在しない)。
    const ones = pairs.filter(([count]) => count === 1)
    expect(ones.length).toBeGreaterThan(0)
    for (const [, shown] of ones) expect(shown).toBe('001')
    // 最初にカウンタが 1 になったペア自体が '001' を示している。
    const firstOne = pairs.findIndex(([count]) => count === 1)
    expect(pairs[firstOne][1]).toBe('001')

    // 連鎖完了 + 次スポーン後も表示は '001' のまま。
    await waitForCondition(
      () => state.fallingBlock !== null && state.fallingBlock !== piece
    )
    scene.update(ticker(16))
    expect(display.getMovesString()).toBe('001')
  })

  it('M176-GS-03: メーター・内部カウンタ・state.moves は常に一致する (3 手後)', async () => {
    scene = new GameScene(null)
    const state = landingState()
    scene.initWithState(state)
    const display = scoreDisplayOf(scene)
    expect(display.getMovesString()).toBe('000')
    expect(scene.board.getMovesUsed()).toBe(0)
    expect(state.moves).toBe(0)

    for (let n = 1; n <= 3; n++) {
      const prev = state.fallingBlock
      scene.board.tryHardDrop()
      expect(scene.board.getMovesUsed()).toBe(n)
      if (n < 3) {
        await waitSpawn(state, prev)
        state.fallingBlock!.row = 8.99
      }
    }
    expect(scene.board.getMovesUsed()).toBe(3)
    expect(state.moves).toBe(3)
    expect(display.getMovesString()).toBe('003')
  })

  it('M176-GS-04: scoreWithinMoves 問題では 現在/上限 がシーン表示に出て、ロックと同期する', async () => {
    scene = new GameScene(null)
    const state = landingState()
    scene.initWithState(state)
    scene.setProblemGoal({
      type: 'scoreWithinMoves',
      targetScore: 99999,
      maxMoves: 10,
    })
    const display = scoreDisplayOf(scene)

    scene.update(ticker(16)) // バックストップの追従 tick。
    expect(display.getMovesString()).toBe('00/10')

    const first = state.fallingBlock
    scene.board.tryHardDrop()
    // 追加の tick なしで即時に進む。
    expect(display.getMovesString()).toBe('01/10')

    await waitSpawn(state, first)
    state.fallingBlock!.row = 8.99
    scene.board.tryHardDrop()
    expect(display.getMovesString()).toBe('02/10')
  })

  it('M176-GS-05: 上限の無い問題目標 (make777 / clearTargets) では plain 表示のまま', async () => {
    for (const goal of [
      { type: 'make777' },
      { type: 'clearTargets' },
    ] as const) {
      scene = new GameScene(null)
      const state = landingState()
      scene.initWithState(state)
      scene.setProblemGoal(goal)
      const display = scoreDisplayOf(scene)
      scene.update(ticker(16))
      expect(display.getMovesString()).toBe('000')
      expect(display.getMovesString()).not.toContain('/')
      scene.board.tryHardDrop()
      expect(display.getMovesString()).toBe('001')
      scene.destroy()
      scene = null
    }
  })

  it('M176-GS-06: 問題目標が無ければロック後も plain 表示 (スラッシュなし)', async () => {
    scene = new GameScene(null)
    const state = landingState()
    scene.initWithState(state)
    scene.board.tryHardDrop()
    const shown = scoreDisplayOf(scene).getMovesString()
    expect(shown).toBe('001')
    expect(shown).not.toContain('/')
  })

  it('M176-GS-07: initWithState の復元で手数表示が保存値から始まり、旧形式 state では 000', async () => {
    scene = new GameScene(null)
    const restored = landingState()
    restored.moves = 42
    restored.score = 500
    scene.initWithState(restored)
    const display = scoreDisplayOf(scene)
    // update を呼ばなくても復元値が出ている。
    expect(display.getMovesString()).toBe('042')
    expect(scene.board.getMovesUsed()).toBe(42)

    scene.board.tryHardDrop()
    expect(display.getMovesString()).toBe('043')

    // Issue #176 以前の state (moves キー無し) は 0 から。
    const legacy = landingState()
    delete legacy.moves
    scene.initWithState(legacy)
    expect(display.getMovesString()).toBe('000')
    expect(scene.board.getMovesUsed()).toBe(0)
  })

  it('M176-GS-08: 再初期化で手数表示が漏れず 000 に戻る', async () => {
    scene = new GameScene(null)
    const state = landingState()
    scene.initWithState(state)
    const first = state.fallingBlock
    scene.board.tryHardDrop()
    await waitSpawn(state, first)
    state.fallingBlock!.row = 8.99
    scene.board.tryHardDrop()
    expect(scoreDisplayOf(scene).getMovesString()).toBe('002')

    scene.initWithState(freshState())
    expect(scoreDisplayOf(scene).getMovesString()).toBe('000')
    expect(scene.board.getMovesUsed()).toBe(0)
  })

  it('M176-GS-09: codec を往復した state の復元でも手数表示が保存値から始まる', () => {
    scene = new GameScene(null)
    const state = landingState()
    state.moves = 42
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    scene.initWithState(restored!)
    expect(scoreDisplayOf(scene).getMovesString()).toBe('042')
    expect(scene.board.getMovesUsed()).toBe(42)
  })
})

/**
 * GameScene のバトルキー遮断 (Issue #49)。
 *
 * GameScene はバトルチャンネルを登録しないため、バトル専用キー
 * (WASD / QE / ',' / '.') はシングルでは完全無反応でなければならない
 * (KB49-KM-06 のシーン側)。対照ケースとして共有キーが従来通り届く
 * ことも固定し、無反応が「キーボード全体の死」ではないことを示す。
 */
describe('GameScene のバトルキー遮断 (Issue #49)', () => {
  let scene: GameScene | null = null
  let keyboard: KeyboardManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    if (scene) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function fireKey(key: string): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(ev)
    return ev
  }

  /** 水中落下中のピースを持つ局面を作り、入力を attach する。 */
  function setupScene(): GameState {
    const state = freshState()
    state.board[0][0] = 7
    state.fallingBlock = { value: 1, col: 2, row: 3.5, velocity: 0 }
    scene = new GameScene(null)
    scene.initWithState(state)
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard, null)
    return state
  }

  it('KB49-SG-01: バトル専用キーはシングルでは完全無反応 (state 不変・preventDefault なし)', () => {
    const state = setupScene()
    const before = JSON.stringify(state)
    const keys = [
      'a',
      'd',
      's',
      'w',
      'q',
      'e',
      ',',
      '.',
      'A',
      'D',
      'S',
      'W',
      'Q',
      'E',
      '<',
      '>',
    ]
    const events = keys.map(key => fireKey(key))
    expect(JSON.stringify(state)).toBe(before)
    for (const ev of events) expect(ev.defaultPrevented).toBe(false)
  })

  it('KB49-SG-02: 共有キー (矢印 / z / x) は従来通り届く (KB49-SG-01 の対照)', () => {
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    const tryHardDrop = vi.spyOn(PlayerBoard.prototype, 'tryHardDrop')
    const tryRotate = vi.spyOn(PlayerBoard.prototype, 'tryRotate')
    const state = setupScene()

    fireKey('ArrowLeft')
    expect(state.fallingBlock!.col).toBe(1)
    fireKey('ArrowUp')
    expect(state.board[9][1]).toBe(1)
    fireKey('z')
    fireKey('x')

    expect(tryMove).toHaveBeenCalledTimes(1)
    expect(tryMove).toHaveBeenCalledWith(-1)
    expect(tryHardDrop).toHaveBeenCalledTimes(1)
    expect(tryRotate).toHaveBeenCalledTimes(2)
    expect(tryRotate).toHaveBeenNthCalledWith(1, 'left')
    expect(tryRotate).toHaveBeenNthCalledWith(2, 'right')
  })
})
