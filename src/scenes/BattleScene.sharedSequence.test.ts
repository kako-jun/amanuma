/**
 * 対戦の公平性 (Issue #147): 共有配布列のシーン側テスト。
 *
 * 対象観点はテスト設計 TD147-01 / 03〜15 / 19。生の rng 値レベルの
 * 固定 (mulberry32 の決定性・消費者カーソルの単体契約) は
 * `src/game/sharedSequence.test.ts` (実装者済み) が担い、本ファイルは
 * その上位 — ピース・state・シーン配線 — だけを扱う。
 *
 * 駆動方法は 2 段構え (設計書 B 節):
 * - 軽量駆動 (主): state の fallingBlock を null に戻してから
 *   `scene.spawnInitialBlocks(s1, s2)` を再び呼ぶ。相手側は fallingBlock
 *   が残っているため no-op になり、消費者カーソルだけが決定的に進む。
 *   消費の数え方は rng の生 draw 数ではなくスポーン回数 (ピース index)。
 * - 実経路駆動 (従): `chainStepDelayMs: 0` で着地寸前ブロックを置き
 *   `update(ticker)` → 連鎖完了 (次スポーン出現 + isChaining 落下) を
 *   `waitForCondition` で待つ。1 回の着地サイクル = 1 スポーン消費。
 *
 * 配布の観測単位は「配布窓」= [fallingBlock, nextBlocks[0], nextBlocks[1]]
 * のスナップショット (形・全セル値・スポーン列/行まで含む深い等価)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Ticker } from 'pixi.js'
import { BattleScene, type BattleSceneCallbacks } from './BattleScene'
import type { PlayerBoard } from './PlayerBoard'
import { KeyboardManager } from '../input/KeyboardManager'
import { AIR_PHASE_MS } from '../game/spawn'
import { LOCK_DELAY_MS } from '../game/lockDelay'
import { buildGameStateFromPuzzle, type RunConfig } from '../data/loadPuzzle'
import type { PuzzleDefinition } from '../types/Puzzle'
import {
  createInitialGameState,
  type GameState,
  type PieceCell,
  type QueuedPiece,
} from '../types/GameState'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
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

/** 条件が真になるまでポーリングで待つ (BattleScene.test.ts と同型)。 */
async function waitForCondition(cond: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!cond()) {
    if (Date.now() > deadline) {
      throw new Error('waitForCondition: 条件が満たされなかった')
    }
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

/**
 * 旧連鎖の残りの継続が全て実行された後にだけ解決する待ち
 * (BattleScene.test.ts の waitForStaleTail と同型、レビュー S4)。
 */
async function waitForStaleTail(ms: number): Promise<void> {
  let fired = false
  setTimeout(() => {
    fired = true
  }, ms)
  await waitForCondition(() => fired)
}

/** PlayerBoard の private isChaining を観測する補助。 */
function isChaining(board: PlayerBoard): boolean {
  return (board as unknown as { isChaining: boolean }).isChaining
}

/** 配布窓のスナップショット (fallingBlock の形・全セル値・列・行 + キュー)。 */
interface WindowSnapshot {
  falling: {
    value: number
    col: number
    row: number
    cells: PieceCell[]
  } | null
  nextBlocks: QueuedPiece[]
}

function snapshotWindow(state: GameState): WindowSnapshot {
  const f = state.fallingBlock
  return {
    falling:
      f === null
        ? null
        : {
            value: f.value,
            col: f.col,
            row: f.row,
            cells: (f.cells ?? [{ value: f.value, dCol: 0, dRow: 0 }]).map(
              c => ({ ...c })
            ),
          },
    nextBlocks: state.nextBlocks.map(p => ({
      shape: p.shape,
      cells: p.cells.map(c => ({ ...c })),
    })),
  }
}

/** 初期スポーン + 初期化 (main.ts の startBattle と同じ順序)。 */
function startMatch(scene: BattleScene, s1: GameState, s2: GameState): void {
  scene.spawnInitialBlocks(s1, s2)
  scene.initWithStates(s1, s2)
}

/**
 * 軽量駆動: 指定側の消費者カーソルだけを 1 スポーン進め、その配布窓を
 * 返す。相手側は fallingBlock が残っているため spawnNextBlock が no-op
 * になり、カーソルは動かない。
 */
function lightSpawn(
  scene: BattleScene,
  s1: GameState,
  s2: GameState,
  side: 'p1' | 'p2'
): WindowSnapshot {
  const s = side === 'p1' ? s1 : s2
  s.fallingBlock = null
  scene.spawnInitialBlocks(s1, s2)
  return snapshotWindow(s)
}

/** 現在の窓を先頭に、軽量駆動で count 個分の配布窓列を記録する。 */
function recordWindows(
  scene: BattleScene,
  s1: GameState,
  s2: GameState,
  side: 'p1' | 'p2',
  count: number
): WindowSnapshot[] {
  const s = side === 'p1' ? s1 : s2
  const out: WindowSnapshot[] = [snapshotWindow(s)]
  while (out.length < count) out.push(lightSpawn(scene, s1, s2, side))
  return out
}

/**
 * 実経路駆動: 消去の起きない着地寸前ブロック (値 1、col=4) に差し替えて
 * 着地させ、連鎖完了後の次スポーンの配布窓を返す。
 */
async function driveLandingCycle(
  board: PlayerBoard,
  state: GameState
): Promise<WindowSnapshot> {
  const prev = state.fallingBlock
  state.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
  // 差し替え直後は盤面側の空中フェーズタイマーが残っているため、
  // まず満了させる (この update ではブロックは動かない)。
  board.update(ticker(AIR_PHASE_MS))
  board.update(ticker(16)) // 着地 (Issue #141 のロックディレイ始動)。
  board.update(ticker(LOCK_DELAY_MS)) // 猶予満了 → 固定 → 連鎖シーケンス開始。
  await waitForCondition(
    () =>
      state.fallingBlock !== null &&
      state.fallingBlock !== prev &&
      !isChaining(board)
  )
  return snapshotWindow(state)
}

/** 空でないお題 fixture (盤面セル・nextBlocks を含む)。 */
const FIXTURE_PUZZLE: PuzzleDefinition = {
  id: 'td147-fixture',
  title: 'TD147 fixture',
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
    '..7..',
    '12345',
  ],
  nextBlocks: [3, 5],
  difficulty: 'normal',
  mode: 'battle',
}

