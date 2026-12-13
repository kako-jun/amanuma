/**
 * 問題パネル (Issue #169) の no-DOM テスト。
 *
 * `src/lib/` は Node 環境で実行される (vitest.config.ts の environmentMatchGlobs:
 * scenes / input / audio 以外は node)。DOM が無い環境では initProblemPanel は
 * no-op パネルを返す契約であり、ここではその契約だけを固定する
 * (jsdom でのパネル表示テストは行わない)。
 */
import { readFileSync } from 'node:fs'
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


  it('P209-LIB-01 [S]: apply() は game モードのときだけ problem-panel--game クラスを付ける行をちょうど 1 つ持つ', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    const toggleLines = panelSource
      .split('\n')
      .map(line => line.trim())
      .filter(
        line =>
          line ===
          "root.classList.toggle('problem-panel--game', mode === 'game')"
      )
    expect(toggleLines).toHaveLength(1)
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
    // フォーム / 貼り付けセクション (formBox / pasteBox) には入らない。
    expect(panelSource).toContain(
      'seedBox.append(\n    seedLabel,\n    goalLabel,\n    verificationLabel,'
    )
    expect(panelSource).toContain(
      'pasteBox.append(pasteArea, pasteStartButton)'
    )
    expect(panelSource).not.toContain('formBox.append(\n    seedLabel')
  })

  it('P200-LIB-02 [PRES]: getGoalLabel を含むハンドラでも no-DOM 環境では no-op パネルを返す', () => {
    const panel = initProblemPanel({
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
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

describe('problemPanel 配置の静的ガード (Issue #209)', () => {
  // visit-counter.test.ts の T112 と同じ流儀: リポジトリルート
  // (npm test の実行ディレクトリ) から相対で CSS を読む。
  const css = readFileSync('src/index.css', 'utf8')

  function cssBlock(selector: string): string {
    const start = css.indexOf(`${selector} {`)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    return css.slice(open, close + 1)
  }

  it('P209-CSS-01 [S]: .problem-panel--game は左上アンカーを外して右下に固定し、内容を右寄せにする', () => {
    const block = cssBlock('.problem-panel--game')
    expect(block).toContain('left: auto')
    expect(block).toContain('top: auto')
    expect(block).toContain('right: 12px')
    expect(block).toContain('bottom: 12px')
    expect(block).toContain('align-items: flex-end')
    expect(block).toContain('text-align: right')
  })

  it('P209-CSS-01b [S]: .problem-panel--game は幅 100px に抑え、ボタンとシード表示がはみ出さない', () => {
    expect(cssBlock('.problem-panel--game')).toContain(
      'max-width: min(100px, 24vw)'
    )
    const button = cssBlock('.problem-panel--game .problem-panel__button')
    expect(button).toContain('font-size: 12px')
    expect(button).toContain('padding: 4px 6px')
    expect(button).toContain('white-space: nowrap')
    expect(button).toContain('max-width: 100%')
    expect(button).toContain('overflow: hidden')
    expect(button).toContain('text-overflow: ellipsis')
    const seed = cssBlock('.problem-panel--game .problem-panel__seed')
    expect(seed).toContain('max-width: 100%')
    expect(seed).toContain('white-space: nowrap')
    expect(seed).toContain('overflow: hidden')
    expect(seed).toContain('text-overflow: ellipsis')
  })

  it('P224-CSS-02 [S]: ベースの .problem-panel は Issue #224 で右下固定 (problem モード) になり、左上アンカーを持たない', () => {
    const block = cssBlock('.problem-panel')
    expect(block).toContain('position: fixed')
    expect(block).toContain('right: 12px')
    expect(block).toContain('bottom: 40px')
    expect(block).toContain('left: auto')
    expect(block).toContain('top: auto')
    expect(block).not.toContain('left: 12px')
    expect(block).not.toContain('top: 12px')
  })

  it('P209-CSS-03 [S]: --game ルールはベースの後に定義され、左上値を再指定せず display も触らない。配下セクションも右寄せになる', () => {
    const block = cssBlock('.problem-panel--game')
    // (a) 左上の値は auto で打ち消すだけで、12px を再指定しない。
    expect(block).not.toContain('left: 12px')
    expect(block).not.toContain('top: 12px')
    // (b) カスケードでベースを上書きできるよう、ベースより後に出てくる。
    expect(css.indexOf('.problem-panel--game {')).toBeGreaterThan(
      css.indexOf('.problem-panel {')
    )
    // (c) セクション内の要素も右端に揃う。
    expect(
      cssBlock('.problem-panel--game .problem-panel__section')
    ).toContain('align-items: flex-end')
    // (d) 表示/非表示は hidden 属性側の仕組みに任せ、ここでは触らない。
    expect(block).not.toContain('display:')
  })

  it('P209-CSS-04 [S]: .problem-panel[hidden] ルールが display: none で hidden 属性を効かせる', () => {
    const start = css.indexOf('.problem-panel[hidden]')
    expect(
      start,
      'selector not found: .problem-panel[hidden]'
    ).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    expect(open).toBeGreaterThan(start)
    expect(close).toBeGreaterThan(open)
    // セレクタ群にはセクション側の [hidden] も含まれる。
    expect(css.slice(start, open)).toContain('.problem-panel__section[hidden]')
    expect(css.slice(open, close + 1)).toContain('display: none')
  })
})

describe('problemPanel のボタン CSS (Issue #198)', () => {
  const css = readFileSync('src/index.css', 'utf8')

  function cssBlock(selector: string): string {
    const start = css.indexOf(`${selector} {`)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    return css.slice(open, close + 1).replace(/\s+/g, ' ')
  }

  it('P198-LIB-01 [S]: .problem-panel__button は枠なしの共有クリック可能スタイル (太ゴシック・白・シアングロー)', () => {
    const block = cssBlock('.problem-panel__button')
    expect(block).toContain('background: transparent')
    expect(block).toContain('border: none')
    expect(block).toContain('color: #fff')
    expect(block).toContain('font-weight: 700')
    expect(block).toContain('text-shadow: 0 0 1.53px rgba(165, 232, 250, 0.6)')
    expect(block).toContain('cursor: pointer')
    expect(block).toContain("'Noto Sans CJK JP'")
    expect(block).not.toContain('Inter')
    expect(block).not.toContain('124, 58, 237')
    expect(block).not.toContain('border-radius')
  })

  it('P198-LIB-02 [S]: .problem-panel__button:hover はキャンバス版と同じ単一シャドウでグローが強まる', () => {
    const block = cssBlock('.problem-panel__button:hover')
    expect(block).toContain('text-shadow: 0 0 3.06px rgba(165, 232, 250, 0.95)')
    expect(block).not.toContain('14px')
  })

  it('P198-LIB-03 [S]: .problem-panel 自体は統一対象外で Inter のまま (クリック可能でない表示は変えない)', () => {
    const block = cssBlock('.problem-panel')
    expect(block).toContain('Inter')
    expect(block).not.toContain('Noto Sans CJK JP')
  })
})

describe('problemPanel の no-DOM 契約 (Issue #223)', () => {
  it('P223-LIB-33: DOM の無い環境では getProblemPlayers を含むハンドラでも全メソッド (setMode 全値 / refresh) が no-op で例外を出さない', () => {
    const panel = initProblemPanel({
      onStartProblemForm: vi.fn(),
      onStartPaste: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getProblemPlayers: () => 'versus',
    })
    expect(() => {
      panel.setMode('problem')
      panel.setMode('game')
      panel.setMode(null)
      panel.refresh()
    }).not.toThrow()
  })

  it('P223-LIB-09 [S]: フォーム型 ProblemFormValues に players キーは無く、開始値オブジェクトにも混ざらない (フォーム型からの人数除去の波及防止)', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    const typeStart = panelSource.indexOf('export interface ProblemFormValues')
    expect(typeStart).toBeGreaterThanOrEqual(0)
    const typeEnd = panelSource.indexOf('}', typeStart)
    const typeBody = panelSource.slice(typeStart, typeEnd)
    expect(typeBody).not.toContain('players')
    // 既定値オブジェクトにも players は無い。
    const defaultsStart = panelSource.indexOf('PROBLEM_FORM_DEFAULTS')
    const defaultsEnd = panelSource.indexOf('}', defaultsStart)
    expect(panelSource.slice(defaultsStart, defaultsEnd)).not.toContain(
      'players'
    )
    // フォーム開始時に組み立てる値オブジェクトにも players は無い。
    expect(panelSource).not.toContain('players: playersSelect')
    expect(panelSource).not.toContain('playersSelect')
  })
})
