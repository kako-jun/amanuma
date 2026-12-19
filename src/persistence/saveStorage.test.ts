// @vitest-environment jsdom
/**
 * saveStorage のユニットテスト (不純アダプタ、Issue #56 / #372)。
 *
 * jsdom 環境を使う (localStorage / URLSearchParams を実物で動かす)。
 * 観点:
 * - localStorage 単一スロットの resume save / load / clear 往復
 * - 旧形式 (GameState エンベロープ)・壊れた文字列の読み捨て (スロット空化)
 * - キー名 (`amanuma:save:v1`) が mute キー (`amanuma:muted`) と衝突しない
 * - 例外 (SecurityError / QuotaExceededError) を握りつぶす
 * - readGameStateFromUrl の抽出 (URL `?state=` 経路は不変)
 * - toStateQueryParam (二重 encode していないこと)
 *
 * localStorage 例外は SoundManager.test の作法に倣い
 * `vi.spyOn(Storage.prototype, ...)` で throw 注入する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardCell, GameState } from '../types/GameState'
import {
  GAME_STATE_FORMAT_VERSION,
  deserializeGameState,
  serializeGameState,
} from './gameStateCodec'
import { planBootRestore } from './bootPlan'
import {
  makeBattleSave,
  makeProblemBattleSave,
  makeProblemSingleSave,
} from './resumeFixtures'
import {
  SAVE_STORAGE_KEY,
  STATE_QUERY_PARAM,
  saveResume,
  loadResume,
  clearResume,
  readGameStateFromUrl,
  toStateQueryParam,
} from './saveStorage'
import type { ResumeSave } from './resumeCodec'
import { emptyKifuRecorderSnapshot } from '../kifu/recorder'
import { singleCellPiece } from '../game/piece'

function emptyBoard(rows: number, cols: number): BoardCell[][] {
  const board: BoardCell[][] = []
  for (let r = 0; r < rows; r++) {
    const row: BoardCell[] = []
    for (let c = 0; c < cols; c++) row.push(null)
    board.push(row)
  }
  return board
}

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

function makeSingleSave(overrides: Partial<GameState> = {}): ResumeSave {
  return {
    kind: 'single',
    state: makeState(overrides),
    kifu: emptyKifuRecorderSnapshot(),
  }
}

describe('saveStorage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  describe('localStorage 往復 (resume)', () => {
    it('save → load で deep-equal、save の戻りは true', () => {
      const save = makeSingleSave({
        score: 50,
        nextBlocks: [singleCellPiece(4), singleCellPiece(1)],
      })
      expect(saveResume(save)).toBe(true)
      expect(loadResume()).toEqual(save)
    })

    it('保存キーは amanuma:save:v1 で、mute キー amanuma:muted と衝突しない', () => {
      expect(SAVE_STORAGE_KEY).toBe('amanuma:save:v1')
      saveResume(makeSingleSave())
      expect(localStorage.getItem(SAVE_STORAGE_KEY)).not.toBeNull()
      expect(localStorage.getItem('amanuma:muted')).toBeNull()
    })

    it('空スロットなら load は null', () => {
      expect(loadResume()).toBeNull()
    })

    it('壊れたスロットを直書きすると load は null でスロットが空になる', () => {
      localStorage.setItem(SAVE_STORAGE_KEY, 'not-a-valid-payload')
      expect(loadResume()).toBeNull()
      expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
    })

    it('旧形式 (GameState エンベロープ) は読み捨ててスロットが空になる (Issue #372)', () => {
      localStorage.setItem(SAVE_STORAGE_KEY, serializeGameState(makeState()))
      expect(loadResume()).toBeNull()
      expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
    })

    it('読み捨て直後に新しい resume save を保存すると正常に往復する', () => {
      localStorage.setItem(SAVE_STORAGE_KEY, 'not-a-valid-payload')
      expect(loadResume()).toBeNull()
      const save = makeSingleSave({ score: 3 })
      expect(saveResume(save)).toBe(true)
      expect(loadResume()).toEqual(save)
    })

    it('clear 後は load が null。他キーは消えない', () => {
      localStorage.setItem('amanuma:muted', '1')
      saveResume(makeSingleSave())
      clearResume()
      expect(loadResume()).toBeNull()
      expect(localStorage.getItem('amanuma:muted')).toBe('1')
    })

    it('save を 2 回すると最後の save が読める (上書き、単一スロット)', () => {
      saveResume(makeSingleSave({ score: 1 }))
      const last = makeSingleSave({ score: 999, status: 'paused' })
      saveResume(last)
      expect(loadResume()).toEqual(last)
    })
  })

  describe('例外の握りつぶし', () => {
    it('setItem が SecurityError を投げても save は false で例外を伝播しない', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      expect(saveResume(makeSingleSave())).toBe(false)
    })

    it('getItem が throw しても load は null', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      expect(loadResume()).toBeNull()
    })

    it('removeItem が throw しても clear は例外を投げない', () => {
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError')
      })
      expect(() => clearResume()).not.toThrow()
    })

    it('setItem が QuotaExceededError を投げると save は false', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError')
      })
      expect(saveResume(makeSingleSave())).toBe(false)
    })
  })

  describe('readGameStateFromUrl', () => {
    it('?state=<出力> から抽出して復元する', () => {
      const state = makeState({ score: 7 })
      const search = `?state=${serializeGameState(state)}`
      expect(readGameStateFromUrl(search)).toEqual(state)
    })

    it('周辺 param 込み ?foo=1&state=...&bar=2 でも抽出する', () => {
      const state = makeState({ score: 7, status: 'cleared' })
      const search = `?foo=1&state=${serializeGameState(state)}&bar=2`
      expect(readGameStateFromUrl(search)).toEqual(state)
    })

    it('state param が無ければ null', () => {
      expect(readGameStateFromUrl('?foo=1&bar=2')).toBeNull()
    })

    it('?state= が空なら null', () => {
      expect(readGameStateFromUrl('?state=')).toBeNull()
    })

    it('検証 NG 値なら null', () => {
      const bad = encodeURIComponent(
        JSON.stringify({
          v: GAME_STATE_FORMAT_VERSION,
          state: { ...makeState(), rows: 0 },
        })
      )
      expect(readGameStateFromUrl(`?state=${bad}`)).toBeNull()
    })

    it('先頭 ? の有無どちらでも動く', () => {
      const state = makeState({ score: 11 })
      const encoded = serializeGameState(state)
      expect(readGameStateFromUrl(`?state=${encoded}`)).toEqual(state)
      expect(readGameStateFromUrl(`state=${encoded}`)).toEqual(state)
    })
  })

  describe('toStateQueryParam', () => {
    it('state= プレフィクス付き文字列を返す', () => {
      const out = toStateQueryParam(makeState())
      expect(out.startsWith(`${STATE_QUERY_PARAM}=`)).toBe(true)
    })

    it('?付きURL化 → readGameStateFromUrl で round-trip 一致 (二重 encode していない)', () => {
      const state = makeState({ score: 321, status: 'paused' })
      const param = toStateQueryParam(state)
      expect(readGameStateFromUrl(`?${param}`)).toEqual(state)
    })

    it('出力 (state= 以降) に生の { } " および空白を含まない', () => {
      const out = toStateQueryParam(makeState({ status: 'gameover' }))
      const valuePart = out.slice(`${STATE_QUERY_PARAM}=`.length)
      expect(valuePart).not.toMatch(/[{}"\s]/)
    })
  })
})

describe('saveStorage (Issue #372 網羅分: C-02 / D-02 / D-05 / K / M-06)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('C-02: v2 GameState エンベロープは GameState codec では受理されるが resume スロットとしては読み捨てられる', () => {
    // v2 形式 (数値キュー) のエンベロープを直書きする。
    const legacy = { ...makeState(), nextBlocks: [3, 5] }
    const v2 = encodeURIComponent(JSON.stringify({ v: 2, state: legacy }))
    // GameState codec 自体は v2 を移行受理する (対比)。
    expect(deserializeGameState(v2)).not.toBeNull()
    localStorage.setItem(SAVE_STORAGE_KEY, v2)
    expect(loadResume()).toBeNull()
    expect(localStorage.getItem(SAVE_STORAGE_KEY)).toBeNull()
  })

  it('D-02: battle save が adapter save → load で deep-equal に往復する', () => {
    const save = makeBattleSave()
    expect(saveResume(save)).toBe(true)
    expect(loadResume()).toEqual(save)
  })

  it('D-05: 再 save が失敗 (setItem throw) しても旧 save がスロットに残り load できる', () => {
    const first = makeSingleSave({ score: 10 })
    expect(saveResume(first)).toBe(true)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    expect(saveResume(makeSingleSave({ score: 20 }))).toBe(false)
    vi.restoreAllMocks()
    expect(loadResume()).toEqual(first)
  })

  it('K-01〜K-03: スロットは常に最後のモードの 1 件だけになり、候補はそれに追随する', () => {
    saveResume(makeSingleSave())
    expect(loadResume()?.kind).toBe('single')

    saveResume(makeBattleSave())
    expect(loadResume()?.kind).toBe('battle')
    // K-04: 候補は陳腐化した single ではなく battle になる。
    expect(planBootRestore(null, loadResume()).pendingContinue?.kind).toBe(
      'battle'
    )

    saveResume(makeProblemSingleSave())
    expect(loadResume()?.kind).toBe('problemSingle')

    saveResume(makeProblemBattleSave())
    expect(loadResume()?.kind).toBe('problemBattle')
    expect(planBootRestore(null, loadResume()).pendingContinue?.kind).toBe(
      'problemBattle'
    )
    // スロットに残るキーは resume スロット 1 つだけ。
    expect(localStorage.length).toBe(1)
    expect(localStorage.key(0)).toBe(SAVE_STORAGE_KEY)
  })

  it('M-06: save / clear / 読み捨て空化を経ても他キー (muted / ハイスコア) は不変', () => {
    localStorage.setItem('amanuma:muted', '1')
    localStorage.setItem('amanuma_highscore', '12345')
    saveResume(makeSingleSave())
    clearResume()
    localStorage.setItem(SAVE_STORAGE_KEY, 'not-a-valid-payload')
    expect(loadResume()).toBeNull() // 読み捨て空化が走る。
    expect(localStorage.getItem('amanuma:muted')).toBe('1')
    expect(localStorage.getItem('amanuma_highscore')).toBe('12345')
  })
})
