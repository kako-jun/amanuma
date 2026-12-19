// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SITE_HOME_LINK,
  VISIT_COUNTER_CONFIG,
  fetchVisitCountText,
  initFooterMeta,
  isFooterVisibleForScene,
  setFooterMetaVisible,
  shouldCountVisit,
  siteHomeLinkLabel,
  visitCounterUrl,
} from './visit-counter'
import { setLanguage } from './language'
import { jstBuildDate } from '../../build-date'

const okText = (body: string, ok = true) =>
  vi.fn().mockResolvedValue({
    ok,
    text: async () => body,
  }) as unknown as typeof fetch

beforeEach(() => {
  // Issue #321 (テスト設計書 §3.0) / Issue #339: 実 index.html と同じく、
  // フッターは初期状態 hidden で、作者サイトへのホームリンクのアンカーを
  // カウンタとバージョンの間 (フッター帯の中央の位置) に置く。ここは
  // 振る舞いテスト用の実 DOM であり、本物のピンの複製ではない (実物の
  // ピンは静的ガード T321-14〜18 が担う)。アンカーが常在することで、
  // 既存ケース全てが「アンカーが居てもカウンタ/バージョンは従来通り」の
  // 常時回帰になる (T321-23)。
  document.body.innerHTML =
    '<footer class="footer-meta" hidden><span id="visit-counter" hidden></span><a id="site-home-link" href="https://llll-ll.com/" target="_blank" rel="noopener noreferrer" aria-label="作者のサイト" title="作者のサイト"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 3l9 8h-3v9a1 1 0 0 1-1 1h-4v-6h-2v6H7a1 1 0 0 1-1-1v-9H3l9-8z"/></svg></a><span id="build-version"></span></footer>'
})

describe('shouldCountVisit', () => {
  it('本番ホスト名だけ数える', () => {
    expect(shouldCountVisit('amanuma.llll-ll.com')).toBe(true)
    expect(shouldCountVisit('amanuma.pages.dev')).toBe(false)
    expect(shouldCountVisit('localhost')).toBe(false)
    expect(shouldCountVisit('127.0.0.1')).toBe(false)
  })
})

describe('visitCounterUrl', () => {
  it('increment・text 形式で ID を含む', () => {
    expect(visitCounterUrl()).toBe(
      `https://api.nostalgic.llll-ll.com/visit?action=increment&id=${VISIT_COUNTER_CONFIG.id}&format=text`
    )
  })
})

describe('fetchVisitCountText', () => {
  it('数値は桁区切り + views', async () => {
    const f = okText('1234\n')
    expect(await fetchVisitCountText(f)).toBe(
      `${Number(1234).toLocaleString()} views`
    )
    expect(f).toHaveBeenCalledWith(visitCounterUrl(), { cache: 'no-store' })
  })
  it('非数字は null', async () => {
    expect(await fetchVisitCountText(okText('error'))).toBeNull()
    expect(await fetchVisitCountText(okText('{"total":1}'))).toBeNull()
    expect(await fetchVisitCountText(okText(''))).toBeNull()
  })
  it('HTTP エラー・例外は null', async () => {
    expect(await fetchVisitCountText(okText('5', false))).toBeNull()
    expect(
      await fetchVisitCountText(
        vi.fn().mockRejectedValue(new Error('x')) as unknown as typeof fetch
      )
    ).toBeNull()
  })
})

describe('initFooterMeta', () => {
  it('本番ホストでカウンタを表示しバージョンを入れる', async () => {
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    const c = document.getElementById('visit-counter') as HTMLElement
    expect(c.hidden).toBe(false)
    expect(c.textContent).toBe('42 views')
    expect(document.getElementById('build-version')?.textContent).toBe(
      'v2026-12-05'
    )
  })
  it('失敗時は非表示のまま', async () => {
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('x'),
      buildDate: '2026-12-05',
    })
    expect(
      (document.getElementById('visit-counter') as HTMLElement).hidden
    ).toBe(true)
  })
  it('本番以外のホストでは fetch しない', async () => {
    const f = okText('42')
    await initFooterMeta({
      hostname: 'localhost',
      fetchImpl: f,
      buildDate: '2026-12-05',
    })
    expect(f).not.toHaveBeenCalled()
    expect(
      (document.getElementById('visit-counter') as HTMLElement).hidden
    ).toBe(true)
  })
  it('不正なビルド日は表示しない', async () => {
    await initFooterMeta({ hostname: 'localhost', buildDate: 'bad' })
    expect(document.getElementById('build-version')?.textContent).toBe('')
  })
})

