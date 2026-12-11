/**
 * gameStateCodec のユニットテスト (純粋コア、Issue #56)。
 *
 * Node 環境で実行する (DOM / localStorage / window に一切依存しない)。
 * 観点:
 * - serialize → deserialize の往復同一性 (各種盤面 / 浮動小数 / status / 最小盤)
 * - 出力の URL セーフ性
 * - 異常系エンベロープ → null
 * - 異常系 GameState 本体 (境界値) → null
 * - fallingBlock サブ分岐 (境界 -1 / 境界 / +1)
 * - score / chainCount / status の検証
 * - 冪等・純粋 (入力を破壊しない)
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import {
  GAME_STATE_FORMAT_VERSION,
  serializeGameState,
  deserializeGameState,
  isResumableStatus,
  pickResumableState,
} from './gameStateCodec'

/** 全セル null の rows×cols 盤面。 */
function emptyBoard(rows: number, cols: number): BoardCell[][] {
  const board: BoardCell[][] = []
  for (let r = 0; r < rows; r++) {
    const row: BoardCell[] = []
    for (let c = 0; c < cols; c++) row.push(null)
    board.push(row)
  }
  return board
}

/** テスト用の妥当な GameState を組み立てる (上書きを部分適用)。 */
function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    cols: 3,
    rows: 4,
    board: emptyBoard(4, 3),
    fallingBlock: null,
    nextBlocks: [1, 2],
    score: 0,
    chainCount: 0,
    status: 'playing',
    ...overrides,
  }
}

/**
 * 妥当な GameState を一度シリアライズして得た文字列の中身を改竄するためのヘルパ。
 * deserialize が「エンベロープ」「本体」のどの分岐で弾くかを直接突くために、
 * `{ v, state }` の生 JSON を encodeURIComponent して返す。
 */
function encodeRaw(envelope: unknown): string {
  return encodeURIComponent(JSON.stringify(envelope))
}

