/**
 * 棋譜記録の統合テスト (Issue #168)。
 *
 * 実物の PlayerBoard のロック経路 (ハードドロップ → settle → 連鎖) を
 * 通して観測コールバックが KifuRecorder に集まり、その棋譜が
 * リプレイ検証を通ることを確認する。
 */
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'
import { PlayerBoard } from './PlayerBoard'
import { KifuRecorder, queuedPieceToKifu } from '../kifu/recorder'
import { encodeBoardRows } from '../kifu/boardCodec'
import { verifyKifu } from '../kifu/replay'
import { parseKifuYaml, serializeKifuYaml } from '../kifu/yaml'
import type { KifuRecord } from '../kifu/types'
import { gameDifficultyOf, gameModeOf } from '../game/mode'
import { KeyboardManager } from '../input/KeyboardManager'

function wait(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms))
}

describe('棋譜記録 (PlayerBoard 観測フック経由)', () => {
  it('ハードドロップの消去が記録され、リプレイ検証を通る', async () => {
    const recorder = new KifuRecorder()
    const board = new PlayerBoard(
      {
        onChain: (cleared, level) =>
          recorder.recordChainStep(0, cleared, level),
        onPieceLocked: (cells, col, row) =>
          recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onNoOpLockSequence: (cells, col, row) =>
          recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onPieceSpawned: piece => {
          recorder.closePending(0, board.getState()?.score ?? 0)
          recorder.recordSpawn(0, queuedPieceToKifu(piece))
        },
        onGarbageDropped: placements =>
          recorder.recordGarbageDropped(0, placements),
      },
      null,
      { chainStepDelayMs: 0 }
    )

    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: {
        value: 4,
        col: 1,
        row: -2,
        velocity: 0,
        cells: [{ value: 4, dCol: 0, dRow: 0 }],
      },
      nextBlocks: [
        { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
        { shape: 'single', cells: [{ value: 2, dCol: 0, dRow: 0 }] },
      ],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[9][0] = 3

    recorder.startGame({
      mode: gameModeOf(state),
      difficulty: gameDifficultyOf(state),
      battle: false,
      cols: state.cols,
      rows: state.rows,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-12T01:30:00.000Z',
    })
    board.initWithState(state)

    // 4 を 1 列目へハードドロップ: 最下段で 3+4=7 となり 2 個消える。
    board.tryHardDrop()
    await wait(100)

    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 100,
      },
      [encodeBoardRows(finalState)]
    )

    expect(record.moves).toHaveLength(1)
    expect(record.moves[0].col).toBe(1)
    expect(record.moves[0].cleared).toBe(2)
    expect(record.moves[0].chains).toBe(1)
    expect(record.moves[0].score).toBe(finalState.score)
    expect(record.pieces[0].length).toBeGreaterThanOrEqual(2)

    // YAML 往復とリプレイ検証の両方を通る。
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)

    board.destroy()
  })
})

// ----------------------------------------------------------------------
// 観点 #31〜#33 / #49〜#55: 記録の忠実度 (拡張)
// ----------------------------------------------------------------------

import { GameScene } from './GameScene'
import { BattleScene } from './BattleScene'
import { LOCK_DELAY_MS } from '../game/lockDelay'
import type { Ticker } from 'pixi.js'
import type { PieceCell } from '../types/GameState'
import type { GarbagePlacement } from '../game/garbage'

function ticker(deltaMS: number): Ticker {
  return { deltaMS } as unknown as Ticker
}

