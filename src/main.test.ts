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
import { problemPanelModeFor } from './lib/problemPanel'
import { boardVisibilityForScene } from './scenes/resultOverlay'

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

  it('BB134-S03: サウンド：ON/OFF ラベルのリテラルは辞書 (i18n.ts) だけにあり、OptionsScene は muted から辞書キーで作る (A4, Issue #203)', () => {
    const labelOwners = Object.entries(sources)
      .filter(([, source]) => /'サウンド：(OFF|ON)'/.test(source))
      .map(([path]) => path)
    expect(labelOwners).toEqual(['./lib/i18n.ts'])
    expect(sources['./scenes/OptionsScene.ts']).toContain(
      "muted ? t('soundOff') : t('soundOn')"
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
      /activeSceneKey = key\n(?:\s*\/\/[^\n]*\n)?\s*backButton\.visible = key === 'single' \|\| key === 'battle'/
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
      body.indexOf("case 'battle':")
    )
    const battleCase = body.slice(
      body.indexOf("case 'battle':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, battleCase]) {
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

  it('BB134-S07: 退出時の保存は全モード共通 persist で遷移より前、自動セーブと同一経路 (D1/D3/D5/D7/D8)', () => {
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    // Issue #372: 退出 = 中断の保存は single / battle 双方で行い、
    // 一時停止 → 保存の順で、遷移 (setActiveScene) より前に行う。
    expect(exitBody).toContain("if (activeSceneKey === 'single') {")
    expect(exitBody).toContain("else if (activeSceneKey === 'battle') {")
    expect(exitBody).toContain('gameScene.pauseIfPlaying()')
    expect(exitBody).toContain('battleScene.pauseIfPlaying()')
    expect(exitBody.indexOf('gameScene.pauseIfPlaying()')).toBeLessThan(
      exitBody.indexOf('persistCurrentRun()')
    )
    expect(exitBody.lastIndexOf('persistCurrentRun()')).toBeLessThan(
      exitBody.indexOf("setActiveScene('title')")
    )
    // D5: 保存条件は state 取得 → 再開可能ステータス判定の順で、
    // 終端は clear に倒す (buildCurrentResumeSave 側)。
    const buildBody = functionBody(
      mainSource,
      'function buildCurrentResumeSave(): ResumeSave | null'
    )
    const iState = buildBody.indexOf('gameScene.getState()')
    const iResumable = buildBody.indexOf('isResumableStatus(state.status)')
    expect(iState).toBeGreaterThanOrEqual(0)
    expect(iResumable).toBeGreaterThan(iState)
    expect(buildBody).toContain('clearResumeSlot()')
    // persist 本体は保存 → 読み戻しの順 (候補は読み戻しで作る)。
    const persistBody = functionBody(
      mainSource,
      'function persistCurrentRun(): ResumeSave | null'
    )
    expect(persistBody.indexOf('saveResume(')).toBeGreaterThanOrEqual(0)
    expect(persistBody.indexOf('loadResume()')).toBeGreaterThan(
      persistBody.indexOf('saveResume(')
    )
    // D7/D8: visibilitychange は hidden のときだけ同じ保存経路を呼ぶ。
    const handler = functionBody(
      mainSource,
      "document.addEventListener('visibilitychange', () =>"
    )
    expect(handler).toContain(
      "if (document.visibilityState !== 'hidden') return"
    )
    expect(handler).toContain('persistCurrentRun()')
    expect(handler.indexOf("!== 'hidden') return")).toBeLessThan(
      handler.indexOf('persistCurrentRun()')
    )
    // Issue #372: pagehide でも同じ入口を呼ぶ (N-01)。
    const pagehide = functionBody(
      mainSource,
      "window.addEventListener('pagehide', () =>"
    )
    expect(pagehide).toContain('persistCurrentRun()')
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

describe('main.ts 静的ガード (Issue #342: 退出 = 中断 / Issue #372: 全モード共通レジューム)', () => {
  /** exitGameToTitle 本体。 */
  function exitBody(): string {
    return functionBody(mainSource, 'function exitGameToTitle(): void')
  }

  it('T342-21 [S]: persist 本体は保存→読み戻しの順で候補を作り、失敗時は候補を作らない (最重要)', () => {
    // persist 本体: 保存できた場合だけスロットを読み戻して候補にし、
    // 失敗したら候補を作らない。候補はライブ参照でなく保存スロットの
    // 読み戻しであること (saveResume が loadResume より前) を固定する。
    const persist = functionBody(
      mainSource,
      'function persistCurrentRun(): ResumeSave | null'
    )
    const iSave = persist.indexOf('saveResume(')
    const iLoad = persist.indexOf('loadResume()')
    expect(iSave).toBeGreaterThanOrEqual(0)
    expect(iLoad).toBeGreaterThan(iSave)
    expect(persist).toContain('pendingContinue = restored')
    expect(persist).toContain(
      'titleScene.setContinueAvailable(restored !== null)'
    )
    expect(persist).toContain('if (!saveResume(save)) return null')
  })

  it('T342-22 [S]: 退出経路は候補を直接触らず、候補差し替えは persist 本体に閉じている', () => {
    const exit = exitBody()
    expect(exit).not.toContain('pendingContinue')
    expect(exit).not.toContain('setContinueAvailable')
    // 遷移は保存の後ろにあり、保存成否に依存しない (無条件)。
    expect(exit.lastIndexOf('persistCurrentRun()')).toBeLessThan(
      exit.indexOf("setActiveScene('title')")
    )
    expect(exit).toContain("sceneManager.navigateTo('title')")
  })

  it('T342-24 [S]: battle 分岐も一時停止に加えて保存を含む (Issue #372 で対戦へ拡大、旧「保存しない」から反転)', () => {
    const exit = exitBody()
    const battleAt = exit.indexOf("else if (activeSceneKey === 'battle')")
    expect(battleAt).toBeGreaterThanOrEqual(0)
    const battleBlock = braceMatch(exit, exit.indexOf('{', battleAt))
    expect(battleBlock).toContain('battleScene.pauseIfPlaying()')
    expect(battleBlock).toContain('persistCurrentRun()')
    expect(battleBlock.indexOf('battleScene.pauseIfPlaying()')).toBeLessThan(
      battleBlock.indexOf('persistCurrentRun()')
    )
    // single 分岐も同じく一時停止 → 保存の順。
    const singleAt = exit.indexOf("if (activeSceneKey === 'single')")
    const singleBlock = braceMatch(exit, exit.indexOf('{', singleAt))
    expect(singleBlock).toContain('gameScene.pauseIfPlaying()')
    expect(singleBlock).toContain('persistCurrentRun()')
  })

  it('T342-31 [S]: visibilitychange / pagehide ハンドラは保存入口を呼ぶだけで、候補を直接触らない', () => {
    const handler = functionBody(
      mainSource,
      "document.addEventListener('visibilitychange', () =>"
    )
    // 候補化は persist 本体の仕事であり、ハンドラ側は入口呼び出しだけ。
    expect(handler).toContain('persistCurrentRun()')
    expect(handler).not.toContain('pendingContinue')
    expect(handler).not.toContain('setContinueAvailable')
    const pagehide = functionBody(
      mainSource,
      "window.addEventListener('pagehide', () =>"
    )
    expect(pagehide).toContain('persistCurrentRun()')
    expect(pagehide).not.toContain('pendingContinue')
  })

  it('N-04 [S]: showResult 本体はスロット clear を含み、オーバーレイ生成より前に実行される (Issue #372)', () => {
    const show = showResultBody()
    expect(show).toContain('clearResumeSlot()')
    expect(show.indexOf('clearResumeSlot()')).toBeLessThan(
      show.indexOf('new ResultScene(')
    )
  })

  it('N-02 [S]: 保存サイトは {single 境界, battle 境界, visibilitychange, pagehide, exitGameToTitle} に限る (Issue #372)', () => {
    // persistCurrentRun() の出現は定義 1 + 上記 5 サイト (exit は
    // single / battle の 2 分岐で呼ぶため呼び出しは 6) ちょうど。
    expect(mainCode.match(/persistCurrentRun\(\)/g)).toHaveLength(7)
    // 境界フックは両シーンへ配線される。
    expect(mainSource).toContain('gameScene.onMoveBoundary = () =>')
    const battleCallbacks = functionBody(
      mainSource,
      'const battleScene = new BattleScene('
    )
    expect(battleCallbacks).toContain('onMoveBoundary: () =>')
    // saveResume の直接呼び出しは persist 本体内の 1 箇所だけ。
    expect(mainCode.match(/saveResume\(/g)).toHaveLength(1)
  })

  it('L-06 [S]: 復帰は候補を消費し (pendingContinue = null + 行を消す)、退出時の persist が新しい候補を立てる (Issue #372)', () => {
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    // 消費: 同じ候補で二重に入らないよう、開始前に候補を落とす。
    expect(resume).toContain('pendingContinue = null')
    expect(resume).toContain('titleScene.setContinueAvailable(false)')
    expect(resume.indexOf('pendingContinue = null')).toBeLessThan(
      resume.indexOf('switch (save.kind)')
    )
    // 再生成: 退出は persist 経由で新しい候補を立てる (T342-21/22 と対)。
    const exit = exitBody()
    expect(exit).toContain('persistCurrentRun()')
  })

  it('MUST-1 [S]: 復元は開始経路へ入る前に全 kind の status を paused へ正規化する (Issue #372 レビュー)', () => {
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    // 正規化は kind 分岐 (switch) より前 = initWithState / initWithStates
    // を含む全開始経路より前。URL ?state= 候補も single として同じ
    // 関数を通るため、ここで一緒に正規化される。
    expect(resume).toContain('normalizeResumeSaveStatusesToPaused(save)')
    expect(
      resume.indexOf('normalizeResumeSaveStatusesToPaused(save)')
    ).toBeLessThan(resume.indexOf('switch (save.kind)'))
  })

  it('L-07 [S]: 問題リンク開始時点ではスロットと候補を clear する (開始時点で clear する実装が正、Issue #372 レビュー判定 (a))', () => {
    const startProblem = functionBody(
      mainSource,
      'function startProblem(session: ProblemSession): void'
    )
    // startProblem はリンク開始・エディタ開始の共通入口で、開始時点で
    // clearResumeSlot() を呼ぶ。clearResumeSlot はスロット消去に加えて
    // 保留候補 (pendingContinue) も落とす。
    expect(startProblem).toContain('clearResumeSlot()')
    expect(startProblem.indexOf('clearResumeSlot()')).toBeLessThan(
      startProblem.indexOf('session.battle')
    )
    const clear = functionBody(mainSource, 'function clearResumeSlot(): void')
    expect(clear).toContain('clearResume()')
    expect(clear).toContain('pendingContinue = null')
  })

  it('N-07/N-08 [S]: スロットキーは amanuma:save:v1 のまま単一で、resume のバージョン定数は gameStateCodec と分離している (Issue #372)', () => {
    for (const source of Object.values(sources)) {
      expect(source).not.toContain('amanuma:save:v2')
    }
    expect(sources['./persistence/saveStorage.ts']).toContain(
      "SAVE_STORAGE_KEY = 'amanuma:save:v1'"
    )
    expect(sources['./persistence/resumeCodec.ts']).toContain(
      'RESUME_FORMAT_VERSION = 1'
    )
    expect(sources['./persistence/gameStateCodec.ts']).toContain(
      'GAME_STATE_FORMAT_VERSION = 3'
    )
  })
})

describe('main.ts の対戦開始配線 (Issue #147)', () => {
  it('TD147-20: startBattle は beginNewMatch → spawnInitialBlocks → initWithStates の順で呼ぶ', () => {
    // 順序が契約: シード引き直しは初期スポーンより前、初期スポーンは
    // 初期化 (空中フェーズ判定) より前。テキストレベルの固定であり、
    // 振る舞いの等価性はシーン側の TD147-03/08/09 が担保する。
    const body = functionBody(mainSource, 'function startBattle(): void')
    const iBegin = body.indexOf('battleScene.beginNewMatch()')
    const iSpawn = body.indexOf('battleScene.spawnInitialBlocks(s1, s2)')
    const iInit = body.indexOf('battleScene.initWithStates(s1, s2)')
    expect(iBegin).toBeGreaterThanOrEqual(0)
    expect(iSpawn).toBeGreaterThan(iBegin)
    expect(iInit).toBeGreaterThan(iSpawn)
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
const SCENE_KEYS = ['title', 'single', 'battle', 'result', 'options'] as const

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
    // switch より前に、独立した文として現れる。Issue #150 で右辺は
    // 純粋関数 boardVisibilityForScene の結果へ変わった (形の変更のみで、
    // 代入が setActiveScene の 1 箇所に集約される意図は不変)。
    expect(pre).toMatch(
      /^\s*gameScene\.board\.visible = boardVisibility\.single$/m
    )
    expect(pre).toMatch(/^\s*battleScene\.visible = boardVisibility\.battle$/m)
    // 両代入を含む区間 (boardVisibility の算出から代入まで) に if 文が
    // 無い = どちらの代入も条件付きでない。switch より前の領域全体では
    // Issue #150 の dismissResultOverlay ガード (key !== 'result') が
    // 唯一の if として存在するため、無条件性の検査は代入区間に限る。
    const assignSegment = pre.slice(pre.indexOf('const boardVisibility'))
    expect(assignSegment).not.toMatch(/\bif\s*\(/)
    // トグル形 (!….visible の読み書き) は存在しない。
    expect(mainSource).not.toMatch(/\.visible\s*=\s*!/)
    expect(mainSource).not.toMatch(
      /!\s*(gameScene\.board|battleScene|backButton)\.visible/
    )
  })

  it('T146-A3: A1 の式が作る 5 キーの真理値表 (title/single/battle/result/options)', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const boardRhs = assignmentRhs(body, 'gameScene.board.visible')
    const battleRhs = assignmentRhs(body, 'battleScene.visible')
    // Issue #150 以降、右辺は boardVisibilityForScene(key, resultBase) の
    // 結果そのものである (純粋関数が唯一の決定源)。ここではその配線を
    // 固定した上で、オーバーレイ土台が無い (null) 場合の真理値表が
    // Issue #146 の表と一致することを確認する。土台がある 'result' で
    // 土台盤面が見えるのは Issue #150 の意図的な拡張であり、
    // resultOverlay.test.ts の TC-150-25 が行列を固定している。
    expect(boardRhs).toBe('boardVisibility.single')
    expect(battleRhs).toBe('boardVisibility.battle')
    expect(body).toContain('boardVisibilityForScene(key, resultBase)')
    const table = Object.fromEntries(
      SCENE_KEYS.map(k => {
        const v = boardVisibilityForScene(k, null)
        return [k, [v.single, v.battle]]
      })
    )
    expect(table).toEqual({
      title: [false, false],
      single: [true, false],
      battle: [false, true],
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
      body.indexOf("case 'battle':")
    )
    const battleCase = body.slice(
      body.indexOf("case 'battle':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, battleCase]) {
      // cancel コールバックとして exitGameToTitle が渡される形を固定する
      // (BB134-S06 の包含チェックの拡張)。
      expect(sceneCase).toMatch(
        /attachInputs\(keyboard, touch, \(\) => \{[^}]*exitGameToTitle\(\)/
      )
    }
  })

  it('T146-C2: 対戦退出も同じ exitGameToTitle を使い、保存は single / battle 双方で遷移前に行われる (Issue #372 で拡大)', () => {
    const exitBody = functionBody(
      mainSource,
      'function exitGameToTitle(): void'
    )
    // Issue #372: single / battle 双方とも一時停止 → 保存の順で、
    // 遷移より前に行う。対戦専用の退出経路は存在しない。
    expect(exitBody).toContain("if (activeSceneKey === 'single') {")
    expect(exitBody).toContain("else if (activeSceneKey === 'battle') {")
    expect(exitBody).toContain('gameScene.pauseIfPlaying()')
    expect(exitBody).toContain('battleScene.pauseIfPlaying()')
    expect(exitBody.lastIndexOf('persistCurrentRun()')).toBeLessThan(
      exitBody.indexOf("setActiveScene('title')")
    )
    expect(mainCode).toContain(
      'function persistCurrentRun(): ResumeSave | null'
    )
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
      ['startBattle', 'function startBattle(): void'],
      // Issue #168: 棋譜リプレイの遷移も同じ対の規則に従う。
      ['showReplay', 'function showReplay(record: KifuRecord): void'],
    ]
    for (const [label, marker] of sites) {
      const { nav, active } = pairedKeys(functionBody(mainSource, marker))
      expect(nav.length, `${label}: navigateTo site`).toBeGreaterThan(0)
      expect(active, `${label}: paired keys`).toEqual(nav)
    }
    // Issue #372: 対戦レジュームの開始 (startBattleResume) も同じ対の
    // 規則に従う。引数型に波括弧を含むため、関数区間の切り出しで固定する。
    const resumeBattleBody = mainSource.slice(
      mainSource.indexOf('function startBattleResume('),
      mainSource.indexOf('function resumePendingContinue')
    )
    const resumePair = pairedKeys(resumeBattleBody)
    expect(resumePair.nav).toEqual(['battle'])
    expect(resumePair.active).toEqual(['battle'])
    // Issue #343: リプレイ離脱は exitReplayToResult が担い、ReplayScene
    // の onExit はそこへの委譲だけを持つ。結果保持時の復帰は土台ページ
    // (resultBase 変数) へ navigateTo するためキー文字リテラルの対に
    // ならず、ここだけ例外として形を固定する: リテラル nav は異常系
    // フォールバックの 'title' のみ、active は ['result', 'title']、
    // 加えて navigateTo(base) の変数遷移がある (詳細は T343-02)。
    expect(mainSource).toContain('onExit: () => exitReplayToResult()')
    const exitPair = pairedKeys(
      functionBody(mainSource, 'function exitReplayToResult(): void')
    )
    expect(exitPair.nav).toEqual(['title'])
    expect(exitPair.active).toEqual(['result', 'title'])
    expect(
      codeOnly(functionBody(mainSource, 'function exitReplayToResult(): void'))
    ).toContain('sceneManager.navigateTo(base)')
    // showResult 本体 (本体 + onTitle/onRestart コールバックを含む) の対。
    // Issue #150 で showResult は navigateTo('result') を呼ばなくなった
    // (リザルトは土台画面の上に重ね、カメラを動かさない) ため、nav は
    // onTitle の 'title' のみ、active は 'result' と 'title' になる。
    // 「result への遷移はカメラを動かさない」こと自体は BB150-S01 が固定する。
    const showPair = pairedKeys(showResultBody())
    expect(showPair.nav).toEqual(['title'])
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
    // コード全体の navigateTo 呼び出しは上記 13 箇所ちょうど (定義・コメント除く)。
    // 内訳: main 側 7 箇所 (bootstrap / exit / onBack / options /
    // startSingle / startBattle / result onTitle — Issue #150 で
    // showResult の navigateTo('result') が無くなった分だけ #146 時点の
    // 8 箇所から減っている) + 棋譜 (Issue #168) の showReplay 1 箇所 +
    // Issue #343 の exitReplayToResult 2 箇所 (結果復帰の
    // navigateTo(resultBase) と異常系フォールバックの
    // navigateTo('title')) + Issue #365 のあそびかた 2 箇所
    // (onTitleAction の 'howto' 遷移と HowToScene の onBack)
    // + Issue #372 の startBattleResume 1 箇所。
    expect(mainCode.match(/navigateTo\(/g)).toHaveLength(13)
    expect(mainCode.match(/setActiveScene\(/g)).toHaveLength(15)
    // 15 = 定義 1 + 呼び出し 14 (bootstrap / exit / onBack / options /
    // startSingle / startBattle / showResult 本体 / result onTitle /
    // showReplay / exitReplayToResult の 2 呼び出し + Issue #365 の
    // あそびかた 2 呼び出し (onTitleAction 'howto' / HowToScene onBack)
    // + Issue #372 の startBattleResume 1 呼び出し)。
  })

  it("T146-D1: onTitleAction の case 'options' が setActiveScene('options') + navigateTo('options') を持つ", () => {
    const body = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    const optionsCase = body.slice(
      body.indexOf("case 'options':"),
      body.indexOf("case 'continue':")
    )
    expect(optionsCase).toContain("setActiveScene('options')")
    expect(optionsCase).toContain("sceneManager.navigateTo('options')")
  })

  it("T146-D2: gameScene の終了コールバックは showResult 経由で、showResult が setActiveScene('result') を持つ (navigateTo('result') は Issue #150 で廃止)", () => {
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
    // Issue #150: リザルトは別ページへ遷移せず土台の盤面の上に重ねるため、
    // navigateTo('result') は呼ばない (BB150-S01 がコメント除去後の本体で固定)。
    expect(codeOnly(showBody)).not.toContain("navigateTo('result')")
  })

  it('T146-D3: 対戦の終了コールバック 4 つ全てが showResult( を呼ぶ', () => {
    // Issue #287: marker の引数括弧は prettier 整形後の形
    // (`(outcome) =>` → `outcome =>`) に追随させた。本ファイル内の
    // 他の `(outcome) =>` marker (P169-MN-12 / P200-MN-01 / M176-S01 /
    // M176-S02) も同じ理由で一括して替えてある。
    // 本体切り出しではなく marker 直後の区間に showResult( が
    // 現れることを固定する (本体の形に依存しない切り出し)。
    // 区間は 500 文字: Issue #200 の captured-outcome 前置き
    // (problemOutcome の捕捉行 + 説明コメント) 分を織り込む。
    for (const cb of [
      'onP1Win: outcome =>',
      'onP2Win: outcome =>',
      'onP1TimeAttackWin: outcome =>',
      'onP2TimeAttackWin: outcome =>',
    ]) {
      const i = mainSource.indexOf(cb)
      expect(i, cb).toBeGreaterThanOrEqual(0)
      expect(mainSource.slice(i, i + 500), cb).toContain('showResult(')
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

  it("T146-E2: startBattle は initWithStates の後に setActiveScene('battle') + navigateTo('battle')", () => {
    const body = functionBody(mainSource, 'function startBattle(): void')
    const iInit = body.indexOf('battleScene.initWithStates(s1, s2)')
    const iActive = body.indexOf("setActiveScene('battle')")
    const iNav = body.indexOf("sceneManager.navigateTo('battle')")
    expect(iInit).toBeGreaterThanOrEqual(0)
    expect(iActive).toBeGreaterThan(iInit)
    expect(iNav).toBeGreaterThan(iActive)
  })

  it('T146-E3/E4: showResult の onRestart は cleared/gameover/timeAttack を startSingle、それ以外を startBattle へ振り分ける', () => {
    const showBody = showResultBody()
    const onRestart = functionBody(showBody, 'onRestart: () =>')
    const iElse = onRestart.indexOf('else')
    expect(iElse).toBeGreaterThan(0)
    const ifBranch = onRestart.slice(0, iElse)
    expect(ifBranch).toContain("opts.kind === 'cleared'")
    expect(ifBranch).toContain("opts.kind === 'gameover'")
    expect(ifBranch).toContain("opts.kind === 'timeAttack'")
    expect(ifBranch).toContain('startSingle()')
    expect(onRestart.slice(iElse)).toContain('startBattle()')
  })

  it('T146-E5: resumePendingContinue は kind で分岐し、開始は startSingle / startBattleResume への委譲で、独自の navigateTo / visible 操作を持たない (Issue #372 で一般化)', () => {
    const body = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    expect(body).toContain("case 'single':")
    expect(body).toContain("case 'problemSingle':")
    expect(body).toContain("case 'battle':")
    expect(body).toContain("case 'problemBattle':")
    expect(body).toContain('startSingle(save.state)')
    expect(body).toContain('startBattleResume(save)')
    expect(body).not.toContain('navigateTo')
    expect(body).not.toMatch(/\.visible/)
  })

  it('T146-E6: startSingle( / startBattle( の呼び出し元は {beginRun, onTitleAction, resumePendingContinue, result onRestart} + 定義のみ', () => {
    // コメントを除いたコード全体での出現回数 (定義を含む)。
    // Issue #372: resumePendingContinue は single / problemSingle の
    // 2 分岐から startSingle を呼ぶため 6 (対戦側は startBattleResume
    // への委譲で、startBattle( の出現は従来通り 4)。
    expect(mainCode.match(/startSingle\(/g)).toHaveLength(6)
    expect(mainCode.match(/startBattle\(/g)).toHaveLength(4)
    const beginRun = functionBody(
      mainSource,
      "function beginRun(kind: 'single' | 'battle'"
    )
    expect(beginRun).toContain('startSingle()')
    expect(beginRun).toContain('startBattle()')
    const onTitleAction = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    expect(onTitleAction).toContain('startSingle()')
    expect(onTitleAction).toContain('startBattle()')
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    expect(resume).toContain('startSingle(save.state)')
    const showBody = showResultBody()
    const onRestart = functionBody(showBody, 'onRestart: () =>')
    expect(onRestart).toContain('startSingle()')
    expect(onRestart).toContain('startBattle()')
  })

  it('T146-E7: ゲーム内リスタート経路 (setRestartSource の build / createBattleRestartSource) は setActiveScene も visible 代入も持たない', () => {
    const startSingleBody = functionBody(
      mainSource,
      'function startSingle(restoreState?: GameState): void'
    )
    const build = functionBody(startSingleBody, 'build: () =>')
    expect(build).not.toContain('setActiveScene')
    expect(build).not.toMatch(/\.visible\s*=/)
    const battleSource = sources['./scenes/battleRestartSource.ts']
    expect(battleSource).toBeDefined()
    expect(battleSource).not.toContain('setActiveScene')
    expect(battleSource).not.toMatch(/\.visible\s*=/)
    // main.ts 側の配線もファクトリ呼び出しのみで visible を触らない。
    expect(mainSource).toContain(
      'createBattleRestartSource(() => buildStateFromCurrentPuzzle())'
    )
  })

  it('T146-F1/F2: setActiveScene の外で board/battle の visible を読み書き・退避するコードは無い (絶対代入のみが存在する)', () => {
    // 参照そのものが setActiveScene 内の代入 1 回ずつだけ (読み出し・退避・復元なし)。
    expect(mainCode.match(/gameScene\.board\.visible/g)).toHaveLength(1)
    expect(mainCode.match(/battleScene\.visible/g)).toHaveLength(1)
    expect(mainCode).not.toMatch(
      /(const|let|var)\s+\w+\s*=\s*(gameScene\.board|battleScene)\.visible/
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
    const iVisible = body.indexOf(
      'battleScene.visible = boardVisibility.battle'
    )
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

  it('T146-H1: 表示器レベルの visible 代入は無く、setActiveScene 内の .visible = の対象は backButton / gameScene.board / battleScene のみ', () => {
    expect(mainSource).not.toMatch(/(scoreDisplay|Display)\.visible\s*=/)
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const targets = [...body.matchAll(/([\w.]+)\.visible\s*=/g)].map(m => m[1])
    expect(targets.sort()).toEqual([
      'backButton',
      'battleScene',
      'gameScene.board',
    ])
  })

  it('T146-I1: setActiveScene の switch 前に backButton / board / battle / フッターの 4 つが無条件に並ぶ', () => {
    const pre = preSwitchBody()
    const iBack = pre.indexOf(
      "backButton.visible = key === 'single' || key === 'battle'"
    )
    const iBoard = pre.indexOf(
      'gameScene.board.visible = boardVisibility.single'
    )
    const iBattle = pre.indexOf('battleScene.visible = boardVisibility.battle')
    const iFooter = pre.indexOf(
      'setFooterMetaVisible(isFooterVisibleForScene(key))'
    )
    expect(iBack).toBeGreaterThanOrEqual(0)
    expect(iBoard).toBeGreaterThan(iBack)
    expect(iBattle).toBeGreaterThan(iBoard)
    expect(iFooter).toBeGreaterThan(iBattle)
    // 4 つの無条件代入が並ぶ区間 (backButton 代入以降) に if は無い。
    // 区間より前には Issue #150 の dismissResultOverlay ガードだけが
    // if として存在する (T146-A2 の注記参照)。
    expect(pre.slice(iBack)).not.toMatch(/\bif\s*\(/)
  })

  it('T146-I2: 統合真理値表 (back, B, V, footer): title→(F,F,F,T) / single→(T,T,F,F) / battle→(T,F,T,F) / result,options→(F,F,F,F)', () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const backRhs = assignmentRhs(body, 'backButton.visible')
    const boardRhs = assignmentRhs(body, 'gameScene.board.visible')
    const battleRhs = assignmentRhs(body, 'battleScene.visible')
    // Issue #150 以降、盤面側の右辺は boardVisibilityForScene の結果。
    // オーバーレイ土台が無い (null) 場合の表が Issue #146 の統合表と
    // 一致することを固定する (土台がある 'result' の拡張は TC-150-25)。
    expect(boardRhs).toBe('boardVisibility.single')
    expect(battleRhs).toBe('boardVisibility.battle')
    const table = Object.fromEntries(
      SCENE_KEYS.map(k => {
        const v = boardVisibilityForScene(k, null)
        return [
          k,
          [evalRhs(backRhs, k), v.single, v.battle, isFooterVisibleForScene(k)],
        ]
      })
    )
    expect(table).toEqual({
      title: [false, false, false, true],
      single: [true, true, false, false],
      battle: [true, false, true, false],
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
    expect(body.match(/battleScene\.visible =/g)).toHaveLength(1)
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
      body.indexOf("case 'battle':")
    )
    const battleCase = body.slice(
      body.indexOf("case 'battle':"),
      body.indexOf("case 'result':")
    )
    for (const sceneCase of [singleCase, battleCase]) {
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
    expect(startProblem).toContain('session.battle')
    expect(startProblem).toContain('startProblemBattle(session)')
    expect(startProblem).toContain('startProblemSingle(session)')

    const single = functionBody(
      mainSource,
      'function startProblemSingle(session: ProblemSession): void'
    )
    expect(single).toContain('pendingProblemSingle = { build, session }')
    expect(single).toContain("onTitleAction('single')")

    const battle = functionBody(
      mainSource,
      'function startProblemBattle(session: ProblemSession): void'
    )
    expect(battle).toContain(
      'pendingProblemBattle = { p1: b1.value, p2: b2.value, session }'
    )
    expect(battle).toContain("onTitleAction('battle')")

    // pendingProblem* は startSingle / startBattle の内部で消費される。
    const startSingle = functionBody(
      mainSource,
      'function startSingle(restoreState?: GameState): void'
    )
    expect(startSingle).toContain('const problemStart = pendingProblemSingle')
    const startBattle = functionBody(mainSource, 'function startBattle(): void')
    expect(startBattle).toContain('const problemStart = pendingProblemBattle')

    // 遷移呼び出しの総数は Issue #146 の T146-C5 固定と同一 (新規追加なし)。
    // 注: #150 のオーバーレイ化で navigateTo('result') が消えたため、
    // T146-C5 と同じく 7 (main 取り込み時に 8 → 7 へ追随)。
    // 注: #168 (棋譜リプレイ画面) 統合時に 9 / 11 へ再導出: 増分 +2 / +2 は
    // #169 の問題開始ではなく #168 の ReplayScene 遷移 (showReplay の
    // navigateTo('replay') / setActiveScene('replay') とリプレイからの
    // 戻り遷移) で、T146-C5 側の固定値 (9 / 11) と一致する。#169 自身の
    // 新規遷移が無いことは不変。
    // 注: #343 で 10 / 12 へ再導出: 増分 +1 / +1 はリプレイ離脱の
    // exitReplayToResult 化 (結果復帰 + フォールバックの 2 遷移が、
    // 旧 onExit の title 遷移 1 件と置き換わった差分) であり、#169 の
    // 問題開始経路の新規遷移ではない。
    // 注: #365 で 12 / 14 へ再導出: 増分 +2 / +2 はあそびかた画面の
    // 遷移 (onTitleAction の 'howto' と HowToScene の onBack) であり、
    // #169 の問題開始経路の新規遷移ではない。
    // 注: #372 で 13 / 15 へ再導出: 増分 +1 / +1 は対戦レジュームの
    // 開始 (startBattleResume) であり、#169 の問題開始経路の新規遷移
    // ではない (問題対戦の復元も開始は既存の対戦開始経路への委譲)。
    expect(mainCode.match(/navigateTo\(/g)).toHaveLength(13)
    expect(mainCode.match(/setActiveScene\(/g)).toHaveLength(15)
  })

  it('P169-MN-03 [S]: リンクからの問題開始は problemLink !== null ガードの中でのみ起きる', () => {
    const block = problemLinkGuardBlock()
    expect(block).toContain('startProblem(problemLink.session)')
    // `startProblem(problemLink.session)` の出現はガード内 1 箇所だけ。
    expect(
      mainCode.match(/startProblem\(problemLink\.session\)/g)
    ).toHaveLength(1)
    const guardStart = mainCode.indexOf('if (problemLink !== null)')
    const callAt = mainCode.indexOf('startProblem(problemLink.session)')
    expect(callAt).toBeGreaterThan(guardStart)
  })

  it('P169-MN-04 [S]: beginRun は clearProblemSession を呼び、その本体が目標・お邪魔・ソースを通常状態へ戻す', () => {
    const beginRun = functionBody(
      mainSource,
      "function beginRun(kind: 'single' | 'battle', selection: RunSelection): void"
    )
    expect(beginRun).toContain('clearProblemSession()')

    const clear = functionBody(
      mainSource,
      'function clearProblemSession(): void'
    )
    expect(clear).toContain('gameScene.setProblemGoal(null)')
    expect(clear).toContain('battleScene.setProblemGoal(null)')
    expect(clear).toContain('battleScene.setGarbageEnabled(true)')
    expect(clear).toContain('gameScene.setSeededSources({})')
    expect(clear).toContain('battleScene.setSeededSources({}, {})')
  })

  it('P169-MN-05 [S]: パネルの getSeed は セッション → single state → battle p1 state の順で解決し、getShareUrl はセッションがあるときだけリンクを作る', () => {
    const getSeedAt = mainSource.indexOf('getSeed: () =>')
    expect(getSeedAt).toBeGreaterThanOrEqual(0)
    const getSeedBody = mainSource.slice(getSeedAt, getSeedAt + 300)
    const iSession = getSeedBody.indexOf('currentProblemSession?.problem.seed')
    const iSingle = getSeedBody.indexOf('gameScene.getState()?.seed')
    const iBattle = getSeedBody.indexOf('battleScene.p1.getState()?.seed')
    expect(iSession).toBeGreaterThanOrEqual(0)
    expect(iSingle).toBeGreaterThan(iSession)
    expect(iBattle).toBeGreaterThan(iSingle)

    const getShareAt = mainSource.indexOf('getShareUrl: () =>')
    expect(getShareAt).toBeGreaterThanOrEqual(0)
    const getShareBody = mainSource.slice(getShareAt, getShareAt + 300)
    expect(getShareBody).toContain('currentProblemSession !== null')
    expect(getShareBody).toContain(
      'buildProblemUrl(window.location.href, currentProblemSession)'
    )
  })

  it('P169-MN-06 [S]: 問題終了は棋譜記録 (makeProblemKifu + serializeProblemKifu) と情報ブロック (info) へ配線される', () => {
    const singleEnd = functionBody(
      mainSource,
      'gameScene.onProblemEnd = (outcome): void =>'
    )
    expect(singleEnd).toContain(
      "recordProblemKifu('single', gameScene.board.getLockedMoves(), outcome)"
    )
    // Issue #228: スラッシュ複合行 (detailText) は廃止され、手数・
    // スコア・経過時間は情報ブロックの構造化データとして渡す。
    expect(singleEnd).toContain('info: {')
    expect(singleEnd).toContain('moves: outcome.movesUsed')
    expect(singleEnd).toContain('score: outcome.score')
    expect(singleEnd).toContain(
      'elapsedMs: gameScene.getState()?.elapsedMs ?? null'
    )
    expect(singleEnd).not.toContain('detailText')
    // detailText の配線は main.ts のどこにも残っていない。
    expect(mainCode).not.toContain('detailText:')

    const record = functionBody(mainSource, 'function recordProblemKifu(')
    expect(record).toContain(
      'makeProblemKifu(currentProblemSession.problem, moves, outcome)'
    )
    expect(record).toContain('serializeProblemKifu(kifu)')

    // 対戦側は勝敗側ではなく「終了した側」の盤面の手リストから記録する。
    const battleEnd = functionBody(
      mainSource,
      'onProblemEnd: (side, outcome) =>'
    )
    expect(battleEnd).toContain(
      "(side === 'p1' ? battleScene.p1 : battleScene.p2).getLockedMoves()"
    )
  })

  it('P169-MN-07 [S]: ResultScene の onRestart はセッション中は同じ問題を再開始し、single / battle のリスタート構築は buildGameStateFromProblem を使う', () => {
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
    // Issue #372: リスタート再構築は開始経路の problemStart か復元が
    // 保持した singleProblemDef から問題定義を取り、同じ純粋関数で作る。
    expect(startSingle).toContain('problemStart?.session.problem')
    expect(startSingle).toContain('buildGameStateFromProblem(problemDef)')
    // 対戦側の再構築は installBattleRestartSource に集約された。
    const install = functionBody(
      mainSource,
      'function installBattleRestartSource('
    )
    expect(install).toContain('buildGameStateFromProblem(problem)')
  })

  it('P169-MN-08 [S]: resumePendingContinue は kind で分岐し、非 problem 系では clearProblemSession、problem 系では sessionFromProblem で再構築する (Issue #372 で一般化)', () => {
    const resume = functionBody(
      mainSource,
      'function resumePendingContinue(): void'
    )
    // 非 problem 系: beginRun を経由しない再開経路でも、通常開始と
    // 同じく問題セッション (目標 + シード付きソース) をクリアしてから
    // 再開する (レビュー MUST-2)。
    expect(resume).toContain('clearProblemSession()')
    expect(resume.indexOf('clearProblemSession()')).toBeLessThan(
      resume.indexOf('startSingle(save.state)')
    )
    // problem 系: セッションを再構築してから開始経路へ入る。
    expect(resume).toContain('sessionFromProblem(save.problem)')
    expect(resume).toContain('buildRestoredProblemSources(')
  })

  it('P169-MN-09 [S]: 全保存サイトは共通 persist を通り、問題セッション中も problem variant として保存する (Issue #372 で全停止ガードを撤廃)', () => {
    const build = functionBody(
      mainSource,
      'function buildCurrentResumeSave(): ResumeSave | null'
    )
    // 旧 SHOULD-6 の「問題セッション中は書かない」ガードは存在しない。
    expect(build).not.toContain('if (currentProblemSession !== null) return')
    // 問題セッション中は problem 付き variant を構築する。
    expect(build).toContain("kind: 'problemSingle'")
    expect(build).toContain("kind: 'problemBattle'")
    expect(build).toContain("kind: 'single'")
    expect(build).toContain("kind: 'battle'")
    // 終端は保存せず clear に倒す。
    expect(build).toContain('clearResumeSlot()')
    // saveResume の直接呼び出しは persistCurrentRun 内の 1 箇所だけ
    // (共通入口を素通りする保存経路は無い)。サイト総覧は N-02 が固定。
    expect(mainCode.match(/saveResume\(/g)).toHaveLength(1)
    // 一時停止は保存に阻まれない: pauseIfPlaying は persist の外
    // (exitGameToTitle の各分岐) で保存より前に呼ばれる。
    const exit = functionBody(mainSource, 'function exitGameToTitle(): void')
    expect(exit).toContain('gameScene.pauseIfPlaying()')
    expect(exit.indexOf('gameScene.pauseIfPlaying()')).toBeLessThan(
      exit.indexOf('persistCurrentRun()')
    )
    const persist = functionBody(
      mainSource,
      'function persistCurrentRun(): ResumeSave | null'
    )
    expect(persist).not.toContain('pauseIfPlaying')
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

  it('P169-MN-11 [S]: startBattle は問題開始時に使い捨てのお題ビルドを作らない (レビュー NIT-9)', () => {
    const startBattle = functionBody(mainSource, 'function startBattle(): void')
    const ifAt = startBattle.indexOf('if (problemStart) {')
    expect(ifAt).toBeGreaterThanOrEqual(0)
    const problemBranch = braceMatch(
      startBattle,
      startBattle.indexOf('{', ifAt)
    )
    expect(problemBranch).toContain('s1 = problemStart.p1.state')
    expect(problemBranch).toContain('s2 = problemStart.p2.state')
    expect(problemBranch).not.toContain('buildStateFromCurrentPuzzle')
  })

  it('P169-MN-12 [S]: 対戦問題の成功は TimeAttackWin 経由でも情報ブロック (battleResultInfo) + 棋譜で表示される (レビュー SHOULD: #172 由来の表示欠落)', () => {
    // BattleScene.handleProblemEnd は問題成功を handleTimeAttackWin へ
    // 流し、そちらは onP*Win より onP*TimeAttackWin を優先する。よって
    // 問題の情報ブロック配線は TimeAttackWin 側にも無ければ結果に出ない
    // (失敗経路の onP*Win 側だけでは不十分)。
    const p1 = functionBody(mainSource, 'onP1TimeAttackWin: outcome =>')
    expect(p1).toContain("battleScene.finishKifu(0, 'timeAttack')")
    expect(p1).toContain('outcome ?? lastProblemOutcome')
    // Issue #228: detailText ではなく battleResultInfo 経由で両者の
    // TIME / SCORE / MOVES を渡し、決着側の手数 / スコアは
    // battleResultInfo 内で outcome が上書きする。
    expect(p1).toContain('info: battleResultInfo(problemOutcome, 0)')
    expect(p1).toContain("kind: 'win'")
    expect(p1).not.toContain('detailText')

    const p2 = functionBody(mainSource, 'onP2TimeAttackWin: outcome =>')
    expect(p2).toContain("battleScene.finishKifu(1, 'timeAttack')")
    expect(p2).toContain('outcome ?? lastProblemOutcome')
    expect(p2).toContain('info: battleResultInfo(problemOutcome, 1)')
    expect(p2).toContain("kind: 'lose'")
    expect(p2).not.toContain('detailText')
  })

  it('P200-MN-01 [REG]: 対戦問題の M1 捕捉は onP1Win / onP2Win でも決着側 outcome を優先し、battleResultInfo の上書きで反映される', () => {
    // P169-MN-12 が TimeAttackWin 側で固定した captured-outcome の形
    // (Issue #200 レビュー M1) が、通常の Win ハンドラ側にも同じく
    // あることを固定する (ラウンド2 レビュー NIT-1)。
    const p1 = functionBody(mainSource, 'onP1Win: outcome =>')
    expect(p1).toContain('outcome ?? lastProblemOutcome')
    expect(p1).toContain('info: battleResultInfo(problemOutcome, 0)')

    const p2 = functionBody(mainSource, 'onP2Win: outcome =>')
    expect(p2).toContain('outcome ?? lastProblemOutcome')
    expect(p2).toContain('info: battleResultInfo(problemOutcome, 1)')

    // battleResultInfo 本体 (N12): 2 プレイヤー分を同じ形で組み立て、
    // 問題由来の決着では勝者エントリの score / moves だけを outcome で
    // 上書きし、elapsedMs は盤面側の値を保持する。
    const infoStart = mainSource.indexOf('function battleResultInfo(')
    expect(infoStart).toBeGreaterThanOrEqual(0)
    const infoBody = mainSource.slice(infoStart, infoStart + 1200)
    expect(infoBody).toContain('const players: ResultInfoEntry[]')
    expect(infoBody).toContain('board.getMovesUsed()')
    expect(infoBody).toContain('battleScene.p1')
    expect(infoBody).toContain('battleScene.p2')
    expect(infoBody).toContain('if (problemOutcome !== null)')
    expect(infoBody).toContain('players[winnerIndex] = {')
    expect(infoBody).toContain('elapsedMs: players[winnerIndex].elapsedMs')
    expect(infoBody).toContain('score: problemOutcome.score')
    expect(infoBody).toContain('moves: problemOutcome.movesUsed')
    expect(infoBody).toContain('return { players }')
  })

  it('P200-MN-02 [S]: パネルの getGoalLabel は problemGoalLabelKey で辞書キーを決め、t(label.key, label.params) で文言を引く', () => {
    // 目標ラベルの文言は辞書経由で現在の言語から引く (Issue #200)。
    // 目標種別 → 辞書キーの対応そのものは problemGoalLabelKey 側の
    // テストが担い、ここでは main.ts の配線の形だけを固定する。
    const getGoalLabel = functionBody(mainSource, 'getGoalLabel: () =>')
    expect(getGoalLabel).toContain('problemGoalLabelKey(')
    expect(getGoalLabel).toContain('t(label.key, label.params)')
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
    expect(
      openAt,
      `open marker not found: ${openMarker}`
    ).toBeGreaterThanOrEqual(0)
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

  /**
   * ブロックコメントと行コメントを除去する (散文中の言及を呼び出しと誤認しないため)。
   *
   * 文字列リテラル ('...' / "..." / `...`) の中は走査をスキップし、その
   * 中に現れる `//` や `/*` をコメント開始と誤認しない (Issue #150
   * レビュー N3)。エスケープ (`\'` 等) は 2 文字まとめて読み飛ばす。
   */
  function stripComments(body: string): string {
    let out = ''
    let i = 0
    while (i < body.length) {
      const ch = body[i]
      const next = body[i + 1]
      if (ch === '/' && next === '/') {
        // 行コメント: 改行まで読み飛ばす (改行自体は残す)。
        while (i < body.length && body[i] !== '\n') i++
      } else if (ch === '/' && next === '*') {
        // ブロックコメント: 終端まで読み飛ばす。
        i += 2
        while (i < body.length && !(body[i] === '*' && body[i + 1] === '/')) {
          i++
        }
        i += 2
      } else if (ch === "'" || ch === '"' || ch === '`') {
        // 文字列リテラルはそのまま写し、中身をコメントとして扱わない。
        const quote = ch
        out += ch
        i++
        while (i < body.length && body[i] !== quote) {
          if (body[i] === '\\') {
            out += body.slice(i, i + 2)
            i += 2
          } else {
            out += body[i]
            i++
          }
        }
        if (i < body.length) {
          out += body[i]
          i++
        }
      } else {
        out += ch
        i++
      }
    }
    return out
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

  it('BB150-S03: オーバーレイの破棄は dismissResultOverlay に集約され、showResult の冒頭と setActiveScene の非 result / 非 replay 遷移で呼ばれる (replay は Issue #343 の往復保持で例外)', () => {
    const showBody = showResultBody()
    // 冒頭 (ResultScene 生成より前) で前回のオーバーレイを破棄する。
    expect(showBody.indexOf('dismissResultOverlay()')).toBeGreaterThanOrEqual(0)
    expect(showBody.indexOf('dismissResultOverlay()')).toBeLessThan(
      showBody.indexOf('new ResultScene(')
    )
    // setActiveScene は result / replay 以外への遷移で必ず破棄する
    // (replay は Issue #343 の結果往復保持のため例外)。
    const setActiveBody = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(setActiveBody).toContain(
      "if (key !== 'result' && key !== 'replay') dismissResultOverlay()"
    )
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
    expect(body).toContain('battleScene.visible = boardVisibility.battle')
  })

  it('BB150-S05: refreshLayout はレイアウト判定に土台シーン基準のキーを渡し、ResultScene へも適用する', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    expect(body).toContain('layoutModeForScene(')
    expect(body).toContain(
      'layoutSceneKeyForResult(activeSceneKey, resultBase)'
    )
    // 土台基準のキーは layoutModeForScene の引数として渡される。
    expect(
      body.indexOf('layoutSceneKeyForResult(activeSceneKey, resultBase)')
    ).toBeLessThan(body.indexOf('resultScene?.applyLayout('))
    expect(body).toContain('resultScene?.applyLayout(')
  })

  it('BB150-S06: showResult は再入時に前回の土台を保持する (dismiss で resultBase を失わない)', () => {
    // Issue #150 レビュー S1: dismissResultOverlay() は resultBase を
    // null へ戻すため、土台の再計算を破棄後に行うと 'result' 経由では
    // resultOverlayBaseFor が 'single' へ倒れ、対戦のリザルトが
    // シングル盤面の上に付け替わってしまう。破棄より前に前回の土台を
    // 控え、再計算ではそれを優先することを固定する。
    const body = stripComments(showResultBody())
    expect(body).toContain(
      "const previousBase = activeSceneKey === 'result' ? resultBase : null"
    )
    expect(body.indexOf('const previousBase')).toBeLessThan(
      body.indexOf('dismissResultOverlay()')
    )
    expect(body).toContain(
      'const base = previousBase ?? resultOverlayBaseFor(activeSceneKey)'
    )
  })

  it('BB150-S07: stripComments は文字列リテラル内の // や /* をコメントとして除去しない', () => {
    // Issue #150 レビュー N3: 文字列中のコメント開始記号はリテラル
    // の一部として残り、実コメントだけが除去されることを固定する。
    const sample = [
      "const url = 'https://example.com//path' // 実コメント",
      'const marker = "/* not a comment */"',
      'call(url, marker) /* 実ブロック */',
      // エスケープされたクォートで文字列が閉じたと誤認せず、その後の
      // // はリテラルの一部として残り、実コメントだけが除去される。
      "const escaped = 'it\\'s // inside string' // 実コメント2",
      // テンプレートリテラル内の // もコメント開始と誤認しない。
      'const tpl = `tpl // inside template` // 実コメント3',
    ].join('\n')
    const stripped = stripComments(sample)
    expect(stripped).toContain("'https://example.com//path'")
    expect(stripped).toContain('"/* not a comment */"')
    expect(stripped).toContain('call(url, marker)')
    expect(stripped).toContain("'it\\'s // inside string'")
    expect(stripped).toContain('`tpl // inside template`')
    expect(stripped).not.toContain('実コメント')
    expect(stripped).not.toContain('実ブロック')
    expect(stripped).not.toContain('実コメント2')
    expect(stripped).not.toContain('実コメント3')
  })
})

describe('main.ts の手数リザルト配線 (Issue #176)', () => {
  /** marker から次の marker までの区間を切り出す。 */
  function section(source: string, from: string, to: string): string {
    const start = source.indexOf(from)
    expect(start, `marker not found: ${from}`).toBeGreaterThanOrEqual(0)
    const end = source.indexOf(to, start + from.length)
    expect(end, `marker not found: ${to}`).toBeGreaterThan(start)
    return source.slice(start, end)
  }

  it('M176-S01: 対戦の勝敗 (onP1Win / onP2Win) は両者の手数を情報ブロック (battleResultInfo) で渡す', () => {
    const p1Win = section(
      mainSource,
      'onP1Win: outcome => {',
      'onP2Win: outcome => {'
    )
    const p2Win = section(mainSource, 'onP2Win: outcome => {', 'onKifuRecord')
    // Issue #228: 両者の手数の併記はスラッシュ複合行 (detailText) では
    // なく、プレイヤーごとの情報ブロックとして渡す。
    expect(p1Win).toContain('showResult({')
    expect(p1Win).toContain('info: battleResultInfo(problemOutcome, 0)')
    expect(p1Win).not.toContain('detailText')
    expect(p2Win).toContain('showResult({')
    expect(p2Win).toContain('info: battleResultInfo(problemOutcome, 1)')
    expect(p2Win).not.toContain('detailText')
    // 両者の手数は battleResultInfo が各盤面の getMovesUsed から取る。
    const infoStart = mainSource.indexOf('function battleResultInfo(')
    const infoBody = mainSource.slice(infoStart, infoStart + 1200)
    expect(infoBody).toContain('moves: board.getMovesUsed()')
    // detailText の配線は main.ts 全体に残っていない。
    expect(mainCode).not.toContain('detailText:')
    expect(mainCode).not.toContain('battleScoreAttackDetailText(')
  })

  it('M176-S01b: 廃止された battleScoreAttackDetailText と複合行の辞書キー (battleMovesDetail / problemDetail / replayStep / replayInitialStep) は src の本番ソース全体に存在しない (Issue #228 レビュー修正: 不在の固定)', () => {
    for (const [path, code] of Object.entries(sources)) {
      expect(code, path).not.toContain('battleScoreAttackDetailText')
      expect(code, path).not.toContain('battleMovesDetail')
      expect(code, path).not.toContain('problemDetail')
      expect(code, path).not.toContain('replayInitialStep')
      expect(code, path).not.toContain('replayStep')
    }
  })

  it('M176-S02: 手数は情報ブロック (info) で渡し、シングルは board の手数、showResult は info を ResultScene へ転送する', () => {
    // 対戦: 両ハンドラとも battleResultInfo 経由で両者の手数を渡す
    // (勝者だけの手数という形は Issue #228 で廃止)。
    const p1Win = section(
      mainSource,
      'onP1Win: outcome => {',
      'onP2Win: outcome => {'
    )
    expect(p1Win).toContain('info: battleResultInfo(problemOutcome, 0)')
    const p2Win = section(mainSource, 'onP2Win: outcome => {', 'onKifuRecord')
    expect(p2Win).toContain('info: battleResultInfo(problemOutcome, 1)')

    // シングル: onGameOver と onTimeAttackComplete が情報ブロックの
    // 1 件エントリとして board の手数を渡す (出現は合計 2 回)。
    const onGameOver = section(
      mainSource,
      'gameScene.onGameOver = ',
      'gameScene.onTimeAttackComplete = '
    )
    expect(onGameOver).toContain('info: {')
    expect(onGameOver).toContain('moves: gameScene.board.getMovesUsed()')
    const onTimeAttack = section(
      mainSource,
      'gameScene.onTimeAttackComplete = ',
      'gameScene.onProblemEnd = '
    )
    expect(onTimeAttack).toContain('info: {')
    expect(onTimeAttack).toContain('moves: gameScene.board.getMovesUsed()')
    expect(
      mainSource.split('moves: gameScene.board.getMovesUsed()')
    ).toHaveLength(3)

    // showResult は受け取った info を ResultScene の options へ転送する
    // (ResultScene 生成箇所までの区間で固定する)。旧来のスカラー
    // (moves 等) の転送は互換経路として残る。
    const showResultHead = section(
      mainSource,
      'function showResult(opts: {',
      'resultScene = new ResultScene({'
    )
    const construction = section(
      mainSource,
      'resultScene = new ResultScene({',
      'onRestart: () => {'
    )
    expect(showResultHead).toContain('moves?: number')
    expect(showResultHead).toContain('info?: { players: ResultInfoEntry[] }')
    expect(construction).toContain('moves: opts.moves,')
    expect(construction).toContain('info: opts.info,')
  })
})

describe('main.ts 解あり検証の配線 (Issue #175)', () => {
  it('P175-MN-01 [S]: getVerificationLabel は検証記録のある問題でのみ「解あり検証済み」を返す', () => {
    const start = mainSource.indexOf('getVerificationLabel')
    expect(start).toBeGreaterThanOrEqual(0)
    const snippet = mainSource.slice(start, start + 240)
    expect(snippet).toContain(
      'currentProblemSession?.problem.verification !== undefined'
    )
    // Issue #203: 文言は辞書経由で引く (ja のリテラル文言そのものは
    // i18n.test.ts の I18N-04 が固定)。
    expect(snippet).toContain("t('verifiedLabel')")
    expect(snippet).toContain(': null')
  })

  it('P175-MN-02 [S]: verifyStartedProblem は 2 つの開始経路 (単一エディタの onStartProblem と問題リンク、Issue #267) から呼ばれ、検証済みでは早期 return し、セッション差し替えをガードする', () => {
    // 呼び出し側: 単一エディタの onStartProblem ハンドラと問題リンクの
    // 2 経路だけ (旧貼り付け経路の parsed.value 呼び出しは #267 で消滅)。
    expect(mainSource).not.toContain('verifyStartedProblem(parsed.value)')
    expect(mainSource).toContain('verifyStartedProblem(problem)')
    expect(mainSource).toContain(
      'verifyStartedProblem(problemLink.session.problem)'
    )
    // 出現は定義 1 + 呼び出し 2 のちょうど 3 回。
    expect(mainSource.match(/verifyStartedProblem\(/g)).toHaveLength(3)
    const body = functionBody(mainSource, 'function verifyStartedProblem')
    // 検証記録を持つ問題ではソルバーを走らせない。
    expect(body).toContain('if (problem.verification !== undefined) return')
    // 検証中に別セッションへ移っていたら差し替えない。
    expect(body).toContain('currentProblemSession?.problem !== problem')
    // 検証済みになったらパネル表示を更新する。
    expect(body).toContain('problemPanel?.refresh()')
  })

  it('P175-MN-03 [S]: verifyStartedProblem の promise 連鎖は rejection を処理し、同一問題の並行検証を抑える (N2/N3)', () => {
    const body = functionBody(mainSource, 'function verifyStartedProblem')
    // N2: 連鎖の順序は .then → .catch → .finally で、未処理
    // rejection を残さない (失敗時は静かに未検証のままにする)。
    // .catch が同じ連鎖に属することは、この順序で固定する。
    const thenIdx = body.indexOf('.then(')
    const catchIdx = body.indexOf('.catch(')
    const finallyIdx = body.indexOf('.finally(')
    expect(thenIdx).toBeGreaterThanOrEqual(0)
    expect(catchIdx).toBeGreaterThan(thenIdx)
    expect(finallyIdx).toBeGreaterThan(catchIdx)
    // N3: 検証中の問題は Set で追跡し、同じ問題オブジェクトへの
    // 並行起動を skip する。完了時 (成否によらず) には除去する。
    expect(mainSource).toContain(
      'const problemsVerifying = new Set<ProblemDefinition>()'
    )
    expect(body).toContain('if (problemsVerifying.has(problem)) return')
    expect(body).toContain('problemsVerifying.add(problem)')
    // 除去は .finally(...) ブロックの中で行われること (関数内の
    // どこかにあるだけでは足りない)。finally は連鎖の末尾なので、
    // .finally( 以降の部分文字列がそのブロックに相当する。
    const finallyBlock = body.slice(finallyIdx)
    expect(finallyBlock).toContain('problemsVerifying.delete(problem)')
    expect(body.indexOf('problemsVerifying.delete(')).toBeGreaterThan(
      finallyIdx
    )
  })
})

describe('タイトル再構成の静的ガード (T112, Issue #112/#113)', () => {
  const titleSceneSource = sources['./scenes/TitleScene.ts']
  const platesSource = sources['./assets/plates.ts']

  it('T112-10: 「終了」アクションは型にも分岐にもメニュー画像種別にも存在しない', () => {
    // 散文コメントには廃止の説明として「終了」が正当に現れるため、
    // 本ファイル冒頭の流儀どおり禁止するのは文字列リテラルとしての使用。
    expect(titleSceneSource).not.toContain("'exit'")
    expect(titleSceneSource).not.toContain("'終了'")
    // TitleAction の型宣言は 6 値ちょうど (problem は Issue #187、
    // howto は Issue #365)。
    // Issue #287: prettier が宣言を複数行へ折り返すため、宣言全体
    // (次の空行まで) を切り出し空白を 1 行形へ正規化してから比べる。
    const typeDecl = (source: string, marker: string): string => {
      const start = source.indexOf(marker)
      expect(start, marker).toBeGreaterThanOrEqual(0)
      const end = source.indexOf('\n\n', start)
      // 終端 (宣言の次の空行) が無ければ slice(start, -1) で末尾が
      // 静かに落ちてしまうため、切り出し前に明示的に失敗させる。
      expect(end, `${marker} の宣言終端 (空行) が見つからない`).toBeGreaterThan(
        start
      )
      return source
        .slice(start, end)
        .replace(/\s+/g, ' ')
        .replace('= | ', '= ')
        .trim()
    }
    expect(typeDecl(titleSceneSource, 'export type TitleAction')).toBe(
      "export type TitleAction = 'single' | 'battle' | 'problem' | 'options' | 'continue' | 'howto'"
    )
    // main の振り分けにも exit 分岐は無い。
    const body = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    expect(body).not.toContain("case 'exit'")
    // plates の TitleMenuKind にも exit は無く、URL 表は言語ごとに 6 種ちょうど
    // (howto は Issue #365)。
    expect(typeDecl(platesSource, 'export type TitleMenuKind')).toBe(
      "export type TitleMenuKind = 'continue' | 'single' | 'battle' | 'problem' | 'options' | 'howto'"
    )
    const urlsBody = functionBody(platesSource, 'const TITLE_MENU_URLS')
    for (const lang of ['ja', 'en'] as const) {
      const start = urlsBody.indexOf(`${lang}: {`)
      expect(start).toBeGreaterThanOrEqual(0)
      const end = urlsBody.indexOf('}', start)
      const keys = [...urlsBody.slice(start, end).matchAll(/(\w+):/g)]
        .map(m => m[1])
        .filter(k => k !== lang)
      expect(keys).toEqual([
        'continue',
        'single',
        'battle',
        'problem',
        'options',
        'howto',
      ])
    }
  })

  it('T112-13: つづきから候補は bootPlan から pendingContinue へ渡り、その後に setContinueAvailable へ反映される', () => {
    expect(mainSource).toContain(
      'titleScene.setContinueAvailable(pendingContinue !== null)'
    )
    expect(mainSource).toContain('pendingContinue = bootPlan.pendingContinue')
    expect(
      mainSource.indexOf('pendingContinue = bootPlan.pendingContinue')
    ).toBeLessThan(
      mainSource.indexOf(
        'titleScene.setContinueAvailable(pendingContinue !== null)'
      )
    )
  })
})

describe('main.ts のゲーム盤面プレート配線 (T111, Issue #111)', () => {
  it('T111-D1: ステージ backdrop は getEnvTexture から作らず、ゲームプレート getter で初期化する', () => {
    // main.ts の範囲だけを固定する: OptionsScene は設定画面の背景として
    // env を正当に使い続けるが、それは別ファイルの話。
    expect(mainSource).not.toContain('getEnvTexture')
    expect(mainSource).not.toMatch(/\benvTex\b/)
    // 初期 backdrop はゲームプレート (横長指定: getter のフォールバックで
    // どちらか 1 点でもあれば成立する) から作る。
    expect(mainSource).toContain("getGameRoomTexture('landscape')")
    expect(mainSource).toContain('backdrop = new Sprite(initialGameTex)')
  })

  it('T111-D2: refreshLayout のプレート再選択は layoutMode 変数を消費し、window 寸法から向きを引き直さない', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    expect(body).toContain('getGameRoomTexture(layoutMode)')
    // 向きの再判定 (layoutModeForWindow(window.innerWidth, …) のような
    // 引き直し) で getter を呼ばないことを固定する。これは対戦 =
    // 縦長ウィンドウでも横長ビューというケースを固定するため:
    // layoutMode は layoutModeForScene が土台シーン基準で決めた値で、
    // window の素の縦横で引き直すと対戦で縦長プレートに化ける。
    expect(body).not.toMatch(/getGameRoomTexture\(\s*layoutModeForWindow\(/)
    expect(body).not.toMatch(/getGameRoomTexture\(\s*window\.innerWidth/)
  })

  it('T111-D3: refreshLayout の cover は選択中テクスチャの寸法から計算し、位置はビュー中心', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    // cover スケールは実際に選ばれたテクスチャ (gameTex) の幅・高さから。
    expect(body).toContain('viewW / gameTex.width')
    expect(body).toContain('viewH / gameTex.height')
    expect(body).toContain('backdrop.scale.set(coverScale)')
    expect(body).toContain('backdrop.x = viewW / 2')
    expect(body).toContain('backdrop.y = viewH / 2')
    // テクスチャが差し替わったときだけ代入する形もあわせて固定する。
    expect(body).toContain('if (backdrop.texture !== gameTex)')
    expect(body).toContain('backdrop.texture = gameTex')
  })

  it('T111-D4: 初期 backdrop は initialGameTex の null ガード内でのみ生成される (両プレート失敗時は backdrop なし)', () => {
    // ガードを消すと両ゲームプレート失敗時に null テクスチャで
    // Sprite を作ってしまうため、ガードと生成が一体であることを
    // 連続したソース文字列で固定する。
    expect(mainSource).toContain(
      "const initialGameTex = getGameRoomTexture('landscape')"
    )
    expect(mainSource).toContain('let backdrop: Sprite | null = null')
    expect(mainSource).toContain(
      'if (initialGameTex) {\n    backdrop = new Sprite(initialGameTex)'
    )
    // ガードの外で backdrop を生成していないこともあわせて固定する:
    // Sprite 生成は上記の 1 箇所だけ。
    expect(mainSource.match(/new Sprite\(initialGameTex\)/g)).toHaveLength(1)
  })

  it('T111-D5: refreshLayout は gameTex の null ガード内でのみ backdrop を再スケールする (再選択が null なら stale な再スケールなし)', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    // ガードを消すと再選択が null のときに null テクスチャの寸法で
    // cover を計算してしまうため、取得直後のガードと、その内側でのみ
    // テクスチャ差し替え / cover 計算が起きることを固定する。
    expect(body).toContain(
      'const gameTex = getGameRoomTexture(layoutMode)\n      if (gameTex) {'
    )
    const guardIdx = body.indexOf('if (gameTex) {')
    expect(guardIdx).toBeGreaterThanOrEqual(0)
    expect(body.indexOf('backdrop.texture = gameTex')).toBeGreaterThan(guardIdx)
    expect(body.indexOf('backdrop.scale.set(coverScale)')).toBeGreaterThan(
      guardIdx
    )
    // cover 計算もガードの内側だけ: gameTex の寸法参照はガード以降。
    expect(body.indexOf('viewW / gameTex.width')).toBeGreaterThan(guardIdx)
    expect(body.indexOf('viewH / gameTex.height')).toBeGreaterThan(guardIdx)
  })

  it('T111-E2: backdrop の再選択ブロックはシーンキーの条件分岐にネストされていない', () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    const idx = body.indexOf('if (backdrop) {')
    expect(idx).toBeGreaterThanOrEqual(0)
    // `if (backdrop) {` 時点の波括弧の深さが 1 (= refreshLayout 直下)
    // であることを数える: シーンキー条件 (if / switch の case) に
    // 包まれていれば深さは 2 以上になる。
    let depth = 0
    for (let i = 0; i < idx; i++) {
      if (body[i] === '{') depth++
      else if (body[i] === '}') depth--
    }
    expect(depth).toBe(1)
    // backdrop ブロック内にシーンキーでの分岐が無いこともあわせて固定する
    // (全シーン共通の背後であり、シーンごとに選ぶものではない)。
    const block = functionBody(body, 'if (backdrop) {')
    expect(block).not.toContain('activeSceneKey')
    expect(block).not.toContain('switch')
  })
})

describe('main.ts 静的ガード (Issue #183)', () => {
  it("T183-M01: setActiveScene の 'title' 経路が titleScene.refreshLanguage() を呼び、呼び出しは main.ts 全体でその 1 箇所だけ", () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const titleCase = body.slice(
      body.indexOf("case 'title':"),
      body.indexOf("case 'single':")
    )
    // タイトルへ戻る遷移でのみ言語を読み直す (設定画面で切り替えた
    // 言語が同一セッション内に反映される経路、Issue #183)。
    expect(titleCase).toContain('titleScene.refreshLanguage()')
    // refreshLanguage はタイトル入力の購読より前に呼ばれる。
    expect(titleCase.indexOf('titleScene.refreshLanguage()')).toBeLessThan(
      titleCase.indexOf('titleScene.attachInputs(keyboard)')
    )
    // 他の遷移経路や初期化に複製されていない (コメント除去後のコードで数える)。
    expect(mainCode.match(/titleScene\.refreshLanguage\(\)/g)).toHaveLength(1)
    const otherCases = body.slice(body.indexOf("case 'single':"))
    expect(otherCases).not.toContain('refreshLanguage()')
  })
})

describe('main.ts 静的ガード (Issue #223)', () => {
  it("P223-M01: setActiveScene の 'title' 経路が titleScene.resetProblemPhaseOnEnter() を呼び、呼び出しは main.ts 全体でその 1 箇所だけ", () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const titleCase = body.slice(
      body.indexOf("case 'title':"),
      body.indexOf("case 'single':")
    )
    // タイトルへ (再) 入場する遷移でのみ問題段フェーズを人数選択へ
    // 戻す (結果画面・プレイ中 BackButton からの復帰もこの経路を通る)。
    expect(titleCase).toContain('titleScene.resetProblemPhaseOnEnter()')
    // 他の遷移経路や初期化に複製されていない (コメント除去後のコードで数える)。
    expect(
      mainCode.match(/titleScene\.resetProblemPhaseOnEnter\(\)/g)
    ).toHaveLength(1)
    const otherCases = body.slice(body.indexOf("case 'single':"))
    expect(otherCases).not.toContain('resetProblemPhaseOnEnter()')
  })
})

/**
 * Issue #187 の main.ts 配線に対するガード。
 *
 * 問題開始の入口がタイトルメイン段の「問題」行 (問題段) になった
 * ことに伴う配線を固定する。パネルモードの真理値表は、main.ts が
 * 委ねる純粋関数 `problemPanelModeFor` (lib/problemPanel) を実際に
 * 呼んで固定する (P187-MN-01、挙動テスト)。bootstrap() のクロージャ
 * 内でしか成立せず実行できない配線 (TitleScene の onStageChange 接続、
 * 純粋関数への委譲、起動直後の同期、共有リンク開始が問題段を経由
 * しないこと) だけは静的ガード [S] で固定する (P187-MN-02 / 05)。
 * 段の挙動そのものは TitleScene.test.ts の P187-T-* と
 * problemPanel.dom.test.ts の P187-PNL-*、パース可否は
 * game/problem.test.ts が担う。共有リンク開始は P169-MN-01/03 が
 * 既に固定しており、ここでは「リンク開始が問題段を経由しない」
 * ことだけを P187-MN-05 で追加する。
 */
describe('main.ts 静的ガード (Issue #187)', () => {
  /** `open` 位置の `{` から波括弧対応で本体を切り出す (#146 の braceMatch は describe 内スコープのため複製)。 */
  function braceMatch187(source: string, open: number): string {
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

  it('P187-MN-01: problemPanelModeFor の真理値表 — title+問題段だけ problem、title の他段は非表示、問題セッション中の single/battle だけ game、それ以外は非表示', () => {
    // タイトル画面: 問題段のときだけ 'problem'、メイン段・選択段は
    // 非表示。問題セッションの有無はタイトル画面では結果に影響しない。
    for (const hasSession of [false, true]) {
      expect(problemPanelModeFor('title', 'problem', hasSession)).toBe(
        'problem'
      )
      expect(problemPanelModeFor('title', 'main', hasSession)).toBeNull()
      expect(problemPanelModeFor('title', 'setup', hasSession)).toBeNull()
    }
    // プレイ中: 問題セッションがある single / battle のときだけ 'game'
    // (タイトル画面の段は結果に影響しない)。
    for (const stage of ['main', 'setup', 'problem']) {
      expect(problemPanelModeFor('single', stage, true)).toBe('game')
      expect(problemPanelModeFor('battle', stage, true)).toBe('game')
      expect(problemPanelModeFor('single', stage, false)).toBeNull()
      expect(problemPanelModeFor('battle', stage, false)).toBeNull()
    }
    // それ以外のシーンは、段・セッションによらず常に非表示。
    for (const scene of ['result', 'options', 'replay']) {
      for (const stage of ['main', 'setup', 'problem']) {
        for (const hasSession of [false, true]) {
          expect(problemPanelModeFor(scene, stage, hasSession)).toBeNull()
        }
      }
    }
    // 旧 setup 系モード / 旧 'title' モードは main.ts のどこからも
    // 指定されない (モード値域そのものは P187-LIB-01 が固定)。
    expect(mainCode).not.toContain("'setup-seed'")
    expect(mainCode).not.toContain("'setup-text'")
    expect(mainCode).not.toContain("setMode('title')")
  })

  it('P187-MN-02 [S]: TitleScene は onStageChange として syncProblemPanelMode を受け取り、setActiveScene も同じ同期を通り、起動直後 (メイン段) にも同期が走る。syncProblemPanelMode は真理値表 (P187-MN-01) の純粋関数へ委譲する', () => {
    // 委譲配線: bootstrap() のクロージャ内にあるため実行では固定
    // できない。パネル未生成では何もせず、生成済みなら現在のシーン /
    // 段 / 問題セッション有無を problemPanelModeFor へ渡して適用する。
    const syncBody = functionBody(
      mainSource,
      'function syncProblemPanelMode(): void'
    )
    expect(syncBody).toContain('if (problemPanel === null) return')
    expect(codeOnly(syncBody)).toContain('problemPanel.setMode(')
    expect(codeOnly(syncBody)).toContain('problemPanelModeFor(')
    expect(codeOnly(syncBody)).toContain('activeSceneKey')
    expect(codeOnly(syncBody)).toContain('titleScene.getStage()')
    expect(codeOnly(syncBody)).toContain('currentProblemSession !== null')
    // TitleScene 生成: 5 番目の引数が onStageChange。
    const constructed = mainSource.indexOf('new TitleScene(')
    expect(constructed).toBeGreaterThanOrEqual(0)
    const args = mainSource.slice(constructed, constructed + 500)
    const iContinue = args.indexOf('() => resumePendingContinue()')
    const iSync = args.indexOf('() => syncProblemPanelMode()')
    expect(iContinue).toBeGreaterThanOrEqual(0)
    expect(iSync).toBeGreaterThan(iContinue)
    // シーン遷移のたびに同期する (段の開閉は onStageChange 側)。
    const setActive = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(codeOnly(setActive)).toContain('syncProblemPanelMode()')
    // 起動直後: パネル生成直後に同期が走り、メイン段なので入口は
    // 出ない (P187-MN-01 の title+メイン段 → 非表示と合わせて固定)。
    const panelInit = mainSource.indexOf('problemPanel = initProblemPanel({')
    const syncAfter = mainSource.indexOf('syncProblemPanelMode()', panelInit)
    const linkAfter = mainSource.indexOf('const problemLink =', panelInit)
    expect(panelInit).toBeGreaterThanOrEqual(0)
    expect(syncAfter).toBeGreaterThan(panelInit)
    expect(syncAfter).toBeLessThan(linkAfter)
  })

  it('P187-MN-08 [S]: 廃止した旧設計の識別子は src 全体 (非テスト) のどこにも残っていない — TitleStartKind / TITLE_START_KIND / setup-seed / setup-text', () => {
    const offenders: string[] = []
    for (const [path, source] of Object.entries(sources)) {
      if (source.includes('TitleStartKind'))
        offenders.push(`${path}:TitleStartKind`)
      if (source.includes('TITLE_START_KIND'))
        offenders.push(`${path}:TITLE_START_KIND`)
      if (source.includes("'setup-seed'")) offenders.push(`${path}:setup-seed`)
      if (source.includes("'setup-text'")) offenders.push(`${path}:setup-text`)
    }
    expect(offenders).toEqual([])
  })

  it('P187-MN-05 [S]: 共有リンク開始は問題段を経由しない — problemLink ブロックは段 / パネルモードを一切参照せず、クエリ除去 → startProblem → verify の順で直接開始する', () => {
    const start = mainSource.indexOf('if (problemLink !== null)')
    expect(start).toBeGreaterThanOrEqual(0)
    const open = mainSource.indexOf('{', start)
    const block = braceMatch187(mainSource, open)
    expect(block).not.toContain('getStage')
    expect(block).not.toContain('setMode')
    const okPart = block.slice(0, block.indexOf('} else {'))
    const iStrip = okPart.indexOf('stripProblemQueryParams()')
    const iStart = okPart.indexOf('startProblem(problemLink.session)')
    const iVerify = okPart.indexOf(
      'verifyStartedProblem(problemLink.session.problem)'
    )
    expect(iStrip).toBeGreaterThanOrEqual(0)
    expect(iStart).toBeGreaterThan(iStrip)
    expect(iVerify).toBeGreaterThan(iStart)
  })
})

describe('main.ts 静的ガード (Issue #267: 単一エディタ開始)', () => {
  function handlerSlice(from: string, to: string): string {
    const start = mainSource.indexOf(from)
    expect(start, `marker not found: ${from}`).toBeGreaterThanOrEqual(0)
    const end = mainSource.indexOf(to, start)
    expect(end, `marker not found: ${to}`).toBeGreaterThan(start)
    return mainSource.slice(start, end)
  }

  it('P267-MN-01 [S]: initProblemPanel へ渡す開始ハンドラは onStartProblem 1 つだけで、その本体は startProblem(sessionFromProblem(problem)) → verifyStartedProblem(problem) の順に呼び、getProblemPlayers も従来通り渡す', () => {
    // 初期化オブジェクト全体に開始ハンドラは onStartProblem ちょうど 1 つ
    // (旧 onStartProblemForm / onStartPaste は存在しない)。
    const initStart = mainSource.indexOf('problemPanel = initProblemPanel({')
    expect(initStart).toBeGreaterThanOrEqual(0)
    const initEnd = mainSource.indexOf('syncProblemPanelMode()', initStart)
    const initBlock = mainSource.slice(initStart, initEnd)
    expect(initBlock.match(/onStart\w+:/g)).toEqual(['onStartProblem:'])
    // 本体: セッション構築 → 開始 → 検証の順 (P175-MN-02 の呼び出し側)。
    const handler = handlerSlice(
      'onStartProblem: problem => {',
      'getShareUrl: () =>'
    )
    const iStart = handler.indexOf('startProblem(sessionFromProblem(problem))')
    const iVerify = handler.indexOf('verifyStartedProblem(problem)')
    expect(iStart).toBeGreaterThanOrEqual(0)
    expect(iVerify).toBeGreaterThan(iStart)
    // 人数の正本 (入場時の battle 初期化) は従来通り TitleScene から渡る。
    expect(initBlock).toContain(
      'getProblemPlayers: () => titleScene.getProblemPlayers()'
    )
  })
})

describe('main.ts 静的ガード (Issue #197)', () => {
  it('QA197-R09 [S]: 中央 ticker が resultScene.update() を存在・未破棄ガード付きで 1 回だけ呼び、activeSceneKey でゲートしない', () => {
    // これは配線の形を固定するプロキシであり、反転・再描画の挙動そのものは
    // ResultScene.test.ts の QA197-R02〜R04 が固定する。
    const tickerBody = functionBody(mainSource, 'app.ticker.add(ticker =>')
    // null-safe な呼び出しが ticker 本体内にちょうど 1 回ある。
    expect(tickerBody).toContain(
      'if (resultScene && !resultScene.destroyed) resultScene.update()'
    )
    expect(tickerBody.match(/resultScene\.update\(\)/g)).toHaveLength(1)
    // main.ts 全体 (コメント除去後のコード) でも呼び出しはこの 1 箇所だけ。
    expect(mainCode.match(/resultScene\.update\(\)/g)).toHaveLength(1)
    // リザルトはオーバーレイ (Issue #150) でアクティブシーンではないため、
    // 呼び出しは activeSceneKey でゲートしない。ここで固定するのは
    // 呼び出しを含むガード文が activeSceneKey に触れないことだけであり、
    // ticker 本体全体の activeSceneKey 参照回数は固定しない (無関係な
    // ゲート付き更新が将来 ticker に増えても壊れないように)。
    const resultLine = tickerBody
      .split('\n')
      .find(line => line.includes('resultScene.update()'))
    expect(resultLine).toBeDefined()
    expect(resultLine).not.toContain('activeSceneKey')
  })
})

describe('main.ts 静的ガード (Issue #195: 棋譜エクスポートは YAML のみ)', () => {
  it('K195-S01 [S]: Issue #343 で分離された resultKifuActionsFor は onReplay だけを showReplay へ、replayKifuActionsFor は onKifuYaml だけを YAML ダウンロードへ配線し、Markdown 経路は無い', () => {
    const start = mainSource.indexOf('function resultKifuActionsFor')
    expect(start).toBeGreaterThanOrEqual(0)
    const mid = mainSource.indexOf('function replayKifuActionsFor', start)
    expect(mid).toBeGreaterThan(start)
    const end = mainSource.indexOf('function showResult', mid)
    expect(end).toBeGreaterThan(mid)
    const body = mainSource.slice(start, end)
    // 結果画面用 (resultKifuActionsFor): リプレイ再生だけを持ち、
    // 棋譜ダウンロードは結果画面へ渡らない (Issue #343 で分離)。
    const resultBody = mainSource.slice(start, mid)
    expect(resultBody).toContain('onReplay: () => showReplay(kifu)')
    expect(resultBody).not.toContain('onKifuYaml')
    expect(resultBody).not.toContain('downloadTextFile(')
    // リプレイ画面用 (replayKifuActionsFor): YAML ダウンロードだけを
    // 持ち、showReplay への逆配線は無い。YAML: kifuFilename
    // (拡張子引数なし = 常に .yaml) で serializeKifuYaml の結果を
    // text/yaml としてダウンロードする。
    const replayBody = mainSource.slice(mid, end)
    expect(replayBody).toContain('onKifuYaml: () =>')
    expect(replayBody).toContain('downloadTextFile(')
    expect(replayBody).toContain('kifuFilename(kifu)')
    expect(replayBody).toContain('serializeKifuYaml(kifu)')
    expect(replayBody).toContain("'text/yaml;charset=utf-8'")
    expect(replayBody).not.toContain('onReplay')
    expect(replayBody).not.toContain('showReplay')
    // 結果画面への供給は resultKifuActionsFor だけ: showResult の
    // スプレッドと onKifuRecord の setKifuActions の両経路とも
    // onReplay のみが渡る (T343-11 と対)。
    expect(mainSource).toContain(
      '...(kifu !== null ? resultKifuActionsFor(kifu) : {})'
    )
    expect(mainSource).toContain(
      'resultScene.setKifuActions(resultKifuActionsFor(record))'
    )
    expect(mainSource).not.toContain('function kifuActionsFor')
    // Markdown エクスポートの残骸は無い。識別子 2 つは main.ts 全体に
    // 無いことを固定する ('md' は汎用すぎるため slice 範囲のまま)。
    expect(mainSource).not.toContain('onKifuMarkdown')
    expect(mainSource).not.toContain('renderKifuMarkdown')
    expect(body).not.toContain("'md'")
  })
})

/**
 * Issue #223 のフェーズ条件と人数伝播に対する追加ガード。
 *
 * DT-1 の第 4 引数 phase は既存 P187-MN-01 (3 引数呼び出し = 既定値の行)
 * では踏めていない行であり、ここで players / 未知値 / 既定値を固定する。
 * 人数伝播 (旧 DT-3) の静的ガードは Issue #267 の単一エディタ化で
 * 開始経路自体が消えたため削除し、その実質はパネル側の DOM テスト
 * (P267-PNL-14 / 15 / 16) が振る舞いで固定する。
 */
describe('main.ts 静的ガード (Issue #223: フェーズ条件と人数伝播)', () => {
  it('P223-MN-01: problemPanelModeFor は title+問題段でも players フェーズでは session 有無によらず null (パネル隠蔽、DT-1 行3)', () => {
    for (const hasSession of [false, true]) {
      expect(
        problemPanelModeFor('title', 'problem', hasSession, 'players')
      ).toBeNull()
    }
  })

  it("P223-MN-02: problemPanelModeFor の phase 未指定は既定 'form' 相当で problem を返し、明示 'form' と一致する (DT-1 行4)", () => {
    for (const hasSession of [false, true]) {
      expect(problemPanelModeFor('title', 'problem', hasSession)).toBe(
        'problem'
      )
      expect(problemPanelModeFor('title', 'problem', hasSession, 'form')).toBe(
        'problem'
      )
    }
  })

  it('P223-MN-03: problemPanelModeFor に未知の phase 文字列を渡すと null (=== form 以外は全部隠れる、DT-1 行9)', () => {
    for (const hasSession of [false, true]) {
      expect(
        problemPanelModeFor('title', 'problem', hasSession, 'xyz')
      ).toBeNull()
      expect(problemPanelModeFor('title', 'problem', hasSession, '')).toBeNull()
    }
  })

  it('P223-MN-04 [S]: syncProblemPanelMode は段だけでなく titleScene.getProblemPhase() も problemPanelModeFor へ渡す (フェーズ配線の欠落防止)', () => {
    const syncBody = functionBody(
      mainSource,
      'function syncProblemPanelMode(): void'
    )
    expect(codeOnly(syncBody)).toContain('titleScene.getProblemPhase()')
    // initProblemPanel へも人数の読み取り専用表示用に同じ正本が渡る。
    expect(codeOnly(mainSource)).toContain(
      'getProblemPlayers: () => titleScene.getProblemPlayers()'
    )
  })
})

describe('main.ts 静的ガード (Issue #45: ハイスコア記録ガード)', () => {
  // 注記: main.ts の bootstrap() は import して実行できないため、
  // 本ファイルの既存ガードと同じく記録条件の「配線の形」を静的に
  // 固定するに留まる。実行時挙動としての担保は、記録モジュール
  // 自体の単体テスト (src/persistence/highScore.test.ts) と、
  // bestUpdated を受け取る ResultScene / 記録を読む TitleScene の
  // シーンテストが担う (駆動できない経路の網羅は偽らない)。

  it('HS45-MN-01 [S]: onGameOver の記録は state 非 null + 問題セッション無し + 盤面の問題目標無し + scoreAttack の 4 条件が全て揃ったときだけ recordHighScore(state.score) を呼ぶ', () => {
    const body = codeOnly(
      functionBody(mainCode, 'gameScene.onGameOver = (): void =>')
    )
    expect(body).toContain('const bestUpdated =')
    expect(body).toContain('state !== null')
    expect(body).toContain('currentProblemSession === null')
    expect(body).toContain('gameScene.board.getProblemGoal() === null')
    expect(body).toContain("gameModeOf(state) === 'scoreAttack'")
    // ガードが偽なら記録せず false (マーカーも出ない)。
    expect(body).toMatch(/\? recordHighScore\(state\.score\)\s*: false/)
    // 判定結果は showResult へ bestUpdated として渡される。
    expect(body).toContain('bestUpdated,')
  })

  it('HS45-MN-02 [S]: recordHighScore の呼び出しは main.ts の onGameOver の 1 箇所だけ (対戦・タイムアタック等の他経路からは呼ばれない)', () => {
    expect(mainCode.match(/recordHighScore\(/g)).toHaveLength(1)
    // 定義側 (highScore.ts) を除き、呼び出しを含むのは main.ts だけ。
    const callers = Object.entries(sources)
      .filter(([, source]) => codeOnly(source).includes('recordHighScore('))
      .map(([path]) => path)
      .sort()
    expect(callers).toEqual(['./main.ts', './persistence/highScore.ts'])
    // 読み取り側も TitleScene だけ (定義側を除く)。
    const readers = Object.entries(sources)
      .filter(([, source]) => codeOnly(source).includes('getHighScore('))
      .map(([path]) => path)
      .sort()
    expect(readers).toEqual([
      './persistence/highScore.ts',
      './scenes/TitleScene.ts',
    ])
  })

  it('HS45-MN-03 [S]: onTimeAttackComplete は記録も bestUpdated も扱わない (タイムアタック完了は記録対象外)', () => {
    const body = codeOnly(
      functionBody(mainCode, 'gameScene.onTimeAttackComplete = (): void =>')
    )
    expect(body).not.toContain('recordHighScore')
    expect(body).not.toContain('bestUpdated')
  })

  it('HS45-MN-04 [S]: showResult は bestUpdated を任意引数で受けて ResultScene へそのまま転送し、出現は記録経路の 5 回だけ', () => {
    expect(mainCode).toContain('bestUpdated?: boolean')
    expect(mainCode).toContain('bestUpdated: opts.bestUpdated')
    // 出現は (1) onGameOver の判定 (2) showResult 呼び出しの引数
    // (3) showResult の引数型 (4) ResultScene への転送
    // (`bestUpdated: opts.bestUpdated` で 2 回) の計 5 回のみ。
    // 対戦結果など他の showResult 呼び出しが bestUpdated を
    // 捏造していないことの固定を兼ねる。
    expect(mainCode.match(/bestUpdated/g)).toHaveLength(5)
  })
})

describe('main.ts 静的ガード (Issue #314)', () => {
  /**
   * refreshLayout 本体から applyMeterScales 呼び出し文全体を切り出す。
   * 終端は固定文字列ではなく括弧のバランス走査で決めるため、
   * prettier の整形 (改行位置の変化) では壊れない。
   */
  function meterCallText(refreshBody: string): string {
    const start = refreshBody.indexOf('battleScene.applyMeterScales(')
    expect(start).toBeGreaterThanOrEqual(0)
    let depth = 0
    let end = -1
    for (let i = start; i < refreshBody.length; i++) {
      const ch = refreshBody[i]
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) {
          end = i
          break
        }
      }
    }
    expect(end).toBeGreaterThan(start)
    return refreshBody.slice(start, end + 1)
  }

  it('NX314-M-01: applyMeterScales の呼び出しは refreshLayout 内の 1 箇所だけで、startBattle には無い', () => {
    expect(mainSource.match(/battleScene\.applyMeterScales\(/g)).toHaveLength(1)
    const refreshBody = functionBody(
      mainSource,
      'function refreshLayout(): void'
    )
    expect(refreshBody).toContain('battleScene.applyMeterScales(')
    const startBattleBody = functionBody(
      mainSource,
      'function startBattle(): void'
    )
    expect(startBattleBody).not.toContain('applyMeterScales')
  })

  it('NX314-M-02: ステージスケールはウィンドウ寸法と VIEW_W / VIEW_H から直接導出し、表示寸法経由ではない', () => {
    const refreshBody = functionBody(
      mainSource,
      'function refreshLayout(): void'
    )
    expect(refreshBody).toContain(
      'Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H)'
    )
    const call = meterCallText(refreshBody)
    expect(call).not.toContain('displayW / viewW')
    expect(call).not.toContain('app.stage.scale')
  })

  it('NX314-M-03: 縦長判定は layoutModeForWindow で行い、layoutModeForScene は呼び出しへ渡さない', () => {
    const refreshBody = functionBody(
      mainSource,
      'function refreshLayout(): void'
    )
    const call = meterCallText(refreshBody)
    expect(call).toContain(
      "layoutModeForWindow(window.innerWidth, window.innerHeight) === 'portrait'"
    )
    expect(call).not.toContain('layoutModeForScene')
  })

  it('NX314-M-04: 呼び出しはステージスケール設定と placeSingleBoard の後にある', () => {
    const refreshBody = functionBody(
      mainSource,
      'function refreshLayout(): void'
    )
    const callAt = refreshBody.indexOf('battleScene.applyMeterScales(')
    expect(callAt).toBeGreaterThan(
      refreshBody.indexOf('app.stage.scale.set(displayW / viewW)')
    )
    expect(callAt).toBeGreaterThan(refreshBody.indexOf('placeSingleBoard()'))
  })

  it('NX314-M-05: main.ts は表示器の倍率やスケール純粋関数を直接触らない (BattleScene 経由のみ)', () => {
    expect(mainSource).not.toContain('setRenderScale(')
    expect(mainSource).not.toContain('battleNixieScalesForStageScale')
  })
})

/**
 * Issue #318 の main.ts 配線に対する静的ガード [S]。
 *
 * リプレイ画面の棋譜ダウンロード行 (ReplayScene 側) は、ハンドラが
 * `showReplay` から `setReplay` の第 3 引数で渡って初めて出る。
 * bootstrap のクロージャ内配線は import して単体テストできないため、
 * 上の各ガードと同じ流儀で配線の形そのものを固定する (挙動そのもの
 * — ハンドラがセットされたリプレイで行が出て DL が再生状態に触ら
 * ないこと — は ReplayScene.test.ts の P318/N318 系が固定する)。
 */
describe('main.ts 静的ガード (Issue #318: リプレイ画面の棋譜DL配線)', () => {
  it('N318-MN-01 [S]: showReplay は setReplay の第 3 引数に replayKifuActionsFor(record).onKifuYaml を渡す', () => {
    const body = functionBody(
      mainSource,
      'function showReplay(record: KifuRecord): void'
    )
    // setReplay は初期局面・スナップショット列・棋譜ハンドラの
    // 3 引数で呼ばれ、第 3 引数は Issue #343 で結果画面用と分離された
    // replayKifuActionsFor(record) の onKifuYaml である (対局のレコードに
    // 紐づくハンドラをリプレイへ渡す配線そのものを固定する)。
    const callAt = body.indexOf('replayScene.setReplay(')
    expect(callAt).toBeGreaterThanOrEqual(0)
    const call = body.slice(callAt)
    const iInit = call.indexOf('sim.initialStates')
    const iSnap = call.indexOf('sim.snapshots')
    const iKifu = call.indexOf('replayKifuActionsFor(record).onKifuYaml')
    expect(iInit).toBeGreaterThanOrEqual(0)
    expect(iSnap).toBeGreaterThan(iInit)
    expect(iKifu).toBeGreaterThan(iSnap)
    // ハンドラの供給は showReplay 内のこの 1 箇所だけ (別の対局の
    // ハンドラを取り違える経路が増えていないことの固定)。
    expect(body.match(/replayKifuActionsFor\(record\)/g)).toHaveLength(1)
    expect(mainCode.match(/\.setReplay\(/g)).toHaveLength(1)
  })
})

/**
 * Issue #343 の main.ts 配線に対する静的ガード [S]。
 *
 * リプレイ離脱はタイトルではなく、その対局の結果画面 (保持された
 * 同じ ResultScene インスタンス) へ戻る。表示値の同一性・Esc の
 * 実配線・往復後の再戦導線・クリア/ゲームオーバー両 kind の往復・
 * 再突入の繰り返し (T343-03 / 08 / 10 / 12) は実ブラウザ受入で
 * 検証する (受入担当への申し送り)。ここでは配線の形だけを固定する。
 */
describe('main.ts 静的ガード (Issue #343: リプレイ離脱は結果画面へ戻る)', () => {
  function exitBody(): string {
    return functionBody(mainSource, 'function exitReplayToResult(): void')
  }

  it('T343-01 [S]: リプレイ遷移では結果オーバーレイを破棄せず、離脱は保持した resultScene / resultOverlay / resultBase を再利用して同じインスタンスへ戻る (再生成しない)', () => {
    // 破棄条件から 'replay' が外れている (往復保持の前提)。
    const setActiveBody = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    expect(setActiveBody).toContain(
      "if (key !== 'result' && key !== 'replay') dismissResultOverlay()"
    )
    // 復帰は保持状態の参照だけで、新しい ResultScene は作らない。
    const body = codeOnly(exitBody())
    expect(body).toContain('resultScene !== null')
    expect(body).toContain('!resultScene.destroyed')
    expect(body).toContain('resultOverlay !== null')
    expect(body).toContain('resultBase !== null')
    expect(body).not.toContain('new ResultScene(')
    expect(body).not.toContain('dismissResultOverlay()')
  })

  it("T343-02 [S]: ReplayScene の onExit は exitReplayToResult へ委譲し、結果保持時は setActiveScene('result') + 土台ページへの navigateTo で、タイトル遷移を呼ばない", () => {
    expect(mainSource).toContain('onExit: () => exitReplayToResult()')
    const body = codeOnly(exitBody())
    const iResult = body.indexOf("setActiveScene('result')")
    const iNavBase = body.indexOf('sceneManager.navigateTo(base)')
    const iTitle = body.indexOf("setActiveScene('title')")
    // 結果復帰分岐が先にあり、タイトル分岐は else (異常系) 側だけ。
    expect(iResult).toBeGreaterThanOrEqual(0)
    expect(iNavBase).toBeGreaterThan(iResult)
    expect(iTitle).toBeGreaterThan(iNavBase)
    expect(body).toContain('const base = resultBase')
    // Esc も左上ボタンも ReplayScene 側では同じ onExit に集約される
    // (T343-03 の配線側確認。実キーでの往復は実ブラウザ受入)。
  })

  it('T343-04 [S]: 結果が保持されていない異常系ではタイトルへフォールバックする分岐がある', () => {
    const body = codeOnly(exitBody())
    const elseAt = body.indexOf('} else {')
    expect(elseAt).toBeGreaterThanOrEqual(0)
    const fallback = body.slice(elseAt)
    expect(fallback).toContain("setActiveScene('title')")
    expect(fallback).toContain("sceneManager.navigateTo('title')")
    // フォールバックは保持ガード (resultScene / resultOverlay /
    // resultBase の null チェック) の else 側である。
    expect(body.indexOf('resultBase !== null')).toBeLessThan(elseAt)
  })

  it('T343-11 [S]: 対戦の遅延確定経路 (onKifuRecord) は setKifuActions へ resultKifuActionsFor(record) だけを渡し、結果画面へ onKifuYaml は渡らない', () => {
    const onKifuRecord = functionBody(mainSource, 'onKifuRecord: record =>')
    expect(onKifuRecord).toContain(
      'resultScene.setKifuActions(resultKifuActionsFor(record))'
    )
    expect(onKifuRecord).not.toContain('onKifuYaml')
    expect(onKifuRecord).not.toContain('replayKifuActionsFor')
    // setKifuActions の呼び出しは main.ts 全体でこの 1 箇所だけ。
    expect(mainCode.match(/\.setKifuActions\(/g)).toHaveLength(1)
  })
})

describe('main.ts 静的ガード (Issue #365: あそびかた遷移)', () => {
  it("TC365-G47 [S]: onTitleAction の case 'howto' が setActiveScene('howto') + navigateTo('howto') を持つ", () => {
    const body = functionBody(
      mainSource,
      'function onTitleAction(action: TitleAction): void'
    )
    const howtoCase = body.slice(
      body.indexOf("case 'howto':"),
      body.indexOf("case 'continue':")
    )
    expect(howtoCase).toContain("setActiveScene('howto')")
    expect(howtoCase).toContain("sceneManager.navigateTo('howto')")
  })

  it("TC365-G48 [S]: HowToScene の onBack が setActiveScene('title') + navigateTo('title') を持つ", () => {
    const constructed = mainSource.indexOf('new HowToScene(')
    expect(constructed).toBeGreaterThanOrEqual(0)
    const onBack = functionBody(
      mainSource.slice(constructed, constructed + 500),
      'onBack: () =>'
    )
    expect(onBack).toContain("setActiveScene('title')")
    expect(onBack).toContain("sceneManager.navigateTo('title')")
  })

  it("TC365-G49 [S]: setActiveScene の case 'howto' は howtoScene.attachInputs(keyboard) を呼び、BGM 切替 (playBgm) を含まない", () => {
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    const howtoCase = body.slice(
      body.indexOf("case 'howto':"),
      body.indexOf("case 'replay':")
    )
    expect(codeOnly(howtoCase)).toContain('howtoScene.attachInputs(keyboard)')
    // BGM はタイトルの bgm-title を鳴らし続ける (options と同じ流儀)。
    expect(codeOnly(howtoCase)).not.toContain('playBgm')
  })

  it("TC365-G50 [S]: リサイズハンドラ (refreshLayout) は layoutModeForScene(..., 'howto') 経由で howtoScene.applyLayout を呼ぶ", () => {
    const body = functionBody(mainSource, 'function refreshLayout(): void')
    expect(codeOnly(body)).toContain(
      "layoutModeForScene(window.innerWidth, window.innerHeight, 'howto')"
    )
    expect(codeOnly(body)).toContain(
      'howtoScene.applyLayout(howtoViewSize.width, howtoViewSize.height)'
    )
  })

  it('TC365-G51 [S]: SCENE_TRANSFORMS.howto は { x: 1500, y: 1200, scale: 1 } で、独立ページ (title/single/battle/options/replay) とビュー 800×740 で重ならない', () => {
    const block = mainSource.slice(
      mainSource.indexOf('const SCENE_TRANSFORMS = {'),
      mainSource.indexOf('} as const')
    )
    const entries = new Map<string, { x: number; y: number; scale: number }>()
    for (const m of block.matchAll(
      /(\w+): \{ x: ([\d.]+), y: ([\d.]+), scale: ([\d.]+) \}/g
    )) {
      entries.set(m[1], {
        x: Number(m[2]),
        y: Number(m[3]),
        scale: Number(m[4]),
      })
    }
    expect(entries.get('howto')).toEqual({ x: 1500, y: 1200, scale: 1 })
    const howto = entries.get('howto')!
    // result は土台ページへ重ねるオーバーレイ (Issue #150) で独立
    // ページではないため除き、残りの独立ページとは中心間距離が
    // ビュー最大寸法 (幅 800 / 高さ 740) 以上に離れていること。
    for (const key of ['title', 'single', 'battle', 'options', 'replay']) {
      const other = entries.get(key)!
      const separated =
        Math.abs(howto.x - other.x) >= 800 || Math.abs(howto.y - other.y) >= 740
      expect(separated, `${key} と howto の分離`).toBe(true)
    }
  })
})
