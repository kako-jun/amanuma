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
 * 本ファイルは最小の再現であり、回帰テストの本編は別途追加される前提。
 * `main.ts` の bootstrap は import して実行できないため、配線の固定は
 * `main.test.ts` (Issue #134) と同じ静的ガード方式で行う。
 */
import { describe, expect, it } from 'vitest'
import { GameScene } from './GameScene'
import { VersusScene } from './VersusScene'
import { SceneManager } from './SceneManager'
import { NixieScoreDisplay } from './NixieScoreDisplay'
import { VIEW_H, VIEW_W } from './layout'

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
    expect(body).toContain("gameScene.board.visible = key === 'single'")
    expect(body).toContain("versusScene.visible = key === 'versus'")
    expect(mainSource.match(/gameScene\.board\.visible =/g)).toHaveLength(1)
    expect(mainSource.match(/versusScene\.visible =/g)).toHaveLength(1)
  })
})