function baseState(fill?: (s: GameState) => void): GameState {
  const s: GameState = {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(),
    fallingBlock: {
      value: 4,
      col: 1,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    },
    nextBlocks: [
      { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
      { shape: 'single', cells: [{ value: 2, dCol: 0, dRow: 0 }] },
    ],
    score: 0,
    chainCount: 0,
    status: 'playing',
    mode: 'scoreAttack',
    difficulty: 'easy',
    elapsedMs: 0,
  }
  fill?.(s)
  return s
}

/** レコーダ配線済み PlayerBoard (実シーンと同じ観測経路)。 */
function wiredBoard(
  recorder: KifuRecorder,
  opts: { rng?: () => number } = {}
): PlayerBoard {
  const board = new PlayerBoard(
    {
      onChain: (cleared, level) => recorder.recordChainStep(0, cleared, level),
      onPieceLocked: (cells, col, row) =>
        recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
      onNoOpLockSequence: (cells, col, row) =>
        recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
      onPieceSpawned: piece => {
        recorder.closePending(0, board.getState()?.score ?? 0)
        recorder.recordSpawn(0, queuedPieceToKifu(piece))
      },
      onGarbageDropped: placements =>
        recorder.recordGarbageDropped(0, placements),
    },
    null,
    { chainStepDelayMs: 0, rng: opts.rng }
  )
  return board
}

function startRecording(
  recorder: KifuRecorder,
  board: PlayerBoard,
  state: GameState
): void {
  recorder.startGame({
    mode: gameModeOf(state),
    difficulty: gameDifficultyOf(state),
    battle: false,
    cols: state.cols,
    rows: state.rows,
    initialBoards: [encodeBoardRows(state)],
    playedAt: '2026-12-12T01:30:00.000Z',
  })
  board.initWithState(state)
}

describe('棋譜記録の忠実度 (#49〜#53)', () => {
  it('#49: レコーダ配線の有無で最終盤面・スコア・状態・キュー・RNG 消費が一致する', async () => {
    async function play(withRecorder: boolean) {
      let rngCalls = 0
      const rng = () => {
        rngCalls++
        return 0.42
      }
      // スポーン時の新規ピース生成は Math.random を使う (PlayerBoard は
      // 自分の rng を spawn へ渡さない) ため、そちらも決定論化して数える。
      let mathRandomCalls = 0
      const origRandom = Math.random
      Math.random = () => {
        mathRandomCalls++
        return 0.42
      }
      const recorder = new KifuRecorder()
      const board = withRecorder
        ? wiredBoard(recorder, { rng })
        : new PlayerBoard({}, null, { chainStepDelayMs: 0, rng })
      const state = baseState(s => {
        s.board[9][0] = 3
      })
      if (withRecorder) startRecording(recorder, board, state)
      else board.initWithState(state)
      board.garbageReceived(2)
      board.tryHardDrop()
      await wait(150)
      const snapshot = {
        board: structuredClone(state.board),
        overflow: structuredClone(state.overflowCells ?? []),
        score: state.score,
        status: state.status,
        queue: state.nextBlocks.map(p =>
          p.cells.map(c => [c.value, c.dCol, c.dRow])
        ),
        falling: state.fallingBlock?.value ?? null,
        rngCalls,
        mathRandomCalls,
      }
      board.destroy()
      Math.random = origRandom
      return snapshot
    }
    const withRec = await play(true)
    const withoutRec = await play(false)
    expect(withRec).toEqual(withoutRec)
    expect(withRec.rngCalls).toBeGreaterThan(0)
  })

  it('#50: ロックディレイ満了のロックもハードドロップと同じ cells/col で 1 回だけ観測される', async () => {
    function setup() {
      const lockedCalls: { cells: readonly PieceCell[]; col: number }[] = []
      const board = new PlayerBoard(
        {
          onPieceLocked: (cells, col) => lockedCalls.push({ cells, col }),
        },
        null,
        { rng: () => 0, chainStepDelayMs: 0 }
      )
      const state = baseState(s => {
        s.fallingBlock = { value: 1, col: 2, row: 8.99, velocity: 5 }
      })
      board.initWithState(state)
      return { board, state, lockedCalls }
    }

    const viaDelay = setup()
    viaDelay.board.update(ticker(16)) // 着地してタイマー始動。
    for (let i = 0; i < 40; i++) viaDelay.board.update(ticker(16))
    await wait(20)
    expect(viaDelay.lockedCalls).toHaveLength(1)
    expect(viaDelay.state.board[9][2]).toBe(1)
    viaDelay.board.destroy()

    const viaDrop = setup()
    viaDrop.board.tryHardDrop()
    await wait(20)
    expect(viaDrop.lockedCalls).toHaveLength(1)
    expect(viaDelay.lockedCalls[0].col).toBe(viaDrop.lockedCalls[0].col)
    expect(viaDelay.lockedCalls[0].cells).toEqual(viaDrop.lockedCalls[0].cells)
    expect(LOCK_DELAY_MS).toBe(500)
    viaDrop.board.destroy()
  })

  it('#50: ロックが拒否される局面 (はみ出し重複) では何も記録されない', async () => {
    const lockedCalls: unknown[] = []
    const board = new PlayerBoard(
      { onPieceLocked: () => lockedCalls.push(1) },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    const state = baseState(s => {
      for (let r = 0; r < 10; r++) s.board[r][0] = 2
      s.overflowCells = [{ value: 7, col: 0, row: -1 }]
      s.fallingBlock = { value: 3, col: 0, row: -1, velocity: 0 }
    })
    board.initWithState(state)
    for (let i = 0; i < 40; i++) board.update(ticker(16))
    await wait(20)
    expect(lockedCalls).toHaveLength(0)
    board.destroy()
  })

  it('#51: 回転した多セルピースは最終アンカー相対セル (負オフセット含む) で記録される', async () => {
    const lockedCalls: { cells: readonly PieceCell[]; col: number }[] = []
    const board = new PlayerBoard(
      {
        onPieceLocked: (cells, col) => lockedCalls.push({ cells, col }),
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    const lCells: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ]
    const state = baseState(s => {
      s.fallingBlock = { value: 2, col: 2, row: 3, velocity: 0, cells: lCells }
    })
    board.initWithState(state)
    board.tryRotate('left')
    board.tryHardDrop()
    await wait(20)
    expect(lockedCalls).toHaveLength(1)
    const offsets = lockedCalls[0].cells.map(c => [c.dCol, c.dRow]).sort()
    // 左回転: (dCol, dRow) -> (dRow, -dCol)。(1, 1) のセルは (1, -1) になる。
    expect(offsets).toEqual([
      [0, 0],
      [1, -1],
      [1, 0],
    ])
    board.destroy()
  })

  it('#53: 実プレイのお邪魔落下で、盤内に入った値だけが順序通り観測される', async () => {
    // (a) 入れる分は配置順に 1 回の観測で届く。
    const droppedA: GarbagePlacement[][] = []
    const boardA = new PlayerBoard(
      {
        onGarbageDropped: placements => droppedA.push([...placements]),
      },
      null,
      {
        chainStepDelayMs: 0,
        rng: (() => {
          const seq = [2, 4]
          let i = 0
          return () => (seq[i++] - 1) / 6 + 0.01
        })(),
      }
    )
    const stateA = baseState(s => {
      s.fallingBlock = {
        value: 6,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 6, dCol: 0, dRow: 0 }],
      }
    })
    boardA.initWithState(stateA)
    boardA.garbageReceived(2)
    boardA.tryHardDrop()
    await wait(150)
    expect(droppedA).toEqual([
      [
        { value: 2, col: 0 },
        { value: 4, col: 1 },
      ],
    ])
    expect(stateA.board[9][0]).toBe(2)
    expect(stateA.board[9][1]).toBe(4)
    boardA.destroy()

    // (b) 全列が満杯で 1 個も入らない分は観測されず、保留に残る。
    const droppedB: GarbagePlacement[][] = []
    const boardB = new PlayerBoard(
      {
        onGarbageDropped: placements => droppedB.push([...placements]),
      },
      null,
      {
        chainStepDelayMs: 0,
        rng: (() => {
          const seq = [2, 4, 1]
          let i = 0
          return () => (seq[i++] - 1) / 6 + 0.01
        })(),
      }
    )
    const stateB = baseState(s => {
      s.fallingBlock = {
        value: 6,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 6, dCol: 0, dRow: 0 }],
      }
      for (let r = 0; r < 10; r++) {
        s.board[r][0] = 2
        s.board[r][1] = 2
        s.board[r][2] = 2
      }
    })
    boardB.initWithState(stateB)
    boardB.garbageReceived(3)
    boardB.tryHardDrop()
    await wait(150)
    expect(droppedB).toEqual([])
    expect(boardB.getPendingGarbageIn()).toEqual([2, 4, 1])
    boardB.destroy()
  })

  it('#32/#53: 連鎖で空いた列への再配置分も同じ手の観測に含まれる', async () => {
    const recorder = new KifuRecorder()
    const board = wiredBoard(recorder, {
      rng: (() => {
        const seq = [2, 5]
        let i = 0
        return () => (seq[i++] - 1) / 6 + 0.01
      })(),
    })
    const state = baseState(s => {
      s.fallingBlock = {
        value: 1,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 1, dCol: 0, dRow: 0 }],
      }
      // 列 1 は満杯 (3 の列)。列 0 の最下段は空、列 2 の最下段は 2。
      for (let r = 0; r < 10; r++) s.board[r][1] = 3
      s.board[9][2] = 2
    })
    startRecording(recorder, board, state)
    board.garbageReceived(2)
    board.tryHardDrop()
    await wait(200)
    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 1,
      },
      [encodeBoardRows(finalState)]
    )
    // 1 個目 (2) が列 0 最下段に落ち 2+3+2=7 で消え、列 1 に空きが
    // できる。2 個目 (5) は再配置 (列巡回は先頭から) で空いた列 0 の
    // 最下段に入る。両方とも同じ手の観測に含まれる。
    expect(record.moves).toHaveLength(1)
    expect(record.moves[0].garbageDropped).toEqual([[[2, 0]], [[5, 0]]])
    expect(finalState.board[9][0]).toBe(5)
    board.destroy()
  })
})

