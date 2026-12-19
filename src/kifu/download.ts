/**
 * 棋譜ファイルのダウンロード用ヘルパー (Issue #168)。
 *
 * `src/kifu/` の中で唯一 DOM に触れる薄いモジュール。テストでは
 * 呼び出し側がスタブに差し替えられるよう、関数は小さく保つ。
 */
import type { KifuRecord } from './types'

/**
 * テキストをファイルとしてダウンロードさせる。
 * Blob + Object URL + アンカークリックの定型処理。
 */
export function downloadTextFile(
  filename: string,
  text: string,
  mime: string
): void {
  downloadBlobFile(filename, new Blob([text], { type: mime }))
}

/**
 * Blob をファイルとしてダウンロードさせる (Issue #345 のリプレイ
 * 動画、Issue #346 のハイライト GIF クリップ用)。`downloadTextFile`
 * と同じ定型 (Blob + Object URL + アンカークリック) で、テキストで
 * ない Blob の保存に使う。
 */
export function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * 棋譜ファイル名: `amanuma-kifu-YYYYMMDD-HHmm.yaml` (形式は YAML のみ)。
 * 時刻部分はレコードの `playedAt` から (ローカル時刻ではなく
 * 記録された UTC 表記をそのまま使う — 再生・照合で一意に辿れるため)。
 */
export function kifuFilename(record: KifuRecord): string {
  const digits = record.playedAt.replace(/[^0-9]/g, '')
  const stamp = `${digits.slice(0, 8)}-${digits.slice(8, 12)}`
  return `amanuma-kifu-${stamp}.yaml`
}