describe('gameStateCodec', () => {
  describe('往復同一性 (round-trip)', () => {
    it('空 board + fallingBlock=null + playing を往復復元する', () => {
      const state = makeState()
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored).toEqual(state)
    })

    it('全セルを 1〜7 で埋めた盤面を往復復元する', () => {
      const board: BoardCell[][] = [
        [1, 2, 3],
        [4, 5, 6],
        [7, 1, 2],
        [3, 4, 5],
      ]
      const state = makeState({ board, nextBlocks: [7, 1] })
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored).toEqual(state)
    })

    it('fallingBlock.row が浮動小数 (3.456) でも往復復元する', () => {
      const state = makeState({
        rows: 5,
        board: emptyBoard(5, 3),
        fallingBlock: { value: 2, col: 1, row: 3.456, velocity: 0 },
      })
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored).toEqual(state)
      expect(restored?.fallingBlock?.row).toBeCloseTo(3.456)
    })

    it('fallingBlock.velocity が負小数 (-1.5) でも往復復元する', () => {
      const state = makeState({
        fallingBlock: { value: 4, col: 0, row: 1, velocity: -1.5 },
      })
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored).toEqual(state)
    })

    it('status=paused を往復復元する', () => {
      const state = makeState({ status: 'paused' })
      expect(deserializeGameState(serializeGameState(state))).toEqual(state)
    })

    it('status=cleared を往復復元する', () => {
      const state = makeState({ status: 'cleared' })
      expect(deserializeGameState(serializeGameState(state))).toEqual(state)
    })

    it('status=gameover を往復復元する', () => {
      const state = makeState({ status: 'gameover' })
      expect(deserializeGameState(serializeGameState(state))).toEqual(state)
    })

    it('score 大値 + chainCount>0 を往復復元する', () => {
      const state = makeState({ score: 9_999_999, chainCount: 12 })
      expect(deserializeGameState(serializeGameState(state))).toEqual(state)
    })

    it('最小盤 (cols=1, rows=1) を往復復元する', () => {
      const state = makeState({ cols: 1, rows: 1, board: [[5]] })
      expect(deserializeGameState(serializeGameState(state))).toEqual(state)
    })

    it('往復結果は入力と参照を共有しない (別オブジェクト)', () => {
      const state = makeState({
        board: [
          [1, 2, 3],
          [4, 5, 6],
          [7, 1, 2],
          [3, 4, 5],
        ],
        fallingBlock: { value: 1, col: 0, row: 0, velocity: 0 },
      })
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored).not.toBe(state)
      expect(restored?.board).not.toBe(state.board)
      expect(restored?.board[0]).not.toBe(state.board[0])
      expect(restored?.fallingBlock).not.toBe(state.fallingBlock)
    })
  })

  describe('URL セーフ性', () => {
    it('出力に生の { } " および空白を含まない', () => {
      const out = serializeGameState(makeState({ status: 'paused' }))
      expect(out).not.toMatch(/[{}"\s]/)
    })

    it('?state= に連結 → URLSearchParams で抜き戻して deserialize が一致する', () => {
      const state = makeState({ score: 42, nextBlocks: [3, 1] })
      const encoded = serializeGameState(state)
      const params = new URLSearchParams(`?state=${encoded}`)
      const back = params.get('state')
      expect(back).not.toBeNull()
      expect(deserializeGameState(back as string)).toEqual(state)
    })

    it('出力は decodeURIComponent 可能 (例外を投げない)', () => {
      const out = serializeGameState(makeState())
      expect(() => decodeURIComponent(out)).not.toThrow()
    })
  })

  describe('異常系エンベロープ → null', () => {
    it('空文字列 → null', () => {
      expect(deserializeGameState('')).toBeNull()
    })

    it('非文字列 (null) → null', () => {
      expect(deserializeGameState(null as unknown as string)).toBeNull()
    })

    it('非文字列 (undefined) → null', () => {
      expect(deserializeGameState(undefined as unknown as string)).toBeNull()
    })

    it('非文字列 (数値) → null', () => {
      expect(deserializeGameState(5 as unknown as string)).toBeNull()
    })

    it('壊れた JSON → null', () => {
      expect(deserializeGameState(encodeURIComponent('{not json'))).toBeNull()
    })

    it('不正な % エスケープ (decode 失敗) → null', () => {
      // '%E0%A4%A' は不正なシーケンス。decode 失敗後の生 parse でも JSON にならず null。
      expect(deserializeGameState('%E0%A4%A')).toBeNull()
    })

    it('encode 前の生 JSON エンベロープも受理する', () => {
      const state = makeState({ status: 'paused' })
      const rawJson = JSON.stringify({ v: GAME_STATE_FORMAT_VERSION, state })
      // encodeURIComponent していない生 JSON。decode は通る (記号はそのまま) ので受理される。
      expect(deserializeGameState(rawJson)).toEqual(state)
    })

    it("'null' (JSON の null) → null", () => {
      expect(deserializeGameState(encodeURIComponent('null'))).toBeNull()
    })

    it("プリミティブ '5' → null", () => {
      expect(deserializeGameState(encodeURIComponent('5'))).toBeNull()
    })

    it('env.v=3 (バージョン不一致) → null', () => {
      expect(
        deserializeGameState(encodeRaw({ v: 3, state: makeState() }))
      ).toBeNull()
    })

    it('env.v=1 (旧形式) → null (#68 でセーブ形式を v2 に上げたため v1 は破棄される)', () => {
      // Issue #68 回帰固定: nextBlock (単一) → nextBlocks キューへの形式変更で
      // GAME_STATE_FORMAT_VERSION を 1 → 2 に上げた。旧形式のペイロードは
      // 本体が妥当でもバージョン不一致で null になり、旧セーブ / URL は破棄される。
      expect(
        deserializeGameState(encodeRaw({ v: 1, state: makeState() }))
      ).toBeNull()
    })

    it('env.v 欠落 → null', () => {
      expect(deserializeGameState(encodeRaw({ state: makeState() }))).toBeNull()
    })

    it('env.state=null → null', () => {
      expect(
        deserializeGameState(
          encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state: null })
        )
      ).toBeNull()
    })

    it('env.state が非 object (数値) → null', () => {
      expect(
        deserializeGameState(
          encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state: 5 })
        )
      ).toBeNull()
    })

    it('env.state 欠落 → null', () => {
      expect(
        deserializeGameState(encodeRaw({ v: GAME_STATE_FORMAT_VERSION }))
      ).toBeNull()
    })
  })

  describe('異常系 GameState 本体 (境界値) → null', () => {
    /** state を上書きして「壊れた」エンベロープを encode する。 */
    function badState(stateOverride: Record<string, unknown>): string {
      return encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), ...stateOverride },
      })
    }

    it('cols=0 → null', () => {
      expect(deserializeGameState(badState({ cols: 0 }))).toBeNull()
    })

    it('cols=-1 → null', () => {
      expect(deserializeGameState(badState({ cols: -1 }))).toBeNull()
    })

    it('cols=1.5 (非整数) → null', () => {
      expect(deserializeGameState(badState({ cols: 1.5 }))).toBeNull()
    })

    it('cols 欠落 → null', () => {
      const env = encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: {
          rows: 4,
          board: emptyBoard(4, 3),
          fallingBlock: null,
          nextBlocks: [1, 2],
          score: 0,
          chainCount: 0,
          status: 'playing',
        },
      })
      expect(deserializeGameState(env)).toBeNull()
    })

    it('rows=0 → null', () => {
      expect(deserializeGameState(badState({ rows: 0 }))).toBeNull()
    })

    it('board が非配列 → null', () => {
      expect(deserializeGameState(badState({ board: 'nope' }))).toBeNull()
    })

    it('board.length=rows+1 → null', () => {
      expect(
        deserializeGameState(badState({ board: emptyBoard(5, 3) }))
      ).toBeNull()
    })

    it('board.length=rows-1 → null', () => {
      expect(
        deserializeGameState(badState({ board: emptyBoard(3, 3) }))
      ).toBeNull()
    })

    it('行が非配列 → null', () => {
      const board: unknown[] = emptyBoard(4, 3)
      board[1] = 'row'
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('行長=cols+1 → null', () => {
      const board = emptyBoard(4, 3)
      board[2] = [null, null, null, null]
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('行長=cols-1 → null', () => {
      const board = emptyBoard(4, 3)
      board[2] = [null, null]
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('セル値=0 → null', () => {
      const board = emptyBoard(4, 3)
      board[0][0] = 0 as unknown as BoardCell
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('セル値=8 → null', () => {
      const board = emptyBoard(4, 3)
      board[0][0] = 8 as unknown as BoardCell
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('セル値=2.5 (非整数) → null', () => {
      const board = emptyBoard(4, 3)
      board[0][0] = 2.5 as unknown as BoardCell
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('セル値="3" (文字列) → null', () => {
      const board = emptyBoard(4, 3)
      board[0][0] = '3' as unknown as BoardCell
      expect(deserializeGameState(badState({ board }))).toBeNull()
    })

    it('セル値 1 と 7 は受理される (境界 OK)', () => {
      const board = emptyBoard(4, 3)
      board[0][0] = 1
      board[3][2] = 7
      const restored = deserializeGameState(badState({ board }))
      expect(restored).not.toBeNull()
      expect(restored?.board[0][0]).toBe(1)
      expect(restored?.board[3][2]).toBe(7)
    })

    it('nextBlocks に 0 を含む → null', () => {
      expect(deserializeGameState(badState({ nextBlocks: [0, 1] }))).toBeNull()
    })

    it('nextBlocks に 8 を含む → null', () => {
      expect(deserializeGameState(badState({ nextBlocks: [1, 8] }))).toBeNull()
    })

    it('nextBlocks=null → null', () => {
      expect(deserializeGameState(badState({ nextBlocks: null }))).toBeNull()
    })

    it('nextBlocks 欠落 → null', () => {
      const env = encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: {
          cols: 3,
          rows: 4,
          board: emptyBoard(4, 3),
          fallingBlock: null,
          score: 0,
          chainCount: 0,
          status: 'playing',
        },
      })
      expect(deserializeGameState(env)).toBeNull()
    })

    it('C3: nextBlocks 長さ1 → null (キューは長さ2必須, Issue #68)', () => {
      expect(deserializeGameState(badState({ nextBlocks: [3] }))).toBeNull()
    })

    it('C4: nextBlocks 長さ3 → null (キューは長さ2必須, Issue #68)', () => {
      expect(
        deserializeGameState(badState({ nextBlocks: [1, 2, 3] }))
      ).toBeNull()
    })

    it('C5: nextBlocks が非配列 → null', () => {
      expect(deserializeGameState(badState({ nextBlocks: '12' }))).toBeNull()
      expect(deserializeGameState(badState({ nextBlocks: 12 }))).toBeNull()
    })

    it('C6a: nextBlocks に 1.5 (非整数) を含む → null', () => {
      expect(
        deserializeGameState(badState({ nextBlocks: [1.5, 2] }))
      ).toBeNull()
    })

    it('C6b: nextBlocks に文字列要素を含む → null', () => {
      expect(
        deserializeGameState(badState({ nextBlocks: ['3', 2] }))
      ).toBeNull()
    })
  })

  describe('fallingBlock サブ分岐 (境界 -1 / 境界 / +1)', () => {
    function withFalling(fb: unknown): string {
      return encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), fallingBlock: fb },
      })
    }

    it('fallingBlock=null は受理される', () => {
      const restored = deserializeGameState(withFalling(null))
      expect(restored).not.toBeNull()
      expect(restored?.fallingBlock).toBeNull()
    })

    it('fallingBlock が非 object (数値) → null', () => {
      expect(deserializeGameState(withFalling(5))).toBeNull()
    })

    it('value=0 → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 0, col: 0, row: 0, velocity: 0 })
        )
      ).toBeNull()
    })

    it('value=8 → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 8, col: 0, row: 0, velocity: 0 })
        )
      ).toBeNull()
    })

    it('value 欠落 → null', () => {
      expect(
        deserializeGameState(withFalling({ col: 0, row: 0, velocity: 0 }))
      ).toBeNull()
    })

    it('col=-1 → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: -1, row: 0, velocity: 0 })
        )
      ).toBeNull()
    })

    it('col=0 は受理される (下限境界)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: 0, velocity: 0 })
      )
      expect(restored?.fallingBlock?.col).toBe(0)
    })

    it('col=cols-1 は受理される (上限境界)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 2, row: 0, velocity: 0 })
      )
      expect(restored?.fallingBlock?.col).toBe(2)
    })

    it('col=cols → null (上限超過)', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 3, row: 0, velocity: 0 })
        )
      ).toBeNull()
    })

    it('col=1.5 (非整数) → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 1.5, row: 0, velocity: 0 })
        )
      ).toBeNull()
    })

    it('row=-2.0001 → null (下限境界未満)', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: -2.0001, velocity: 0 })
        )
      ).toBeNull()
    })

    it('C1: row=-2 ちょうど (SPAWN_ROW) は受理される (下限境界, Issue #68 / #75)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: -2, velocity: 0 })
      )
      expect(restored).not.toBeNull()
      expect(restored?.fallingBlock?.row).toBe(-2)
    })

    it('C2: row=-1.9999 は受理される (下限境界の内側)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: -1.9999, velocity: 0 })
      )
      expect(restored).not.toBeNull()
      expect(restored?.fallingBlock?.row).toBeCloseTo(-1.9999)
    })

    it('row=0 は受理される (下限境界)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: 0, velocity: 0 })
      )
      expect(restored?.fallingBlock?.row).toBe(0)
    })

    it('row=rows-0.0001 は受理される (上限境界内)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: 3.9999, velocity: 0 })
      )
      expect(restored?.fallingBlock?.row).toBeCloseTo(3.9999)
    })

    it('row=rows → null (上限境界)', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: 4, velocity: 0 })
        )
      ).toBeNull()
    })

    it('row=NaN → null', () => {
      // NaN は JSON.stringify で null になるため、生エンベロープを直接渡す。
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: NaN, velocity: 0 })
        )
      ).toBeNull()
    })

    it('row=Infinity → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: Infinity, velocity: 0 })
        )
      ).toBeNull()
    })

    it('row=文字列 → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: '2', velocity: 0 })
        )
      ).toBeNull()
    })

    it('velocity=NaN → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: 0, velocity: NaN })
        )
      ).toBeNull()
    })

    it('velocity=Infinity → null', () => {
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: 0, velocity: Infinity })
        )
      ).toBeNull()
    })

    it('velocity=-2.5 は受理される (過剰検証していないこと)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: 0, velocity: -2.5 })
      )
      expect(restored?.fallingBlock?.velocity).toBeCloseTo(-2.5)
    })

    it('velocity 欠落 → null', () => {
      expect(
        deserializeGameState(withFalling({ value: 1, col: 0, row: 0 }))
      ).toBeNull()
    })
  })

  describe('score / chainCount / status の検証', () => {
    function badState(stateOverride: Record<string, unknown>): string {
      return encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), ...stateOverride },
      })
    }

    it('score=-1 → null', () => {
      expect(deserializeGameState(badState({ score: -1 }))).toBeNull()
    })

    it('score=0 は受理される', () => {
      expect(deserializeGameState(badState({ score: 0 }))).not.toBeNull()
    })

    it('score=NaN → null', () => {
      expect(deserializeGameState(badState({ score: NaN }))).toBeNull()
    })

    it('score=文字列 → null', () => {
      expect(deserializeGameState(badState({ score: '10' }))).toBeNull()
    })

    it('chainCount=-1 → null', () => {
      expect(deserializeGameState(badState({ chainCount: -1 }))).toBeNull()
    })

    it('chainCount=0 は受理される', () => {
      expect(deserializeGameState(badState({ chainCount: 0 }))).not.toBeNull()
    })

    it('chainCount=Infinity → null', () => {
      expect(
        deserializeGameState(badState({ chainCount: Infinity }))
      ).toBeNull()
    })

    it("status='unknown' → null", () => {
      expect(deserializeGameState(badState({ status: 'unknown' }))).toBeNull()
    })

    it("status='' → null", () => {
      expect(deserializeGameState(badState({ status: '' }))).toBeNull()
    })

    it('status=数値 → null', () => {
      expect(deserializeGameState(badState({ status: 1 }))).toBeNull()
    })

    it('status 欠落 → null', () => {
      const env = encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: {
          cols: 3,
          rows: 4,
          board: emptyBoard(4, 3),
          fallingBlock: null,
          nextBlocks: [1, 2],
          score: 0,
          chainCount: 0,
        },
      })
      expect(deserializeGameState(env)).toBeNull()
    })
  })

  describe('isResumableStatus (終端棄却の純粋述語, must#1)', () => {
    it("status='playing' → true", () => {
      expect(isResumableStatus('playing')).toBe(true)
    })

    it("status='paused' → true (中断局面は保存・復元対象, question#4)", () => {
      expect(isResumableStatus('paused')).toBe(true)
    })

    it("status='cleared' → false (終端は復元すると固まる)", () => {
      expect(isResumableStatus('cleared')).toBe(false)
    })

    it("status='gameover' → false (終端は復元すると固まる)", () => {
      expect(isResumableStatus('gameover')).toBe(false)
    })
  })

  describe('pickResumableState (優先順位 + 終端棄却, must#1)', () => {
    it('両方 null → null', () => {
      expect(pickResumableState(null, null)).toBeNull()
    })

    it('URL 候補 (playing) を最優先する', () => {
      const url = makeState({ score: 1, status: 'playing' })
      const local = makeState({ score: 2, status: 'playing' })
      expect(pickResumableState(url, local)).toBe(url)
    })

    it('URL 候補 (paused) も採用する', () => {
      const url = makeState({ status: 'paused' })
      expect(pickResumableState(url, null)).toBe(url)
    })

    it('URL が終端 (cleared) なら棄却し localStorage にフォールバック', () => {
      const url = makeState({ status: 'cleared' })
      const local = makeState({ score: 5, status: 'playing' })
      expect(pickResumableState(url, local)).toBe(local)
    })

    it('URL が終端 (gameover) で localStorage も終端なら null', () => {
      const url = makeState({ status: 'gameover' })
      const local = makeState({ status: 'cleared' })
      expect(pickResumableState(url, local)).toBeNull()
    })

    it('URL 不在で localStorage (paused) を採用する', () => {
      const local = makeState({ status: 'paused' })
      expect(pickResumableState(null, local)).toBe(local)
    })

    it('URL 不在で localStorage が終端 (cleared) なら null', () => {
      const local = makeState({ status: 'cleared' })
      expect(pickResumableState(null, local)).toBeNull()
    })
  })

  describe('冪等・純粋', () => {
    it('同一 state を 2 回 serialize すると文字列が一致する', () => {
      const state = makeState({
        board: [
          [1, 2, 3],
          [4, 5, 6],
          [7, 1, 2],
          [3, 4, 5],
        ],
        fallingBlock: { value: 2, col: 1, row: 1.25, velocity: -0.5 },
        score: 100,
        chainCount: 3,
        status: 'paused',
      })
      expect(serializeGameState(state)).toBe(serializeGameState(state))
    })

    it('serialize は入力オブジェクトを変更しない', () => {
      const state = makeState({
        board: [
          [1, 2, 3],
          [4, 5, 6],
          [7, 1, 2],
          [3, 4, 5],
        ],
        fallingBlock: { value: 2, col: 1, row: 1.25, velocity: -0.5 },
      })
      const snapshot = JSON.parse(JSON.stringify(state))
      serializeGameState(state)
      expect(state).toEqual(snapshot)
    })
  })
})