describe('jstBuildDate', () => {
  it('JST の日付で、同日内は同じ', () => {
    expect(jstBuildDate(Date.UTC(2026, 11, 4, 15, 0, 0))).toBe('2026-12-05')
    expect(jstBuildDate(Date.UTC(2026, 11, 5, 14, 59, 59))).toBe('2026-12-05')
    expect(jstBuildDate(Date.UTC(2026, 11, 4, 14, 59, 59))).toBe('2026-12-04')
  })
})

describe('isFooterVisibleForScene', () => {
  it("'title' では表示する", () => {
    expect(isFooterVisibleForScene('title')).toBe(true)
  })
  it("'single' では表示しない", () => {
    expect(isFooterVisibleForScene('single')).toBe(false)
  })
  it("'battle' では表示しない", () => {
    expect(isFooterVisibleForScene('battle')).toBe(false)
  })
  it("'result' では表示しない", () => {
    expect(isFooterVisibleForScene('result')).toBe(false)
  })
  it("'options' では表示しない", () => {
    expect(isFooterVisibleForScene('options')).toBe(false)
  })
  it("空文字列 '' では表示しない (fail closed)", () => {
    expect(isFooterVisibleForScene('')).toBe(false)
  })
  it("'Title' では表示しない (fail closed)", () => {
    expect(isFooterVisibleForScene('Title')).toBe(false)
  })
  it("'title ' (末尾スペース) では表示しない (fail closed)", () => {
    expect(isFooterVisibleForScene('title ')).toBe(false)
  })
  it("'TITLE' では表示しない (fail closed)", () => {
    expect(isFooterVisibleForScene('TITLE')).toBe(false)
  })
  it("'game' では表示しない (fail closed)", () => {
    expect(isFooterVisibleForScene('game')).toBe(false)
  })
  it('純粋関数: フッターを隠した後でも判定は変わらない', () => {
    setFooterMetaVisible(false)
    expect(isFooterVisibleForScene('title')).toBe(true)
  })
})

describe('setFooterMetaVisible', () => {
  const footer = () =>
    document.querySelector<HTMLElement>('.footer-meta') as HTMLElement

  it('隠れているフッターを表示できる', () => {
    footer().hidden = true
    setFooterMetaVisible(true)
    expect(footer().hidden).toBe(false)
  })
  it('表示中のフッターを隠せる', () => {
    // fixture は実物どおり初期状態 hidden のため、表示中を前提として明示する。
    footer().hidden = false
    expect(footer().hidden).toBe(false)
    setFooterMetaVisible(false)
    expect(footer().hidden).toBe(true)
  })
  it('冪等: 同じ値を繰り返しても状態は正しく、例外を投げない', () => {
    for (let i = 0; i < 3; i++) {
      setFooterMetaVisible(false)
      expect(footer().hidden).toBe(true)
    }
    for (let i = 0; i < 3; i++) {
      setFooterMetaVisible(true)
      expect(footer().hidden).toBe(false)
    }
  })
  it('フッターが無ければ例外を投げない', () => {
    document.body.innerHTML = ''
    expect(() => setFooterMetaVisible(false)).not.toThrow()
    expect(() => setFooterMetaVisible(true)).not.toThrow()
  })
  it('.footer-meta 以外の要素には触らない', () => {
    const other = document.createElement('div')
    other.hidden = true
    document.body.appendChild(other)
    setFooterMetaVisible(false)
    expect(other.hidden).toBe(true)
    setFooterMetaVisible(true)
    expect(other.hidden).toBe(true)
  })
  it('独立性 A: フッターを表示してもカウンタ自身の hidden は変えない', () => {
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.hidden).toBe(true)
    setFooterMetaVisible(true)
    expect(footer().hidden).toBe(false)
    expect(counter.hidden).toBe(true)
  })
  it('独立性 B: カウンタが表示中でもフッターの切り替えで変えない', () => {
    const counter = document.getElementById('visit-counter') as HTMLElement
    counter.hidden = false
    setFooterMetaVisible(false)
    expect(footer().hidden).toBe(true)
    expect(counter.hidden).toBe(false)
    setFooterMetaVisible(true)
    expect(footer().hidden).toBe(false)
    expect(counter.hidden).toBe(false)
  })
  it('子要素のテキストは切り替えても変わらない', () => {
    const counter = document.getElementById('visit-counter') as HTMLElement
    const version = document.getElementById('build-version') as HTMLElement
    counter.textContent = '42 views'
    version.textContent = 'v2026-12-05'
    setFooterMetaVisible(false)
    setFooterMetaVisible(true)
    expect(counter.textContent).toBe('42 views')
    expect(version.textContent).toBe('v2026-12-05')
  })
})

