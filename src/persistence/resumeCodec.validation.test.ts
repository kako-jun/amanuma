/**
 * resumeCodec の網羅テスト (Issue #372、テスト設計書 A / B / I-08 / M 系)。
 *
 * 基本分 (A-01〜A-05、A-07、B-01〜B-03、B-06、B-08、B-09/B-10 の一部、
 * B-12(b)、B-13 の一部) は resumeCodec.test.ts が固定済み。本ファイルは
 * 残り: A-06 / A-08 / A-09 / A-10 / A-02 完全形、B-02 (v:0) / B-03 欠落形 /
 * B-04 / B-05 / B-06 対戦片側 / B-07 / B-09 全カーソル parametrize /
 * B-11 / B-12 (a)(c)(d)(e) / B-13 残部 / B-14、I-08、M-01 / M-04。
 * 期待結果は B 系すべて「throw せず null」。
 */
import { describe, expect, it } from 'vitest'
import {
  RESUME_MAX_CURSOR,
  deserializeResumeSave,
  normalizeResumeSaveStatusesToPaused,
  serializeResumeSave,
  type ResumeSave,
} from './resumeCodec'
import { deserializeGameState } from './gameStateCodec'
import { validateProblem } from '../game/problem'
import { KifuRecorder } from '../kifu/recorder'
import { KIFU_FORMAT, KIFU_VERSION } from '../kifu/types'
import type { GameState } from '../types/GameState'
import {
  RESUME_TEST_PROBLEM,
  makeBattleSave,
  makeKifuSnapshot,
  makeProblemBattleSave,
  makeProblemSingleSave,
  makeResumeState,
  makeSingleSave,
} from './resumeFixtures'

type Raw = Record<string, unknown>

/** serialize 済み save を生エンベロープとして取り出し、mutate して再 encode する。 */
function mutateEnvelope(save: ResumeSave, mutate: (env: Raw) => void): string {
  const env = JSON.parse(decodeURIComponent(serializeResumeSave(save))) as Raw
  mutate(env)
  return encodeURIComponent(JSON.stringify(env))
}

function saveOf(env: Raw): Raw {
  return env.save as Raw
}

describe('resumeCodec 往復の残部 (Issue #372)', () => {
  it('A-02 (完全形): board + dealt + scoreWithinMoves を含む problemSingle が往復する', () => {
    const save = makeProblemSingleSave()
    expect(save.problem.board).toBeDefined()
    expect(save.problem.goal.type).toBe('scoreWithinMoves')
    expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
  })

  it('A-06: serialize は決定的で、deserialize → serialize → deserialize が安定する', () => {
    const save = makeProblemBattleSave()
    const first = serializeResumeSave(save)
    expect(serializeResumeSave(save)).toBe(first)
    const once = deserializeResumeSave(first)
    expect(once).not.toBeNull()
    const twice = deserializeResumeSave(serializeResumeSave(once!))
    expect(twice).toEqual(once)
    expect(twice).toEqual(save)
  })

  it('A-07 (空集合): pendingSevenRunKeys が空配列でも往復する', () => {
    const save = makeProblemSingleSave()
    save.pendingSevenRunKeys = []
    const restored = deserializeResumeSave(serializeResumeSave(save))
    if (restored?.kind !== 'problemSingle') throw new Error('expected save')
    expect(restored.pendingSevenRunKeys).toEqual([])
  })

  it('A-08: serialize は引数を mutate せず、deserialize 結果の mutate は再読込に影響しない', () => {
    const save = makeProblemSingleSave()
    const before = JSON.stringify(save)
    const encoded = serializeResumeSave(save)
    expect(JSON.stringify(save)).toBe(before)

    const restored = deserializeResumeSave(encoded)
    if (restored?.kind !== 'problemSingle') throw new Error('expected save')
    restored.state.score = 999999
    restored.pendingSevenRunKeys.push('0,0,0')
    expect(deserializeResumeSave(encoded)).toEqual(save)
  })

  it('A-09: cols/rows 省略の問題は validateProblem の正規化済み定義として往復する', () => {
    const rawProblem = {
      version: 1,
      id: 'resume-normalize',
      seed: 'normalize-seed',
      goal: { type: 'make777' },
    }
    const validated = validateProblem(rawProblem)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    const save: ResumeSave = {
      kind: 'problemSingle',
      state: makeResumeState(),
      problem: rawProblem as never,
      sources: { pieceCalls: 0, garbageDraws: 0 },
      kifu: makeKifuSnapshot(false),
      lockedMoves: [],
      pendingSevenRunKeys: [],
    }
    const restored = deserializeResumeSave(serializeResumeSave(save))
    if (restored?.kind !== 'problemSingle') throw new Error('expected save')
    // 検証委譲により、復元値は正規化後 (cols/rows 補完済み) の定義になる。
    expect(restored.problem).toEqual(validated.value)
    expect(restored.problem.cols).toBe(restored.state.cols)
    expect(restored.problem.rows).toBe(restored.state.rows)
  })

  it('A-10: matchSeed = 0 とカーソル = 0 が往復する (上限側は A-03 / B-10)', () => {
    const save = makeBattleSave()
    save.matchSeed = 0
    save.cursors = { p1Piece: 0, p2Piece: 0, p1Garbage: 0, p2Garbage: 0 }
    expect(deserializeResumeSave(serializeResumeSave(save))).toEqual(save)
  })
})

