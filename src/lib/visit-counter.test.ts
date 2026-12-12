// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  VISIT_COUNTER_CONFIG,
  fetchVisitCountText,
  initFooterMeta,
  isFooterVisibleForScene,
  setFooterMetaVisible,
  shouldCountVisit,
  visitCounterUrl,
} from './visit-counter'
import { jstBuildDate } from '../../build-date'

const okText = (body: string, ok = true) =>
  vi.fn().mockResolvedValue({
    ok,
    text: async () => body,
  }) as unknown as typeof fetch

beforeEach(() => {
  document.body.innerHTML =
    '<footer class="footer-meta"><span id="visit-counter" hidden></span><span id="build-version"></span></footer>'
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
  it("'versus' では表示しない", () => {
    expect(isFooterVisibleForScene('versus')).toBe(false)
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
  it("'title' から 'versus' へ移るとフッターが隠れる", () => {
    applyScene('title')
    applyScene('versus')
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
  it("往復 'title'→'versus'→'title' で最後は表示される", () => {
    applyScene('title')
    expect(footer().hidden).toBe(false)
    applyScene('versus')
    expect(footer().hidden).toBe(true)
    applyScene('title')
    expect(footer().hidden).toBe(false)
  })
  it('長い交互シーケンスでも最終状態は最後のシーンだけで決まる', () => {
    const sequences: { scenes: string[]; expectedHidden: boolean }[] = [
      {
        scenes: ['title', 'single', 'title', 'versus', 'options', 'title'],
        expectedHidden: false,
      },
      {
        scenes: ['single', 'title', 'result', 'title', 'options'],
        expectedHidden: true,
      },
      {
        scenes: ['title', 'options', 'versus', 'single', 'result'],
        expectedHidden: true,
      },
      {
        scenes: ['result', 'single', 'options', 'versus', 'title'],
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

describe('フッター配置の静的ガード (T112, Issue #112)', () => {
  // jsdom 環境では import.meta.url が file スキームにならないため、
  // リポジトリルート (npm test の実行ディレクトリ) から相対で読む。
  // 対象は src/lib/ から見て ../index.css と ../../index.html。
  const css = readFileSync('src/index.css', 'utf8')
  const html = readFileSync('index.html', 'utf8')

  function cssBlock(selector: string): string {
    const start = css.indexOf(`${selector} {`)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    return css.slice(open, close + 1)
  }

  it('T112-17: .footer-meta は左寄せ開始で、バージョンは右端へ押し出される', () => {
    const block = cssBlock('.footer-meta')
    expect(block).toContain('justify-content: flex-start')
    expect(block).not.toContain('space-between')
    expect(block).toContain('pointer-events: none')
    expect(block).toContain('bottom: 0')
    // バージョンはコンテナの配置ではなく auto マージンで右端へ押し出す (Issue #202)。
    const version = cssBlock('.footer-meta #build-version')
    expect(version).toContain('margin-left: auto')
    expect(version).not.toContain('margin-left: 0')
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
  // T112 の静的ガードと同じ流儀: リポジトリルートから相対で読む。
  const css = readFileSync('src/index.css', 'utf8')
  const layoutTs = readFileSync('src/scenes/layout.ts', 'utf8')

  function cssBlock(selector: string): string {
    const start = css.indexOf(`${selector} {`)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    return css.slice(open, close + 1)
  }

  it('T202-01: .footer-meta の padding は左右 20px で、下は safe-area 込み', () => {
    // padding は単一の shorthand: 中央の値がカウンタの左 inset とバーの
    // 右 inset を兼ねる。longhand への分割は意図的なテスト変更として扱う。
    expect(cssBlock('.footer-meta')).toContain(
      'padding: 0 20px calc(4px + env(safe-area-inset-bottom))'
    )
    // 20px はタイトル画面の共有端マージン TITLE_EDGE_MARGIN_PX と同値。
    // CSS と layout 定数が黙ってずれないよう、定数側からも照合する。
    const match = layoutTs.match(/TITLE_EDGE_MARGIN_PX\s*=\s*(\d+)/)
    expect(match, 'TITLE_EDGE_MARGIN_PX not found').not.toBeNull()
    expect(cssBlock('.footer-meta')).toContain(
      `padding: 0 ${match![1]}px calc(4px + env(safe-area-inset-bottom))`
    )
  })

  it('T202-02: バージョンの右寄せは #build-version の auto マージンだけで行う', () => {
    const version = cssBlock('.footer-meta #build-version')
    expect(version).toContain('margin-left: auto')
    expect(version).not.toContain('margin-left: 0')
    // コンテナ側は左寄せ開始のままで、自身に auto マージンは持たない。
    const block = cssBlock('.footer-meta')
    expect(block).not.toContain('margin-left: auto')
    expect(block).toContain('justify-content: flex-start')
    expect(block).not.toContain('space-between')
  })

  it('T202-03: 下 padding は calc(4px + env(safe-area-inset-bottom)) のまま', () => {
    expect(cssBlock('.footer-meta')).toContain(
      'calc(4px + env(safe-area-inset-bottom))'
    )
  })

  it('T202-04: .footer-meta の文字組みとバー内部は変わらない', () => {
    const block = cssBlock('.footer-meta')
    expect(block).toContain('font-size: 12px')
    expect(block).toContain('color: rgba(255, 255, 255, 0.7)')
    expect(block).toContain('opacity: 0.6')
    expect(block).toContain('font-variant-numeric: tabular-nums')
    expect(block).toContain('gap: 12px')
    expect(block).toContain('align-items: center')
  })

  it('T202-05: CSS による並び替え (row-reverse / order) は使わない', () => {
    const block = cssBlock('.footer-meta')
    const version = cssBlock('.footer-meta #build-version')
    expect(block).not.toContain('flex-direction: row-reverse')
    expect(version).not.toContain('flex-direction: row-reverse')
    expect(block).not.toContain('order:')
    expect(version).not.toContain('order:')
  })
})
