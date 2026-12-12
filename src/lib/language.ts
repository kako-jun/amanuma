/**
 * 言語設定 (Issue #112 で導入した最小の正本、Issue #183 で設定 UI を追加)。
 *
 * スコープは意図的に最小に絞る: 本モジュールの利用者は
 * タイトル画面メイン段のメニュー画像セットと、リザルト見出し画像
 * セット (Issue #208) の、日本語 / 英語どちらの PNG を出すかの
 * 選択だけである。他の UI のローカライズは行わない
 * (アプリ全体の i18n は別 Issue の範囲)。
 *
 * 切り替えの見える UI は設定画面 (OptionsScene) の言語行が担う
 * (Issue #183)。行を有効化すると 'ja' / 'en' が切り替わり、
 * 本モジュールの `setLanguage` で永続化される。タイトル画面は
 * 設定から戻る際に `TitleScene.refreshLanguage` で再読込し、
 * 同一セッション内でもメニュー画像セットが切り替わる。
 *
 * 永続化は localStorage キー `amanuma:lang`。未設定・不正値・
 * localStorage が使えない環境では既定の 'ja' に倒す
 * (SoundManager の `amanuma:muted` と同じ流儀)。
 *
 * 変化通知は `onLanguageChange` (SoundManager の `onMuteChange`
 * と同じ流儀): 設定画面の言語行はこれを購読し、外部からの変更
 * (将来の別 UI やテスト) にも表示を追随させる。購読者へ渡る値は
 * 常に現在の実効言語 (`getLanguage()` の値) であり、要求した値とは
 * 限らない (永続化に失敗した場合は後述の `setLanguage` を参照)。
 */

/** 対応言語。タイトルメニュー画像は言語ごとに 1 セット持つ。 */
export type Language = 'ja' | 'en'

/** localStorage キー。 */
export const LANGUAGE_STORAGE_KEY = 'amanuma:lang'

const DEFAULT_LANGUAGE: Language = 'ja'

const languageListeners = new Set<(lang: Language) => void>()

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
 * 言語を保存し、購読者へ通知する。購読者へ渡る値は常に現在の
 * 実効言語であり、書き込み試行後に `getLanguage()` で読み直した値が
 * 渡る (SoundManager の `onMuteChange` が常に実際の状態を通知する
 * のと同じ流儀)。そのため localStorage が使えない環境では保存は
 * 成立しないが通知は行い、渡る値は要求した値ではなく、以前に保存
 * されていた値があればそれが、無ければ既定の 'ja' になる。
 * 現在の呼び出し元は設定画面の言語行 (Issue #183) とテストである。
 */
export function setLanguage(lang: Language): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
    }
  } catch {
    // 保存できなくても表示は継続できるため握りつぶす。
  }
  const effective = getLanguage()
  for (const listener of [...languageListeners]) listener(effective)
}

/**
 * 言語変更の購読 (SoundManager.onMuteChange と同じ流儀)。
 * 戻り値は unsubscribe。
 */
export function onLanguageChange(
  listener: (lang: Language) => void
): () => void {
  languageListeners.add(listener)
  return () => {
    languageListeners.delete(listener)
  }
}
