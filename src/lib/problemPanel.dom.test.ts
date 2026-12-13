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
 *
 * 設計 (Issue #187 訂正後): 問題開始はメイン段の「問題」行から進む
 * 問題段の 1 入口で、入力方法はフォーム指定と貼り付けの 2 つ。
 * シードだけの指定もフォームの問題開始として賄う。
 *
 * Issue #209 の観点 (game モードの右下配置クラス) は本ファイル後半の
 * P209-DOM-* が担い、モード名とセクション構成は #187 の形
 * ('problem' モード、フォーム / 貼り付け / シード表示の 3 節) へ
 * 追随させてある。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initProblemPanel,
  type ProblemPanel,
  type ProblemPanelHandlers,
} from './problemPanel'

describe('problemPanel 実 DOM (Issue #187)', () => {
  let handlers: ProblemPanelHandlers & {
    onStartProblemForm: ReturnType<typeof vi.fn>
    onStartPaste: ReturnType<typeof vi.fn>
  }
  let panel: ProblemPanel

  beforeEach(() => {
    document.body.innerHTML = ''
    handlers = {
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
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

  /** セクションは生成順に [フォーム, 貼り付け, シード表示]。 */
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

  it('P187-PNL-02: problem ではフォームと貼り付けだけが見え、game ではシード表示だけが見える', () => {
    panel.setMode('problem')
    const [formBox, pasteBox, seedBox] = sections()
    expect(root().hidden).toBe(false)
    expect(formBox.hidden).toBe(false)
    expect(pasteBox.hidden).toBe(false)
    expect(seedBox.hidden).toBe(true)

    panel.setMode('game')
    expect(formBox.hidden).toBe(true)
    expect(pasteBox.hidden).toBe(true)
    expect(seedBox.hidden).toBe(false)
  })

  it('P187-PNL-03: フォームの既定値は URL 開始の既定と同じ (make777 / scoreAttack / easy / お邪魔 off) で、人数は読み取り専用行に既定のシングルが表示され、目標スコア・手数上限の行は隠れている (Issue #223)', () => {
    panel.setMode('problem')
    const { seed, goalScore, goalMoves, garbage, selects } = formControls()
    expect(seed.value).toBe('')
    const [goal, mode, difficulty] = selects
    expect(goal.value).toBe('make777')
    expect(mode.value).toBe('scoreAttack')
    expect(difficulty.value).toBe('easy')
    // 人数は select ではなく読み取り専用の値行 (Issue #223)。
    const playersValue = root().querySelector('.problem-panel__value')
    expect(playersValue?.textContent).toBe('シングル')
    expect(garbage.checked).toBe(false)
    // scoreWithinMoves でない間は数値フィールドの行は出ない。
    expect((goalScore.closest('.problem-panel__field') as HTMLElement).hidden).toBe(true)
    expect((goalMoves.closest('.problem-panel__field') as HTMLElement).hidden).toBe(true)
  })

  it('P187-PNL-04: フォーム + 「問題を開始」で onStartProblemForm が指定一式で 1 回呼ばれ、シード空欄では呼ばれない', () => {
    panel.setMode('problem')
    const { seed, selects } = formControls()
    seed.value = '  my-seed-42  '
    selects[1].value = 'timeAttack'
    selects[2].value = 'hard'
    button('問題を開始').click()
    expect(handlers.onStartProblemForm).toHaveBeenCalledTimes(1)
    // 人数はフォーム値に含まれない (Issue #223: players フェーズの選択が正本)。
    expect(handlers.onStartProblemForm).toHaveBeenCalledWith({
      seed: 'my-seed-42',
      goal: 'make777',
      goalScore: 500,
      goalMoves: 10,
      mode: 'timeAttack',
      difficulty: 'hard',
      garbage: false,
    })

    seed.value = '   '
    button('問題を開始').click()
    expect(handlers.onStartProblemForm).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-05: 目標を scoreWithinMoves にすると目標スコア・手数上限の行が出て、数値が渡る', () => {
    panel.setMode('problem')
    const { seed, goalScore, goalMoves, selects } = formControls()
    selects[0].value = 'scoreWithinMoves'
    selects[0].dispatchEvent(new Event('change'))
    expect((goalScore.closest('.problem-panel__field') as HTMLElement).hidden).toBe(false)
    expect((goalMoves.closest('.problem-panel__field') as HTMLElement).hidden).toBe(false)
    seed.value = 's1'
    goalScore.value = '1200'
    goalMoves.value = '7'
    button('問題を開始').click()
    expect(handlers.onStartProblemForm).toHaveBeenCalledWith(
      expect.objectContaining({
        seed: 's1',
        goal: 'scoreWithinMoves',
        goalScore: 1200,
        goalMoves: 7,
      })
    )
  })

  it('P187-PNL-06: 貼り付け + 「貼り付けで開始」で onStartPaste が trim 済みのテキストで 1 回呼ばれ、空欄では呼ばれない', () => {
    panel.setMode('problem')
    const textarea = root().querySelector(
      '.problem-panel__textarea'
    ) as HTMLTextAreaElement
    const url = 'https://example.test/?problem=1&seed=s1&goal=make777'
    textarea.value = `  ${url}  `
    button('貼り付けで開始').click()
    expect(handlers.onStartPaste).toHaveBeenCalledTimes(1)
    expect(handlers.onStartPaste).toHaveBeenCalledWith(url)

    textarea.value = '   '
    button('貼り付けで開始').click()
    expect(handlers.onStartPaste).toHaveBeenCalledTimes(1)
  })

  it('P187-PNL-09: シードだけ入れて他は既定のまま開始すると、旧シード開始と等価な指定一式 (make777 / scoreAttack / easy / お邪魔 off、人数はフォーム外) が渡る', () => {
    panel.setMode('problem')
    const { seed } = formControls()
    seed.value = 'bare-seed-1'
    button('問題を開始').click()
    expect(handlers.onStartProblemForm).toHaveBeenCalledTimes(1)
    expect(handlers.onStartProblemForm).toHaveBeenCalledWith({
      seed: 'bare-seed-1',
      goal: 'make777',
      goalScore: 500,
      goalMoves: 10,
      mode: 'scoreAttack',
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
    seed.value = 'g1'
    button('問題を開始').click()
    expect(handlers.onStartProblemForm).toHaveBeenCalledTimes(1)
    expect(handlers.onStartProblemForm).toHaveBeenCalledWith(
      expect.objectContaining({
        seed: 'g1',
        goal: 'clearTargets',
        garbage: true,
      })
    )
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
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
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
 * 言語追随 (Issue #203、#187 のフォーム/貼り付け構成へ追随させたもの)。
 *
 * #203 の旧構成 (取り込み + シード開始) の 6 文言のうち、シード開始は
 * #187 で廃止され、取り込みは貼り付けへ置き換わった。ここでは存続 /
 * 後継の 6 文言 (貼り付け placeholder / 貼り付けボタン / シード
 * placeholder / フォーム開始ボタン / コピー 2 件) が辞書から引かれ、
 * 言語変更で同じノードのまま切り替わることを固定する。
 */
import { setLanguage } from './language'
import { t } from './i18n'
const SHARE_URL = 'https://example.invalid/?seed=abc123'

function makeHandlers(
  overrides: Partial<ProblemPanelHandlers> = {}
): ProblemPanelHandlers {
  return {
    onStartProblemForm: vi.fn(),
    onStartPaste: vi.fn(),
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
    const [formBox, pasteBox, seedBox] = sections()
    expect(seedBox.hidden).toBe(false)
    expect(formBox.hidden).toBe(true)
    expect(pasteBox.hidden).toBe(true)
    expect(seedLabel().textContent).toBe('SEED: abc123')
  })

  it('P209-DOM-02: problem モードでは右下クラスが無く、フォーム節と貼り付け節だけが見える', () => {
    const panel = initProblemPanel(makeHandlers())
    panel.setMode('problem')
    const node = root()
    expect(node.classList.contains('problem-panel--game')).toBe(false)
    expect(node.hidden).toBe(false)
    const [formBox, pasteBox, seedBox] = sections()
    expect(formBox.hidden).toBe(false)
    expect(pasteBox.hidden).toBe(false)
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
    expect(node.classList.contains('problem-panel--view-landscape')).toBe(
      false
    )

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
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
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
    // DOM 順: 問題を開始 (フォーム) / 貼り付けで開始 / シードをコピー /
    // リンクをコピー。
    const buttons = document.querySelectorAll<HTMLButtonElement>(
      '.problem-panel__button'
    )
    if (!textarea || !input || buttons.length !== 4) {
      throw new Error('問題パネルのノードが揃っていない')
    }
    return {
      textarea,
      input,
      formStartButton: buttons[0],
      pasteButton: buttons[1],
      copySeedButton: buttons[2],
      copyLinkButton: buttons[3],
    }
  }

  /** 6 つの表示文言を [貼り付け placeholder, 貼り付け, シード placeholder, フォーム開始, copy-seed, copy-link] で返す。 */
  function panelTexts(): (string | null)[] {
    const n = nodes()
    return [
      n.textarea.placeholder,
      n.pasteButton.textContent,
      n.input.placeholder,
      n.formStartButton.textContent,
      n.copySeedButton.textContent,
      n.copyLinkButton.textContent,
    ]
  }

  const JA_TEXTS = [
    '問題URL または 問題JSON を貼り付け',
    '貼り付けで開始',
    'シード',
    '問題を開始',
    'シードをコピー',
    'リンクをコピー',
  ]
  const EN_TEXTS = [
    'Paste a problem URL or problem JSON',
    'Start from paste',
    'Seed',
    'Start problem',
    'Copy seed',
    'Copy link',
  ]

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
    expect(nodes().pasteButton).toBe(before.pasteButton)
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

  it('P223-PNL-15: getProblemPlayers が versus を返す状態で setMode(problem) すると人数行は「バトル」表示になる', () => {
    const panel = initProblemPanel(
      makeHandlers({ getProblemPlayers: () => 'versus' })
    )
    panel.setMode('problem')
    expect(playersValueText()).toBe('バトル')
  })

  it('P223-PNL-16: getProblemPlayers 未設定の panel は setMode(problem) で人数行が「シングル」表示になり例外を出さない', () => {
    const panel = initProblemPanel(makeHandlers())
    expect(() => panel.setMode('problem')).not.toThrow()
    expect(playersValueText()).toBe('シングル')
  })

  it('P223-PNL-15b: 人数行は表示時点の選択を反映する (single で出した後に versus へ変わって refresh すると「バトル」になる)', () => {
    let players: 'single' | 'versus' = 'single'
    const panel = initProblemPanel(
      makeHandlers({ getProblemPlayers: () => players })
    )
    panel.setMode('problem')
    expect(playersValueText()).toBe('シングル')
    players = 'versus'
    panel.refresh()
    expect(playersValueText()).toBe('バトル')
  })
})
