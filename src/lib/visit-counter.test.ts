// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  VISIT_COUNTER_CONFIG,
  fetchVisitCountText,
  initFooterMeta,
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