describe('gameStateCodec nextBlocks の往復 (Issue #68)', () => {
  it('C7: 往復で nextBlocks の値と順序が保存される', () => {
    const state = makeState({ nextBlocks: [7, 3] })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.nextBlocks).toEqual([7, 3])
  })

  it('C8: 復元された nextBlocks は元の配列と参照を共有しない', () => {
    const state = makeState({ nextBlocks: [2, 6] })
    const encoded = serializeGameState(state)
    // シリアライズ後に元を書き換えても、復元結果には影響しない。
    state.nextBlocks[0] = 5 as BlockValue
    const restored = deserializeGameState(encoded)
    expect(restored?.nextBlocks).toEqual([2, 6])
    expect(restored?.nextBlocks).not.toBe(state.nextBlocks)
    // 2 回復元しても互いに別参照。
    const restored2 = deserializeGameState(encoded)
    expect(restored2?.nextBlocks).toEqual([2, 6])
    expect(restored2?.nextBlocks).not.toBe(restored?.nextBlocks)
  })

  it('C9: row=-2 (スポーン位置) の fallingBlock を含む往復で欠落しない', () => {
    const state = makeState({
      fallingBlock: { value: 4, col: 1, row: -2, velocity: 0 },
      nextBlocks: [1, 7],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.fallingBlock?.row).toBe(-2)
  })
})