describe('棋譜記録 レビュー修正 (PR #171 #3 / #4)', () => {
  it('#4: ロック no-op の連鎖シーケンス (お邪魔 settle の消去) が 1 手として記録され検証を通る', async () => {
    const recorder = new KifuRecorder()
    const board = wiredBoard(recorder, {
      rng: (() => {
        const seq = [6, 3]
        let i = 0
        return () => (seq[i++] - 1) / 6 + 0.01
      })(),
    })
    const state = baseState(s => {
      // 列 2 は満杯 + はみ出し (2, -1) が既にある。落下ブロック (3) は
      // (2, -1) へ固定しようとして重複し、ロックが全体 no-op になる。
      for (let r = 0; r < 10; r++) s.board[r][2] = 2
      s.board[9][0] = 1
      s.overflowCells = [{ value: 7, col: 2, row: -1 }]
      s.fallingBlock = {
        value: 3,
        col: 2,
        row: -1,
        velocity: 0,
        cells: [{ value: 3, dCol: 0, dRow: 0 }],
      }
    })
    startRecording(recorder, board, state)
    board.garbageReceived(2)
    // ハードドロップ: 着地行 -1 まで進むが固定は no-op。それでも
    // 連鎖シーケンスは起動し、保留お邪魔 [6, 3] が落ち、6 が列 0 の
    // 1 の上に乗って 7 を作り消える。
    board.tryHardDrop()
    await wait(200)

    const finalState = board.getState()!
    // 消去は 6+1=7 の 2 個グループ: 新スコア式 (Issue #166) で
    // 基本点 2²×20 = 80 点。
    expect(finalState.score).toBe(80)
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 1,
      },
      [encodeBoardRows(finalState)]
    )
    expect(record.moves).toHaveLength(1)
    const move = record.moves[0]
    expect(move.col).toBe(2)
    expect(move.row).toBe(-1)
    expect(move.cells).toEqual([[3, 0, 0]])
    expect(move.cleared).toBe(2)
    expect(move.chains).toBe(1)
    expect(move.score).toBe(80)
    expect(move.garbageDropped).toEqual([
      [
        [6, 0],
        [3, 1],
      ],
    ])
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    board.destroy()
  })

  it('#3: 勝者が連鎖中に敗者がトップアウトしても、静定後の局面で確定した棋譜が検証を通る', async () => {
    // Issue #200 設計改訂後のタイミング契約: 決着の確定 (settled +
    // 両盤面凍結) は即時だが、勝ち通知は両盤面の連鎖静定まで遅延する。
    // したがって決着確定時点では勝ちコールバックはまだ発火しておらず、
    // コールバック (main.ts と同じくその中で finishKifu を呼ぶ) が
    // 来るのは静定後で、その時点では両盤面とも静定しているため
    // finishKifu はレコードを同期的に返す (旧契約: コールバックが
    // 決着直後に来て、P1 連鎖中のため finishKifu が null を返し、
    // レコードは静定後に onKifuRecord で届く)。
    let kifuAtDecision: KifuRecord | null | undefined
    let winnerChainingAtDecision = false
    let delivered: KifuRecord | null = null
    let resolveDelivered: () => void = () => {}
    const deliveredPromise = new Promise<void>(r => {
      resolveDelivered = r
    })
    const deliver = (record: KifuRecord | null): void => {
      if (record === null || delivered !== null) return
      delivered = record
      resolveDelivered()
    }
    const scene = new BattleScene(
      {
        onP1Win: () => {
          // main.ts と同じく、勝ち通知の中で finishKifu を呼ぶ。
          // 遅延契約では通知時点で両盤面とも静定しているため、
          // ここで同期的にレコードが返る。
          kifuAtDecision = scene.finishKifu(0, 'win')
          deliver(kifuAtDecision)
        },
        onKifuRecord: record => {
          // 同期パスで届いた場合は呼ばれない。保険として、遅延確定
          // パスで届いた場合も同じ受け口で受ける (実質は弱めない)。
          deliver(record)
        },
      },
      null,
      { chainStepDelayMs: 60 }
    )
    const p1 = baseState(s => {
      // #24 と同じ 2 連鎖の組み立て (ステップ遅延 60ms で連鎖が
      // しばらく続く)。
      s.board[8][3] = 3
      s.board[9][3] = 4
      s.board[7][0] = 2
      s.board[9][1] = 5
      s.fallingBlock = {
        value: 1,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 1, dCol: 0, dRow: 0 }],
      }
    })
    const p2 = baseState(s => {
      // 列 0 満杯: ハードドロップではみ出し固定 → 即トップアウト。
      for (let r = 0; r < 10; r++) s.board[r][0] = 2
      s.fallingBlock = {
        value: 7,
        col: 0,
        row: -2,
        velocity: 0,
        cells: [{ value: 7, dCol: 0, dRow: 0 }],
      }
    })
    scene.initWithStates(p1, p2)
    scene.p1.tryHardDrop()
    scene.p2.tryHardDrop()

    // 決着確定の観測点: シーンの settled が立つまで待つ (従来テストが
    // コールバック発火を待っていたのと同じポーリング位置)。この時点
    // では P1 はまだ連鎖中であり、勝ち通知はまだ発火していない。
    const isSettled = (): boolean =>
      (scene as unknown as { settled: boolean }).settled
    for (let i = 0; i < 100 && !isSettled(); i++) {
      await wait(10)
    }
    expect(isSettled()).toBe(true)
    winnerChainingAtDecision = scene.p1.isChainSequenceActive
    const winNotifiedAtDecision = kifuAtDecision !== undefined
    expect(winnerChainingAtDecision).toBe(true)
    expect(winNotifiedAtDecision).toBe(false)
    expect(kifuAtDecision).toBeUndefined()

    await Promise.race([
      deliveredPromise,
      wait(5000).then(() => {
        throw new Error('kifu was not delivered after quiescence')
      }),
    ])
    // 静定後の勝ち通知の中で finishKifu が同期的に返したレコード。
    expect(kifuAtDecision).not.toBeNull()
    expect(kifuAtDecision).not.toBeUndefined()
    const record = delivered!
    expect(record).not.toBeNull()
    expect(record).toBe(kifuAtDecision)
    expect(record.result.winner).toBe(0)
    expect(record.result.kind).toBe('win')
    // 勝者の手は連鎖完了まで観測されている (2 連鎖・4 個消去)。
    const winnerMove = record.moves.find(m => m.player === 0)!
    expect(winnerMove.cleared).toBe(4)
    expect(winnerMove.chains).toBe(2)
    // 最終盤面・スコアは静定時点の局面と一致する。
    expect(record.finalBoards[0]).toEqual(encodeBoardRows(p1))
    expect(record.finalBoards[1]).toEqual(encodeBoardRows(p2))
    expect(record.result.scores).toEqual([p1.score, p2.score])
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    scene.destroy()
  })
})