describe('resumeCodec 棄却の残部 (Issue #372)', () => {
  it('B-02 (残部): v: 0 は null', () => {
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => (env.v = 0))
      )
    ).toBeNull()
  })

  it('B-03 (残部): save 欠落 / kind 欠落 / save が非オブジェクトは null', () => {
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => delete env.save)
      )
    ).toBeNull()
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => delete saveOf(env).kind)
      )
    ).toBeNull()
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => (env.save = 'single'))
      )
    ).toBeNull()
  })

  it('B-04: board 寸法が rows/cols と食い違う state は single / battle p2 とも全体が null', () => {
    const shortBoard = (env: Raw, key: string) => {
      const st = saveOf(env)[key] as Raw
      st.board = (st.board as unknown[]).slice(0, -1)
    }
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => shortBoard(env, 'state'))
      )
    ).toBeNull()
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeBattleSave(), env => shortBoard(env, 'p2'))
      )
    ).toBeNull()
    // 行長違い (cols 不一致) も棄却される。
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => {
          const st = saveOf(env).state as Raw
          const board = st.board as unknown[][]
          board[0] = board[0].slice(0, -1)
        })
      )
    ).toBeNull()
  })

  it('B-05: セル値 0 / 8、未知の status、負の score、nextBlocks 長不正はいずれも null', () => {
    const withBoardCell = (value: number): ResumeSave => {
      const state = makeResumeState()
      const board = state.board.map(row => [...row])
      board[9][0] = value as never
      return {
        kind: 'single',
        state: { ...state, board },
        kifu: makeKifuSnapshot(false),
      }
    }
    expect(
      deserializeResumeSave(serializeResumeSave(withBoardCell(0)))
    ).toBeNull()
    expect(
      deserializeResumeSave(serializeResumeSave(withBoardCell(8)))
    ).toBeNull()
    expect(
      deserializeResumeSave(
        serializeResumeSave({
          kind: 'single',
          state: makeResumeState({
            status: 'exploding' as GameState['status'],
          }),
          kifu: makeKifuSnapshot(false),
        })
      )
    ).toBeNull()
    expect(
      deserializeResumeSave(serializeResumeSave(makeSingleSave({ score: -1 })))
    ).toBeNull()
    expect(
      deserializeResumeSave(
        serializeResumeSave(
          makeSingleSave({
            nextBlocks: [makeResumeState().nextBlocks[0]],
          })
        )
      )
    ).toBeNull()
  })

  it('B-06 (対戦片側): battle は片側だけ終端でも全体が null、problemSingle の cleared も null', () => {
    const battle = makeBattleSave()
    battle.p2 = makeResumeState({ status: 'gameover' })
    expect(deserializeResumeSave(serializeResumeSave(battle))).toBeNull()

    const ps = makeProblemSingleSave()
    ps.state = makeResumeState({ status: 'cleared' })
    expect(deserializeResumeSave(serializeResumeSave(ps))).toBeNull()
  })

  it('B-07: validateProblem が落ちる problem (board/seed 無し・未知 goal・dealt 長不一致・値範囲外) は null', () => {
    const withProblem = (problem: unknown): string =>
      mutateEnvelope(makeProblemSingleSave(), env => {
        saveOf(env).problem = problem
      })
    const base = JSON.parse(JSON.stringify(RESUME_TEST_PROBLEM)) as Raw

    const noBoardNoSeed = { ...base }
    delete noBoardNoSeed.board
    delete noBoardNoSeed.seed
    expect(deserializeResumeSave(withProblem(noBoardNoSeed))).toBeNull()

    expect(
      deserializeResumeSave(
        withProblem({ ...base, goal: { type: 'unknownGoal' } })
      )
    ).toBeNull()

    expect(
      deserializeResumeSave(
        withProblem({
          ...base,
          dealt: [{ shape: 'domino', values: [1] }],
        })
      )
    ).toBeNull()

    expect(
      deserializeResumeSave(
        withProblem({
          ...base,
          dealt: [{ shape: 'single', values: [8] }],
        })
      )
    ).toBeNull()
  })

  it('B-09 (全カーソル parametrize): 4 カーソルいずれの欠落 / 負数 / 非整数 / NaN / 文字列も null', () => {
    const keys = ['p1Piece', 'p2Piece', 'p1Garbage', 'p2Garbage'] as const
    for (const key of keys) {
      expect(
        deserializeResumeSave(
          mutateEnvelope(makeBattleSave(), env => {
            delete (saveOf(env).cursors as Raw)[key]
          })
        ),
        `${key} 欠落`
      ).toBeNull()
      for (const bad of [-1, 1.5, '3']) {
        expect(
          deserializeResumeSave(
            mutateEnvelope(makeBattleSave(), env => {
              ;(saveOf(env).cursors as Raw)[key] = bad
            })
          ),
          `${key} = ${String(bad)}`
        ).toBeNull()
      }
      // NaN は JSON 化で null になるため、生オブジェクト側で直接差し替える。
      const save = makeBattleSave()
      save.cursors = { ...save.cursors, [key]: Number.NaN }
      expect(
        deserializeResumeSave(serializeResumeSave(save)),
        `${key} = NaN`
      ).toBeNull()
    }
  })

  it('B-08 (problemBattle): problem と p2 の寸法が食い違うと null', () => {
    const save = makeProblemBattleSave()
    // 自己整合な 6 列の p2 を作り、problem (5 列) との交叉不整合だけを残す。
    const wide = makeResumeState()
    wide.cols = 6
    wide.board = wide.board.map(row => [...row, null])
    save.p2 = wide
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('B-11: sources の欠落 / 負数 / 非整数は null (problemBattle は片側だけの欠落も)', () => {
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeProblemSingleSave(), env => {
          delete (saveOf(env).sources as Raw).pieceCalls
        })
      )
    ).toBeNull()
    const negative = makeProblemSingleSave()
    negative.sources = { pieceCalls: -1, garbageDraws: 0 }
    expect(deserializeResumeSave(serializeResumeSave(negative))).toBeNull()
    const fractional = makeProblemSingleSave()
    fractional.sources = { pieceCalls: 0, garbageDraws: 2.5 }
    expect(deserializeResumeSave(serializeResumeSave(fractional))).toBeNull()

    expect(
      deserializeResumeSave(
        mutateEnvelope(makeProblemBattleSave(), env => {
          delete ((saveOf(env).sources as Raw).p2 as Raw).garbageDraws
        })
      )
    ).toBeNull()
  })

  it('B-12 (a): header が無いのに pieces が空でない snapshot は null', () => {
    const kifu = makeKifuSnapshot(false)
    const save: ResumeSave = {
      kind: 'single',
      state: makeResumeState(),
      kifu: { ...kifu, header: null },
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('B-12 (c): currentPieceIndex が pieces 長以上 / -1 未満は null', () => {
    const base = makeKifuSnapshot(false)
    expect(base.pieces[0]).toHaveLength(1)
    for (const bad of [1, -2]) {
      const save: ResumeSave = {
        kind: 'single',
        state: makeResumeState(),
        kifu: { ...base, currentPieceIndex: [bad] },
      }
      expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
    }
  })

  it('B-12 (d): pending の pieceIndex が範囲外は null', () => {
    const rec = new KifuRecorder()
    const rows = Array.from({ length: 10 }, () => '.....')
    rec.startGame({
      mode: 'scoreAttack',
      difficulty: 'easy',
      battle: false,
      cols: 5,
      rows: 10,
      initialBoards: [rows],
      playedAt: '2026-12-20T00:00:00.000Z',
    })
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    const snap = rec.snapshot()
    expect(snap.pending[0]).not.toBeNull()
    const bad = {
      ...snap,
      pending: [{ ...snap.pending[0]!, pieceIndex: 99 }],
    }
    const save: ResumeSave = {
      kind: 'single',
      state: makeResumeState(),
      kifu: bad,
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('B-12 (e): sealed 配列長がプレイヤー数と不一致は null', () => {
    const single: ResumeSave = {
      kind: 'single',
      state: makeResumeState(),
      kifu: { ...makeKifuSnapshot(false), sealed: [false, false] },
    }
    expect(deserializeResumeSave(serializeResumeSave(single))).toBeNull()
    const battle: ResumeSave = {
      ...makeBattleSave(),
      kifu: { ...makeKifuSnapshot(true), sealed: [true] },
    }
    expect(deserializeResumeSave(serializeResumeSave(battle))).toBeNull()
  })

  it('B-13 (残部): lockedMoves のセル値範囲外 / オフセット範囲外は null', () => {
    const badValue = makeProblemSingleSave()
    badValue.lockedMoves = [
      { cells: [{ value: 8 as never, dCol: 0, dRow: 0 }], col: 2, row: 9 },
    ]
    expect(deserializeResumeSave(serializeResumeSave(badValue))).toBeNull()
    const badOffset = makeProblemSingleSave()
    badOffset.lockedMoves = [
      { cells: [{ value: 3, dCol: 3, dRow: 0 }], col: 2, row: 9 },
    ]
    expect(deserializeResumeSave(serializeResumeSave(badOffset))).toBeNull()
  })

  it('B-14: pendingSevenRunKeys が配列でない / 非文字列要素を含むと null', () => {
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeProblemSingleSave(), env => {
          saveOf(env).pendingSevenRunKeys = 'not-an-array'
        })
      )
    ).toBeNull()
    const badElement = makeProblemSingleSave()
    badElement.pendingSevenRunKeys = [42 as never]
    expect(deserializeResumeSave(serializeResumeSave(badElement))).toBeNull()
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeProblemBattleSave(), env => {
          ;(saveOf(env).pendingSevenRunKeys as Raw).p1 = [null]
        })
      )
    ).toBeNull()
  })
})

