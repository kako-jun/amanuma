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

  it("BB134-S08: M キー (cmd === 'mute') が sound.toggleMute() に配線されている (G1b)", () => {
    expect(mainSource).toMatch(/cmd === 'mute'\) sound\.toggleMute\(\)/)
    expect(mainSource.match(/sound\.toggleMute\(\)/g)).toHaveLength(1)
  })
})

describe('main.ts 静的ガード (Issue #150: リザルトのオーバーレイ表示)', () => {
  /**
   * 署名に `{ ... }` 型リテラルを含む関数の本体を切り出す。
   * `functionBody` は marker 直後の最初の `{` を本体開始とみなすため、
   * showResult (引数型がオブジェクト型) には使えない。ここでは
   * 本体開始を示す `openMarker` (末尾が `{`) を別に指定する。
   */
  function bodyFromOpenMarker(
    source: string,
    startMarker: string,
    openMarker: string
  ): string {
    const start = source.indexOf(startMarker)
    expect(start, `marker not found: ${startMarker}`).toBeGreaterThanOrEqual(0)
    const openAt = source.indexOf(openMarker, start)
    expect(openAt, `open marker not found: ${openMarker}`).toBeGreaterThanOrEqual(0)
    const open = openAt + openMarker.length - 1
    let depth = 0
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}') {
        depth--
        if (depth === 0) return source.slice(open, i + 1)
      }
    }
    throw new Error(`unbalanced braces after: ${startMarker}`)
  }

  function showResultBody(): string {
    return bodyFromOpenMarker(
      mainSource,
      'function showResult(opts: {',
      '): void {'
    )
  }

  /** ブロックコメントと行コメントを除去する (散文中の言及を呼び出しと誤認しないため)。 */
  function stripComments(body: string): string {
    return body
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
  }

  it("BB150-S01: showResult は setActiveScene('result') で切り替え、navigateTo('result') を呼ばない", () => {
    // 注: showResult のコメントには「navigateTo('result') は呼ばず」と
    // 散文として正当に現れるため、判定はコメント除去後の本体で行う
    // (禁止したいのは実際の呼び出しであり、散文の言及ではない)。
    const body = stripComments(showResultBody())
    expect(body).toContain('dismissResultOverlay()')
    expect(body).toContain("setActiveScene('result')")
    expect(body).not.toMatch(/navigateTo\(\s*'result'\s*\)/)
  })

  it('BB150-S02: showResult にタイマーによる自動遷移 (setTimeout / setInterval) が無い', () => {
    const body = stripComments(showResultBody())
    expect(body).not.toContain('setTimeout')
    expect(body).not.toContain('setInterval')
  })

  it('BB150-S03: オーバーレイの破棄は dismissResultOverlay に集約され、showResult の冒頭と setActiveScene の非 result 遷移で呼ばれる', () => {
    const showBody = showResultBody()
    // 冒頭 (ResultScene 生成より前) で前回のオーバーレイを破棄する。
    expect(showBody.indexOf('dismissResultOverlay()')).toBeGreaterThanOrEqual(0)
    expect(showBody.indexOf('dismissResultOverlay()')).toBeLessThan(
      showBody.indexOf('new ResultScene(')
    )
    // setActiveScene は result 以外への遷移で必ず破棄する。
    const setActiveBody = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(setActiveBody).toContain("if (key !== 'result') dismissResultOverlay()")
    // 破棄はオーバーレイ / 暗転 / シーン / 土台を一緒に null へ戻す。
    const dismissBody = functionBody(
      mainSource,
      'function dismissResultOverlay(): void'
    )
    expect(dismissBody).toContain('resultOverlay = null')
    expect(dismissBody).toContain('resultDim = null')
    expect(dismissBody).toContain('resultScene = null')
    expect(dismissBody).toContain('resultBase = null')
  })

  it('BB150-S04: setActiveScene は盤面可視を boardVisibilityForScene の結果で一括代入する', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(body).toContain('boardVisibilityForScene(key, resultBase)')
    expect(body).toContain('gameScene.board.visible = boardVisibility.single')
    expect(body).toContain('versusScene.visible = boardVisibility.versus')
  })

  it('BB150-S05: refreshLayout はレイアウト判定に土台シーン基準のキーを渡し、ResultScene へも適用する', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    expect(body).toContain('layoutModeForScene(')
    expect(body).toContain('layoutSceneKeyForResult(activeSceneKey, resultBase)')
    // 土台基準のキーは layoutModeForScene の引数として渡される。
    expect(body.indexOf('layoutSceneKeyForResult(activeSceneKey, resultBase)')).toBeLessThan(
      body.indexOf('resultScene?.applyLayout(')
    )
    expect(body).toContain('resultScene?.applyLayout(')
  })
})
