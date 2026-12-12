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

describe('problemPanel (Issue #169)', () => {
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
