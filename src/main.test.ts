/**
 * main.ts の配線に対する静的ガード (Issue #134)。
 *
 * 左上の戻るボタン・MuteButton 撤去・タイトルへの退出経路はすべて
 * `bootstrap()` のクロージャ内にあり import して単体テストできない。
 * そのため BoardRenderer.test.ts 観点30 と同じ流儀で、src/ 配下の
 * 非テストソースを文字列として読み、配線の形そのものを固定する
 * (プロキシとしての静的検証であり、実行時挙動の検証ではない)。
 *
 * 注意: `MuteButton` という単語自体は main.ts / BackButton.ts /
 * OptionsScene.ts の散文コメントに正当に現れる。禁止するのは
 * import と生成 (`new MuteButton(`) のみで、単語そのものではない
 * (散文コメントの存在は固定しない: コメント整理で壊れる固定はしない)。
 */
import { describe, expect, it } from 'vitest'
import { isFooterVisibleForScene } from './lib/visit-counter'

const modules = import.meta.glob<string>('./**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** テストファイルを除いた src/ 配下の全ソース (glob キー → 本文)。 */
const sources = Object.fromEntries(
  Object.entries(modules).filter(([path]) => !path.includes('.test.'))
)
const mainSource = sources['./main.ts']

/** `marker` から始まる関数の本体 `{ ... }` を波括弧対応で切り出す。 */
function functionBody(source: string, marker: string): string {
  const start = source.indexOf(marker)
  expect(start, `marker not found: ${marker}`).toBeGreaterThanOrEqual(0)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) return source.slice(open, i + 1)
    }
  }
  throw new Error(`unbalanced braces after: ${marker}`)
}

