// @vitest-environment jsdom
/**
 * 問題パネルの実 DOM テスト (Issue #209)。
 *
 * problemPanel.test.ts は Node 環境で no-op 契約と静的ガードだけを固定する。
 * ここでは jsdom で実際のパネルを組み立て、'game' モードで右下配置クラス
 * (problem-panel--game) が付き外しされることと、モードごとの表示切替、
 * ゲーム中のコピー操作がモード遷移後も壊れないことを固定する
 * (visit-counter.test.ts と同じくファイル先頭で jsdom を指定する流儀)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initProblemPanel,
  type ProblemPanel,
  type ProblemPanelHandlers,
} from './problemPanel'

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
