/**
 * VersusScene のユニットテスト (Issue #54 / レビュー指摘 S12)。
 *
 * 対象:
 * - `transferGarbage`: from の pendingGarbageOut を consume して to に送る量計算。
 * - `handleEnd`: gameover からの勝敗判定と `settled` ガード (Issue #83 で勝敗は
 *   相手の gameover のみに一本化)。
 * - 引き分け (onDraw) が存在しないこと (Issue #60 で撤去。同時終了は構造的に観測
 *   不能なため、勝敗は先着確定に統一)。
 *
 * `transferGarbage` / `handleEnd` は private のため、ブラケットアクセスで直接叩く。
 * 本来の発火経路 (PlayerBoard の onChain/onGameOver) は `runChain` の
 * 非同期物理ループ越しでしか起動できず、ユニットテストとしては非決定的になる。
 * private 1 メソッドの入出力契約を deterministic に縛るのが目的なので、
 * 配線 (どのコールバックが handleEnd の引数に対応するか) は
 * 別途 GameScene/main 経由の結合確認に委ね、ここでは判定ロジック単体を検証する。
 *
 * jsdom 環境 (vitest.config.ts の scenes グロブ)。PIXI.Text は canvas 無しでも
 * 構築できる (描画はしないので測定が劣化するだけ)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { VersusScene } from './VersusScene'
import { PlayerBoard } from './PlayerBoard'
import { KeyboardManager } from '../input/KeyboardManager'
import { TouchManager } from '../input/TouchManager'
import { AIR_PHASE_MS, SPAWN_ROW, spawnNextBlock } from '../game/spawn'
import { FAST_FALL_VELOCITY } from '../input/constants'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'

/** private メソッドへ型付きでアクセスするための補助。 */
interface VersusSceneInternals {
  transferGarbage(from: PlayerBoard, to: PlayerBoard): void
  handleEnd(side: 'p1' | 'p2'): void
}
function internals(scene: VersusScene): VersusSceneInternals {
  return scene as unknown as VersusSceneInternals
}

/** 空盤面 (cols=5, rows=10)、status=playing の独立 state を 1 つ作る。 */
function freshState(): GameState {
  return createInitialGameState()
}

/**
 * 条件が真になるまでポーリングで待つ (Issue #83 レビュー should)。
 *
 * 連鎖の完了待ちを「固定長の実時間 wait」から「状態変化の観測」に移す
 * ための補助。連鎖は chainStepDelayMs の DI で短縮済みのため、完了は
 * 次スポーンやお邪魔到達といった状態変化で決定的に観測できる。
 * タイムアウト時は条件未達としてテストを失敗させる。
 */
async function waitForCondition(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!cond()) {
    if (Date.now() > deadline) {
      throw new Error('waitForCondition: 条件が満たされなかった')
    }
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('VersusScene.handleEnd 勝敗判定 (S12)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('P2 が gameover → P1 の不戦勝 (onP1Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('P1 が gameover → P2 の勝ち (onP2Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
  })

  it('settled ガード: 2 回目以降の handleEnd は no-op (先着のみ確定)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    // P2 gameover で確定 (P1 勝ち)。
    internals(scene).handleEnd('p2')
    // 直後に P1 gameover が来ても無視される (両者同時 = 先着勝ち)。
    internals(scene).handleEnd('p1')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('initWithStates が settled をリセットし、再度判定できる', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)

    // 再初期化で settled=false に戻る → 次の局面で再び判定できる。
    scene.initWithStates(freshState(), freshState())
    internals(scene).handleEnd('p1')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    // P1 は再計上されない (1 回のまま)。
    expect(onP1Win).toHaveBeenCalledTimes(1)
  })

  it('引き分けは仕様外: 両者同時終了でも先着勝ちに収束する (Issue #60 で onDraw 撤去)', () => {
    // Issue #60 決着: 引き分け (onDraw) は撤去した。2 盤面の gameover は
    // `runChain(...).then(...)` の非同期継続内で「status 確定 → コールバック発火」を
    // 不可分に行い、イベントループ上で必ず逐次実行されるため、先着が settled を立てて
    // 勝者を確定し、後続の handleEnd は no-op になる。「同一フレーム同時終了」は
    // 構造的に観測できないので、引き分けはこの設計に存在しない概念として確定させた。
    //
    // ここでは「両者がほぼ同時に終了通知してきても」先着勝ちに収束することを縛る
    // (p2 gameover が先着 → p1 勝ち。続く p1 gameover は settled で無視)。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2')
    internals(scene).handleEnd('p1')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('VersusSceneCallbacks に onDraw が存在しない (撤去の型レベル回帰防止)', () => {
    // 撤去後に onDraw が再導入されたら型として検知できるよう、余剰プロパティ
    // チェックを効かせて縛る。VersusSceneCallbacks に onDraw が再び宣言されると
    // 下の @ts-expect-error が「未使用の抑制」になり tsc が失敗する = 回帰検知。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({
      onP1Win,
      onP2Win,
      // @ts-expect-error onDraw は Issue #60 で撤去済み。再導入されたらこの行が
      // 型エラーでなくなり @ts-expect-error が浮く → ビルドが赤くなる。
      onDraw: () => {},
    })
    // ランタイムでも、勝敗確定は P1/P2 の二者のみで完結する。
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })
})

