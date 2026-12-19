/**
 * BattleScene のユニットテスト (Issue #54 / レビュー指摘 S12)。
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
import { Graphics, type Ticker } from 'pixi.js'
import { BattleScene } from './BattleScene'
import { PlayerBoard } from './PlayerBoard'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import {
  BATTLE_NIXIE_SCALE,
  BATTLE_NIXIE_TIME_SCALE,
  battleNixieLayout,
} from './layout'
import { nixieUnitLayout, scoreGainForClear } from '../game/scoreDisplay'
import { UI_P1, UI_P2 } from '../constants/colors'
import { BoardRenderer } from './BoardRenderer'
import type { SoundManager } from '../audio/SoundManager'
import { KeyboardManager } from '../input/KeyboardManager'
import { TouchManager, type TouchCommand } from '../input/TouchManager'
import { AIR_PHASE_MS, SPAWN_ROW, spawnNextBlock } from '../game/spawn'
import { FAST_FALL_VELOCITY } from '../input/constants'
import {
  createInitialGameState,
  type BlockValue,
  type GameState,
} from '../types/GameState'
import { singleCellPiece } from '../game/piece'

/** private メソッドへ型付きでアクセスするための補助。 */
interface BattleSceneInternals {
  transferGarbage(from: PlayerBoard, to: PlayerBoard): void
  handleEnd(side: 'p1' | 'p2'): void
}
function internals(scene: BattleScene): BattleSceneInternals {
  return scene as unknown as BattleSceneInternals
}

