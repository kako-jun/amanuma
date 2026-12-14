/**
 * アプリシェルの高さに対する静的ガード (Issue #51)。
 *
 * `html, body` と `#root` の高さは、100% をフォールバックに残しつつ
 * 100dvh を本命にする (src/index.css の Issue #51 コメント参照)。
 * iOS Safari では % 高さがツールバー非表示時 (大きい側) の
 * ビューポートに対して解決されるため、dvh でなければ flex
 * 中央寄せのキャンバスが読み込み時に下部バーの下へ潜り込み得る。
 * CSS の宣言はブラウザエンジンが実行時に解決するもので Vitest の
 * Node 環境では挙動を単体テストできないため、pwa.test.ts /
 * problemPanel.test.ts の CSS ピンと同じ流儀で、実ファイルを
 * 文字列として読み、契約の形そのものを固定する。
 *
 * 宣言の順序が契約の一部である: 対応エンジンでは後に書かれた
 * `height: 100dvh;` が勝ち、非対応エンジンでは解釈できない dvh
 * 宣言が落ちて先の `height: 100%;` が効く。順序が逆転すると
 * 対応エンジンでも 100% が勝ってしまうため、存在だけでなく
 * ブロック内の出現順序まで固定する。また対象ルールごとに
 * ブロックを切り出して検証する (ファイル全体の部分文字列検査では
 * 別ルールへの誤記や順序逆転を検出できない)。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/index.css', 'utf8')

/**
 * `pattern` に一致するセレクタのルールブロック `{ ... }` を切り出す。
 * html, body は複数行セレクタ (`html,\nbody {`) のため、既存ピンの
 * `${selector} {` 形式では引けず、正規表現で受ける。
 */
function cssRuleBlock(pattern: RegExp, label: string): string {
  const match = pattern.exec(css)
  expect(match, `selector not found: ${label}`).not.toBeNull()
  const open = css.indexOf('{', match!.index)
  const close = css.indexOf('}', open)
  expect(close, `unclosed block: ${label}`).toBeGreaterThan(open)
  return css.slice(open, close + 1)
}

/** ブロック内の 100% / 100dvh 宣言が「100% → 100dvh」の順であること。 */
function expectFallbackThenDvh(block: string, label: string): void {
  const percent = block.indexOf('height: 100%;')
  const dvh = block.indexOf('height: 100dvh;')
  expect(percent, `${label}: height: 100%; が無い`).toBeGreaterThanOrEqual(0)
  expect(dvh, `${label}: height: 100dvh; が無い`).toBeGreaterThanOrEqual(0)
  // 各宣言はブロック内に 1 回だけ (重複・余分な上書きを固定する)。
  expect(block.match(/height: 100%;/g), `${label}: 100% 宣言の数`).toHaveLength(
    1
  )
  expect(
    block.match(/height: 100dvh;/g),
    `${label}: 100dvh 宣言の数`
  ).toHaveLength(1)
  // dvh が後勝ちする順序であること (逆転すると対応エンジンでも
  // 100% が勝ち、Issue #51 の対策が無効になる)。
  expect(dvh, `${label}: 100dvh は 100% の後に宣言する`).toBeGreaterThan(
    percent
  )
}

describe('アプリシェルの高さの静的ガード (Issue #51)', () => {
  it('T51-01: html, body ブロックは height: 100% の後に height: 100dvh を宣言する', () => {
    const block = cssRuleBlock(/^html,\s*\nbody\s*\{/m, 'html, body')
    expectFallbackThenDvh(block, 'html, body')
  })

  it('T51-02: #root ブロックは height: 100% の後に height: 100dvh を宣言する', () => {
    // `#root canvas {` に誤マッチしないよう、セレクタ直後の `{` を要求する。
    const block = cssRuleBlock(/^#root\s*\{/m, '#root')
    expectFallbackThenDvh(block, '#root')
  })
})
