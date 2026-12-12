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
      onImportProblem: vi.fn(),
      onStartSeed: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getVerificationLabel: () => '解あり検証済み',
    })
    expect(() => {
      panel.setMode('game')
      panel.refresh()
    }).not.toThrow()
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

describe('problemPanel の目標表示 (Issue #200)', () => {
  it('P200-LIB-01 [S][REG]: 目標ラベルは getGoalLabel で駆動され、プレイ中セクション (seedBox) の中だけに置かれる', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    // ハンドラは任意項目として宣言される。
    expect(panelSource).toContain('getGoalLabel?: () => string | null')
    // 生成直後は隠れている。
    expect(panelSource).toContain('goalLabel.hidden = true')
    // apply() 内でハンドラの返値に連動する。
    expect(panelSource).toContain('handlers.getGoalLabel?.()')
    expect(panelSource).toContain('goalLabel.textContent = goal ?? ')
    expect(panelSource).toContain('goalLabel.hidden = goal === null')
    // 目標ラベルはプレイ中セクション (seedBox) にだけ入り、
    // 取り込みセクション (importBox) には入らない。
    expect(panelSource).toContain(
      'seedBox.append(\n    seedLabel,\n    goalLabel,\n    verificationLabel,'
    )
    expect(panelSource).toContain(
      'importBox.append(textarea, importButton, seedRow)'
    )
  })

  it('P200-LIB-02 [PRES]: getGoalLabel を含むハンドラでも no-DOM 環境では no-op パネルを返す', () => {
    const panel = initProblemPanel({
      onImportProblem: vi.fn(),
      onStartSeed: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getGoalLabel: () => '目標: 777を作る',
    })
    expect(() => {
      panel.setMode('game')
      panel.refresh()
      panel.setMode(null)
    }).not.toThrow()
  })
})
