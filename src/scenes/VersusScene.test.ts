/**
 * VersusScene のユニットテスト (Issue #54 / レビュー指摘 S12)。
 *
 * 対象:
 * - `transferGarbage`: from の pendingGarbageOut を consume して to に送る量計算。
 * - `handleEnd`: cleared / gameover からの勝敗判定と `settled` ガード。
 * - 引き分け (onDraw) が存在しないこと (Issue #60 で撤去。同時終了は構造的に観測
 *   不能なため、勝敗は先着確定の二分岐に統一)。
 *
 * `transferGarbage` / `handleEnd` は private のため、ブラケットアクセスで直接叩く。
 * 本来の発火経路 (PlayerBoard の onChain/onCleared/onGameOver) は `runChain` の
 * 非同期物理ループ越しでしか起動できず、ユニットテストとしては非決定的になる。
 * private 1 メソッドの入出力契約を deterministic に縛るのが目的なので、
 * 配線 (どのコールバックが handleEnd の引数 'p1'/'cleared' 等に対応するか) は
 * 別途 GameScene/main 経由の結合確認に委ね、ここでは判定ロジック単体を検証する。
 *
 * jsdom 環境 (vitest.config.ts の scenes グロブ)。PIXI.Text は canvas 無しでも
 * 構築できる (描画はしないので測定が劣化するだけ)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { VersusScene } from './VersusScene'
import { PlayerBoard } from './PlayerBoard'
import { spawnNextBlock } from '../game/spawn'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'

/** private メソッドへ型付きでアクセスするための補助。 */
interface VersusSceneInternals {
  transferGarbage(from: PlayerBoard, to: PlayerBoard): void
  handleEnd(side: 'p1' | 'p2', kind: 'cleared' | 'gameover'): void
}
function internals(scene: VersusScene): VersusSceneInternals {
  return scene as unknown as VersusSceneInternals
}

/** 空盤面 (cols=5, rows=10)、status=playing の独立 state を 1 つ作る。 */
function freshState(): GameState {
  return createInitialGameState()
}

describe('VersusScene.handleEnd 勝敗判定 (S12)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('P1 が cleared → P1 勝ち (onP1Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1', 'cleared')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('P2 が cleared → P2 勝ち (onP2Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2', 'cleared')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
  })

  it('P2 が gameover → P1 の不戦勝 (onP1Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2', 'gameover')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('P1 が gameover → P2 の勝ち (onP2Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1', 'gameover')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
  })

  it('settled ガード: 2 回目以降の handleEnd は no-op (先着のみ確定)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    // P1 cleared で確定。
    internals(scene).handleEnd('p1', 'cleared')
    // 直後に P2 cleared が来ても無視される (両者同時 = 先着勝ち)。
    internals(scene).handleEnd('p2', 'cleared')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('initWithStates が settled をリセットし、再度判定できる', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1', 'cleared')
    expect(onP1Win).toHaveBeenCalledTimes(1)

    // 再初期化で settled=false に戻る → 次の局面で再び判定できる。
    scene.initWithStates(freshState(), freshState())
    internals(scene).handleEnd('p2', 'cleared')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    // P1 は再計上されない (1 回のまま)。
    expect(onP1Win).toHaveBeenCalledTimes(1)
  })

  it('引き分けは仕様外: 両者同時終了でも先着勝ちに収束する (Issue #60 で onDraw 撤去)', () => {
    // Issue #60 決着: 引き分け (onDraw) は撤去した。2 盤面の cleared / gameover は
    // `runChain(...).then(...)` の非同期継続内で「status 確定 → コールバック発火」を
    // 不可分に行い、イベントループ上で必ず逐次実行されるため、先着が settled を立てて
    // 勝者を確定し、後続の handleEnd は no-op になる。「同一フレーム同時終了」は
    // 構造的に観測できないので、引き分けはこの設計に存在しない概念として確定させた。
    //
    // ここでは「両者がほぼ同時に終了通知してきても」先着勝ちに収束することを縛る
    // (p1 cleared が先着 → p1 勝ち。続く p2 gameover は settled で無視)。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new VersusScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1', 'cleared')
    internals(scene).handleEnd('p2', 'gameover')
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
    internals(scene).handleEnd('p2', 'gameover')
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
    // to の盤面に 4 個のお邪魔 (値 1) が積まれている。
    const board = to.getState()!.board
    const placed = board.flat().filter(c => c !== null)
    expect(placed.length).toBe(4)
    expect(placed.every(v => v === 1)).toBe(true)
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
    scene = new VersusScene({ onP1Win, onP2Win })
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
    await wait(1500) // runChain 2 step (250ms × 2 × 2) + お邪魔転送 + 次スポーン。

    // P1 は playing のまま次ブロックがスポーンされている。
    expect(p1State.status).toBe('playing')
    expect(p1State.fallingBlock).not.toBeNull()
    // P2 にはお邪魔が 1 個届いている。
    const placed = p2State.board.flat().filter(c => c !== null)
    expect(placed).toHaveLength(1)
    expect(placed[0]).toBeGreaterThanOrEqual(1)
    expect(placed[0]).toBeLessThanOrEqual(6)
    // P2 の空中ブロックは影響を受けていない。
    expect(p2State.fallingBlock?.row).toBe(-1)
    expect(p2State.fallingBlock?.col).toBe(2)
    expect(p2State.status).toBe('playing')
    // 勝敗は未確定。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
  })
})
