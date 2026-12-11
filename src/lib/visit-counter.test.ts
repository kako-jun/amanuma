// @vitest-environment jsdom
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