/** 空盤面 (cols=5, rows=10)、status=playing の独立 state を 1 つ作る。 */
function freshState(): GameState {
  const state = createInitialGameState()
  // Issue #362: 落下速度 (空中フェーズ / 水中抵抗) が難易度依存になった
  // ため、難易度自体を検証対象としない本ファイルの局面は従来物理の
  // ふつうに固定する (createInitialGameState の既定は やさしい =
  // 空中 2600ms / 抵抗 1.85 で、本ファイルのタイミング前提とずれる)。
  state.difficulty = 'normal'
  return state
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

describe('BattleScene.handleEnd 勝敗判定 (S12)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('P2 が gameover → P1 の不戦勝 (onP1Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('P1 が gameover → P2 の勝ち (onP2Win)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p1')
    expect(onP2Win).toHaveBeenCalledTimes(1)
    expect(onP1Win).not.toHaveBeenCalled()
  })

  it('settled ガード: 2 回目以降の handleEnd は no-op (先着のみ確定)', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win })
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
    scene = new BattleScene({ onP1Win, onP2Win })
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
    scene = new BattleScene({ onP1Win, onP2Win })
    internals(scene).handleEnd('p2')
    internals(scene).handleEnd('p1')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('BattleSceneCallbacks に onDraw が存在しない (撤去の型レベル回帰防止)', () => {
    // 撤去後に onDraw が再導入されたら型として検知できるよう、余剰プロパティ
    // チェックを効かせて縛る。BattleSceneCallbacks に onDraw が再び宣言されると
    // 下の @ts-expect-error が「未使用の抑制」になり tsc が失敗する = 回帰検知。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({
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

describe('BattleScene.transferGarbage 送信量計算 (S12)', () => {
  let scene: BattleScene | null = null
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
    scene = new BattleScene({})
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
    scene = new BattleScene({})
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
describe('BattleScene の配置と Next パネル (Issue #68)', () => {
  let scene: BattleScene | null = null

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

  it('H1: P2 盤面は P1 から 240+124=364px 右にあり、P1 パネル全域が P2 盤面より左で重ならない', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())

    expect(scene.p2.x - scene.p1.x).toBe(240 + 124)
    const panel = panelOf(scene.p1)
    // パネルは盤面右端 +12px (= 252) から幅 40px → 全域は +252〜+292。
    expect(panel.x).toBe(252)
    expect(scene.p1.x + panel.x + 40).toBeLessThan(scene.p2.x)
    expect(scene.p1.x + panel.x + 40).toBe(scene.p1.x + 292)
    // パネル右端から P2 盤面までのクリアランスは 124 - 52 = 72px。
    expect(scene.p2.x - (scene.p1.x + panel.x + 40)).toBe(72)
    // パネル横の空き幅 (パネル左端 → P2 盤面左端) は 124 - 12 = 112px。
    // 英語ラベル「ON DECK」(実測 61.9px 幅, PR #74) を置いても P2 盤面
    // まで 112 - 61.9 = 50.1px のクリアランスが残り、はみ出さない。
    const freeBesidePanel = scene.p2.x - (scene.p1.x + panel.x)
    expect(freeBesidePanel).toBe(112)
    expect(freeBesidePanel - 61.9).toBeCloseTo(50.1)
    expect(freeBesidePanel).toBeGreaterThan(61.9 + 12)
  })

  it('H4: P2 パネルは P2 盤面の右外にあり盤面と重ならず、右端が盤面右端から 52px 張り出す', () => {
    scene = new BattleScene({})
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

  it('H5: Battle 全体のコンテンツ範囲は 656px で、パネル込みで中央寄せされ中心のずれがない (Issue #75 方針4)', () => {
    // ラベル (P1 / P2 の Text) の幅は jsdom では実測できないため、ここでは
    // 定数から数値計算できる範囲 (盤面・パネルの位置と幅) のみに固定する。
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())

    // 盤面のみの範囲: 2*240+124=604 で、コンテンツ中央寄せのため
    // 盤面範囲自体は左に寄る (-328〜+276)。
    expect(scene.p1.x).toBe(-328)
    expect(scene.p2.x + 240).toBe(276)
    // コンテンツ全体: 左端は P1 盤面左端、右端は P2 パネルの右端。
    const contentLeft = scene.p1.x
    const contentRight = scene.p2.x + panelOf(scene.p2).x + 40
    expect(contentRight).toBe(328)
    expect(contentRight - contentLeft).toBe(656)
    // パネル込みで中央寄せされるため中心はビュー中央 (0) と一致し、
    // 変更前 (盤面のみ中央寄せ) の 26px のずれは解消される。ビュー
    // (800px) に対する外側マージンは左右とも (800-656)/2 = 72px。
    expect((contentLeft + contentRight) / 2).toBe(0)
    expect(400 - contentRight).toBe(72)
    expect(contentLeft + 400).toBe(72)
  })

  it('H3: P1 パネルは P1 のキュー、P2 パネルは P2 のキューを表示する', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.nextBlocks = [singleCellPiece(1), singleCellPiece(2)]
    p2State.nextBlocks = [singleCellPiece(3), singleCellPiece(4)]
    scene.initWithStates(p1State, p2State)

    expect(panelOf(scene.p1).shown).toEqual([
      singleCellPiece(1),
      singleCellPiece(2),
    ])
    expect(panelOf(scene.p2).shown).toEqual([
      singleCellPiece(3),
      singleCellPiece(4),
    ])
  })

  it('H2: P1 のキューを進めても P2 の state とパネル表示は不変', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.nextBlocks = [singleCellPiece(1), singleCellPiece(2)]
    p2State.nextBlocks = [singleCellPiece(3), singleCellPiece(4)]
    scene.initWithStates(p1State, p2State)

    // P1 だけスポーンしてキューを進める (RNG スタブで決定論化)。
    // 補充ピースは Issue #110 で generatePiece 経由: 形状抽選 0.1 →
    // single、値抽選 0.95 → 6。
    const draws = [0.1, 0.95]
    let drawIndex = 0
    expect(spawnNextBlock(p1State, () => draws[drawIndex++] ?? 0)).toBe(true)
    expect(p1State.nextBlocks).toEqual([singleCellPiece(2), singleCellPiece(6)])

    expect(p2State.nextBlocks).toEqual([singleCellPiece(3), singleCellPiece(4)])
    expect(p2State.fallingBlock).toBeNull()
    expect(panelOf(scene.p2).shown).toEqual([
      singleCellPiece(3),
      singleCellPiece(4),
    ])
  })
})

/**
 * 水面ルールと空中フェーズの対戦配線 (Issue #71)。
 *
 * handleEnd の単体判定ではなく、PlayerBoard の実配線 (着地 → 連鎖 →
 * gameover 確定 → onGameOver コールバック) を通して勝敗が確定することと、
 * 片側の空中フェーズが他方の連鎖・お邪魔送信に干渉しないことを固定する。
 */
describe('BattleScene の水面ルール実配線 (Issue #71)', () => {
  let scene: BattleScene | null = null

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
    scene = new BattleScene({ onP1Win, onP2Win })
    const p1State = freshState()
    const p2State = freshState()
    // P2: col=1 が満杯で、着地ブロックがはみ出しになり救済されず残る。
    for (let r = 0; r < p2State.rows; r++) p2State.board[r][1] = 6
    p2State.board[9][0] = 7 // cleared にならないための残 7。
    p2State.fallingBlock = { value: 2, col: 1, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.p2.update(ticker(16)) // はみ出し着地。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await wait(10)

    expect(p2State.status).toBe('gameover')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('VS-04: P2 が空中フェーズ中でも、P1 の連鎖・お邪魔送信・勝敗判定に影響しない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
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

    scene.p1.update(ticker(16)) // P1 着地。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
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
 * お邪魔送信タイミングの実配線 (Issue #83 DT-2 を Issue #166 改定で書き換え)。
 *
 * 旧契約 (ステップごとに floor(N/3) を onChain で即時排出) は廃止。
 * 新契約では BattleScene の実配線 (PlayerBoard の実連鎖 → 手の合計
 * スコア蓄積 → onMoveComplete で 1 回だけ transferGarbage) を通し、
 * 連鎖中は相手へ何も届かず、手の完了時に合計スコアのラダー分だけが
 * まとめて相手の保留キューへ届くこと、送信側 pending が滞留しない
 * ことを固定する。盤面へは相手のターン境界で落ちる (Issue #83 の
 * 保留キュー化は不変)。受信側が連鎖中でも破棄されずキューに入り
 * (QA83-16)、終端状態では破棄されつつ送信側 pending は消費済みに
 * なる (QA83-17)。
 */
describe('BattleScene のお邪魔送信タイミング実配線 (Issue #83 DT-2)', () => {
  let scene: BattleScene | null = null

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
    // Issue #148: お邪魔送信タイミングの意図はモード非依存のエンドレス
    // 局面。既定が timeAttack になり 7 全消しで勝敗が確定してしまう
    // ため、scoreAttack を明示する。
    state.mode = 'scoreAttack'
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  /**
   * 2 ステップ連鎖の局面。1 段目: col=1 の 7+7+7 (777 = 600 点)。重力で
   * col=3 の浮いた 7 が沈み、2 段目: col=3 の 7+7+7 (600 × 連鎖倍率 3 =
   * 1800 点)。手の合計 2400 点 → ラダー 3 個。
   */
  function twoStepChainState(): GameState {
    const state = freshState()
    state.mode = 'scoreAttack' // Issue #148: oneStepChainState と同じ理由。
    state.board[7][1] = 7
    state.board[8][1] = 7
    state.board[9][1] = 7
    state.board[0][3] = 7 // 重力で row=7 へ沈み 2 段目を作る。
    state.board[8][3] = 7
    state.board[9][3] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('QA83-13: 2 ステップ連鎖の合計スコア (2400 点) で相手への付与総量がラダー 3 個に一致し、連鎖終了後に送信側 pending が 0', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = twoStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16)) // P1 着地。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // stepDelayMs=0 (DI) で連鎖は即時完了する。完了は状態変化で待つ。
    // 送信量は手の完了時に 0 → 3 へ一気に確定する (ステップごとの
    // 中間値 1 や 2 を経由しない)。
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 3 &&
        p1State.fallingBlock !== null
    )

    // 600 + 1800 = 2400 点 → ラダー 3 個が相手の保留キューに届いている。
    expect(p1State.score).toBe(2400)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(3)
    expect(garbageCount(p2State)).toBe(0) // 盤面へはまだ落ちていない。
    // 最終ステップ分も含め全て排出済みで、送信側に滞留はない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(p1State.status).toBe('playing')
    expect(p2State.status).toBe('playing')
  })

  it('QA83-14: 1 ステップのみの連鎖でもその手の分が相手に届く', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 1 &&
        p1State.fallingBlock !== null
    )

    // 旧順序 (ステップごとの加算・排出) では最終ステップ分が届かなかった
    // 局面。新契約では手の完了時のフラッシュで確実に届く。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(garbageCount(p2State)).toBe(0) // 盤面へはまだ落ちていない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(p1State.status).toBe('playing')
  })

  it('QA83-15: 2 ステップ連鎖の 1 ステップ目終了時点では相手へまだ何も届かず、完了時に合計分がまとめて届く', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 100 })
    const p1State = twoStepChainState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // stepDelayMs=100 (DI): 1 段目の消去はステップ境界で発火する
    // (chainCount が 1 になる) が、お邪魔の転送は手の完了時まで
    // 行われない。主張を実時間ではなくステップ境界に置く。
    await waitForCondition(() => p1State.chainCount === 1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)

    // 手の完了時に、合計 2400 点 → ラダー 3 個がまとめて届く。
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 3 &&
        p1State.fallingBlock !== null
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(3)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('QA83-16: 受信側の手の完了後に届いた送信分は破棄されず保留され、受け側の次のターン境界で盤面へ落ちる (送信側 pending は消費済み)', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = oneStepChainState() // 777 = 600 点 → 1 個送る側。
    const p2State = freshState()
    p2State.mode = 'scoreAttack' // Issue #148: 送信側と同じくエンドレス局面。
    // P2 側も実連鎖中にする (3+4 の 1 ステップ連鎖)。
    p2State.board[9][0] = 3
    p2State.board[9][1] = 4
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)

    scene.p2.update(ticker(16)) // 先に P2 を着地させる。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・P2 の連鎖開始まで進める。
    scene.p1.update(ticker(16)) // 直後に P1 を着地させる。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・P1 の連鎖開始まで進める。
    // stepDelayMs=0 (DI): 両連鎖とも即時完了する。P2 の連鎖継続
    // (マイクロタスク) が先にキューされるため、P2 自身の手は P1 の
    // フラッシュより先に完了する。完了は両盤面の次スポーンで待つ。
    await waitForCondition(
      () => p1State.fallingBlock !== null && p2State.fallingBlock !== null
    )

    // Issue #166 改定のタイミング: P1 の送信は P1 の手の完了時に初めて
    // 行われるため、この観測時点では P2 の保留キューに 1 個入ったまま
    // (P2 のターン境界は既に過ぎている) で、盤面には P2 自力の着地
    // ブロック 1 個だけが残る。破棄はされていない。
    expect(garbageCount(p2State)).toBe(1)
    expect(p2State.board[9][4]).toBe(1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(p2State.status).toBe('playing')
    // 送信側 pending は消費済みで、再送は起きない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)

    // P2 の次の手が終わるターン境界で、保留のお邪魔が盤面へ落ちる。
    // 列巡回の最初の列 (col=0) の最下段に着地する。次の手は
    // ハードドロップで即座に終わらせる (空中フェーズも同時に終わる)。
    scene.p2.tryHardDrop()
    await waitForCondition(
      () =>
        scene!.p2.getPendingGarbageIn().length === 0 &&
        garbageCount(p2State) >= 2
    )
    expect(p2State.board[9][0]).toBeGreaterThanOrEqual(1)
    expect(p2State.board[9][0]).toBeLessThanOrEqual(6)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(p2State.status).toBe('playing')
  })

  it('QA83-17: 受信側が終端状態の統合ケースでも送信分が破棄され、送信側 pending は消費済み', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = oneStepChainState()
    const p2State = freshState()
    p2State.status = 'gameover' // 既に終端している受信側。
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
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
 * Battle 勝敗の一本化 (Issue #83、デシジョンテーブル DT-3)。
 *
 * cleared 撤去により、7 の全消しは勝敗を決めない。勝敗は相手の
 * gameover のみで確定する。handleEnd 単体と settled ガードは S12 が
 * 既にカバーするため、ここでは実連鎖経由の「全消しのみでは settled
 * しない」ことと、その後の gameover で初めて確定することを固定する。
 */
describe('BattleScene の勝敗一本化 (Issue #83 DT-3)', () => {
  let scene: BattleScene | null = null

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
    // Issue #148 (SA-04): 「7 全消しでも勝敗が決まらない」のは
    // スコアアタック対戦の仕様。timeAttack では先着クリアが勝ちに
    // なるため、scoreAttack を明示する。
    state.mode = 'scoreAttack'
    state.board[7][2] = 7
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  it('SA-04 (旧 QA83-18): スコアアタック対戦では両盤面とも実連鎖で 7 を全消ししても settled せず勝敗コールバックは 0 回', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = sevenAllClearState()
    const p2State = sevenAllClearState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    scene.p2.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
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
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1State = sevenAllClearState()
    const p2State = freshState()
    p2State.mode = 'scoreAttack' // Issue #148: SA-04 と同じエンドレス対戦。
    // P2: はみ出しが連鎖で救済されず残る水面ルール局面 (まだ駆動しない)。
    // 第 1 段階で P1 のお邪魔が飛んでくるが、Issue #83 の保留キュー化により
    // paused 中でも盤面へは書かれずキューに積まれるだけなので、盤面の局面は
    // 汚れない。第 2 段階で P2 がターンを終えると保留分が落ちてくるが、
    // はみ出しが残るため結果 (gameover) は変わらない。
    p2State.status = 'paused'
    p2State.overflowCells = [{ value: 2, col: 1, row: -1 }]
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
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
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
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => p2State.status === 'gameover')
    expect(p2State.status).toBe('gameover')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })
})

/**
 * BattleScene の hardDrop 配線 (Issue #84)。
 *
 * タッチの 'hardDrop' は P1 の盤面にだけ届く (VS-HD02)。キーボードは
 * Issue #49 で ArrowUp が P2 の hardDrop になったため、VS-HD01 は
 * P2 へ届き P1 の state が完全不変である形に書き換えた。
 * (テスト名の VS-HD は既存の VS-01 / VS-04 との混同回避のための接頭辞。)
 */
describe('BattleScene の hardDrop 配線 (Issue #84)', () => {
  let scene: BattleScene | null = null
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
    scene = new BattleScene({})
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  it('VS-HD01: キーボード hardDrop (ArrowUp) は P2 にだけ届き、P1 の state は完全不変 (Issue #49)', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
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

    // P2 は即着地・固定された (Issue #49 で ArrowUp は P2 の hardDrop)。
    expect(p2State.board[9][1]).toBe(4)
    expect(p2State.fallingBlock).toBeNull()
    // P1 は一切変化していない。
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it("VS-HD03: 数字キー '4' (select4) は対戦中はどちらの盤面にも届かない (Issue #49 が #187 の対戦解釈を置換)", () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    const tryMove = vi.spyOn(PlayerBoard.prototype, 'tryMove')
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '4',
        bubbles: true,
        cancelable: true,
      })
    )

    // 共有ストリームの盤面操作は対戦では使わない (Issue #49)。
    expect(tryMove).not.toHaveBeenCalled()
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS-HD02: タッチ hardDrop (P1 ストリップ内・矩形より上のタップ) は P1 にだけ届き、P2 の state は完全不変 (Issue #363)', () => {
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
    // provider 設定下 (テリトリー数 2): P1 ストリップ 80..120 /
    // P2 ストリップ 280..320、矩形 top=200 / bottom=248。
    touch.setTapSplitProvider(
      () => ({
        areas: [
          {
            rect: { startPx: 80, endPx: 120, topPx: 200, bottomPx: 248 },
            centerPx: 100,
          },
          {
            rect: { startPx: 280, endPx: 320, topPx: 200, bottomPx: 248 },
            centerPx: 300,
          },
        ],
      }),
      2
    )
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
    // P1 ストリップ内・矩形より上のタップ → P1 の hardDrop。
    firePointer('pointerdown', 100, 100)
    firePointer('pointerup', 100, 100)

    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})

/**
 * BattleScene の R (restart) 配線 (Issue #87)。
 *
 * GameScene にはあった restart が Battle には無く、R を押しても何も起き
 * なかった。実 KeyboardManager 経由で 'r' を送り、setRestartSource で
 * 注入した供給源の新規 state で両盤面・お邪魔保留・settled がすべて
 * 初期状態に戻ること、供給源が無い / build が null のときは no-op で
 * あることを固定する。
 */
describe('BattleScene の restart 配線 (Issue #87)', () => {
  let scene: BattleScene | null = null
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
    pressKey('r')
  }

  function pressKey(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      })
    )
  }

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** PlayerBoard の private isChaining を観測する補助。 */
  function isChaining(board: PlayerBoard): boolean {
    return (board as unknown as { isChaining: boolean }).isChaining
  }

  /**
   * 2 ステップ連鎖の局面 (レビュー S1)。1 段目: col=0 の 7+7+7 (3 個)。
   * 重力で col=2 の浮いた 7 が沈み、2 段目: col=2 の 7+7+7 (3 個)。
   * 各段とも floor(3/3)=1 個のお邪魔が発生する。着地ブロックは col=4。
   */
  function twoStepChainState(): GameState {
    const state = freshState()
    state.board[7][0] = 7
    state.board[8][0] = 7
    state.board[9][0] = 7
    state.board[0][2] = 7 // 重力で row=7 へ沈み 2 段目を作る。
    state.board[8][2] = 7
    state.board[9][2] = 7
    state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    return state
  }

  /**
   * 旧連鎖の残りの継続が全て実行された後にだけ解決する待ち (レビュー S4)。
   *
   * 固定長の sleep で「もう終わったはず」と祈るのではなく、旧継続の残り
   * タイマーの累計上限より長いセンチネルタイマーを張り、その発火を
   * waitForCondition で観測する。旧継続のタイマーはすべてセンチネルより
   * 先に発火する累計時刻で予約されるため、センチネル発火時点で旧継続の
   * タイマー処理とそのマイクロタスク継続は完了していることが保証される。
   *
   * @param ms センチネルの長さ。呼び出し側で「旧継続の残り遅延の累計
   *           上限 + 余裕」になるよう指定する。
   */
  async function waitForStaleTail(ms: number): Promise<void> {
    let fired = false
    setTimeout(() => {
      fired = true
    }, ms)
    await waitForCondition(() => fired)
  }

  function attach(): void {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)
  }

  it('VS87-01: R で両盤面・お邪魔保留・settled が初期状態に戻り、供給源の state で再開する', () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win })
    const p1State = freshState()
    const p2State = freshState()
    // 進行済みの局面にする: P1 盤面にブロック、P2 に保留お邪魔、
    // P1 に送信保留、そして勝敗確定 (settled) 済み。スコアと連鎖数も
    // 汚しておき、リセットを検証する (レビュー N1)。
    p1State.board[9][0] = 3
    p1State.score = 1230
    p1State.chainCount = 2
    p2State.score = 450
    p2State.chainCount = 1
    scene.initWithStates(p1State, p2State)
    scene.p2.garbageReceived(2)
    ;(scene.p1 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      5
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(2)

    const nextP1 = freshState()
    const nextP2 = freshState()
    nextP1.nextBlocks = [singleCellPiece(5), singleCellPiece(6)]
    nextP2.nextBlocks = [singleCellPiece(2), singleCellPiece(3)]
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
    // スコア・連鎖数も初期値に戻っている (レビュー N1)。
    expect(nextP1.score).toBe(0)
    expect(nextP1.chainCount).toBe(0)
    expect(nextP2.score).toBe(0)
    expect(nextP2.chainCount).toBe(0)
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
    scene = new BattleScene({})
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
    scene = new BattleScene({})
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

  it('VS87-04: 2 ステップ連鎖のステップ間で R を押すと、旧連鎖 2 段目の消去・お邪魔・勝敗が新盤面に漏れない (レビュー M1/S1)', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    // 演出・音の漏れを直接観測する (レビュー round2 NIT-2): スタブ
    // SoundManager を注入し、BoardRenderer.notifyCleared を prototype
    // スパイで見る (PlayerBoard.test.ts のスタブ流儀に倣う)。
    const playSfx = vi.fn()
    const soundManager = { playSfx } as unknown as SoundManager
    const notifyCleared = vi.spyOn(BoardRenderer.prototype, 'notifyCleared')
    scene = new BattleScene({ onP1Win, onP2Win }, soundManager, {
      chainStepDelayMs: 100,
    })
    const p1State = twoStepChainState()
    // はみ出し: 旧連鎖が最後まで走れば、はみ出しが残って gameover
    // (P2 勝ち) が確定する局面にする。
    p1State.overflowCells = [{ value: 2, col: 1, row: -1 }]
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // 1 段目の消去が終わった時点 (旧 state の chainCount が 1) で
    // runChain はまだステップ間 (重力前の delay) にいる。2 段目の
    // onClear はこの後 (重力 delay + 消去前 delay = 約 200ms) まで
    // 発火しないため、ここで押す R は確実にステップ間になる。
    // (Issue #166 改定でお邪魔は手の完了時に初めて届くため、旧トリガー
    // 「相手の保留が 1」は発火し得ない。ステップ境界の観測は
    // chainCount に置き換える — 旧仕様でも成立する観測である。)
    await waitForCondition(() => p1State.chainCount === 1)
    expect(isChaining(scene.p1)).toBe(true)
    expect(p1State.fallingBlock).toBeNull() // 次スポーンはまだ。

    const nextP1 = freshState()
    const nextP2 = freshState()
    nextP1.nextBlocks = [singleCellPiece(5), singleCellPiece(6)]
    nextP2.nextBlocks = [singleCellPiece(2), singleCellPiece(3)]
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR() // 連鎖の継続が残ったまま restart する。

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(nextP1)
    expect(scene.p2.getState()).toBe(nextP2)
    // ここから先は「R の後に旧連鎖が出す副作用」だけを観測する:
    // 1 段目の正当な発火や restart 自体の発火を数えないよう、両スパイを
    // R の直後にリセットする (レビュー round2 NIT-2)。
    playSfx.mockClear()
    notifyCleared.mockClear()
    const spawnedP1 = nextP1.fallingBlock
    const spawnedP2 = nextP2.fallingBlock
    const queueP1 = nextP1.nextBlocks
    const queueP2 = nextP2.nextBlocks
    const queueP1Copy = [...queueP1]
    const queueP2Copy = [...queueP2]

    // 旧連鎖の残り: 消去後 delay (100) + 重力ステップ delay (100 ×
    // 最大 7 ステップ) + 2 段目の消去前 delay (100) + 消去後 delay (100) が
    // 累計上限。これを超えるセンチネルで、旧継続が全て流れたことを
    // 保証してから主張する (レビュー S4)。
    await waitForStaleTail(1600)

    // 新盤面へ余分なスポーンは起きていない: fallingBlock は restart が
    // スポーンしたそのもので、Next キューも 2 度目は進んでいない。
    expect(nextP1.fallingBlock).toBe(spawnedP1)
    expect(nextP2.fallingBlock).toBe(spawnedP2)
    expect(nextP1.nextBlocks).toBe(queueP1)
    expect(nextP2.nextBlocks).toBe(queueP2)
    expect(nextP1.nextBlocks).toEqual(queueP1Copy)
    expect(nextP2.nextBlocks).toEqual(queueP2Copy)
    // 旧盤面側にもスポーンされていない (継続は state 不一致で打ち切り)。
    expect(p1State.fallingBlock).toBeNull()
    // 旧連鎖 2 段目のお邪魔は新盤面へ転送されていない (Issue #166 では
    // 手の完了時のフラッシュが転送点だが、中断された手は破棄される)。
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
    expect(nextP2.board.flat().every(c => c === null)).toBe(true)
    // 旧連鎖自体は旧 state の上では完走している (chainCount=2、
    // QA83-33 の契約通り)。漏れなかったのは副作用だけである。
    expect(p1State.chainCount).toBe(2)
    // 旧盤面のはみ出し由来の勝敗コールバックは発火していない。
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    // 旧連鎖 2 段目の消去ステップは、新盤面の renderer への消去通知も
    // SFX (block-clear / chain-up を含む全キー) も一切出していない
    // (間接観測ではなくスパイで直接縛る。レビュー round2 NIT-2)。
    expect(notifyCleared).not.toHaveBeenCalled()
    expect(playSfx).not.toHaveBeenCalled()
    // 新盤面は連鎖中ではなく、操作を受け付ける。
    expect(isChaining(scene.p1)).toBe(false)
    expect(isChaining(scene.p2)).toBe(false)
    const colBefore = nextP1.fallingBlock!.col
    scene.p1.tryMove(-1)
    expect(nextP1.fallingBlock!.col).toBe(colBefore - 1)
  })

  it('VS87-05: settle 中の連鎖のステップ間で R を押すと、旧 settle の 2 段目お邪魔・残分・gameover が新盤面に漏れない (レビュー M1/S1)', async () => {
    // お邪魔の値を決定的にする (Issue #147): 共有列化で Math.random の
    // stub は盤面へ届かなくなったため、matchSeed: 7086 のピン留めに替える。
    // このシードでは共有お邪魔列の先頭が全て 4 になる (前提は下の
    // toEqual([4]) が兼ねる)。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 100,
      matchSeed: 7086,
    })
    const p1State = freshState()
    // col=0 最下段の 3: settle で落ちるお邪魔 4 が row=8 に着地し、
    // settle 内連鎖の 1 段目で 4+3=7 (2 個) が消える。
    p1State.board[9][0] = 3
    // col=2: 浮いた 7 + 下の 7x2。1 段目の後の重力で 7 が沈み、
    // 2 段目で 7+7+7 (3 個) が消える = お邪魔 1 個が発生する局面。
    // (旧 VS87-05 は settle 連鎖が 2 個消去のみで floor(2/3)=0 だったため、
    // onClear の漏れを検出できなかった。レビュー S1 で 2 段目 >= 3 個に強化。)
    p1State.board[0][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    // col=3 はみ出し: 旧 settle が最後まで走れば gameover が確定する。
    p1State.overflowCells = [{ value: 2, col: 3, row: -1 }]
    p1State.fallingBlock = { value: 2, col: 4, row: 8.99, velocity: 5 }
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    scene.p1.garbageReceived(1)
    expect(scene.p1.getPendingGarbageIn()).toEqual([4])

    scene.p1.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // お邪魔が盤面へ落ちた (= settle の中に入った) ことを観測して待つ。
    await waitForCondition(() => p1State.board[8][0] === 4)
    expect(isChaining(scene.p1)).toBe(true)
    // settle 内連鎖の 1 段目 (4+3) が消去されるまで待つ。この時点で
    // 2 段目の onClear は約 200ms 先なので、R は確実にステップ間になる。
    await waitForCondition(() => p1State.board[9][0] === null)

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(nextP1)

    // 旧 settle の残り: settle 内連鎖の残り遅延 (累計上限 約 300ms) +
    // settle ループの再配置試行分を超えるセンチネルで、旧継続が全て
    // 流れたことを保証してから主張する (レビュー S4)。
    await waitForStaleTail(700)

    // 新盤面の保留お邪魔は空のまま (旧 settle 残分が戻されていない)。
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    // 旧 settle 連鎖 2 段目 (3 個消去 → お邪魔 1 個) は新 P2 へ漏れていない。
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
    // 旧 settle 由来の gameover / 勝敗は発火していない。
    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(isChaining(scene.p1)).toBe(false)
  })

  it('VS87-20: P2 の 2 ステップ連鎖のステップ間で R を押すと、旧連鎖 2 段目のお邪魔が新 P1 に漏れない (レビュー N4)', async () => {
    // VS87-04 の対称ケース。onChain クロージャは盤面ごとに独立している
    // ため、P2 → P1 方向も実配線で固定する。
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 100,
    })
    const p1State = freshState()
    const p2State = twoStepChainState()
    p2State.overflowCells = [{ value: 2, col: 1, row: -1 }]
    scene.initWithStates(p1State, p2State)

    scene.p2.update(ticker(16)) // P2 着地。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // 1 段目の消去が終わった時点でステップ間に入る (VS87-04 と同じ
    // 理由で、トリガーは chainCount に置き換える。Issue #166 改定)。
    await waitForCondition(() => p2State.chainCount === 1)
    expect(isChaining(scene.p2)).toBe(true)

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(nextP1)
    expect(scene.p2.getState()).toBe(nextP2)

    // 旧連鎖の残り遅延の累計上限 (消去後 delay + 重力ステップ delay ×
    // 最大 7 ステップ + 2 段目の前後 delay) を超えるセンチネル (S4)。
    await waitForStaleTail(1600)

    // 旧連鎖 2 段目のお邪魔は新 P1 へ転送されていない。
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
    expect(nextP1.board.flat().every(c => c === null)).toBe(true)
    // 旧連鎖自体は旧 state の上では完走している (chainCount=2)。
    expect(p2State.chainCount).toBe(2)
    expect(p2State.fallingBlock).toBeNull()
    expect(onP1Win).not.toHaveBeenCalled()
    expect(onP2Win).not.toHaveBeenCalled()
    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    expect(isChaining(scene.p1)).toBe(false)
    expect(isChaining(scene.p2)).toBe(false)
  })

  it('VS87-21: restart 後に新盤面で始まった連鎖の isChaining を、旧連鎖の継続が落とさない (レビュー S2)', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 100 })
    const p1State = twoStepChainState()
    // Issue #148: 本テストの意図 (restart と連鎖継続の所有権) は
    // モード非依存。twoStepChainState は 7 を全消しするため、既定の
    // timeAttack ではクリアで次スポーンしなくなり意図が崩れる。
    // 共有フィクスチャ自体は VS87-04 / VS87-20 も使うため触らず、
    // ここで使う state にだけ scoreAttack を明示する。
    p1State.mode = 'scoreAttack'
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    scene.p1.update(ticker(16)) // 旧盤面の着地。
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    // トリガーは VS87-04 と同じく chainCount (ステップ境界) に置く。
    await waitForCondition(() => p1State.chainCount === 1)

    // 新盤面は着地寸前のブロックを持つ 2 ステップ連鎖局面にする
    // (restart の spawnNextBlock は fallingBlock 既存なら no-op)。
    const nextP1 = twoStepChainState()
    nextP1.mode = 'scoreAttack' // 同上 (VS87-21 の盤面だけに明示)。
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()
    expect(scene.p1.getState()).toBe(nextP1)

    // 新盤面の連鎖を即座に開始する (合計約 400ms 走る)。
    scene.p1.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.p1.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    expect(isChaining(scene.p1)).toBe(true)

    // 旧連鎖は旧 state の上で完走する。ただし chainCount=2 の観測だけでは
    // 旧継続の実行は保証できない (レビュー round2 SHOULD-1): ChainRunner は
    // 最終ステップの clearCells 直後に chainCount を割り当てるため、その
    // 時点では runChain はまだ最終ステップの残り delay (stepDelay 1 回分)
    // の中にいて、stale な .then 継続はその delay が明けて runChain が
    // 解決した後に走る。
    await waitForCondition(() => p1State.chainCount === 2)
    // 旧連鎖の残り delay (100ms) + 余裕を超えるセンチネルを待ち、旧継続が
    // 確実に実行された後で主張する。この時点でも新連鎖はまだ走っている
    // (開始から約 350ms 地点で総時間は約 400ms。次スポーンがまだ無い
    // ことがその証拠)。endChainSequence が所有権を見ずに無条件で
    // isChaining を落とす実装だと、ここで false になって検出できる。
    await waitForStaleTail(150)
    expect(nextP1.fallingBlock).toBeNull()
    expect(isChaining(scene.p1)).toBe(true)

    // 新連鎖は最後まで正常に完了する: 手の合計 2400 点 → ラダー 3 個が
    // 新 P2 へ届き、次ブロックがスポーンしてフラグが落ちる。
    await waitForCondition(
      () =>
        !isChaining(scene!.p1) &&
        nextP1.fallingBlock !== null &&
        scene!.p2.getPendingGarbageIn().length === 3
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(3)
    expect(nextP1.status).toBe('playing')
  })

  it('VS87-07: R 直後のスポーンは供給源の nextBlocks 先頭・SPAWN_ROW・中央列・速度 0 で、キューは 1 つだけ進む', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const nextP1 = freshState()
    const nextP2 = freshState()
    nextP1.nextBlocks = [singleCellPiece(5), singleCellPiece(6)]
    nextP2.nextBlocks = [singleCellPiece(2), singleCellPiece(3)]
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    const centre = Math.floor(nextP1.cols / 2)
    expect(nextP1.fallingBlock).not.toBeNull()
    expect(nextP1.fallingBlock!.value).toBe(5)
    expect(nextP1.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(nextP1.fallingBlock!.col).toBe(centre)
    expect(nextP1.fallingBlock!.velocity).toBe(0)
    expect(nextP1.nextBlocks).toHaveLength(2)
    expect(nextP1.nextBlocks[0]).toEqual(singleCellPiece(6))

    expect(nextP2.fallingBlock).not.toBeNull()
    expect(nextP2.fallingBlock!.value).toBe(2)
    expect(nextP2.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(nextP2.fallingBlock!.col).toBe(Math.floor(nextP2.cols / 2))
    expect(nextP2.fallingBlock!.velocity).toBe(0)
    expect(nextP2.nextBlocks).toHaveLength(2)
    expect(nextP2.nextBlocks[0]).toEqual(singleCellPiece(3))
  })

  it('VS87-08: R 後の P1 / P2 の state は非共有で、P1 への変更が P2 に見えない', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(scene.p1.getState()).toBe(nextP1)
    expect(scene.p2.getState()).toBe(nextP2)
    expect(nextP1).not.toBe(nextP2)
    expect(nextP1.board).not.toBe(nextP2.board)
    expect(nextP1.board[0]).not.toBe(nextP2.board[0])
    expect(nextP1.nextBlocks).not.toBe(nextP2.nextBlocks)

    // P1 側だけを書き換えても P2 側は不変。
    const p2FallingCol = nextP2.fallingBlock!.col
    nextP1.board[9][0] = 7
    scene.p1.tryMove(-1)
    expect(nextP2.board[9][0]).toBeNull()
    expect(nextP2.fallingBlock!.col).toBe(p2FallingCol)
  })

  it('VS87-09: R を 2 回押すと build は 2 回呼ばれ、2 組目の state で汚れのない盤面になり settled も再武装する', () => {
    const onP1Win = vi.fn()
    scene = new BattleScene({ onP1Win })
    scene.initWithStates(freshState(), freshState())
    const pairs: { p1State: GameState; p2State: GameState }[] = []
    const build = vi.fn(() => {
      const p1State = freshState()
      const p2State = freshState()
      pairs.push({ p1State, p2State })
      return { p1State, p2State }
    })
    scene.setRestartSource({ build })
    attach()

    pressR()
    expect(scene.p1.getState()).toBe(pairs[0].p1State)
    // 1 組目を汚す: 盤面セル・保留お邪魔 (in / out)。
    pairs[0].p1State.board[9][0] = 3
    pairs[0].p2State.board[9][1] = 4
    scene.p1.garbageReceived(2)
    scene.p2.garbageReceived(1)
    ;(scene.p1 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      4
    ;(scene.p2 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      2
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(2)

    pressR()

    expect(build).toHaveBeenCalledTimes(2)
    expect(scene.p1.getState()).toBe(pairs[1].p1State)
    expect(scene.p2.getState()).toBe(pairs[1].p2State)
    expect(pairs[1].p1State.board.flat().every(c => c === null)).toBe(true)
    expect(pairs[1].p2State.board.flat().every(c => c === null)).toBe(true)
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
    // settled が再武装している: 再度 handleEnd がコールバックを発火する。
    internals(scene).handleEnd('p2')
    expect(onP1Win).toHaveBeenCalledTimes(1)
  })

  it('VS87-10: gameover 状態から R で両盤面とも playing に戻り、P1 の新ブロックが動かせる', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.status = 'gameover'
    p2State.status = 'gameover'
    scene.initWithStates(p1State, p2State)

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    const colBefore = nextP1.fallingBlock!.col
    scene.p1.tryMove(-1)
    expect(nextP1.fallingBlock!.col).toBe(colBefore - 1)
  })

  it('VS87-11: paused 状態から R で両盤面とも playing に戻り、P1 の新ブロックが動かせる', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.status = 'paused'
    p2State.status = 'paused'
    scene.initWithStates(p1State, p2State)

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(nextP1.status).toBe('playing')
    expect(nextP2.status).toBe('playing')
    const colBefore = nextP1.fallingBlock!.col
    scene.p1.tryMove(1)
    expect(nextP1.fallingBlock!.col).toBe(colBefore + 1)
  })

  it('VS87-12: 落下中に fast-fall を保持して R を押しても、新ブロックの velocity は FAST_FALL_VELOCITY に引き上げられない', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    // 水中落下中 (空中フェーズなし) のブロックに ↓ で保持を立てる。
    // Issue #49 で ArrowDown は P2 の dropStart になったため、対象は P2。
    p2State.fallingBlock = { value: 1, col: 2, row: 3.5, velocity: 0 }
    scene.initWithStates(p1State, p2State)

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressKey('ArrowDown') // 実キーパスで P2 に dropStart を届ける (即時ブースト無し)。
    expect(
      (scene.p2 as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(true)
    scene.p2.update(ticker(16))
    // 保持の下限まで引き上げられた速度が物理ステップの抗力で僅かに
    // 減衰した値 (FAST_FALL_VELOCITY 付近) になっている。
    expect(p2State.fallingBlock!.velocity).toBeGreaterThan(
      FAST_FALL_VELOCITY - 1
    )

    pressR()
    expect(scene.p2.getState()).toBe(nextP2)
    expect(nextP2.fallingBlock!.velocity).toBe(0)

    // 空中フェーズを抜けて数 tick 進めても、旧保持は新ブロックに
    // 漏れず velocity は fast-fall 下限まで引き上げられない。
    scene.p2.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 5; i++) scene.p2.update(ticker(16))
    expect(nextP2.fallingBlock).not.toBeNull()
    expect(nextP2.fallingBlock!.velocity).toBeGreaterThan(0)
    expect(nextP2.fallingBlock!.velocity).toBeLessThan(FAST_FALL_VELOCITY)
  })

  it('VS87-13: お邪魔保留は P2 側の out / P1 側の in を seed しても R で全てクリアされる (VS87-01 の対称ケース)', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    // VS87-01 と逆向き: P2 に送信保留、P1 に受信保留を積む。
    ;(scene.p2 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      3
    scene.p1.garbageReceived(2)
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(2)
    expect(scene.p2.consumePendingGarbage()).toBe(3)
    ;(scene.p2 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      3

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
  })

  it('VS87-22: settle 中の残分 (settleRemaining) を seed しても R でクリアされる (レビュー round2 NIT-1)', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    // settle 中断時の未配置残分を直接 seed する (settleRemaining は
    // private)。実経路で残分を作るには settle の途中への介入が要り
    // 非決定的になるため、ここではフィールド seed で initWithState の
    // リセット契約だけを縛る (レビュー round2 NIT-1 で許容された方式)。
    const p1Internals = scene.p1 as unknown as {
      settleRemaining: BlockValue[]
    }
    p1Internals.settleRemaining = [4, 5]
    // seed が観測系 (残分 + 新規到着分の合算キュー) にも見えている
    // ことを確認してから R を押す。
    expect(scene.p1.getPendingGarbageIn()).toEqual([4, 5])

    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(nextP1)
    // initWithState の `settleRemaining = []` が消えると残分が新盤面へ
    // 残留し、合算キューにも [4, 5] が見え続けるため検出できる。
    expect(p1Internals.settleRemaining).toEqual([])
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(0)
  })

  it('VS87-14: attachInputs の unsubscribe 後は R は no-op (build は呼ばれず state 不変)', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    const build = vi.fn(() => ({
      p1State: freshState(),
      p2State: freshState(),
    }))
    scene.setRestartSource({ build })
    attach()

    unsub!()
    pressR()

    expect(build).not.toHaveBeenCalled()
    expect(scene.p1.getState()).toBe(p1State)
    expect(scene.p2.getState()).toBe(p2State)
  })

  it('VS87-15: setRestartSource(null) で restart は無効化される (build は呼ばれない)', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    const build = vi.fn(() => ({
      p1State: freshState(),
      p2State: freshState(),
    }))
    scene.setRestartSource({ build })
    scene.setRestartSource(null)
    attach()

    pressR()

    expect(build).not.toHaveBeenCalled()
    expect(scene.p1.getState()).toBe(p1State)
    expect(scene.p2.getState()).toBe(p2State)
  })

  it('VS87-16: restart source を A → B と差し替えると B だけが使われる', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const buildA = vi.fn(() => ({
      p1State: freshState(),
      p2State: freshState(),
    }))
    const bP1 = freshState()
    const bP2 = freshState()
    const buildB = vi.fn(() => ({ p1State: bP1, p2State: bP2 }))
    scene.setRestartSource({ build: buildA })
    scene.setRestartSource({ build: buildB })
    attach()

    pressR()

    expect(buildA).not.toHaveBeenCalled()
    expect(buildB).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(bP1)
    expect(scene.p2.getState()).toBe(bP2)
  })

  it('VS87-17: R の後に ArrowLeft を押すと P2 の新しい fallingBlock が 1 列左へ動き、P1 は不変 (Issue #49)', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressR()
    const colBefore = nextP2.fallingBlock!.col
    const p1ColBefore = nextP1.fallingBlock!.col

    pressKey('ArrowLeft')

    // Issue #49 で ArrowLeft は P2 の左移動。リスタート後も入力が生きて
    // いることの検証意図はそのまま、対象プレイヤーだけを読み替える。
    expect(nextP2.fallingBlock!.col).toBe(colBefore - 1)
    expect(nextP1.fallingBlock!.col).toBe(p1ColBefore)
  })

  it("VS87-19: 大文字 'R' の keydown でも restart する", () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene.setRestartSource({ build })
    attach()

    pressKey('R')

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene.p1.getState()).toBe(nextP1)
    expect(scene.p2.getState()).toBe(nextP2)
    expect(nextP1.fallingBlock).not.toBeNull()
    expect(nextP2.fallingBlock).not.toBeNull()
  })
})

