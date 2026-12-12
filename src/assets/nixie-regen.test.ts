/**
 * ニキシー管アセット再生成の決定性テスト (Issue #188、NXA-10)。
 *
 * 環境変数 `AMANUMA_NIXIE_DIGITS_SRC` / `AMANUMA_NIXIE_SYMBOLS_SRC` に
 * 規範原画 (生成シート) のパスが両方設定されているときだけ実行する
 * (両方とも未設定では丸ごと skip)。片方だけ設定されている場合は
 * 誤設定として skip ではなく FAIL にする。両方設定されているのに
 * 原画ファイルが無い、または `python3 -c "import PIL"` が失敗する
 * 場合も skip ではなく FAIL にする (設定した人の環境不備を緑で
 * 見逃さないため)。
 *
 * 再生成は一時ディレクトリへ出力し、コミット済みアセットには
 * 一切触れない。出力はグリフ 12 点ちょうどで (台座は含まれない)、
 * 各点の sha256 が `src/assets/` のコミット済みファイルと一致する
 * ことを固定する。
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const digitsSrc = process.env.AMANUMA_NIXIE_DIGITS_SRC
const symbolsSrc = process.env.AMANUMA_NIXIE_SYMBOLS_SRC

const GLYPH_NAMES = [
  ...Array.from({ length: 10 }, (_, i) => `nixie-digit-${i}.png`),
  'nixie-plus.png',
  'nixie-colon.png',
]

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

describe.skipIf(!digitsSrc && !symbolsSrc)(
  'nixie アセット再生成の決定性 (Issue #188)',
  () => {
    it('NXA-10: v2 再生成の出力 12 点がコミット済みアセットとバイト一致する', () => {
      if (!digitsSrc || !symbolsSrc) {
        // 両方未設定なら describe.skipIf で skip されるため、ここに
        // 到達するのは片方だけ設定された誤設定ケースのみ。fail させる。
        throw new Error(
          'AMANUMA_NIXIE_DIGITS_SRC と AMANUMA_NIXIE_SYMBOLS_SRC は両方そろえて設定してください (片方だけの設定は誤設定です): ' +
            `DIGITS_SRC=${digitsSrc ? '設定済み' : '未設定'}, SYMBOLS_SRC=${symbolsSrc ? '設定済み' : '未設定'}`
        )
      }
      // 設定済みなのに原画が無い / PIL が無い場合は skip ではなく fail。
      expect(existsSync(digitsSrc)).toBe(true)
      expect(existsSync(symbolsSrc)).toBe(true)
      expect(() =>
        execFileSync('python3', ['-c', 'import PIL'], { encoding: 'utf8' })
      ).not.toThrow()

      const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
      const outDir = mkdtempSync(join(tmpdir(), 'amanuma-nixie-regen-'))
      execFileSync(
        'python3',
        ['tools/make-nixie-assets.py', 'v2', digitsSrc, symbolsSrc, outDir],
        { cwd: repoRoot, encoding: 'utf8' }
      )
      // 出力はグリフ 12 点ちょうど (nixie-base.png は含まれない)。
      expect(readdirSync(outDir).sort()).toEqual([...GLYPH_NAMES].sort())
      for (const name of GLYPH_NAMES) {
        const regenerated = readFileSync(join(outDir, name))
        const committed = readFileSync(join(repoRoot, 'src/assets', name))
        expect(sha256Hex(regenerated)).toBe(sha256Hex(committed))
      }
    }, 120_000)
  }
)