describe('シーン遷移とフッター表示の合成', () => {
  const footer = () =>
    document.querySelector<HTMLElement>('.footer-meta') as HTMLElement
  // main.ts の setActiveScene が行う合成そのもの
  const applyScene = (key: string) =>
    setFooterMetaVisible(isFooterVisibleForScene(key))

  it("'title' を適用するとフッターが表示される", () => {
    applyScene('title')
    expect(footer().hidden).toBe(false)
  })
  it("'title' から 'single' へ移るとフッターが隠れる", () => {
    applyScene('title')
    applyScene('single')
    expect(footer().hidden).toBe(true)
  })
  it("'title' から 'battle' へ移るとフッターが隠れる", () => {
    applyScene('title')
    applyScene('battle')
    expect(footer().hidden).toBe(true)
  })
  it("'title' から 'result' へ移るとフッターが隠れる", () => {
    applyScene('title')
    applyScene('result')
    expect(footer().hidden).toBe(true)
  })
  it("'title' から 'options' へ移るとフッターが隠れる", () => {
    applyScene('title')
    applyScene('options')
    expect(footer().hidden).toBe(true)
  })
  it("往復 'title'→'single'→'result'→'title' で最後は表示される", () => {
    applyScene('title')
    expect(footer().hidden).toBe(false)
    applyScene('single')
    expect(footer().hidden).toBe(true)
    applyScene('result')
    expect(footer().hidden).toBe(true)
    applyScene('title')
    expect(footer().hidden).toBe(false)
  })
  it("往復 'title'→'options'→'title' で最後は表示される", () => {
    applyScene('title')
    expect(footer().hidden).toBe(false)
    applyScene('options')
    expect(footer().hidden).toBe(true)
    applyScene('title')
    expect(footer().hidden).toBe(false)
  })
  it("往復 'title'→'battle'→'title' で最後は表示される", () => {
    applyScene('title')
    expect(footer().hidden).toBe(false)
    applyScene('battle')
    expect(footer().hidden).toBe(true)
    applyScene('title')
    expect(footer().hidden).toBe(false)
  })
  it('長い交互シーケンスでも最終状態は最後のシーンだけで決まる', () => {
    const sequences: { scenes: string[]; expectedHidden: boolean }[] = [
      {
        scenes: ['title', 'single', 'title', 'battle', 'options', 'title'],
        expectedHidden: false,
      },
      {
        scenes: ['single', 'title', 'result', 'title', 'options'],
        expectedHidden: true,
      },
      {
        scenes: ['title', 'options', 'battle', 'single', 'result'],
        expectedHidden: true,
      },
      {
        scenes: ['result', 'single', 'options', 'battle', 'title'],
        expectedHidden: false,
      },
    ]
    for (const { scenes, expectedHidden } of sequences) {
      for (const scene of scenes) applyScene(scene)
      expect(footer().hidden).toBe(expectedHidden)
    }
  })
})