/**
 * overflowBlock の永続化 (Issue #71)。
 *
 * 任意項目として追加され、形式バージョンは 2 のまま据え置く。欠落 / null は
 * 「はみ出し無し」で、復元結果にプロパティ自体を持たせない。不正な値が
 * 入った場合は、はみ出しだけを落とすのではなく全体を null で弾く
 * (既存フィールドと同じ検証方針)。
 */
describe('gameStateCodec の overflowBlock (Issue #71)', () => {
  /** 生の state オブジェクトに overflowBlock を差し込んでエンコードする。 */
  function encodeWithOverflow(overflowBlock: unknown): string {
    const state = { ...makeState(), overflowBlock }
    return encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
  }

  it('CDC-01: overflowBlock={value:3, col:2} が往復で同一に復元される', () => {
    const state = makeState({ overflowBlock: { value: 3, col: 2 } })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.overflowBlock).toEqual({ value: 3, col: 2 })
  })

  it('CDC-02: 旧 v2 (overflowBlock 項目欠落) は復元成功し、結果に overflowBlock プロパティが無い', () => {
    const restored = deserializeGameState(
      encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state: makeState() })
    )
    expect(restored).not.toBeNull()
    expect(restored && 'overflowBlock' in restored).toBe(false)
  })

  it('CDC-03: overflowBlock:null の往復では「無し」として扱われ、プロパティが付かない', () => {
    const state = makeState({ overflowBlock: null })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored && 'overflowBlock' in restored).toBe(false)
    expect(restored?.overflowBlock ?? null).toBeNull()
  })

  it('CDC-04a: value=0 は不正で全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 0, col: 1 }))
    ).toBeNull()
  })

  it('CDC-04b: value=8 は不正で全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 8, col: 1 }))
    ).toBeNull()
  })

  it('CDC-05a: value=1 (下限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow({ value: 1, col: 1 })
    )
    expect(restored?.overflowBlock).toEqual({ value: 1, col: 1 })
  })

  it('CDC-05b: value=7 (上限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow({ value: 7, col: 1 })
    )
    expect(restored?.overflowBlock).toEqual({ value: 7, col: 1 })
  })

  it('CDC-06a: value=1.5 (非整数) は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 1.5, col: 1 }))
    ).toBeNull()
  })

  it('CDC-06b: value="7" (文字列) は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: '7', col: 1 }))
    ).toBeNull()
  })

  it('CDC-06c: value 欠落は全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow({ col: 1 }))).toBeNull()
  })

  it('CDC-07a: col=-1 は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 3, col: -1 }))
    ).toBeNull()
  })

  it('CDC-07b: col=cols は全体が null になる', () => {
    // makeState の cols=3。
    expect(
      deserializeGameState(encodeWithOverflow({ value: 3, col: 3 }))
    ).toBeNull()
  })

  it('CDC-08a: col=0 (下限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow({ value: 3, col: 0 })
    )
    expect(restored?.overflowBlock).toEqual({ value: 3, col: 0 })
  })

  it('CDC-08b: col=cols-1 (上限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow({ value: 3, col: 2 })
    )
    expect(restored?.overflowBlock).toEqual({ value: 3, col: 2 })
  })

  it('CDC-09a: col=1.5 (非整数) は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 3, col: 1.5 }))
    ).toBeNull()
  })

  it('CDC-09b: col="1" (文字列) は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 3, col: '1' }))
    ).toBeNull()
  })

  it('CDC-09c: col 欠落は全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow({ value: 3 }))).toBeNull()
  })

  it('CDC-10a: overflowBlock が数値だと全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow(5))).toBeNull()
  })

  it('CDC-10b: overflowBlock が文字列だと全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow('x'))).toBeNull()
  })

  it('CDC-10c: overflowBlock が配列だと全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow([]))).toBeNull()
  })

  it('CDC-11: 余分なプロパティ付きでも受理され、{value, col} のみが復元される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow({ value: 3, col: 1, extra: 'x', row: -1 })
    )
    expect(restored?.overflowBlock).toEqual({ value: 3, col: 1 })
  })

  it('CDC-12: はみ出し有り + status=paused は復元対象として従来通り扱われる', () => {
    const state = makeState({
      status: 'paused',
      overflowBlock: { value: 4, col: 0 },
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored && isResumableStatus(restored.status)).toBe(true)
  })

  it('CDC-13: GAME_STATE_FORMAT_VERSION は 2 のまま据え置かれる', () => {
    expect(GAME_STATE_FORMAT_VERSION).toBe(2)
  })
})

