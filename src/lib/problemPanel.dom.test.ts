// @vitest-environment jsdom
/**
 * 問題パネル (Issue #187) の実 DOM テスト。
 *
 * problemPanel.test.ts は Node 環境での no-op 契約とソース固定だけを
 * 担うため、ここでは jsdom で実際のパネルを生成し、モードごとの
 * セクション表示とボタン経由のコールバック発火を固定する。
 * パースや開始の意味論は game/problem.test.ts と
 * game/problemUrl.test.ts が担い、ここでは「パネルが正しい値を正しい
 * ハンドラへ渡すこと」だけを見る。
 *
 * 設計 (Issue #187 訂正後、Issue #267 で単一エディタ化): 問題開始は
 * メイン段の「問題」行から進む問題段の 1 入口で、フォームフィールドと
 * JSON テキストエリアは 1 つの問題指定の 2 つのビューである。
 * シードだけの指定もこのエディタによる問題開始として賄う。
 *
 * Issue #209 の観点 (game モードの右下配置クラス) は本ファイル後半の
 * P209-DOM-* が担い、モード名とセクション構成は #267 の形
 * ('problem' モード、フォーム / シード表示の 2 節) へ追随させてある。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initProblemPanel,
  type ProblemPanel,
  type ProblemPanelHandlers,
} from './problemPanel'
import {
  buildGameStateFromProblem,
  parseProblem,
  serializeProblem,
} from '../game/problem'
import type { ProblemDefinition } from '../types/Problem'

describe('problemPanel 実 DOM (Issue #187)', () => {
  let handlers: ProblemPanelHandlers & {
    onStartProblem: ReturnType<typeof vi.fn>
  }
  let panel: ProblemPanel

  beforeEach(() => {
    document.body.innerHTML = ''
    handlers = {
      onStartProblem: vi.fn(),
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

  /** セクションは生成順に [フォーム, シード表示] (Issue #267 で 2 節)。 */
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

  /** フォームの入力群 (生成順)。 */
  function formControls(): {
    seed: HTMLInputElement
    goalScore: HTMLInputElement
    goalMoves: HTMLInputElement
    garbage: HTMLInputElement
    selects: HTMLSelectElement[]
  } {
    const [formBox] = sections()
    const inputs = Array.from(
      formBox.querySelectorAll('.problem-panel__input')
    ) as HTMLInputElement[]
    const selects = Array.from(
      formBox.querySelectorAll('.problem-panel__select')
    ) as HTMLSelectElement[]
    return {
      seed: inputs[0],
      goalScore: inputs[1],
      goalMoves: inputs[2],
      garbage: inputs[3],
      selects,
    }
  }

  it('P187-PNL-01: 生成直後と setMode(null) ではパネル全体が隠れている (タイトルメイン段・起動時の状態)', () => {
    expect(root().hidden).toBe(true)
    panel.setMode('problem')
    expect(root().hidden).toBe(false)
    panel.setMode(null)
    expect(root().hidden).toBe(true)
  })

  it('P187-PNL-02: problem ではフォームだけが見え、game ではシード表示だけが見える (Issue #267 で 2 節構成)', () => {
    panel.setMode('problem')
    const [formBox, seedBox] = sections()
    expect(sections()).toHaveLength(2)
    expect(root().hidden).toBe(false)
    expect(formBox.hidden).toBe(false)
    expect(seedBox.hidden).toBe(true)

    panel.setMode('game')
    expect(formBox.hidden).toBe(true)
    expect(seedBox.hidden).toBe(false)
  })

  it('P187-PNL-03: フォームの既定値は URL 開始の既定と同じ (make777 / scoreAttack / easy / お邪魔 off) で、人数は読み取り専用行に既定のシングルが表示され、目標スコア・手数上限の行は隠れている (Issue #223)', () => {
    panel.setMode('problem')
    const { seed, goalScore, goalMoves, garbage, selects } = formControls()
    // シードの既定は '1' (Issue #320)。
    expect(seed.value).toBe('1')
    const [goal, mode, difficulty] = selects
    expect(goal.value).toBe('make777')
    expect(mode.value).toBe('scoreAttack')
    expect(difficulty.value).toBe('easy')
    // 人数は select ではなく読み取り専用の値行 (Issue #223)。
    const playersValue = root().querySelector('.problem-panel__value')
    expect(playersValue?.textContent).toBe('シングル')
    expect(garbage.checked).toBe(false)
    // scoreWithinMoves でない間は数値フィールドの行は出ない。
    expect(
      (goalScore.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(true)
    expect(
      (goalMoves.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(true)
  })

  it('P187-PNL-04: フォーム + 「はじめる」で onStartProblem が ProblemDefinition 一式で 1 回呼ばれ、シードを空にすると開始できなくなる', () => {
    panel.setMode('problem')
    const { seed, selects } = formControls()
    // フィールドの変更は input / change イベントで初めて反映される。
    seed.value = '  my-seed-42  '
    seed.dispatchEvent(new Event('input'))
    // シード欄自体へもトリム済みの値が書き戻される (フィールドと
    // JSON の 2 ビュー一致のピン: 書き戻し行を消すとここで落ちる)。
    expect(seed.value).toBe('my-seed-42')
    selects[1].value = 'timeAttack'
    selects[1].dispatchEvent(new Event('change'))
    selects[2].value = 'hard'
    selects[2].dispatchEvent(new Event('change'))
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
    // 人数はフォーム値に含まれない (Issue #223: players フェーズの選択が
    // 正本であり、ここでは未設定 = single のため battle: false)。
    // シードは前後の空白を取り除いた値になる。
    expect(handlers.onStartProblem).toHaveBeenCalledWith({
      version: 1,
      id: 'problem-my-seed-42',
      cols: 5,
      rows: 10,
      seed: 'my-seed-42',
      goal: { type: 'make777' },
      mode: 'timeAttack',
      battle: false,
      difficulty: 'hard',
      garbage: false,
    })

    // シードを空にすると指定は不正 (盤面もシードも無い) になり、
    // 開始ボタンは無効化され、クリックしても呼ばれない。
    seed.value = ''
    seed.dispatchEvent(new Event('input'))
    expect(button('はじめる').disabled).toBe(true)
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-05: 目標を scoreWithinMoves にすると目標スコア・手数上限の行が出て、数値が目標オブジェクトとして渡る', () => {
    panel.setMode('problem')
    const { seed, goalScore, goalMoves, selects } = formControls()
    selects[0].value = 'scoreWithinMoves'
    selects[0].dispatchEvent(new Event('change'))
    expect(
      (goalScore.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(false)
    expect(
      (goalMoves.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(false)
    seed.value = 's1'
    seed.dispatchEvent(new Event('input'))
    goalScore.value = '1200'
    goalScore.dispatchEvent(new Event('input'))
    goalMoves.value = '7'
    goalMoves.dispatchEvent(new Event('input'))
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
    const started = handlers.onStartProblem.mock
      .calls[0][0] as ProblemDefinition
    expect(started.goal).toEqual({
      type: 'scoreWithinMoves',
      targetScore: 1200,
      maxMoves: 7,
    })
  })

  it('P187-PNL-06: テキストエリアへ有効な問題 JSON を入れるとその指定が採用されてテキストが正規化され、「はじめる」で 1 回呼ばれる。空白だけでは採用されず開始できない', () => {
    panel.setMode('problem')
    const textarea = root().querySelector(
      '.problem-panel__textarea'
    ) as HTMLTextAreaElement
    const spec: ProblemDefinition = {
      version: 1,
      id: 'paste-1',
      cols: 5,
      rows: 10,
      seed: 'paste-seed',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    }
    textarea.value = serializeProblem(spec)
    textarea.dispatchEvent(new Event('input'))
    // 採用され、テキストは正規化 JSON へ置き換わる。
    expect(textarea.value).toBe(serializeProblem(spec))
    expect(button('はじめる').disabled).toBe(false)
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
    expect(handlers.onStartProblem).toHaveBeenCalledWith(spec)

    // 空白だけのテキストは解釈できず、開始は無効化される。
    textarea.value = '   '
    textarea.dispatchEvent(new Event('input'))
    expect(button('はじめる').disabled).toBe(true)
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-09: シードだけ入れて他は既定のまま開始すると、旧シード開始と等価な ProblemDefinition (make777 / scoreAttack / easy / お邪魔 off、人数はフォーム外) が渡る', () => {
    panel.setMode('problem')
    const { seed } = formControls()
    seed.value = 'bare-seed-1'
    seed.dispatchEvent(new Event('input'))
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
    expect(handlers.onStartProblem).toHaveBeenCalledWith({
      version: 1,
      id: 'problem-bare-seed-1',
      cols: 5,
      rows: 10,
      seed: 'bare-seed-1',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    })
  })

  it('P187-PNL-10: お邪魔チェック ON と目標 clearTargets がそのまま渡り、clearTargets では数値行は出ない', () => {
    panel.setMode('problem')
    const { seed, goalScore, goalMoves, garbage, selects } = formControls()
    selects[0].value = 'clearTargets'
    selects[0].dispatchEvent(new Event('change'))
    expect(
      (goalScore.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(true)
    expect(
      (goalMoves.closest('.problem-panel__field') as HTMLElement).hidden
    ).toBe(true)
    garbage.checked = true
    garbage.dispatchEvent(new Event('change'))
    seed.value = 'g1'
    seed.dispatchEvent(new Event('input'))
    button('はじめる').click()
    expect(handlers.onStartProblem).toHaveBeenCalledTimes(1)
    const started = handlers.onStartProblem.mock
      .calls[0][0] as ProblemDefinition
    expect(started.goal).toEqual({ type: 'clearTargets' })
    expect(started.garbage).toBe(true)
    expect(started.seed).toBe('g1')
  })

  it('P187-PNL-07: game ではシード表示・検証ラベル・コピーボタンが出て、コピーは現在のシード / リンクを書く', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    panel.setMode('game')
    const [, seedBox] = sections()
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
      onStartProblem: vi.fn(),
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

/**
 * 言語追随 (Issue #203、#267 の単一エディタ構成へ追随させたもの)。
 *
 * ここではパネルの表示文言 5 件 (JSON placeholder / シード
 * placeholder / 開始ボタン / コピー 2 件) が辞書から引かれ、
 * 言語変更で同じノードのまま切り替わることを固定する。
 */
import { setLanguage } from './language'
import { t } from './i18n'
const SHARE_URL = 'https://example.invalid/?seed=abc123'

function makeHandlers(
  overrides: Partial<ProblemPanelHandlers> = {}
): ProblemPanelHandlers {
  return {
    onStartProblem: vi.fn(),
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
  return [...document.querySelectorAll<HTMLElement>('.problem-panel__section')]
}

function seedLabel(): HTMLElement {
  const node = document.querySelector<HTMLElement>('.problem-panel__seed')
  expect(node).not.toBeNull()
  return node as HTMLElement
}

function buttonByText(text: string): HTMLButtonElement {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>('button'),
  ].find(candidate => candidate.textContent === text)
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
    const [formBox, seedBox] = sections()
    expect(seedBox.hidden).toBe(false)
    expect(formBox.hidden).toBe(true)
    expect(seedLabel().textContent).toBe('SEED: abc123')
  })

  it('P209-DOM-02: problem モードでは右下クラスが無く、フォーム節だけが見える', () => {
    const panel = initProblemPanel(makeHandlers())
    panel.setMode('problem')
    const node = root()
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    expect(node.hidden).toBe(false)
    const [formBox, seedBox] = sections()
    expect(formBox.hidden).toBe(false)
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

  it('P252-DOM-01: setViewOrientation で向きクラスが切り替わり、モード遷移や refresh() を跨いでも保持される (Issue #252 レビュー S1)', () => {
    const panel = initProblemPanel(makeHandlers())
    const node = root()
    // 既定は landscape (生成直後は apply 前なので、明示同期で確認する)。
    panel.setViewOrientation('landscape')
    expect(node.classList.contains('problem-panel--view-landscape')).toBe(true)
    expect(node.classList.contains('problem-panel--view-portrait')).toBe(false)

    panel.setViewOrientation('portrait')
    expect(node.classList.contains('problem-panel--view-portrait')).toBe(true)
    expect(node.classList.contains('problem-panel--view-landscape')).toBe(false)

    // モード遷移・refresh でも向きは保持される (古い向きに戻らない)。
    panel.setMode('game')
    panel.refresh()
    expect(node.classList.contains('problem-panel--view-portrait')).toBe(true)
    panel.setMode(null)
    expect(node.classList.contains('problem-panel--view-portrait')).toBe(true)

    panel.setViewOrientation('landscape')
    expect(node.classList.contains('problem-panel--view-landscape')).toBe(true)
    expect(node.classList.contains('problem-panel--view-portrait')).toBe(false)
  })

  it('P209-DOM-04: モード遷移でクラスと表示が追従し、refresh() 後も game のクラスが残る', () => {
    const panel = initProblemPanel(makeHandlers())
    const node = root()

    panel.setMode('problem')
    expect(node.classList.contains('problem-panel--game')).toBe(false)

    panel.setMode('game')
    expect(node.classList.contains('problem-panel--game')).toBe(true)

    panel.setMode('problem')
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
describe('problemPanel DOM (Issue #203)', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  function stubHandlers() {
    return {
      onStartProblem: vi.fn(),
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
    // DOM 順: はじめる (フォーム) / シードをコピー / リンクをコピー。
    const buttons = document.querySelectorAll<HTMLButtonElement>(
      '.problem-panel__button'
    )
    if (!textarea || !input || buttons.length !== 3) {
      throw new Error('問題パネルのノードが揃っていない')
    }
    return {
      textarea,
      input,
      formStartButton: buttons[0],
      copySeedButton: buttons[1],
      copyLinkButton: buttons[2],
    }
  }

  /** 5 つの表示文言を [JSON placeholder, シード placeholder, 開始, copy-seed, copy-link] で返す。 */
  function panelTexts(): (string | null)[] {
    const n = nodes()
    return [
      n.textarea.placeholder,
      n.input.placeholder,
      n.formStartButton.textContent,
      n.copySeedButton.textContent,
      n.copyLinkButton.textContent,
    ]
  }

  const JA_TEXTS = [
    '問題JSON または 問題URL を入力',
    'シード',
    'はじめる',
    'シードをコピー',
    'リンクをコピー',
  ]
  const EN_TEXTS = [
    'Enter challenge JSON or a challenge URL',
    'Seed',
    'START',
    'COPY SEED',
    'COPY LINK',
  ]

  it('P203-LIB-01: 保存済み en で生成すると 5 つの表示文言が英語になる', () => {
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
    expect(nodes().formStartButton).toBe(before.formStartButton)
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

describe('problemPanel DOM の人数読み取り専用行 (Issue #223)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  function playersValueText(): string | null | undefined {
    return document.querySelector('.problem-panel__value')?.textContent
  }

  it('P223-PNL-15: getProblemPlayers が battle を返す状態で setMode(problem) すると人数行は「バトル」表示になる', () => {
    const panel = initProblemPanel(
      makeHandlers({ getProblemPlayers: () => 'battle' })
    )
    panel.setMode('problem')
    expect(playersValueText()).toBe('バトル')
  })

  it('P223-PNL-16: getProblemPlayers 未設定の panel は setMode(problem) で人数行が「シングル」表示になり例外を出さない', () => {
    const panel = initProblemPanel(makeHandlers())
    expect(() => panel.setMode('problem')).not.toThrow()
    expect(playersValueText()).toBe('シングル')
  })

  it('P223-PNL-15b: 人数行は入場時点の選択で固定される (single で入場した後に battle へ変わっても refresh では変わらず、再入場で「バトル」になる) (Issue #267 で入場時初期化へ変更)', () => {
    let players: 'single' | 'battle' = 'single'
    const panel = initProblemPanel(
      makeHandlers({ getProblemPlayers: () => players })
    )
    panel.setMode('problem')
    expect(playersValueText()).toBe('シングル')
    players = 'battle'
    panel.refresh()
    // 入場後に選択が変わっても、表示中エディタの battle は入場時のまま。
    expect(playersValueText()).toBe('シングル')
    // 別モードへ出て再入場すると、その時点の選択で初期化される。
    panel.setMode(null)
    panel.setMode('problem')
    expect(playersValueText()).toBe('バトル')
  })
})

/**
 * 単一エディタ (Issue #267) の振る舞い。
 *
 * フォームフィールドと JSON テキストエリアは 1 つの問題指定の
 * 2 つのビューであり、どちらを編集しても他方へ即座に反映される。
 * 開始は常に「表示中のテキストをパースした指定」で行われ、
 * 解釈できないテキストは保持したままエラーをその場表示して
 * 開始を無効化する。エラー表示は変更経路を問わず単一の規則:
 * 触れた後 (touched) は現在のテキストの解釈エラーが常に出る
 * (フィールド変更で再生成したテキストが不正な場合も同じ)。
 */
describe('problemPanel DOM 単一エディタ (Issue #267)', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
    setLanguage('ja')
  })

  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  function makePanel267(players?: () => 'single' | 'battle') {
    document.body.innerHTML = ''
    const onStartProblem = vi.fn()
    const handlers: ProblemPanelHandlers = {
      onStartProblem,
      getShareUrl: () => null,
      getSeed: () => null,
      ...(players ? { getProblemPlayers: players } : {}),
    }
    const panel = initProblemPanel(handlers)
    panel.setMode('problem')
    return { panel, onStartProblem }
  }

  function rootEl(): HTMLElement {
    const node = document.querySelector<HTMLElement>('.problem-panel')
    if (!node) throw new Error('問題パネルが生成されていない')
    return node
  }

  function formBoxEl(): HTMLElement {
    return rootEl().querySelectorAll<HTMLElement>('.problem-panel__section')[0]
  }

  function inputs(): HTMLInputElement[] {
    return Array.from(
      formBoxEl().querySelectorAll<HTMLInputElement>('.problem-panel__input')
    )
  }

  function selects(): HTMLSelectElement[] {
    return Array.from(
      formBoxEl().querySelectorAll<HTMLSelectElement>('.problem-panel__select')
    )
  }

  function seedInput(): HTMLInputElement {
    return inputs()[0]
  }

  function goalScoreInput(): HTMLInputElement {
    return inputs()[1]
  }

  function goalMovesInput(): HTMLInputElement {
    return inputs()[2]
  }

  function garbageInput(): HTMLInputElement {
    return inputs()[3]
  }

  function textareaEl(): HTMLTextAreaElement {
    return rootEl().querySelector<HTMLTextAreaElement>(
      '.problem-panel__textarea'
    ) as HTMLTextAreaElement
  }

  function errorEl(): HTMLElement {
    return rootEl().querySelector<HTMLElement>(
      '.problem-panel__error'
    ) as HTMLElement
  }

  function startButtonEl(): HTMLButtonElement {
    const b = Array.from(rootEl().querySelectorAll('button')).find(
      x => x.textContent === 'はじめる'
    )
    if (!b) throw new Error('「はじめる」ボタンが見つからない')
    return b as HTMLButtonElement
  }

  function playersRowText(): string | null | undefined {
    return rootEl().querySelector('.problem-panel__value')?.textContent
  }

  function numericRowsHidden(): [boolean, boolean] {
    return [
      (goalScoreInput().closest('.problem-panel__field') as HTMLElement).hidden,
      (goalMovesInput().closest('.problem-panel__field') as HTMLElement).hidden,
    ]
  }

  /** フィールドは .value の代入だけでは反映されず、input イベントが要る。 */
  function typeSeed(value: string): void {
    seedInput().value = value
    seedInput().dispatchEvent(new Event('input'))
  }

  function typeText(text: string): void {
    textareaEl().value = text
    textareaEl().dispatchEvent(new Event('input'))
  }

  function changeSelect(index: number, value: string): void {
    selects()[index].value = value
    selects()[index].dispatchEvent(new Event('change'))
  }

  function parsedShown(): ProblemDefinition {
    const result = parseProblem(textareaEl().value)
    if (!result.ok) throw new Error(`表示テキストが不正: ${result.error}`)
    return result.value
  }

  const SEED_SPEC: ProblemDefinition = {
    version: 1,
    id: 'problem-s267',
    cols: 5,
    rows: 10,
    seed: 's267',
    goal: { type: 'make777' },
    mode: 'scoreAttack',
    battle: false,
    difficulty: 'easy',
    garbage: false,
  }

  it('P267-PNL-01a: シード (input) を変えると JSON が再生成され、seed と id が追随して開始可能になる', () => {
    makePanel267()
    typeSeed('abc')
    const spec = parsedShown()
    expect(spec.seed).toBe('abc')
    expect(spec.id).toBe('problem-abc')
    expect(startButtonEl().disabled).toBe(false)
  })

  it('P267-PNL-01b: 目標 (change) を変えると JSON の goal が差し替わり、数値行の表示も追随する', () => {
    makePanel267()
    typeSeed('s267')
    changeSelect(0, 'clearTargets')
    expect(parsedShown().goal).toEqual({ type: 'clearTargets' })
    expect(numericRowsHidden()).toEqual([true, true])
    changeSelect(0, 'make777')
    expect(parsedShown().goal).toEqual({ type: 'make777' })
  })

  it('P267-PNL-01c: 目標スコア (input) を変えると scoreWithinMoves の targetScore だけが変わる', () => {
    makePanel267()
    typeSeed('s267')
    changeSelect(0, 'scoreWithinMoves')
    goalScoreInput().value = '1200'
    goalScoreInput().dispatchEvent(new Event('input'))
    expect(parsedShown().goal).toEqual({
      type: 'scoreWithinMoves',
      targetScore: 1200,
      maxMoves: 10,
    })
  })

  it('P267-PNL-01d: 手数上限 (input) を変えると scoreWithinMoves の maxMoves だけが変わる', () => {
    makePanel267()
    typeSeed('s267')
    changeSelect(0, 'scoreWithinMoves')
    goalMovesInput().value = '7'
    goalMovesInput().dispatchEvent(new Event('input'))
    expect(parsedShown().goal).toEqual({
      type: 'scoreWithinMoves',
      targetScore: 500,
      maxMoves: 7,
    })
  })

  it('P267-PNL-01e: モード (change) を変えると JSON の mode だけが変わり、他は不変', () => {
    makePanel267()
    typeSeed('s267')
    changeSelect(1, 'timeAttack')
    expect(parsedShown()).toEqual({ ...SEED_SPEC, mode: 'timeAttack' })
  })

  it('P267-PNL-01f: 難易度 (change) を変えると JSON の difficulty だけが変わり、他は不変', () => {
    makePanel267()
    typeSeed('s267')
    changeSelect(2, 'hard')
    expect(parsedShown()).toEqual({ ...SEED_SPEC, difficulty: 'hard' })
  })

  it('P267-PNL-01g: お邪魔 (change) の ON / OFF が JSON の garbage へ反映される', () => {
    makePanel267()
    typeSeed('s267')
    garbageInput().checked = true
    garbageInput().dispatchEvent(new Event('change'))
    expect(parsedShown().garbage).toBe(true)
    garbageInput().checked = false
    garbageInput().dispatchEvent(new Event('change'))
    expect(parsedShown().garbage).toBe(false)
  })

  it('P267-PNL-02: 盤面つき問題 JSON を貼ると全フィールド (人数行含む) が同期し、テキストが正規化される', () => {
    const { onStartProblem } = makePanel267(() => 'single')
    const spec: ProblemDefinition = {
      version: 1,
      id: 'board-1',
      title: '盤面つき問題',
      cols: 4,
      rows: 6,
      board: ['....', '....', '....', '....', '.7..', '1234'],
      seed: 'board-seed',
      dealt: [
        { shape: 'domino', values: [3, 4] },
        { shape: 'single', values: [7] },
      ],
      goal: { type: 'clearTargets' },
      mode: 'timeAttack',
      battle: true,
      difficulty: 'normal',
      garbage: true,
    }
    typeText(serializeProblem(spec))
    expect(seedInput().value).toBe('board-seed')
    expect(selects()[0].value).toBe('clearTargets')
    expect(selects()[1].value).toBe('timeAttack')
    expect(selects()[2].value).toBe('normal')
    expect(garbageInput().checked).toBe(true)
    expect(playersRowText()).toBe('バトル')
    expect(textareaEl().value).toBe(serializeProblem(spec))
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(spec)
  })

  it('P267-PNL-03: scoreWithinMoves の JSON を貼ると目標 select と数値行 (1200 / 7) が同期し、人数行はシングルになる', () => {
    makePanel267(() => 'battle')
    const spec: ProblemDefinition = {
      version: 1,
      id: 'score-1',
      cols: 5,
      rows: 10,
      seed: 'score-seed',
      goal: { type: 'scoreWithinMoves', targetScore: 1200, maxMoves: 7 },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    }
    typeText(serializeProblem(spec))
    expect(selects()[0].value).toBe('scoreWithinMoves')
    expect(numericRowsHidden()).toEqual([false, false])
    expect(goalScoreInput().value).toBe('1200')
    expect(goalMovesInput().value).toBe('7')
    expect(playersRowText()).toBe('シングル')
    expect(textareaEl().value).toBe(serializeProblem(spec))
  })

  it('P267-PNL-04: 棋譜ラッパ JSON を貼ると内側の問題が採用され、テキストは素の指定へ正規化される', () => {
    const { onStartProblem } = makePanel267()
    const inner: ProblemDefinition = {
      version: 1,
      id: 'kifu-1',
      cols: 5,
      rows: 10,
      seed: 'kifu-seed',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    }
    typeText(
      JSON.stringify({
        kind: 'amanuma-problem-kifu',
        problem: inner,
        moves: [],
      })
    )
    expect(textareaEl().value).toBe(serializeProblem(inner))
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(inner)
  })

  it('P267-PNL-05: 共有 URL 全体を貼るとリンク指定として解釈され、全フィールドが同期してテキストはリンク指定の JSON へ正規化される', () => {
    makePanel267(() => 'single')
    typeText(
      'https://example.test/?problem=1&seed=s1&goal=scoreWithinMoves&goalScore=800&goalMoves=9&mode=timeAttack&players=battle&difficulty=hard&garbage=on'
    )
    const linkSpec: ProblemDefinition = {
      version: 1,
      id: 'link-s1',
      cols: 5,
      rows: 10,
      seed: 's1',
      goal: { type: 'scoreWithinMoves', targetScore: 800, maxMoves: 9 },
      mode: 'timeAttack',
      battle: true,
      difficulty: 'hard',
      garbage: true,
    }
    expect(seedInput().value).toBe('s1')
    expect(selects()[0].value).toBe('scoreWithinMoves')
    expect(goalScoreInput().value).toBe('800')
    expect(goalMovesInput().value).toBe('9')
    expect(selects()[1].value).toBe('timeAttack')
    expect(selects()[2].value).toBe('hard')
    expect(garbageInput().checked).toBe(true)
    expect(playersRowText()).toBe('バトル')
    expect(textareaEl().value).toBe(serializeProblem(linkSpec))
  })

  it('P267-PNL-06: 裸クエリ (? 始まり) と裸パラメータ列もリンクとして解釈され、既定値で補完されて正規化される', () => {
    makePanel267()
    typeText('?problem=1&seed=s2')
    let spec = parsedShown()
    expect(spec.id).toBe('link-s2')
    expect(spec.seed).toBe('s2')
    expect(spec.goal).toEqual({ type: 'make777' })
    expect(spec.mode).toBe('scoreAttack')
    expect(spec.battle).toBe(false)
    expect(spec.difficulty).toBe('easy')
    expect(spec.garbage).toBe(false)

    typeText('problem=1&seed=s3')
    spec = parsedShown()
    expect(spec.id).toBe('link-s3')
    expect(spec.seed).toBe('s3')
    expect(spec.goal).toEqual({ type: 'make777' })
  })

  it('P267-PNL-07: 不正な問題リンクはリンクのエラーをそのまま表示して JSON へ落ちず、問題パラメータの無い URL は JSON エラーになる', () => {
    const first = makePanel267()
    typeText('?problem=1&seed=s1&goal=bogus')
    expect(errorEl().textContent).toBe('problem link: unknown goal "bogus"')
    expect(startButtonEl().disabled).toBe(true)
    startButtonEl().click()
    expect(first.onStartProblem).not.toHaveBeenCalled()

    const second = makePanel267()
    typeText('https://example.test/')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(startButtonEl().disabled).toBe(true)
    startButtonEl().click()
    expect(second.onStartProblem).not.toHaveBeenCalled()
  })

  it('P267-PNL-08: 触れた後の不正テキストはエラーをその場表示しテキストを保持したまま開始を無効化する。フィールド変更で再生成した不正な指定も同じ規則でエラーが出る', () => {
    const { onStartProblem } = makePanel267()
    typeText('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(textareaEl().value).toBe('not a problem')
    expect(startButtonEl().disabled).toBe(true)
    startButtonEl().click()
    expect(onStartProblem).not.toHaveBeenCalled()

    // JSON としては正しいが検証に落ちるテキストも検証エラーが出る。
    typeText('{"version":1}')
    expect(errorEl().textContent).toBe('problem.id must be a non-empty string')
    expect(textareaEl().value).toBe('{"version":1}')
    expect(startButtonEl().disabled).toBe(true)
    startButtonEl().click()
    expect(onStartProblem).not.toHaveBeenCalled()

    // フィールド駆動: scoreWithinMoves で目標スコアを空にすると、
    // 再生成されたテキストの検証エラーがそのまま表示される。
    typeSeed('s8')
    changeSelect(0, 'scoreWithinMoves')
    expect(errorEl().textContent).toBe('')
    goalScoreInput().value = ''
    goalScoreInput().dispatchEvent(new Event('input'))
    expect(errorEl().textContent).toBe(
      'goal.targetScore must be a positive integer'
    )
    expect(startButtonEl().disabled).toBe(true)
    startButtonEl().click()
    expect(onStartProblem).not.toHaveBeenCalled()
  })

  it('P267-PNL-09: 未接触の初期状態ではテキストはシード既定 1 (Issue #320) の初期指定の正規化 JSON で、エラーは空、開始は有効', () => {
    const { onStartProblem } = makePanel267()
    const initial: ProblemDefinition = {
      version: 1,
      id: 'problem-1',
      cols: 5,
      rows: 10,
      seed: '1',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    }
    expect(textareaEl().value).toBe(serializeProblem(initial))
    expect(errorEl().textContent).toBe('')
    expect(startButtonEl().disabled).toBe(false)
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(initial)
  })

  it('P267-PNL-10: 不正テキストの状態からシードを編集するとテキストが有効な指定へ再生成され、エラーが消えて開始できる', () => {
    const { onStartProblem } = makePanel267()
    typeText('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    typeSeed('rebuilt-1')
    const spec = parsedShown()
    expect(spec.seed).toBe('rebuilt-1')
    expect(errorEl().textContent).toBe('')
    expect(startButtonEl().disabled).toBe(false)
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith({
      version: 1,
      id: 'problem-rebuilt-1',
      cols: 5,
      rows: 10,
      seed: 'rebuilt-1',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    })
  })

  it('P267-PNL-11: 開始は表示中のテキストをパースした指定そのもので行われる (フィールド構築・貼り付け採用の両経路)', () => {
    const fieldBuilt = makePanel267()
    typeSeed('exact-1')
    const fieldText = textareaEl().value
    startButtonEl().click()
    expect(fieldBuilt.onStartProblem).toHaveBeenCalledTimes(1)
    const fieldParsed = parseProblem(fieldText)
    if (!fieldParsed.ok) throw new Error('フィールド構築テキストが不正')
    expect(fieldBuilt.onStartProblem.mock.calls[0][0]).toEqual(
      fieldParsed.value
    )

    const pasted = makePanel267()
    const spec: ProblemDefinition = {
      version: 1,
      id: 'exact-2',
      cols: 5,
      rows: 10,
      seed: 'exact-seed',
      goal: { type: 'clearTargets' },
      mode: 'timeAttack',
      battle: true,
      difficulty: 'hard',
      garbage: true,
    }
    typeText(serializeProblem(spec))
    const pasteText = textareaEl().value
    startButtonEl().click()
    expect(pasted.onStartProblem).toHaveBeenCalledTimes(1)
    const pasteParsed = parseProblem(pasteText)
    if (!pasteParsed.ok) throw new Error('貼り付けテキストが不正')
    expect(pasted.onStartProblem.mock.calls[0][0]).toEqual(pasteParsed.value)
    expect(pasted.onStartProblem.mock.calls[0][0]).toEqual(spec)
  })

  it('P267-PNL-12: 問題モードのフォーム節のボタンは「はじめる」1 つだけで、旧開始ボタンは無く、テキストエリアは 1 つ、セクションは 2 つ', () => {
    makePanel267()
    const formButtons = Array.from(formBoxEl().querySelectorAll('button'))
    expect(formButtons).toHaveLength(1)
    expect(formButtons[0].textContent).toBe('はじめる')
    const allButtonTexts = Array.from(rootEl().querySelectorAll('button')).map(
      b => b.textContent
    )
    expect(allButtonTexts).not.toContain('貼り付けで開始')
    expect(allButtonTexts).not.toContain('問題を開始')
    expect(rootEl().querySelectorAll('textarea')).toHaveLength(1)
    expect(rootEl().querySelectorAll('.problem-panel__section')).toHaveLength(2)
  })

  it('P267-PNL-14: 入場時の人数で battle が初期化される (battle スタブ / single スタブ / ハンドラ省略)', () => {
    // 未接触の初期テキストはシードも盤面も無く parseProblem の検証は
    // 通らないため、表示 JSON そのものを読んで battle を確認する。
    const shownBattle = (): boolean =>
      (JSON.parse(textareaEl().value) as ProblemDefinition).battle === true

    makePanel267(() => 'battle')
    expect(playersRowText()).toBe('バトル')
    expect(shownBattle()).toBe(true)

    makePanel267(() => 'single')
    expect(playersRowText()).toBe('シングル')
    expect(shownBattle()).toBe(false)

    // getProblemPlayers 省略時は例外なくシングル扱い。
    expect(() => makePanel267()).not.toThrow()
    expect(playersRowText()).toBe('シングル')
    expect(shownBattle()).toBe(false)
  })

  it('P267-PNL-15: 貼り付けた指定の battle が入場時の人数に優先する (両方向)', () => {
    const battleSpec: ProblemDefinition = {
      version: 1,
      id: 'vs-1',
      cols: 5,
      rows: 10,
      seed: 'vs-seed',
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: true,
      difficulty: 'easy',
      garbage: false,
    }
    const singleEntry = makePanel267(() => 'single')
    typeText(serializeProblem(battleSpec))
    expect(playersRowText()).toBe('バトル')
    startButtonEl().click()
    expect(singleEntry.onStartProblem).toHaveBeenCalledTimes(1)
    expect(
      (singleEntry.onStartProblem.mock.calls[0][0] as ProblemDefinition).battle
    ).toBe(true)

    const battleEntry = makePanel267(() => 'battle')
    typeText(serializeProblem({ ...battleSpec, battle: false }))
    expect(playersRowText()).toBe('シングル')
    startButtonEl().click()
    expect(battleEntry.onStartProblem).toHaveBeenCalledTimes(1)
    expect(
      (battleEntry.onStartProblem.mock.calls[0][0] as ProblemDefinition).battle
    ).toBe(false)
  })

  it('P267-PNL-16: battle:true を採用した後のフィールド編集でも battle は保持される', () => {
    const { onStartProblem } = makePanel267(() => 'single')
    typeText(
      serializeProblem({
        version: 1,
        id: 'keep-vs',
        cols: 5,
        rows: 10,
        seed: 'keep-seed',
        goal: { type: 'make777' },
        mode: 'scoreAttack',
        battle: true,
        difficulty: 'easy',
        garbage: false,
      })
    )
    typeSeed('edited-seed')
    const spec = parsedShown()
    expect(spec.battle).toBe(true)
    expect(playersRowText()).toBe('バトル')
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    const started = onStartProblem.mock.calls[0][0] as ProblemDefinition
    expect(started.battle).toBe(true)
    expect(started.seed).toBe('edited-seed')
  })

  it('P267-PNL-18: 盤面つき検証済み指定を採用した後にフィールドを編集すると、盤面系は引き継がれ検証記録だけが落ち、id はシードから作り直される', () => {
    const { onStartProblem } = makePanel267(() => 'single')
    const spec: ProblemDefinition = {
      version: 1,
      id: 'verified-1',
      title: '検証つき問題',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..7..',
        '11211',
      ],
      seed: 'vseed',
      dealt: [{ shape: 'domino', values: [1, 2] }],
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: true,
      difficulty: 'easy',
      garbage: false,
      verification: {
        solvable: 'verified',
        solution: [{ cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
      },
    }
    typeText(serializeProblem(spec))
    expect(textareaEl().value).toBe(serializeProblem(spec))

    changeSelect(2, 'hard')
    const rebuilt = parsedShown()
    expect(rebuilt.board).toEqual(spec.board)
    expect(rebuilt.dealt).toEqual(spec.dealt)
    expect(rebuilt.title).toBe(spec.title)
    expect(rebuilt.cols).toBe(spec.cols)
    expect(rebuilt.rows).toBe(spec.rows)
    expect('verification' in rebuilt).toBe(false)
    expect(rebuilt.id).toBe('problem-vseed')
    expect(rebuilt.battle).toBe(true)
    expect(rebuilt.difficulty).toBe('hard')

    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    const started = onStartProblem.mock.calls[0][0] as ProblemDefinition
    expect(started.board).toEqual(spec.board)
    expect(started.dealt).toEqual(spec.dealt)
    expect(started.title).toBe(spec.title)
    expect('verification' in started).toBe(false)
    expect(started.id).toBe('problem-vseed')
  })

  it('P267-PNL-19: シード無しの盤面指定 (カスタム id) を採用した後にフィールドを編集しても、盤面・タイトルは引き継がれ検証記録だけが落ち、id は元のまま保持される', () => {
    const { onStartProblem } = makePanel267(() => 'single')
    const spec: ProblemDefinition = {
      version: 1,
      id: 'board-1',
      title: 'シード無し盤面問題',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..7..',
        '11211',
      ],
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
      verification: {
        solvable: 'verified',
        solution: [{ cells: [{ value: 7, dCol: 0, dRow: 0 }], col: 2, row: 9 }],
      },
    }
    typeText(serializeProblem(spec))
    expect(textareaEl().value).toBe(serializeProblem(spec))
    expect(seedInput().value).toBe('')

    changeSelect(2, 'hard')
    const rebuilt = parsedShown()
    expect(rebuilt.board).toEqual(spec.board)
    expect(rebuilt.title).toBe(spec.title)
    expect('verification' in rebuilt).toBe(false)
    // シードが無いので id は作り直されず、元の 'board-1' が残る
    // (旧実装では 'problem-' へ潰れた)。
    expect(rebuilt.id).toBe('board-1')
    expect('seed' in rebuilt).toBe(false)
    expect(rebuilt.difficulty).toBe('hard')

    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    const started = onStartProblem.mock.calls[0][0] as ProblemDefinition
    expect(started.id).toBe('board-1')
    expect(started.board).toEqual(spec.board)
    expect(started.title).toBe(spec.title)
    expect('verification' in started).toBe(false)
  })

  it('P267-PNL-20: 編集中に言語を切り替えても、テキストの内容・エラー表示・開始の無効状態はそのまま保持され、開始ボタンの文言だけが切り替わる', () => {
    makePanel267()
    typeText('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(startButtonEl().disabled).toBe(true)

    setLanguage('en')
    const enStart = Array.from(rootEl().querySelectorAll('button')).find(
      x => x.textContent === 'START'
    ) as HTMLButtonElement
    expect(enStart).toBeDefined()
    expect(textareaEl().value).toBe('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(enStart.disabled).toBe(true)

    setLanguage('ja')
    expect(startButtonEl().textContent).toBe('はじめる')
    expect(textareaEl().value).toBe('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(startButtonEl().disabled).toBe(true)
  })

  it('P267-PNL-21: フォームを離れて再入場すると、未採用の編集中テキストは破棄され、テキストは最後に採用した指定から再生成されてエラーが消える', () => {
    const { panel } = makePanel267()
    typeText(serializeProblem(SEED_SPEC))
    expect(textareaEl().value).toBe(serializeProblem(SEED_SPEC))

    // 採用されていない不正テキストを編集中に残したまま離れる。
    typeText('not a problem')
    expect(errorEl().textContent).toBe('problem text is not valid JSON')
    expect(startButtonEl().disabled).toBe(true)

    panel.setMode('game')
    panel.setMode('problem')
    expect(textareaEl().value).toBe(serializeProblem(SEED_SPEC))
    expect(errorEl().textContent).toBe('')
    // 開始状態は再生成された指定の有効性に一致する (この指定は有効)。
    expect(startButtonEl().disabled).toBe(false)
  })
})

/**
 * タップスルーガードとシード既定値 (Issue #320)。
 *
 * CHALLENGE (問題段) を選んだ直後、人数選択のタップがパネル表示後に
 * 互換マウスイベントとして入力欄へ配送され、自動フォーカスして
 * キーボードが勝手に出る問題への対策を固定する。jsdom では mousedown の
 * 既定フォーカスは再現できないため、観測点は activeElement ではなく
 * 合成イベントの defaultPrevented (bubbles / cancelable 必須) に置く。
 * あわせてシード既定 '1' (開いた直後から開始可能) と、既定が
 * ユーザーの編集を上書きしないことを固定する。
 */
describe('problemPanel DOM タップスルーガードとシード既定 (Issue #320)', () => {
  beforeEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
    setLanguage('ja')
  })

  afterEach(() => {
    localStorage.clear()
    document.body.innerHTML = ''
  })

  const INITIAL_SPEC: ProblemDefinition = {
    version: 1,
    id: 'problem-1',
    cols: 5,
    rows: 10,
    seed: '1',
    goal: { type: 'make777' },
    mode: 'scoreAttack',
    battle: false,
    difficulty: 'easy',
    garbage: false,
  }

  function createPanel320(players?: () => 'single' | 'battle') {
    document.body.innerHTML = ''
    const onStartProblem = vi.fn()
    const handlers: ProblemPanelHandlers = {
      onStartProblem,
      getShareUrl: () => null,
      getSeed: () => null,
      ...(players ? { getProblemPlayers: players } : {}),
    }
    const panel = initProblemPanel(handlers)
    return { panel, onStartProblem }
  }

  function rootEl(): HTMLElement {
    const node = document.querySelector<HTMLElement>('.problem-panel')
    if (!node) throw new Error('問題パネルが生成されていない')
    return node
  }

  function sectionEl(index: 0 | 1): HTMLElement {
    return rootEl().querySelectorAll<HTMLElement>('.problem-panel__section')[
      index
    ]
  }

  function seedInputEl(): HTMLInputElement {
    return sectionEl(0).querySelectorAll<HTMLInputElement>(
      '.problem-panel__input'
    )[0]
  }

  function garbageInputEl(): HTMLInputElement {
    return sectionEl(0).querySelectorAll<HTMLInputElement>(
      '.problem-panel__input'
    )[3]
  }

  function textareaEl(): HTMLTextAreaElement {
    return rootEl().querySelector<HTMLTextAreaElement>(
      '.problem-panel__textarea'
    ) as HTMLTextAreaElement
  }

  function errorEl(): HTMLElement {
    return rootEl().querySelector<HTMLElement>(
      '.problem-panel__error'
    ) as HTMLElement
  }

  function startButtonEl(): HTMLButtonElement {
    const b = Array.from(rootEl().querySelectorAll('button')).find(x =>
      ['はじめる', 'START'].includes(x.textContent ?? '')
    )
    if (!b) throw new Error('開始ボタンが見つからない')
    return b as HTMLButtonElement
  }

  function selectsEl(): HTMLSelectElement[] {
    return Array.from(
      sectionEl(0).querySelectorAll<HTMLSelectElement>('.problem-panel__select')
    )
  }

  /**
   * 合成イベントは bubbles / cancelable が無いとガードを観測できない。
   * click は MouseEvent で配送する: チェックボックスのトグルのような
   * 活性化動作は MouseEvent の click でしか起きず、汎用の Event では
   * 「呑まれなくても変わらない」空虚な観測になるため。
   */
  function fire(target: EventTarget, type: string): Event {
    const event =
      type === 'mousedown' || type === 'click'
        ? new MouseEvent(type, { bubbles: true, cancelable: true })
        : new Event(type, { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  function typeSeed(value: string): void {
    seedInputEl().value = value
    seedInputEl().dispatchEvent(new Event('input'))
  }

  function typeText(text: string): void {
    textareaEl().value = text
    textareaEl().dispatchEvent(new Event('input'))
  }

  function parsedShown(): ProblemDefinition {
    const result = parseProblem(textareaEl().value)
    if (!result.ok) throw new Error(`表示テキストが不正: ${result.error}`)
    return result.value
  }

  function shownJson(): Record<string, unknown> {
    return JSON.parse(textareaEl().value) as Record<string, unknown>
  }

  // --- タップスルーガード ---

  it('P320-PNL-01: 入場直後に pointerdown 無しでシード欄へ来た mousedown は preventDefault される (タップスルーの遮断)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const event = fire(seedInputEl(), 'mousedown')
    expect(event.defaultPrevented).toBe(true)
  })

  it('P320-PNL-02: 入場直後に pointerdown 無しで JSON テキストエリアへ来た mousedown も preventDefault される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const event = fire(textareaEl(), 'mousedown')
    expect(event.defaultPrevented).toBe(true)
  })

  it('P320-PNL-03: ガードは 1 回限りで、2 回目の素の mousedown は preventDefault されない', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  it('P320-PNL-04: パネル内 pointerdown が先行した mousedown は preventDefault されない (本物のタップは通常通りフォーカスできる)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    fire(seedInputEl(), 'pointerdown')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  it('P320-PNL-05: パネル外の pointerdown だけでは解除されず、パネル内 mousedown は依然 preventDefault される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    fire(document.body, 'pointerdown')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-06: パネル外の mousedown では消費されず、その後のパネル内 mousedown が preventDefault される (armed は保持される)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    expect(fire(document.body, 'mousedown').defaultPrevented).toBe(false)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-07: click だけでは妨げられず消費もしない (開始ボタンの click で従来通り開始し、ガードは残って次の mousedown が preventDefault される)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(INITIAL_SPEC)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-08: setMode(game) のみ / setMode(null) のみではガードは張られない', () => {
    const gameOnly = createPanel320()
    gameOnly.panel.setMode('game')
    expect(fire(sectionEl(1), 'mousedown').defaultPrevented).toBe(false)

    const nullOnly = createPanel320()
    nullOnly.panel.setMode(null)
    expect(fire(rootEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  it('P320-PNL-09: problem 表示中の setMode(problem) 再設定では再 arm されない (消費済みのガードは復活しない)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  it('P320-PNL-10: problem → null → problem の再入場ではガードが再び張られる', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    panel.setMode(null)
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-11: problem → game → problem の再入場でもガードが再び張られる', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    panel.setMode('game')
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-12: pointerup / pointermove の先行では解除されない', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    fire(seedInputEl(), 'pointerup')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)

    panel.setMode(null)
    panel.setMode('problem')
    fire(seedInputEl(), 'pointermove')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-13: 入力欄でない要素 (ラベル等) へのパネル内 pointerdown でも解除される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const label = rootEl().querySelector('.problem-panel__label')
    if (!label) throw new Error('ラベルが見つからない')
    fire(label, 'pointerdown')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  it('P320-PNL-14: arm 未消費のまま problem から離れると解除され、game / null 側のパネル内 mousedown は preventDefault されない (disarm-on-exit)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    panel.setMode('game')
    // シード表示側・フォーム側どちらの mousedown も遮られない。
    expect(fire(sectionEl(1), 'mousedown').defaultPrevented).toBe(false)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)

    panel.setMode('problem')
    panel.setMode(null)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
  })

  // --- シード既定 '1' ---

  it('P320-PNL-15: 生成直後 (setMode 前) からシード欄は 1、テキストは seed 1 / id problem-1 の正規化 JSON で、開始が有効', () => {
    createPanel320()
    expect(seedInputEl().value).toBe('1')
    expect(textareaEl().value).toBe(serializeProblem(INITIAL_SPEC))
    expect(startButtonEl().disabled).toBe(false)
  })

  it('P320-PNL-16: battle 入場でも初期 JSON に seed 1 が残り battle:true と両立する', () => {
    const { panel } = createPanel320(() => 'battle')
    panel.setMode('problem')
    const spec = parsedShown()
    expect(spec.seed).toBe('1')
    expect(spec.id).toBe('problem-1')
    expect(spec.battle).toBe(true)
    expect(startButtonEl().disabled).toBe(false)
  })

  it('P320-PNL-17: 初期指定からセッションを 2 回構築すると盤面・配布・お邪魔が完全一致する (既定 spec = seed 1 の接続)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    startButtonEl().click()
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    const spec = onStartProblem.mock.calls[0][0] as ProblemDefinition
    expect(spec.seed).toBe('1')

    const first = buildGameStateFromProblem(spec)
    const second = buildGameStateFromProblem(spec)
    if (!first.ok || !second.ok) {
      throw new Error('初期指定からセッションを構築できない')
    }
    expect(second.value.state.board).toEqual(first.value.state.board)
    expect(second.value.state.nextBlocks).toEqual(first.value.state.nextBlocks)
    const drawPieces = (source: typeof first.value.pieceSource): unknown[] =>
      Array.from({ length: 10 }, () => source())
    expect(drawPieces(second.value.pieceSource)).toEqual(
      drawPieces(first.value.pieceSource)
    )
    const drawGarbage = (rng: typeof first.value.garbageRng): number[] =>
      Array.from({ length: 10 }, () => rng())
    expect(drawGarbage(second.value.garbageRng)).toEqual(
      drawGarbage(first.value.garbageRng)
    )
  })

  it('P320-PNL-18: シードを 42 に書き換えて退場 → 再入場しても 42 のままで、既定 1 へ戻らない', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    typeSeed('42')
    panel.setMode(null)
    panel.setMode('problem')
    expect(seedInputEl().value).toBe('42')
    const spec = parsedShown()
    expect(spec.seed).toBe('42')
    expect(spec.id).toBe('problem-42')
  })

  it('P320-PNL-19: シード無し spec を貼り付けて採用 → 退場 → 再入場してもシード欄は空のままで、既定 1 で上書きされない', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const seedless: ProblemDefinition = {
      version: 1,
      id: 'board-only-1',
      cols: 5,
      rows: 10,
      board: [
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '.....',
        '..7..',
        '11211',
      ],
      goal: { type: 'make777' },
      mode: 'scoreAttack',
      battle: false,
      difficulty: 'easy',
      garbage: false,
    }
    typeText(serializeProblem(seedless))
    expect(seedInputEl().value).toBe('')
    panel.setMode(null)
    panel.setMode('problem')
    expect(seedInputEl().value).toBe('')
    expect('seed' in shownJson()).toBe(false)
  })

  it('P320-PNL-20: 初期状態からシード欄を空にすると JSON に seed キーが無く開始は無効化されエラーが出て、id は problem-1 のまま保持される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    typeSeed('')
    const json = shownJson()
    expect('seed' in json).toBe(false)
    expect(json.id).toBe('problem-1')
    expect(startButtonEl().disabled).toBe(true)
    expect(errorEl().textContent).toBe('problem needs a board or a seed')
  })

  it('P320-PNL-21: シード欄に空白のみ入れた場合は空と同一扱いになる (欄は空へ書き戻され、seed キー無し・開始無効・エラー表示)', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    typeSeed('   ')
    expect(seedInputEl().value).toBe('')
    expect('seed' in shownJson()).toBe(false)
    expect(startButtonEl().disabled).toBe(true)
    expect(errorEl().textContent).toBe('problem needs a board or a seed')
  })

  it('P320-PNL-22: シード 01 は 1 とは別シードとしてそのまま JSON と id (problem-01) に反映される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    typeSeed('01')
    const spec = parsedShown()
    expect(spec.seed).toBe('01')
    expect(spec.id).toBe('problem-01')
    expect(seedInputEl().value).toBe('01')
    expect(startButtonEl().disabled).toBe(false)
  })

  // --- 双方向同期 (#278 / #267) の回帰 ---

  it('P320-PNL-23: 初期 1 から他のフィールドだけ変更しても、seed 1 と id problem-1 が JSON に残る', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    selectsEl()[2].value = 'hard'
    selectsEl()[2].dispatchEvent(new Event('change'))
    const spec = parsedShown()
    expect(spec.difficulty).toBe('hard')
    expect(spec.seed).toBe('1')
    expect(spec.id).toBe('problem-1')
  })

  it('P320-PNL-24: 初期状態で言語を切り替えてもシード欄 1・JSON・開始有効が保持される', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const before = textareaEl().value
    setLanguage('en')
    expect(seedInputEl().value).toBe('1')
    expect(textareaEl().value).toBe(before)
    expect(parsedShown().seed).toBe('1')
    expect(startButtonEl().disabled).toBe(false)
    setLanguage('ja')
    expect(seedInputEl().value).toBe('1')
    expect(textareaEl().value).toBe(before)
    expect(startButtonEl().disabled).toBe(false)
  })

  // --- タップスルーガードの互換 click 拡張 (Issue #320 レビュー S1) ---
  //
  // mousedown の preventDefault は後続の click の配送を止めないため、
  // ガードが mousedown を実際に遮断したときに限り、続く click を
  // 1 回だけ root のキャプチャ相で呑む。stopPropagation の観測は、
  // 対象要素自身の click ハンドラが呼ばれないことで見る。

  it('P320-PNL-25: mousedown を遮断した直後の「はじめる」への click は呑まれて開始しない (互換 click の swallow)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    const click = fire(startButtonEl(), 'click')
    expect(click.defaultPrevented).toBe(true)
    // ボタン自身の click ハンドラへ届いていない = stopPropagation 済み。
    expect(onStartProblem).not.toHaveBeenCalled()
  })

  it('P320-PNL-26: click の swallow は 1 回限りで、呑まれた後の 2 回目の click は通常通り配送されて開始する', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    expect(fire(startButtonEl(), 'click').defaultPrevented).toBe(true)
    expect(onStartProblem).not.toHaveBeenCalled()
    const second = fire(startButtonEl(), 'click')
    expect(second.defaultPrevented).toBe(false)
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(INITIAL_SPEC)
  })

  it('P320-PNL-27: mousedown 遮断の後にパネル内 pointerdown が来ると click は呑まれず通常通り開始する (pointerdown でフラグ解除)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    fire(seedInputEl(), 'pointerdown')
    const click = fire(startButtonEl(), 'click')
    expect(click.defaultPrevented).toBe(false)
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(INITIAL_SPEC)
  })

  it('P320-PNL-28: mousedown 遮断の後にパネル内 keydown が来ると click は呑まれず、keydown はガード本体を解除しない (swallow フラグのみ解除)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    fire(seedInputEl(), 'keydown')
    const click = fire(startButtonEl(), 'click')
    expect(click.defaultPrevented).toBe(false)
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    // ガード本体は最初の mousedown で消費済みのため、張り直した
    // (再入場した) 状態で keydown 単独を与えて本体が解けないことを
    // 見る: keydown の後でも pointerdown 無しの mousedown は依然
    // preventDefault される。
    panel.setMode(null)
    panel.setMode('problem')
    fire(seedInputEl(), 'keydown')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
  })

  it('P320-PNL-29: mousedown 遮断の後に game へ退場すると、パネル内要素への click は呑まれない (退場でフラグ解除)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    panel.setMode('game')
    const click = fire(startButtonEl(), 'click')
    expect(click.defaultPrevented).toBe(false)
    // 呑まれていなければボタン自身のハンドラへ届いて開始する。
    expect(onStartProblem).toHaveBeenCalledTimes(1)
  })

  it('P320-PNL-30: pointerdown 先行の通常の mousedown は遮断されず、続く click も呑まれない (消費が無ければフラグは立たない)', () => {
    const { panel, onStartProblem } = createPanel320()
    panel.setMode('problem')
    fire(seedInputEl(), 'pointerdown')
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(false)
    const click = fire(startButtonEl(), 'click')
    expect(click.defaultPrevented).toBe(false)
    expect(onStartProblem).toHaveBeenCalledTimes(1)
    expect(onStartProblem).toHaveBeenCalledWith(INITIAL_SPEC)
  })

  it('P320-PNL-31: mousedown 遮断後の click の swallow はボタンに限らず、お邪魔チェックボックスへ配送された click もトグルしない', () => {
    const { panel } = createPanel320()
    panel.setMode('problem')
    const garbage = garbageInputEl()
    expect(garbage.checked).toBe(false)
    expect(fire(seedInputEl(), 'mousedown').defaultPrevented).toBe(true)
    const click = fire(garbage, 'click')
    expect(click.defaultPrevented).toBe(true)
    expect(garbage.checked).toBe(false)
    // 対照: 呑むのは 1 回限りで、次の click は通常通りトグルする
    // (合成 click がトグルを起こしうることの確認を兼ねる)。
    const second = fire(garbage, 'click')
    expect(second.defaultPrevented).toBe(false)
    expect(garbage.checked).toBe(true)
  })
})
