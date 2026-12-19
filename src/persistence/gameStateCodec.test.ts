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
import { singleCellPiece } from '../game/piece'
import {
  GAME_STATE_FORMAT_VERSION,
  serializeGameState,
  deserializeGameState,
  isResumableStatus,
  pickResumableState,
} from './gameStateCodec'
import { gameModeOf } from '../game/mode'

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
    nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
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
      const state = makeState({
        board,
        nextBlocks: [singleCellPiece(7), singleCellPiece(1)],
      })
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
      const state = makeState({
        score: 42,
        nextBlocks: [singleCellPiece(3), singleCellPiece(1)],
      })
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

    it('env.v=4 (バージョン不一致) → null', () => {
      expect(
        deserializeGameState(encodeRaw({ v: 4, state: makeState() }))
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
          nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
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

    it('row=-4.0001 → null (下限境界未満)', () => {
      // Issue #110: 下限は最も背の高いピースのスポーン時アンカー行
      // (SPAWN_ROW - 2 = -4) まで広がった。
      expect(
        deserializeGameState(
          withFalling({ value: 1, col: 0, row: -4.0001, velocity: 0 })
        )
      ).toBeNull()
    })

    it('row=-4 ちょうどは受理される (Issue #110 の新下限境界)', () => {
      const restored = deserializeGameState(
        withFalling({ value: 1, col: 0, row: -4, velocity: 0 })
      )
      expect(restored).not.toBeNull()
      expect(restored?.fallingBlock?.row).toBe(-4)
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
          nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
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
  it('C7: 往復で nextBlocks のピースと順序が保存される', () => {
    const state = makeState({
      nextBlocks: [singleCellPiece(7), singleCellPiece(3)],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.nextBlocks).toEqual([
      singleCellPiece(7),
      singleCellPiece(3),
    ])
  })

  it('C8: 復元された nextBlocks は元の配列と参照を共有しない', () => {
    const state = makeState({
      nextBlocks: [singleCellPiece(2), singleCellPiece(6)],
    })
    const encoded = serializeGameState(state)
    // シリアライズ後に元を書き換えても、復元結果には影響しない。
    state.nextBlocks[0] = singleCellPiece(5)
    const restored = deserializeGameState(encoded)
    expect(restored?.nextBlocks).toEqual([
      singleCellPiece(2),
      singleCellPiece(6),
    ])
    expect(restored?.nextBlocks).not.toBe(state.nextBlocks)
    // 2 回復元しても互いに別参照。
    const restored2 = deserializeGameState(encoded)
    expect(restored2?.nextBlocks).toEqual([
      singleCellPiece(2),
      singleCellPiece(6),
    ])
    expect(restored2?.nextBlocks).not.toBe(restored?.nextBlocks)
  })

  it('C9: row=-2 (スポーン位置) の fallingBlock を含む往復で欠落しない', () => {
    const state = makeState({
      fallingBlock: { value: 4, col: 1, row: -2, velocity: 0 },
      nextBlocks: [singleCellPiece(1), singleCellPiece(7)],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.fallingBlock?.row).toBe(-2)
  })
})

/**
 * overflowCells の永続化 (Issue #71 の overflowBlock を Issue #110 で一般化)。
 *
 * 任意項目として追加され、欠落 / 空は「はみ出し無し」で、復元結果に
 * プロパティ自体を持たせない。不正な値が入った場合は、はみ出しだけを
 * 落とすのではなく全体を null で弾く (既存フィールドと同じ検証方針)。
 */
describe('gameStateCodec の overflowCells (Issue #110)', () => {
  /** 生の state オブジェクトに overflowCells を差し込んでエンコードする。 */
  function encodeWithOverflow(overflowCells: unknown): string {
    const state = { ...makeState(), overflowCells }
    return encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
  }

  it('CDC-01: overflowCells=[{value:3, col:2, row:-1}] が往復で同一に復元される', () => {
    const state = makeState({
      overflowCells: [{ value: 3, col: 2, row: -1 }],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
  })

  it('CDC-01b: 同列に複数のはみ出し (row -1 / -2) も往復で同一に復元される', () => {
    const state = makeState({
      overflowCells: [
        { value: 3, col: 2, row: -2 },
        { value: 4, col: 2, row: -1 },
        { value: 5, col: 0, row: -1 },
      ],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
  })

  it('CDC-02: overflowCells 項目欠落は復元成功し、結果に overflowCells プロパティが無い', () => {
    const restored = deserializeGameState(
      encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state: makeState() })
    )
    expect(restored).not.toBeNull()
    expect(restored && 'overflowCells' in restored).toBe(false)
  })

  it('CDC-03: overflowCells:[] の往復では「無し」として扱われ、プロパティが付かない', () => {
    const state = makeState({ overflowCells: [] })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored && 'overflowCells' in restored).toBe(false)
    expect(restored?.overflowCells ?? []).toEqual([])
  })

  it('CDC-04a: value=0 は不正で全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 0, col: 1, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-04b: value=8 は不正で全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 8, col: 1, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-05a: value=1 (下限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 1, col: 1, row: -1 }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 1, col: 1, row: -1 }])
  })

  it('CDC-05b: value=7 (上限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 7, col: 1, row: -1 }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 7, col: 1, row: -1 }])
  })

  it('CDC-06a: value=1.5 (非整数) は全体が null になる', () => {
    expect(
      deserializeGameState(
        encodeWithOverflow([{ value: 1.5, col: 1, row: -1 }])
      )
    ).toBeNull()
  })

  it('CDC-06b: value="7" (文字列) は全体が null になる', () => {
    expect(
      deserializeGameState(
        encodeWithOverflow([{ value: '7', col: 1, row: -1 }])
      )
    ).toBeNull()
  })

  it('CDC-06c: value 欠落は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ col: 1, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-07a: col=-1 は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 3, col: -1, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-07b: col=cols は全体が null になる', () => {
    // makeState の cols=3。
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 3, col: 3, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-08a: col=0 (下限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 3, col: 0, row: -1 }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 0, row: -1 }])
  })

  it('CDC-08b: col=cols-1 (上限) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 3, col: 2, row: -1 }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
  })

  it('CDC-09a: col=1.5 (非整数) は全体が null になる', () => {
    expect(
      deserializeGameState(
        encodeWithOverflow([{ value: 3, col: 1.5, row: -1 }])
      )
    ).toBeNull()
  })

  it('CDC-09b: col="1" (文字列) は全体が null になる', () => {
    expect(
      deserializeGameState(
        encodeWithOverflow([{ value: 3, col: '1', row: -1 }])
      )
    ).toBeNull()
  })

  it('CDC-09c: col 欠落は全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 3, row: -1 }]))
    ).toBeNull()
  })

  it('CDC-09d: row=0 は全体が null になる (はみ出しは row <= -1)', () => {
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 3, col: 1, row: 0 }]))
    ).toBeNull()
  })

  it('CDC-09e: (col, row) の重複は全体が null になる', () => {
    expect(
      deserializeGameState(
        encodeWithOverflow([
          { value: 3, col: 1, row: -1 },
          { value: 4, col: 1, row: -1 },
        ])
      )
    ).toBeNull()
  })

  it('CDC-10a: overflowCells が数値だと全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow(5))).toBeNull()
  })

  it('CDC-10b: overflowCells が文字列だと全体が null になる', () => {
    expect(deserializeGameState(encodeWithOverflow('x'))).toBeNull()
  })

  it('CDC-10c: overflowCells が非配列オブジェクトだと全体が null になる', () => {
    expect(
      deserializeGameState(encodeWithOverflow({ value: 3, col: 1, row: -1 }))
    ).toBeNull()
  })

  it('CDC-11: 余分なプロパティ付きでも受理され、{value, col, row} のみが復元される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 3, col: 1, row: -1, extra: 'x' }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 1, row: -1 }])
  })

  it('CDC-12: はみ出し有り + status=paused は復元対象として従来通り扱われる', () => {
    const state = makeState({
      status: 'paused',
      overflowCells: [{ value: 4, col: 0, row: -1 }],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored && isResumableStatus(restored.status)).toBe(true)
  })

  it('CDC-13: GAME_STATE_FORMAT_VERSION は 3 (Issue #110 でピース化)', () => {
    expect(GAME_STATE_FORMAT_VERSION).toBe(3)
  })

  it('CDC-14a: row=-rows-1 は全体が null になる (はみ出し行の下限, PR #127 レビュー)', () => {
    // makeState の rows=4。正規のはみ出し行は -rows 以上であり、それより
    // 深い行を受理すると findClearablePositions がその行から走査して
    // 凍結しうるため弾く。
    expect(
      deserializeGameState(encodeWithOverflow([{ value: 3, col: 1, row: -5 }]))
    ).toBeNull()
    expect(
      deserializeGameState(
        encodeWithOverflow([{ value: 3, col: 1, row: -100000000 }])
      )
    ).toBeNull()
  })

  it('CDC-14b: row=-rows (下限ちょうど) は受理される', () => {
    const restored = deserializeGameState(
      encodeWithOverflow([{ value: 3, col: 1, row: -4 }])
    )
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 1, row: -4 }])
  })

  it('CDC-14c: overflowCells の件数は cols*rows が上限 (上限ちょうどは受理、上限+1 は null)', () => {
    // makeState は cols=3, rows=4 で上限 12。(col, row) の組は
    // row -1..-4 × col 0..2 の 12 通りが最大で、13 件目は行の下限も
    // 越えるため、件数上限と合わせて全体が null になることを固定する。
    const atCap: { value: number; col: number; row: number }[] = []
    for (let row = -1; row >= -4; row--) {
      for (let col = 0; col < 3; col++) {
        atCap.push({ value: (atCap.length % 7) + 1, col, row })
      }
    }
    expect(atCap).toHaveLength(12)
    const restored = deserializeGameState(encodeWithOverflow(atCap))
    expect(restored?.overflowCells).toHaveLength(12)
    expect(
      deserializeGameState(
        encodeWithOverflow([...atCap, { value: 1, col: 0, row: -5 }])
      )
    ).toBeNull()
  })

  it('CDC-15: overflowCells と overflowBlock の混在では overflowCells が勝つ (PR #127 レビュー)', () => {
    // 混在ペイロードは手作りでしか起きない (正規の v2 セーブは
    // overflowCells を持たない)。現行形式の overflowCells を優先し、
    // overflowBlock は無視されることを固定する。
    const state = {
      ...makeState(),
      overflowCells: [{ value: 3, col: 2, row: -1 }],
      overflowBlock: { value: 6, col: 1 },
    }
    const restored = deserializeGameState(
      encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
    )
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
    expect(restored && 'overflowBlock' in restored).toBe(false)
  })
})