describe('initFooterMeta とフッター表示の回帰合成', () => {
  const footer = () =>
    document.querySelector<HTMLElement>('.footer-meta') as HTMLElement

  it('初期化でカウンタとバージョンが入り、カウンタが表示される', async () => {
    footer().hidden = true
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.textContent).toBe('42 views')
    expect(counter.hidden).toBe(false)
    expect(document.getElementById('build-version')?.textContent).toBe(
      'v2026-12-05'
    )
  })
  it('initFooterMeta は隠れたフッターを表示に戻さない', async () => {
    footer().hidden = true
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    expect(footer().hidden).toBe(true)
  })
  it('初期化後にフッターを往復で切り替えてもカウンタとバージョンは残る', async () => {
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    setFooterMetaVisible(false)
    setFooterMetaVisible(true)
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.textContent).toBe('42 views')
    expect(counter.hidden).toBe(false)
    expect(document.getElementById('build-version')?.textContent).toBe(
      'v2026-12-05'
    )
  })
  it('取得失敗時はフッターを切り替えても例外なくカウンタは隠れたまま', async () => {
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('x'),
      buildDate: '2026-12-05',
    })
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.hidden).toBe(true)
    expect(() => setFooterMetaVisible(false)).not.toThrow()
    expect(counter.hidden).toBe(true)
    expect(() => setFooterMetaVisible(true)).not.toThrow()
    expect(counter.hidden).toBe(true)
  })
})

// フッター配置の静的ガード (T112 / T202) 共通の読み込みとヘルパー。
// jsdom 環境では import.meta.url が file スキームにならないため、
// リポジトリルート (npm test の実行ディレクトリ) から相対で読む。
// 対象は src/lib/ から見て ../index.css と ../../index.html。
const css = readFileSync('src/index.css', 'utf8')
const html = readFileSync('index.html', 'utf8')
const layoutTs = readFileSync('src/scenes/layout.ts', 'utf8')

function cssBlock(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return css.slice(open, close + 1)
}

describe('フッター配置の静的ガード (T112, Issue #112)', () => {
  it('T112-17: .footer-meta は 3 列グリッドで、flex 系宣言を持たない', () => {
    const block = cssBlock('.footer-meta')
    // Issue #339: フッターは flex から 3 列グリッド (1fr auto 1fr) へ変更。
    expect(block).toContain('display: grid')
    expect(block).toContain('grid-template-columns: 1fr auto 1fr')
    expect(block).not.toContain('display: flex')
    expect(block).not.toContain('justify-content: flex-start')
    expect(block).not.toContain('space-between')
    expect(block).toContain('pointer-events: none')
    expect(block).toContain('bottom: 0')
    // バージョン押し出しの肯定ピンは T202-02 側で扱う。
  })

  it('T112-18: footer-meta は 1 つだけ、カウンタ→バージョンの順で、初期状態は hidden', () => {
    expect(html.match(/class="footer-meta"/g)).toHaveLength(1)
    const start = html.indexOf('class="footer-meta"')
    const footer = html.slice(start, html.indexOf('</footer>', start))
    expect(footer.indexOf('id="visit-counter"')).toBeGreaterThanOrEqual(0)
    expect(footer.indexOf('id="visit-counter"')).toBeLessThan(
      footer.indexOf('id="build-version"')
    )
    expect(html).toContain('<footer class="footer-meta" hidden>')
  })
})