describe('VersusScene.transferGarbage 送信量計算 (S12)', () => {
  let scene: VersusScene | null = null
  let from: PlayerBoard | null = null
  let to: PlayerBoard | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    if (from && !from.destroyed) from.destroy()
    if (to && !to.destroyed) to.destroy()
    scene = from = to = null
  })

  /** PlayerBoard の private pendingGarbageOut を直接積む補助 (連鎖を回さずに量だけ用意)。 */
  function setPending(pb: PlayerBoard, n: number): void {
    ;(pb as unknown as { pendingGarbageOut: number }).pendingGarbageOut = n
  }

  it('from に溜まった量を to に転送し、from は 0 にクリアされる', () => {
    scene = new VersusScene({})
    // RNG を固定して受け取り側のお邪魔値を決定論化 (rng=0 → 値 1)。
    from = new PlayerBoard({}, null, { rng: () => 0 })
    to = new PlayerBoard({}, null, { rng: () => 0 })
    from.initWithState(freshState())
    to.initWithState(freshState())

    setPending(from, 4)
    internals(scene).transferGarbage(from, to)

    // from の保留は消費されて 0。
    expect(from.consumePendingGarbage()).toBe(0)
    // Issue #83: to の盤面へは即書き込みされず、保留キューに 4 個 (値 1) 積まれる。
    expect(to.getPendingGarbageIn()).toEqual([1, 1, 1, 1])
    expect(
      to
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })

  it('溜まりが 0 のときは to.garbageReceived を呼ばない (盤面不変)', () => {
    scene = new VersusScene({})
    from = new PlayerBoard({}, null, { rng: () => 0 })
    to = new PlayerBoard({}, null, { rng: () => 0 })
    from.initWithState(freshState())
    to.initWithState(freshState())

    const spy = vi.spyOn(to, 'garbageReceived')
    // setPending しない → 0。
    internals(scene).transferGarbage(from, to)
    expect(spy).not.toHaveBeenCalled()
    expect(
      to
        .getState()!
        .board.flat()
        .every(c => c === null)
    ).toBe(true)
  })
})

/**
 * 対戦配置と Next パネルの対応 (Issue #68、間隔は Issue #75 方針4 で変更)。
 *
 * 盤面幅 240px (5 列 × 48) + 間隔 96px で 2 盤面が並ぶ。P1 の Next パネルは
 * 盤面右端 +12px から幅 40px で、2 盤面間の余白 (96px) に収まり P2 盤面に
 * 重ならないこと、各パネルが自分のプレイヤーのキューだけを表示すること
 * (キュー独立) を固定する。
 */