/**
 * 旧形式 (v2) の移行 (Issue #110)。
 *
 * v2 のセーブ / URL は破棄せず、読み込み時に新形式へ移行する:
 * 数値の Next キュー → 1 セルピース、単一 overflowBlock → row -1 の
 * はみ出しセル、cells を持たない fallingBlock → そのまま (読み出し側が
 * 1 セルピースとして解釈する)。
 */
describe('gameStateCodec の旧形式 v2 移行 (Issue #110)', () => {
  it('MIG-01: v2 の数値キュー [3, 5] は 1 セルピースのキューへ移行される', () => {
    const legacy = { ...makeState(), nextBlocks: [3, 5] }
    const restored = deserializeGameState(encodeRaw({ v: 2, state: legacy }))
    expect(restored?.nextBlocks).toEqual([
      singleCellPiece(3),
      singleCellPiece(5),
    ])
  })

  it('MIG-02: v2 の overflowBlock={value:3, col:2} は row -1 のはみ出しセルへ移行される', () => {
    const legacy = { ...makeState(), overflowBlock: { value: 3, col: 2 } }
    const restored = deserializeGameState(encodeRaw({ v: 2, state: legacy }))
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
    expect(restored && 'overflowBlock' in restored).toBe(false)
  })

  it('MIG-03: v2 の fallingBlock (cells 無し) は cells を持たないまま復元される', () => {
    const legacy = {
      ...makeState(),
      fallingBlock: { value: 4, col: 1, row: -2, velocity: 0 },
    }
    const restored = deserializeGameState(encodeRaw({ v: 2, state: legacy }))
    expect(restored?.fallingBlock).toEqual({
      value: 4,
      col: 1,
      row: -2,
      velocity: 0,
    })
  })

  it('MIG-04: v2 でも不正な overflowBlock (value=0) は全体が null になる', () => {
    const legacy = { ...makeState(), overflowBlock: { value: 0, col: 1 } }
    expect(deserializeGameState(encodeRaw({ v: 2, state: legacy }))).toBeNull()
  })
})

