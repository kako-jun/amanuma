/**
 * Issue #146 再現テスト: タイトル画面のロゴの左にニキシー管スコア表示
 * (NixieScoreDisplay) が見えている。
 *
 * 漏れの機構 (起動 → タイトル経路):
 * - `GameScene` の盤面 (`board`) はコンストラクタでスコア表示を子に載せ、
 *   位置 (0, 0) のまま `main.ts` が SceneManager の world へ直接載せる。
 * - 盤面の配置 (`placeSingleBoard`) は `getBoardSize()` が 0 の間は早期
 *   return するため、ゲーム未開始 (起動直後) の盤面は world 原点 (0, 0)
 *   に残る。タイトル画面のカメラは world 原点を画面左上に写すため、
 *   表示器だけがタイトル画面内に入り込んで見える。
 * - 従来はシーン切替時に盤面コンテナの visible を切り替える仕組みが
 *   無かった (Issue #132 のフッター / #134 の戻るボタンと同じく、
 *   `setActiveScene` に集約すべきライフサイクル制御の欠落)。
 *
 * 本ファイルは機構の再現テストと、コンテナ可視のシーンレベル回帰
 * テスト本編 ([C] 群) を収める。配線側の回帰は `src/main.test.ts` の
 * T146 [S] 群が静的ガードで固定する。`main.ts` の bootstrap は import
 * して実行できないため、配線の固定は `main.test.ts` (Issue #134) と
 * 同じ静的ガード方式で行う。
 */
import { describe, expect, it } from 'vitest'
import type { Container } from 'pixi.js'
import { GameScene } from './GameScene'
import { VersusScene } from './VersusScene'
import { SceneManager } from './SceneManager'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { VIEW_H, VIEW_W } from './layout'
import { createInitialGameState } from '../types/GameState'

/** root の子孫にある NixieScoreDisplay を全て集める。 */
function nixieDescendants(root: Container): NixieScoreDisplay[] {
  const found: NixieScoreDisplay[] = []
  const walk = (c: Container): void => {
    for (const child of c.children) {
      if (child instanceof NixieScoreDisplay) found.push(child)
      walk(child as Container)
    }
  }
  walk(root)
  return found
}

/** 盤面の子から NixieScoreDisplay を 1 つ取り出す。 */
function boardDisplay(gameScene: GameScene): NixieScoreDisplay {
  const display = gameScene.board.children.find(
    (c): c is NixieScoreDisplay => c instanceof NixieScoreDisplay
  )
  expect(display).toBeDefined()
  return display!
}

const modules = import.meta.glob<string>('../**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const mainSource = Object.fromEntries(
  Object.entries(modules).filter(([path]) => !path.includes('.test.'))
)['../main.ts']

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

describe('Issue #146: タイトル画面へのスコア表示漏れ', () => {
  it('機構: 未初期化の盤面は world 原点に残り、表示器がタイトル画面内に入る', () => {
    // main.ts の起動時配線を再現する: SceneManager の world に盤面を
    // 直接載せ、カメラは title にスナップする。ゲームは未開始なので
    // initWithState は呼ばれず、placeSingleBoard は盤面サイズ 0 で
    // 早期 return し、盤面は (0, 0) のままになる。
    const sceneManager = new SceneManager(VIEW_W, VIEW_H)
    const gameScene = new GameScene(null)
    sceneManager.world.addChild(gameScene.board)
    sceneManager.registerScene('title', { x: 400, y: 325, scale: 1 })
    void sceneManager.navigateTo('title')

    expect(gameScene.board.getBoardSize()).toEqual({ width: 0, height: 0 })
    expect(gameScene.board.x).toBe(0)
    expect(gameScene.board.y).toBe(0)
    // 盤面の visible を落とす仕組みが無ければ丸見えになる。
    expect(gameScene.board.visible).toBe(true)

    const display = gameScene.board.children.find(
      (c): c is NixieScoreDisplay => c instanceof NixieScoreDisplay
    )
    expect(display).toBeDefined()
    const pos = display!.getGlobalPosition()
    // 表示器の原点がタイトル画面のビューポート内にある = 見えている。
    expect(pos.x).toBeGreaterThanOrEqual(0)
    expect(pos.x).toBeLessThan(VIEW_W)
    expect(pos.y).toBeGreaterThanOrEqual(0)
    expect(pos.y).toBeLessThan(VIEW_H)
  })

  it('機構 (対戦): 表示器は VersusScene コンテナの子なので、コンテナの visible で一括制御できる', () => {
    const versusScene = new VersusScene({})
    const displays = versusScene.children.filter(
      c => c instanceof NixieScoreDisplay
    )
    // 各プレイヤー用 2 つ + 共有の経過時間 1 つ。
    expect(displays).toHaveLength(3)
    expect(versusScene.p1.parent).toBe(versusScene)
    expect(versusScene.p2.parent).toBe(versusScene)
  })

  it('修正: setActiveScene が盤面コンテナの visible をシーンで切り替える', () => {
    expect(mainSource).toBeDefined()
    const body = functionBody(
      mainSource,
      'function setActiveScene(key: SceneKey): void'
    )
    // シングル盤面は single のときだけ、対戦シーンは versus のときだけ
    // 表示する。切替は setActiveScene 内の各 1 箇所に集約する
    // (Issue #132 のフッターと同じ流儀)。
    // Issue #150 で右辺は純粋関数 boardVisibilityForScene(key, resultBase)
    // の結果へ変わった。土台が無い通常遷移では、single のときだけ
    // シングル盤面が、versus のときだけ対戦シーンが見えるという
    // Issue #146 の意図は純粋関数側の真理値表 (TC-150-25 / T146-A3) が
    // 固定しており、ここでは集約配線の形を固定する。
    expect(body).toContain('boardVisibilityForScene(key, resultBase)')
    expect(body).toContain('gameScene.board.visible = boardVisibility.single')
    expect(body).toContain('versusScene.visible = boardVisibility.versus')
    expect(mainSource.match(/gameScene\.board\.visible =/g)).toHaveLength(1)
    expect(mainSource.match(/versusScene\.visible =/g)).toHaveLength(1)
  })
})

