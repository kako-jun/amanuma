/**
 * 棋譜モジュールのテスト (Issue #168)。
 *
 * - YAML 往復 (record → YAML → parse → deep-equal)
 * - 不正 YAML の拒否 (KifuParseError)
 * - Markdown レンダリングの要点
 * - リプレイ: 手構築した対戦を再シミュレーションし、記録した結果と
 *   一致すること (決定性の検証)
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { GameState } from '../types/GameState'
import { createEmptyBoard } from '../types/GameState'
import { countSevens, findLandingRow, lockFallingBlock } from '../game/board'
import {
  garbageCountForMoveScore,
  runChain,
  settleAfterLock,
} from '../game/ChainRunner'
import { encodeBoardRows } from './boardCodec'
import { dropGarbageValues } from '../game/garbage'
import { isTimeAttackCleared } from '../game/mode'
import type { BlockValue, PieceCell } from '../types/GameState'
import type { KifuPiece } from './types'
import { KifuRecorder } from './recorder'
import { renderKifuMarkdown } from './markdown'
import { simulateKifu, verifyKifu } from './replay'
import { KifuParseError, parseKifuYaml, serializeKifuYaml } from './yaml'
import type { KifuRecord } from './types'

function sampleRecord(): KifuRecord {
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt: '2026-12-12T01:30:00.000Z',
    mode: 'scoreAttack',
    difficulty: 'normal',
    versus: true,
    cols: 5,
    rows: 10,
    initialBoards: [
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '34...',
      ],
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '...56',
      ],
    ],
    pieces: [
      [
        { shape: 'single', cells: [[3, 0, 0]] },
        {
          shape: 'domino',
          cells: [
            [6, 0, 0],
            [1, 1, 0],
          ],
        },
      ],
      [{ shape: 'single', cells: [[2, 0, 0]] }],
    ],
    moves: [
      {
        player: 0,
        piece: 0,
        col: 2,
        row: 9,
        cells: [[3, 0, 0]],
        cleared: 2,
        chains: 1,
        score: 70,
        garbageSent: 0,
        garbageDropped: [],
      },
      {
        player: 1,
        piece: 0,
        col: 0,
        row: 9,
        cells: [[2, 0, 0]],
        cleared: 0,
        chains: 0,
        score: 0,
        garbageSent: 0,
        garbageDropped: [[[4, 0]]],
      },
    ],
    result: { kind: 'win', winner: 0, scores: [70, 0], elapsedMs: 45230 },
    finalBoards: [
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
      ],
      [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '4..56',
      ],
    ],
  }
}

describe('棋譜 YAML', () => {
  it('往復で deep-equal になる', () => {
    const record = sampleRecord()
    const parsed = parseKifuYaml(serializeKifuYaml(record))
    expect(parsed).toEqual(record)
  })

  it('空の着手・空のピースリストでも往復できる', () => {
    const record = sampleRecord()
    record.moves = []
    record.pieces = [[], []]
    const parsed = parseKifuYaml(serializeKifuYaml(record))
    expect(parsed).toEqual(record)
  })

  it('バージョン違いを拒否する', () => {
    const yaml = serializeKifuYaml(sampleRecord()).replace(
      'version: 1',
      'version: 2'
    )
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  })

  it('壊れた入力を拒否する', () => {
    expect(() => parseKifuYaml('')).toThrow(KifuParseError)
    expect(() => parseKifuYaml('format: amanuma-kifu\n')).toThrow(
      KifuParseError
    )
    expect(() =>
      parseKifuYaml(serializeKifuYaml(sampleRecord()).replace('34...', '34..'))
    ).toThrow(KifuParseError)
    expect(() =>
      parseKifuYaml(
        serializeKifuYaml(sampleRecord()).replace('cleared: 2', 'cleared: x')
      )
    ).toThrow(KifuParseError)
  })
})

describe('棋譜 Markdown', () => {
  it('見出し・着手・最終盤面を含む', () => {
    const md = renderKifuMarkdown(sampleRecord())
    expect(md).toContain('# アマヌマ棋譜')
    expect(md).toContain('スコアアタック')
    expect(md).toContain('P1 の勝ち')
    expect(md).toContain('初期盤面 (P1)')
    expect(md).toContain('最終盤面 (P2)')
    expect(md).toContain('2個消去 / 1連鎖 / +70点')
  })
})

describe('棋譜リプレイ', () => {
  it('実プレイと同じ純粋関数の列で作った対戦を正確に再現する', async () => {
    // 実プレイ相当の手順で局面を進め、その観測から棋譜を組み立てる。
    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: null,
      nextBlocks: [],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[9][0] = 3

    const recorder = new KifuRecorder()
    recorder.startGame({
      mode: 'scoreAttack',
      difficulty: 'easy',
      versus: false,
      cols: 5,
      rows: 10,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-12T01:30:00.000Z',
    })
    recorder.recordSpawn(0, { shape: 'single', cells: [[3, 0, 0]] })

    // 1 手目: 3 を 2 列目に置く (3+4 は消えず、3 は残る)。
    state.fallingBlock = {
      value: 3,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [{ value: 3, dCol: 0, dRow: 0 }],
    }
    const landing = findLandingRow(state)!
    state.fallingBlock.row = landing
    recorder.recordLock(
      0,
      2,
      landing,
      [{ value: 3, dCol: 0, dRow: 0 }],
      state.score
    )
    const locked = lockFallingBlock(state)!
    await settleAfterLock(state, locked, { gravityStepDelayMs: 0 })
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) =>
        recorder.recordChainStep(0, positions.size, level),
    })
    recorder.recordSpawn(0, { shape: 'single', cells: [[4, 0, 0]] })

    // 2 手目: 4 を 2 列目に置くと 3+4=7 で消える。
    state.fallingBlock = {
      value: 4,
      col: 2,
      row: -2,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    const landing2 = findLandingRow(state)!
    state.fallingBlock.row = landing2
    recorder.recordLock(
      0,
      2,
      landing2,
      [{ value: 4, dCol: 0, dRow: 0 }],
      state.score
    )
    const locked2 = lockFallingBlock(state)!
    await settleAfterLock(state, locked2, { gravityStepDelayMs: 0 })
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) =>
        recorder.recordChainStep(0, positions.size, level),
    })

    const record = recorder.finish(
      {
        kind: 'gameover',
        winner: null,
        scores: [state.score],
        elapsedMs: 1000,
      },
      [encodeBoardRows(state)]
    )

    expect(record.moves).toHaveLength(2)
    expect(record.moves[1].cleared).toBe(2)
    expect(record.moves[1].score).toBeGreaterThan(0)

    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)

    const sim = await simulateKifu(record)
    expect(sim.snapshots).toHaveLength(2)
    expect(encodeBoardRows(sim.finalStates[0])).toEqual(record.finalBoards[0])
  })

  it('記録を改竄すると検証で不一致になる', async () => {
    const record = sampleRecord()
    record.moves[0].score = 9999
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(false)
    expect(verification.mismatches.some(m => m.field === 'score')).toBe(true)
  })
})

// ----------------------------------------------------------------------
// 観点 #4〜#9: YAML 往復の拡張
// ----------------------------------------------------------------------

const EMPTY_BOARD = Array.from({ length: 10 }, () => '.....')

function minimalRecord(overrides: Partial<KifuRecord> = {}): KifuRecord {
  const versus = overrides.versus ?? false
  const boards = versus ? [EMPTY_BOARD, EMPTY_BOARD] : [EMPTY_BOARD]
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt: '2026-12-12T01:30:00.000Z',
    mode: 'scoreAttack',
    difficulty: 'normal',
    versus,
    cols: 5,
    rows: 10,
    initialBoards: boards,
    pieces: versus ? [[], []] : [[]],
    moves: [],
    result: {
      kind: versus ? 'win' : 'gameover',
      winner: versus ? 0 : null,
      scores: versus ? [0, 0] : [0],
      elapsedMs: 0,
    },
    finalBoards: boards,
    ...overrides,
  }
}

describe('棋譜 YAML 往復の拡張 (#4〜#9)', () => {
  it('#4: 5 形状すべてが pieces と move cells の両方で往復する', () => {
    const shapes: KifuPiece[] = [
      { shape: 'single', cells: [[7, 0, 0]] },
      {
        shape: 'domino',
        cells: [
          [6, 0, 0],
          [1, 1, 0],
        ],
      },
      {
        shape: 'l',
        cells: [
          [2, 0, 0],
          [3, 0, 1],
          [4, 1, 1],
        ],
      },
      {
        shape: 'j',
        cells: [
          [5, 0, 0],
          [1, 0, 1],
          [2, -1, 1],
        ],
      },
      {
        shape: 'straight',
        cells: [
          [3, 0, 0],
          [4, 1, 0],
          [5, 2, 0],
        ],
      },
    ]
    const record = minimalRecord({
      pieces: [shapes],
      moves: shapes.map((p, i) => ({
        player: 0,
        piece: i,
        col: i,
        row: 9,
        cells: p.cells,
        cleared: 0,
        chains: 0,
        score: 0,
        garbageSent: 0,
        garbageDropped: [],
      })),
    })
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
  })

  it('#5: はみ出し行を持つ盤面 (疎な "." 含む) が initialBoards / finalBoards で往復する', () => {
    const overflowBoard = ['....7', '.....', '2....', ...EMPTY_BOARD]
    const record = minimalRecord({
      initialBoards: [overflowBoard],
      finalBoards: [overflowBoard.slice(1)],
    })
    expect(record.initialBoards[0]).toHaveLength(13)
    const parsed = parseKifuYaml(serializeKifuYaml(record))
    expect(parsed).toEqual(record)
  })

  it('#6: 端の値 (値 7 / 負オフセット / お邪魔 1 と 6 / winner null / 0 値) が往復する', () => {
    const record = minimalRecord({
      versus: true,
      pieces: [
        [{ shape: 'single', cells: [[7, 0, 0]] }],
        [{ shape: 'single', cells: [[1, 0, 0]] }],
      ],
      moves: [
        {
          player: 0,
          piece: 0,
          col: 0,
          row: 9,
          cells: [[7, -1, -2]],
          cleared: 0,
          chains: 0,
          score: 0,
          garbageSent: 0,
          garbageDropped: [[[1, 0]]],
        },
        {
          player: 1,
          piece: 0,
          col: 4,
          row: 9,
          cells: [[1, 0, 0]],
          cleared: 0,
          chains: 0,
          score: 0,
          garbageSent: 0,
          garbageDropped: [[[6, 4]]],
        },
      ],
      result: { kind: 'win', winner: null, scores: [0, 0], elapsedMs: 0 },
    })
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
  })

  it('#7: モード / 難易度 / 結果種別の行列が往復する', () => {
    const combos: Partial<KifuRecord>[] = [
      { mode: 'timeAttack', difficulty: 'easy' },
      {
        mode: 'timeAttack',
        difficulty: 'hard',
        result: { kind: 'timeAttack', winner: null, scores: [0], elapsedMs: 5 },
      },
      {
        mode: 'scoreAttack',
        difficulty: 'hard',
        versus: true,
        result: { kind: 'win', winner: 1, scores: [3, 4], elapsedMs: 5 },
      },
      {
        mode: 'scoreAttack',
        difficulty: 'normal',
        versus: true,
        result: { kind: 'lose', winner: 0, scores: [3, 4], elapsedMs: 5 },
      },
      {
        mode: 'timeAttack',
        difficulty: 'easy',
        versus: true,
        result: { kind: 'timeAttack', winner: 0, scores: [3, 4], elapsedMs: 5 },
      },
    ]
    for (const combo of combos) {
      const record = minimalRecord(combo)
      expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
    }
  })

  it('#7b: 旧モード puzzle の棋譜は timeAttack へ読み替えて受理する (Issue #148 移行)', () => {
    const yaml = serializeKifuYaml(minimalRecord()).replace(
      'mode: scoreAttack',
      'mode: puzzle'
    )
    const parsed = parseKifuYaml(yaml)
    expect(parsed.mode).toBe('timeAttack')
    // 読み替え後は現行モードで再シリアライズされる (往復で安定)。
    expect(serializeKifuYaml(parsed)).toContain('mode: timeAttack')
  })

  it('#8: 再シリアライズがバイト安定 (serialize(parse(serialize(r))) === serialize(r))', () => {
    for (const record of [sampleRecord(), minimalRecord({ versus: true })]) {
      const once = serializeKifuYaml(record)
      const twice = serializeKifuYaml(parseKifuYaml(once))
      expect(twice).toBe(once)
    }
  })

  it('TC-193-K-02: 対戦レコードの YAML はリテラル行「versus: true」を含み、手書き YAML リテラルの「versus: true」も読み戻せる (Issue #193)', () => {
    const record = minimalRecord({ versus: true })
    const yaml = serializeKifuYaml(record)
    // ワイヤ形式の固定: 行単位でちょうど `versus: true` が現れる。
    expect(yaml.split('\n')).toContain('versus: true')

    // シリアライザ由来でない手書きリテラル (盤面行は空盤面 10 行を
    // 両プレイヤー・初期/最終で共用する) でも `versus: true` が
    // boolean として読み戻せ、レコード全体が一致する。
    const boardRows = '      - "....."\n'.repeat(10)
    const boards = (label: string): string =>
      `${label}:\n  - player: 0\n    board:\n${boardRows}  - player: 1\n    board:\n${boardRows}`
    const literal = [
      'format: amanuma-kifu',
      'version: 1',
      'playedAt: "2026-12-12T01:30:00.000Z"',
      'mode: scoreAttack',
      'difficulty: normal',
      'versus: true',
      'cols: 5',
      'rows: 10',
      boards('initialBoards').trimEnd(),
      'pieces:',
      '  - player: 0',
      '    list: []',
      '  - player: 1',
      '    list: []',
      'moves: []',
      'result:',
      '  kind: win',
      '  winner: 0',
      '  scores: [0, 0]',
      '  elapsedMs: 0',
      boards('finalBoards').trimEnd(),
      '',
    ].join('\n')
    expect(literal.split('\n')).toContain('versus: true')
    const parsed = parseKifuYaml(literal)
    expect(parsed.versus).toBe(true)
    expect(parsed).toEqual(record)
  })

  it('#9: 着手なし + ピースあり、および非対称なプレイヤー別ピースリストが往復する', () => {
    const record = minimalRecord({
      versus: true,
      pieces: [
        [
          { shape: 'single', cells: [[3, 0, 0]] },
          { shape: 'single', cells: [[4, 0, 0]] },
          { shape: 'single', cells: [[5, 0, 0]] },
        ],
        [{ shape: 'single', cells: [[6, 0, 0]] }],
      ],
      moves: [],
    })
    expect(parseKifuYaml(serializeKifuYaml(record))).toEqual(record)
  })
})

// ----------------------------------------------------------------------
// 観点 #11〜#17: Markdown の詳細
// ----------------------------------------------------------------------

describe('棋譜 Markdown の詳細 (#11〜#17)', () => {
  it('#11: 見出し行 (日時 / 難易度ラベル / バトル / スコア / 経過時間)', () => {
    const md = renderKifuMarkdown(sampleRecord())
    expect(md).toContain('- 日時: 2026-12-12T01:30:00.000Z')
    expect(md).toContain('難易度: ふつう')
    expect(md).toContain('/ バトル')
    expect(md).not.toContain('対戦')
    expect(md).toContain('- スコア: P1 70 / P2 0')
    expect(md).toContain('- 経過時間: 45230ms')
  })

  it('#11: シングルのスコア行には P 表記が付かない', () => {
    const record = minimalRecord({
      result: { kind: 'gameover', winner: null, scores: [123], elapsedMs: 7 },
    })
    const md = renderKifuMarkdown(record)
    expect(md).toContain('- スコア: 123')
    expect(md).toContain('/ シングル')
  })

  it('TC-193-K-01: シングル (非対戦) のモード行は末尾が「/ シングル」で、本文に バトル / 対戦 を含まない (Issue #193)', () => {
    const md = renderKifuMarkdown(minimalRecord())
    const modeLine = md.split('\n').find(l => l.startsWith('- モード:'))
    expect(modeLine).toBeDefined()
    expect(modeLine?.endsWith('/ シングル')).toBe(true)
    expect(md).not.toContain('バトル')
    expect(md).not.toContain('対戦')
  })

  it('#12: 着手は 1 手 1 行で順序・プレイヤー・形状・列・結果を含む', () => {
    const md = renderKifuMarkdown(sampleRecord())
    const moveLines = md.split('\n').filter(l => l.includes(' を '))
    expect(moveLines).toHaveLength(2)
    expect(moveLines[0]).toContain('1. P1 single(3) を 2 列目に配置')
    expect(moveLines[0]).toContain('2個消去 / 1連鎖 / +70点')
    expect(moveLines[1]).toContain('2. P2 single(2) を 0 列目に配置')
  })

  it('#13: 消去なしの手は 消去なし / +0点 と出る', () => {
    const md = renderKifuMarkdown(sampleRecord())
    const moveLines = md.split('\n').filter(l => l.includes(' を '))
    expect(moveLines[1]).toContain('消去なし / +0点')
  })

  it('#14: お邪魔注記は対戦でお邪魔が発生した手にだけ付く', () => {
    const withGarbage = renderKifuMarkdown(sampleRecord())
    const lines = withGarbage.split('\n').filter(l => l.includes(' を '))
    expect(lines[0]).not.toContain('お邪魔')
    expect(lines[1]).toContain('お邪魔 送信0 落下[4@0列]')

    const noGarbage = sampleRecord()
    noGarbage.moves[1].garbageDropped = []
    expect(renderKifuMarkdown(noGarbage)).not.toContain('お邪魔')

    const single = minimalRecord({
      pieces: [[{ shape: 'single', cells: [[3, 0, 0]] }]],
      moves: [
        {
          player: 0,
          piece: 0,
          col: 0,
          row: 9,
          cells: [[3, 0, 0]],
          cleared: 0,
          chains: 0,
          score: 0,
          garbageSent: 0,
          garbageDropped: [[[4, 0]]],
        },
      ],
    })
    expect(renderKifuMarkdown(single)).not.toContain('お邪魔')
  })

  it('#15: 盤面はコードフェンス内に verbatim で出る (対戦は (P1)/(P2)、シングルは無印)', () => {
    const md = renderKifuMarkdown(sampleRecord())
    expect(md).toContain('### 初期盤面 (P1)')
    expect(md).toContain('### 最終盤面 (P2)')
    expect(md).toContain(
      '```\n.....\n.....\n.....\n.....\n.....\n.....\n.....\n.....\n.....\n34...\n```'
    )

    const single = renderKifuMarkdown(minimalRecord())
    expect(single).toContain('### 初期盤面\n')
    expect(single).toContain('### 最終盤面\n')
    expect(single).not.toContain('(P1)')
  })

  it('#16: 着手なしレコードは (着手なし) と見出し・盤面を出す', () => {
    const md = renderKifuMarkdown(minimalRecord())
    expect(md).toContain('(着手なし)')
    expect(md).toContain('# アマヌマ棋譜')
    expect(md).toContain('### 初期盤面')
    expect(md).toContain('### 最終盤面')
  })

  it('#17: 結果表記のバリエーション', () => {
    const vsTimeAttack = minimalRecord({
      versus: true,
      result: { kind: 'timeAttack', winner: 1, scores: [0, 9], elapsedMs: 1 },
    })
    expect(renderKifuMarkdown(vsTimeAttack)).toContain(
      '- 結果: お題クリア — P2 の勝ち'
    )
    const singleTimeAttack = minimalRecord({
      mode: 'timeAttack',
      result: { kind: 'timeAttack', winner: null, scores: [9], elapsedMs: 1 },
    })
    expect(renderKifuMarkdown(singleTimeAttack)).toContain('- 結果: お題クリア')
    expect(renderKifuMarkdown(minimalRecord())).toContain(
      '- 結果: ゲームオーバー'
    )
    const vsNoWinner = minimalRecord({
      versus: true,
      result: { kind: 'win', winner: null, scores: [0, 0], elapsedMs: 1 },
    })
    expect(renderKifuMarkdown(vsNoWinner)).toContain('- 結果: 勝者なし')
  })
})

// ----------------------------------------------------------------------
// 観点 #20〜#28: リプレイ (実プレイ相当の手順で組み立てた棋譜)
// ----------------------------------------------------------------------

interface ScriptMove {
  player: number
  piece: KifuPiece
  col: number
  garbageDropped?: BlockValue[]
}

/**
 * 実プレイと同じ純粋関数の列 (着地 → ロック → settle → 連鎖 →
 * お邪魔落下 → 連鎖) で局面を進めながら KifuRecorder で記録する。
 */