/**
 * ピース形式の検証と移行の詳細 (Issue #110)。
 *
 * キュー / 落下ピースのセル集合検証 (形状・セル数・アンカー・値域・
 * オフセット域) と、v3 エンベロープ内での旧要素の寛容な受理
 * (CDC-M5 / M6 は意図的な lenient-decode の固定)、3 形式同時移行。
 */
describe('gameStateCodec のピース検証 (Issue #110)', () => {
  /** v3 エンベロープに任意の nextBlocks を差し込んでエンコードする。 */
  function encodeWithQueue(nextBlocks: unknown): string {
    const state = { ...makeState(), nextBlocks }
    return encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
  }

  /** v3 エンベロープに任意の fallingBlock を差し込んでエンコードする。 */
  function encodeWithFalling(fallingBlock: unknown): string {
    const state = { ...makeState(), fallingBlock }
    return encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
  }

  it('CDC-M1: falling L + 同列 2 はみ出し + キュー [straight, j] の複合局面が往復で同一', () => {
    const state = makeState({
      cols: 5,
      rows: 10,
      board: emptyBoard(10, 5),
      fallingBlock: {
        value: 2,
        col: 2,
        row: 3.5,
        velocity: 0.5,
        cells: [
          { value: 2, dCol: 0, dRow: 0 },
          { value: 3, dCol: 0, dRow: 1 },
          { value: 4, dCol: 1, dRow: 1 },
        ],
      },
      overflowCells: [
        { value: 5, col: 2, row: -2 },
        { value: 6, col: 2, row: -1 },
      ],
      nextBlocks: [
        {
          shape: 'straight',
          cells: [
            { value: 5, dCol: 0, dRow: 0 },
            { value: 6, dCol: 1, dRow: 0 },
            { value: 7, dCol: 2, dRow: 0 },
          ],
        },
        {
          shape: 'j',
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 0, dRow: 1 },
            { value: 3, dCol: -1, dRow: 1 },
          ],
        },
      ],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
  })

  it('CDC-M2a: 未知の形状名 (t) のキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          { shape: 't', cells: [{ value: 1, dCol: 0, dRow: 0 }] },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2b: オフセットが重複するキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'domino',
            cells: [
              { value: 1, dCol: 1, dRow: 0 },
              { value: 2, dCol: 1, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2c: アンカーセル (0,0) を含まないキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'domino',
            cells: [
              { value: 1, dCol: 1, dRow: 0 },
              { value: 2, dCol: 2, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2d: アンカーセルが 2 つあるキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'l',
            cells: [
              { value: 1, dCol: 0, dRow: 0 },
              { value: 2, dCol: 0, dRow: 0 },
              { value: 3, dCol: 1, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2e: 形状とセル数が一致しないキューピース (domino に 3 セル) は全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'domino',
            cells: [
              { value: 1, dCol: 0, dRow: 0 },
              { value: 2, dCol: 1, dRow: 0 },
              { value: 3, dCol: 2, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2f: 形状とセル数が一致しないキューピース (single に 2 セル) は全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'single',
            cells: [
              { value: 1, dCol: 0, dRow: 0 },
              { value: 2, dCol: 1, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2g: セル値 8 のキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          { shape: 'single', cells: [{ value: 8, dCol: 0, dRow: 0 }] },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2h: オフセット成分 3 のキューピースは全体が null (許容域は -2..2)', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'domino',
            cells: [
              { value: 1, dCol: 0, dRow: 0 },
              { value: 2, dCol: 3, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M2i: 非整数オフセットのキューピースは全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithQueue([
          {
            shape: 'domino',
            cells: [
              { value: 1, dCol: 0, dRow: 0 },
              { value: 2, dCol: 0.5, dRow: 0 },
            ],
          },
          singleCellPiece(1),
        ])
      )
    ).toBeNull()
  })

  it('CDC-M3a: オフセットが重複する falling cells は全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 1,
          row: 0,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 0, dRow: 0 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M3b: アンカーセルを欠く falling cells は全体が null', () => {
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 1,
          row: 0,
          velocity: 0,
          cells: [
            { value: 1, dCol: 1, dRow: 0 },
            { value: 2, dCol: 2, dRow: 0 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M3c: 4 セルの falling cells は全体が null (上限 3 セル)', () => {
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 1,
          row: 0,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 1, dRow: 0 },
            { value: 3, dCol: 0, dRow: 1 },
            { value: 4, dCol: 1, dRow: 1 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M4: falling の value はアンカーセルの値が正で、ペイロードの value は上書きされる', () => {
    const restored = deserializeGameState(
      encodeWithFalling({
        value: 5,
        col: 1,
        row: 0,
        velocity: 0,
        cells: [
          { value: 3, dCol: 0, dRow: 0 },
          { value: 2, dCol: 0, dRow: 1 },
          { value: 4, dCol: 1, dRow: 1 },
        ],
      })
    )
    expect(restored?.fallingBlock?.value).toBe(3)
    expect(restored?.fallingBlock?.cells).toEqual([
      { value: 3, dCol: 0, dRow: 0 },
      { value: 2, dCol: 0, dRow: 1 },
      { value: 4, dCol: 1, dRow: 1 },
    ])
  })

  it('CDC-M7a: falling のセルが左壁の外 (col 0 + dCol -1) なら全体が null (PR #127 レビュー)', () => {
    // col とオフセットが個別には妥当でも、絶対位置が盤外のピースは
    // 着地できずソフトロックするため弾く。
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 0,
          row: 0,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: -1, dRow: 0 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M7b: falling のセルが右壁の外 (col=cols-1 + dCol 1) なら全体が null', () => {
    // makeState の cols=3。
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 2,
          row: 0,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 1, dRow: 0 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M7c: 両壁に張り付くピース (左端 straight / 右端 j) は受理される', () => {
    const straight = deserializeGameState(
      encodeWithFalling({
        value: 1,
        col: 0,
        row: 1,
        velocity: 0,
        cells: [
          { value: 1, dCol: 0, dRow: 0 },
          { value: 2, dCol: 1, dRow: 0 },
          { value: 3, dCol: 2, dRow: 0 },
        ],
      })
    )
    expect(straight?.fallingBlock?.cells).toHaveLength(3)
    const j = deserializeGameState(
      encodeWithFalling({
        value: 1,
        col: 2,
        row: 0,
        velocity: 0,
        cells: [
          { value: 1, dCol: 0, dRow: 0 },
          { value: 2, dCol: 0, dRow: 1 },
          { value: 3, dCol: -1, dRow: 1 },
        ],
      })
    )
    expect(j?.fallingBlock?.cells).toHaveLength(3)
  })

  it('CDC-M7d: falling のセル行が盤面の下 (row + dRow >= rows) なら全体が null', () => {
    // makeState の rows=4。アンカー行 3 は妥当でも dRow 1 のセルは行 4。
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 1,
          row: 3,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 0, dRow: 1 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M7e: falling のセル行が下限未満 (row + dRow < MIN_FALLING_ROW) なら全体が null', () => {
    // アンカー行 -4 (= SPAWN_ROW - 2, 下限ちょうど) でも dRow -1 の
    // セルは行 -5 になり、アンカー行と同じ下限で弾く。
    expect(
      deserializeGameState(
        encodeWithFalling({
          value: 1,
          col: 1,
          row: -4,
          velocity: 0,
          cells: [
            { value: 1, dCol: 0, dRow: 0 },
            { value: 2, dCol: 0, dRow: -1 },
          ],
        })
      )
    ).toBeNull()
  })

  it('CDC-M5 (意図的な固定): v3 エンベロープでも数値キュー要素は 1 セルピースとして復元される', () => {
    // Deliberate pin (CDC-M5): validateQueuedPiece はバージョンによらず
    // 数値要素を singleCellPiece へ移行する寛容なデコードが現行仕様。
    // v3 だからといって数値要素を弾く厳格化は行われていないことを固定する。
    const state = { ...makeState(), nextBlocks: [3, 5] }
    const restored = deserializeGameState(
      encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
    )
    expect(restored?.nextBlocks).toEqual([
      singleCellPiece(3),
      singleCellPiece(5),
    ])
  })

  it('CDC-M6 (意図的な固定): 形状名とオフセット形が一致しないキューピースもセル数だけ見て受理される', () => {
    // Deliberate pin (CDC-M6): 検証は「セル数が形状定義と一致すること」
    // までで、オフセットの形そのもの (straight なのに L 形) は照合しない
    // 寛容なデコードが現行仕様。そのまま受理されることを固定する。
    const oddPiece = {
      shape: 'straight',
      cells: [
        { value: 2, dCol: 0, dRow: 0 },
        { value: 3, dCol: 0, dRow: 1 },
        { value: 4, dCol: 1, dRow: 1 },
      ],
    }
    const restored = deserializeGameState(
      encodeWithQueue([oddPiece, singleCellPiece(1)])
    )
    expect(restored?.nextBlocks[0]).toEqual(oddPiece)
  })

  it('MIG-M1: v2 の数値キュー + overflowBlock + cells 無し fallingBlock が 1 つの局面で同時に移行される', () => {
    const legacy = {
      ...makeState(),
      nextBlocks: [3, 5],
      overflowBlock: { value: 6, col: 1 },
      fallingBlock: { value: 4, col: 1, row: -2, velocity: 0 },
    }
    const restored = deserializeGameState(encodeRaw({ v: 2, state: legacy }))
    expect(restored).not.toBeNull()
    // 数値キュー → 1 セルピース。
    expect(restored?.nextBlocks).toEqual([
      singleCellPiece(3),
      singleCellPiece(5),
    ])
    // 単一はみ出し → row -1 のはみ出しセル。
    expect(restored?.overflowCells).toEqual([{ value: 6, col: 1, row: -1 }])
    // cells 無し fallingBlock は cells を持たないまま。
    expect(restored?.fallingBlock).toEqual({
      value: 4,
      col: 1,
      row: -2,
      velocity: 0,
    })
    // 旧キー overflowBlock は復元結果に残らない。
    expect(restored && 'overflowBlock' in restored).toBe(false)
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

  it('CM-02 / SAVE-05: ラン設定が無い旧形式はそのまま受理され、フィールドは付かず、gameModeOf は timeAttack を返す', () => {
    const state = makeState()
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.mode).toBeUndefined()
    expect(restored?.difficulty).toBeUndefined()
    expect(restored?.elapsedMs).toBeUndefined()
    // キーは付かないが、読み取り側の正規化では既定モード timeAttack。
    expect(restored && 'mode' in restored).toBe(false)
    expect(restored && gameModeOf(restored)).toBe('timeAttack')
  })

  it('CM-03: 不正な mode は全体が null になる', () => {
    const state = makeState({
      mode: 'endless' as GameState['mode'],
    })
    expect(deserializeGameState(serializeGameState(state))).toBeNull()
    // 注 (Issue #148): 'puzzle' (小文字) は不正値ではない。旧セーブの
    // 移行対象として唯一受理され timeAttack へ読み替えられるため、
    // CM-03 の不正リストには入れない (SAVE-01 / SAVE-03 が固定する)。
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

  it('SAVE-04 (旧 TD108-SER-01): 全 6 通り (2 モード × 3 難易度) が elapsedMs=42 で往復する', () => {
    const modes = ['timeAttack', 'scoreAttack'] as const
    const difficulties = ['easy', 'normal', 'hard'] as const
    for (const mode of modes) {
      for (const difficulty of difficulties) {
        const state = makeState({ mode, difficulty, elapsedMs: 42 })
        expect(deserializeGameState(serializeGameState(state))).toEqual(state)
      }
    }
  })

  it('SAVE-01: 生の v3 エンベロープの mode=puzzle は timeAttack へ移行し、他フィールドはそのまま保持される', () => {
    const raw = encodeRaw({
      v: GAME_STATE_FORMAT_VERSION,
      state: {
        ...makeState(),
        mode: 'puzzle',
        difficulty: 'hard',
        elapsedMs: 42,
      },
    })
    const restored = deserializeGameState(raw)
    expect(restored).not.toBeNull()
    expect(restored?.mode).toBe('timeAttack')
    expect(restored?.difficulty).toBe('hard')
    expect(restored?.elapsedMs).toBe(42)
    // モード以外のフィールドは入力と完全一致する。
    expect(restored).toEqual({
      ...makeState(),
      mode: 'timeAttack',
      difficulty: 'hard',
      elapsedMs: 42,
    })
  })

  it('SAVE-02: 移行した state を再エンコードすると puzzle は残らず、再復元は 1 回目と深く一致する', () => {
    const raw = encodeRaw({
      v: GAME_STATE_FORMAT_VERSION,
      state: {
        ...makeState(),
        mode: 'puzzle',
        difficulty: 'hard',
        elapsedMs: 42,
      },
    })
    const first = deserializeGameState(raw)
    expect(first).not.toBeNull()
    if (!first) return
    const reencoded = serializeGameState(first)
    expect(reencoded).not.toContain('puzzle')
    const second = deserializeGameState(reencoded)
    expect(second).toEqual(first)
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
    // SAVE-03 (Issue #148): 'puzzle' 小文字だけが移行の免除対象で、
    // 大文字混じりや他の綴り・型はすべて拒否される。
    expect(deserializeGameState(bad({ mode: 'endless' }))).toBeNull()
    expect(deserializeGameState(bad({ mode: 'PUZZLE' }))).toBeNull()
    expect(deserializeGameState(bad({ mode: 'Puzzle' }))).toBeNull()
    expect(deserializeGameState(bad({ mode: true }))).toBeNull()
    expect(deserializeGameState(bad({ mode: null }))).toBeNull()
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

/**
 * pendingGarbage の永続化 (Issue #145)。
 *
 * 任意項目として追加され、欠落 / 空は「保留なし」で、復元結果に
 * プロパティ自体を持たせない (overflowCells と同じ慣例)。不正な値
 * (明示 null・非配列・不正要素) は全体を null で弾く。長さの上限は
 * overflowCells と同じく cols * rows で、上限ちょうどを CDC-PG7、
 * 上限超過の棄却を CDC-PG9 で固定する。
 */
describe('gameStateCodec の pendingGarbage (Issue #145)', () => {
  /** 生の state オブジェクトに pendingGarbage を差し込んでエンコードする。 */
  function encodeWithPending(pendingGarbage: unknown): string {
    const state = { ...makeState(), pendingGarbage }
    return encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state })
  }

  it('CDC-PG1: pendingGarbage=[3,1,7] が順序・値そのまま往復復元される (1 と 7 は妥当な BlockValue)', () => {
    const state = makeState({ pendingGarbage: [3, 1, 7] })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.pendingGarbage).toEqual([3, 1, 7])
  })

  it('CDC-PG2: pendingGarbage 項目欠落は復元成功し、結果に pendingGarbage プロパティが無い', () => {
    const restored = deserializeGameState(
      encodeRaw({ v: GAME_STATE_FORMAT_VERSION, state: makeState() })
    )
    expect(restored).not.toBeNull()
    expect(restored && 'pendingGarbage' in restored).toBe(false)
  })

  it('CDC-PG3: pendingGarbage:[] は「無し」として扱われプロパティが付かず、再シリアライズは欠落局面と一致する', () => {
    const state = makeState({ pendingGarbage: [] })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored && 'pendingGarbage' in restored).toBe(false)
    expect(serializeGameState(restored!)).toBe(serializeGameState(makeState()))
  })

  it('CDC-PG4: pendingGarbage=null (明示) は全体が null になる', () => {
    expect(deserializeGameState(encodeWithPending(null))).toBeNull()
  })

  it('CDC-PG5: pendingGarbage が非配列 (3 / "3" / {0:3} / true) は全体が null になる', () => {
    for (const bad of [3, '3', { 0: 3 }, true]) {
      expect(deserializeGameState(encodeWithPending(bad))).toBeNull()
    }
  })

  it('CDC-PG6: 不正な要素 ([0] / [8] / [1.5] / ["3"] / [null] / [3,0]) は全体が null になる', () => {
    for (const bad of [[0], [8], [1.5], ['3'], [null], [3, 0]]) {
      expect(deserializeGameState(encodeWithPending(bad))).toBeNull()
    }
  })

  it('CDC-PG7: 長さ 12 の pendingGarbage がそのまま往復復元される (makeState は 3×4 で上限 cols*rows=12 ちょうど)', () => {
    const values: BlockValue[] = [1, 2, 3, 4, 5, 6, 7, 1, 2, 3, 4, 5]
    const state = makeState({ pendingGarbage: values })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.pendingGarbage).toEqual(values)
    expect(restored?.pendingGarbage).toHaveLength(12)
  })

  it('CDC-PG8: pendingGarbage と overflowCells の両方が往復で保持される', () => {
    const state = makeState({
      pendingGarbage: [2, 3],
      overflowCells: [{ value: 3, col: 2, row: -1 }],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored?.pendingGarbage).toEqual([2, 3])
    expect(restored?.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
  })

  it('CDC-PG9: pendingGarbage の長さ 13 が上限 (cols*rows=12) を超えると全体が null になる', () => {
    const overCap: BlockValue[] = Array.from(
      { length: 13 },
      (_, i) => ((i % 7) + 1) as BlockValue
    )
    expect(deserializeGameState(encodeWithPending(overCap))).toBeNull()
  })
})

describe('gameStateCodec のお邪魔由来マーク検証 (Issue #159)', () => {
  /** 妥当な局面をシリアライズし、エンベロープ生 JSON として取り出す。 */
  function rawEnvelope(state: GameState): {
    v: number
    state: Record<string, unknown>
  } {
    return JSON.parse(decodeURIComponent(serializeGameState(state))) as {
      v: number
      state: Record<string, unknown>
    }
  }

  it('G159-S01: garbageCells: null は「マーク無し」として復元される', () => {
    const raw = rawEnvelope(makeState())
    raw.state.garbageCells = null
    const restored = deserializeGameState(encodeRaw(raw))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toBeUndefined()
    expect(restored && 'garbageCells' in restored).toBe(false)
  })

  it('G159-S02: 行長が cols と合わない garbageCells (短い行 / 長い行) は棄却される', () => {
    // makeState は 4 行 × 3 列。外側の行数は正しいが 1 行だけ長さが違う。
    const shortRow = rawEnvelope(makeState())
    shortRow.state.garbageCells = [
      [false, false, false],
      [false, false],
      [false, false, false],
      [false, false, false],
    ]
    expect(deserializeGameState(encodeRaw(shortRow))).toBeNull()

    const longRow = rawEnvelope(makeState())
    longRow.state.garbageCells = [
      [false, false, false],
      [false, false, false, false],
      [false, false, false],
      [false, false, false],
    ]
    expect(deserializeGameState(encodeRaw(longRow))).toBeNull()
  })

  it('G159-S03: garbageCells がオブジェクト / 文字列の場合は棄却される', () => {
    const asObject = rawEnvelope(makeState())
    asObject.state.garbageCells = { 0: [true, false, false] }
    expect(deserializeGameState(encodeRaw(asObject))).toBeNull()

    const asString = rawEnvelope(makeState())
    asString.state.garbageCells = 'true,false,false'
    expect(deserializeGameState(encodeRaw(asString))).toBeNull()
  })

  it('G159-S04: 全 false の同寸法グリッドは「マーク無し」へ正規化されて復元される', () => {
    const raw = rawEnvelope(makeState())
    raw.state.garbageCells = [
      [false, false, false],
      [false, false, false],
      [false, false, false],
      [false, false, false],
    ]
    const restored = deserializeGameState(encodeRaw(raw))
    expect(restored).not.toBeNull()
    expect(restored!.garbageCells).toBeUndefined()
    expect(restored && 'garbageCells' in restored).toBe(false)
  })

  it('G159-S05a: はみ出しの garbage が文字列 "true" の場合は棄却される', () => {
    const state = makeState({
      overflowCells: [{ value: 5, col: 1, row: -1 }],
    })
    const raw = rawEnvelope(state)
    ;(raw.state.overflowCells as Record<string, unknown>[])[0].garbage = 'true'
    expect(deserializeGameState(encodeRaw(raw))).toBeNull()
  })

  it('G159-S05b: はみ出しの garbage: false はフラグを落として復元される', () => {
    const state = makeState({
      overflowCells: [{ value: 5, col: 1, row: -1, garbage: false }],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).not.toBeNull()
    expect(restored!.overflowCells).toEqual([{ value: 5, col: 1, row: -1 }])
    expect(
      restored!.overflowCells![0] && 'garbage' in restored!.overflowCells![0]
    ).toBe(false)
  })

  it('G159-S05c: 盤面グリッド無しで、はみ出しマークだけの局面が往復保持される', () => {
    const state = makeState({
      overflowCells: [{ value: 5, col: 1, row: -1, garbage: true }],
    })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored!.garbageCells).toBeUndefined()
    expect(restored!.overflowCells).toEqual([
      { value: 5, col: 1, row: -1, garbage: true },
    ])
  })

  it('G159-S06: 旧形式の単一 overflowBlock から復元したはみ出しセルに garbage プロパティは付かない', () => {
    const legacy = { ...makeState(), overflowBlock: { value: 3, col: 2 } }
    const restored = deserializeGameState(encodeRaw({ v: 2, state: legacy }))
    expect(restored).not.toBeNull()
    expect(restored!.overflowCells).toEqual([{ value: 3, col: 2, row: -1 }])
    expect(
      restored!.overflowCells![0] && 'garbage' in restored!.overflowCells![0]
    ).toBe(false)
    expect(restored!.garbageCells).toBeUndefined()
  })

  it('G159-S07: 形式バージョンは 3 のままで、マーク付き局面のエンベロープも v:3 を運ぶ', () => {
    expect(GAME_STATE_FORMAT_VERSION).toBe(3)
    const board = emptyBoard(4, 3)
    board[3][0] = 3
    const garbageCells = [
      [false, false, false],
      [false, false, false],
      [false, false, false],
      [true, false, false],
    ]
    const state = makeState({ board, garbageCells })
    const raw = rawEnvelope(state)
    expect(raw.v).toBe(3)
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored!.garbageCells).toEqual(garbageCells)
  })

  it('G159-S08: 空セル (board が null) への garbageCells マークは棄却される', () => {
    // makeState の盤面は全セル null。その空セルへの true マークは
    // 実在しないセルの属性であり意味的に矛盾するため、寸法不整合や
    // 型違いと同様にセーブ全体が棄却される (PR #167 レビュー nit)。
    const raw = rawEnvelope(makeState())
    raw.state.garbageCells = [
      [false, false, false],
      [false, true, false],
      [false, false, false],
      [false, false, false],
    ]
    expect(deserializeGameState(encodeRaw(raw))).toBeNull()

    // 占有セルへの正当なマークと混在していても、空セルへのマークが
    // 1 つあれば全体が棄却される (部分的に落として受理はしない)。
    const board = emptyBoard(4, 3)
    board[3][0] = 3
    const mixed = rawEnvelope(makeState({ board }))
    mixed.state.garbageCells = [
      [false, false, false],
      [false, true, false],
      [false, false, false],
      [true, false, false],
    ]
    expect(deserializeGameState(encodeRaw(mixed))).toBeNull()
  })

  it('G159-S09: 占有セルへの garbageCells マークは従来通り復元される (対照)', () => {
    const board = emptyBoard(4, 3)
    board[3][0] = 3
    board[3][1] = 4
    const garbageCells = [
      [false, false, false],
      [false, false, false],
      [false, false, false],
      [true, false, false],
    ]
    const state = makeState({ board, garbageCells })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored!.garbageCells).toEqual(garbageCells)
  })
})

describe('gameStateCodec の moves (Issue #176)', () => {
  it('M176-CDC-01: moves:42 が往復で保存され、moves:0 も「在る」値として往復する', () => {
    const state = makeState({ moves: 42 })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.moves).toBe(42)
    expect(restored).toEqual(state)

    const zero = makeState({ moves: 0 })
    const restoredZero = deserializeGameState(serializeGameState(zero))
    expect(restoredZero?.moves).toBe(0)
    expect(restoredZero && 'moves' in restoredZero).toBe(true)
    expect(restoredZero).toEqual(zero)
  })

  it('M176-CDC-02: moves キーが無い state は、復元結果にも moves を持たない', () => {
    const state = makeState()
    expect('moves' in state).toBe(false)
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored && 'moves' in restored).toBe(false)
  })

  it('M176-CDC-03: moves: null は明示的に不正で全体が null になる', () => {
    const env = encodeRaw({
      v: GAME_STATE_FORMAT_VERSION,
      state: { ...makeState(), moves: null },
    })
    expect(deserializeGameState(env)).toBeNull()
  })

  it('M176-CDC-04: 不正な moves (負値・非整数・文字列・真偽値・オブジェクト・配列) は全体が null になる', () => {
    // NaN / Infinity はここには含めない: JSON.stringify は両者を
    // null へ変換するため、encodeRaw 経由では M176-CDC-03 の
    // 明示的 null ケースと重複し、デコーダの数値検証を実際には
    // 通らない (レビュー N4)。非有限値は M176-CDC-04b で扱う。
    const invalid: unknown[] = [-1, 1.5, '42', true, {}, []]
    for (const moves of invalid) {
      const env = encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), moves },
      })
      expect(deserializeGameState(env)).toBeNull()
    }
  })

  it('M176-CDC-04b: 非有限な moves は手書きペイロードの 1e999 リテラル経由で実際に検証へ届き、全体が null になる', () => {
    // デコーダは文字列専用で、JSON には NaN リテラルが存在せず
    // Infinity リテラルも無いため、stringify 経由では非有限値を
    // 届けられない。代わりに JSON テキストへ指数リテラル 1e999 を
    // 手書きする: JSON.parse はこれを Infinity として読み取るため、
    // デコーダの数値検証 (Number.isInteger 等) が実際に働く。
    function encodeWithMovesToken(token: string): string {
      const base = JSON.stringify({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), moves: 0 },
      })
      const replaced = base.replace('"moves":0', `"moves":${token}`)
      expect(replaced).not.toBe(base)
      return encodeURIComponent(replaced)
    }
    for (const token of ['1e999', '-1e999']) {
      const env = encodeWithMovesToken(token)
      // ペイロードが本当に非有限値として parse されること (検証に
      // 届いていること) を先に固定する。
      const parsed = JSON.parse(decodeURIComponent(env)) as {
        state: { moves: number }
      }
      expect(Number.isFinite(parsed.state.moves)).toBe(false)
      expect(deserializeGameState(env)).toBeNull()
    }
  })
})

describe('gameStateCodec の clearsSinceSeven (Issue #360 CDC)', () => {
  it('CDC-01: clearsSinceSeven:42 が往復で保存され、0 も「在る」値として往復する', () => {
    const state = makeState({ clearsSinceSeven: 42 })
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored?.clearsSinceSeven).toBe(42)
    expect(restored).toEqual(state)

    const zero = makeState({ clearsSinceSeven: 0 })
    const restoredZero = deserializeGameState(serializeGameState(zero))
    expect(restoredZero?.clearsSinceSeven).toBe(0)
    expect(restoredZero && 'clearsSinceSeven' in restoredZero).toBe(true)
    expect(restoredZero).toEqual(zero)
  })

  it('CDC-02: フィールドを持たない state は復元結果もフィールドを持たない', () => {
    const state = makeState()
    expect('clearsSinceSeven' in state).toBe(false)
    const restored = deserializeGameState(serializeGameState(state))
    expect(restored).toEqual(state)
    expect(restored && 'clearsSinceSeven' in restored).toBe(false)
  })

  it('CDC-03: 旧セーブ互換 — フィールド無しの v3 / v2 ペイロードは復元でき、フィールドを持たない', () => {
    // v3 (現行セーブそのもの、フィールド追加前) はそのまま読める。
    const current = makeState()
    const restoredCurrent = deserializeGameState(serializeGameState(current))
    expect(restoredCurrent).not.toBeNull()
    expect(restoredCurrent && 'clearsSinceSeven' in restoredCurrent).toBe(false)
    // v2 移行ペイロード (MIG 系の流儀: 数値キュー) も同様。
    const legacy = { ...makeState(), nextBlocks: [3, 5] }
    const restoredLegacy = deserializeGameState(
      encodeRaw({ v: 2, state: legacy })
    )
    expect(restoredLegacy).not.toBeNull()
    expect(restoredLegacy && 'clearsSinceSeven' in restoredLegacy).toBe(false)
  })

  it('CDC-04: clearsSinceSeven: null は明示的に不正で全体が null になる', () => {
    const env = encodeRaw({
      v: GAME_STATE_FORMAT_VERSION,
      state: { ...makeState(), clearsSinceSeven: null },
    })
    expect(deserializeGameState(env)).toBeNull()
  })

  it('CDC-05: 不正な clearsSinceSeven (負値・小数・文字列・真偽値・オブジェクト・配列) は全体が null になる', () => {
    const invalid: unknown[] = [-1, 1.5, '15', true, {}, []]
    for (const clearsSinceSeven of invalid) {
      const env = encodeRaw({
        v: GAME_STATE_FORMAT_VERSION,
        state: { ...makeState(), clearsSinceSeven },
      })
      expect(deserializeGameState(env)).toBeNull()
    }
  })

  it('CDC-06: 非有限な clearsSinceSeven は 1e999 リテラル経由で検証へ届き、全体が null になる', () => {
    // M176-CDC-04b と同じ流儀: JSON テキストへ指数リテラルを手書きする。
    const base = JSON.stringify({
      v: GAME_STATE_FORMAT_VERSION,
      state: { ...makeState(), clearsSinceSeven: 0 },
    })
    const replaced = base.replace(
      '"clearsSinceSeven":0',
      '"clearsSinceSeven":1e999'
    )
    expect(replaced).not.toBe(base)
    const env = encodeURIComponent(replaced)
    const parsed = JSON.parse(decodeURIComponent(env)) as {
      state: { clearsSinceSeven: number }
    }
    expect(Number.isFinite(parsed.state.clearsSinceSeven)).toBe(false)
    expect(deserializeGameState(env)).toBeNull()
  })

  it('CDC-07: 帯境界値・大値がそのまま復元され、moves と独立に往復する', () => {
    for (const clearsSinceSeven of [14, 15, 60, 1_000_000]) {
      const state = makeState({ clearsSinceSeven })
      const restored = deserializeGameState(serializeGameState(state))
      expect(restored?.clearsSinceSeven).toBe(clearsSinceSeven)
      expect(restored).toEqual(state)
    }
    const both = makeState({ moves: 3, clearsSinceSeven: 60 })
    const restoredBoth = deserializeGameState(serializeGameState(both))
    expect(restoredBoth?.moves).toBe(3)
    expect(restoredBoth?.clearsSinceSeven).toBe(60)
    expect(restoredBoth).toEqual(both)
  })
})
