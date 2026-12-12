/**
 * 言語設定 (Issue #112 で導入した最小の正本)。
 *
 * スコープは意図的に最小に絞る: 本モジュールの唯一の利用者は
 * タイトル画面メイン段のメニュー画像セット (日本語 / 英語の
 * どちらの PNG を出すか) だけである。設定画面への言語行の追加は
 * DESIGN.md が禁じているため行わず、他の UI のローカライズも
 * 本変更では行わない (アプリ全体の i18n は別 Issue の範囲)。
 *
 * 永続化は localStorage キー `amanuma:lang`。未設定・不正値・
 * localStorage が使えない環境では既定の 'ja' に倒す
 * (SoundManager の `amanuma:muted` と同じ流儀)。
 */

/** 対応言語。タイトルメニュー画像は言語ごとに 1 セット持つ。 */
export type Language = 'ja' | 'en'

/** localStorage キー。 */
export const LANGUAGE_STORAGE_KEY = 'amanuma:lang'

const DEFAULT_LANGUAGE: Language = 'ja'

function isLanguage(value: string | null): value is Language {
  return value === 'ja' || value === 'en'
}

/** 現在の言語を読む。未設定・不正値では 'ja'。 */
export function getLanguage(): Language {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_LANGUAGE
    const v = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return isLanguage(v) ? v : DEFAULT_LANGUAGE
  } catch {
    return DEFAULT_LANGUAGE
  }
}

/**
 * 言語を保存する。localStorage が使えない環境では no-op。
 * 言語 API の書き込み側だが、設定 UI は設計上存在しないため、
 * 現在の呼び出し元はテストのみである。
 */
export function setLanguage(lang: Language): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
  } catch {
    // 保存できなくても表示は継続できるため握りつぶす。
  }
}
