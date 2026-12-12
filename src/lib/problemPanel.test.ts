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

  it('P175-LIB-01 [S]: 検証済みマーカーは初期 hidden で、apply() が getVerificationLabel で表示と文言を駆動する', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    // 生成直後は隠れている。
    expect(panelSource).toContain('verificationLabel.hidden = true')
    // apply() 内でハンドラの返値に連動する。
    expect(panelSource).toContain('handlers.getVerificationLabel?.()')
    expect(panelSource).toContain(
      'verificationLabel.textContent = verification ?? '
    )
    expect(panelSource).toContain(
      'verificationLabel.hidden = verification === null'
    )
  })

  it('P175-LIB-02: getVerificationLabel を含むハンドラでも no-DOM 環境では no-op パネルを返す', () => {
    const panel = initProblemPanel({
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getVerificationLabel: () => '解あり検証済み',
    })
    expect(() => {
      panel.setMode('game')
      panel.refresh()
    }).not.toThrow()
  })

  it("P187-LIB-01 [S]: パネルの表示モードは 'problem' | 'game' | null の 3 値だけ — 旧 setup 系モード (setup-seed / setup-text) は型にも文字列にも残っていない", () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    expect(panelSource).toContain(
      "export type ProblemPanelMode = 'problem' | 'game' | null"
    )
    expect(panelSource).not.toContain('setup-seed')
    expect(panelSource).not.toContain('setup-text')
  })

  it('P203-LIB-03 [S]: 表示文言は辞書の panel* キー 6 件から引き、言語変更の再適用ブロックを持つ (Issue #203、#187 のフォーム/貼り付け構成へ追随)', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    for (const call of [
      "t('panelPastePlaceholder')",
      "t('panelPasteButton')",
      "t('panelImportButton')",
      "t('panelSeedPlaceholder')",
      "t('panelCopySeed')",
      "t('panelCopyLink')",
    ]) {
      expect(panelSource).toContain(call)
    }
    // パネルはページの寿命の間生き続けるため、言語変更を購読して
    // その場で文言を差し替えるブロックがある。
    expect(panelSource).toContain('onLanguageChange(() => {')
  })

  it('P169-LIB-01: DOM の無い環境では setMode / refresh が throw しない no-op パネルを返す', () => {
    expect(typeof document).toBe('undefined')
    const panel = initProblemPanel({
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
    })
    expect(() => {
      panel.setMode('problem')
      panel.setMode('game')
      panel.setMode(null)
      panel.refresh()
    }).not.toThrow()
  })
})
