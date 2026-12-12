/**
 * 問題パネル (Issue #169) の no-DOM テスト。
 *
 * `src/lib/` は Node 環境で実行される (vitest.config.ts の environmentMatchGlobs:
 * scenes / input / audio 以外は node)。DOM が無い環境では initProblemPanel は
 * no-op パネルを返す契約であり、ここではその契約だけを固定する
 * (jsdom でのパネル表示テストは行わない)。
 */
import { describe, expect, it, vi } from 'vitest'
import { initProblemPanel } from './problemPanel'

const modules = import.meta.glob<string>('./**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('problemPanel (Issue #169)', () => {
  it('P169-LIB-02 [S]: リンクコピーボタンは getShareUrl() が null (リンクで表現できない問題) のとき隠される (レビュー SHOULD-5)', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    expect(panelSource).toContain(
      'copyLinkButton.hidden = handlers.getShareUrl() === null'
    )
  })

  it('P169-LIB-01: DOM の無い環境では setMode / refresh が throw しない no-op パネルを返す', () => {
    expect(typeof document).toBe('undefined')
    const panel = initProblemPanel({
      onImportProblem: vi.fn(),
      onStartSeed: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
    })
    expect(() => {
      panel.setMode('title')
      panel.setMode('game')
      panel.setMode(null)
      panel.refresh()
    }).not.toThrow()
  })
})
