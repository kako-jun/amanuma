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

  it('T183-02: 保存が例外を投げると購読者へは実効値 (未保存なら既定 ja) が通知される (Issue #183)', () => {
    // 何も保存されていない状態で setItem が例外を投げる。
    const seen: string[] = []
    const unsub = onLanguageChange(lang => seen.push(lang))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    try {
      // 保存できない環境でも setLanguage 自体は投げず通知は行うが、
      // 購読者へ渡るのは要求した 'en' ではなく実効値 'ja' である
      // (language.ts の doc コメント通りの契約)。
      expect(() => setLanguage('en')).not.toThrow()
      expect(seen).toEqual(['ja'])
      expect(getLanguage()).toBe('ja')
    } finally {
      unsub()
    }
  })

  it('T183-05: 保存済み en がある状態で保存が例外を投げると購読者へは実効値 en が通知される (Issue #183)', () => {
    localStorage.setItem('amanuma:lang', 'en')
    const seen: string[] = []
    const unsub = onLanguageChange(lang => seen.push(lang))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable')
    })
    try {
      // 'ja' への切替を要求しても保存は成立しないため、実効値は
      // 以前に保存されていた 'en' のままとなり、それが通知される。
      expect(() => setLanguage('ja')).not.toThrow()
      expect(seen).toEqual(['en'])
      expect(getLanguage()).toBe('en')
    } finally {
      unsub()
    }
  })

  it('T183-03: 複数の購読者は全員通知を受け、一方を解除しても他方は残る (Issue #183)', () => {
    const seenA: string[] = []
    const seenB: string[] = []
    const unsubA = onLanguageChange(lang => seenA.push(lang))
    const unsubB = onLanguageChange(lang => seenB.push(lang))
    setLanguage('en')
    expect(seenA).toEqual(['en'])
    expect(seenB).toEqual(['en'])
    unsubA()
    setLanguage('ja')
    expect(seenA).toEqual(['en'])
    expect(seenB).toEqual(['en', 'ja'])
    unsubB()
  })

  it('T183-04: 同値の setLanguage (ja のまま ja) でも購読者へ通知する (Issue #183)', () => {
    // TitleScene.refreshLanguage には同値ガードがあるが、モジュール側の
    // setLanguage には無い (非対称は現行仕様として固定する)。
    expect(getLanguage()).toBe('ja')
    const seen: string[] = []
    const unsub = onLanguageChange(lang => seen.push(lang))
    setLanguage('ja')
    expect(seen).toEqual(['ja'])
    unsub()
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