describe('VersusScene の配置と Next パネル (Issue #68)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  interface PanelView {
    x: number
    shown: [BlockValue, BlockValue] | null
  }
  function panelOf(pb: PlayerBoard): PanelView {
    return (pb as unknown as { nextPanel: PanelView }).nextPanel
  }

  it('H1: P2 盤面は P1 から 240+96=336px 右にあり、P1 パネル全域が P2 盤面より左で重ならない', () => {
    scene = new VersusScene({})
    scene.initWithStates(freshState(), freshState())

    expect(scene.p2.x - scene.p1.x).toBe(240 + 96)
    const panel = panelOf(scene.p1)
    // パネルは盤面右端 +12px (= 252) から幅 40px → 全域は +252〜+292。
    expect(panel.x).toBe(252)
    expect(scene.p1.x + panel.x + 40).toBeLessThan(scene.p2.x)
    expect(scene.p1.x + panel.x + 40).toBe(scene.p1.x + 292)
    // パネル右端から P2 盤面までのクリアランスは 96 - 52 = 44px。
    expect(scene.p2.x - (scene.p1.x + panel.x + 40)).toBe(44)
    // パネル横の空き幅 (パネル左端 → P2 盤面左端) は 96 - 12 = 84px。
    // 英語ラベル「ON DECK」(実測 61.9px 幅, PR #74) を置いても P2 盤面
    // まで 84 - 61.9 = 22.1px のクリアランスが残り、はみ出さない。
    const freeBesidePanel = scene.p2.x - (scene.p1.x + panel.x)
    expect(freeBesidePanel).toBe(84)
    expect(freeBesidePanel - 61.9).toBeCloseTo(22.1)
    expect(freeBesidePanel).toBeGreaterThan(61.9 + 12)
  })

  it('H4: P2 パネルは P2 盤面の右外にあり盤面と重ならず、右端が盤面右端から 52px 張り出す', () => {
    scene = new VersusScene({})
    scene.initWithStates(freshState(), freshState())

    const panel = panelOf(scene.p2)
    // パネルは自盤面の右端 +12px (= 盤面ローカル 252) から幅 40px。
    expect(panel.x).toBe(252)
    const boardRight = scene.p2.x + 240
    const panelLeft = scene.p2.x + panel.x
    const panelRight = panelLeft + 40
    // 盤面と重ならない (パネル左端 = 盤面右端 + 12)。
    expect(panelLeft).toBe(boardRight + 12)
    expect(panelLeft).toBeGreaterThanOrEqual(boardRight)
    // P2 の右には盤面が無いため、パネルは盤面右端から 52px 張り出す。
    expect(panelRight).toBe(boardRight + 52)
  })

  it('H5: Versus 全体のコンテンツ範囲は 628px で、パネル込みで中央寄せされ中心のずれがない (Issue #75 方針4)', () => {
    // ラベル (P1 / P2 の Text) の幅は jsdom では実測できないため、ここでは
    // 定数から数値計算できる範囲 (盤面・パネルの位置と幅) のみに固定する。
    scene = new VersusScene({})
    scene.initWithStates(freshState(), freshState())

    // 盤面のみの範囲: 2*240+96=576 で、コンテンツ中央寄せのため
    // 盤面範囲自体は左に寄る (-314〜+262)。
    expect(scene.p1.x).toBe(-314)
    expect(scene.p2.x + 240).toBe(262)
    // コンテンツ全体: 左端は P1 盤面左端、右端は P2 パネルの右端。
    const contentLeft = scene.p1.x
    const contentRight = scene.p2.x + panelOf(scene.p2).x + 40
    expect(contentRight).toBe(314)
    expect(contentRight - contentLeft).toBe(628)
    // パネル込みで中央寄せされるため中心はビュー中央 (0) と一致し、
    // 変更前 (盤面のみ中央寄せ) の 26px のずれは解消される。ビュー
    // (800px) に対する外側マージンは左右とも (800-628)/2 = 86px。
    expect((contentLeft + contentRight) / 2).toBe(0)
    expect(400 - contentRight).toBe(86)
    expect(contentLeft + 400).toBe(86)
  })

  it('H3: P1 パネルは P1 のキュー、P2 パネルは P2 のキューを表示する', () => {
    scene = new VersusScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.nextBlocks = [1, 2]
    p2State.nextBlocks = [3, 4]
    scene.initWithStates(p1State, p2State)

    expect(panelOf(scene.p1).shown).toEqual([1, 2])
    expect(panelOf(scene.p2).shown).toEqual([3, 4])
  })

  it('H2: P1 のキューを進めても P2 の state とパネル表示は不変', () => {
    scene = new VersusScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.nextBlocks = [1, 2]
    p2State.nextBlocks = [3, 4]
    scene.initWithStates(p1State, p2State)

    // P1 だけスポーンしてキューを進める (RNG スタブで決定論化)。
    expect(spawnNextBlock(p1State, () => 0.99)).toBe(true)
    expect(p1State.nextBlocks).toEqual([2, 6])

    expect(p2State.nextBlocks).toEqual([3, 4])
    expect(p2State.fallingBlock).toBeNull()
    expect(panelOf(scene.p2).shown).toEqual([3, 4])
  })
})