describe('main.ts 静的ガード (Issue #134)', () => {
  it('BB134-S01: MuteButton.ts は存在せず、import も生成も残っていない (A1/A2)', () => {
    const paths = Object.keys(sources)
    // スキャンが空転していないこと (対象ファイルが実際に読めている)。
    expect(paths.length).toBeGreaterThan(10)
    expect(paths).toContain('./main.ts')
    expect(paths).toContain('./scenes/OptionsScene.ts')
    // A1: ファイル自体が無い。
    expect(paths.some(p => p.endsWith('MuteButton.ts'))).toBe(false)
    // A2: どの非テストソースも import / new していない。
    const offenders: string[] = []
    for (const [path, source] of Object.entries(sources)) {
      if (/from\s+['"][^'"]*MuteButton['"]/.test(source)) offenders.push(path)
      if (/new\s+MuteButton\s*\(/.test(source)) offenders.push(path)
    }
    expect(offenders).toEqual([])
  })

  it('BB134-S02: main.ts に muteButton 識別子と MUTE_MARGIN が無い (A3)', () => {
    expect(mainSource).not.toMatch(/\bmuteButton\b/)
    expect(mainSource).not.toContain('MUTE_MARGIN')
  })

  it('BB134-S03: サウンド ON/OFF ラベルを muted から作るのは OptionsScene だけ (A4)', () => {
    const labelOwners = Object.entries(sources)
      .filter(([, source]) => /'サウンド (OFF|ON)'/.test(source))
      .map(([path]) => path)
    expect(labelOwners).toEqual(['./scenes/OptionsScene.ts'])
    expect(sources['./scenes/OptionsScene.ts']).toContain(
      "muted ? 'サウンド OFF' : 'サウンド ON'"
    )
  })

  it('BB134-S04: 可視切替は setActiveScene 内の 1 箇所だけ、初期値は不可視で title 起動 (B1-B5)', () => {
    // `backButton.visible =` は生成時の false と setActiveScene の切替の 2 箇所のみ。
    expect(mainSource.match(/backButton\.visible =/g)).toHaveLength(2)
    // 生成時は不可視で、stage へ載せる前に設定される。
    const constructed = mainSource.indexOf('new BackButton(')
    const hidden = mainSource.indexOf('backButton.visible = false')
    const added = mainSource.indexOf('app.stage.addChild(backButton)')
    expect(constructed).toBeGreaterThanOrEqual(0)
    expect(hidden).toBeGreaterThan(constructed)
    expect(added).toBeGreaterThan(hidden)
    // setActiveScene 内の切替は activeSceneKey の代入直後で無条件 (if に包まれない)。
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(body.match(/backButton\.visible =/g)).toHaveLength(1)
    expect(body).toMatch(
      /activeSceneKey = key\n(?:\s*\/\/[^\n]*\n)?\s*backButton\.visible = key === 'single' \|\| key === 'versus'/
    )
    // bootstrap の初期化は title へ navigate してから setActiveScene('title')。
    expect(
      mainSource.match(
        /void sceneManager\.navigateTo\('title'\)\n\s*setActiveScene\('title'\)/g
      )
    ).toHaveLength(1)
  })

  it('BB134-S05: backButton は stage 直下に 1 回だけ載り、refreshLayout は位置を触らない (B6/B7)', () => {
    expect(mainSource.match(/addChild\(backButton\)/g)).toHaveLength(1)
    expect(mainSource).toContain('app.stage.addChild(backButton)')
    expect(mainSource).not.toContain('world.addChild(backButton)')
    // 配置の適用: 生成時に backButtonPosition() の結果を x/y へ代入する。
    // この代入が消えるとボタンは (0, 0) に残るため、呼び出しと代入の
    // 形そのものを固定する (refreshLayout 側で付け直す形でもない)。
    expect(mainSource).toContain('const backPos = backButtonPosition()')
    expect(mainSource).toMatch(/backButton\.x = backPos\.x/)
    expect(mainSource).toMatch(/backButton\.y = backPos\.y/)
    // 代入は生成直後・stage へ載せる前に行われる。
    const constructed = mainSource.indexOf('new BackButton(')
    const assignedX = mainSource.indexOf('backButton.x = backPos.x')
    const assignedY = mainSource.indexOf('backButton.y = backPos.y')
    const added = mainSource.indexOf('app.stage.addChild(backButton)')
    expect(assignedX).toBeGreaterThan(constructed)
    expect(assignedY).toBeGreaterThan(assignedX)
    expect(added).toBeGreaterThan(assignedY)
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    expect(body).not.toMatch(/backButton\.(x|y)\s*=/)
  })

  it('BB134-S06: 退出は exitGameToTitle に一本化され、両シーンの cancel が共有する (C1/C3)', () => {
    // 戻るボタンのコールバックが exitGameToTitle を指す。
    expect(mainSource).toContain('new BackButton(() => exitGameToTitle())')
    // 呼び出しは定義 1 + ボタン / シングル cancel / 対戦 cancel の 3 箇所のみ。
    expect(mainSource.match(/exitGameToTitle\(\)/g)).toHaveLength(4)
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const singleCase = body.slice(
      body.indexOf("case 'single':"),
      body.indexOf("case 'versus':")
    )
    const versusCase = body.slice(
      body.indexOf("case 'versus':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, versusCase]) {
      expect(sceneCase).toContain('exitGameToTitle()')
      // 退出手順のインライン複製 (直接の title 遷移) が残っていない。
      expect(sceneCase).not.toContain("setActiveScene('title')")
      expect(sceneCase).not.toContain("navigateTo('title')")
    }
    // 退出経路そのものは setActiveScene + navigateTo の対である。
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    expect(exitBody).toContain("setActiveScene('title')")
    expect(exitBody).toContain("sceneManager.navigateTo('title')")
  })

  it('BB134-S07: 退出時の保存は single 限定で遷移より前、自動セーブと同一経路 (D1/D3/D5/D7/D8)', () => {
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    // D3: 保存は single のときだけ。D1: 遷移 (setActiveScene) より前に行う。
    expect(exitBody).toContain(
      "if (activeSceneKey === 'single') persistSingleRunIfResumable()"
    )
    expect(exitBody.indexOf('persistSingleRunIfResumable()')).toBeLessThan(
      exitBody.indexOf("setActiveScene('title')")
    )
    // D5: 保存条件は state 非 null → 再開可能ステータス → saveGameState の順。
    const persistBody = functionBody(
      mainSource,
      'function persistSingleRunIfResumable(): void'
    )
    const iState = persistBody.indexOf('gameScene.getState()')
    const iNull = persistBody.indexOf('state !== null')
    const iResumable = persistBody.indexOf('isResumableStatus(state.status)')
    const iSave = persistBody.indexOf('saveGameState(state)')
    expect(iState).toBeGreaterThanOrEqual(0)
    expect(iNull).toBeGreaterThan(iState)
    expect(iResumable).toBeGreaterThan(iNull)
    expect(iSave).toBeGreaterThan(iResumable)
    // D7/D8: visibilitychange は hidden のときだけ同じ保存経路を呼ぶ。
    const handler = functionBody(
      mainSource,
      "document.addEventListener('visibilitychange', () =>"
    )
    expect(handler).toContain(
      "if (document.visibilityState !== 'hidden') return"
    )
    expect(handler).toContain('persistSingleRunIfResumable()')
    expect(handler.indexOf("!== 'hidden') return")).toBeLessThan(
      handler.indexOf('persistSingleRunIfResumable()')
    )
  })

  it('TD148-S01: 復元時のラン選択は gameModeOf(restoreState) で導出される (SAVE-06 の静的ガード)', () => {
    // bootstrap は import して単体テストできないため、復元 state の
    // モード正規化が gameModeOf 経由であることだけを静的に固定する
    // (振る舞い自体は codec + bootPlan + gameModeOf の各テストが担う)。
    expect(mainSource).toContain('mode: gameModeOf(restoreState)')
    expect(mainSource).toMatch(/from '\.\/game\/mode'/)
    expect(mainSource).toContain('gameModeOf')
  })

  it("BB134-S08: M キー (cmd === 'mute') が sound.toggleMute() に配線されている (G1b)", () => {
    expect(mainSource).toMatch(/cmd === 'mute'\) sound\.toggleMute\(\)/)
    expect(mainSource.match(/sound\.toggleMute\(\)/g)).toHaveLength(1)
  })
})

/**
 * Issue #146 の静的ガード [S]。盤面コンテナの可視制御が `setActiveScene`
 * に集約されていることを、上の #134 ガードと同じ流儀で固定する。
 * シーンレベルの [C] テストは scenes/titleScoreLeak146.test.ts 側にある。
 * A1 (代入文そのものと main.ts 全体の出現回数) は同ファイルの既存テスト、
 * B1 (bootstrap 末尾の title 起動ペア) は BB134-S04 が既に固定している。
 */

/** 文字列リテラルを尊重しつつコメントだけを取り除いたソース。 */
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
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/'))
        i++
      i += 2
      continue
    }
    out += c
    i++
  }
  return out
}