describe('棋譜記録 レビュー修正 round 3 (garbageDropped の列保存)', () => {
  it('(a) 列 0 満杯でキュー [6,3,4] の先頭が飛ばされても、記録した列で再生され検証を通る', async () => {
    const recorder = new KifuRecorder()
    const board = wiredBoard(recorder, {
      rng: (() => {
        const seq = [6, 3, 4]
        let i = 0
        return () => (seq[i++] - 1) / 6 + 0.01
      })(),
    })
    const state = baseState(s => {
      // 列 0 は満杯 (2 の列: 部分列合計は偶数で 7 にならず消えない)。
      for (let r = 0; r < 10; r++) s.board[r][0] = 2
      // 列 1 の最下段に 2 を置き、3 の着地を row 8 にする
      // (row 9 に 2,2,4 と並ぶと部分列合計 7 で消えてしまうため)。
      s.board[9][1] = 2
      s.fallingBlock = {
        value: 6,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 6, dCol: 0, dRow: 0 }],
      }
    })
    startRecording(recorder, board, state)
    board.garbageReceived(3)
    board.tryHardDrop()
    await wait(200)

    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 1,
      },
      [encodeBoardRows(finalState)]
    )
    expect(record.moves).toHaveLength(1)
    // 実プレイ: 6 は列 0 満杯で入らず、3@列1 / 4@列2 が 1 試行で入る。
    // 値だけの記録を再生すると列がずれる (レビュー round 3 の再現)。
    expect(record.moves[0].garbageDropped).toEqual([
      [
        [3, 1],
        [4, 2],
      ],
    ])
    expect(finalState.board[8][1]).toBe(3)
    expect(finalState.board[9][2]).toBe(4)
    // 6 は最後まで入らず保留に残る。
    expect(board.getPendingGarbageIn()).toEqual([6])
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    board.destroy()
  })

  it('(b) 試行 1 で入らなかった値が、連鎖で自列が空いた後の試行 2 で同じ値・記録列で入る', async () => {
    const recorder = new KifuRecorder()
    const board = wiredBoard(recorder, {
      rng: (() => {
        const seq = [6, 3]
        let i = 0
        return () => (seq[i++] - 1) / 6 + 0.01
      })(),
    })
    const state = baseState(s => {
      // 列 0 ははみ出しセルが居て満杯扱い。最下段の 4 は、試行 1 で
      // 列 1 に落ちる 3 と横に並んで 7 になり消える。
      s.overflowCells = [{ value: 2, col: 0, row: -1 }]
      s.board[9][0] = 4
      s.fallingBlock = {
        value: 1,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 1, dCol: 0, dRow: 0 }],
      }
    })
    startRecording(recorder, board, state)
    board.garbageReceived(2)
    board.tryHardDrop()
    await wait(200)

    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 1,
      },
      [encodeBoardRows(finalState)]
    )
    expect(record.moves).toHaveLength(1)
    const move = record.moves[0]
    // 試行 1: 6 は列 0 (はみ出し) に入らず、3@列1 だけが入る。
    // その連鎖 (4+3) で列 0 の 4 が消え、はみ出しの 2 が盤内へ沈む。
    // 試行 2: 残った 6 (別の値へずれていない) が列 0 に入る。
    expect(move.garbageDropped).toEqual([[[3, 1]], [[6, 0]]])
    expect(move.cleared).toBe(2)
    expect(finalState.overflowCells ?? []).toEqual([])
    expect(finalState.board[9][0]).toBe(2)
    expect(finalState.board[8][0]).toBe(6)
    expect(board.getPendingGarbageIn()).toEqual([])
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    board.destroy()
  })
})