/**
 * 水面ルールと空中フェーズの対戦配線 (Issue #71)。
 *
 * handleEnd の単体判定ではなく、PlayerBoard の実配線 (着地 → 連鎖 →
 * gameover 確定 → onGameOver コールバック) を通して勝敗が確定することと、
 * 片側の空中フェーズが他方の連鎖・お邪魔送信に干渉しないことを固定する。
 */
describe('VersusScene の水面ルール実配線 (Issue #71)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

  it('VS-01: P2 が水面ルールで gameover になると、実配線で P1 勝ちに確定する', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    const p1State = freshState()
    const p2State = freshState()
    // P2: col=1 が満杯で、着地ブロックがはみ出しになり救済されず残る。
    for (let r = 0; r < p2State.rows; r++) p2State.board[r][1] = 6
    p2State.board[9][0] = 7 // cleared にならないための残 7。
    p2State.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.p2.update(ticker(16)) // はみ出し着地 → 連鎖 (消去なし) → gameover。
    await wait(10)

    expect(p2State.status).toBe('gameover')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('VS-04: P2 が空中フェーズ中でも、P1 の連鎖・お邪魔送信・勝敗判定に影響しない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = freshState()
    // P1: 2 段連鎖を作る。1 段目で col=0 の 7×3 が消え (お邪魔
    // floor(3/3)=1 が保留される)、重力で col=1 の 3 が沈んで 3+4=7 が
    // 成立する 2 段目の onChain で保留分が P2 へ転送される
    // (onChain 発火 → transferGarbage → その後 pending 加算、という
    // 既存の発火順序に従う)。残 7 が別にあるため勝敗は確定しない。
    p1State.board[7][0] = 7
    p1State.board[8][0] = 7
    p1State.board[9][0] = 7
    p1State.board[7][1] = 3
    p1State.board[9][1] = 4
    p1State.board[0][4] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
    const p2State = freshState()
    // P2: スポーン直後の空中フェーズ (row=SPAWN_ROW)。
    p2State.fallingBlock = { value: 3, col: 2, row: -1, velocity: 0 }
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16)) // P1 着地 → 連鎖開始。
    // chainStepDelayMs=0 (DI) で連鎖は即時完了する。完了は「お邪魔到達 +
    // 次スポーン」の状態変化で待つ (固定長の実時間 wait はしない)。
    await waitForCondition(
      () =>
        p1State.fallingBlock !== null &&
        scene!.p2.getPendingGarbageIn().length === 1
    )

    // P1 は playing のまま次ブロックがスポーンされている。
    expect(p1State.status).toBe('playing')
    expect(p1State.fallingBlock).not.toBeNull()
    // P2 にはお邪魔が 1 個届いている (Issue #83: 盤面ではなく保留キューへ。
    // 空中フェーズ中の盤面には一切書き込まれない)。
    expect(p2State.board.flat().every(c => c === null)).toBe(true)
    const queued = scene.p2.getPendingGarbageIn()
    expect(queued).toHaveLength(1)
    expect(queued[0]).toBeGreaterThanOrEqual(1)
    expect(queued[0]).toBeLessThanOrEqual(6)
    // P2 の空中ブロックは影響を受けていない。
    expect(p2State.fallingBlock?.row).toBe(-1)
    expect(p2State.fallingBlock?.col).toBe(2)
    expect(p2State.status).toBe('playing')
    // 勝敗は未確定。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
  })
})