async function buildPlayedRecord(opts: {
  versus: boolean
  mode?: KifuRecord['mode']
  difficulty?: KifuRecord['difficulty']
  fill: (state: GameState, player: number) => void
  moves: ScriptMove[]
  kind: KifuRecord['result']['kind']
  winner: number | null
}): Promise<{ record: KifuRecord; states: GameState[] }> {
  const playerCount = opts.versus ? 2 : 1
  const states: GameState[] = []
  for (let p = 0; p < playerCount; p++) {
    const s: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: null,
      nextBlocks: [],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: opts.mode ?? 'scoreAttack',
      difficulty: opts.difficulty ?? 'normal',
      elapsedMs: 0,
    }
    opts.fill(s, p)
    states.push(s)
  }
  const recorder = new KifuRecorder()
  recorder.startGame({
    mode: opts.mode ?? 'scoreAttack',
    difficulty: opts.difficulty ?? 'normal',
    versus: opts.versus,
    cols: 5,
    rows: 10,
    initialBoards: states.map(s => encodeBoardRows(s)),
    playedAt: '2026-12-12T01:30:00.000Z',
  })
  const spawned = Array.from({ length: playerCount }, () => false)
  for (const move of opts.moves) {
    const state = states[move.player]
    if (spawned[move.player]) {
      recorder.closePending(move.player, state.score)
    }
    spawned[move.player] = true
    recorder.recordSpawn(move.player, move.piece)
    const cells: PieceCell[] = move.piece.cells.map(([value, dCol, dRow]) => ({
      value,
      dCol,
      dRow,
    }))
    state.fallingBlock = {
      value: cells[0].value,
      col: move.col,
      row: -2,
      velocity: 0,
      cells,
    }
    state.fallingBlock.row = findLandingRow(state)!
    recorder.recordLock(
      move.player,
      move.col,
      Math.round(state.fallingBlock.row),
      cells,
      state.score
    )
    // タイムアタックのクリア判定ゲート (Issue #148): PlayerBoard と
    // 同じく固定前の盤面の 7 の個数を保持する。countSevens は落下中
    // ピースを数えないため、固定直前に取れば実プレイと一致する。
    const sevensAtSequenceStart = countSevens(state)
    const scoreBefore = state.score
    const locked = lockFallingBlock(state)!
    await settleAfterLock(state, locked, { gravityStepDelayMs: 0 })
    const onClear = (positions: Set<number>, level: number): void => {
      recorder.recordChainStep(move.player, positions.size, level)
    }
    const chainOpts = {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear,
    }
    await runChain(state, chainOpts)
    // Issue #148: 777 は通常の消去 (連鎖は打ち切らない)。クリアは
    // 連鎖完了後 (と settle 後) に「盤面の 7 が 0」で判定し、連鎖
    // 完了時点でクリアしていればお邪魔落下へ進まない。
    const clearedNow = (): boolean =>
      sevensAtSequenceStart > 0 && isTimeAttackCleared(state)
    let remaining = clearedNow() ? [] : [...(move.garbageDropped ?? [])]
    for (let attempt = 0; attempt < remaining.length + 1; attempt++) {
      if (remaining.length === 0) break
      const dropped = dropGarbageValues(state, remaining)
      remaining = dropped.unplaced
      if (dropped.placedValues.length === 0) break
      recorder.recordGarbageDropped(move.player, dropped.placements)
      await runChain(state, chainOpts)
    }
    // お邪魔送信 (Issue #166): ステップごとではなく、手全体の合計
    // スコア (初期連鎖 + お邪魔 settle の連鎖) をしきい値ラダーで
    // 1 回だけ換算して記録する (実プレイの flushMoveGarbage と同じ)。
    if (opts.versus) {
      recorder.recordGarbageSent(
        move.player,
        garbageCountForMoveScore(state.score - scoreBefore)
      )
    }
  }
  const record = recorder.finish(
    {
      kind: opts.kind,
      winner: opts.winner,
      scores: states.map(s => s.score),
      elapsedMs: 1234,
    },
    states.map(s => encodeBoardRows(s))
  )
  return { record, states }
}