/**
 * BattleScene の長押しソフトドロップ配線 (Issue #105)。
 *
 * VS105-01 / 02: 左テリトリー (P1) の長押しの 'dropStart' / 'dropEnd' は
 * P1 の盤面にだけ届き、P2 の state は完全不変であることを実 Manager
 * 経由で固定する (VS-HD の対)。VS105-03: Issue #144 で P2 もタッチ
 * 長押しできるようになったため、teardown (unsubscribe) で両プレイヤーの
 * 長押しが終わることを固定する。シーン単体テストでは tap split provider
 * は既定では設定されないため、main.ts と同様に provider を明示設定する
 * (固定矩形で分類する)。fake timers はこの describe 内に閉じて使う。
 */
describe('BattleScene の長押し配線 (Issue #105)', () => {
  let scene: BattleScene | null = null
  let touch: TouchManager | null = null
  let canvas: HTMLCanvasElement | null = null
  let unsub: (() => void) | null = null

  const RECT = { startPx: 160, endPx: 208, topPx: 200, bottomPx: 248 }
  /** P2 のストリップ (右テリトリー内, Issue #144)。 */
  const RECT_P2 = { startPx: 312, endPx: 360, topPx: 200, bottomPx: 248 }
  /** P2 ストリップ内・矩形より下 = P2 の 'drop' ゾーン。 */
  const BELOW_P2 = { x: 336, y: 300 }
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
    y: number,
    pointerId = 1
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

  /** P1 は落下中 (row は引数)、P2 も落下中の局面を作り、タッチを配線する。 */
  function setup(p1Row: number): { p1State: GameState; p2State: GameState } {
    vi.useFakeTimers()
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: p1Row, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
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
    // main.ts と同様、シーン側で tap split provider を明示設定する
    // (Issue #144: エリアごとの { rect, centerPx }、テリトリー数 2)。
    // 中心はこの describe の分類 (ストリップ内ゾーン) では判別に効かない。
    touch.setTapSplitProvider(
      () => ({
        areas: [
          { rect: RECT, centerPx: 200 },
          { rect: RECT_P2, centerPx: 300 },
        ],
      }),
      2
    )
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

  it('VS105-02: 長押しを保持したまま着地・スポーンを跨いでも新ブロックは加速せず、離しても追加発火せず end が 1 回だけ出る (P2 不変)', async () => {
    const { p1State, p2State } = setup(8.5)
    const p2Before = JSON.stringify(p2State)
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')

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

    // ここで離す: dropEnd が 1 回だけ届き、追加の発火は重ならない。
    firePointer('pointerup', BELOW.x, BELOW.y)
    expect(end).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS105-03: 長押し中に attachInputs の unsubscribe で teardown すると両プレイヤーの endFastFall が 1 回ずつ届く (レビュー S2、Issue #144 で P2 のタッチ長押しも対象になり再ピン)', () => {
    setup(3.5)
    const start = vi.spyOn(PlayerBoard.prototype, 'startFastFall')
    const end = vi.spyOn(PlayerBoard.prototype, 'endFastFall')

    // P1 が左テリトリーで長押しを開始する。
    firePointer('pointerdown', BELOW.x, BELOW.y, 1)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(1)
    // P2 も右テリトリーで同時に長押しできる (Issue #144)。
    firePointer('pointerdown', BELOW_P2.x, BELOW_P2.y, 2)
    vi.advanceTimersByTime(100)
    expect(start).toHaveBeenCalledTimes(2)
    expect(end).not.toHaveBeenCalled()

    // 本番のシーン切替経路 (unsubscribe) で両プレイヤーの長押しが終わる。
    unsub!()
    expect(end).toHaveBeenCalledTimes(2)

    // 繰り返し呼び出しは安全で、二重には届かない。
    expect(() => unsub!()).not.toThrow()
    expect(end).toHaveBeenCalledTimes(2)

    // 購読解除後の pointerup では二重に届かない。
    firePointer('pointerup', BELOW.x, BELOW.y, 1)
    firePointer('pointerup', BELOW_P2.x, BELOW_P2.y, 2)
    expect(end).toHaveBeenCalledTimes(2)
  })
})

/**
 * BattleScene のテリトリー別タップ配線 (Issue #144)。
 *
 * 対戦タッチは画面中心 (canvas 半分) を境界とするテリトリーで振り分け、
 * 左右は各プレイヤーのコンテナ中心で判定する。provider は main.ts の
 * 対戦 provider を模す: 対戦レイアウト (ビュー 800 幅、盤面 240 幅、
 * p1BoardX = 72 / p2BoardX = 436、Issue #317 の新幾何) のコンテナ
 * 中心はビュー座標で 192 / 556 (盤面左端 + 盤面幅/2 = +120) で、
 * モック canvas 400 幅では scale 0.5 で 96 / 278 になる。画面半分は
 * 200。
 * 判別位置: x=150 は P1 の中心 (96) より右で P1 の 'right'
 * (画面半分ルールなら left)、x=250 は画面半分の右で P2 テリトリー、
 * P2 の中心 (278) より左で P2 の 'left'。
 */
describe('BattleScene のテリトリー別タップ配線 (Issue #144)', () => {
  let scene: BattleScene | null = null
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
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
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

  function tap(x: number, y: number): void {
    firePointer('pointerdown', x, y)
    firePointer('pointerup', x, y)
  }

  /** 両者とも落下中の局面を作り、2 エリア provider でタッチを配線する。 */
  function setup(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: 3.5, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new BattleScene({})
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
    touch.setTapSplitProvider(
      () => ({
        areas: [
          { rect: null, centerPx: 96 },
          { rect: null, centerPx: 278 },
        ],
      }),
      2
    )
    unsub = scene.attachInputs(new KeyboardManager(), touch)
    return { p1State, p2State }
  }

  it('VS144-01: 左半分のタップ (x=150) は P1 のコンテナ中心基準で right になり P1 だけが動き、P2 の state は完全不変', () => {
    const { p1State, p2State } = setup()
    const p2Before = JSON.stringify(p2State)
    const colBefore = p1State.fallingBlock!.col

    tap(150, 100)

    expect(p1State.fallingBlock!.col).toBe(colBefore + 1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS144-02: 右半分のタップ (x=250) は P2 のコンテナ中心基準で left になり P2 だけが動き、P1 の state は完全不変', () => {
    const { p1State, p2State } = setup()
    const p1Before = JSON.stringify(p1State)
    const colBefore = p2State.fallingBlock!.col

    tap(250, 100)

    expect(p2State.fallingBlock!.col).toBe(colBefore - 1)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })
})

/**
 * BattleScene の回転配線 (Issue #110)。
 *
 * キーボード 'e' (Issue #49 のバトルチャンネル rotateRight。旧 'x' は
 * 共有ストリームのため対戦では盤面へ流れない) とタッチの 2 本指ひねり
 * (rotateRight) が P1 の盤面にだけ届き、P2 の state が完全不変である
 * ことを実 Manager 経由で固定する (VS-HD01 / 02 と同じ型)。
 */
describe('BattleScene の回転配線 (Issue #110)', () => {
  let scene: BattleScene | null = null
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

  /** P1 は L ピースが水中落下中、P2 も落下中の局面を作る。 */
  function setupStates(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = {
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
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new BattleScene({})
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  function offsetPairs(state: GameState): string[] {
    return (state.fallingBlock?.cells ?? []).map(c => `${c.dCol},${c.dRow}`)
  }

  it('VS-R1a: キーボード e (バトルチャンネル rotateRight) は P1 のピースだけを回し、P2 の state は完全不変 (Issue #49)', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'e',
        bubbles: true,
        cancelable: true,
      })
    )

    // P1 の L は CW 写像 [(0,0), (-1,0), (-1,1)] になる。
    expect(offsetPairs(p1State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(p1State.fallingBlock?.col).toBe(2)
    // P2 は一切変化していない。
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS-R1b: タッチの 2 本指ひねり (rotateRight) は P1 のピースだけを回し、P2 の state は完全不変', () => {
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
      pointerId: number,
      x: number,
      y: number
    ): void => {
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
    // BattleScene が購読する TouchManager へ実ジェスチャとしてひねりを
    // 流す (シーンの配線経路そのものを使う)。
    firePointer('pointerdown', 1, 100, 300)
    firePointer('pointerdown', 2, 200, 300)
    // pointer2 を pointer1 中心に +50° (画面時計回り) まで小刻みに回す。
    for (const deg of [10, 20, 30, 40, 50]) {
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

    expect(offsetPairs(p1State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})

/**
 * BattleScene のニキシー管スコア表示 (Issue #109)。
 *
 * - 両プレイヤーの表示器 (スコア + 差分) と共有の経過時間表示が
 *   シーンの子として載り、initWithStates で battleNixieLayout の
 *   位置に置かれる。
 * - スコアは各 state.score に追従し、経過時間は両盤面プレイ中だけ
 *   進んで勝敗確定で止まる。
 * - 消去時の差分は PlayerBoard の onChain 経由で自プレイヤーの
 *   表示器へ届く (実配線は chainStepDelayMs: 0 の連鎖で確認)。
 */
describe('BattleScene のニキシー管表示 (Issue #109)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  interface NixieInternals {
    p1Display: NixieScoreDisplay
    p2Display: NixieScoreDisplay
    timeDisplay: NixieScoreDisplay
  }
  function displays(s: BattleScene): NixieInternals {
    return s as unknown as NixieInternals
  }

  it('VS109-01: 表示器 3 点が子として載り、レイアウト位置 (中心原点変換) に置かれる', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    const { p1Display, p2Display, timeDisplay } = displays(scene)
    expect(scene.children).toContain(p1Display)
    expect(scene.children).toContain(p2Display)
    expect(scene.children).toContain(timeDisplay)

    const nixie = battleNixieLayout(240, 480)
    expect(p1Display.x).toBeCloseTo(nixie.p1Score.x - 400, 10)
    expect(p1Display.y).toBeCloseTo(nixie.p1Score.y - 325, 10)
    expect(p2Display.x).toBeCloseTo(nixie.p2Score.x - 400, 10)
    expect(timeDisplay.x).toBeCloseTo(nixie.time.x - 400, 10)
    expect(timeDisplay.y).toBeCloseTo(nixie.time.y - 325, 10)
  })

  it('VS109-02: スコアは各 state.score に追従する', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    p1State.score = 1230
    p2State.score = 450
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)
    expect(p1Display.getScoreString()).toBe('001230')
    expect(p2Display.getScoreString()).toBe('000450')

    p1State.score = 1300
    scene.update(ticker(16))
    expect(p1Display.getScoreString()).toBe('001300')
    expect(p2Display.getScoreString()).toBe('000450')
  })

  it('VS109-03: 共有の経過時間はプレイ中だけ進み、勝敗確定で止まる', () => {
    scene = new BattleScene({})
    // Issue #148: 本テストの意図は内部時計経路 (決着で止まる)。
    // 既定が timeAttack になると表示は state 駆動になり、決着後も
    // プレイ中盤面の elapsedMs に追随してしまうため、内部時計経路の
    // 残る scoreAttack を明示する (state 駆動の追随は VS108-TIME-02)。
    const vs109p1 = freshState()
    vs109p1.mode = 'scoreAttack'
    const vs109p2 = freshState()
    vs109p2.mode = 'scoreAttack'
    scene.initWithStates(vs109p1, vs109p2)
    const { timeDisplay } = displays(scene)

    scene.update(ticker(61_000))
    expect(timeDisplay.getTimeString()).toBe('1:01.000')

    // 両盤面ポーズ中は止まる。
    scene.p1.togglePause()
    scene.p2.togglePause()
    scene.update(ticker(10_000))
    expect(timeDisplay.getTimeString()).toBe('1:01.000')
    scene.p1.togglePause()
    scene.p2.togglePause()

    // 勝敗が確定したら止まる。
    internals(scene).handleEnd('p1')
    scene.update(ticker(10_000))
    expect(timeDisplay.getTimeString()).toBe('1:01.000')
  })

  it('VS109-04: 消去すると自プレイヤーの表示器へ差分 (+N) が届く', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // P1: 着地即消去の局面 (7+7+7 の縦 3 つ + 落下ブロック)。
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)

    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => p1State.score > 0)
    scene.update(ticker(16))

    // 777・1 段 = 600 (Issue #166 の置き換え基本点)。
    expect(p1State.score).toBe(600)
    expect(p1Display.getScoreString()).toBe('000600')
    expect(p1Display.getDeltaString()).toBe('+600')
    // P2 には届かない。
    expect(p2Display.getDeltaString()).toBeNull()
  })

  /** 表示器直下の Graphics 子 (= 識別色の帯) を返す (NXD-17 と同じ見方)。 */
  function accentBarsOf(d: NixieScoreDisplay): Graphics[] {
    return d.children.filter((c): c is Graphics => c instanceof Graphics)
  }

  /** Graphics の塗り色を内部状態 (context の fillStyle) から読む。 */
  function fillColorOf(g: Graphics): number | null {
    const anyG = g as unknown as {
      context?: { _fillStyle?: { color?: number } }
      fillStyle?: { color?: number }
    }
    return anyG.context?._fillStyle?.color ?? anyG.fillStyle?.color ?? null
  }

  it('VS109-05: P2 の保留お邪魔が着地して合計 7 を作ると、P2 のスコアと差分だけが増える', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // P2: 最下段 col=0 の 3 の上へお邪魔 4 が落ちると 3+4 で消える。
    p2State.board[9][0] = 3
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)
    // 保留キューへ直接 4 を積む (BattleScene 経由では rng を差し替え
    // られないため、PlayerBoard の private キューで値を確定させる)。
    ;(
      scene.p2 as unknown as { pendingGarbageIn: BlockValue[] }
    ).pendingGarbageIn = [4]

    scene.update(ticker(16)) // P2 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(
      () => p2State.score > 0 && p2State.fallingBlock !== null
    )
    scene.update(ticker(16))

    // お邪魔分 (2 個グループ・1 段) の加点は scoreGainForClear と一致する
    // (Issue #166: お邪魔由来でも通常と同じ計算 = 2²×20 = 80)。
    const expected = scoreGainForClear(
      [
        {
          positions: new Set([0, 1]),
          blockCount: 2,
          isSevenRun: false,
          sevenRunLength: null,
        },
      ],
      1
    )
    expect(p2State.score).toBe(expected)
    expect(p2Display.getScoreString()).toBe('000080')
    expect(p2Display.getDeltaString()).toBe(`+${expected}`)
    // P1 には届かない。
    expect(p1Display.getDeltaString()).toBeNull()
    expect(p1State.score).toBe(0)
  })

  it('VS109-06: P2 の消去では P2 の表示器だけに差分 (+600) が届く (VS109-04 の鏡像)', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    // P2: 着地即消去の局面 (7+7+7 の縦 3 つ + 落下ブロック)。
    p2State.board[7][2] = 7
    p2State.board[8][2] = 7
    p2State.board[9][2] = 7
    p2State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)

    scene.update(ticker(16)) // 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => p2State.score > 0)
    scene.update(ticker(16))

    expect(p2State.score).toBe(600)
    expect(p2Display.getScoreString()).toBe('000600')
    expect(p2Display.getDeltaString()).toBe('+600')
    // P1 には届かない。
    expect(p1Display.getDeltaString()).toBeNull()
    expect(p1Display.getScoreString()).toBe('000000')
  })

  it('VS109-07: 共有時計は片方だけのポーズでは進み続け、両方ポーズで止まる (OR 意味論)', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const { timeDisplay } = displays(scene)

    // P1 だけポーズしても、P2 がプレイ中なら共有時計は進む。
    scene.p1.togglePause()
    scene.update(ticker(61_000))
    expect(timeDisplay.getTimeString()).toBe('1:01.000')
    expect(timeDisplay.getElapsedMs()).toBe(61_000)

    // 両方ポーズすると止まる。
    scene.p2.togglePause()
    scene.update(ticker(10_000))
    expect(timeDisplay.getTimeString()).toBe('1:01.000')
    expect(timeDisplay.getElapsedMs()).toBe(61_000)
  })

  it('VS109-08: initWithStates で 3 表示すべて (時計・両差分・両スコア) が新しい state へ初期化される', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display, timeDisplay } = displays(scene)

    scene.update(ticker(16)) // P1 着地。
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => p1State.score > 0)
    scene.update(ticker(1000)) // 差分が出て、共有時計も進んだ状態にする。
    expect(p1Display.getDeltaString()).toBe('+600')
    expect(timeDisplay.getElapsedMs()).toBeGreaterThan(0)

    const newP1 = freshState()
    newP1.score = 70
    const newP2 = freshState()
    scene.initWithStates(newP1, newP2)

    expect(timeDisplay.getTimeString()).toBe('0:00.000')
    expect(timeDisplay.getElapsedMs()).toBe(0)
    expect(p1Display.getDeltaString()).toBeNull()
    expect(p2Display.getDeltaString()).toBeNull()
    expect(p1Display.getScoreString()).toBe('000070')
    expect(p2Display.getScoreString()).toBe('000000')
  })

  it('VS109-09: 差分は表示窓 (3 秒) を過ぎると自プレイヤーの表示器から消える', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    const p2State = freshState()
    p1State.board[7][2] = 7
    p1State.board[8][2] = 7
    p1State.board[9][2] = 7
    p1State.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    scene.initWithStates(p1State, p2State)
    const { p1Display } = displays(scene)

    scene.update(ticker(16))
    for (let i = 0; i < 40; i++) scene.update(ticker(16)) // Issue #141: ロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    await waitForCondition(() => p1State.score > 0)
    scene.update(ticker(16))
    expect(p1Display.getDeltaString()).toBe('+600')

    // 表示器の内部時計で 3 秒進めると窓が切れて消える。
    scene.update(ticker(3000))
    expect(p1Display.getDeltaString()).toBeNull()
  })

  it('VS109-10: シーンレベルでも P1 表示には緑、P2 表示にはアンバーの識別帯が付く', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const { p1Display, p2Display } = displays(scene)

    const p1Bars = accentBarsOf(p1Display)
    const p2Bars = accentBarsOf(p2Display)
    expect(p1Bars).toHaveLength(1)
    expect(p2Bars).toHaveLength(1)
    expect(fillColorOf(p1Bars[0])).toBe(UI_P1)
    expect(fillColorOf(p2Bars[0])).toBe(UI_P2)
    // 帯は各ユニットの下端にある (scale 0.62 では barH = max(2, 3*0.62) = 2)。
    // getBounds はシーン座標 (表示器の配置分を含む) で返るため、表示器の
    // 位置を差し引いてユニットローカル座標で見る。
    for (const [display, bars] of [
      [p1Display, p1Bars],
      [p2Display, p2Bars],
    ] as const) {
      const bounds = bars[0].getBounds()
      expect(bounds.minY - display.y).toBeCloseTo(display.unitHeight - 2, 10)
      expect(bounds.maxY - display.y).toBeCloseTo(display.unitHeight, 10)
    }
  })

  it('VS109-11: シーンの表示器寸法は nixieUnitLayout (対戦スケール) と一致する', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const { p1Display, p2Display, timeDisplay } = displays(scene)

    const scoreLayout = nixieUnitLayout(BATTLE_NIXIE_SCALE, 'score')
    expect(p1Display.unitWidth).toBe(scoreLayout.width)
    expect(p1Display.unitHeight).toBe(scoreLayout.height)
    expect(p2Display.unitWidth).toBe(scoreLayout.width)
    expect(p2Display.unitHeight).toBe(scoreLayout.height)

    const timeLayout = nixieUnitLayout(BATTLE_NIXIE_TIME_SCALE, 'time')
    expect(timeDisplay.unitWidth).toBe(timeLayout.width)
    expect(timeDisplay.unitHeight).toBe(timeLayout.height)
  })
})