/**
 * お邪魔送信タイミングの実配線 (Issue #83、デシジョンテーブル DT-2)。
 *
 * 既存の transferGarbage テストは pendingGarbageOut を直接積むため、
 * 「加算 → onChain → 即時排出」の順序は検出できない。ここでは
 * VersusScene の実配線 (PlayerBoard の実連鎖 → onChain → transferGarbage)
 * を通し、各ステップ分がそのステップで相手に届くこと、連鎖終了後に
 * 送信側 pending が滞留しないことを固定する。Issue #83 の保留キュー化で
 * 「届く」先は相手の保留キュー (盤面へは相手のターン境界で落ちる)。
 * 受信側が連鎖中でも破棄されずキューに入り (QA83-16)、終端状態では
 * 破棄されつつ送信側 pending は消費済みになる (QA83-17)。
 * VS-04 (Issue #71) は総量 1 の到達のみで、途中時点の到達や Σfloor の
 * 一致は見ていない。
 */
describe('VersusScene のお邪魔送信タイミング実配線 (Issue #83 DT-2)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** P2 盤面に置かれたお邪魔ブロックの個数 (初期盤面は空前提)。 */
  function garbageCount(state: GameState): number {
    return state.board.flat().filter(c => c !== null).length
  }

  /** 1 ステップで 7+7+7 (N=3) が消える局面。着地ブロックは col=4。 */
  function oneStepChainState(): GameState {
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  /**
   * 2 ステップ連鎖の局面。1 段目: col=1 の 7+7+7 (N=3)。重力で col=3 の
   * 浮いた 7 が沈み、2 段目: col=3 の 7+7+7 (N=3)。Σfloor(Ni/3) = 2。
   */
  function twoStepChainState(): GameState {
    const state = freshState()
    state.board[7][1] = 7
    state.board[8][1] = 7
    state.board[9][1] = 7
    state.board[0][3] = 7 // 重力で row=7 へ沈み 2 段目を作る。
    state.board[8][3] = 7
    state.board[9][3] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-13: 2 ステップ連鎖で相手への付与総量が Σfloor(Ni/3) に一致し、連鎖終了後に送信側 pending が 0', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = twoStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16)) // P1 着地 → 2 ステップ連鎖開始。
    // stepDelayMs=0 (DI) で連鎖は即時完了する。完了は状態変化で待つ。
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 2 &&
        p1State.fallingBlock !== null
    )

    // floor(3/3) + floor(3/3) = 2 個が相手の保留キューに届いている。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(2)
    expect(garbageCount(p2State)).toBe(0) // 盤面へはまだ落ちていない。
    // 最終ステップ分も含め全て排出済みで、送信側に滞留はない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(p1State.status).toBe('playing')
    expect(p2State.status).toBe('playing')
  })

  it('QA83-14: 1 ステップのみの連鎖でもそのステップ分が相手に届く', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 1 &&
        p1State.fallingBlock !== null
    )

    // 旧順序 (onChain 後に加算) では最終ステップ分が届かなかった局面。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(garbageCount(p2State)).toBe(0) // 盤面へはまだ落ちていない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(p1State.status).toBe('playing')
  })

  it('QA83-15: 2 ステップ連鎖の 1 ステップ目終了時点で既に相手へ 1 ステップ分が届いている', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 100 })
    const p1State = twoStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    // stepDelayMs=100 (DI): 1 段目の消去は 1 ステップ境界で発火し、
    // 2 段目は 3 ステップ境界まで発火しない。1 段目分の到達を状態変化で
    // 待ち、その時点 (ステップ境界) で 2 段目分がまだ届いていないことを
    // 見る (主張を実時間ではなくステップ境界に置く)。
    await waitForCondition(() => scene!.p2.getPendingGarbageIn().length === 1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)

    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 2 &&
        p1State.fallingBlock !== null
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(2)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('QA83-16: 受信側が連鎖中でも送信分は破棄されず保留され、受け側のターン境界で盤面へ落ちる (送信側 pending は消費済み)', async () => {
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState() // N=3 → 1 個送る側。
    const p2State = freshState()
    // P2 側も実連鎖中にする (3+4 の 1 ステップ連鎖)。
    p2State.board[9][0] = 3
    p2State.board[9][1] = 4
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.p2.update(ticker(16)) // 先に P2 の連鎖を開始する。
    scene.p1.update(ticker(16)) // 直後に P1 の連鎖 (送信は P2 連鎖中に届く)。
    // stepDelayMs=0 (DI): 両連鎖とも即時完了する。P2 の連鎖継続
    // (マイクロタスク) が先にキューされるため、P1 の送信は P2 の連鎖中に
    // 届く順序が保たれる。完了は両盤面の次スポーンで待つ。
    await waitForCondition(
      () => p1State.fallingBlock !== null && p2State.fallingBlock !== null
    )

    // Issue #83: お邪魔は P2 連鎖中でも破棄されず保留キューに入り、
    // P2 自身のターン境界 (自連鎖の解決後) で盤面へ落ちる。列巡回の
    // 最初の列 (col=0) の最下段に着地し、自力で着地した 1 個と合わせて
    // 盤面には 2 個残る。保留キューは空になっている。
    expect(garbageCount(p2State)).toBe(2)
    expect(p2State.board[9][4]).toBe(1)
    expect(p2State.board[9][0]).toBeGreaterThanOrEqual(1)
    expect(p2State.board[9][0]).toBeLessThanOrEqual(6)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(p2State.status).toBe('playing')
    // 送信側 pending は消費済みで、再送は起きない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('QA83-17: 受信側が終端状態の統合ケースでも送信分が破棄され、送信側 pending は消費済み', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = oneStepChainState()
    const p2State = freshState()
    p2State.status = 'gameover' // 既に終端している受信側。
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    await waitForCondition(() => p1State.fallingBlock !== null)

    expect(garbageCount(p2State)).toBe(0) // 終端の盤面には入らない。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0) // キューにも入らない。
    expect(p2State.status).toBe('gameover')
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    // status を直接 gameover にしただけでは勝敗コールバックは発火しない。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
  })
})