const SINGLE_3: KifuPiece = { shape: 'single', cells: [[3, 0, 0]] }

async function versusRecord(): Promise<KifuRecord> {
  const { record } = await buildPlayedRecord({
    versus: true,
    fill: (s, p) => {
      if (p === 0) {
        s.board[9][0] = 3
        s.board[9][1] = 1
        s.board[9][2] = 1
      }
    },
    moves: [
      { player: 0, piece: { shape: 'single', cells: [[2, 0, 0]] }, col: 3 },
      {
        player: 1,
        piece: { shape: 'single', cells: [[6, 0, 0]] },
        col: 4,
        garbageDropped: [4],
      },
    ],
    kind: 'win',
    winner: 0,
  })
  return record
}

describe('棋譜リプレイ 対戦 (#20〜#22)', () => {
  it('#20: 対戦棋譜が検証を通り、両者の最終盤面が finalBoards と一致する', async () => {
    const record = await versusRecord()
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    const sim = await simulateKifu(record)
    for (let p = 0; p < 2; p++) {
      expect(encodeBoardRows(sim.finalStates[p])).toEqual(record.finalBoards[p])
    }
    expect(record.finalBoards[1][9]).toBe('4...6')
  })

  it('#21: garbageSent は 1 手合計スコアのしきい値ラダー (Issue #166) で再現される', async () => {
    const record = await versusRecord()
    // P1 の手: 3+1+1+2 = 7 を 4 個で消去 → 基本点 4²×20 = 320 点。
    // ラダー (200 で 1 個目、1000 で 2 個目) により garbageSent = 1。
    // 旧ルール (ステップごと floor(消去数/3)) でも 1 になる数値だが、
    // スコアは新式の 320 で固定し、ラダー換算であることを #21b で切り分ける。
    expect(record.moves[0].cleared).toBe(4)
    expect(record.moves[0].score).toBe(320)
    expect(record.moves[0].garbageSent).toBe(1)
    expect(record.moves[1].garbageSent).toBe(0)
    const sim = await simulateKifu(record)
    expect(sim.computedOutcomes.map(o => o.garbageSent)).toEqual([1, 0])
  })

  it('#21b: ラダーの境界 — 180 点 (3 個消去) では送らず、777 (600 点) では 1 個送る', async () => {
    // 3 個消去 (基本点 3²×20 = 180) は最初のしきい値 200 に届かない。
    // 旧ルール floor(3/3) = 1 と結果が分かれるケースでラダーを固定する。
    const small = await buildPlayedRecord({
      versus: true,
      fill: (s, p) => {
        if (p === 0) {
          s.board[9][0] = 3
          s.board[9][1] = 2
        }
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[2, 0, 0]] }, col: 2 },
      ],
      kind: 'win',
      winner: 0,
    })
    expect(small.record.moves[0].score).toBe(180)
    expect(small.record.moves[0].garbageSent).toBe(0)
    const smallSim = await simulateKifu(small.record)
    expect(smallSim.computedOutcomes[0].garbageSent).toBe(0)

    // 777 (基本点 600) は 200 を超え 1000 未満 → 1 個。
    const sevenRun = await buildPlayedRecord({
      versus: true,
      fill: (s, p) => {
        if (p === 0) {
          s.board[9][0] = 7
          s.board[9][1] = 7
        }
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[7, 0, 0]] }, col: 2 },
      ],
      kind: 'win',
      winner: 0,
    })
    expect(sevenRun.record.moves[0].score).toBe(600)
    expect(sevenRun.record.moves[0].garbageSent).toBe(1)
    const sevenSim = await simulateKifu(sevenRun.record)
    expect(sevenSim.computedOutcomes[0].garbageSent).toBe(1)
  })

  it('#22: garbageDropped [4,2] が列巡回で落ち、発生した連鎖がその手に集計され最終盤面に残る', async () => {
    const { record } = await buildPlayedRecord({
      versus: true,
      fill: (s, p) => {
        if (p === 1) s.board[9][2] = 1
      },
      moves: [
        {
          player: 1,
          piece: { shape: 'single', cells: [[5, 0, 0]] },
          col: 4,
          garbageDropped: [4, 2],
        },
      ],
      kind: 'win',
      winner: 0,
    })
    const move = record.moves[0]
    // 落下した 4 (列 0) + 2 (列 1) + 既存の 1 (列 2) = 7 で 3 個消去。
    expect(move.garbageDropped).toEqual([
      [
        [4, 0],
        [2, 1],
      ],
    ])
    expect(move.cleared).toBe(3)
    expect(move.chains).toBe(1)
    expect(record.finalBoards[1][9]).toBe('....5')
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(true)
  })
})