describe('フッター配置の静的ガード (T202, Issue #202)', () => {
  it('T202-01: .footer-meta の padding は左右 20px で、下は safe-area 込み', () => {
    // padding は単一の shorthand: 中央の値がカウンタの左 inset とバーの
    // 右 inset を兼ねる。longhand への分割は意図的なテスト変更として扱う。
    expect(cssBlock('.footer-meta')).toContain(
      'padding: 0 20px calc(4px + env(safe-area-inset-bottom))'
    )
    // 20px はタイトル画面のロゴ左マージン TITLE_LOGO_MARGIN_PX と同値。
    // CSS と layout 定数が黙ってずれないよう、定数側からも照合する。
    const match = layoutTs.match(/TITLE_LOGO_MARGIN_PX\s*=\s*(\d+)/)
    expect(match, 'TITLE_LOGO_MARGIN_PX not found').not.toBeNull()
    expect(cssBlock('.footer-meta')).toContain(
      `padding: 0 ${match![1]}px calc(4px + env(safe-area-inset-bottom))`
    )
  })

  it('T202-02: バージョンの右寄せは #build-version の grid-column: 3 + justify-self: end のみで行い、margin-left は無い', () => {
    const version = cssBlock('.footer-meta #build-version')
    expect(version).toContain('grid-column: 3;')
    expect(version).toContain('justify-self: end')
    // Issue #339: margin-left: auto による右寄せはグリッド配置へ置き換え。
    // margin-left はバージョンにもコンテナにも無い。
    expect(version).not.toContain('margin-left')
    const block = cssBlock('.footer-meta')
    expect(block).not.toContain('margin-left')
  })

  it('T202-03: .footer-meta の文字組みとバー内部は変わらない', () => {
    const block = cssBlock('.footer-meta')
    expect(block).toContain('font-size: 12px')
    expect(block).toContain('color: rgba(255, 255, 255, 0.7)')
    expect(block).toContain('opacity: 0.6')
    expect(block).toContain('font-variant-numeric: tabular-nums')
    expect(block).toContain('gap: 12px')
    expect(block).toContain('align-items: center')
    // 極端に狭い幅でも子要素がはみ出さず縮めるよう、両子要素に min-width: 0。
    expect(cssBlock('.footer-meta #visit-counter')).toContain('min-width: 0')
    expect(cssBlock('.footer-meta #build-version')).toContain('min-width: 0')
  })

  it('T202-04: CSS による並び替え (row-reverse / order) は使わない', () => {
    const block = cssBlock('.footer-meta')
    const version = cssBlock('.footer-meta #build-version')
    expect(block).not.toContain('flex-direction: row-reverse')
    expect(version).not.toContain('flex-direction: row-reverse')
    expect(block).not.toContain('order:')
    expect(version).not.toContain('order:')
  })
})

describe('SITE_HOME_LINK / siteHomeLinkLabel (Issue #321)', () => {
  it('T321-01: SITE_HOME_LINK は href とラベルが仕様のリテラルと完全一致する', () => {
    // 期待値は定数自身から組み立てない (自己参照ピンはミューテーションで死なない)。
    expect(SITE_HOME_LINK.href).toBe('https://llll-ll.com/')
    expect(SITE_HOME_LINK.labels).toEqual({
      ja: '作者のサイト',
      en: 'Creator’s website',
    })
  })

  it("T321-02: siteHomeLinkLabel('ja') は ja ラベルを返す", () => {
    expect(siteHomeLinkLabel('ja')).toBe('作者のサイト')
  })

  it("T321-03: siteHomeLinkLabel('en') は en ラベルを返す", () => {
    expect(siteHomeLinkLabel('en')).toBe('Creator’s website')
  })
})

