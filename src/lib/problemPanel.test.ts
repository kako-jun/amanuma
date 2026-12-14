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
import {
  CLICKABLE_GLOW_ALPHA,
  CLICKABLE_GLOW_BLUR_RATIO,
  CLICKABLE_HOVER_GLOW_ALPHA,
  OPERABLE_FONT_SIZE_PX,
} from '../scenes/clickableStyle'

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
      onStartProblem: vi.fn(),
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

  it('P203-LIB-03 [S]: 表示文言は辞書の panel* キー 5 件から引き、言語変更の再適用ブロックを持つ (Issue #203、#267 の単一エディタ構成へ追随)', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    for (const call of [
      "t('panelStartButton')",
      "t('panelJsonPlaceholder')",
      "t('panelSeedPlaceholder')",
      "t('panelCopySeed')",
      "t('panelCopyLink')",
    ]) {
      expect(panelSource).toContain(call)
    }
    // 旧構成 (貼り付け / 取り込み) のキーは引かない。
    for (const gone of [
      "t('panelPasteButton')",
      "t('panelImportButton')",
      "t('panelPastePlaceholder')",
    ]) {
      expect(panelSource).not.toContain(gone)
    }
    // パネルはページの寿命の間生き続けるため、言語変更を購読して
    // その場で文言を差し替えるブロックがある。再適用では開始ボタンと
    // JSON テキストエリアの placeholder が新しいキーの文言へ差し替わる。
    expect(panelSource).toContain('onLanguageChange(() => {')
    const langStart = panelSource.indexOf('onLanguageChange(() => {')
    const langBlock = panelSource.slice(
      langStart,
      panelSource.indexOf('})', langStart)
    )
    expect(langBlock).toContain(
      "startButton.textContent = t('panelStartButton')"
    )
    expect(langBlock).toContain(
      "jsonArea.placeholder = t('panelJsonPlaceholder')"
    )
  })

  it('P169-LIB-01: DOM の無い環境では setMode / refresh が throw しない no-op パネルを返す', () => {
    expect(typeof document).toBe('undefined')
    const panel = initProblemPanel({
      onStartProblem: vi.fn(),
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
    // 問題開始エディタのセクション (formBox) には入らない。
    expect(panelSource).toContain(
      'seedBox.append(\n    seedLabel,\n    goalLabel,\n    verificationLabel,'
    )
    expect(panelSource).not.toContain('formBox.append(\n    seedLabel')
    // formBox へ入るのはエディタの構成要素 (JSON テキストエリア /
    // エラー行 / 開始ボタン) で、目標ラベルは含まれない。
    const formStart = panelSource.indexOf('formBox.append(')
    expect(formStart).toBeGreaterThanOrEqual(0)
    const formBlock = panelSource.slice(
      formStart,
      panelSource.indexOf('\n  )', formStart)
    )
    expect(formBlock).toContain('jsonArea')
    expect(formBlock).toContain('errorLine')
    expect(formBlock).toContain('startButton')
    expect(formBlock).not.toContain('goalLabel')
  })

  it('P200-LIB-02 [PRES]: getGoalLabel を含むハンドラでも no-DOM 環境では no-op パネルを返す', () => {
    const panel = initProblemPanel({
      onStartProblem: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getGoalLabel: () => '目標：777を作る',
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

  it('P209-CSS-01b [S]: .problem-panel--game は Issue #228 で幅キャップと切り捨てを撤去し (ボタンは 50px のまま縮小しない)、シード表示の ellipsis だけを残す', () => {
    // パネル自体: キャップは撤去され max-width: none。
    const game = cssBlock('.problem-panel--game')
    expect(game).toContain('max-width: none')
    // コメント (撤去の経緯説明) を除いた実ルール内に旧キャップは無い。
    const rulesOnly = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rulesOnly).not.toContain('min(100px, 24vw)')
    // ボタン: font-size の上書き (縮小) も切り捨ても無い。
    const button = cssBlock('.problem-panel--game .problem-panel__button')
    expect(button).toContain('padding: 4px 6px')
    expect(button).toContain('white-space: nowrap')
    expect(button).not.toContain('font-size')
    expect(button).not.toContain('max-width')
    expect(button).not.toContain('overflow')
    expect(button).not.toContain('text-overflow')
    // シードは読み取り専用の表示であり、ellipsis の 3 点セットは残る。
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
    expect(cssBlock('.problem-panel--game .problem-panel__section')).toContain(
      'align-items: flex-end'
    )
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

  it('P198-LIB-01 [S]: .problem-panel__button は枠なしの共有クリック可能スタイル (太ゴシック・白・シアングロー) で、サイズとグローは OPERABLE_FONT_SIZE_PX と同じ式で決まる', () => {
    const block = cssBlock('.problem-panel__button')
    expect(block).toContain('background: transparent')
    expect(block).toContain('border: none')
    expect(block).toContain('color: #fff')
    expect(block).toContain('font-weight: 700')
    expect(block).toContain('text-shadow: 0 0 5.47px rgba(165, 232, 250, 0.6)')
    expect(block).toContain('cursor: pointer')
    expect(block).toContain("'Noto Sans CJK JP'")
    expect(block).not.toContain('Inter')
    expect(block).not.toContain('124, 58, 237')
    expect(block).not.toContain('border-radius')
    // パースして数値で固定する (N7): font-size はキャンバス側の
    // OPERABLE_FONT_SIZE_PX と一致し、グロー blur は
    // fontSize × CLICKABLE_GLOW_BLUR_RATIO (14/128) の 2 桁丸め。
    const fontSize = Number(/font-size: ([\d.]+)px/.exec(block)?.[1])
    expect(fontSize).toBe(OPERABLE_FONT_SIZE_PX)
    const blur = Number(
      /text-shadow: 0 0 ([\d.]+)px rgba\(165, 232, 250, ([\d.]+)\)/.exec(
        block
      )?.[1]
    )
    const alpha = Number(
      /text-shadow: 0 0 [\d.]+px rgba\(165, 232, 250, ([\d.]+)\)/.exec(
        block
      )?.[1]
    )
    expect(blur).toBe(
      Math.round(fontSize * CLICKABLE_GLOW_BLUR_RATIO * 100) / 100
    )
    expect(alpha).toBe(CLICKABLE_GLOW_ALPHA)
    // フォーム全体の最大幅は 50px ボタンが 1 行に収まる 420px。
    expect(cssBlock('.problem-panel')).toContain('max-width: 420px')
  })

  it('P198-LIB-02 [S]: .problem-panel__button:hover はキャンバス版と同じ単一シャドウでグローが強まる', () => {
    const block = cssBlock('.problem-panel__button:hover')
    expect(block).toContain(
      'text-shadow: 0 0 10.94px rgba(165, 232, 250, 0.95)'
    )
    expect(block).not.toContain('14px')
    // hover blur は通常時の 2 倍 (キャンバス版の
    // CLICKABLE_HOVER_GLOW_BLUR_RATIO と同じ関係)、alpha は hover 値。
    const blur = Number(
      /text-shadow: 0 0 ([\d.]+)px rgba\(165, 232, 250, ([\d.]+)\)/.exec(
        block
      )?.[1]
    )
    const alpha = Number(
      /text-shadow: 0 0 [\d.]+px rgba\(165, 232, 250, ([\d.]+)\)/.exec(
        block
      )?.[1]
    )
    expect(blur).toBe(
      Math.round(OPERABLE_FONT_SIZE_PX * CLICKABLE_GLOW_BLUR_RATIO * 2 * 100) /
        100
    )
    expect(alpha).toBe(CLICKABLE_HOVER_GLOW_ALPHA)
  })

  it('P198-LIB-03 [S]: .problem-panel 自体は統一対象外で Inter のまま (クリック可能でない表示は変えない)', () => {
    const block = cssBlock('.problem-panel')
    expect(block).toContain('Inter')
    expect(block).not.toContain('Noto Sans CJK JP')
  })

  it('M272-CSS-01 [S]: フォームモードのボタンは align-self: flex-end でセクション右端に寄る (Issue #272: 既定 stretch + 中央揃えでインク右端がパネル右端から引っ込んでいた)', () => {
    const block = cssBlock('.problem-panel__button')
    // 独立検証での強化: セミコロン付きの宣言そのものを要求する。
    // セミコロン無しではブロック内の説明コメント中の
    // 「align-self: flex-end で…」という文言にも一致してしまい、
    // 宣言を削除しても落ちないピンになっていた。
    expect(block).toContain('align-self: flex-end;')
  })
})

describe('problemPanel の no-DOM 契約 (Issue #223)', () => {
  it('P223-LIB-33: DOM の無い環境では getProblemPlayers を含むハンドラでも全メソッド (setMode 全値 / refresh) が no-op で例外を出さない', () => {
    const panel = initProblemPanel({
      onStartProblem: vi.fn(),
      getShareUrl: () => null,
      getSeed: () => null,
      getProblemPlayers: () => 'battle',
    })
    expect(() => {
      panel.setMode('problem')
      panel.setMode('game')
      panel.setMode(null)
      panel.refresh()
    }).not.toThrow()
  })

  it('P223-LIB-09 [S]: 旧フォーム型 ProblemFormValues / 旧開始ハンドラ onStartProblemForm / playersSelect はパネルに残っておらず、PROBLEM_FORM_DEFAULTS にも players キーは無い (Issue #267 で型自体を廃止した不在ピン)', () => {
    const panelSource = modules['./problemPanel.ts']
    expect(panelSource).toBeDefined()
    expect(panelSource).not.toContain('ProblemFormValues')
    expect(panelSource).not.toContain('onStartProblemForm')
    expect(panelSource).not.toContain('playersSelect')
    // 既定値オブジェクトにも players は無い (人数はフォームの値では
    // ない、Issue #223)。
    const defaultsStart = panelSource.indexOf('PROBLEM_FORM_DEFAULTS')
    const defaultsEnd = panelSource.indexOf('}', defaultsStart)
    expect(panelSource.slice(defaultsStart, defaultsEnd)).not.toContain(
      'players'
    )
  })
})

describe('problemPanel のゲームモード例外 CSS (Issue #252)', () => {
  const css = readFileSync('src/index.css', 'utf8')

  /** 指定テキスト範囲内でセレクタのルールブロックを取り出す。 */
  function cssBlockIn(scope: string, selector: string): string {
    const start = scope.indexOf(selector)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = scope.indexOf('{', start)
    const close = scope.indexOf('}', open)
    return scope.slice(open, close + 1).replace(/\s+/g, ' ')
  }

  /**
   * 向き別ルールの範囲を取り出す (Issue #252 レビュー S1)。
   * 向きは @media ではなくゲームのレイアウトモードから JS が付けた
   * `.problem-panel--view-*` クラスで決まるため、そのクラスの最初の
   * 出現から、もう一方の向きのクラスの出現 (無ければ末尾) までを
   * その向きのスコープとする。
   */
  function mediaBlock(orientation: 'landscape' | 'portrait'): string {
    // コメント内のクラス名言及に引っかからないよう、ルール形の
    // セレクタ接頭辞で探す。空白は潰して改行またぎのセレクタも
    // 1 行形で照合できるようにする。
    const marker = `.problem-panel--game.problem-panel--view-${orientation}`
    const start = css.indexOf(marker)
    expect(start, `view scope not found: ${marker}`).toBeGreaterThanOrEqual(0)
    const other = orientation === 'landscape' ? 'portrait' : 'landscape'
    const next = css.indexOf(
      `.problem-panel--game.problem-panel--view-${other}`,
      start + 1
    )
    return css
      .slice(start, next === -1 ? css.length : next)
      .replace(/\s+/g, ' ')
  }

  function fontSizeOf(block: string): number {
    return Number(/font-size: ([\d.]+)px/.exec(block)?.[1])
  }

  function shadowOf(block: string): { blur: number; alpha: number } {
    const m =
      /text-shadow: 0 0 ([\d.]+)px rgba\(165, 232, 250, ([\d.]+)\)/.exec(block)
    return { blur: Number(m?.[1]), alpha: Number(m?.[2]) }
  }

  it('P252-CSS-01 [S]: landscape の向き別ルールではゲームモードのボタンだけが 35px になり、グロー blur は 35 × 14/128 の 2 桁丸め (3.83 / hover 7.66)', () => {
    const media = mediaBlock('landscape')
    const button = cssBlockIn(
      media,
      '.problem-panel--game.problem-panel--view-landscape .problem-panel__button {'
    )
    expect(fontSizeOf(button)).toBe(35)
    expect(fontSizeOf(button)).not.toBe(OPERABLE_FONT_SIZE_PX)
    const base = shadowOf(button)
    expect(base.blur).toBe(
      Math.round(35 * CLICKABLE_GLOW_BLUR_RATIO * 100) / 100
    )
    expect(base.blur).toBe(3.83)
    expect(base.alpha).toBe(CLICKABLE_GLOW_ALPHA)

    const hover = cssBlockIn(
      media,
      '.problem-panel--game.problem-panel--view-landscape .problem-panel__button:hover {'
    )
    expect(hover).not.toContain('font-size')
    const hov = shadowOf(hover)
    expect(hov.blur).toBe(
      Math.round(35 * CLICKABLE_GLOW_BLUR_RATIO * 2 * 100) / 100
    )
    expect(hov.blur).toBe(7.66)
    expect(hov.alpha).toBe(0.95)
    // シード / 目標行は landscape では変えない (ルール自体が無い)。
    expect(media).not.toContain('.problem-panel__seed')
    expect(media).not.toContain('.problem-panel__goal')
  })

  it('P252-CSS-02 [S]: portrait の向き別ルールではゲームモードのボタンが 12px (blur 1.31 / hover 2.63)、シード / 目標行が 11px になる', () => {
    const media = mediaBlock('portrait')
    const button = cssBlockIn(
      media,
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__button {'
    )
    expect(fontSizeOf(button)).toBe(12)
    const base = shadowOf(button)
    expect(base.blur).toBe(
      Math.round(12 * CLICKABLE_GLOW_BLUR_RATIO * 100) / 100
    )
    expect(base.blur).toBe(1.31)
    expect(base.alpha).toBe(CLICKABLE_GLOW_ALPHA)

    const hover = cssBlockIn(
      media,
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__button:hover {'
    )
    const hov = shadowOf(hover)
    expect(hov.blur).toBe(
      Math.round(12 * CLICKABLE_GLOW_BLUR_RATIO * 2 * 100) / 100
    )
    expect(hov.blur).toBe(2.63)
    expect(hov.alpha).toBe(0.95)

    // シード / 目標行は portrait のゲームモードだけ 11px へ縮める
    // (結合セレクタで両クラスに同じルールがかかる)。
    const seedStart = media.indexOf(
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__seed'
    )
    expect(seedStart).toBeGreaterThanOrEqual(0)
    const seedOpen = media.indexOf('{', seedStart)
    expect(media.slice(seedStart, seedOpen)).toContain(
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__goal'
    )
    const seedBlock = media
      .slice(seedOpen, media.indexOf('}', seedOpen) + 1)
      .replace(/\s+/g, ' ')
    expect(fontSizeOf(seedBlock)).toBe(11)
    expect(shadowOf(seedBlock).blur).toBe(1.2)

    // レビュー M1: portrait ではパネル全体に 96px の幅キャップが付き、
    // 目標行は ellipsis ではなく折り返しで全文が読める。
    const panelBlock = cssBlockIn(
      media,
      '.problem-panel--game.problem-panel--view-portrait {'
    )
    expect(panelBlock).toContain('max-width: 96px')
    // 目標行の単独ルール (折り返し) は結合セレクタ側にも同じ文字列が
    // 現れるため、最後の出現箇所のブロックを取る。
    const goalSelector =
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__goal {'
    const goalStart = media.lastIndexOf(goalSelector)
    expect(goalStart).toBeGreaterThanOrEqual(0)
    const goalOpen = media.indexOf('{', goalStart)
    const goalBlock = media
      .slice(goalOpen, media.indexOf('}', goalOpen) + 1)
      .replace(/\s+/g, ' ')
    expect(goalBlock).toContain('max-width: 100%')
    expect(goalBlock).toContain('white-space: normal')
    expect(goalBlock).toContain('overflow-wrap: anywhere')
    expect(goalBlock).not.toContain('text-overflow')
    // シード行の ellipsis は従来通り (ベースの --game ルール側)。
    const seedBase = cssBlockIn(
      css,
      '.problem-panel--game .problem-panel__seed {'
    )
    expect(seedBase).toContain('text-overflow: ellipsis')
    // ただし portrait では % 指定が確定幅にならないため、絶対値
    // 96px のキャップで ellipsis を実際に効かせる (レビュー M1)。
    const seedCapStart = media.lastIndexOf(
      '.problem-panel--game.problem-panel--view-portrait .problem-panel__seed {'
    )
    expect(seedCapStart).toBeGreaterThanOrEqual(0)
    const seedCapOpen = media.indexOf('{', seedCapStart)
    const seedCapBlock = media
      .slice(seedCapOpen, media.indexOf('}', seedCapOpen) + 1)
      .replace(/\s+/g, ' ')
    expect(seedCapBlock).toContain('max-width: 96px')
  })

  it('P252-CSS-03 [S]: ベースの .problem-panel__button は 50px のまま (フォームモードは例外の影響を受けない) で、向き別ルールの縮小は --game + --view-* スコープだけにかかる', () => {
    // フォームモード ('problem') が使うベースルールは不変。
    const baseStart = css.indexOf('.problem-panel__button {')
    expect(baseStart).toBeGreaterThanOrEqual(0)
    const baseOpen = css.indexOf('{', baseStart)
    const baseBlock = css
      .slice(baseOpen, css.indexOf('}', baseOpen) + 1)
      .replace(/\s+/g, ' ')
    expect(fontSizeOf(baseBlock)).toBe(OPERABLE_FONT_SIZE_PX)
    expect(fontSizeOf(baseBlock)).toBe(50)
    expect(shadowOf(baseBlock).blur).toBe(5.47)
    // レビュー S1: 向きは @media (orientation) では決めない
    // (コメントを除いた CSS 本体に orientation メディアが無い)。
    const cssBody = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(cssBody).not.toContain('@media')
    // 向き別スコープ内の font-size は全て --game + --view-* セレクタの
    // ルール内にだけ現れる (ベースセレクタ単体の上書きは無い)。
    for (const orientation of ['landscape', 'portrait'] as const) {
      const media = mediaBlock(orientation)
      expect(media).not.toMatch(/(^|\n)\s*\.problem-panel__button\s*\{/)
      expect(media).not.toMatch(/(^|\n)\s*\.problem-panel__seed/)
      expect(media).not.toMatch(/(^|\n)\s*\.problem-panel__goal/)
    }
    // 向き別でない --game ボタンルールには font-size 自体が無い
    // (縮小は向き別ルール側だけが担う)。
    const gameStart = css.indexOf(
      '.problem-panel--game .problem-panel__button {'
    )
    const gameOpen = css.indexOf('{', gameStart)
    const gameBlock = css.slice(gameOpen, css.indexOf('}', gameOpen) + 1)
    expect(gameBlock).not.toContain('font-size')
  })

  it('P252-CSS-04 [S]: 向きはゲームのレイアウトモードから JS で同期される (レビュー S1: パネルがクラスを付け、main の refreshLayout が layoutMode を渡す)', () => {
    const panelSource = readFileSync('src/lib/problemPanel.ts', 'utf8')
    expect(panelSource).toContain('setViewOrientation')
    expect(panelSource).toContain("'problem-panel--view-portrait'")
    expect(panelSource).toContain("'problem-panel--view-landscape'")
    const mainSource = readFileSync('src/main.ts', 'utf8')
    // refreshLayout 内で layoutMode をそのままパネルへ渡す
    // (シーン遷移・リサイズの共通経路にフックされていること)。
    const refreshStart = mainSource.indexOf('function refreshLayout(): void')
    expect(refreshStart).toBeGreaterThanOrEqual(0)
    const refreshEnd = mainSource.indexOf(
      'function layoutResultOverlay',
      refreshStart
    )
    const refreshBody = mainSource.slice(refreshStart, refreshEnd)
    expect(refreshBody).toContain(
      'problemPanel?.setViewOrientation(layoutMode)'
    )
  })
})

describe('problemPanel 単一エディタ化の残骸ガード (Issue #267)', () => {
  const srcModules = import.meta.glob<string>('../**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  })
  /** テストファイルを除いた src/ 配下の全ソース。 */
  const srcSources = Object.fromEntries(
    Object.entries(srcModules).filter(([path]) => !path.includes('.test.'))
  )

  /** コメントを除去し文字列リテラルは保持する (main.test.ts の codeOnly と同じ流儀)。 */
  function codeOnly(source: string): string {
    let out = ''
    let i = 0
    let quote: string | null = null
    while (i < source.length) {
      const c = source[i]
      if (quote !== null) {
        out += c
        if (c === '\\') {
          out += source[i + 1] ?? ''
          i += 2
          continue
        }
        if (c === quote) quote = null
        i++
        continue
      }
      if (c === "'" || c === '"' || c === '`') {
        quote = c
        out += c
        i++
        continue
      }
      if (c === '/' && source[i + 1] === '/') {
        while (i < source.length && source[i] !== '\n') i++
        continue
      }
      if (c === '/' && source[i + 1] === '*') {
        i += 2
        while (
          i < source.length &&
          !(source[i] === '*' && source[i + 1] === '/')
        )
          i++
        i += 2
        continue
      }
      out += c
      i++
    }
    return out
  }

  it('P267-SRC-01 [S]: 旧開始経路の識別子・旧辞書キーは非テスト src 全体 (コメント除去後) のどこにも残っておらず、ProblemPanelHandlers の開始ハンドラは onStartProblem 1 つだけ。main.ts には startProblemFromPaste がコメント含め皆無', () => {
    // スキャンが空転していないこと。
    expect(Object.keys(srcSources).length).toBeGreaterThan(10)
    expect(srcSources['../main.ts']).toBeDefined()
    expect(srcSources['./problemPanel.ts']).toBeDefined()
    const banned = [
      'onStartPaste',
      'onStartProblemForm',
      'ProblemFormValues',
      'panelPasteButton',
      'panelImportButton',
      'panelPastePlaceholder',
    ] as const
    const offenders: string[] = []
    for (const [path, source] of Object.entries(srcSources)) {
      const code = codeOnly(source)
      for (const word of banned) {
        if (code.includes(word)) offenders.push(`${path}:${word}`)
      }
    }
    expect(offenders).toEqual([])
    // ハンドラ型が宣言する開始ハンドラは onStartProblem ちょうど 1 つ。
    const panelSource = srcSources['./problemPanel.ts']
    const typeStart = panelSource.indexOf(
      'export interface ProblemPanelHandlers'
    )
    expect(typeStart).toBeGreaterThanOrEqual(0)
    const typeEnd = panelSource.indexOf('\n}', typeStart)
    const typeBody = panelSource.slice(typeStart, typeEnd)
    expect(typeBody.match(/onStart\w+/g)).toEqual(['onStartProblem'])
    // main.ts はコメント含め完全にクリーン (厳密な RAW 不在ピン)。
    expect(srcSources['../main.ts']).not.toContain('startProblemFromPaste')
  })
})

describe('problemPanel のスクロールと無効ボタン CSS (Issue #267)', () => {
  const css = readFileSync('src/index.css', 'utf8')

  function cssBlock(selector: string): string {
    const start = css.indexOf(`${selector} {`)
    expect(start, `selector not found: ${selector}`).toBeGreaterThanOrEqual(0)
    const open = css.indexOf('{', start)
    const close = css.indexOf('}', open)
    return css.slice(open, close + 1)
  }

  it('P267-CSS-01 [S]: :not(.problem-panel--game) のパネルだけがビューポート内スクロールを持ち、--game には高さ上限も overflow も無く、:disabled ボタンは薄く押せない見た目になる', () => {
    // 完全なセレクタ文字列で引く (.problem-panel 単体では :not ルールに
    // 誤マッチするため)。
    const form = cssBlock('.problem-panel:not(.problem-panel--game)')
    expect(form).toContain('max-height: calc(100dvh - 52px)')
    expect(form).toContain('overflow-y: auto')
    const game = cssBlock('.problem-panel--game')
    expect(game).not.toContain('max-height')
    expect(game).not.toContain('overflow')
    const disabled = cssBlock('.problem-panel__button:disabled')
    expect(disabled).toContain('opacity')
    expect(disabled).toContain('cursor: default')
  })
})
