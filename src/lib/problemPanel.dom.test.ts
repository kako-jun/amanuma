// @vitest-environment jsdom
/**
 * 問題パネル (src/lib/problemPanel.ts) の DOM テスト (Issue #203)。
 *
 * vitest.config は src/lib/** を node 環境で実行するため、このファイルは
 * 先頭の docblock で jsdom を指定する (language.test.ts と同じ流儀)。
 * node 環境での no-op 契約は problemPanel.test.ts が固定し、ここでは
 * 実 DOM での表示文言と、言語変更へのその場の追随だけを固定する。
 * ノードは BEM クラス (problem-panel__*) で引く。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initProblemPanel } from './problemPanel'
import { setLanguage } from './language'
import { t } from './i18n'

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
