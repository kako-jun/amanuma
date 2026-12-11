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

describe('main.ts の対戦開始配線 (Issue #147)', () => {
  it('TD147-20: startVersus は beginNewMatch → spawnInitialBlocks → initWithStates の順で呼ぶ', () => {
    // 順序が契約: シード引き直しは初期スポーンより前、初期スポーンは
    // 初期化 (空中フェーズ判定) より前。テキストレベルの固定であり、
    // 振る舞いの等価性はシーン側の TD147-03/08/09 が担保する。
    const body = functionBody(mainSource, 'function startVersus(): void')
    const iBegin = body.indexOf('versusScene.beginNewMatch()')
    const iSpawn = body.indexOf('versusScene.spawnInitialBlocks(s1, s2)')
    const iInit = body.indexOf('versusScene.initWithStates(s1, s2)')
    expect(iBegin).toBeGreaterThanOrEqual(0)
    expect(iSpawn).toBeGreaterThan(iBegin)
    expect(iInit).toBeGreaterThan(iSpawn)
  })
})