const mainCode = codeOnly(mainSource)

/** `open` 位置の `{` から波括弧対応で本体を切り出す。 */
function braceMatch(source: string, open: number): string {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) return source.slice(open, i + 1)
    }
  }
  throw new Error('unbalanced braces')
}

/**
 * showResult の本体。引数オブジェクトリテラル `{ ... }` があるため
 * functionBody の素朴な切り出しが効かず、`}): void {` の本体波括弧から取る。
 */
function showResultBody(): string {
  const start = mainSource.indexOf('function showResult(')
  expect(start).toBeGreaterThanOrEqual(0)
  const sig = mainSource.indexOf('}): void {', start)
  expect(sig).toBeGreaterThanOrEqual(0)
  return braceMatch(mainSource, sig + '}): void '.length)
}
const SCENE_KEYS = ['title', 'single', 'versus', 'result', 'options'] as const

/** setActiveScene 本体のうち switch より前の部分 (無条件代入が並ぶ領域)。 */
function preSwitchBody(): string {
  const body = functionBody(
    mainSource,
    'function setActiveScene(key: SceneKey): void'
  )
  return body.slice(0, body.indexOf('switch (key)'))
}

/** 代入文 `target = <rhs>` の右辺を取り出す。 */
function assignmentRhs(body: string, target: string): string {
  const m = body.match(new RegExp(`${target.replace(/\./g, '\\.')} = (.+)`))
  expect(m, `assignment not found: ${target}`).not.toBeNull()
  return m![1].trim()
}

/** `key` を束縛して右辺式を評価する (A1 の式そのものを真理値表にする)。 */
function evalRhs(rhs: string, key: string): boolean {
  const fn = new Function('key', `return Boolean(${rhs})`) as (
    k: string
  ) => boolean
  return fn(key)
}

/** body 内の navigateTo / setActiveScene のキー文字リテラル一覧。 */
function pairedKeys(rawBody: string): { nav: string[]; active: string[] } {
  const body = codeOnly(rawBody)
  const nav = [...body.matchAll(/navigateTo\('(\w+)'\)/g)].map(m => m[1])
  const active = [...body.matchAll(/setActiveScene\('(\w+)'\)/g)].map(m => m[1])
  return { nav: nav.sort(), active: active.sort() }
}