/**
 * Versus 勝敗の一本化 (Issue #83、デシジョンテーブル DT-3)。
 *
 * cleared 撤去により、7 の全消しは勝敗を決めない。勝敗は相手の
 * gameover のみで確定する。handleEnd 単体と settled ガードは S12 が
 * 既にカバーするため、ここでは実連鎖経由の「全消しのみでは settled
 * しない」ことと、その後の gameover で初めて確定することを固定する。
 */
describe('VersusScene の勝敗一本化 (Issue #83 DT-3)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** 盤面の 7 が 7+7+7 で全て消える局面 (QA83-13 系と同型)。 */
  function sevenAllClearState(): GameState {
    const state = freshState()
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-18: 両盤面とも実連鎖で 7 を全消ししても settled せず勝敗コールバックは 0 回', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = sevenAllClearState()
    const p2State = sevenAllClearState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    scene.p2.update(ticker(16))
    // stepDelayMs=0 (DI): 両連鎖とも即時完了する。完了は両盤面の
    // 次スポーンで待つ。
    await waitForCondition(
      () => p1State.fallingBlock !== null && p2State.fallingBlock !== null
    )

    // 両者とも 7 は全消しされたが、対戦は続行する。
    expect(p1State.board.flat().filter(c => c === 7)).toHaveLength(0)
    expect(p2State.board.flat().filter(c => c === 7)).toHaveLength(0)
    expect(p1State.status).toBe('playing')
    expect(p2State.status).toBe('playing')
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect((scene as unknown as { settled: boolean }).settled).toBe(false)
  })

  it('QA83-19: 片側が 7 全消ししても確定せず、その後 gameover した時点で初めて相手の勝ちが確定する', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = sevenAllClearState()
    const p2State = freshState()
    // P2: はみ出しが連鎖で救済されず残る水面ルール局面 (まだ駆動しない)。
    // 第 1 段階で P1 のお邪魔が飛んでくるが、Issue #83 の保留キュー化により
    // paused 中でも盤面へは書かれずキューに積まれるだけなので、盤面の局面は
    // 汚れない。第 2 段階で P2 がターンを終えると保留分が落ちてくるが、
    // はみ出しが残るため結果 (gameover) は変わらない。
    p2State.status = 'paused'
    p2State.overflowBlock = { value: 2, col: 1 }
    for (let r = 0; r < p2State.rows; r++) p2State.board[r][1] = 6
    // Issue #83: 第 2 段階で保留お邪魔がターン境界で落ちてくる。列巡回の
    // 最初の列 (col=0) も満杯にしておくことで、お邪魔は盤内に入れず
    // (未配置 → gameover) かつ値依存の消去で overflow が沈み込む事故も
    // 起きない決定的な局面にする。
    for (let r = 0; r < p2State.rows; r++) p2State.board[r][0] = 6
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    // 第 1 段階: P1 が 7 を全消しする。勝敗は確定しない。
    scene.p1.update(ticker(16))
    await waitForCondition(() => p1State.fallingBlock !== null)
    expect(p1State.status).toBe('playing')
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    // P1 のお邪魔は paused の P2 の保留キューに入り、盤面は初期のまま。
    expect(p2State.board.flat().filter(c => c !== null)).toHaveLength(
      p2State.rows * 2
    )

    // 第 2 段階: P2 を再開して駆動すると gameover になり、初めて
    // P1 勝ちが確定する。
    scene.p2.togglePause()
    scene.p2.update(ticker(16))
    await waitForCondition(() => p2State.status === 'gameover')
    expect(p2State.status).toBe('gameover')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })
})