describe('Issue #146 [C]: コンテナ可視のシーンレベル回帰', () => {
  it('T146-B2: 構築直後は盤面・対戦シーンとも visible=true (隠すのはライフサイクルの役目)', () => {
    expect(new GameScene(null).board.visible).toBe(true)
    expect(new VersusScene({}).visible).toBe(true)
  })

  it('T146-B3: board.visible=false で隠しても盤面は (0,0) のまま・表示器の全体位置もサイズも変わらない', () => {
    const sceneManager = new SceneManager(VIEW_W, VIEW_H)
    const gameScene = new GameScene(null)
    sceneManager.world.addChild(gameScene.board)
    sceneManager.registerScene('title', { x: 400, y: 325, scale: 1 })
    void sceneManager.navigateTo('title')

    const display = boardDisplay(gameScene)
    const before = display.getGlobalPosition()
    // 起動直後の漏れ状態 (タイトル画面内に見えている) を確認してから隠す。
    expect(before.x).toBeGreaterThanOrEqual(0)
    expect(before.x).toBeLessThan(VIEW_W)
    expect(before.y).toBeGreaterThanOrEqual(0)
    expect(before.y).toBeLessThan(VIEW_H)

    gameScene.board.visible = false

    // 修正は「コンテナを隠す」のであって「盤面を動かす」ことではない。
    expect(gameScene.board.x).toBe(0)
    expect(gameScene.board.y).toBe(0)
    const after = display.getGlobalPosition()
    expect(after.x).toBe(before.x)
    expect(after.y).toBe(before.y)
    expect(gameScene.board.getBoardSize()).toEqual({ width: 0, height: 0 })
  })

  it('T146-G3 [C]: 未初期化盤面の getBoardSize は {0,0} で、早期 return 条件 (width===0 || height===0) が成立する前提を固定する', () => {
    // このテストは placeSingleBoard を呼ばない (bootstrap のクロージャ
    // 内にあり直接呼べない)。固定するのは、その早期 return の前提条件
    // の意味だけである: 構築直後の盤面は getBoardSize() が {0,0} を
    // 返し、そこから導く width === 0 || height === 0 が true になる。
    // placeSingleBoard が visible に触れないこと自体は、本テストでは
    // なく src/main.test.ts の静的ガード T146-G1 が固定し、呼び出し
    // 順序は同ファイルの T146-G3 [S] が固定する。
    const gameScene = new GameScene(null)
    const { width, height } = gameScene.board.getBoardSize()
    expect({ width, height }).toEqual({ width: 0, height: 0 })
    const earlyReturn = width === 0 || height === 0
    expect(earlyReturn).toBe(true)
    expect(gameScene.board.x).toBe(0)
    expect(gameScene.board.y).toBe(0)
  })

  it('T146-G4: VersusScene.initWithStates はコンテナの visible を変えない (true/false 両方)', () => {
    // main.ts に対戦盤面専用の配置関数は無く、配置は initWithStates が担う。
    for (const preState of [true, false]) {
      const versusScene = new VersusScene({})
      versusScene.visible = preState
      versusScene.initWithStates(
        createInitialGameState(),
        createInitialGameState()
      )
      expect(versusScene.visible).toBe(preState)
    }
  })

  it('T146-G5: GameScene.initWithState は board.visible を変えない (true/false 両方)', () => {
    for (const preState of [true, false]) {
      const gameScene = new GameScene(null)
      gameScene.board.visible = preState
      gameScene.initWithState(createInitialGameState())
      expect(gameScene.board.visible).toBe(preState)
    }
  })

  it('T146-G6: 盤面を隠したまま layoutScoreDisplay を呼んでも board.visible も表示器自身の visible も変わらない', () => {
    const gameScene = new GameScene(null)
    gameScene.board.visible = false
    const display = boardDisplay(gameScene)
    const displayVisible = display.visible
    gameScene.layoutScoreDisplay(VIEW_W, 100, 200)
    expect(gameScene.board.visible).toBe(false)
    expect(display.visible).toBe(displayVisible)
  })

  it('T146-H2: board.visible=false だけが機構であり、表示器自身の visible は true のまま', () => {
    const sceneManager = new SceneManager(VIEW_W, VIEW_H)
    const gameScene = new GameScene(null)
    sceneManager.world.addChild(gameScene.board)
    const display = boardDisplay(gameScene)
    gameScene.board.visible = false
    expect(gameScene.board.visible).toBe(false)
    // 子の表示器は自分では隠れていない (コンテナ側のフラグで隠れる)。
    expect(display.visible).toBe(true)
  })

  it('T146-H3: VersusScene の Nixie 表示器は子孫にちょうど 3 つ、versusScene.visible=false でも全員の自身の visible は true のまま', () => {
    const versusScene = new VersusScene({})
    const displays = nixieDescendants(versusScene)
    // P1 スコア / P2 スコア / 共有の経過時間。
    expect(displays).toHaveLength(3)
    for (const d of displays) expect(d.parent).toBe(versusScene)
    expect(versusScene.p1.parent).toBe(versusScene)
    expect(versusScene.p2.parent).toBe(versusScene)

    versusScene.visible = false
    expect(versusScene.visible).toBe(false)
    for (const d of displays) expect(d.visible).toBe(true)
    expect(versusScene.p1.visible).toBe(true)
    expect(versusScene.p2.visible).toBe(true)
  })
})