describe('棋譜リプレイ 検証・決定性 (#23〜#28)', () => {
  it('#23: フィールドごとの改竄がそれぞれ対応する不一致になる', async () => {
    const base = await versusRecord()
    const cases: {
      mutate: (r: KifuRecord) => void
      field: string
      moveIndex: number | null
    }[] = [
      {
        mutate: r => {
          r.moves[0].cleared = 99
        },
        field: 'cleared',
        moveIndex: 0,
      },
      {
        mutate: r => {
          r.moves[0].chains = 9
        },
        field: 'chains',
        moveIndex: 0,
      },
      {
        mutate: r => {
          r.moves[0].garbageSent = 5
        },
        field: 'garbageSent',
        moveIndex: 0,
      },
      {
        mutate: r => {
          r.finalBoards[0][9] = '1....'
        },
        field: 'finalBoards[0]',
        moveIndex: null,
      },
      {
        mutate: r => {
          r.result.scores[0] = 999
        },
        field: 'result.scores[0]',
        moveIndex: null,
      },
    ]
    for (const c of cases) {
      const tampered = structuredClone(base)
      c.mutate(tampered)
      const verification = await verifyKifu(tampered)
      expect(verification.ok).toBe(false)
      expect(
        verification.mismatches.some(
          m => m.field === c.field && m.moveIndex === c.moveIndex
        )
      ).toBe(true)
    }
  })

  it('#24: 2 連鎖の手が検証を通る', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      fill: s => {
        // 1 段目: col 3 の縦 3+4。2 段目: 重力で col 0 の 2 が落ち、
        // col 1 の 5 と横に並んで 7 になる。
        s.board[8][3] = 3
        s.board[9][3] = 4
        s.board[7][0] = 2
        s.board[9][1] = 5
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[1, 0, 0]] }, col: 4 },
      ],
      kind: 'gameover',
      winner: null,
    })
    // 注: 置いた 1 は col 4 で連鎖に関与しない。
    expect(record.moves[0].chains).toBe(2)
    expect(record.moves[0].cleared).toBe(4)
    expect((await verifyKifu(record)).ok).toBe(true)
  })

  it('#24: #143 settle (接地していないセルが個別に落ちる) を含む手が検証を通る', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      fill: s => {
        s.board[9][0] = 2
      },
      moves: [
        {
          player: 0,
          piece: {
            shape: 'domino',
            cells: [
              [6, 0, 0],
              [6, 1, 0],
            ],
          },
          col: 0,
        },
      ],
      kind: 'gameover',
      winner: null,
    })
    // col 1 側のセルは支えが無く最下段まで落ちる。
    expect(record.finalBoards[0][9]).toBe('26...')
    expect(record.finalBoards[0][8]).toBe('6....')
    expect((await verifyKifu(record)).ok).toBe(true)
  })

  it('#25: はみ出しで終わる手は最終盤面にはみ出し行を持ち検証を通る', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      fill: s => {
        // 2 の列は部分列合計が 7 にならず、7 の単独配置も消えない。
        for (let r = 0; r < 10; r++) s.board[r][0] = 2
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[7, 0, 0]] }, col: 0 },
      ],
      kind: 'gameover',
      winner: null,
    })
    expect(record.finalBoards[0]).toHaveLength(11)
    expect(record.finalBoards[0][0]).toBe('7....')
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(true)
    const sim = await simulateKifu(record)
    expect(encodeBoardRows(sim.finalStates[0])).toEqual(record.finalBoards[0])
  })

  it('#26: スナップショットは着手ごとに全プレイヤー分あり、ディープコピーで隔離される', async () => {
    const record = await versusRecord()
    const sim = await simulateKifu(record)
    expect(sim.snapshots).toHaveLength(record.moves.length)
    for (const snap of sim.snapshots) expect(snap).toHaveLength(2)
    const finalBefore = structuredClone(sim.finalStates)
    sim.snapshots[0][0].board[0][0] = 7
    sim.snapshots[0][0].score = 99999
    expect(sim.finalStates).toEqual(finalBefore)
    expect(sim.snapshots[1][0].board[0][0]).not.toBe(7)
  })

  it('#27: 同じ棋譜の 2 回のシミュレーションは完全に一致する (決定性)', async () => {
    const record = await versusRecord()
    const a = await simulateKifu(record)
    const b = await simulateKifu(record)
    expect(b.computedOutcomes).toEqual(a.computedOutcomes)
    expect(b.finalStates).toEqual(a.finalStates)
    expect(b.snapshots).toEqual(a.snapshots)
  })

  it('#28: 盤面外の列への着手は再生で loud に失敗する', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      fill: () => {},
      moves: [{ player: 0, piece: SINGLE_3, col: 2 }],
      kind: 'gameover',
      winner: null,
    })
    const broken = structuredClone(record)
    broken.moves[0].col = 99
    await expect(simulateKifu(broken)).rejects.toThrow()
  })
})