/**
 * VersusScene の hardDrop 配線 (Issue #84)。
 *
 * キーボード / タッチどちらの 'hardDrop' も P1 の盤面にだけ届き、P2 の
 * state が完全不変であることを実 Manager 経由で固定する。
 * (テスト名の VS-HD は既存の VS-01 / VS-04 との混同回避のための接頭辞。)
 */
describe('VersusScene の hardDrop 配線 (Issue #84)', () => {
  let scene: VersusScene | null = null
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
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  /** P1 は水中落下中、P2 も水中落下中の局面を作る。 */
  function setupStates(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: 3.5, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new VersusScene({})
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  it('VS-HD01: キーボード hardDrop (ArrowUp) は P1 にだけ届き、P2 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true,
      })
    )

    // P1 は即着地・固定された。
    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    // P2 は一切変化していない。
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS-HD02: タッチ hardDrop (上スワイプ) は P1 にだけ届き、P2 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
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
    unsub = scene!.attachInputs(new KeyboardManager(), touch)

    const firePointer = (
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      x: number,
      y: number
    ): void => {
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
    firePointer('pointerdown', 100, 300)
    firePointer('pointermove', 100, 200)
    firePointer('pointerup', 100, 200)

    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})

/**
 * VersusScene の R (restart) 配線 (Issue #87)。
 *
 * GameScene にはあった restart が Versus には無く、R を押しても何も起き
 * なかった。実 KeyboardManager 経由で 'r' を送り、setRestartSource で
 * 注入した供給源の新規 state で両盤面・お邪魔保留・settled がすべて
 * 初期状態に戻ること、供給源が無い / build が null のときは no-op で
 * あることを固定する。
 */
describe('VersusScene の restart 配線 (Issue #87)', () => {
  let scene: VersusScene | null = null
  let keyboard: KeyboardManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function pressR(): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'r',
        bubbles: true,
        cancelable: true,
      })
    )
  }

  function attach(): void {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)
  }

  it('VS87-01: R で両盤面・お邪魔保留・settled が初期状態に戻り、供給源の state で再開する', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    const p1State = freshState()
    const p2State = freshState()
    // 進行済みの局面にする: P1 盤面にブロック、P2 に保留お邪魔、
    // P1 に送信保留、そして勝敗確定 (settled) 済み。
    p1State.board[9][0] = 3
    scene.initWithStates(p1State, p2State)
    scene.p2.garbageReceived(2)
    ;(scene.p1 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      5
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(2)

    const nextP1 = freshState()
    const nextP2 = freshState()
    nextP1.nextBlocks = [5, 6]
    nextP2.nextBlocks = [2, 3]
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    // 両盤面とも供給源の state に差し替わり、内容は初期状態。
    expect(scene.p1.getState()).toBe(nextP1)
    expect(scene.p2.getState()).toBe(nextP2)
    expect(nextP1.board.flat().every(c => c === null)).toBe(true)
    expect(nextP2.board.flat().every(c => c === null)).toBe(true)
    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    // fallingBlock は restart 側で補充される (空中スポーン)。
    expect(nextP1.fallingBlock).not.toBeNull()
    expect(nextP2.fallingBlock).not.toBeNull()
    // お邪魔の保留は送受信ともクリアされる。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    // settled がリセットされ、次の局面でも勝敗判定できる。
    internals(scene).handleEnd('p1')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).toHaveBeenCalledTimes(1)
  })

  it('VS87-02: restart source 未注入なら R は no-op (両 state 不変)', () => {
    scene = new VersusScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.board[9][0] = 3
    scene.initWithStates(p1State, p2State)
    attach()

    pressR()

    expect(scene.p1.getState()).toBe(p1State)
    expect(scene.p2.getState()).toBe(p2State)
    expect(p1State.board[9][0]).toBe(3)
  })

  it('VS87-03: build が null を返したら R は no-op (両 state 不変)', () => {
    scene = new VersusScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    const build = vi.fn(() => null)
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(p1State)
    expect(scene.p2.getState()).toBe(p2State)
  })
})

