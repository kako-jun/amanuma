// @vitest-environment jsdom
/**
 * 問題パネルの実 DOM テスト (Issue #209 / Issue #203)。
 *
 * problemPanel.test.ts は Node 環境で no-op 契約と静的ガードだけを固定する。
 * ここでは jsdom で実際のパネルを組み立て、(a) 'game' モードで右下配置
 * クラス (problem-panel--game) が付き外しされることとモードごとの表示
 * 切替・コピー操作 (Issue #209)、(b) 表示文言とその言語変更へのその場の
 * 追随 (Issue #203) を固定する。vitest.config は src/lib/** を node 環境で
 * 実行するため、先頭の docblock で jsdom を指定する。
 * ノードは BEM クラス (problem-panel__*) で引く。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initProblemPanel,
  type ProblemPanel,
  type ProblemPanelHandlers,
} from './problemPanel'
import { setLanguage } from './language'
import { t } from './i18n'

const SHARE_URL = 'https://example.invalid/?seed=abc123'

function makeHandlers(
  overrides: Partial<ProblemPanelHandlers> = {}
): ProblemPanelHandlers {
  return {
    onImportProblem: vi.fn(),
    onStartSeed: vi.fn(),
    getShareUrl: () => SHARE_URL,
    getSeed: () => 'abc123',
    ...overrides,
  }
}

function root(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.problem-panel')
  expect(node).not.toBeNull()
  return node as HTMLElement
}

function sections(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>('.problem-panel__section'),
  ]
}

function seedLabel(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.problem-panel__seed')
  expect(node).not.toBeNull()
  return node as HTMLElement
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    candidate => candidate.textContent === text
  )
  expect(button, `button not found: ${text}`).toBeDefined()
  return button as HTMLButtonElement
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('problemPanel DOM (Issue #209)', () => {
  it('P209-DOM-01: game モードでは右下クラスが付き、シード節だけが見えてシードが表示される', () => {
    const panel: ProblemPanel = initProblemPanel(makeHandlers())
    panel.setMode('game')
    const node = root()
    expect(node.classList.contains('problem-panel--game')).toBe(true)
    expect(node.hidden).toBe(false)
    const [importBox, seedBox] = sections()
    expect(seedBox.hidden).toBe(false)
    expect(importBox.hidden).toBe(true)
    expect(seedLabel().textContent).toBe('SEED: abc123')
  })

  it('P209-DOM-02: title モードでは右下クラスが無く、取り込み節だけが見える', () => {
    const panel = initProblemPanel(makeHandlers())
    panel.setMode('title')
    const node = root()
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    expect(node.hidden).toBe(false)
    const [importBox, seedBox] = sections()
    expect(importBox.hidden).toBe(false)
    expect(seedBox.hidden).toBe(true)
  })

  it('P209-DOM-03: 生成直後は hidden でクラスも無く、setMode(null) でもそのまま', () => {
    const panel = initProblemPanel(makeHandlers())
    const node = root()
    expect(node.hidden).toBe(true)
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    panel.setMode(null)
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    expect(node.hidden).toBe(true)
  })

  it('P209-DOM-04: モード遷移でクラスと表示が追従し、refresh() 後も game のクラスが残る', () => {
    const panel = initProblemPanel(makeHandlers())
    const node = root()

    panel.setMode('title')
    expect(node.classList.contains('problem-panel--game')).toBe(false)

    panel.setMode('game')
    expect(node.classList.contains('problem-panel--game')).toBe(true)

    panel.setMode('title')
    expect(node.classList.contains('problem-panel--game')).toBe(false)

    panel.setMode('game')
    panel.setMode(null)
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    expect(node.hidden).toBe(true)

    panel.setMode('game')
    expect(node.classList.contains('problem-panel--game')).toBe(true)
    expect(node.hidden).toBe(false)

    panel.refresh()
    expect(node.classList.contains('problem-panel--game')).toBe(true)
    expect(node.hidden).toBe(false)
  })

  it('P209-DOM-05: game モードでコピーボタンがシードと共有リンクを書き込み、シードが無いときは両ボタンが隠れる', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const panel = initProblemPanel(makeHandlers())
    panel.setMode('game')

    buttonByText('シードをコピー').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(writeText).toHaveBeenCalledWith('abc123')

    buttonByText('リンクをコピー').click()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(writeText).toHaveBeenCalledWith(SHARE_URL)

    // シードが無いセッションでは共有リンクも存在しない (getShareUrl も
    // null を返す) ため、コピーボタンは両方とも隠れ、ラベルは空になる。
    document.body.innerHTML = ''
    const emptyPanel = initProblemPanel(
      makeHandlers({ getSeed: () => null, getShareUrl: () => null })
    )
    emptyPanel.setMode('game')
    expect(buttonByText('シードをコピー').hidden).toBe(true)
    expect(buttonByText('リンクをコピー').hidden).toBe(true)
    expect(seedLabel().textContent).toBe('')
  })
})

function stubHandlers() {
  return {
    onImportProblem: vi.fn(),
    onStartSeed: vi.fn(),
    getShareUrl: () => null,
    getSeed: () => null,
    // main.ts と同じ流儀: 現在の言語の検証済みマーカーを返す。
    getVerificationLabel: () => t('verifiedLabel'),
  }
}

function nodes() {
  const textarea = document.querySelector<HTMLTextAreaElement>(
    '.problem-panel__textarea'
  )
  const input = document.querySelector<HTMLInputElement>(
    '.problem-panel__input'
  )
  // DOM 順: 問題を開始 / シードで開始 / シードをコピー / リンクをコピー。
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    '.problem-panel__button'
  )
  if (!textarea || !input || buttons.length !== 4) {
    throw new Error('問題パネルのノードが揃っていない')
  }
  return {
    textarea,
    input,
    importButton: buttons[0],
    seedButton: buttons[1],
    copySeedButton: buttons[2],
    copyLinkButton: buttons[3],
  }
}

/** 6 つの表示文言を [textarea placeholder, import, seed placeholder, seed, copy-seed, copy-link] で返す。 */
function panelTexts(): (string | null)[] {
  const n = nodes()
  return [
    n.textarea.placeholder,
    n.importButton.textContent,
    n.input.placeholder,
    n.seedButton.textContent,
    n.copySeedButton.textContent,
    n.copyLinkButton.textContent,
  ]
}

