/**
 * 訪問カウンタ (Nostalgic) とビルドバージョンのフッター (Issue #66)。
 * mise の counter.js / .footer-meta と同じ仕様。
 *
 * - カウンタは本番ホスト名でだけ数える (開発・localhost・pages.dev で水増ししない)。
 * - 取得失敗・非数字は非表示のまま。ゲームの動作には一切影響させない。
 * - フッター自体の表示はタイトル画面のみ (Issue #132)。カウンタの
 *   取得・表示 (本モジュール) とは独立に、シーン側が切り替える。
 */

import { getLanguage, onLanguageChange, type Language } from './language'

/** カウンタの設定はここだけ。Nostalgic の ID は https://amanuma.llll-ll.com に紐づく。 */
export const VISIT_COUNTER_CONFIG = {
  id: 'amanuma-f717b47e',
  hostname: 'amanuma.llll-ll.com',
  apiBase: 'https://api.nostalgic.llll-ll.com',
} as const

/**
 * 作者サイトへのホームリンクの設定 (Issue #321)。
 * コロナロードのタイトル画面にある作者サイトへの誘導と同じく、
 * フッター帯の中央に家アイコンとして出す (Issue #339。当初は
 * フッター左クラスタの先頭に置いていた)。ラベルは言語で
 * 切り替わる (コロナロードの ja「作者のサイト」/ en "Creator’s website")。
 */
export const SITE_HOME_LINK = {
  href: 'https://llll-ll.com/',
  labels: {
    ja: '作者のサイト',
    en: 'Creator’s website',
  },
} as const

/** ホームリンクのラベルを言語で引く純粋関数 (Issue #321)。 */
export function siteHomeLinkLabel(lang: Language): string {
  return SITE_HOME_LINK.labels[lang]
}

export function shouldCountVisit(hostname: string): boolean {
  return hostname === VISIT_COUNTER_CONFIG.hostname
}

export function visitCounterUrl(): string {
  const { apiBase, id } = VISIT_COUNTER_CONFIG
  return `${apiBase}/visit?action=increment&id=${id}&format=text`
}

/**
 * フッターを表示するシーンかどうか (Issue #132)。
 * フッター (カウンタ / バージョン) はタイトル画面だけに出し、ゲーム中など
 * 他のシーンでは隠す。シーン側に依存しないよう文字列で受け取る純粋関数にする。
 */
export function isFooterVisibleForScene(scene: string): boolean {
  return scene === 'title'
}

/**
 * `.footer-meta` 要素の表示 / 非表示を切り替える (Issue #132)。
 * `hidden` 属性で切り替える (CSS 側で `.footer-meta[hidden]` を
 * `display: none` にしないと `display: grid` に負ける点に注意)。
 * 要素が無ければ何もしない。子要素 `#visit-counter` 自身の `hidden`
 * (読み込み完了まで隠す) とは独立で、そちらには触らない。
 */
export function setFooterMetaVisible(visible: boolean): void {
  if (typeof document === 'undefined') return
  const footer = document.querySelector<HTMLElement>('.footer-meta')
  if (!footer) return
  footer.hidden = !visible
}

/** 表示文字列 (`1,234 views`) を返す。表示すべきでなければ null。 */
export async function fetchVisitCountText(
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  try {
    const response = await fetchImpl(visitCounterUrl(), { cache: 'no-store' })
    if (!response.ok) return null
    const count = (await response.text()).trim()
    if (!/^\d+$/.test(count)) return null
    return `${Number(count).toLocaleString()} views`
  } catch {
    return null
  }
}

export interface FooterOptions {
  hostname?: string
  fetchImpl?: typeof fetch
  buildDate?: string
}

/** ホームリンクのラベル購読はモジュール全体で最初の 1 回だけ登録する (Issue #321)。 */
let homeLinkLabelSubscribed = false

/**
 * `#visit-counter` / `#build-version` を埋め、ホームリンク
 * (`#site-home-link`) のラベルも現在言語で設定する。
 * 要素が無ければ何もしない。
 */
export async function initFooterMeta(
  options: FooterOptions = {}
): Promise<void> {
  // 作者サイトへのホームリンク (Issue #321): 要素があれば現在言語で
  // aria-label / title を設定し、言語変更にも追随させる。要素が
  // 無ければ何もしない。href は index.html 側の静的な値が正本で、
  // ここでは触らない。
  const homeLink = document.getElementById('site-home-link')
  if (homeLink) {
    const applyHomeLinkLabel = (lang: Language): void => {
      const el = document.getElementById('site-home-link')
      if (!el) return
      const label = siteHomeLinkLabel(lang)
      el.setAttribute('aria-label', label)
      el.setAttribute('title', label)
    }
    applyHomeLinkLabel(getLanguage())
    // 購読は最初の 1 回だけ (init を呼ぶたびにリスナが累積しないように)。
    // リスナは呼び出しのたびに要素を引き直すので、登録は 1 回で足りる。
    if (!homeLinkLabelSubscribed) {
      homeLinkLabelSubscribed = true
      onLanguageChange(applyHomeLinkLabel)
    }
  }

  const hostname = options.hostname ?? window.location.hostname
  const buildDate =
    options.buildDate ??
    (typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '')

  const version = document.getElementById('build-version')
  if (version && /^\d{4}-\d{2}-\d{2}$/.test(buildDate)) {
    version.textContent = `v${buildDate}`
  }

  const counter = document.getElementById('visit-counter')
  if (!counter || !shouldCountVisit(hostname)) return
  const text = await fetchVisitCountText(options.fetchImpl)
  if (text === null) return
  counter.textContent = text
  counter.hidden = false
}