/**
 * VersusScene の長押しソフトドロップ配線 (Issue #105)。
 *
 * タッチの 'dropStart' / 'dropEnd' は P1 の盤面にだけ届き、P2 の state は
 * 完全不変であることを実 Manager 経由で固定する (VS-HD の対)。シーン
 * 単体テストでは tap split provider は既定では設定されないため、main.ts
 * と同様に provider を明示設定する (固定矩形で分類する)。fake timers は
 * この describe 内に閉じて使う。
 */
describe('VersusScene の長押し配線 (Issue #105)', () => {
  let scene: VersusScene | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  const BELOW = { x: 184, y: 300 }

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (touch) touch.detach()
    touch = null
    if (canvas) canvas.remove()
    canvas = null
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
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

  /** P1 は落下中 (row は引数)、P2 も落下中の局面を作り、タッチを配線する。 */
  function setup(p1Row: number): { p1State: GameState; p2State: GameState } {
    vi.useFakeTimers()
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: p1Row, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new VersusScene({}, null, { chainStepDelayMs: 0 })
    scene.initWithStates(p1State, p2State)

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
    unsub = scene.attachInputs(new KeyboardManager(), touch)
    return { p1State, p2State }
  }

  it('VS105-01: 下ゾーン長押しで P1 に start/end が 1 回ずつ届き、P2 の state は完全不変', () => {
    const { p2State } = setup(3.5)
    const p2Before = JSON.stringify(p2State)
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')

    firePointer('pointerdown', BELOW.x, BELOW.y)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()

    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS105-02: 長押しを保持したまま着地・スポーンを跨いでも新ブロックは加速せず、離した時に tryDrop も出ない (P2 不変)', async () => {
    const { p1State, p2State } = setup(8.5)
    const p2Before = JSON.stringify(p2State)
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')
    const tryDrop = vi.spyOn(PlayerBoard.prototype, 'tryDrop')

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)

    // 指を離さないまま P1 を駆動して着地させる。
    for (let i = 0; i < 500 && p1State.fallingBlock !== null; i++) {
      scene!.p1.update(ticker(16))
    }
    expect(p1State.fallingBlock).toBeNull()
    // 連鎖継続 (タイマー駆動) を流して次ブロックをスポーンさせる。
    await vi.advanceTimersByTimeAsync(100)
    expect(p1State.fallingBlock?.row).toBe(SPAWN_ROW)

    // まだ押し続けているが、新ブロックは長押し加速を受けない。
    scene!.p1.update(ticker(AIR_PHASE_MS))
    scene!.p1.update(ticker(16))
    expect(p1State.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(p1State.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)

    // ここで離す: dropEnd は届くが、ラッチ式 tryDrop は重ねない。
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(tryDrop).not.toHaveBeenCalled()
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS105-03: 長押し中に attachInputs の unsubscribe で teardown すると P1 の endFastFall が 1 回だけ届き、P2 は不変 (レビュー S2)', () => {
    const { p2State } = setup(3.5)
    const p2Before = JSON.stringify(p2State)
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')

    firePointer('pointerdown', BELOW.x, BELOW.y)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)
    expect(end).not.toHaveBeenCalled()

    // 本番のシーン切替経路 (unsubscribe) で P1 の長押しが終わる。
    unsub!()
    expect(end).toHaveBeenCalledTimes(1)

    // 繰り返し呼び出しは安全で、二重には届かない。
    expect(() => unsub!()).not.toThrow()
    expect(end).toHaveBeenCalledTimes(1)

    // 購読解除後の pointerup では二重に届かない。
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})