describe('棋譜記録 シーン配線 (#31 / #33 / #55)', () => {
  it('#31: BattleScene.finishKifu が winner/kind/scores/elapsedMs 最大値/両盤面/P1 ヘッダで確定する', () => {
    const scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1 = baseState(s => {
      s.mode = 'scoreAttack'
      s.difficulty = 'hard'
      s.score = 111
      s.elapsedMs = 100
    })
    const p2 = baseState(s => {
      s.difficulty = 'easy'
      s.score = 222
      s.elapsedMs = 350
    })
    scene.initWithStates(p1, p2)
    const record = scene.finishKifu(1, 'win')
    expect(record).not.toBeNull()
    expect(record!.battle).toBe(true)
    expect(record!.result).toEqual({
      kind: 'win',
      winner: 1,
      scores: [111, 222],
      elapsedMs: 350,
    })
    expect(record!.mode).toBe('scoreAttack')
    expect(record!.difficulty).toBe('hard')
    expect(record!.finalBoards).toHaveLength(2)
    expect(record!.finalBoards[0]).toEqual(encodeBoardRows(p1))
    expect(record!.finalBoards[1]).toEqual(encodeBoardRows(p2))
    scene.destroy()
  })

  it('#32/#33: 対戦の実プレイで garbageSent は実転送数、garbageDropped は実際に入った値、score は自分の加点', async () => {
    const scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const p1 = baseState(s => {
      s.board[9][0] = 3
      s.board[9][1] = 1
      s.board[9][2] = 1
      s.fallingBlock = {
        value: 2,
        col: 3,
        row: -2,
        velocity: 0,
        cells: [{ value: 2, dCol: 0, dRow: 0 }],
      }
    })
    const p2 = baseState(s => {
      s.fallingBlock = {
        value: 6,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 6, dCol: 0, dRow: 0 }],
      }
    })
    scene.initWithStates(p1, p2)
    scene.p1.tryHardDrop()
    await wait(200)
    scene.p2.tryHardDrop()
    await wait(200)
    const record = scene.finishKifu(0, 'win')!
    const m1 = record.moves.find(m => m.player === 0)!
    const m2 = record.moves.find(m => m.player === 1)!
    // P1: 4 個消去 (3+1+1+2=7、基本点 4²×20 = 320 点) → しきい値
    // ラダー (Issue #166) で実転送は 1 個、加点は自分の分のみ。
    expect(m1.cleared).toBe(4)
    expect(m1.garbageSent).toBe(1)
    expect(m1.score).toBe(p1.score)
    expect(m1.score).toBeGreaterThan(0)
    // P2: 受けた 1 個が自分のターン境界で列 0 に入り、盤面の値と一致する。
    expect(m2.garbageDropped).toEqual([[[p2.board[9][0], 0]]])
    expect(m2.score).toBe(p2.score)
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(true)
    scene.destroy()
  })

  it('#55: GameScene は initWithState で記録開始し、finishKifu は終端でのみ確定する', () => {
    const scene = new GameScene(null)
    const state = baseState()
    scene.initWithState(state)
    expect(scene.kifuRecorder.isRecording).toBe(true)
    // プレイ中 (status=playing) は null。
    expect(scene.finishKifu()).toBeNull()

    state.status = 'gameover'
    state.score = 432
    const record = scene.finishKifu()
    expect(record).not.toBeNull()
    expect(record!.result.kind).toBe('gameover')
    expect(record!.result.winner).toBeNull()
    expect(record!.result.scores).toEqual([432])
    expect(record!.battle).toBe(false)
    scene.destroy()
  })

  it('#55: GameScene のタイムアタック達成 (cleared) は kind=timeAttack / winner null / scores 1 要素', () => {
    const scene = new GameScene(null)
    const state = baseState(s => {
      s.mode = 'timeAttack'
    })
    scene.initWithState(state)
    state.status = 'cleared'
    state.score = 777
    const record = scene.finishKifu()
    expect(record).not.toBeNull()
    expect(record!.result.kind).toBe('timeAttack')
    expect(record!.result.winner).toBeNull()
    expect(record!.result.scores).toEqual([777])
    scene.destroy()
  })

  /** Issue #49 用: P2 は値 6 の単体ピース (列 4)、P1 は未落下で駐車。 */
  function kb49States(): { p1: GameState; p2: GameState } {
    const p1 = baseState()
    const p2 = baseState(s => {
      s.fallingBlock = {
        value: 6,
        col: 4,
        row: -2,
        velocity: 0,
        cells: [{ value: 6, dCol: 0, dRow: 0 }],
      }
    })
    return { p1, p2 }
  }

  function fireKey(key: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  }

  it('KB49-KF-01: キーボードで動かした P2 の手は player=1・移動後の列で記録され、検証を通る (Issue #49)', async () => {
    const scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
    const { p1, p2 } = kb49States()
    scene.initWithStates(p1, p2)
    const keyboard = new KeyboardManager()
    keyboard.attach(window)
    const unsub = scene.attachInputs(keyboard, null)

    fireKey('ArrowLeft') // P2: 列 4 → 3
    expect(p2.fallingBlock!.col).toBe(3)
    fireKey('ArrowUp') // P2: ハードドロップで固定
    await wait(200)

    const record = scene.finishKifu(0, 'win')!
    unsub()
    keyboard.detach()
    // P2 のピースは player=1 の手として、スポーン列 (4) ではなく
    // キーボードで移動した後の列 (3) でちょうど 1 手だけ記録される。
    const p2Moves = record.moves.filter(m => m.player === 1)
    expect(p2Moves).toHaveLength(1)
    expect(p2Moves[0].col).toBe(3)
    // P1 は何も落としていないので player=0 の手は無い (P2 のピースが
    // player=0 側に誤記録されてもいない)。
    expect(record.moves.filter(m => m.player === 0)).toEqual([])
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(true)
    scene.destroy()
  })

  it('KB49-KF-02: キーボード P2 と盤面直接呼び出し (タッチ経路の終端) の棋譜は player=1 の手が一致する (Issue #49)', async () => {
    async function play(
      drive: (scene: BattleScene) => void
    ): Promise<KifuRecord> {
      const scene = new BattleScene({}, null, { chainStepDelayMs: 0 })
      const { p1, p2 } = kb49States()
      scene.initWithStates(p1, p2)
      drive(scene)
      await wait(200)
      const record = scene.finishKifu(0, 'win')!
      scene.destroy()
      return record
    }

    const viaKeyboard = await play(scene => {
      const keyboard = new KeyboardManager()
      keyboard.attach(window)
      const unsub = scene.attachInputs(keyboard, null)
      fireKey('ArrowLeft')
      fireKey('ArrowUp')
      unsub()
      keyboard.detach()
    })
    const viaDirect = await play(scene => {
      // タッチハンドラが最終的に呼ぶのと同じ盤面 API。
      scene.p2.tryMove(-1)
      scene.p2.tryHardDrop()
    })

    const p2MovesOf = (r: KifuRecord) => r.moves.filter(m => m.player === 1)
    expect(p2MovesOf(viaKeyboard)).toHaveLength(1)
    // レコーダは入力元ではなく盤面イベントを見るため、両経路の手は
    // (piece / col / cells / score / お邪魔フィールドまで) 区別できない。
    expect(p2MovesOf(viaKeyboard)).toEqual(p2MovesOf(viaDirect))
  })
})