describe('gameStateCodec のラン設定 (Issue #108)', () => {
  it('CM-01: mode / difficulty / elapsedMs が往復で保持される', () => {
    const state = makeState({
      mode: 'timeAttack',
      difficulty: 'hard',
      elapsedMs: 12345.5,
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
  })

  it('CM-02: ラン設定が無い旧形式はそのまま受理され、フィールドは付かない', () => {
    const state = makeState()
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.mode).toBeUndefined()
    expect(restored?.difficulty).toBeUndefined()
    expect(restored?.elapsedMs).toBeUndefined()
  })

  it('CM-03: 不正な mode は全体が null になる', () => {
    const state = makeState({
      mode: 'endless' as GameState['mode'],
    })
    expect(deserializeGameState(serializeGameState(state))).toBeNull()
  })

  it('CM-04: 不正な difficulty は全体が null になる', () => {
    const state = makeState({
      difficulty: 'extreme' as GameState['difficulty'],
    })
    expect(deserializeGameState(serializeGameState(state))).toBeNull()
  })

  it('CM-05: 負の elapsedMs は全体が null になる', () => {
    const state = makeState({ elapsedMs: -1 })
    expect(deserializeGameState(serializeGameState(state))).toBeNull()
  })

  it('CM-06: elapsedMs=0 は境界値として受理される', () => {
    const state = makeState({ elapsedMs: 0 })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.elapsedMs).toBe(0)
  })

  it('TD108-SER-01: 全 9 通りの mode × difficulty が elapsedMs=42 で往復する', () => {
    const modes = ['puzzle', 'timeAttack', 'scoreAttack'] as const
    const difficulties = ['easy', 'normal', 'hard'] as const
    for (const mode of modes) {
      for (const difficulty of difficulties) {
        const state = makeState({ mode, difficulty, elapsedMs: 42 })
        expect(deserializeGameState(serializeGameState(state))).toEqual(state)
      }
    }
  })

  it('TD108-SER-02: 明示的な null のラン設定は拒否される', () => {
    const bad = (override: Record<string, unknown>): string =>
      encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), ...override },
      })
    expect(deserializeGameState(bad({ mode: null }))).toBeNull()
    expect(deserializeGameState(bad({ difficulty: null }))).toBeNull()
    expect(deserializeGameState(bad({ elapsedMs: null }))).toBeNull()
  })

  it('TD108-SER-03: 型違い・大文字小文字違いのラン設定は拒否される', () => {
    const bad = (override: Record<string, unknown>): string =>
      encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), ...override },
      })
    expect(deserializeGameState(bad({ mode: 'TimeAttack' }))).toBeNull()
    expect(deserializeGameState(bad({ mode: 'TIMEATTACK' }))).toBeNull()
    expect(deserializeGameState(bad({ mode: 1 }))).toBeNull()
    expect(deserializeGameState(bad({ difficulty: 'Easy' }))).toBeNull()
    expect(deserializeGameState(bad({ difficulty: 'HARD' }))).toBeNull()
    expect(deserializeGameState(bad({ difficulty: 2 }))).toBeNull()
    expect(deserializeGameState(bad({ elapsedMs: '42' }))).toBeNull()
    expect(deserializeGameState(bad({ elapsedMs: true }))).toBeNull()
  })

  it('TD108-SER-04: mode だけの state は他のラン設定が無いまま往復する', () => {
    const state = makeState({ mode: 'scoreAttack' })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.mode).toBe('scoreAttack')
    expect(restored && 'difficulty' in restored).toBe(false)
    expect(restored && 'elapsedMs' in restored).toBe(false)
  })
})