/** 同一お題から独立した state を 2 つ構築する。 */
function buildFixtureStates(run?: RunConfig): [GameState, GameState] {
  const a = buildGameStateFromPuzzle(FIXTURE_PUZZLE, run)
  const b = buildGameStateFromPuzzle(FIXTURE_PUZZLE, run)
  if (!a.ok || !b.ok) throw new Error('fixture puzzle の構築に失敗した')
  return [a.state, b.state]
}

describe('BattleScene の共有配布列 (Issue #147)', () => {
  const scenes: BattleScene[] = []
  let keyboard: KeyboardManager | null = null
  let unsub: (() => void) | null = null

  function makeScene(
    callbacks: BattleSceneCallbacks = {},
    options: { chainStepDelayMs?: number; matchSeed?: number } = {}
  ): BattleScene {
    const scene = new BattleScene(callbacks, null, options)
    scenes.push(scene)
    return scene
  }

  function attach(scene: BattleScene): void {
    keyboard = new KeyboardManager()
    keyboard.attach(window)
    unsub = scene.attachInputs(keyboard, null)
  }

  function pressR(): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'r',
        bubbles: true,
        cancelable: true,
      })
    )
  }

  afterEach(() => {
    if (unsub) unsub()
    unsub = null
    if (keyboard) keyboard.detach()
    keyboard = null
    for (const s of scenes) if (!s.destroyed) s.destroy()
    scenes.length = 0
    vi.restoreAllMocks()
  })

  it('TD147-01: 初期積み盤面は深い等価で参照は独立し、片方への変更が他方に見えない', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const [s1, s2] = buildFixtureStates()
    // overflow は PuzzleDefinition に項目が無いため、構築後の state へ
    // 独立したリテラルで直接載せる (シーンに載せた後の保持・独立性を見る)。
    s1.overflowCells = [{ value: 2, col: 1, row: -1 }]
    s2.overflowCells = [{ value: 2, col: 1, row: -1 }]
    scene.spawnInitialBlocks(s1, s2)
    scene.initWithStates(s1, s2)

    // 内容は完全一致 (キューの補充分は共有列由来で一致する)。
    expect(s1.board).toEqual(s2.board)
    expect(s1.overflowCells).toEqual(s2.overflowCells)
    expect(s1.nextBlocks).toEqual(s2.nextBlocks)
    expect(s1.fallingBlock).toEqual(s2.fallingBlock)
    expect(s1.score).toBe(s2.score)
    expect(s1.chainCount).toBe(s2.chainCount)
    expect(s1.mode).toBe(s2.mode)
    expect(s1.difficulty).toBe(s2.difficulty)
    // 参照は一切共有しない。
    expect(s1).not.toBe(s2)
    expect(s1.board).not.toBe(s2.board)
    for (let r = 0; r < s1.board.length; r++) {
      expect(s1.board[r]).not.toBe(s2.board[r])
    }
    expect(s1.nextBlocks).not.toBe(s2.nextBlocks)
    for (let i = 0; i < s1.nextBlocks.length; i++) {
      expect(s1.nextBlocks[i].cells).not.toBe(s2.nextBlocks[i].cells)
    }
    expect(s1.fallingBlock).not.toBe(s2.fallingBlock)
    expect(s1.fallingBlock!.cells).not.toBe(s2.fallingBlock!.cells)
    expect(s1.overflowCells).not.toBe(s2.overflowCells)

    // P1 側だけ変更 (セル書き換え・移動・キューの進展) しても P2 は不変。
    const p2Before = structuredClone({
      board: s2.board,
      overflowCells: s2.overflowCells,
      fallingBlock: s2.fallingBlock,
      nextBlocks: s2.nextBlocks,
    })
    s1.board[9][0] = 7
    const colBefore = s1.fallingBlock!.col
    scene.p1.tryMove(-1)
    expect(s1.fallingBlock!.col).toBe(colBefore - 1)
    lightSpawn(scene, s1, s2, 'p1')
    expect({
      board: s2.board,
      overflowCells: s2.overflowCells,
      fallingBlock: s2.fallingBlock,
      nextBlocks: s2.nextBlocks,
    }).toEqual(p2Before)
  })

  it('TD147-03: 同一 index のピースは形・全セル値・スポーン位置まで完全一致する', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    const w1 = recordWindows(scene, s1, s2, 'p1', 20)
    const w2 = recordWindows(scene, s1, s2, 'p2', 20)
    expect(w2).toEqual(w1)
    // 前提条件: 多セルピースが列に含まれる (1 セルだけの一致で固定しない)。
    expect(w1.some(w => (w.falling?.cells.length ?? 0) > 1)).toBe(true)
  })

  it('TD147-04: 消費速度が違っても列はずれない (P1 先行 → P2 追随 → 両者進行)', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    // P1 だけ 5 スポーン先行させる。
    const p1First = recordWindows(scene, s1, s2, 'p1', 5)
    // P2 を 5 スポーン進める: 先行した P1 の消費に一切ずらされない。
    const p2First = recordWindows(scene, s1, s2, 'p2', 5)
    expect(p2First).toEqual(p1First)
    // さらに両者を 3 スポーンずつ進めても一致が続く。
    const p1More: WindowSnapshot[] = []
    const p2More: WindowSnapshot[] = []
    for (let i = 0; i < 3; i++) p1More.push(lightSpawn(scene, s1, s2, 'p1'))
    for (let i = 0; i < 3; i++) p2More.push(lightSpawn(scene, s1, s2, 'p2'))
    expect(p2More).toEqual(p1More)
  })

  it('TD147-06: 消費回数が揃った各時点 (0, 1, 2, 5, 8) で配布窓が一致する', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    const checkpoints = [0, 1, 2, 5, 8]
    const windowsAt = (side: 'p1' | 'p2'): Map<number, WindowSnapshot> => {
      const s = side === 'p1' ? s1 : s2
      const map = new Map<number, WindowSnapshot>()
      map.set(0, snapshotWindow(s))
      for (let n = 1; n <= 8; n++) {
        const w = lightSpawn(scene, s1, s2, side)
        if (checkpoints.includes(n)) map.set(n, w)
      }
      return map
    }
    const p1Windows = windowsAt('p1')
    const p2Windows = windowsAt('p2')
    for (const n of checkpoints) {
      expect(p2Windows.get(n)).toEqual(p1Windows.get(n))
    }
    // 消費回数 0 の窓: キュー末尾の補充分が共有列由来であること
    // (お題由来の先頭 2 つだけの一致で終わらせない)。初期キューの
    // 先頭 2 つは createInitialGameState の固定値 [1, 2] で、補充分は
    // 共有列から生成されたピースとして falling と合わせて窓を成す。
    expect(p1Windows.get(0)!.falling).not.toBeNull()
    expect(p1Windows.get(0)!.nextBlocks).toHaveLength(2)
  })

  it('TD147-05: 実経路 (着地→連鎖→次スポーン) でも列が一致する', async () => {
    const scene = makeScene({}, { chainStepDelayMs: 0, matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    // P1 を 3 サイクル先に進め、その後 P2 を 3 サイクル (非対称順序)。
    const p1Windows: WindowSnapshot[] = [snapshotWindow(s1)]
    for (let i = 0; i < 3; i++) {
      p1Windows.push(await driveLandingCycle(scene.p1, s1))
    }
    const p2Windows: WindowSnapshot[] = [snapshotWindow(s2)]
    for (let i = 0; i < 3; i++) {
      p2Windows.push(await driveLandingCycle(scene.p2, s2))
    }
    expect(p2Windows).toEqual(p1Windows)
  })

  it('TD147-07: 同じ matchSeed の 2 シーンは同じ列を配り、異なるシードでは列が異なる', () => {
    const a = makeScene({}, { matchSeed: 147 })
    const a1 = freshState()
    const a2 = freshState()
    startMatch(a, a1, a2)
    const seqA = recordWindows(a, a1, a2, 'p1', 10)

    const b = makeScene({}, { matchSeed: 147 })
    const b1 = freshState()
    const b2 = freshState()
    startMatch(b, b1, b2)
    const seqB = recordWindows(b, b1, b2, 'p1', 10)

    expect(a.getMatchSeed()).toBe(147)
    expect(b.getMatchSeed()).toBe(147)
    expect(seqB).toEqual(seqA)

    const c = makeScene({}, { matchSeed: 148 })
    const c1 = freshState()
    const c2 = freshState()
    startMatch(c, c1, c2)
    const seqC = recordWindows(c, c1, c2, 'p1', 10)
    expect(seqC).not.toEqual(seqA)
  })

  it('TD147-08(i): 非ピン時は beginNewMatch でシードが引き直され、新シードの列が配られる', () => {
    // 構築時シード = floor(0.25 * 2^32)、beginNewMatch 時 = floor(0.75 * 2^32)。
    // 構築時の generateMatchSeed が最初の Math.random 消費になるよう、
    // 先頭 1 回だけ 0.25 を返し、それ以外はフォールバック値にする。
    const spy = vi.spyOn(Math, 'random')
    spy.mockReturnValueOnce(0.25)
    spy.mockReturnValue(0.5)
    const scene = makeScene({}, {})
    expect(scene.getMatchSeed()).toBe(1073741824)

    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    recordWindows(scene, s1, s2, 'p1', 3)

    spy.mockReturnValue(0.75)
    scene.beginNewMatch()
    expect(scene.getMatchSeed()).toBe(3221225472)

    const n1 = freshState()
    const n2 = freshState()
    startMatch(scene, n1, n2)
    const redrawn = recordWindows(scene, n1, n2, 'p1', 3)

    // 再配布列は新シードでピンした参照シーンの列と一致する。
    const ref = makeScene({}, { matchSeed: 3221225472 })
    const r1 = freshState()
    const r2 = freshState()
    startMatch(ref, r1, r2)
    expect(recordWindows(ref, r1, r2, 'p1', 3)).toEqual(redrawn)
  })

  it('TD147-08(ii): ピン時は beginNewMatch でシード不変のまま列が先頭から配り直される', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    const first = recordWindows(scene, s1, s2, 'p1', 3)

    scene.beginNewMatch()
    expect(scene.getMatchSeed()).toBe(147)

    const n1 = freshState()
    const n2 = freshState()
    startMatch(scene, n1, n2)
    expect(recordWindows(scene, n1, n2, 'p1', 3)).toEqual(first)
  })

  it('TD147-09: リスタートで初期盤面 + 配布列が開始時と完全一致する', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const [s1, s2] = buildFixtureStates()
    s1.overflowCells = [{ value: 2, col: 1, row: -1 }]
    s2.overflowCells = [{ value: 2, col: 1, row: -1 }]
    startMatch(scene, s1, s2)

    const boardSnapshot = (s: GameState): unknown =>
      structuredClone({
        board: s.board,
        overflowCells: s.overflowCells,
        score: s.score,
        chainCount: s.chainCount,
        status: s.status,
      })
    const startBoard1 = boardSnapshot(s1)
    const startBoard2 = boardSnapshot(s2)
    const startWindows = recordWindows(scene, s1, s2, 'p1', 5)

    const build = vi.fn(() => {
      const [p1State, p2State] = buildFixtureStates()
      p1State.overflowCells = [{ value: 2, col: 1, row: -1 }]
      p2State.overflowCells = [{ value: 2, col: 1, row: -1 }]
      return { p1State, p2State }
    })
    scene.setRestartSource({ build })
    attach(scene)

    pressR()

    expect(build).toHaveBeenCalledTimes(1)
    const n1 = scene.p1.getState()!
    const n2 = scene.p2.getState()!
    expect(boardSnapshot(n1)).toEqual(startBoard1)
    expect(boardSnapshot(n2)).toEqual(startBoard2)
    // 配布列は「両者で一致」だけでなく開始時の記録そのものと一致する。
    expect(recordWindows(scene, n1, n2, 'p1', 5)).toEqual(startWindows)
    expect(scene.getMatchSeed()).toBe(147)
  })

  it('TD147-10: build が null を返すリスタートは共有列のカーソルを動かさない', () => {
    const ref = makeScene({}, { matchSeed: 147 })
    const r1 = freshState()
    const r2 = freshState()
    startMatch(ref, r1, r2)
    const refWindows = recordWindows(ref, r1, r2, 'p1', 3)

    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    recordWindows(scene, s1, s2, 'p1', 2)
    const stateBefore1 = scene.p1.getState()
    const stateBefore2 = scene.p2.getState()
    scene.setRestartSource({ build: () => null })
    attach(scene)

    pressR()

    expect(scene.p1.getState()).toBe(stateBefore1)
    expect(scene.p2.getState()).toBe(stateBefore2)
    // 失敗したリスタートの後も、続きは参照列の 3 個目そのもの。
    expect(lightSpawn(scene, s1, s2, 'p1')).toEqual(refWindows[2])
  })

  it('TD147-10 (未注入): 供給源が無いリスタートも共有列のカーソルを動かさない', () => {
    const ref = makeScene({}, { matchSeed: 147 })
    const r1 = freshState()
    const r2 = freshState()
    startMatch(ref, r1, r2)
    const refWindows = recordWindows(ref, r1, r2, 'p1', 3)

    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    recordWindows(scene, s1, s2, 'p1', 2)
    attach(scene) // setRestartSource は呼ばない。

    pressR()

    expect(lightSpawn(scene, s1, s2, 'p1')).toEqual(refWindows[2])
  })

  it('TD147-11: 連鎖の最中のリスタートが新マッチの列を汚さない', async () => {
    const stepDelayMs = 100
    const scene = makeScene(
      {},
      { chainStepDelayMs: stepDelayMs, matchSeed: 147 }
    )
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    // 開始時の列 (先頭 3 つ) を記録しておく。
    const startWindows = recordWindows(scene, s1, s2, 'p1', 3)

    // VS87-04 型の 2 ステップ連鎖局面に差し替える。
    const chainState = freshState()
    chainState.board[7][0] = 7
    chainState.board[8][0] = 7
    chainState.board[9][0] = 7
    chainState.board[0][2] = 7 // 重力で沈み 2 段目を作る。
    chainState.board[8][2] = 7
    chainState.board[9][2] = 7
    chainState.fallingBlock = { value: 1, col: 4, row: 8.99, velocity: 5 }
    // Issue #148: 全 7 消去でクリア終了しないようスコアアタックを明示
    // (本テストの対象は連鎖そのもので、クリア判定ではない)。
    chainState.mode = 'scoreAttack'
    scene.initWithStates(chainState, freshState())

    scene.p1.update(ticker(16)) // 着地 (Issue #141 のロックディレイ始動)。
    scene.p1.update(ticker(LOCK_DELAY_MS)) // 猶予満了 → 固定 → 2 ステップ連鎖開始。
    // Issue #166 以降、お邪魔はステップごとには届かない (1 手の合計
    // スコアで手の完了時にまとめて決まる) ため、「連鎖の最中」の合図は
    // 1 段目の発火 (777 = 600 点の加点) + 連鎖継続中に替える。
    // 2 段目 (777 @L2 = 1800 点) が終わるまでステップ間にいる。
    await waitForCondition(() => chainState.score === 600)
    expect(isChaining(scene.p1)).toBe(true)
    expect(scene.p2.getPendingGarbageIn()).toEqual([]) // 手の途中ではまだ何も届かない。

    const build = vi.fn(() => ({
      p1State: freshState(),
      p2State: freshState(),
    }))
    scene.setRestartSource({ build })
    attach(scene)

    pressR()
    expect(build).toHaveBeenCalledTimes(1)

    // 旧連鎖の残りを流し切り、手の完了時のお邪魔フラッシュ地点を
    // 過ぎるまで待つ。旧継続が生きていれば、合計 2400 点 → ラダー
    // 3 個のお邪魔が新マッチの P2 へ届くはずの時点である。
    // 待ち時間は chain のタイミングから導く: リスタート時点
    // (1 段目消去直後) から手の完了までに残る delay は、1 段目の
    // 消去後 delay 1 回 + 重力 7 ステップ (col2 の 7 が row 0 → row 7)
    // + 2 段目の消去前後 delay 2 回 = 10 回分で、PlayerBoard は
    // step / gravity 両 delay に chainStepDelayMs を使う。
    // 理論値 10 × stepDelayMs に余裕 200ms を加える。
    // chainStepDelayMs や局面の落下段数を変えたら、この待ちも
    // 見直すこと (短くするとフラッシュ地点に届かず、汚染を見逃す)。
    const staleTailMs = 10 * stepDelayMs + 200
    await waitForStaleTail(staleTailMs)

    // 旧継続は巻き戻し済みの列から 1 draw も消費していない:
    // 新盤面の先頭 3 ピースは開始時の記録と一致する。
    const n1 = scene.p1.getState()!
    const n2 = scene.p2.getState()!
    expect(recordWindows(scene, n1, n2, 'p1', 3)).toEqual(startWindows)
    // お邪魔転送でも相手の garbage 消費者は進んでいない (保留は空)。
    expect(scene.p1.getPendingGarbageIn()).toEqual([])
    expect(scene.p2.getPendingGarbageIn()).toEqual([])
    expect(scene.p1.consumePendingGarbage()).toBe(0)
    expect(scene.p2.consumePendingGarbage()).toBe(0)
    expect(scene.getMatchSeed()).toBe(147)
  })

  it('TD147-12: 各プレイヤーの n 個目のお邪魔値が一致する (非対称な受け取りでも)', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    startMatch(scene, freshState(), freshState())

    scene.p1.garbageReceived(2)
    const p1First = [...scene.p1.getPendingGarbageIn()]
    scene.p2.garbageReceived(5)
    const p2All = [...scene.p2.getPendingGarbageIn()]
    scene.p1.garbageReceived(3)
    const p1All = [...scene.p1.getPendingGarbageIn()]

    expect(p2All.slice(0, 2)).toEqual(p1First)
    expect(p1All).toEqual(p2All)
    expect(p1All).toHaveLength(5)
    expect(p1All.every(v => v >= 1 && v <= 6)).toBe(true)
  })

  it('TD147-13: お邪魔 settle 後も値の対応が崩れない', async () => {
    const scene = makeScene({}, { chainStepDelayMs: 0, matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    // P1: 2 個受けて settle まで完走させ、その後さらに 2 個受ける。
    scene.p1.garbageReceived(2)
    const p1First = [...scene.p1.getPendingGarbageIn()]
    await driveLandingCycle(scene.p1, s1)
    expect(scene.p1.getPendingGarbageIn()).toEqual([])
    scene.p1.garbageReceived(2)
    const p1Second = [...scene.p1.getPendingGarbageIn()]

    // P2: 最初から 4 個受ける。
    scene.p2.garbageReceived(4)
    const p2All = [...scene.p2.getPendingGarbageIn()]

    expect(p1First).toEqual(p2All.slice(0, 2))
    // settle 経路が garbage 消費者を余分に引いていれば、ここがずれる。
    expect(p1Second).toEqual(p2All.slice(2, 4))
  })

  it('TD147-14: お邪魔 draw がピース列をずらさない', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)
    // P1 にだけお邪魔を受けさせてから、両者を 3 スポーン進める。
    scene.p1.garbageReceived(3)
    const w1 = recordWindows(scene, s1, s2, 'p1', 3)
    const w2 = recordWindows(scene, s1, s2, 'p2', 3)
    expect(w2).toEqual(w1)

    // お邪魔を受けていない参照シーンの列とも一致する。
    const ref = makeScene({}, { matchSeed: 147 })
    const r1 = freshState()
    const r2 = freshState()
    startMatch(ref, r1, r2)
    expect(recordWindows(ref, r1, r2, 'p1', 3)).toEqual(w1)
  })

  it('TD147-15: ピース draw がお邪魔値列をずらさない', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    // P1 だけピースを 4 スポーン多く消費させる。
    recordWindows(scene, s1, s2, 'p1', 4)
    scene.p1.garbageReceived(3)
    scene.p2.garbageReceived(3)
    expect(scene.p1.getPendingGarbageIn()).toEqual(
      scene.p2.getPendingGarbageIn()
    )
    expect(scene.p1.getPendingGarbageIn()).toHaveLength(3)
  })

  it('BTL-05 (Issue #360): 片側だけカウンタが帯を跨いでも、実配線で形状・スポーン位置は一致し、値の差は 7↔1 のセルだけに限られる', () => {
    const scene = makeScene({}, { matchSeed: 147 })
    const s1 = freshState()
    const s2 = freshState()
    startMatch(scene, s1, s2)

    // P1 だけ大きな消去が起きた想定でカウンタを上限帯 (60) へ、P2 は 0。
    // P1 側は生成 7 でリセットされうるため、スポーンごとに立て直す。
    for (let turn = 0; turn < 4; turn++) {
      s1.clearsSinceSeven = 60
      s2.clearsSinceSeven = 0
      s1.fallingBlock = null
      s2.fallingBlock = null
      scene.spawnInitialBlocks(s1, s2)
      const w1 = snapshotWindow(s1)
      const w2 = snapshotWindow(s2)
      // 形状・セル数・スポーン列/行は両側で一致する (RNG 消費位置も同数)。
      expect(w1.falling?.col).toBe(w2.falling?.col)
      expect(w1.falling?.row).toBe(w2.falling?.row)
      const pieces1 = [
        { shape: undefined, cells: w1.falling?.cells ?? [] },
        ...w1.nextBlocks,
      ]
      const pieces2 = [
        { shape: undefined, cells: w2.falling?.cells ?? [] },
        ...w2.nextBlocks,
      ]
      expect(pieces1).toHaveLength(pieces2.length)
      for (let pi = 0; pi < pieces1.length; pi++) {
        const cells1 = pieces1[pi].cells
        const cells2 = pieces2[pi].cells
        expect(cells1).toHaveLength(cells2.length)
        for (let ci = 0; ci < cells1.length; ci++) {
          expect([cells1[ci].dCol, cells1[ci].dRow]).toEqual([
            cells2[ci].dCol,
            cells2[ci].dRow,
          ])
          // 値が食い違う場合、その組は次のどちらかに限られる:
          // (a) r が判別帯 [0.02, 0.08) に入り P1=7 / P2=1 になった組
          //     (r in [0.02,0.08) は p=0.02 では必ず 1 帯のため)。
          // (b) 1〜6 の帯境界が確率でずれるために生じる ±1 の組
          //     (帯境界のずれは最大で帯幅未満のため、1 帯分までしかずれない)。
          // 観点表 BTL-05 の「判別帯に入ったセルだけが異なりうる」は
          // BTL-02/03 の固定 r ではそのまま成り立つが、任意の r では
          // (b) も起こりうるため、ここでは (a) ∪ (b) を不変条件として固定する。
          if (cells1[ci].value !== cells2[ci].value) {
            const isSevenPair = cells1[ci].value === 7 && cells2[ci].value === 1
            const isAdjacentPair =
              Math.abs(cells1[ci].value - cells2[ci].value) === 1 &&
              cells1[ci].value !== 7 &&
              cells2[ci].value !== 7
            expect(isSevenPair || isAdjacentPair).toBe(true)
          }
        }
      }
      // キューの形状列も一致する。
      expect(w1.nextBlocks.map(p => p.shape)).toEqual(
        w2.nextBlocks.map(p => p.shape)
      )
    }
  })

  it('TD147-19: モードが違っても公平性は同じように成り立つ (mode / difficulty は保持される)', () => {
    for (const mode of ['scoreAttack', 'timeAttack'] as const) {
      const scene = makeScene({}, { matchSeed: 147 })
      const [s1, s2] = buildFixtureStates({ mode, difficulty: 'hard' })
      startMatch(scene, s1, s2)
      const w1 = recordWindows(scene, s1, s2, 'p1', 10)
      const w2 = recordWindows(scene, s1, s2, 'p2', 10)
      expect(w2).toEqual(w1)
      // 与えられた state の mode / difficulty はそのまま保持される。
      expect(s1.mode).toBe(mode)
      expect(s2.mode).toBe(mode)
      expect(s1.difficulty).toBe('hard')
      expect(s2.difficulty).toBe('hard')
    }
  })
})