/**
 * Issue #363 の新規観点: 棋譜/リプレイ互換。
 *
 * 速落としの経路が長押し加速 (startFastFall/endFastFall) に一本化されても、
 * 棋譜の記録形式は従来通りであること: 長押し加速で落とした手は、自然
 * 落下で落とした同じ手と同一フィールド・同一値で記録され、リプレイ
 * 検証 (verifyKifu) を通る。既存棋譜の再生は ReplayScene 系の既存
 * テストが無変更で固定している。
 */
describe('棋譜記録の長押し加速互換 (Issue #363)', () => {
  async function playOneMove(useFastFall: boolean): Promise<KifuRecord> {
    const recorder = new KifuRecorder()
    const board = new PlayerBoard(
      {
        onChain: (cleared, level) =>
          recorder.recordChainStep(0, cleared, level),
        onPieceLocked: (cells, col, row) =>
          recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onNoOpLockSequence: (cells, col, row) =>
          recorder.recordLock(0, col, row, cells, board.getState()?.score ?? 0),
        onPieceSpawned: piece => {
          recorder.closePending(0, board.getState()?.score ?? 0)
          recorder.recordSpawn(0, queuedPieceToKifu(piece))
        },
        onGarbageDropped: placements =>
          recorder.recordGarbageDropped(0, placements),
      },
      null,
      { rng: () => 0, chainStepDelayMs: 0 }
    )
    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: {
        value: 4,
        col: 1,
        row: 3.5,
        velocity: 0,
        cells: [{ value: 4, dCol: 0, dRow: 0 }],
      },
      nextBlocks: [
        { shape: 'single', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
        { shape: 'single', cells: [{ value: 2, dCol: 0, dRow: 0 }] },
      ],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[9][0] = 3
    recorder.startGame({
      mode: gameModeOf(state),
      difficulty: gameDifficultyOf(state),
      battle: false,
      cols: state.cols,
      rows: state.rows,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-19T00:00:00.000Z',
    })
    board.initWithState(state)

    // 長押し加速の場合は着水済みの落下開始直後に押し始め、着地まで
    // 保持し続ける (endFastFall は呼ばない。着地で held は解除される)。
    if (useFastFall) board.startFastFall()
    const ticker = { deltaMS: 16 } as unknown as Parameters<
      PlayerBoard['update']
    >[0]
    for (let i = 0; i < 1000 && state.fallingBlock !== null; i++) {
      board.update(ticker)
    }
    await wait(150)
    for (let i = 0; i < 10; i++) board.update(ticker)

    const finalState = board.getState()!
    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [finalState.score],
        elapsedMs: 100,
      },
      [encodeBoardRows(finalState)]
    )
    board.destroy()
    return record
  }

  it('KF363-01: 長押し加速で落とした手は自然落下と同じフィールド・同じ値で記録され、リプレイ検証を通る', async () => {
    const natural = await playOneMove(false)
    const fastFall = await playOneMove(true)

    expect(natural.moves).toHaveLength(1)
    expect(fastFall.moves).toHaveLength(1)
    // フィールド集合が従来と同一で、値も一致する (落下経路は記録に
    // 残らない)。
    expect(Object.keys(fastFall.moves[0]).sort()).toEqual(
      Object.keys(natural.moves[0]).sort()
    )
    expect(fastFall.moves[0]).toEqual(natural.moves[0])
    expect(fastFall.format).toBe(natural.format)
    expect(fastFall.version).toBe(natural.version)

    // YAML 往復とリプレイ検証の両方を通る。
    expect(parseKifuYaml(serializeKifuYaml(fastFall))).toEqual(fastFall)
    const verification = await verifyKifu(fastFall)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
  })
})
