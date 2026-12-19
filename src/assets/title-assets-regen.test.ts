/**
 * タイトルアセット再生成の決定性テスト (Issue #208、T208-G01)。
 *
 * 環境変数 `AMANUMA_TITLE_ASSETS_REGEN=1` が設定されているときだけ
 * 実行する (未設定では丸ごと skip)。設定されているのに python3 /
 * PIL / Noto Sans CJK Bold フォントが使えない場合は skip ではなく
 * FAIL にする (設定した人の環境不備を緑で見逃さないため、
 * nixie-regen.test.ts と同じ哲学)。生成スクリプトはフォント欠落時に
 * ハードフェイルするため、その場合も execFileSync の例外で fail する。
 *
 * 再生成は一時ディレクトリへ出力し、コミット済みアセットには
 * 一切触れない。比較対象は生成スクリプトの全出力 (タイトルロゴ 1 点 /
 * メニュー PNG 12 点 (howto は Issue #365) / リザルト見出し PNG 4 点 (英語のみ、Issue #262) / 設定画面見出し PNG
 * 1 点 (英語のみ、Issue #257 / #262) / ポーズ見出し PNG 1 点 (英語のみ、Issue #43) /
 * はじめる 2 点 / リザルト行 4 点) で、各点の sha256 が
 * `src/assets/` のコミット済みファイルと一致することを固定する。
 * 見出しの共通化 (render_dot_matrix 化) がロゴ / メニューの出力を
 * 1 バイトも変えていないことの固定も兼ねる。
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const regen = process.env.AMANUMA_TITLE_ASSETS_REGEN

const OUTPUT_NAMES = [
  'title-logo.png',
  'title-menu-ja-continue.png',
  'title-menu-ja-single.png',
  'title-menu-ja-battle.png',
  'title-menu-ja-problem.png',
  'title-menu-ja-options.png',
  'title-menu-ja-howto.png',
  'title-menu-en-continue.png',
  'title-menu-en-single.png',
  'title-menu-en-battle.png',
  'title-menu-en-problem.png',
  'title-menu-en-options.png',
  'title-menu-en-howto.png',
  'result-heading-en-gameover.png',
  'result-heading-en-cleared.png',
  'result-heading-en-win.png',
  'result-heading-en-lose.png',
  'settings-heading-en.png',
  'pause-heading-en.png',
  'menu-setup-ja-start.png',
  'menu-setup-en-start.png',
  'menu-result-ja-retry.png',
  'menu-result-ja-replay.png',
  'menu-result-en-retry.png',
  'menu-result-en-replay.png',
]

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

describe.skipIf(!regen)('タイトルアセット再生成の決定性 (Issue #208)', () => {
  it('T208-G01: 再生成した全出力 25 点 (ロゴ 1 点 / メニュー 12 点 / 見出し 4 点 / 設定見出し 1 点 / ポーズ見出し 1 点 / はじめる 2 点 / リザルト行 4 点) がコミット済みアセットとバイト一致する', () => {
    // Issue #235: 「タイトルへ」のリザルト行画像は廃止 (左上 BackButton 化)。
    // Issue #257: 設定画面見出しが増えた。Issue #262: 見出しは英語のみとなり 24 点。
    // Issue #43: ポーズ見出し (pause-heading-en.png) が増えて 25 点。
    // Issue #343: 結果画面の棋譜行画像は廃止 (棋譜ダウンロードは
    // リプレイ画面に一本化) し 23 点。
    // Issue #365: あそびかた入口行 (howto) が増えて 25 点。
    expect(OUTPUT_NAMES).toHaveLength(25)
    expect(OUTPUT_NAMES).not.toContain('menu-result-ja-title.png')
    expect(OUTPUT_NAMES).not.toContain('menu-result-en-title.png')
    expect(OUTPUT_NAMES).not.toContain('menu-result-ja-kifu.png')
    expect(OUTPUT_NAMES).not.toContain('menu-result-en-kifu.png')
    // 設定済みなのに PIL が無い場合は skip ではなく fail。
    expect(() =>
      execFileSync('python3', ['-c', 'import PIL'], { encoding: 'utf8' })
    ).not.toThrow()

    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
    const outDir = mkdtempSync(join(tmpdir(), 'amanuma-title-assets-regen-'))
    execFileSync('python3', ['tools/make-title-assets.py', outDir], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
    // 出力ファイルの集合そのものを固定する (Issue #262 監査): 共通ファイルの
    // バイト一致だけでは、生成器が JA 見出し等の余分なファイルを再び
    // 出力し始めても検出できないため、実出力ディレクトリの一覧が
    // OUTPUT_NAMES とちょうど一致することを assert する
    // (nixie-regen.test.ts と同じ流儀)。
    expect(readdirSync(outDir).sort()).toEqual([...OUTPUT_NAMES].sort())
    for (const name of OUTPUT_NAMES) {
      const regenerated = readFileSync(join(outDir, name))
      const committed = readFileSync(join(repoRoot, 'src/assets', name))
      expect(sha256Hex(regenerated), name).toBe(sha256Hex(committed))
    }
  }, 120_000)
})