describe('棋譜 snapshot の交叉検証 (Issue #372 レビュー SHOULD-1)', () => {
  it('finished !== null の棋譜 snapshot を含む save は null (codec 側の受理条件)', () => {
    const rec = new KifuRecorder()
    const rows = Array.from({ length: 10 }, () => '.....')
    rec.startGame({
      mode: 'scoreAttack',
      difficulty: 'easy',
      battle: false,
      cols: 5,
      rows: 10,
      initialBoards: [rows],
      playedAt: '2026-12-20T00:00:00.000Z',
    })
    rec.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })
    rec.recordLock(0, 2, 9, [{ value: 3, dCol: 0, dRow: 0 }], 0)
    rec.finish(
      { kind: 'gameover', winner: null, scores: [30], elapsedMs: 2000 },
      [rows]
    )
    const finishedSnap = rec.snapshot()
    expect(finishedSnap.finished).not.toBeNull()
    const save: ResumeSave = {
      kind: 'single',
      state: makeResumeState(),
      kifu: finishedSnap,
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('kifu header の cols/rows が state と食い違う save は null', () => {
    // cols: 自己整合な 6 列 state に対し header は 5 列のまま。
    const wide = makeResumeState()
    wide.cols = 6
    wide.board = wide.board.map(row => [...row, null])
    const wideSave: ResumeSave = {
      kind: 'single',
      state: wide,
      kifu: makeKifuSnapshot(false),
    }
    expect(deserializeResumeSave(serializeResumeSave(wideSave))).toBeNull()
    // rows: header.rows だけを 9 にずらす (state は 10 行)。
    expect(
      deserializeResumeSave(
        mutateEnvelope(makeSingleSave(), env => {
          ;(saveOf(env).kifu as Raw).header = {
            ...((saveOf(env).kifu as Raw).header as Raw),
            rows: 9,
          }
        })
      )
    ).toBeNull()
  })

  it('battle の p1 ↔ p2 寸法不一致は、header 無し snapshot でも null', () => {
    const save = makeBattleSave()
    const wide = makeResumeState()
    wide.cols = 6
    wide.board = wide.board.map(row => [...row, null])
    save.p2 = wide
    save.kifu = {
      header: null,
      pieces: [],
      moves: [],
      currentPieceIndex: [],
      pending: [],
      sealed: [],
      finished: null,
    }
    expect(deserializeResumeSave(serializeResumeSave(save))).toBeNull()
  })

  it('initialBoards の形状 (行数不足 / 行長不一致) は null', () => {
    const withBoards = (boards: string[][]): string =>
      mutateEnvelope(makeSingleSave(), env => {
        ;((saveOf(env).kifu as Raw).header as Raw).initialBoards = boards
      })
    const good = Array.from({ length: 10 }, () => '.....')
    expect(deserializeResumeSave(withBoards([good.slice(0, 9)]))).toBeNull()
    const shortRow = good.map((row, i) => (i === 3 ? '....' : row))
    expect(deserializeResumeSave(withBoards([shortRow]))).toBeNull()
    // 対照: はみ出し行ぶん多い行数 (rows 超) は受理される。
    const withOverflow = ['.....', ...good]
    expect(deserializeResumeSave(withBoards([withOverflow]))).not.toBeNull()
  })
})

describe('復元時の status 正規化 (Issue #372 レビュー MUST-1)', () => {
  it('playing で保存された 4 variant の save が paused で復元される', () => {
    const originals = [
      makeSingleSave(),
      makeProblemSingleSave(),
      makeBattleSave(),
      makeProblemBattleSave(),
    ]
    for (const save of originals) {
      // codec 往復で得た独立コピーを正規化する (main の復元経路と同じ)。
      const loaded = deserializeResumeSave(serializeResumeSave(save))
      expect(loaded).not.toBeNull()
      normalizeResumeSaveStatusesToPaused(loaded!)
      const states =
        loaded!.kind === 'single' || loaded!.kind === 'problemSingle'
          ? [loaded!.state]
          : [loaded!.p1, loaded!.p2]
      for (const state of states) expect(state.status).toBe('paused')
    }
    // 保存時の正規化はしない: 元オブジェクト (ライブ相当) は不変。
    for (const save of originals) {
      const states =
        save.kind === 'single' || save.kind === 'problemSingle'
          ? [save.state]
          : [save.p1, save.p2]
      for (const state of states) expect(state.status).toBe('playing')
    }
  })

  it('B-10 (追従): カーソル上限は 100,000 で、上限ちょうどは受理・超過は棄却 (sources も同じ上限)', () => {
    expect(RESUME_MAX_CURSOR).toBe(100_000)
    const atMax = makeProblemSingleSave()
    atMax.sources = {
      pieceCalls: RESUME_MAX_CURSOR,
      garbageDraws: RESUME_MAX_CURSOR,
    }
    expect(deserializeResumeSave(serializeResumeSave(atMax))).not.toBeNull()
    const over = makeProblemSingleSave()
    over.sources = { pieceCalls: RESUME_MAX_CURSOR + 1, garbageDraws: 0 }
    expect(deserializeResumeSave(serializeResumeSave(over))).toBeNull()
  })
})

describe('形式の分離 (Issue #372)', () => {
  it('I-08: problemBattle は battle 用 cursors を持たずに往復し、battle は cursors 欠落で棄却される', () => {
    const pb = makeProblemBattleSave()
    expect('cursors' in pb).toBe(false)
    const encoded = serializeResumeSave(pb)
    expect(decodeURIComponent(encoded)).not.toContain('"cursors"')
    expect(deserializeResumeSave(encoded)).toEqual(pb)

    expect(
      deserializeResumeSave(
        mutateEnvelope(makeBattleSave(), env => delete saveOf(env).cursors)
      )
    ).toBeNull()
  })

  it('M-01: resume save 文字列は GameState として受理されない (形式の混線なし)', () => {
    expect(
      deserializeGameState(serializeResumeSave(makeSingleSave()))
    ).toBeNull()
    expect(
      deserializeGameState(serializeResumeSave(makeBattleSave()))
    ).toBeNull()
  })

  it('M-04: 棋譜ファイル形式は format / version 1 のまま (snapshot はセーブ内部表現)', () => {
    expect(KIFU_FORMAT).toBe('amanuma-kifu')
    expect(KIFU_VERSION).toBe(1)
  })
})
