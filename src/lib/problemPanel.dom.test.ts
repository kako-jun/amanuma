// @vitest-environment jsdom
/**
 * 問題パネル (Issue #187) の実 DOM テスト。
 *
 * problemPanel.test.ts は Node 環境での no-op 契約とソース固定だけを
 * 担うため、ここでは jsdom で実際のパネルを生成し、モードごとの
 * セクション表示とボタン経由のコールバック発火を固定する。
 * パースや開始の意味論は main.ts 側 (main.test.ts の P187-MN-*) と
 * game/problem.test.ts が担い、ここでは「パネルが正しい値を正しい
 * ハンドラへ渡すこと」だけを見る。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initProblemPanel,
  type ProblemPanel,
  type ProblemPanelHandlers,
} from './problemPanel'

describe('problemPanel 実 DOM (Issue #187)', () => {
  let handlers: ProblemPanelHandlers & {
    onImportProblem: ReturnType<typeof vi.fn>
    onStartSeed: ReturnType<typeof vi.fn>
  }
  let panel: ProblemPanel

  beforeEach(() => {
    document.body.innerHTML = ''
    handlers = {
      onImportProblem: vi.fn(),
      onStartSeed: vi.fn(),
      getShareUrl: () => 'https://example.test/?problem=1&seed=abc123',
      getSeed: () => 'abc123',
      getVerificationLabel: () => '解あり検証済み',
    }
    panel = initProblemPanel(handlers)
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  function root(): HTMLElement {
    const el = document.querySelector('.problem-panel')
    if (!el) throw new Error('問題パネルが生成されていない')
    return el as HTMLElement
  }

  /** セクションは生成順に [問題テキスト, シード入口, シード表示]。 */
  function sections(): HTMLElement[] {
    return Array.from(
      root().querySelectorAll('.problem-panel__section')
    ) as HTMLElement[]
  }

  function button(label: string): HTMLButtonElement {
    const b = Array.from(root().querySelectorAll('button')).find(
      x => x.textContent === label
    )
    if (!b) throw new Error(`ボタン「${label}」が見つからない`)
    return b as HTMLButtonElement
  }

  it('P187-PNL-01: 生成直後と setMode(null) ではパネル全体が隠れている (タイトルメイン段・起動時の状態)', () => {
    expect(root().hidden).toBe(true)
    panel.setMode('setup-seed')
    expect(root().hidden).toBe(false)
    panel.setMode(null)
    expect(root().hidden).toBe(true)
  })

  it('P187-PNL-02: setup-seed ではシード入口だけが見え、問題テキスト入口とプレイ中表示は隠れる', () => {
    panel.setMode('setup-seed')
    const [textBox, seedImport, seedBox] = sections()
    expect(root().hidden).toBe(false)
    expect(seedImport.hidden).toBe(false)
    expect(textBox.hidden).toBe(true)
    expect(seedBox.hidden).toBe(true)
  })

  it('P187-PNL-03: setup-text では問題テキスト入口だけが見え、シード入口とプレイ中表示は隠れる', () => {
    panel.setMode('setup-text')
    const [textBox, seedImport, seedBox] = sections()
    expect(root().hidden).toBe(false)
    expect(textBox.hidden).toBe(false)
    expect(seedImport.hidden).toBe(true)
    expect(seedBox.hidden).toBe(true)
  })

  it('P187-PNL-04: どのモードでも取り込み入口 2 つが同時に見えることはなく、game では両方とも隠れる', () => {
    for (const mode of ['setup-seed', 'setup-text', 'game', null] as const) {
      panel.setMode(mode)
      const [textBox, seedImport, seedBox] = sections()
      // 少なくとも一方は隠れている (= 同時に見えることはない)。
      expect(textBox.hidden || seedImport.hidden).toBe(true)
      if (mode === 'game') {
        expect(textBox.hidden).toBe(true)
        expect(seedImport.hidden).toBe(true)
        expect(seedBox.hidden).toBe(false)
      }
    }
  })

  it('P187-PNL-05: シード入力 + 「シードで開始」で onStartSeed が trim 済みの値で 1 回呼ばれ、空欄では呼ばれない', () => {
    panel.setMode('setup-seed')
    const input = root().querySelector(
      '.problem-panel__input'
    ) as HTMLInputElement
    input.value = '  my-seed-42  '
    button('シードで開始').click()
    expect(handlers.onStartSeed).toHaveBeenCalledTimes(1)
    expect(handlers.onStartSeed).toHaveBeenCalledWith('my-seed-42')

    input.value = '   '
    button('シードで開始').click()
    expect(handlers.onStartSeed).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-06: 問題テキスト + 「問題を開始」で onImportProblem が trim 済みのテキストで 1 回呼ばれ、空欄では呼ばれない', () => {
    panel.setMode('setup-text')
    const textarea = root().querySelector(
      '.problem-panel__textarea'
    ) as HTMLTextAreaElement
    const json =
      '{"version":1,"id":"p1","cols":5,"rows":10,"seed":"s1","goal":{"type":"make777"}}'
    textarea.value = `  ${json}  `
    button('問題を開始').click()
    expect(handlers.onImportProblem).toHaveBeenCalledTimes(1)
    expect(handlers.onImportProblem).toHaveBeenCalledWith(json)

    textarea.value = '   '
    button('問題を開始').click()
    expect(handlers.onImportProblem).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-07: game ではシード表示・検証ラベル・コピーボタンが出て、コピーは現在のシード / リンクを書く', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    panel.setMode('game')
    const [, , seedBox] = sections()
    expect(seedBox.hidden).toBe(false)
    const labels = Array.from(seedBox.querySelectorAll('.problem-panel__seed'))
    expect(labels.map(x => x.textContent)).toContain('SEED: abc123')
    const verification = labels.find(x => x.textContent === '解あり検証済み')
    expect(verification).toBeDefined()
    expect((verification as HTMLElement).hidden).toBe(false)
    expect(button('シードをコピー').hidden).toBe(false)
    expect(button('リンクをコピー').hidden).toBe(false)

    button('シードをコピー').click()
    expect(writeText).toHaveBeenCalledWith('abc123')
    button('リンクをコピー').click()
    expect(writeText).toHaveBeenCalledWith(
      'https://example.test/?problem=1&seed=abc123'
    )
  })

  it('P187-PNL-08: game で refresh() するとシード表示が現在の getSeed() の値へ更新される', () => {
    let seed: string | null = 'first'
    const p2 = initProblemPanel({
      onImportProblem: vi.fn(),
      onStartSeed: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => seed,
    })
    p2.setMode('game')
    const labelOf = (): string =>
      Array.from(document.querySelectorAll('.problem-panel__seed'))
        .map(x => x.textContent ?? '')
        .filter(t => t.startsWith('SEED:'))
        .join('')
    expect(labelOf()).toContain('SEED: first')
    seed = 'second'
    p2.refresh()
    expect(labelOf()).toContain('SEED: second')
    expect(labelOf()).not.toContain('first')
  })
})