/**
 * Issue #145: 対戦での保留お邪魔と回転干渉 (VS-GR*)。
 *
 * - VS-GR1: お邪魔を受けた側だけ回転が干渉され、受けていない側は不変。
 * - VS-GR2: transferGarbage の転送先だけに pendingGarbage が付き、
 *   送信側自身の state には付かない (outgoing と incoming の分離)。
 * - VS-GR3: シングル (GameScene) では複数スポーンを経ても
 *   pendingGarbage は現れず、回転は従来通り成功する。
 */
describe('BattleScene の対戦メーター縦長補正 (Issue #314)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  interface NixieInternals314 {
    p1Display: NixieScoreDisplay
    p2Display: NixieScoreDisplay
    timeDisplay: NixieScoreDisplay
    p1Label: { x: number; y: number }
    p2Label: { x: number; y: number }
  }
  function displays314(s: BattleScene): NixieInternals314 {
    return s as unknown as NixieInternals314
  }

  function expectBaseMeters(s: BattleScene): void {
    const { p1Display, p2Display, timeDisplay } = displays314(s)
    // 中心原点: ビュー左上原点の新配置 (312, 34.8) / (680.96, 34.8) /
    // (312.3946666666667, 8) から (-400, -325)。
    expect(p1Display.x).toBeCloseTo(-88, 10)
    expect(p1Display.y).toBeCloseTo(-290.2, 10)
    expect(p2Display.x).toBeCloseTo(280.96, 10)
    expect(p2Display.y).toBeCloseTo(-290.2, 10)
    expect(timeDisplay.x).toBeCloseTo(-87.60533333333333, 10)
    expect(timeDisplay.y).toBeCloseTo(-317, 10)
    expect(p1Display.unitWidth).toBeCloseTo(119.04, 10)
    expect(p1Display.unitHeight).toBeCloseTo(58.28, 10)
    expect(p2Display.unitWidth).toBeCloseTo(119.04, 10)
    expect(p2Display.unitHeight).toBeCloseTo(58.28, 10)
    expect(timeDisplay.unitWidth).toBeCloseTo(103.38133333333333, 10)
    expect(timeDisplay.unitHeight).toBeCloseTo(20.8, 10)
    for (const d of [p1Display, p2Display, timeDisplay]) {
      expect(d.scale.x).toBe(1)
      expect(d.scale.y).toBe(1)
    }
  }

  function expectEnlargedMeters(s: BattleScene): void {
    const { p1Display, p2Display, timeDisplay } = displays314(s)
    // 新上限: スコア 124/192 のため描画倍率は (124/192) / 0.62 =
    // 1.041667、経過時間は上限 0.84 のため 0.84 / 0.8 = 1.05。
    expect(p1Display.scale.x).toBeCloseTo(1.041667, 6)
    expect(p1Display.scale.y).toBeCloseTo(1.041667, 6)
    expect(p2Display.scale.x).toBeCloseTo(1.041667, 6)
    expect(timeDisplay.scale.x).toBeCloseTo(1.05, 10)
    expect(timeDisplay.scale.y).toBeCloseTo(1.05, 10)
    expect(p1Display.unitWidth).toBeCloseTo(124, 10)
    expect(p1Display.unitHeight).toBeCloseTo(60.7083, 4)
    expect(p2Display.unitWidth).toBeCloseTo(124, 10)
    expect(timeDisplay.unitWidth).toBeCloseTo(108.5504, 10)
    expect(timeDisplay.unitHeight).toBeCloseTo(21.84, 10)
    expect(p1Display.x).toBeCloseTo(-88, 10)
    expect(p1Display.y).toBeCloseTo(-289.16, 10)
    expect(p2Display.x).toBeCloseTo(276, 10)
    expect(p2Display.y).toBeCloseTo(-289.16, 10)
    expect(timeDisplay.x).toBeCloseTo(-90.6856, 10)
    expect(timeDisplay.y).toBeCloseTo(-317, 10)
  }

  it('NX314-B-01: applyMeterScales 未適用では従来の位置・寸法・等倍のまま', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    expectBaseMeters(scene)
  })

  it('NX314-B-02: applyMeterScales(375/800, true) で上限スケール (スコア 124/192 / 経過時間 0.84) へ拡大し再配置される', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(375 / 800, true)
    expectEnlargedMeters(scene)
  })

  it('NX314-B-03: applyMeterScales(0.6, true) では新上限では両方キャップされ、375/800 の拡大時と同一になる', () => {
    // 旧前提 (スコアだけ中間倍率) は新上限 (124/192 / 0.84) で崩れた:
    // stage 0.6 は両チャンネルともキャップ域。
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(0.6, true)
    expectEnlargedMeters(scene)
  })

  it('NX314-B-04: 横長ウィンドウ / 基準以上のステージでは何も変わらない', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(0.46875, false)
    expectBaseMeters(scene)
    scene.applyMeterScales(0.9, true)
    expectBaseMeters(scene)
  })

  it('NX314-B-05: 縦長→横長で基準値へ完全に戻り、再度の縦長で再び拡大する', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(0.46875, true)
    scene.applyMeterScales(0.46875, false)
    expectBaseMeters(scene)
    scene.applyMeterScales(0.46875, true)
    expectEnlargedMeters(scene)
  })

  it('NX314-B-06: 同じ引数で繰り返し呼んでも結果は変わらない (冪等)', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(0.46875, true)
    scene.applyMeterScales(0.46875, true)
    scene.applyMeterScales(0.46875, true)
    expectEnlargedMeters(scene)
  })

  it('NX314-B-07: init 前に呼んでも例外にならず、倍率と実効寸法だけが先に効き、再配置はされない', () => {
    scene = new BattleScene({})
    expect(() => scene!.applyMeterScales(0.46875, true)).not.toThrow()
    const { p1Display, p2Display, timeDisplay } = displays314(scene)
    expect(p1Display.unitWidth).toBeCloseTo(124, 10)
    expect(p1Display.unitHeight).toBeCloseTo(60.7083, 4)
    expect(timeDisplay.unitWidth).toBeCloseTo(108.5504, 10)
    expect(timeDisplay.unitHeight).toBeCloseTo(21.84, 10)
    // init 前は再配置されない: 3 表示とも構築時の仮配置 (x = 0, y = 0、
    // initWithStates で初めて battleNixieLayout の位置へ置き直される)
    // のままであることを固定する。
    for (const d of [p1Display, p2Display, timeDisplay]) {
      expect(d.x).toBe(0)
      expect(d.y).toBe(0)
    }
  })

  it('NX314-B-08: init 前に適用したスケールは initWithStates 後も保たれる', () => {
    scene = new BattleScene({})
    scene.applyMeterScales(0.46875, true)
    scene.initWithStates(freshState(), freshState())
    expectEnlargedMeters(scene)
  })

  it('NX314-B-09: 拡大してもスコア文字列と盤面・ラベルの位置は変わらない', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    p1State.score = 1230
    scene.initWithStates(p1State, freshState())
    const { p1Display, p1Label, p2Label } = displays314(scene)
    const before = {
      p1x: scene.p1.x,
      p1y: scene.p1.y,
      p2x: scene.p2.x,
      p2y: scene.p2.y,
      l1x: p1Label.x,
      l1y: p1Label.y,
      l2x: p2Label.x,
      l2y: p2Label.y,
    }
    scene.applyMeterScales(0.46875, true)
    expect(p1Display.getScoreString()).toBe('001230')
    expect(scene.p1.x).toBe(before.p1x)
    expect(scene.p1.y).toBe(before.p1y)
    expect(scene.p2.x).toBe(before.p2x)
    expect(scene.p2.y).toBe(before.p2y)
    expect(p1Label.x).toBe(before.l1x)
    expect(p1Label.y).toBe(before.l1y)
    expect(p2Label.x).toBe(before.l2x)
    expect(p2Label.y).toBe(before.l2y)
  })

  it('NX314-B-10: 拡大後に NaN を渡すと基準値へ戻る', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(0.46875, true)
    expectEnlargedMeters(scene)
    scene.applyMeterScales(NaN, true)
    expectBaseMeters(scene)
  })

  it('N317R-B-01: BattleScene 基準時の絶対配置 (中心原点) — p1 (-88, -290.2) / p2 (280.96, -290.2) / time (-87.6053, -317)', () => {
    // VS109-01 の相対 pin が見ていない p2 の y と絶対値をここで担保する
    // (ビュー左上原点の新配置 (312, 34.8) / (680.96, 34.8) /
    // (312.3947, 8) から (-400, -325))。
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const { p1Display, p2Display, timeDisplay } = displays314(scene)
    expect(p1Display.x).toBeCloseTo(-88, 10)
    expect(p1Display.y).toBeCloseTo(-290.2, 10)
    expect(p2Display.x).toBeCloseTo(280.96, 10)
    expect(p2Display.y).toBeCloseTo(-290.2, 10)
    expect(timeDisplay.x).toBeCloseTo(-87.6053, 4)
    expect(timeDisplay.y).toBeCloseTo(-317, 10)
  })

  it('N317R-B-02: BattleScene 拡大時 (applyMeterScales(375/800, true)) の絶対配置 — p1 (-88, -289.16) / p2 (276, -289.16) / time (-90.6856, -317)', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    scene.applyMeterScales(375 / 800, true)
    const { p1Display, p2Display, timeDisplay } = displays314(scene)
    expect(p1Display.x).toBeCloseTo(-88, 10)
    expect(p1Display.y).toBeCloseTo(-289.16, 10)
    expect(p2Display.x).toBeCloseTo(276, 10)
    expect(p2Display.y).toBeCloseTo(-289.16, 10)
    expect(timeDisplay.x).toBeCloseTo(-90.6856, 10)
    expect(timeDisplay.y).toBeCloseTo(-317, 10)
  })
})