const JA_TEXTS = [
  '問題テキスト (JSON) を貼り付け',
  '問題を開始',
  'シード',
  'シードで開始',
  'シードをコピー',
  'リンクをコピー',
]
const EN_TEXTS = [
  'Paste problem text (JSON)',
  'Start problem',
  'Seed',
  'Start with seed',
  'Copy seed',
  'Copy link',
]

describe('problemPanel DOM (Issue #203)', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  it('P203-LIB-01: 保存済み en で生成すると 6 つの表示文言が英語になる', () => {
    localStorage.setItem('amanuma:lang', 'en')
    initProblemPanel(stubHandlers())
    expect(panelTexts()).toEqual(EN_TEXTS)
  })

  it('P203-LIB-02: ja で生成したパネルは setLanguage で同じノードが英語へ切り替わり、ja へ戻る', () => {
    initProblemPanel(stubHandlers())
    const before = nodes()
    expect(panelTexts()).toEqual(JA_TEXTS)

    setLanguage('en')
    // ノードは作り直されず、同じ要素の文言だけが差し替わる。
    expect(nodes().textarea).toBe(before.textarea)
    expect(nodes().importButton).toBe(before.importButton)
    expect(panelTexts()).toEqual(EN_TEXTS)

    setLanguage('ja')
    expect(panelTexts()).toEqual(JA_TEXTS)
  })

  it('P203-LIB-04: ゲームモードの検証済みマーカーも setLanguage でその場で切り替わる', () => {
    const panel = initProblemPanel(stubHandlers())
    panel.setMode('game')
    // seedLabel / verificationLabel はどちらも problem-panel__seed。
    const label = () =>
      document.querySelectorAll('.problem-panel__seed')[1]?.textContent
    expect(label()).toBe('解あり検証済み')

    setLanguage('en')
    expect(label()).toBe('SOLUTION VERIFIED')

    setLanguage('ja')
    expect(label()).toBe('解あり検証済み')
  })
})