// ----------------------------------------------------------------------
// 観点 #37〜#46: 不正入力は KifuParseError
// ----------------------------------------------------------------------

describe('棋譜 YAML 不正入力 (#37〜#46)', () => {
  const valid = (): string => serializeKifuYaml(sampleRecord())
  const expectParseError = (yaml: string): void => {
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  }

  it('#37: format マーカー違い / 欠落を拒否する', () => {
    expectParseError(valid().replace('format: amanuma-kifu', 'format: other'))
    expectParseError(valid().replace('format: amanuma-kifu\n', ''))
  })

  it('#38: 未知の列挙文字列 (mode / difficulty / shape / result.kind) を拒否する', () => {
    expectParseError(valid().replace('mode: scoreAttack', 'mode: bogus'))
    expectParseError(valid().replace('difficulty: normal', 'difficulty: bogus'))
    expectParseError(valid().replace('shape: single', 'shape: bogus'))
    expectParseError(valid().replace('kind: win', 'kind: bogus'))
  })

  it('#39: セル値 0 / 8 とお邪魔値 0 / 7 を拒否する', () => {
    expectParseError(valid().replace('[[3, 0, 0]]', '[[0, 0, 0]]'))
    expectParseError(valid().replace('[[3, 0, 0]]', '[[8, 0, 0]]'))
    expectParseError(
      valid().replace(
        'garbageDropped: [[[4, 0]]]',
        'garbageDropped: [[[0, 0]]]'
      )
    )
    expectParseError(
      valid().replace(
        'garbageDropped: [[[4, 0]]]',
        'garbageDropped: [[[7, 0]]]'
      )
    )
  })

  it('#40: 負のカウント (cleared / chains / score / garbageSent / elapsedMs) を拒否する', () => {
    expectParseError(valid().replace('cleared: 2', 'cleared: -1'))
    expectParseError(valid().replace('chains: 1', 'chains: -1'))
    expectParseError(valid().replace('score: 70', 'score: -1'))
    expectParseError(valid().replace('garbageSent: 0', 'garbageSent: -1'))
    expectParseError(valid().replace('elapsedMs: 45230', 'elapsedMs: -1'))
  })

  it('#40: col は現行実装では最小値検証が無く、負値・盤面外も受理される (意図として固定)', () => {
    // docs/kifu.md は col の範囲を規定していない。パーサは asInt のみで
    // 検証するため、受理されること自体を固定する (再生側で loud に失敗する)。
    const parsed = parseKifuYaml(valid().replace('col: 2', 'col: -1'))
    expect(parsed.moves[0].col).toBe(-1)
    const parsed2 = parseKifuYaml(valid().replace('col: 2', 'col: 99'))
    expect(parsed2.moves[0].col).toBe(99)
  })

  it('#41: スカラーの型違い (versus 文字列 / version 文字列 / winner 文字列 / 盤面行が数値 / moves がマップ) を拒否する', () => {
    expectParseError(valid().replace('versus: true', 'versus: "true"'))
    expectParseError(valid().replace('version: 1', 'version: "1"'))
    expectParseError(valid().replace('winner: 0', 'winner: x'))
    expectParseError(valid().replace('- "....."', '- 12345'))
    expectParseError(
      valid().replace('moves:\n  - player: 0', 'moves:\n  player: 0')
    )
  })

  it('#42: 盤面内容の違反 (8 / 0 / a を含む行、行数不足、盤面エントリ数不一致、player 不一致) を拒否する', () => {
    expectParseError(valid().replace('34...', '38...'))
    expectParseError(valid().replace('34...', '30...'))
    expectParseError(valid().replace('34...', '3a...'))

    const lines = valid().split('\n')
    const firstRowIdx = lines.findIndex(l => l === '      - "....."')
    lines.splice(firstRowIdx, 1)
    expectParseError(lines.join('\n'))

    // initialBoards の P2 エントリを丸ごと削除 → エントリ数不足。
    const lines2 = valid().split('\n')
    const ibStart = lines2.findIndex(l => l === 'initialBoards:')
    const p2Idx = lines2.findIndex(
      (l, i) => i > ibStart && l === '  - player: 1'
    )
    lines2.splice(p2Idx, 12) // '- player: 1' + 'board:' + 10 行
    expectParseError(lines2.join('\n'))

    // initialBoards の P2 エントリを player: 0 に書き換え → 不一致。
    const lines3 = valid().split('\n')
    const p2Idx3 = lines3.findIndex(
      (l, i) => i > ibStart && l === '  - player: 1'
    )
    lines3[p2Idx3] = '  - player: 0'
    expectParseError(lines3.join('\n'))
  })

  it('#42: 盤面エントリが多すぎる場合も拒否する', () => {
    const single = serializeKifuYaml(minimalRecord())
    const lines = single.split('\n')
    const fbIdx = lines.findIndex(l => l === 'finalBoards:')
    lines.splice(
      fbIdx + 1,
      0,
      '  - player: 1',
      '    board:',
      ...EMPTY_BOARD.map(r => `      - "${r}"`)
    )
    // player 番号がずれるため (finalBoards[0] は player 0 のまま、
    // 挿入したエントリが [1] になり件数は 2 件) 件数検証で拒否される。
    expectParseError(lines.join('\n'))
  })

  it('#43: 相互参照の違反 (player 範囲外 / piece 範囲外 / scores 件数 / winner 範囲外 / 空セルピース / セル要素数) を拒否する', () => {
    expectParseError(
      valid().replace('moves:\n  - player: 0', 'moves:\n  - player: 2')
    )
    expectParseError(valid().replace('    piece: 0', '    piece: 99'))
    expectParseError(valid().replace('scores: [70, 0]', 'scores: [70]'))
    expectParseError(valid().replace('winner: 0', 'winner: 2'))
    expectParseError(valid().replace('cells: [[3, 0, 0]]', 'cells: []'))
    expectParseError(valid().replace('cells: [[3, 0, 0]]', 'cells: [[3, 0]]'))
  })

  it('#44: 構造的な YAML 違反はすべて KifuParseError (TypeError ではない)', () => {
    // 重複キー
    expectParseError(
      valid().replace('mode: scoreAttack', 'mode: scoreAttack\nmode: puzzle')
    )
    // タブインデント
    expectParseError(valid().replace('  kind: win', '\tkind: win'))
    // 閉じていないインライン配列
    expectParseError(valid().replace('cells: [[3, 0, 0]]', 'cells: [[3, 0, 0]'))
    // シングルクォート文字列 (サブセット外)
    expectParseError(
      valid().replace(
        '"2026-12-12T01:30:00.000Z"',
        "'2026-12-12T01:30:00.000Z'"
      )
    )
    // 小数スカラー
    expectParseError(valid().replace('cleared: 2', 'cleared: 2.5'))
    // 必須キー欠落
    expectParseError(valid().replace('rows: 10\n', ''))
    // 着手の途中で切断された文書
    const text = valid()
    const cut = text.slice(0, text.indexOf('garbageSent'))
    expectParseError(cut)
  })

  it('#45: playedAt が Date.parse で解釈できない場合は拒否し、CRLF 入力は受理する', () => {
    expectParseError(valid().replace('2026-12-12T01:30:00.000Z', 'not-a-date'))
    const crlf = valid().replace(/\n/g, '\r\n')
    expect(parseKifuYaml(crlf)).toEqual(sampleRecord())
  })

  it('#46: 未知のトップレベルキーは受理され、レコードには残らない (現行実装を固定)', () => {
    const parsed = parseKifuYaml(valid() + 'unknownExtra: 5\n')
    expect(parsed).toEqual(sampleRecord())
    expect('unknownExtra' in parsed).toBe(false)
  })
})