describe('BattleScene の Issue #145 お邪魔回転干渉 (VS-GR*)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  async function waitForSpawn(state: GameState, prev: unknown): Promise<void> {
    const deadline = Date.now() + 8000
    while (!(state.fallingBlock !== null && state.fallingBlock !== prev)) {
      if (Date.now() > deadline) {
        throw new Error('waitForSpawn: 次スポーンが来なかった')
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  /** 落下フェーズの横ドミノ @ (0,−2) を持つ state (両盤面で同一局面)。 */
  function dominoState(): GameState {
    const state = freshState()
    state.fallingBlock = {
      value: 2,
      col: 0,
      row: -2,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 1, dRow: 0 },
      ],
    }
    return state
  }

  function zeroAirTimer(pb: PlayerBoard): void {
    ;(pb as unknown as { airPhaseRemainingMs: number }).airPhaseRemainingMs = 0
  }

  it('VS-GR1: p2 が garbageReceived(2) を受けた側だけドミノ回転が棄却され、p1 はキック 0 で成功し pendingGarbage も付かない', () => {
    scene = new BattleScene({})
    const p1State = dominoState()
    const p2State = dominoState()
    scene.initWithStates(p1State, p2State)
    zeroAirTimer(scene.p1)
    zeroAirTimer(scene.p2)

    scene.p2.garbageReceived(2)
    expect(p2State.pendingGarbage).toHaveLength(2)
    // RISK-3: スナップショットは受け取り (同期トリガ) の後に取る。
    const p2Before = JSON.stringify(p2State)
    scene.p2.tryRotate('right')
    expect(JSON.stringify(p2State)).toBe(p2Before)

    scene.p1.tryRotate('right')
    expect(p1State.fallingBlock?.col).toBe(0)
    expect(p1State.fallingBlock?.cells ?? []).toEqual([
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
    ])
    expect('pendingGarbage' in p1State).toBe(false)
  })

  it('VS-GR2: transferGarbage で p2 の state.pendingGarbage が転送数ぶん増え、p1 自身の state には付かない', () => {
    scene = new BattleScene({})
    const p1State = freshState()
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)
    ;(scene.p1 as unknown as { pendingGarbageOut: number }).pendingGarbageOut =
      3

    internals(scene).transferGarbage(scene.p1, scene.p2)

    expect(p2State.pendingGarbage).toHaveLength(3)
    expect((p2State.pendingGarbage ?? []).every(v => v >= 1 && v <= 6)).toBe(
      true
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(3)
    // 送信側の outgoing キューは自分の incoming にはならない。
    expect('pendingGarbage' in p1State).toBe(false)
    expect(scene.p1.getPendingGarbageIn()).toEqual([])
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })

  it('VS-GR3: シングル (GameScene) では複数スポーンを経ても pendingGarbage は現れず、回転は従来通り成功する', async () => {
    const { GameScene } = await import('./GameScene')
    const game = new GameScene(null)
    try {
      const state = freshState()
      state.board[0][0] = 7 // cleared にならないための残 7。
      // 落下フェーズのドミノで回転が従来通り成功することを先に固定する。
      state.fallingBlock = {
        value: 2,
        col: 2,
        row: 3,
        velocity: 0,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 1, dRow: 0 },
        ],
      }
      game.initWithState(state)
      game.board.tryRotate('right')
      expect(state.fallingBlock?.cells ?? []).toEqual([
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
      ])
      expect('pendingGarbage' in state).toBe(false)

      // 3 回スポーンサイクルを回しても pendingGarbage は現れない。
      for (let cycle = 0; cycle < 3; cycle++) {
        state.nextBlocks = [singleCellPiece(1), singleCellPiece(1)]
        const prev = state.fallingBlock
        game.board.tryHardDrop()
        await waitForSpawn(state, prev)
        expect(state.status).toBe('playing')
        expect('pendingGarbage' in state).toBe(false)
        game.update(ticker(16))
        expect('pendingGarbage' in state).toBe(false)
      }
    } finally {
      game.board.destroy()
    }
  })
})

