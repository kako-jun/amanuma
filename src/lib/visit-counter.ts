/**
 * 訪問カウンタ (Nostalgic) とビルドバージョンのフッター (Issue #66)。
 * mise の counter.js / .footer-meta と同じ仕様。
 *
 * - カウンタは本番ホスト名でだけ数える (開発・localhost・pages.dev で水増ししない)。
 * - 取得失敗・非数字は非表示のまま。ゲームの動作には一切影響させない。
 */

/** カウンタの設定はここだけ。Nostalgic の ID は https://amanuma.llll-ll.com に紐づく。 */
export const VISIT_COUNTER_CONFIG = {
  id: 'amanuma-f717b47e',
  hostname: 'amanuma.llll-ll.com',
  apiBase: 'https://api.nostalgic.llll-ll.com',
} as const

export function shouldCountVisit(hostname: string): boolean {
  return hostname === VISIT_COUNTER_CONFIG.hostname
}

export function visitCounterUrl(): string {
  const { apiBase, id } = VISIT_COUNTER_CONFIG
  return `${apiBase}/visit?action=increment&id=${id}&format=text`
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

/** `#visit-counter` / `#build-version` を埋める。要素が無ければ何もしない。 */
export async function initFooterMeta(
  options: FooterOptions = {}
): Promise<void> {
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