describe('initFooterMeta のホームリンク (Issue #321)', () => {
  // 言語が絡むケースの localStorage 掃除はこの describe 内に閉じる
  // (トップレベルの既存ケースの前提を変えない)。
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  const homeLink = () => document.getElementById('site-home-link')

  it('T321-04: 既定言語 ja で aria-label と title の両方が初期設定される', async () => {
    // fixture のアンカーは ja ラベルを予め持つため、そのままでは init が
    // 付けたのか既設か区別できない。init 前に両属性を除去し、init が
    // 付け直すことを単独で証明する。
    homeLink()?.removeAttribute('aria-label')
    homeLink()?.removeAttribute('title')
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    expect(homeLink()?.getAttribute('aria-label')).toBe('作者のサイト')
    expect(homeLink()?.getAttribute('title')).toBe('作者のサイト')
  })

  it('T321-05: 保存済み en で初期設定される (getLanguage 経由)', async () => {
    localStorage.setItem('amanuma:lang', 'en')
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    expect(homeLink()?.getAttribute('aria-label')).toBe('Creator’s website')
    expect(homeLink()?.getAttribute('title')).toBe('Creator’s website')
  })

  it('T321-06: カウンタ取得失敗でもラベルは付く', async () => {
    // en を保存し、fixture が予め持つ ja ラベルを除去してから init する:
    // 取得失敗でもラベルが付くことと、その en ラベルを init が付けた
    // ことを同時に固定する。
    localStorage.setItem('amanuma:lang', 'en')
    homeLink()?.removeAttribute('aria-label')
    homeLink()?.removeAttribute('title')
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('x'),
      buildDate: '2026-12-05',
    })
    expect(
      (document.getElementById('visit-counter') as HTMLElement).hidden
    ).toBe(true)
    expect(homeLink()?.getAttribute('aria-label')).toBe('Creator’s website')
    expect(homeLink()?.getAttribute('title')).toBe('Creator’s website')
  })

  it('T321-07: 言語変更へ追随する (en 化、同じノードのまま)', async () => {
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    const before = homeLink()
    setLanguage('en')
    expect(homeLink()).toBe(before)
    expect(before?.getAttribute('aria-label')).toBe('Creator’s website')
    expect(before?.getAttribute('title')).toBe('Creator’s website')
  })

  it('T321-08: 言語変更へ追随する (ja へ往復)', async () => {
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    setLanguage('en')
    expect(homeLink()?.getAttribute('aria-label')).toBe('Creator’s website')
    setLanguage('ja')
    expect(homeLink()?.getAttribute('aria-label')).toBe('作者のサイト')
    expect(homeLink()?.getAttribute('title')).toBe('作者のサイト')
  })

  it('T321-09: init の二重呼び出し後も追随し、例外なし', async () => {
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    await expect(
      initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    ).resolves.not.toThrow()
    setLanguage('en')
    expect(homeLink()?.getAttribute('aria-label')).toBe('Creator’s website')
    expect(homeLink()?.getAttribute('title')).toBe('Creator’s website')
  })

  it('T321-10: 要素が全く無い環境で no-op (init 後の言語変更でも例外なし)', async () => {
    document.body.innerHTML = ''
    await expect(
      initFooterMeta({ hostname: 'localhost' })
    ).resolves.not.toThrow()
    expect(() => setLanguage('en')).not.toThrow()
  })

  it('T321-11: アンカーだけ無い環境で no-op、かつ他は従来通り', async () => {
    document.body.innerHTML =
      '<footer class="footer-meta"><span id="visit-counter" hidden></span><span id="build-version"></span></footer>'
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.hidden).toBe(false)
    expect(counter.textContent).toBe('42 views')
    expect(document.getElementById('build-version')?.textContent).toBe(
      'v2026-12-05'
    )
    expect(() => setLanguage('en')).not.toThrow()
  })

  it('T321-12: アンカーだけある環境でもラベル設定は動く', async () => {
    document.body.innerHTML =
      '<footer class="footer-meta"><a id="site-home-link" href="https://llll-ll.com/" target="_blank" rel="noopener noreferrer"></a></footer>'
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    expect(homeLink()?.getAttribute('aria-label')).toBe('作者のサイト')
    expect(homeLink()?.getAttribute('title')).toBe('作者のサイト')
  })

  it('T321-13: 既存要素への独立性 (フッター hidden / カウンタ / バージョン / アンカー自身)', async () => {
    const footer = document.querySelector<HTMLElement>(
      '.footer-meta'
    ) as HTMLElement
    footer.hidden = true
    const hrefBefore = homeLink()?.getAttribute('href')
    await initFooterMeta({
      hostname: 'amanuma.llll-ll.com',
      fetchImpl: okText('42'),
      buildDate: '2026-12-05',
    })
    // (a) フッターの hidden は変わらない
    expect(footer.hidden).toBe(true)
    // (b) カウンタ / バージョンはアンカー無し時と同一
    const counter = document.getElementById('visit-counter') as HTMLElement
    expect(counter.hidden).toBe(false)
    expect(counter.textContent).toBe('42 views')
    expect(document.getElementById('build-version')?.textContent).toBe(
      'v2026-12-05'
    )
    // (c) アンカー自身に hidden は付かない
    expect(homeLink()?.hasAttribute('hidden')).toBe(false)
    // (d) アンカーの href は init 前後で不変 (TS 側は href を書き換えない)
    expect(homeLink()?.getAttribute('href')).toBe(hrefBefore)
    expect(homeLink()?.getAttribute('href')).toBe('https://llll-ll.com/')
  })

  it('T321-24: 表示切替の往復後もアンカーの href / aria-label / title は不変', async () => {
    await initFooterMeta({ hostname: 'localhost', buildDate: '2026-12-05' })
    const footer = document.querySelector<HTMLElement>(
      '.footer-meta'
    ) as HTMLElement
    setFooterMetaVisible(isFooterVisibleForScene('title'))
    expect(footer.hidden).toBe(false)
    setFooterMetaVisible(isFooterVisibleForScene('single'))
    expect(footer.hidden).toBe(true)
    expect(homeLink()?.getAttribute('href')).toBe('https://llll-ll.com/')
    expect(homeLink()?.getAttribute('aria-label')).toBe('作者のサイト')
    expect(homeLink()?.getAttribute('title')).toBe('作者のサイト')
  })
})