/**
 * リザルト表示用の両盤面凍結 (Issue #150)。
 *
 * 決着 (handleEnd) で勝者・敗者の両盤面が freezeForResult され、
 * リザルトの裏で勝者盤面が動き続けないことを、実発火経路
 * (P2 のトップアウト → onGameOver → handleEnd) 越しに固定する。
 * 凍結の検証は PlayerBoard テストと同流儀: 決着時点の state を
 * ディープコピーで控え、tick / 入力を駆動しても変わらないことを見る。
 */
describe('BattleScene のリザルト凍結 (Issue #150)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  function snapshot(state: GameState): GameState {
    return JSON.parse(JSON.stringify(state)) as GameState
  }

  /** プレイ中・水中の落下ブロックを持つ state (tick で落下が観測できる)。 */
  function playingState(): GameState {
    const state = freshState()
    state.fallingBlock = { value: 1, col: 2, row: 3, velocity: 0 }
    return state
  }

  /** はみ出しが残る着地でトップアウトする state (消去は起きない)。 */
  function topOutState(): GameState {
    const state = freshState()
    for (let r = 0; r < 10; r++) state.board[r][0] = 2
    state.overflowCells = [{ value: 2, col: 0, row: -1 }]
    state.fallingBlock = { value: 1, col: 4, row: 9, velocity: 0 }
    return state
  }

  it('TC-150-20: トップアウト決着で両盤面が凍結され、勝者盤面は tick / 入力でも動かない', async () => {
    const onP1Win = vi.fn()
    const onP2Win = vi.fn()
    scene = new BattleScene({ onP1Win, onP2Win }, null, {
      chainStepDelayMs: 0,
    })
    const p1 = playingState()
    const p2 = topOutState()
    scene.initWithStates(p1, p2)

    // Issue #141 のロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16))
    await waitForCondition(() => onP1Win.mock.calls.length === 1)
    expect(p2.status).toBe('gameover')
    expect(onP2Win).not.toHaveBeenCalled()

    const frozenP1 = snapshot(p1)
    const frozenP2 = snapshot(p2)
    // 勝者は 'playing' のまま凍結される (status は書き換わらない)。
    expect(p1.status).toBe('playing')

    for (let i = 0; i < 10; i++) scene.update(ticker(100))
    scene.p1.tryMove(1)
    scene.p1.tryRotate('left')
    scene.p1.tryHardDrop()
    scene.p1.startFastFall()
    scene.p1.endFastFall()
    scene.p1.togglePause()
    for (let i = 0; i < 10; i++) scene.update(ticker(100))

    expect(scene.p1.getState()).toEqual(frozenP1)
    expect(scene.p2.getState()).toEqual(frozenP2)
    expect(p1.elapsedMs).toBe(frozenP1.elapsedMs)
    expect(onP1Win).toHaveBeenCalledTimes(1)
    expect(onP2Win).not.toHaveBeenCalled()
  })

  it('TC-150-22: 凍結した決着の後に initWithStates で再開すると、元勝者盤面が再び動く', async () => {
    const onP1Win = vi.fn()
    scene = new BattleScene({ onP1Win }, null, { chainStepDelayMs: 0 })
    const p1 = playingState()
    const p2 = topOutState()
    scene.initWithStates(p1, p2)

    // Issue #141 のロックディレイ (500ms) を消化して固定・連鎖開始まで進める。
    for (let i = 0; i < 40; i++) scene.p2.update(ticker(16))
    await waitForCondition(() => onP1Win.mock.calls.length === 1)
    // 凍結の裏付け: tick しても P1 は動かない。
    scene.p1.update(ticker(100))
    expect(p1.fallingBlock?.row).toBe(3)
    expect(p1.elapsedMs ?? 0).toBe(0)

    const next1 = playingState()
    const next2 = playingState()
    scene.initWithStates(next1, next2)

    scene.p1.update(ticker(100))
    expect(next1.elapsedMs).toBe(100)
    expect(next1.fallingBlock!.row).toBeGreaterThan(3)
    scene.p1.tryMove(1)
    expect(next1.fallingBlock!.col).toBe(3)
  })
})

/**
 * 対戦でのピース崩壊 (Issue #143)。
 *
 * ロック → settle → 判定の順序は PlayerBoard 経由で両盤面に共通する。
 * ここでは BattleScene の update 経由で、架かりピースの最終盤面が
 * 単独プレイと一致すること、消去が無ければお邪魔が送られないこと、
 * settle が作った消去のお邪魔がその消去ステップで相手へ届くことを
 * 固定する。
 */