describe('main.ts 静的ガード (Issue #146)', () => {
  it('T146-A2: 両代入は switch より前で無条件 (if に包まれない)、トグル形は main.ts に無い', () => {
    const pre = preSwitchBody()
    // switch より前に、独立した文として現れる。
    expect(pre).toMatch(/^\s*gameScene\.board\.visible = key === 'single'$/m)
    expect(pre).toMatch(/^\s*versusScene\.visible = key === 'versus'$/m)
    // switch より前の領域に if 文自体が無い = どちらの代入も条件付きでない。
    expect(pre).not.toMatch(/\bif\s*\(/)
    // トグル形 (!….visible の読み書き) は存在しない。
    expect(mainSource).not.toMatch(/\.visible\s*=\s*!/)
    expect(mainSource).not.toMatch(
      /!\s*(gameScene\.board|versusScene|backButton)\.visible/
    )
  })

  it('T146-A3: A1 の式が作る 5 キーの真理値表 (title/single/versus/result/options)', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const boardRhs = assignmentRhs(body, 'gameScene.board.visible')
    const versusRhs = assignmentRhs(body, 'versusScene.visible')
    // B === (key === 'single'), V === (key === 'versus') を全キーで評価する。
    const table = Object.fromEntries(
      SCENE_KEYS.map(k => [k, [evalRhs(boardRhs, k), evalRhs(versusRhs, k)]])
    )
    expect(table).toEqual({
      title: [false, false],
      single: [true, false],
      versus: [false, true],
      result: [false, false],
      options: [false, false],
    })
  })

  it("T146-C1: exitGameToTitle は setActiveScene('title') → navigateTo('title') の順で、両ケースの cancel が attachInputs 経由で共有する", () => {
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    expect(exitBody.indexOf("setActiveScene('title')")).toBeGreaterThanOrEqual(
      0
    )
    expect(exitBody.indexOf("setActiveScene('title')")).toBeLessThan(
      exitBody.indexOf("sceneManager.navigateTo('title')")
    )
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const singleCase = body.slice(
      body.indexOf("case 'single':"),
      body.indexOf("case 'versus':")
    )
    const versusCase = body.slice(
      body.indexOf("case 'versus':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, versusCase]) {
      // cancel コールバックとして exitGameToTitle が渡される形を固定する
      // (BB134-S06 の包含チェックの拡張)。
      expect(sceneCase).toMatch(
        /attachInputs\(keyboard, touch, \(\) => \{[^}]*exitGameToTitle\(\)/
      )
    }
  })

  it("T146-C2: 対戦退出も同じ exitGameToTitle を使い、保存は activeSceneKey === 'single' のときだけ遷移前に行われる", () => {
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    expect(exitBody).toContain(
      "if (activeSceneKey === 'single') persistSingleRunIfResumable()"
    )
    expect(exitBody.indexOf('persistSingleRunIfResumable()')).toBeLessThan(
      exitBody.indexOf("setActiveScene('title')")
    )
    // 保存経路の呼び出しは exitGameToTitle と visibilitychange の 2 箇所のみで、
    // 対戦専用の退出経路 (保存付きの別関数) は存在しない。
    expect(mainCode.match(/persistSingleRunIfResumable\(\)/g)).toHaveLength(3)
    // 3 = 定義 + exitGameToTitle + visibilitychange ハンドラ。
    expect(mainCode).toContain('function persistSingleRunIfResumable(): void')
  })

  it("T146-C3: ResultScene の onTitle コールバックが setActiveScene('title') + navigateTo('title') を持つ", () => {
    const showBody = showResultBody()
    const onTitle = functionBody(showBody, 'onTitle: () =>')
    expect(onTitle).toContain("setActiveScene('title')")
    expect(onTitle).toContain("sceneManager.navigateTo('title')")
  })

  it("T146-C4: OptionsScene の onBack コールバックが setActiveScene('title') + navigateTo('title') を持つ", () => {
    const onBack = functionBody(mainSource, 'onBack: () =>')
    expect(onBack).toContain("setActiveScene('title')")
    expect(onBack).toContain("sceneManager.navigateTo('title')")
  })

  it('T146-C5: 全ての navigateTo( 呼び出し箇所が同じ関数/コールバック内の setActiveScene( と同じキーで対になる', () => {
    const sites: Array<[string, string]> = [
      ['exitGameToTitle', 'function exitGameToTitle(): void'],
      ['options onBack', 'onBack: () =>'],
      ['onTitleAction', 'function onTitleAction(action: TitleAction): void'],
      ['startSingle', 'function startSingle(restoreState?: GameState): void'],
      ['startVersus', 'function startVersus(): void'],
    ]
    for (const [label, marker] of sites) {
      const { nav, active } = pairedKeys(functionBody(mainSource, marker))
      expect(nav.length, `${label}: navigateTo site`).toBeGreaterThan(0)
      expect(active, `${label}: paired keys`).toEqual(nav)
    }
    // showResult 本体 (本体 + onTitle/onRestart コールバックを含む) でも対になる。
    const showPair = pairedKeys(showResultBody())
    expect(showPair.nav).toEqual(['result', 'title'])
    expect(showPair.active).toEqual(['result', 'title'])
    // showResult 内の result onTitle コールバック単体でも対になる。
    const showBody = showResultBody()
    const onTitle = pairedKeys(functionBody(showBody, 'onTitle: () =>'))
    expect(onTitle.nav).toEqual(['title'])
    expect(onTitle.active).toEqual(['title'])
    // bootstrap の初期化箇所は隣接する 2 文が対 (順序は navigate → setActive)。
    expect(
      mainSource.match(
        /void sceneManager\.navigateTo\('title'\)\n\s*setActiveScene\('title'\)/g
      )
    ).toHaveLength(1)
    // コード全体の navigateTo 呼び出しは上記 8 箇所ちょうど (定義・コメント除く)。
    expect(mainCode.match(/navigateTo\(/g)).toHaveLength(8)
    expect(mainCode.match(/setActiveScene\(/g)).toHaveLength(9)
    // 9 = 定義 1 + 呼び出し 8 (bootstrap / exit / onBack / options /
    // startSingle / startVersus / showResult 本体 / result onTitle)。
  })

  it("T146-D1: onTitleAction の case 'options' が setActiveScene('options') + navigateTo('options') を持つ", () => {
    const body = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    const optionsCase = body.slice(
      body.indexOf("case 'options':"),
      body.indexOf("case 'exit':")
    )
    expect(optionsCase).toContain("setActiveScene('options')")
    expect(optionsCase).toContain("sceneManager.navigateTo('options')")
  })

  it("T146-D2: gameScene の終了コールバックは showResult 経由で、showResult が setActiveScene('result') + navigateTo('result') を持つ", () => {
    const onGameOver = functionBody(
      mainSource,
      'gameScene.onGameOver = (): void =>'
    )
    expect(onGameOver).toContain('showResult(')
    const onComplete = functionBody(
      mainSource,
      'gameScene.onTimeAttackComplete = (): void =>'
    )
    expect(onComplete).toContain('showResult(')
    const showBody = showResultBody()
    expect(showBody).toContain("setActiveScene('result')")
    expect(showBody).toContain("sceneManager.navigateTo('result')")
    expect(showBody.indexOf("setActiveScene('result')")).toBeLessThan(
      showBody.indexOf("sceneManager.navigateTo('result')")
    )
  })

  it('T146-D3: 対戦の終了コールバック 4 つ全てが showResult( を呼ぶ', () => {
    // onP*Win はブロック本体、onP*TimeAttackWin は式本体の arrow
    // (showResult({...})) なので、本体切り出しではなく marker 直後の
    // 区間に showResult( が現れることを固定する。
    for (const cb of [
      'onP1Win: () =>',
      'onP2Win: () =>',
      'onP1TimeAttackWin: () =>',
      'onP2TimeAttackWin: () =>',
    ]) {
      const i = mainSource.indexOf(cb)
      expect(i, cb).toBeGreaterThanOrEqual(0)
      expect(mainSource.slice(i, i + 300), cb).toContain('showResult(')
    }
  })

  it("T146-E1: startSingle は initWithState → placeSingleBoard → setActiveScene('single') → navigateTo の順", () => {
    // 本体内のコメントが setActiveScene('single') に言及するため、順序は
    // コメントを除いたコードで測る。
    const body = codeOnly(
      functionBody(
        mainSource,
        'function startSingle(restoreState?: GameState): void'
      )
    )
    const iInit = body.indexOf('gameScene.initWithState(state)')
    const iPlace = body.indexOf('placeSingleBoard()')
    const iActive = body.indexOf("setActiveScene('single')")
    const iNav = body.indexOf("sceneManager.navigateTo('single')")
    expect(iInit).toBeGreaterThanOrEqual(0)
    expect(iPlace).toBeGreaterThan(iInit)
    expect(iActive).toBeGreaterThan(iPlace)
    expect(iNav).toBeGreaterThan(iActive)
  })

  it("T146-E2: startVersus は initWithStates の後に setActiveScene('versus') + navigateTo('versus')", () => {
    const body = functionBody(mainSource, 'function startVersus(): void')
    const iInit = body.indexOf('versusScene.initWithStates(s1, s2)')
    const iActive = body.indexOf("setActiveScene('versus')")
    const iNav = body.indexOf("sceneManager.navigateTo('versus')")
    expect(iInit).toBeGreaterThanOrEqual(0)
    expect(iActive).toBeGreaterThan(iInit)
    expect(iNav).toBeGreaterThan(iActive)
  })

  it('T146-E3/E4: showResult の onRestart は cleared/gameover/timeAttack を startSingle、それ以外を startVersus へ振り分ける', () => {
    const showBody = showResultBody()
    const onRestart = functionBody(showBody, 'onRestart: () =>')
    const iElse = onRestart.indexOf('else')
    expect(iElse).toBeGreaterThan(0)
    const ifBranch = onRestart.slice(0, iElse)
    expect(ifBranch).toContain("opts.kind === 'cleared'")
    expect(ifBranch).toContain("opts.kind === 'gameover'")
    expect(ifBranch).toContain("opts.kind === 'timeAttack'")
    expect(ifBranch).toContain('startSingle()')
    expect(onRestart.slice(iElse)).toContain('startVersus()')
  })

  it('T146-E5: resumePendingContinue は startSingle(state) に委ね、独自の navigateTo / visible 操作を持たない', () => {
    const body = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    expect(body).toContain('startSingle(state)')
    expect(body).not.toContain('navigateTo')
    expect(body).not.toMatch(/\.visible/)
  })

  it('T146-E6: startSingle( / startVersus( の呼び出し元は {beginRun, onTitleAction, resumePendingContinue, result onRestart} + 定義のみ', () => {
    // コメントを除いたコード全体での出現回数 (定義を含む)。
    expect(mainCode.match(/startSingle\(/g)).toHaveLength(5)
    expect(mainCode.match(/startVersus\(/g)).toHaveLength(4)
    const beginRun = functionBody(
      mainSource,
      "function beginRun(kind: 'single' | 'versus'"
    )
    expect(beginRun).toContain('startSingle()')
    expect(beginRun).toContain('startVersus()')
    const onTitleAction = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    expect(onTitleAction).toContain('startSingle()')
    expect(onTitleAction).toContain('startVersus()')
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    expect(resume).toContain('startSingle(state)')
    const showBody = showResultBody()
    const onRestart = functionBody(showBody, 'onRestart: () =>')
    expect(onRestart).toContain('startSingle()')
    expect(onRestart).toContain('startVersus()')
  })

  it('T146-E7: ゲーム内リスタート経路 (setRestartSource の build / createVersusRestartSource) は setActiveScene も visible 代入も持たない', () => {
    const startSingleBody = functionBody(
      mainSource,
      'function startSingle(restoreState?: GameState): void'
    )
    const build = functionBody(startSingleBody, 'build: () =>')
    expect(build).not.toContain('setActiveScene')
    expect(build).not.toMatch(/\.visible\s*=/)
    const versusSource = sources['./scenes/versusRestartSource.ts']
    expect(versusSource).toBeDefined()
    expect(versusSource).not.toContain('setActiveScene')
    expect(versusSource).not.toMatch(/\.visible\s*=/)
    // main.ts 側の配線もファクトリ呼び出しのみで visible を触らない。
    expect(mainSource).toContain(
      'createVersusRestartSource(() => buildStateFromCurrentPuzzle())'
    )
  })

  it('T146-F1/F2: setActiveScene の外で board/versus の visible を読み書き・退避するコードは無い (絶対代入のみが存在する)', () => {
    // 参照そのものが setActiveScene 内の代入 1 回ずつだけ (読み出し・退避・復元なし)。
    expect(mainCode.match(/gameScene\.board\.visible/g)).toHaveLength(1)
    expect(mainCode.match(/versusScene\.visible/g)).toHaveLength(1)
    expect(mainCode).not.toMatch(
      /(const|let|var)\s+\w+\s*=\s*(gameScene\.board|versusScene)\.visible/
    )
  })

  it('T146-G1: placeSingleBoard と refreshLayout は visible 代入を持たない', () => {
    for (const marker of [
      'function placeSingleBoard(): void',
      'function refreshLayout(): void',
    ]) {
      expect(functionBody(mainSource, marker), marker).not.toMatch(
        /\.visible\s*=/
      )
    }
  })

  it('T146-G2: setActiveScene は可視代入と switch の後に refreshLayout() を呼ぶ', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const iVisible = body.indexOf("versusScene.visible = key === 'versus'")
    const iSwitch = body.indexOf('switch (key)')
    const iRefresh = body.indexOf('refreshLayout()')
    expect(iVisible).toBeGreaterThanOrEqual(0)
    expect(iRefresh).toBeGreaterThan(iSwitch)
    expect(iRefresh).toBeGreaterThan(iVisible)
    expect(body.match(/refreshLayout\(\)/g)).toHaveLength(1)
  })

  it("T146-G3 [S]: bootstrap は refreshLayout() を最初の setActiveScene('title') より前に呼び、startSingle は placeSingleBoard() を setActiveScene('single') より前に呼ぶ", () => {
    const iRefreshCall = mainSource.search(/^\s*refreshLayout\(\)$/m)
    // bootstrap 末尾の title 起動ペアの位置 (素の最初の出現は OptionsScene の
    // onBack 定義が先行するため、ペアの正規表現で位置を取る)。
    const bootPair = mainSource.match(
      /void sceneManager\.navigateTo\('title'\)\n\s*setActiveScene\('title'\)/
    )
    expect(bootPair?.index).toBeDefined()
    expect(iRefreshCall).toBeGreaterThanOrEqual(0)
    expect(iRefreshCall).toBeLessThan(bootPair!.index!)
    const startSingleBody = codeOnly(
      functionBody(
        mainSource,
        'function startSingle(restoreState?: GameState): void'
      )
    )
    expect(startSingleBody.indexOf('placeSingleBoard()')).toBeLessThan(
      startSingleBody.indexOf("setActiveScene('single')")
    )
  })

  it('T146-H1: 表示器レベルの visible 代入は無く、setActiveScene 内の .visible = の対象は backButton / gameScene.board / versusScene のみ', () => {
    expect(mainSource).not.toMatch(/(scoreDisplay|Display)\.visible\s*=/)
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const targets = [...body.matchAll(/([\w.]+)\.visible\s*=/g)].map(m => m[1])
    expect(targets.sort()).toEqual([
      'backButton',
      'gameScene.board',
      'versusScene',
    ])
  })

  it('T146-I1: setActiveScene の switch 前に backButton / board / versus / フッターの 4 つが無条件に並ぶ', () => {
    const pre = preSwitchBody()
    const iBack = pre.indexOf(
      "backButton.visible = key === 'single' || key === 'versus'"
    )
    const iBoard = pre.indexOf("gameScene.board.visible = key === 'single'")
    const iVersus = pre.indexOf("versusScene.visible = key === 'versus'")
    const iFooter = pre.indexOf(
      'setFooterMetaVisible(isFooterVisibleForScene(key))'
    )
    expect(iBack).toBeGreaterThanOrEqual(0)
    expect(iBoard).toBeGreaterThan(iBack)
    expect(iVersus).toBeGreaterThan(iBoard)
    expect(iFooter).toBeGreaterThan(iVersus)
    expect(pre).not.toMatch(/\bif\s*\(/)
  })

  it('T146-I2: 統合真理値表 (back, B, V, footer): title→(F,F,F,T) / single→(T,T,F,F) / versus→(T,F,T,F) / result,options→(F,F,F,F)', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const backRhs = assignmentRhs(body, 'backButton.visible')
    const boardRhs = assignmentRhs(body, 'gameScene.board.visible')
    const versusRhs = assignmentRhs(body, 'versusScene.visible')
    const table = Object.fromEntries(
      SCENE_KEYS.map(k => [
        k,
        [
          evalRhs(backRhs, k),
          evalRhs(boardRhs, k),
          evalRhs(versusRhs, k),
          isFooterVisibleForScene(k),
        ],
      ])
    )
    expect(table).toEqual({
      title: [false, false, false, true],
      single: [true, true, false, false],
      versus: [true, false, true, false],
      result: [false, false, false, false],
      options: [false, false, false, false],
    })
  })

  it('T146-I3: 出現回数 — backButton.visible = は 2、setActiveScene 内の setFooterMetaVisible( は 1、各コンテナ代入は setActiveScene 内に 1 回ずつ', () => {
    expect(mainSource.match(/backButton\.visible =/g)).toHaveLength(2)
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(body.match(/setFooterMetaVisible\(/g)).toHaveLength(1)
    expect(body.match(/gameScene\.board\.visible =/g)).toHaveLength(1)
    expect(body.match(/versusScene\.visible =/g)).toHaveLength(1)
    // main.ts 全体での各 1 回は scenes/titleScoreLeak146.test.ts の既存テストが固定。
  })

  it('T146-I4: BackButton は exitGameToTitle で生成され、両ゲームシーンの Esc コールバックも同じ exitGameToTitle', () => {
    expect(mainSource).toContain('new BackButton(() => exitGameToTitle())')
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const singleCase = body.slice(
      body.indexOf("case 'single':"),
      body.indexOf("case 'versus':")
    )
    const versusCase = body.slice(
      body.indexOf("case 'versus':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, versusCase]) {
      expect(sceneCase).toMatch(
        /attachInputs\(keyboard, touch, \(\) => \{[^}]*exitGameToTitle\(\)/
      )
    }
  })
})

/**
 * Issue #169 の main.ts 配線に対する静的ガード [S]。
 *
 * これらは配線の形を固定するプロキシであり、挙動そのもの (リンク解釈・
 * 既定値・往復) は src/game/problemUrl.test.ts が固定する。ここでは
 * 「bootstrap がリンクを解釈して既存の開始経路へ委ねる」「通常開始で
 * 問題セッションが掃除される」「棋譜記録と結果表示の文言」といった
 * main.ts クロージャ内の配線だけを見る。
 */
describe('main.ts 静的ガード (Issue #169)', () => {
  /** `if (problemLink !== null) { ... }` ブロック全体を取り出す。 */
  function problemLinkGuardBlock(): string {
    const start = mainSource.indexOf('if (problemLink !== null)')
    expect(start).toBeGreaterThanOrEqual(0)
    const open = mainSource.indexOf('{', start)
    return braceMatch(mainSource, open)
  }

  it('P169-MN-01 [S]: bootstrap は URL を parseProblemFromSearch で解釈し、ok 分岐だけが startProblem する (error 分岐は console.error のみ)', () => {
    expect(mainSource).toContain(
      'parseProblemFromSearch(window.location.search)'
    )
    const block = problemLinkGuardBlock()
    expect(block).toContain('startProblem(problemLink.session)')
    // error 分岐 (else) は console.error だけで、開始はしない。
    const elsePart = block.slice(block.indexOf('} else {'))
    expect(elsePart).toContain('console.error(')
    expect(elsePart).not.toContain('startProblem')
  })

  it('P169-MN-02 [S]: 問題開始は onTitleAction 委譲 + pendingProblem* 消費の既存経路で、新規の遷移呼び出しは増えていない', () => {
    const startProblem = functionBody(
      mainSource,
      'function startProblem(session: ProblemSession): void'
    )
    expect(startProblem).toContain('session.versus')
    expect(startProblem).toContain('startProblemVersus(session)')
    expect(startProblem).toContain('startProblemSingle(session)')

    const single = functionBody(
      mainSource,
      'function startProblemSingle(session: ProblemSession): void'
    )
    expect(single).toContain('pendingProblemSingle = { build, session }')
    expect(single).toContain("onTitleAction('single')")

    const versus = functionBody(
      mainSource,
      'function startProblemVersus(session: ProblemSession): void'
    )
    expect(versus).toContain(
      'pendingProblemVersus = { p1: b1.value, p2: b2.value, session }'
    )
    expect(versus).toContain("onTitleAction('versus')")

    // pendingProblem* は startSingle / startVersus の内部で消費される。
    const startSingle = functionBody(
      mainSource,
      'function startSingle(restoreState?: GameState): void'
    )
    expect(startSingle).toContain('const problemStart = pendingProblemSingle')
    const startVersus = functionBody(
      mainSource,
      'function startVersus(): void'
    )
    expect(startVersus).toContain('const problemStart = pendingProblemVersus')

    // 遷移呼び出しの総数は Issue #146 の T146-C5 固定と同一 (新規追加なし)。
    expect(mainCode.match(/navigateTo\(/g)).toHaveLength(8)
    expect(mainCode.match(/setActiveScene\(/g)).toHaveLength(9)
  })

  it('P169-MN-03 [S]: リンクからの問題開始は problemLink !== null ガードの中でのみ起きる', () => {
    const block = problemLinkGuardBlock()
    expect(block).toContain('startProblem(problemLink.session)')
    // `startProblem(problemLink.session)` の出現はガード内 1 箇所だけ。
    expect(mainCode.match(/startProblem\(problemLink\.session\)/g)).toHaveLength(
      1
    )
    const guardStart = mainCode.indexOf('if (problemLink !== null)')
    const callAt = mainCode.indexOf('startProblem(problemLink.session)')
    expect(callAt).toBeGreaterThan(guardStart)
  })

  it('P169-MN-04 [S]: beginRun は clearProblemSession を呼び、その本体が目標・お邪魔・ソースを通常状態へ戻す', () => {
    const beginRun = functionBody(
      mainSource,
      "function beginRun(kind: 'single' | 'versus', selection: RunSelection): void"
    )
    expect(beginRun).toContain('clearProblemSession()')

    const clear = functionBody(
      mainSource,
      'function clearProblemSession(): void'
    )
    expect(clear).toContain('gameScene.setProblemGoal(null)')
    expect(clear).toContain('versusScene.setProblemGoal(null)')
    expect(clear).toContain('versusScene.setGarbageEnabled(true)')
    expect(clear).toContain('gameScene.setSeededSources({})')
    expect(clear).toContain('versusScene.setSeededSources({}, {})')
  })

  it('P169-MN-05 [S]: パネルの getSeed は セッション → single state → versus p1 state の順で解決し、getShareUrl はセッションがあるときだけリンクを作る', () => {
    const getSeedAt = mainSource.indexOf('getSeed: () =>')
    expect(getSeedAt).toBeGreaterThanOrEqual(0)
    const getSeedBody = mainSource.slice(getSeedAt, getSeedAt + 300)
    const iSession = getSeedBody.indexOf('currentProblemSession?.problem.seed')
    const iSingle = getSeedBody.indexOf('gameScene.getState()?.seed')
    const iVersus = getSeedBody.indexOf('versusScene.p1.getState()?.seed')
    expect(iSession).toBeGreaterThanOrEqual(0)
    expect(iSingle).toBeGreaterThan(iSession)
    expect(iVersus).toBeGreaterThan(iSingle)

    const getShareAt = mainSource.indexOf('getShareUrl: () =>')
    expect(getShareAt).toBeGreaterThanOrEqual(0)
    const getShareBody = mainSource.slice(getShareAt, getShareAt + 300)
    expect(getShareBody).toContain('currentProblemSession !== null')
    expect(getShareBody).toContain(
      'buildProblemUrl(window.location.href, currentProblemSession)'
    )
  })

  it('P169-MN-06 [S]: 問題終了は棋譜記録 (makeProblemKifu + serializeProblemKifu) と手数 detailText へ配線される', () => {
    const singleEnd = functionBody(
      mainSource,
      'gameScene.onProblemEnd = (outcome): void =>'
    )
    expect(singleEnd).toContain(
      "recordProblemKifu('single', gameScene.board.getLockedMoves(), outcome)"
    )
    expect(singleEnd).toContain(
      'detailText: `${outcome.movesUsed} 手 / SCORE: ${outcome.score}`'
    )

    const record = functionBody(
      mainSource,
      "function recordProblemKifu("
    )
    expect(record).toContain(
      'makeProblemKifu(currentProblemSession.problem, moves, outcome)'
    )
    expect(record).toContain('serializeProblemKifu(kifu)')

    // 対戦側は勝敗側ではなく「終了した側」の盤面の手リストから記録する。
    const versusEnd = functionBody(
      mainSource,
      'onProblemEnd: (side, outcome) =>'
    )
    expect(versusEnd).toContain(
      "(side === 'p1' ? versusScene.p1 : versusScene.p2).getLockedMoves()"
    )
  })

  it('P169-MN-07 [S]: ResultScene の onRestart はセッション中は同じ問題を再開始し、single / versus のリスタート構築は buildGameStateFromProblem を使う', () => {
    const show = showResultBody()
    const restartAt = show.indexOf('onRestart: () =>')
    expect(restartAt).toBeGreaterThanOrEqual(0)
    const restartBody = braceMatch(show, show.indexOf('{', restartAt))
    expect(restartBody).toContain('currentProblemSession !== null')
    expect(restartBody).toContain('startProblem(currentProblemSession)')

    const startSingle = functionBody(
      mainSource,
      'function startSingle(restoreState?: GameState): void'
    )
    expect(startSingle).toContain(
      'buildGameStateFromProblem(problemStart.session.problem)'
    )
    const startVersus = functionBody(
      mainSource,
      'function startVersus(): void'
    )
    expect(startVersus).toContain('buildGameStateFromProblem(problem)')
  })

  it('P169-MN-08 [S]: resumePendingContinue は startSingle の前に clearProblemSession を呼ぶ (レビュー MUST-2)', () => {
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    // beginRun を経由しない再開経路でも、通常開始と同じく問題
    // セッション (目標 + シード付きソース) をクリアしてから再開する。
    expect(resume).toContain('clearProblemSession()')
    expect(resume.indexOf('clearProblemSession()')).toBeLessThan(
      resume.indexOf('startSingle(state)')
    )
  })

  it('P169-MN-09 [S]: シングルの全保存サイトは currentProblemSession ガード付きの persistSingleRunIfResumable を通る (レビュー SHOULD-6)', () => {
    const persist = functionBody(
      mainSource,
      'function persistSingleRunIfResumable(): void'
    )
    // 問題セッション中は通常セーブスロットへ書かない。ガードは
    // saveGameState より前にあり、早期 return する。
    expect(persist).toContain('if (currentProblemSession !== null) return')
    expect(persist.indexOf('if (currentProblemSession !== null) return')).toBeLessThan(
      persist.indexOf('saveGameState(state)')
    )
    // 保存の呼び出しは共通経路への 2 箇所 (visibilitychange の自動
    // セーブと exitGameToTitle) + 定義自身の 1 箇所だけであり、
    // 呼び出しはどちらも上のガードを通る。
    expect(mainCode.match(/persistSingleRunIfResumable\(\)/g)).toHaveLength(3)
    const exit = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    expect(exit).toContain('persistSingleRunIfResumable()')
    // saveGameState の直接呼び出しは persistSingleRunIfResumable 内の
    // 1 箇所だけ (問題セッションを素通りする保存経路は無い)。
    expect(mainCode.match(/saveGameState\(/g)).toHaveLength(1)
  })

  it('P169-MN-10 [S]: パネルの getShareUrl は isShareableProblemSession を通ったセッションだけリンク化する (レビュー SHOULD-5)', () => {
    const getShareAt = mainSource.indexOf('getShareUrl: () =>')
    expect(getShareAt).toBeGreaterThanOrEqual(0)
    const getShareBody = mainSource.slice(getShareAt, getShareAt + 300)
    expect(getShareBody).toContain(
      'isShareableProblemSession(currentProblemSession)'
    )
    expect(getShareBody).toContain(
      'buildProblemUrl(window.location.href, currentProblemSession)'
    )
  })

  it('P169-MN-11 [S]: startVersus は問題開始時に使い捨てのお題ビルドを作らない (レビュー NIT-9)', () => {
    const startVersus = functionBody(
      mainSource,
      'function startVersus(): void'
    )
    const ifAt = startVersus.indexOf('if (problemStart) {')
    expect(ifAt).toBeGreaterThanOrEqual(0)
    const problemBranch = braceMatch(
      startVersus,
      startVersus.indexOf('{', ifAt)
    )
    expect(problemBranch).toContain('s1 = problemStart.p1.state')
    expect(problemBranch).toContain('s2 = problemStart.p2.state')
    expect(problemBranch).not.toContain('buildStateFromCurrentPuzzle')
  })
})