describe('フッター配置の静的ガード (T321, Issue #321)', () => {
  const footerSlice = () => {
    const start = html.indexOf('class="footer-meta"')
    expect(start, 'footer-meta not found').toBeGreaterThanOrEqual(0)
    return html.slice(start, html.indexOf('</footer>', start))
  }
  const anchorOpenTag = () => {
    const footer = footerSlice()
    const aStart = footer.indexOf('<a')
    expect(aStart, 'site-home-link anchor not found').toBeGreaterThanOrEqual(0)
    return footer.slice(aStart, footer.indexOf('>', aStart) + 1)
  }
  const anchorSlice = () => {
    const footer = footerSlice()
    const aStart = footer.indexOf('<a')
    return footer.slice(aStart, footer.indexOf('</a>', aStart) + '</a>'.length)
  }

  it('T321-14: アンカーはちょうど 1 つ、フッター内にある', () => {
    expect(html.match(/id="site-home-link"/g)).toHaveLength(1)
    expect(footerSlice()).toContain('id="site-home-link"')
  })

  it('T321-15: アンカー属性の完全ピン (href / target / rel)', () => {
    const tag = anchorOpenTag()
    expect(tag).toContain('id="site-home-link"')
    expect(tag).toContain('href="https://llll-ll.com/"')
    expect(tag).toContain('target="_blank"')
    expect(tag).toContain('rel="noopener noreferrer"')
  })

  it('T321-16: フッター内の DOM 順は カウンタ → ホームリンク → バージョン で、リンクは先頭要素ではない', () => {
    const footer = footerSlice()
    expect(footer.indexOf('id="visit-counter"')).toBeGreaterThanOrEqual(0)
    expect(footer.indexOf('id="site-home-link"')).toBeGreaterThanOrEqual(0)
    expect(footer.indexOf('id="build-version"')).toBeGreaterThanOrEqual(0)
    // Issue #339: リンクは先頭要素ではなく、前にカウンタがある。
    expect(footer.indexOf('id="visit-counter"')).toBeLessThan(
      footer.indexOf('id="site-home-link"')
    )
    expect(footer.indexOf('id="site-home-link"')).toBeLessThan(
      footer.indexOf('id="build-version"')
    )
  })

  it('T321-17: インライン SVG は 1 つ、16x16 / viewBox / currentColor / aria-hidden で、path の d は空でない', () => {
    const anchor = anchorSlice()
    expect(anchor.match(/<svg/g)).toHaveLength(1)
    expect(anchor).toContain('width="16"')
    expect(anchor).toContain('height="16"')
    expect(anchor).toContain('viewBox="0 0 24 24"')
    expect(anchor).toContain('fill="currentColor"')
    expect(anchor).toContain('aria-hidden="true"')
    expect(anchor).toContain('<path')
    // path の d 属性そのものはピンしない (図形の同一性は目視の領分)。
    // 空でないことだけを見る。
    const d = anchor.match(/<path[^>]*\bd="([^"]*)"/)
    expect(d, 'path d not found').not.toBeNull()
    expect(d![1].length).toBeGreaterThan(0)
  })

  it('T321-18: HTML 側の初期ラベルは ja', () => {
    const tag = anchorOpenTag()
    expect(tag).toContain('aria-label="作者のサイト"')
    expect(tag).toContain('title="作者のサイト"')
  })

  it('T321-19: pointer-events はフッター全体 none / アンカーだけ auto の対', () => {
    expect(cssBlock('.footer-meta')).toContain('pointer-events: none')
    expect(cssBlock('.footer-meta #site-home-link')).toContain(
      'pointer-events: auto'
    )
  })

  it('T321-20: 44x44 タップ領域は padding: 14px と margin: -14px の相殺で作る', () => {
    // アイコン 16px + padding 14px x 2 = 44px。負マージンが各辺で
    // padding と同値の負になり、レイアウト上の占有は 16px のまま。
    const block = cssBlock('.footer-meta #site-home-link')
    expect(block).toContain('padding: 14px')
    expect(block).toContain('margin: -14px')
  })

  it('T321-21: アイコンの見た目 (色の継承 / drop-shadow / SVG のブロック表示)', () => {
    const block = cssBlock('.footer-meta #site-home-link')
    // (a) UA 既定のリンク色にしないための色継承宣言 (fill: currentColor の前提)
    expect(block).toContain('color: inherit')
    const svg = cssBlock('.footer-meta #site-home-link svg')
    // (b) 影は drop-shadow の有無までを固定する (数値は目視の領分)
    expect(svg).toContain('filter: drop-shadow(')
    // (c) SVG がブロック表示になり基線の余りでフッターが高くならない
    expect(svg).toContain('display: block')
  })

  it('T321-22: フッターのレイアウト不変 (アンカーは font-size を持たず、コンテナは従来通り)', () => {
    expect(cssBlock('.footer-meta #site-home-link')).not.toContain('font-size:')
    const block = cssBlock('.footer-meta')
    expect(block).toContain('gap: 12px')
    expect(block).toContain(
      'padding: 0 20px calc(4px + env(safe-area-inset-bottom))'
    )
    expect(block).toContain('font-size: 12px')
  })
})