describe('BattleScene のピース崩壊 (Issue #143)', () => {
  let scene: BattleScene | null = null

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

  it('VS143-01 (観点 6a): 架かりドミノの settle は対戦でも単独プレイと同一の最終盤面・スコアになり、P2 は無傷', async () => {
    // 単独プレイの参照結果 (DS143-04 と同じ局面: 4 が落ちて 4+3=7)。
    const refState = freshState()
    for (let r = 6; r < 10; r++) refState.board[r][2] = 6
    refState.board[9][4] = 3
    refState.fallingBlock = {
      value: 6,
      col: 2,
      row: 5.5,
      velocity: 5,
      cells: [
        { value: 6, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const ref = new PlayerBoard({}, null, {
      rng: () => 0,
      chainStepDelayMs: 0,
    })
    ref.initWithState(refState)
    // Issue #141 のロックディレイ (500ms) を消化してロックさせる。
    for (let i = 0; i < 100 && refState.fallingBlock !== null; i++) {
      ref.update(ticker(16))
    }
    await waitForCondition(() => refState.fallingBlock !== null)
    ref.destroy()

    // 対戦: 同一局面を P1 に置き、BattleScene.update 経由で進める。
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    for (let r = 6; r < 10; r++) p1State.board[r][2] = 6
    p1State.board[9][4] = 3
    p1State.fallingBlock = {
      value: 6,
      col: 2,
      row: 5.5,
      velocity: 5,
      cells: [
        { value: 6, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    // Issue #141 のロックディレイ (500ms) を消化してロックさせる
    // (P2 のピースは空中フェーズ 2000ms の途中であり盤面は無傷)。
    for (let i = 0; i < 100 && p1State.fallingBlock !== null; i++) {
      scene.update(ticker(16))
    }
    await waitForCondition(() => p1State.fallingBlock !== null)

    expect(p1State.board).toEqual(refState.board)
    expect(p1State.score).toBe(refState.score)
    expect(p1State.score).toBe(80)
    expect(p1State.chainCount).toBe(1)
    // P2 は無傷。この手の合計 80 点はしきい値 200 未満でお邪魔も届かない。
    expect(p2State.board.flat().every(c => c === null)).toBe(true)
    expect(p2State.score).toBe(0)
    expect(p2State.status).toBe('playing')
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
  })

  it('VS143-02 (観点 6a): 消去のない架かりピースでは P2 へお邪魔が送られず、P2 盤面は空のまま', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1State = freshState()
    for (let r = 5; r < 10; r++) p1State.board[r][2] = 6
    p1State.board[9][3] = 6
    // 横ドミノ (3, 4): 3 は (4,2) に接地し、4 は (8,3) へ落ちる。消去なし。
    p1State.fallingBlock = {
      value: 3,
      col: 2,
      row: 4.9,
      velocity: 5,
      cells: [
        { value: 3, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    // Issue #141 のロックディレイ (500ms) を消化してロックさせる。
    for (let i = 0; i < 100 && p1State.fallingBlock !== null; i++) {
      scene.update(ticker(16))
    }
    await waitForCondition(() => p1State.fallingBlock !== null)

    expect(p1State.board[4][2]).toBe(3)
    expect(p1State.board[8][3]).toBe(4)
    expect(p1State.score).toBe(0)
    expect(p1State.chainCount).toBe(0)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(p2State.board.flat().every(c => c === null)).toBe(true)
    expect(p2State.status).toBe('playing')
  })

  it('VS143-03 (観点 6b): settle が作った消去のお邪魔は、連鎖中は届かず、手の完了時にまとめて 1 個届く (Issue #166 改定)', async () => {
    scene = new BattleScene({}, null, { chainStepDelayMs: 100 })
    const p1State = freshState()
    for (let r = 5; r < 10; r++) p1State.board[r][2] = 6
    p1State.board[8][3] = 7
    p1State.board[9][3] = 7
    // 横ドミノ (7, 7): (4,2) の 7 は接地し、(4,3) の 7 は浮いて
    // ロックされ、settle で (7,3) へ落ちて col3 の縦 7,7,7 を作る。
    // 777 = 600 点 → ラダー 1 個。旧ルール (消去ステップで即時転送) は
    // 廃止され、手の完了時に初めて届く。
    p1State.fallingBlock = {
      value: 7,
      col: 2,
      row: 4.9,
      velocity: 5,
      cells: [
        { value: 7, dCol: 0, dRow: 0 },
        { value: 7, dCol: 1, dRow: 0 },
      ],
    }
    const p2State = freshState()
    scene.initWithStates(p1State, p2State)

    // P1 着地 → Issue #141 のロックディレイ (500ms) を消化して
    // ロック → settle → 連鎖開始。
    for (let i = 0; i < 100 && p1State.fallingBlock !== null; i++) {
      scene.p1.update(ticker(16))
    }
    // settle (落下距離 3 × 100ms) の途中では消去がまだ起きていない
    // ため、お邪魔は届いていない (公称完了は約 400ms 先)。
    await wait(150)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    expect(p1State.fallingBlock).toBeNull() // シーケンス継続中。

    // 消去ステップが終わっても (スコアが付いても) まだ届かない:
    // 転送は手の完了時 (onMoveComplete) に 1 回だけ行われる。
    await waitForCondition(() => p1State.score === 600)
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(0)
    // P2 の盤面へはまだ落ちていない (P2 のターン境界は来ていない)。
    expect(p2State.board.flat().every(c => c === null)).toBe(true)

    // 手の完了 (次スポーン) と同時に 1 個が相手の保留キューへ届く。
    await waitForCondition(
      () =>
        p1State.fallingBlock !== null &&
        scene!.p2.getPendingGarbageIn().length === 1
    )
    expect(scene.p2.getPendingGarbageIn()).toHaveLength(1)
    expect(p1State.score).toBe(600) // Issue #166: 777 の基本点。
    expect(p1State.chainCount).toBe(1)
    // 送信側 pending は排出済みで滞留しない。
    expect(scene.p1.consumePendingGarbage()).toBe(0)
  })
})

/**
 * BattleScene の回転配線追加ケース (Issue #142)。
 *
 * VS-R1b の鏡像 (CCW ひねり) と、2 本指ドラッグ (Issue #142) が実
 * TouchManager 経由で P1 のピースだけを回し、P2 が完全不変であることを
 * 固定する。
 */
describe('BattleScene の回転配線追加 (Issue #142)', () => {
  let scene: BattleScene | null = null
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
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function setupStates(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = {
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
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new BattleScene({})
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
    unsub = scene.attachInputs(new KeyboardManager(), touch)
    return { p1State, p2State }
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

  function offsetPairs(state: GameState): string[] {
    return (state.fallingBlock?.cells ?? []).map(c => `${c.dCol},${c.dRow}`)
  }

  it('VS-R2: 実 TouchManager の -50° ひねりで P1 のピースが CCW 写像になり、P2 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)

    firePointer('pointerdown', 1, 100, 300)
    firePointer('pointerdown', 2, 200, 300)
    for (const deg of [-10, -20, -30, -40, -50]) {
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

    // piece.ts rotateCells の CCW 写像: (dCol,dRow) → (dRow,-dCol)。
    expect(offsetPairs(p1State)).toEqual(['0,0', '1,0', '1,-1'])
    expect(p1State.fallingBlock?.col).toBe(2)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('TD-15: 実 TouchManager の右方向 2 本指ドラッグで P1 のピースが CW 回転し、P2 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)

    // pair (100,300)-(200,300) を組ベクトル一定のまま右へ合計 60px
    // (重心の累積が 50 を超えた時点で rotateRight が 1 回発火する)。
    firePointer('pointerdown', 1, 100, 300)
    firePointer('pointerdown', 2, 200, 300)
    let p1x = 100
    let p2x = 200
    for (let i = 0; i < 6; i++) {
      p1x += 10
      p2x += 10
      firePointer('pointermove', 1, p1x, 300)
      firePointer('pointermove', 2, p2x, 300)
    }
    firePointer('pointerup', 2, p2x, 300)
    firePointer('pointerup', 1, p1x, 300)

    expect(offsetPairs(p1State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(p1State.fallingBlock?.col).toBe(2)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})

/**
 * BattleScene の領域分割配線 (Issue #142、VS-P 系)。
 *
 * 実 TouchManager にテリトリー数 2 (左 = P1、右 = P2、Issue #144 の
 * 統合モデル) を設定し、scene.attachInputs 経由で
 * 領域ごとに正しい盤面へだけコマンドが届くことを固定する。
 * 両盤面とも VS-R1b と同じ L ピースを持たせ、回転の CW 写像
 * [(0,0), (-1,0), (-1,1)] をどちらの盤面でも観測できるようにする。
 */
describe('BattleScene の領域分割配線 (Issue #142)', () => {
  let scene: BattleScene | null = null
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
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function lPiece(col: number): GameState['fallingBlock'] {
    return {
      value: 2,
      col,
      row: 3.5,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
  }

  function setupStates(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = lPiece(2)
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = lPiece(2)
    scene = new BattleScene({})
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
    // 統合モデル (Issue #144/#142): テリトリー数 2 で provider を登録
    // する。provider が null を返すため分類は画面半分ルールに落ちるが、
    // テリトリー分割 (左 = P1 / 右 = P2) は有効なままになる。
    touch.setTapSplitProvider(() => null, 2)
    unsub = scene.attachInputs(new KeyboardManager(), touch)
    return { p1State, p2State }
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

  function offsetPairs(state: GameState): string[] {
    return (state.fallingBlock?.cells ?? []).map(c => `${c.dCol},${c.dRow}`)
  }

  /** (cx, cy) 中心・半径 100 の弧上で pointer を deg まで小刻みに回す。 */
  function twistTo(
    pointerId: number,
    cx: number,
    cy: number,
    degs: number[]
  ): void {
    for (const deg of degs) {
      const rad = (deg * Math.PI) / 180
      firePointer(
        'pointermove',
        pointerId,
        cx + 100 * Math.cos(rad),
        cy + 100 * Math.sin(rad)
      )
    }
  }

  it('VS-P1: 右半分だけのひねりで P2 のピースが CW 回転し、P1 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)

    firePointer('pointerdown', 1, 250, 300)
    firePointer('pointerdown', 2, 350, 300)
    twistTo(2, 250, 300, [10, 20, 30, 40, 50])
    firePointer('pointerup', 2, 250, 300)
    firePointer('pointerup', 1, 250, 300)

    expect(offsetPairs(p2State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(p2State.fallingBlock?.col).toBe(2)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('VS-P2: 左半分だけのひねりで P1 のピースが CW 回転し、P2 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)

    firePointer('pointerdown', 1, 50, 300)
    firePointer('pointerdown', 2, 150, 300)
    twistTo(2, 50, 300, [10, 20, 30, 40, 50])
    firePointer('pointerup', 2, 50, 300)
    firePointer('pointerup', 1, 50, 300)

    expect(offsetPairs(p1State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(p1State.fallingBlock?.col).toBe(2)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS-P3: 左右同時タップで P1 は左へ、P2 は右へ動き、互いの盤面に影響しない', () => {
    const { p1State, p2State } = setupStates()
    // provider 未設定 → 画面半分ルール: 左タップ = left、右タップ = right。
    firePointer('pointerdown', 1, 50, 100)
    firePointer('pointerdown', 2, 300, 100)
    firePointer('pointerup', 1, 50, 100)
    firePointer('pointerup', 2, 300, 100)

    expect(p1State.fallingBlock?.col).toBe(1)
    expect(p2State.fallingBlock?.col).toBe(3)
  })

  it('VS-P4: 半分ずつに分かれたポインタのひねり試行では、どちらの盤面のピースも回転しない', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)

    // pointer1 (左半分) を中心に pointer2 (右半分) が +50° の弧を描く。
    // 領域を跨いで組になれば回転が出るはずの動き。
    firePointer('pointerdown', 1, 50, 300)
    firePointer('pointerdown', 2, 250, 300)
    for (const deg of [10, 20, 30, 40, 50]) {
      const rad = (deg * Math.PI) / 180
      firePointer(
        'pointermove',
        2,
        50 + 200 * Math.cos(rad),
        300 + 200 * Math.sin(rad)
      )
    }

    expect(offsetPairs(p1State)).toEqual(['0,0', '0,1', '1,1'])
    expect(offsetPairs(p2State)).toEqual(['0,0', '0,1', '1,1'])
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('VS-P5: 右半分だけの右方向 2 本指ドラッグで P2 のピースが CW 回転し、P1 の state は完全不変', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)

    firePointer('pointerdown', 1, 230, 300)
    firePointer('pointerdown', 2, 320, 300)
    let p1x = 230
    let p2x = 320
    for (let i = 0; i < 6; i++) {
      p1x += 10
      p2x += 10
      firePointer('pointermove', 1, p1x, 300)
      firePointer('pointermove', 2, p2x, 300)
    }
    firePointer('pointerup', 2, p2x, 300)
    firePointer('pointerup', 1, p1x, 300)

    expect(offsetPairs(p2State)).toEqual(['0,0', '-1,0', '-1,1'])
    expect(p2State.fallingBlock?.col).toBe(2)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('VS-P6: P2 の長押しが実際に有効な状態で unsubscribe すると、P2 の endFastFall が呼ばれる', () => {
    vi.useFakeTimers()
    const { p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    // 右半分の長押し位置 (300,300) が 'drop' ゾーンになる P2 用 provider
    // (統合モデル: areas[1] に P2 のストリップを持たせ、テリトリー数 2)。
    touch!.setTapSplitProvider(
      () => ({
        areas: [
          { rect: null, centerPx: null },
          {
            rect: { startPx: 280, endPx: 320, topPx: 200, bottomPx: 248 },
            centerPx: 300,
          },
        ],
      }),
      2
    )
    const p2Start = vi.spyOn(scene!.p2, 'startFastFall')
    const p2End = vi.spyOn(scene!.p2, 'endFastFall')

    firePointer('pointerdown', 1, 300, 300)
    vi.advanceTimersByTime(100)
    expect(p2Start).toHaveBeenCalledTimes(1)
    expect(p2End).not.toHaveBeenCalled()

    const release = unsub!
    unsub = null
    release()
    // 長押し中だった P2 には、購読解除の後始末で endFastFall が届く。
    expect(p2End).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })
})

/**
 * BattleScene の着水ゲート (Issue #174、テスト設計パスの不足分)。
 *
 * 対戦ではキーボードは P1 にだけ届き、P2 はタッチのみが操作経路に
 * なる。その非対称な 2 経路それぞれで、空中フェーズ中の ↓ が破棄
 * され相手盤面へ漏れないこと、着水後の再押下で初めて効くことを
 * 固定する。
 */
describe('BattleScene の着水ゲート (Issue #174)', () => {
  let scene: BattleScene | null = null
  let keyboard: KeyboardManager | null = null
  let touch: TouchManager | null = null
  let unsub: (() => void) | null = null

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    touch = null
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
    vi.restoreAllMocks()
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  /** TouchManager の private dispatch を直接叩いてコマンドを配線へ流す。 */
  function dispatchTouch(cmd: TouchCommand, areaIndex: number): void {
    ;(
      touch as unknown as {
        dispatch(c: TouchCommand, a: number): void
      }
    ).dispatch(cmd, areaIndex)
  }

  interface BoardGate {
    fastFallHeld: boolean
    fastFallHeldBlock: unknown
  }
  function gate(board: PlayerBoard): BoardGate {
    return board as unknown as BoardGate
  }

  /** 両者ともホバー中 (空中フェーズ) の局面を作る。 */
  function setupHovering(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: SPAWN_ROW, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: SPAWN_ROW, velocity: 0 }
    scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  it('N174-01: P2 の空中タッチ dropStart は破棄され P1 は不変、着水後の dropStart 保持で初めて効く (Issue #363)', () => {
    const { p1State, p2State } = setupHovering()
    const p1Before = JSON.stringify(p1State)
    keyboard = new KeyboardManager()
    touch = new TouchManager()
    unsub = scene!.attachInputs(keyboard, touch)
    const p2Block = p2State.fallingBlock!

    // P2 テリトリーの下ゾーン長押し開始相当: ゲートで破棄され、
    // 保持状態も立たない (Issue #363 でタッチ単発 'drop' は撤去された
    // ため、前半は dropStart の破棄のみで固定する)。
    dispatchTouch('dropStart', 1)
    expect(p2Block.velocity).toBe(0)
    expect(p2Block.row).toBe(SPAWN_ROW)
    expect(gate(scene!.p2).fastFallHeld).toBe(false)

    // P1 は完全不変。
    expect(JSON.stringify(p1State)).toBe(p1Before)

    // P2 を着水まで進める (空中満了 → 自由落下 → 着水)。破棄された
    // 押下が持ち越されていないため、着水しても held は立たない。
    scene!.p2.update(ticker(AIR_PHASE_MS))
    for (let i = 0; i < 100 && p2Block.row < -0.5; i++) {
      scene!.p2.update(ticker(16))
    }
    expect(p2Block.row).toBeGreaterThanOrEqual(-0.5)
    expect(gate(scene!.p2).fastFallHeld).toBe(false)
    expect(p2Block.velocity).toBeLessThan(FAST_FALL_VELOCITY)

    // 着水後の改めての dropStart で初めて P2 に held が立つ。即時
    // ブーストは無いため velocity は不変で、次の update で速度下限が
    // 効き、dropEnd で解除される (保持中のみ加速)。
    const velocityBefore = p2Block.velocity
    dispatchTouch('dropStart', 1)
    expect(gate(scene!.p2).fastFallHeld).toBe(true)
    expect(gate(scene!.p2).fastFallHeldBlock).toBe(p2Block)
    expect(p2Block.velocity).toBe(velocityBefore)
    scene!.p2.update(ticker(16))
    expect(p2Block.velocity).toBeGreaterThan(10)
    expect(p2Block.velocity).toBeLessThan(FAST_FALL_VELOCITY)
    dispatchTouch('dropEnd', 1)
    expect(gate(scene!.p2).fastFallHeld).toBe(false)

    // それでも P1 は完全不変のまま。
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('N174-02: 空中キーボード dropStart は P1 (s) / P2 (ArrowDown) とも gate で破棄され、相手は完全不変 (Issue #363)', () => {
    const { p1State, p2State } = setupHovering()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null)

    // P1 のバトル drop キー s: dropStart として届くが空中フェーズの
    // ゲートで破棄される (Issue #174 の性質を Issue #49 のバトル
    // チャンネル経由で確認する)。
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 's',
        bubbles: true,
        cancelable: true,
      })
    )

    // P1 はホバーのまま (held は立たない)、P2 は完全不変。
    expect(p1State.fallingBlock!.velocity).toBe(0)
    expect(p1State.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(gate(scene!.p1).fastFallHeld).toBe(false)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)

    // P2 のバトル drop キー ArrowDown: こちらも dropStart として
    // 届くが空中フェーズのゲートで破棄され、P1 は完全不変のまま。
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      })
    )

    expect(p2State.fallingBlock!.velocity).toBe(0)
    expect(p2State.fallingBlock!.row).toBe(SPAWN_ROW)
    expect(gate(scene!.p2).fastFallHeld).toBe(false)
    expect(JSON.stringify(p2State)).toBe(p2Before)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })
})

describe('BattleScene の手数表示 (Issue #176)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  function ticker(deltaMS: number): Ticker {
    return { deltaMS } as unknown as Ticker
  }

  interface NixieInternals {
    p1Display: NixieScoreDisplay
    p2Display: NixieScoreDisplay
    timeDisplay: NixieScoreDisplay
  }
  function displays(s: BattleScene): NixieInternals {
    return s as unknown as NixieInternals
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
    state.fallingBlock!.row = 8.99
  }

  it('M176-VS-01: 初期表示は両者 000 で、共有の時間表示は手数を持たない', () => {
    scene = new BattleScene({})
    scene.initWithStates(freshState(), freshState())
    const { p1Display, p2Display, timeDisplay } = displays(scene)
    expect(p1Display.getMovesString()).toBe('000')
    expect(p2Display.getMovesString()).toBe('000')
    const timeInternals = timeDisplay as unknown as {
      layout: { movesRow: unknown }
      fallbackMoves: unknown
    }
    expect(timeInternals.layout.movesRow).toBeNull()
    expect(timeInternals.fallbackMoves).toBeNull()
  })

  it('M176-VS-02: P1 のハードドロップは update なしで P1 表示だけに即時反映され、P2 は不変 (独立性)', async () => {
    scene = new BattleScene({})
    const p1State = landingState()
    const p2State = landingState()
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)

    scene.p1.tryHardDrop()
    // scene.update を挟まず同期で観測する。
    expect(p1Display.getMovesString()).toBe('001')
    expect(scene.p1.getMovesUsed()).toBe(1)
    expect(p1State.moves).toBe(1)
    expect(p2Display.getMovesString()).toBe('000')
    expect(scene.p2.getMovesUsed()).toBe(0)
    expect(p2State.moves ?? 0).toBe(0)
  })

  it('M176-VS-03: 交代にロックしても手数は各プレイヤー独立に数える (P2×2, P1×1)', async () => {
    scene = new BattleScene({})
    const p1State = landingState()
    const p2State = landingState()
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)

    let prev = p2State.fallingBlock
    scene.p2.tryHardDrop()
    await waitSpawn(p2State, prev)
    prev = p2State.fallingBlock
    scene.p2.tryHardDrop()
    await waitSpawn(p2State, prev)

    prev = p1State.fallingBlock
    scene.p1.tryHardDrop()

    expect(p1Display.getMovesString()).toBe('001')
    expect(p2Display.getMovesString()).toBe('002')
    expect(scene.p1.getMovesUsed()).toBe(1)
    expect(scene.p2.getMovesUsed()).toBe(2)
    expect(p1State.moves).toBe(1)
    expect(p2State.moves).toBe(2)
  })

  it('M176-VS-04: 対戦問題の上限は両者に 現在/上限 で出て、ロックは自プレイヤーだけ進む', async () => {
    scene = new BattleScene({})
    const p1State = landingState()
    const p2State = landingState()
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)

    scene.setProblemGoal({
      type: 'scoreWithinMoves',
      targetScore: 99999,
      maxMoves: 10,
    })
    scene.update(ticker(16))
    expect(p1Display.getMovesString()).toBe('00/10')
    expect(p2Display.getMovesString()).toBe('00/10')

    scene.p1.tryHardDrop()
    expect(p1Display.getMovesString()).toBe('01/10')
    expect(p2Display.getMovesString()).toBe('00/10')

    // 上限の無い目標では両者 plain に戻る (新規局面で固定)。
    scene.initWithStates(landingState(), landingState())
    scene.setProblemGoal({ type: 'make777' })
    scene.update(ticker(16))
    expect(p1Display.getMovesString()).toBe('000')
    expect(p2Display.getMovesString()).toBe('000')
  })

  it('M176-VS-05: 再初期化で両者の手数表示とカウンタが 0 に戻る', async () => {
    scene = new BattleScene({})
    const p1State = landingState()
    const p2State = landingState()
    scene.initWithStates(p1State, p2State)
    scene.p1.tryHardDrop()
    scene.p2.tryHardDrop()
    const { p1Display, p2Display } = displays(scene)
    expect(p1Display.getMovesString()).toBe('001')
    expect(p2Display.getMovesString()).toBe('001')

    scene.initWithStates(freshState(), freshState())
    expect(p1Display.getMovesString()).toBe('000')
    expect(p2Display.getMovesString()).toBe('000')
    expect(scene.p1.getMovesUsed()).toBe(0)
    expect(scene.p2.getMovesUsed()).toBe(0)
  })

  it('M176-VS-06: 復元した対戦 state の手数はそのまま表示・カウンタになる (シングルと同じ規則)', () => {
    scene = new BattleScene({})
    const p1State = landingState()
    p1State.moves = 42
    const p2State = landingState()
    p2State.moves = 7
    scene.initWithStates(p1State, p2State)
    const { p1Display, p2Display } = displays(scene)
    expect(p1Display.getMovesString()).toBe('042')
    expect(p2Display.getMovesString()).toBe('007')
    expect(scene.p1.getMovesUsed()).toBe(42)
    expect(scene.p2.getMovesUsed()).toBe(7)
  })
})

/**
 * BattleScene の 2 人キーボード配線 (Issue #49)。
 *
 * 実 KeyboardManager + window keydown 経由で、バトル専用チャンネルの
 * P1 (WASD + QE) / P2 (矢印 + ',' / '.') が各盤面へだけ届くこと、共有
 * ストリームの盤面操作 (矢印 / z / x / 数字 / テンキー) が対戦では両盤面
 * とも駆動しないこと、共有の togglePause / restart / cancel はバトル
 * チャンネル登録後も生きること、unsubscribe で両チャンネルとも止まる
 * ことを固定する。
 */
describe('BattleScene の 2 人キーボード配線 (Issue #49)', () => {
  let scene: BattleScene | null = null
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

  function fire(key: string, code = ''): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code,
        bubbles: true,
        cancelable: true,
      })
    )
  }

  function attach(onExitToTitle?: () => void): void {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene!.attachInputs(keyboard, null, onExitToTitle)
  }

  /** 両ピースとも水中落下中の定型局面 (VS-HD の setupStates と同じ)。 */
  function setupStates(): { p1State: GameState; p2State: GameState } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = { value: 1, col: 2, row: 3.5, velocity: 0 }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = { value: 4, col: 1, row: 2.5, velocity: 1 }
    scene = new BattleScene({})
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  /** 回転が観測できるよう両盤面とも横ドミノを持たせた局面。 */
  function setupRotationStates(): {
    p1State: GameState
    p2State: GameState
  } {
    const p1State = freshState()
    p1State.board[0][0] = 7
    p1State.fallingBlock = {
      value: 2,
      col: 2,
      row: 3.5,
      velocity: 0,
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 2, dCol: 1, dRow: 0 },
      ],
    }
    const p2State = freshState()
    p2State.board[0][0] = 7
    p2State.fallingBlock = {
      value: 4,
      col: 1,
      row: 3.5,
      velocity: 0,
      cells: [
        { value: 4, dCol: 0, dRow: 0 },
        { value: 4, dCol: 1, dRow: 0 },
      ],
    }
    scene = new BattleScene({})
    scene.initWithStates(p1State, p2State)
    return { p1State, p2State }
  }

  function offsetSet(state: GameState): string[] {
    return (state.fallingBlock?.cells ?? [])
      .map(c => `${c.dCol},${c.dRow}`)
      .sort()
  }

  it('KB49-BS-01: a は P1 だけを左へ動かす', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    attach()
    fire('a')
    expect(p1State.fallingBlock!.col).toBe(1)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-02: d は P1 だけを右へ動かす', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    attach()
    fire('d')
    expect(p1State.fallingBlock!.col).toBe(3)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-03: s は P1 だけに長押し加速をかける (keydown 直後は不変、update で FAST_FALL 付近、keyup で通常減衰へ, Issue #363)', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    attach()
    fire('s')
    // keydown 直後は即時ブーストが無く velocity は不変 (held のみ立つ)。
    expect(p1State.fallingBlock!.velocity).toBe(0)
    expect(
      (scene!.p1 as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(true)
    // update 1 回で深水の下限パターン (11.8848) になる。
    scene!.p1.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p1State.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    // keyup で dropEnd が届き、以後は通常減衰に戻る。
    window.dispatchEvent(
      new KeyboardEvent('keyup', { key: 's', bubbles: true, cancelable: true })
    )
    expect(
      (scene!.p1 as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(false)
    scene!.p1.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p1State.fallingBlock!.velocity).toBeCloseTo(11.7725, 3)
    expect(p1State.fallingBlock!.velocity).toBeLessThan(11.8848)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-04: w は P1 だけをハードドロップする', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    attach()
    fire('w')
    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-05: q / e は P1 だけを回転させ、逆回転で元に戻る', () => {
    const { p1State, p2State } = setupRotationStates()
    const p2Before = JSON.stringify(p2State)
    const initial = offsetSet(p1State)
    attach()
    fire('q')
    expect(offsetSet(p1State)).not.toEqual(initial)
    fire('e')
    expect(offsetSet(p1State)).toEqual(initial)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-06: 大文字 A D S W は小文字と同じく P1 を動かす', () => {
    const { p1State, p2State } = setupStates()
    const p2Before = JSON.stringify(p2State)
    attach()
    fire('A')
    expect(p1State.fallingBlock!.col).toBe(1)
    fire('D')
    expect(p1State.fallingBlock!.col).toBe(2)
    fire('S')
    // S も dropStart: keydown 直後は velocity 不変で held のみ立ち、
    // update 1 回で FAST_FALL 付近 (11.8848) になる (KB49-BS-03 と同内容)。
    expect(p1State.fallingBlock!.velocity).toBe(0)
    scene!.p1.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p1State.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    fire('W')
    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-06b: 大文字 Q は小文字と同じく P1 を回転させる', () => {
    const { p1State, p2State } = setupRotationStates()
    const p2Before = JSON.stringify(p2State)
    const initial = offsetSet(p1State)
    attach()
    fire('Q')
    expect(offsetSet(p1State)).not.toEqual(initial)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-07: ArrowLeft は P2 だけを左へ動かす', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    attach()
    fire('ArrowLeft')
    expect(p2State.fallingBlock!.col).toBe(0)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('KB49-BS-08: ArrowRight は P2 だけを右へ動かす', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    attach()
    fire('ArrowRight')
    expect(p2State.fallingBlock!.col).toBe(2)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('KB49-BS-09: ArrowDown は P2 だけに長押し加速をかける (KB49-BS-03 の P2 版, Issue #363)', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    attach()
    fire('ArrowDown')
    // keydown 直後は即時ブーストが無く velocity は不変 (held のみ立つ)。
    expect(p2State.fallingBlock!.velocity).toBe(1)
    expect(
      (scene!.p2 as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(true)
    // update 1 回で深水の下限パターン (11.8848) になる。
    scene!.p2.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p2State.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    // keyup で解除され、以後は通常減衰に戻る。
    window.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: 'ArrowDown',
        bubbles: true,
        cancelable: true,
      })
    )
    expect(
      (scene!.p2 as unknown as { fastFallHeld: boolean }).fastFallHeld
    ).toBe(false)
    scene!.p2.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p2State.fallingBlock!.velocity).toBeLessThan(11.8848)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('KB49-BS-13: P1 が s を保持中に P2 が ArrowDown を押して離しても、P1 の held は続く (Issue #363)', () => {
    const { p1State, p2State } = setupStates()
    attach()
    const heldOf = (board: PlayerBoard): boolean =>
      (board as unknown as { fastFallHeld: boolean }).fastFallHeld
    const keyUp = (key: string): void => {
      window.dispatchEvent(
        new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true })
      )
    }

    fire('s')
    expect(heldOf(scene!.p1)).toBe(true)
    expect(heldOf(scene!.p2)).toBe(false)

    // P2 が押して離しても、P1 の保持は影響を受けない。
    fire('ArrowDown')
    expect(heldOf(scene!.p2)).toBe(true)
    keyUp('ArrowDown')
    expect(heldOf(scene!.p2)).toBe(false)
    expect(heldOf(scene!.p1)).toBe(true)

    // P1 は保持中のまま加速が続く。
    scene!.p1.update({ deltaMS: 16 } as unknown as Ticker)
    expect(p1State.fallingBlock!.velocity).toBeCloseTo(11.8848, 4)
    expect(p2State.fallingBlock!.velocity).toBe(1)

    keyUp('s')
    expect(heldOf(scene!.p1)).toBe(false)
  })

  it('KB49-BS-10: ArrowUp は P2 だけをハードドロップする', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    attach()
    fire('ArrowUp')
    expect(p2State.board[9][1]).toBe(4)
    expect(p2State.fallingBlock).toBeNull()
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it("KB49-BS-11: ',' / '.' は P2 だけを回転させ、逆回転で元に戻る", () => {
    const { p1State, p2State } = setupRotationStates()
    const p1Before = JSON.stringify(p1State)
    const initial = offsetSet(p2State)
    attach()
    fire(',')
    expect(offsetSet(p2State)).not.toEqual(initial)
    fire('.')
    expect(offsetSet(p2State)).toEqual(initial)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it("KB49-BS-12: '<' (Shift+',') も P2 を回転させる", () => {
    const { p1State, p2State } = setupRotationStates()
    const p1Before = JSON.stringify(p1State)
    const initial = offsetSet(p2State)
    attach()
    fire('<')
    expect(offsetSet(p2State)).not.toEqual(initial)
    // 逆回転で戻ることで、実際に rotateLeft が届いたことを裏付ける。
    fire('.')
    expect(offsetSet(p2State)).toEqual(initial)
    expect(JSON.stringify(p1State)).toBe(p1Before)
  })

  it('KB49-BS-13: 両プレイヤーのキーを間隔なく押しても効果は混線しない', () => {
    const { p1State, p2State } = setupRotationStates()
    const initialP1 = offsetSet(p1State)
    const initialP2 = offsetSet(p2State)
    attach()
    fire('a')
    fire('ArrowRight')
    fire('q')
    fire('.')
    // P1 は自分の -1 列移動と自分の回転だけ、P2 は +1 列移動と自分の
    // 回転だけを受けている。
    expect(p1State.fallingBlock!.col).toBe(1)
    expect(p2State.fallingBlock!.col).toBe(2)
    expect(offsetSet(p1State)).not.toEqual(initialP1)
    expect(offsetSet(p2State)).not.toEqual(initialP2)
    // 各盤面とも逆回転で自分の初期形へ戻る (回転はちょうど 1 回分)。
    fire('e')
    fire(',')
    expect(offsetSet(p1State)).toEqual(initialP1)
    expect(offsetSet(p2State)).toEqual(initialP2)
    expect(p1State.fallingBlock!.col).toBe(1)
    expect(p2State.fallingBlock!.col).toBe(2)
  })

  it('KB49-BS-14: w と ArrowUp を続けて押すと両盤面が自分のピースを固定する', () => {
    const { p1State, p2State } = setupStates()
    attach()
    fire('w')
    fire('ArrowUp')
    expect(p1State.board[9][2]).toBe(1)
    expect(p1State.fallingBlock).toBeNull()
    expect(p2State.board[9][1]).toBe(4)
    expect(p2State.fallingBlock).toBeNull()
  })

  it('KB49-BS-15: 共有の回転キー z / x は対戦では両盤面とも駆動しない', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    attach()
    for (const key of ['z', 'x', 'Z', 'X']) fire(key)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-16: 数字キーの空間マッピング / select4 は対戦では両盤面とも駆動しない', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    attach()
    for (const key of ['7', '6', '9', '8', '4']) fire(key)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-17: テンキーは対戦ではどちらの盤面も駆動しない', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    attach()
    for (let n = 1; n <= 9; n++) fire(String(n), `Numpad${n}`)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-18: select1 / 2 / 3 は対戦中も無意味なまま (両盤面不変)', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    attach()
    for (const key of ['1', '2', '3']) fire(key)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-BS-19: p はバトルチャンネル登録後も両盤面をポーズ / 再開する', () => {
    const { p1State, p2State } = setupStates()
    attach()
    fire('p')
    expect(p1State.status).toBe('paused')
    expect(p2State.status).toBe('paused')
    fire('p')
    expect(p1State.status).toBe('playing')
    expect(p2State.status).toBe('playing')
  })

  it('KB49-BS-20: r はバトルチャンネル登録後も両盤面を供給源の state でリスタートする', () => {
    const { p1State, p2State } = setupStates()
    // 進行済みの局面に汚す (VS87-01 と同じ流儀)。
    p1State.board[9][0] = 3
    p1State.score = 1230
    p2State.score = 450
    const nextP1 = freshState()
    const nextP2 = freshState()
    const build = vi.fn(() => ({ p1State: nextP1, p2State: nextP2 }))
    scene!.setRestartSource({ build })
    attach()

    fire('r')

    expect(build).toHaveBeenCalledTimes(1)
    expect(scene!.p1.getState()).toBe(nextP1)
    expect(scene!.p2.getState()).toBe(nextP2)
    expect(nextP1.score).toBe(0)
    expect(nextP2.score).toBe(0)
    expect(nextP1.board.flat().every(c => c === null)).toBe(true)
    expect(nextP2.board.flat().every(c => c === null)).toBe(true)
    expect(nextP1.fallingBlock).not.toBeNull()
    expect(nextP2.fallingBlock).not.toBeNull()
  })

  it('KB49-BS-21: Escape は onExitToTitle を 1 回だけ呼び、両盤面は不変', () => {
    const { p1State, p2State } = setupStates()
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    const onExitToTitle = vi.fn()
    attach(onExitToTitle)
    fire('Escape')
    expect(onExitToTitle).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-UN-01: unsubscribe 後はバトルキーが両盤面とも死ぬ', () => {
    const { p1State, p2State } = setupStates()
    attach()
    expect(keyboard!.battleHandlerCount).toBe(1)
    // 購読が生きているうちは P1 が動く (チャンネル生存の確認)。
    fire('a')
    expect(p1State.fallingBlock!.col).toBe(1)
    unsub!()
    unsub = null
    expect(keyboard!.battleHandlerCount).toBe(0)
    const p1Before = JSON.stringify(p1State)
    const p2Before = JSON.stringify(p2State)
    for (const key of [
      'a',
      'd',
      'w',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      ',',
      '.',
    ])
      fire(key)
    expect(JSON.stringify(p1State)).toBe(p1Before)
    expect(JSON.stringify(p2State)).toBe(p2Before)
  })

  it('KB49-UN-02: unsubscribe 後は共有の p / r も止まる (単一の解除関数で両チャンネルとも teardown)', () => {
    const { p1State, p2State } = setupStates()
    const build = vi.fn(() => ({
      p1State: freshState(),
      p2State: freshState(),
    }))
    scene!.setRestartSource({ build })
    attach()
    unsub!()
    unsub = null
    fire('p')
    fire('r')
    expect(p1State.status).toBe('playing')
    expect(p2State.status).toBe('playing')
    expect(build).not.toHaveBeenCalled()
    expect(scene!.p1.getState()).toBe(p1State)
    expect(scene!.p2.getState()).toBe(p2State)
  })

  it('KB49-UN-03: unsubscribe を 2 回呼んでも例外にならない', () => {
    setupStates()
    attach()
    const u = unsub!
    unsub = null
    expect(() => {
      u()
      u()
    }).not.toThrow()
  })
})
