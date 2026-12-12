// @vitest-environment jsdom
/**
 * 言語設定モジュール (src/lib/language.ts) のテスト (Issue #112)。
 *
 * vitest.config は src/lib/** を node 環境で実行するため、このファイルは
 * 先頭の docblock で jsdom を指定する (localStorage が必要)。
 * 既定 'ja'・保存値の検証 (不正値は全て 'ja' へ倒す)・localStorage が
 * 例外を投げる環境でのフォールバックを固定する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LANGUAGE_STORAGE_KEY,
  getLanguage,
  onLanguageChange,
  setLanguage,
} from './language'

describe('language (Issue #112)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('T112-19: 未設定・保存値 ja/en・不正値は全て ja に倒れる', () => {
    // 未設定は既定 'ja'。
    expect(getLanguage()).toBe('ja')

    localStorage.setItem('amanuma:lang', 'ja')
    expect(getLanguage()).toBe('ja')

    localStorage.setItem('amanuma:lang', 'en')
    expect(getLanguage()).toBe('en')

    // 不正値 (大小文字・ロケール形・空白・文字列化された null 等) は 'ja'。
    for (const bad of ['fr', 'EN', 'en-US', '', ' en', 'null', '0']) {
      localStorage.setItem('amanuma:lang', bad)
      expect(getLanguage()).toBe('ja')
    }
  })

  it('T112-20: setLanguage が amanuma:lang へ保存し、無関係キーは影響しない', () => {
    expect(LANGUAGE_STORAGE_KEY).toBe('amanuma:lang')

    setLanguage('en')
    expect(localStorage.getItem('amanuma:lang')).toBe('en')
    expect(getLanguage()).toBe('en')

    // 上書きできる。
    setLanguage('ja')
    expect(localStorage.getItem('amanuma:lang')).toBe('ja')
    expect(getLanguage()).toBe('ja')

    // SoundManager のキー等、無関係なキーは言語判定に影響しない。
    localStorage.removeItem('amanuma:lang')
    localStorage.setItem('amanuma:muted', '1')
    expect(getLanguage()).toBe('ja')
  })

  it('T183-01: onLanguageChange は setLanguage のたびに通知し、unsubscribe 後は通知しない (Issue #183)', () => {
    const seen: string[] = []
    const unsub = onLanguageChange(lang => seen.push(lang))
    setLanguage('en')
    setLanguage('ja')
    expect(seen).toEqual(['en', 'ja'])
    unsub()
    setLanguage('en')
    expect(seen).toEqual(['en', 'ja'])
  })

  it('T112-21: localStorage が例外を投げても getLanguage は ja、setLanguage は投げない', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    expect(getLanguage()).toBe('ja')
    vi.restoreAllMocks()

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    expect(() => setLanguage('en')).not.toThrow()
  })
})