describe('フッター配置の静的ガード (T339, Issue #339)', () => {
  it('T339-01: カウンタの列配置は grid-column: 1 + justify-self: start', () => {
    const counter = cssBlock('.footer-meta #visit-counter')
    expect(counter).toContain('grid-column: 1;')
    expect(counter).toContain('justify-self: start')
  })

  it('T339-02: ホームリンクの列配置は grid-column: 2 + justify-self: center', () => {
    const link = cssBlock('.footer-meta #site-home-link')
    expect(link).toContain('grid-column: 2;')
    expect(link).toContain('justify-self: center')
  })

  it('T339-03: .footer-meta[hidden] の display: none 規則の存在と宣言内容を固定する', () => {
    // コンテナが display: grid でも hidden 属性が勝つよう、明示規則を固定する。
    expect(cssBlock('.footer-meta')).toContain('display: grid')
    expect(cssBlock('.footer-meta[hidden]')).toContain('display: none')
  })

  it('T339-04: 子要素 hidden の display: none 規則とリンク/バージョンの grid-column 宣言を固定する', () => {
    // カウンタ (#visit-counter) を hidden で消す規則と、リンク/バージョンの
    // 列宣言の存在と内容を固定する (実際の配置崩れはここでは検証しない)。
    expect(cssBlock('.footer-meta [hidden]')).toContain('display: none')
    const link = cssBlock('.footer-meta #site-home-link')
    expect(link).toContain('grid-column: 2;')
    const version = cssBlock('.footer-meta #build-version')
    expect(version).toContain('grid-column: 3;')
  })
})
