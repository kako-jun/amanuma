// @vitest-environment jsdom
/**
 * ハイスコア永続化モジュール (src/persistence/highScore.ts) のテスト
 * (Issue #45)。
 *
 * vitest.config は src/persistence/** を node 環境で実行するため、
 * language.test.ts / saveStorage.test.ts と同じく先頭の docblock で
 * jsdom を指定する (localStorage が必要)。
 * 観点:
 * - キー定数が Issue #45 指定の 'amanuma_highscore' であること
 * - 未設定・不正値 (解釈不能 / 負値 / NaN / Infinity) は全て 0 へ倒れる
 * - recordHighScore は厳密な改善のときだけ書き込み、戻り値で成否を返す
 * - localStorage が例外を投げる環境でも例外を伝播しない
 *
 * localStorage 例外は saveStorage.test の作法に倣い
 * `vi.spyOn(Storage.prototype, ...)` で throw 注入する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HIGH_SCORE_STORAGE_KEY,
  getHighScore,
  recordHighScore,
} from './highScore'

describe('highScore (Issue #45)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('キー定数は amanuma_highscore', () => {
    expect(HIGH_SCORE_STORAGE_KEY).toBe('amanuma_highscore')
  })

  it('未設定なら getHighScore は 0', () => {
    expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBeNull()
    expect(getHighScore()).toBe(0)
  })

  it('保存済みの正の値はそのまま読める (往復)', () => {
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '12345')
    expect(getHighScore()).toBe(12345)

    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '7')
    expect(getHighScore()).toBe(7)
  })

  it('解釈不能・負値・NaN・Infinity の保存値は全て 0 に倒れる', () => {
    for (const bad of [
      'abc',
      '',
      '12px',
      '-1',
      '-99999',
      'NaN',
      'Infinity',
      '-Infinity',
      '0',
    ]) {
      localStorage.setItem(HIGH_SCORE_STORAGE_KEY, bad)
      expect(getHighScore()).toBe(0)
    }
  })

  it('モジュールが書く形式 (非負整数の 10 進文字列) 以外は全て 0 に倒れる', () => {
    // Number(v) なら通ってしまう形式も、読み取りは書式で弾く:
    // 指数表記・16 進・小数・空白詰めは非整数や別表記が比較へ漏れる。
    for (const bad of [
      '1e5',
      '1E5',
      '0x10',
      '12.5',
      '12.0',
      ' 123',
      '123 ',
      ' 123 ',
      '\t42\n',
      '+123',
    ]) {
      localStorage.setItem(HIGH_SCORE_STORAGE_KEY, bad)
      expect(getHighScore()).toBe(0)
    }
  })

  it('Number.MAX_SAFE_INTEGER を超える保存値は 0 に倒れる', () => {
    localStorage.setItem(
      HIGH_SCORE_STORAGE_KEY,
      String(Number.MAX_SAFE_INTEGER + 1)
    )
    expect(getHighScore()).toBe(0)
    localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '99999999999999999999')
    expect(getHighScore()).toBe(0)
    // 境界値そのものは有効な記録として読める。
    localStorage.setItem(
      HIGH_SCORE_STORAGE_KEY,
      String(Number.MAX_SAFE_INTEGER)
    )
    expect(getHighScore()).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('無関係なキーは判定に影響しない', () => {
    localStorage.setItem('amanuma:lang', 'en')
    localStorage.setItem('amanuma:save:v1', '12345')
    expect(getHighScore()).toBe(0)
  })

  describe('recordHighScore', () => {
    it('空の状態からの初回記録は true で、値が保存される', () => {
      expect(recordHighScore(500)).toBe(true)
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBe('500')
      expect(getHighScore()).toBe(500)
    })

    it('保存値を厳密に超えたときだけ true で上書きする', () => {
      localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '500')
      expect(recordHighScore(501)).toBe(true)
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBe('501')
      expect(getHighScore()).toBe(501)
    })

    it('同点は書き込まず false (setItem 自体が呼ばれない)', () => {
      localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '500')
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      expect(recordHighScore(500)).toBe(false)
      expect(setSpy).not.toHaveBeenCalled()
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBe('500')
    })

    it('保存値未満は書き込まず false (setItem 自体が呼ばれない)', () => {
      localStorage.setItem(HIGH_SCORE_STORAGE_KEY, '500')
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      expect(recordHighScore(499)).toBe(false)
      expect(recordHighScore(0)).toBe(false)
      expect(setSpy).not.toHaveBeenCalled()
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBe('500')
    })

    it('0 の初回記録は保存値 0 を超えないため false で何も書かない', () => {
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      expect(recordHighScore(0)).toBe(false)
      expect(setSpy).not.toHaveBeenCalled()
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBeNull()
    })

    it('負値・NaN・Infinity のスコアは決して記録しない', () => {
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(recordHighScore(bad)).toBe(false)
      }
      expect(setSpy).not.toHaveBeenCalled()
      expect(getHighScore()).toBe(0)
    })

    it('非整数・安全な整数の範囲を超えるスコアは決して記録しない', () => {
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      expect(recordHighScore(12.5)).toBe(false)
      expect(recordHighScore(Number.MAX_SAFE_INTEGER + 1)).toBe(false)
      expect(setSpy).not.toHaveBeenCalled()
      expect(localStorage.getItem(HIGH_SCORE_STORAGE_KEY)).toBeNull()
      expect(getHighScore()).toBe(0)
    })

    it('連続記録では高い方だけが残る (低い後続スコアは上書きしない)', () => {
      expect(recordHighScore(800)).toBe(true)
      expect(recordHighScore(300)).toBe(false)
      expect(recordHighScore(800)).toBe(false)
      expect(getHighScore()).toBe(800)
      expect(recordHighScore(1200)).toBe(true)
      expect(getHighScore()).toBe(1200)
    })
  })

  describe('localStorage が例外を投げる環境', () => {
    it('getItem が throw しても getHighScore は 0 で例外を伝播しない', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError')
      })
      expect(() => getHighScore()).not.toThrow()
      expect(getHighScore()).toBe(0)
    })

    it('getItem が throw しても setItem が生きていれば recordHighScore は記録する', () => {
      // モジュールの探査契約: 読み取りの失敗は既定値 0 へ倒れるだけで、
      // 書き込み経路まで巻き込まない。getItem が throw する環境でも
      // setItem が成立すれば記録は成立し true を返す。
      const getSpy = vi
        .spyOn(Storage.prototype, 'getItem')
        .mockImplementation(() => {
          throw new Error('SecurityError')
        })
      const setSpy = vi.spyOn(Storage.prototype, 'setItem')
      expect(() => recordHighScore(500)).not.toThrow()
      expect(recordHighScore(500)).toBe(true)
      expect(setSpy).toHaveBeenCalledWith(HIGH_SCORE_STORAGE_KEY, '500')
      // 読み取りを復旧させると、記録した値がそのまま読める。
      getSpy.mockRestore()
      expect(getHighScore()).toBe(500)
    })

    it('setItem が throw すると recordHighScore は false で例外を伝播しない', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })
      expect(() => recordHighScore(500)).not.toThrow()
      expect(recordHighScore(500)).toBe(false)
    })

    it('getItem / setItem の両方が throw しても recordHighScore は false', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('SecurityError')
      })
      expect(() => recordHighScore(500)).not.toThrow()
      expect(recordHighScore(500)).toBe(false)
      expect(getHighScore()).toBe(0)
    })
  })
})