// ----------------------------------------------------------------------
// PR #171 レビュー修正の固定
// ----------------------------------------------------------------------

describe('棋譜レビュー修正 (PR #171)', () => {
  it('#1: シングルの 3 個消去ステップでも garbageSent は 0 のまま検証を通る', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      fill: s => {
        s.board[9][0] = 3
        s.board[9][1] = 2
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[2, 0, 0]] }, col: 2 },
      ],
      kind: 'gameover',
      winner: null,
    })
    // 3+2+2=7 で 3 個消去。シングルではお邪魔送信は存在しない。
    expect(record.moves[0].cleared).toBe(3)
    expect(record.moves[0].garbageSent).toBe(0)
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    const sim = await simulateKifu(record)
    expect(sim.computedOutcomes[0].garbageSent).toBe(0)
  })

  it('#2: タイムアタックでは 777 は通常消去として連鎖が続き、全ての 7 が消えた時点でクリアになる (Issue #148)', async () => {
    const { record } = await buildPlayedRecord({
      versus: false,
      mode: 'timeAttack',
      fill: s => {
        // 最下段に 7, 7。3 は列 0 の上空に浮き、4 は列 1 の 7 の上に
        // 乗っている (この時点では横に並ばず消えない)。3 個目の 7 を
        // 落とすと 777 で消え (600 点)、重力で 3 と 4 が最下段に並んで
        // 7 になり 2 連鎖目で消える (80 × 連鎖倍率 3 = 240 点)。
        // Issue #148 以前は 777 成立で連鎖を打ち切っていたが、現在は
        // 連鎖を最後まで解き、盤面の 7 が 0 になったことでクリアする。
        s.board[9][0] = 7
        s.board[9][1] = 7
        s.board[7][0] = 3
        s.board[8][1] = 4
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[7, 0, 0]] }, col: 2 },
      ],
      kind: 'timeAttack',
      winner: null,
    })
    expect(record.moves[0].cleared).toBe(5)
    expect(record.moves[0].chains).toBe(2)
    expect(record.moves[0].score).toBe(840)
    // 3 と 4 も 2 連鎖目で消え、最下段は空になる。
    expect(record.finalBoards[0][9]).toBe('.....')
    expect(record.finalBoards[0][8]).toBe('.....')
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    const sim = await simulateKifu(record)
    expect(sim.finalStates[0].status).toBe('cleared')
  })

  it('#2: 対戦タイムアタックでも連鎖完走後のクリア判定が再現され、クリアした手のお邪魔も送られる', async () => {
    const { record } = await buildPlayedRecord({
      versus: true,
      mode: 'timeAttack',
      fill: (s, p) => {
        if (p !== 0) return
        s.board[9][0] = 7
        s.board[9][1] = 7
        s.board[7][0] = 3
        s.board[8][1] = 4
      },
      moves: [
        { player: 0, piece: { shape: 'single', cells: [[7, 0, 0]] }, col: 2 },
      ],
      kind: 'timeAttack',
      winner: 0,
    })
    expect(record.moves[0].cleared).toBe(5)
    expect(record.moves[0].chains).toBe(2)
    expect(record.finalBoards[0][9]).toBe('.....')
    // 合計 840 点 → ラダーで 1 個 (実プレイもクリア経路で終了通知の
    // 前にフラッシュする、Issue #166)。
    expect(record.moves[0].garbageSent).toBe(1)
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
    const sim = await simulateKifu(record)
    expect(sim.finalStates[0].status).toBe('cleared')
  })

  it('#5: 深くネストしたインライン配列は RangeError でなく KifuParseError', () => {
    const deep = `${'['.repeat(5000)}${']'.repeat(5000)}`
    const yaml = serializeKifuYaml(sampleRecord()).replace(
      'scores: [70, 0]',
      `scores: ${deep}`
    )
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  })

  it('#5: 深くネストしたブロックマップも KifuParseError', () => {
    const lines: string[] = []
    const depth = 5000
    for (let i = 0; i < depth; i++) {
      lines.push(`${'  '.repeat(i)}k${i}:`)
    }
    lines.push(`${'  '.repeat(depth)}k${depth}: 1`)
    expect(() => parseKifuYaml(lines.join('\n'))).toThrow(KifuParseError)
  })

  it('#6: 張り出しの下の空洞へのロック (行を記録) が同じ最終盤面に再生される', async () => {
    // (2, 8) に浮いたブロック (張り出し) があり、その真下 (2, 9) は
    // 空洞。実プレイではピースを深さのある位置で横から滑り込ませて
    // 空洞内でロックする。スポーン位置からの着地再計算では張り出し
    // の上 (行 7) に固定されてしまうため、行の記録が要る。
    const state: GameState = {
      cols: 5,
      rows: 10,
      board: createEmptyBoard(),
      fallingBlock: null,
      nextBlocks: [],
      score: 0,
      chainCount: 0,
      status: 'playing',
      mode: 'scoreAttack',
      difficulty: 'easy',
      elapsedMs: 0,
    }
    state.board[8][2] = 5

    const recorder = new KifuRecorder()
    recorder.startGame({
      mode: 'scoreAttack',
      difficulty: 'easy',
      versus: false,
      cols: 5,
      rows: 10,
      initialBoards: [encodeBoardRows(state)],
      playedAt: '2026-12-12T01:30:00.000Z',
    })
    recorder.recordSpawn(0, { shape: 'single', cells: [[4, 0, 0]] })

    // 深さのある位置 (行 9) で隣の列から空洞へ滑り込ませてロック。
    state.fallingBlock = {
      value: 4,
      col: 2,
      row: 9,
      velocity: 0,
      cells: [{ value: 4, dCol: 0, dRow: 0 }],
    }
    const locked = lockFallingBlock(state)!
    const anchorLocked = locked.find(l => l.col === 2)!
    recorder.recordLock(
      0,
      2,
      anchorLocked.row,
      [{ value: 4, dCol: 0, dRow: 0 }],
      state.score
    )
    await settleAfterLock(state, locked, { gravityStepDelayMs: 0 })
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (positions, level) =>
        recorder.recordChainStep(0, positions.size, level),
    })
    const record = recorder.finish(
      { kind: 'gameover', winner: null, scores: [state.score], elapsedMs: 1 },
      [encodeBoardRows(state)]
    )
    expect(record.moves[0].row).toBe(9)
    expect(record.finalBoards[0][8]).toBe('..5..')
    expect(record.finalBoards[0][9]).toBe('..4..')
    const verification = await verifyKifu(record)
    expect(verification.mismatches).toEqual([])
    expect(verification.ok).toBe(true)
  })

  it('#7: docs/kifu.md の YAML 例がパーサでそのまま読める', () => {
    const md = new TextDecoder().decode(
      readFileSync(new URL('../../docs/kifu.md', import.meta.url))
    )
    const match = /```yaml\n([\s\S]*?)```/.exec(md)
    expect(match).not.toBeNull()
    const parsed = parseKifuYaml(match![1])
    expect(parsed.format).toBe('amanuma-kifu')
    expect(parsed.version).toBe(1)
  })

  it('#8: 未知キー constructor / toString は重複と誤認されず受理・破棄される', () => {
    const valid = serializeKifuYaml(sampleRecord())
    expect(parseKifuYaml(valid + 'constructor: 1\n')).toEqual(sampleRecord())
    expect(parseKifuYaml(valid + 'toString: 2\n')).toEqual(sampleRecord())
  })

  it('#9: garbageDropped を欠いた着手は拒否される (必須フィールド)', () => {
    const yaml = serializeKifuYaml(sampleRecord()).replace(
      '    garbageDropped: []\n',
      ''
    )
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  })

  it('#9: row を欠いた着手は拒否される (必須フィールド)', () => {
    const yaml = serializeKifuYaml(sampleRecord()).replace('    row: 9\n', '')
    expect(() => parseKifuYaml(yaml)).toThrow(KifuParseError)
  })

  it('#10: playedAt の緩い形式 (日付のみ) は拒否され、レコーダ形式は受理される', () => {
    const valid = serializeKifuYaml(sampleRecord())
    expect(() =>
      parseKifuYaml(valid.replace('2026-12-12T01:30:00.000Z', '2026-12-12'))
    ).toThrow(KifuParseError)
    expect(parseKifuYaml(valid).playedAt).toBe('2026-12-12T01:30:00.000Z')
  })
})

// ----------------------------------------------------------------------
// PR #171 レビュー round 3: garbageDropped は試行 × [値, 列] で記録する
// ----------------------------------------------------------------------

describe('棋譜レビュー修正 round 3 (garbageDropped の配置記録)', () => {
  it('(c) 複数試行の garbageDropped が YAML 往復し、Markdown に値@列で出る', () => {
    const record = minimalRecord({
      versus: true,
      pieces: [
        [{ shape: 'single', cells: [[3, 0, 0]] }],
        [{ shape: 'single', cells: [[2, 0, 0]] }],
      ],
      moves: [
        {
          player: 1,
          piece: 0,
          col: 4,
          row: 9,
          cells: [[2, 0, 0]],
          cleared: 0,
          chains: 0,
          score: 0,
          garbageSent: 0,
          garbageDropped: [
            [
              [3, 1],
              [4, 2],
            ],
            [[6, 0]],
          ],
        },
      ],
    })
    const yaml = serializeKifuYaml(record)
    expect(yaml).toContain('garbageDropped: [[[3, 1], [4, 2]], [[6, 0]]]')
    expect(parseKifuYaml(yaml)).toEqual(record)
    const md = renderKifuMarkdown(record)
    expect(md).toContain('お邪魔 送信0 落下[3@1列,4@2列 | 6@0列]')
  })

  it('(d) garbageDropped の不正な形 (悪い列 / 旧形式の平坦リスト / ペア要素数) を拒否する', () => {
    const valid = serializeKifuYaml(sampleRecord())
    const good = 'garbageDropped: [[[4, 0]]]'
    expect(valid).toContain(good)
    const badShapes = [
      'garbageDropped: [[[4, 5]]]', // 列が盤面外 (cols = 5)
      'garbageDropped: [[[4, -1]]]', // 負の列
      'garbageDropped: [[[0, 0]]]', // 値 0 (既存 #39 と対)
      'garbageDropped: [4]', // 旧形式 (値の平坦リスト)
      'garbageDropped: [[4]]', // 試行の中身がペアでない
      'garbageDropped: [[[4]]]', // ペアの要素数 1
      'garbageDropped: [[[4, 0, 1]]]', // ペアの要素数 3
      'garbageDropped: [[["4", 0]]]', // 値が文字列
    ]
    for (const bad of badShapes) {
      expect(() => parseKifuYaml(valid.replace(good, bad))).toThrow(
        KifuParseError
      )
    }
  })

  it('記録された配置が再生局面で配置できないと garbageDropped の不一致になる', async () => {
    // 列 0 が満杯の初期盤面に、列 0 への配置を含む記録を再生すると、
    // その配置は再現できず computed 側の試行が空になる。
    const fullCol0 = Array.from({ length: 10 }, () => '2....')
    const finalBoard = [...fullCol0.slice(0, 9), '2.3..']
    const record = minimalRecord({
      initialBoards: [fullCol0],
      pieces: [[{ shape: 'single', cells: [[3, 0, 0]] }]],
      moves: [
        {
          player: 0,
          piece: 0,
          col: 2,
          row: 9,
          cells: [[3, 0, 0]],
          cleared: 0,
          chains: 0,
          score: 0,
          garbageSent: 0,
          garbageDropped: [[[4, 0]]],
        },
      ],
      finalBoards: [finalBoard],
    })
    const verification = await verifyKifu(record)
    expect(verification.ok).toBe(false)
    expect(
      verification.mismatches.some(
        m => m.field === 'garbageDropped' && m.moveIndex === 0
      )
    ).toBe(true)
    // 最終盤面そのものは一致する (4 はどちらでも盤面に残らない)。
    expect(
      verification.mismatches.some(m => m.field === 'finalBoards[0]')
    ).toBe(false)
  })
})
