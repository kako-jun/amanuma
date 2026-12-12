/**
 * 棋譜の Markdown レンダリング (Issue #168)。
 *
 * 人間が読むための記録: 見出し (モード / 難易度 / 結果 / スコア / 日時)、
 * 初期盤面、着手一覧 (1 手 1 行)、最終盤面を出す。再生には使わない
 * (正典は YAML)。
 */
import type { KifuRecord } from './types'

const MODE_LABELS: Record<KifuRecord['mode'], string> = {
  puzzle: 'お題',
  timeAttack: 'タイムアタック',
  scoreAttack: 'スコアアタック',
}
const DIFFICULTY_LABELS: Record<KifuRecord['difficulty'], string> = {
  easy: 'やさしい',
  normal: 'ふつう',
  hard: 'むずかしい',
}

function resultSummary(record: KifuRecord): string {
  const { result } = record
  if (record.versus) {
    const winner =
      result.winner === null ? '勝者なし' : `P${result.winner + 1} の勝ち`
    return result.kind === 'timeAttack' ? `777達成 — ${winner}` : winner
  }
  return result.kind === 'timeAttack' ? '777達成' : 'ゲームオーバー'
}

function boardBlock(title: string, board: readonly string[]): string {
  return [`### ${title}`, '', '```', ...board, '```', ''].join('\n')
}

/** 棋譜レコードを人間可読な Markdown 文字列へ変換する。 */
export function renderKifuMarkdown(record: KifuRecord): string {
  const lines: string[] = []
  lines.push('# アマヌマ棋譜')
  lines.push('')
  lines.push(`- 日時: ${record.playedAt}`)
  lines.push(
    `- モード: ${MODE_LABELS[record.mode]} / 難易度: ${DIFFICULTY_LABELS[record.difficulty]} / ${record.versus ? '対戦' : 'シングル'}`
  )
  lines.push(`- 結果: ${resultSummary(record)}`)
  lines.push(
    `- スコア: ${record.result.scores
      .map((s, i) => (record.versus ? `P${i + 1} ${s}` : `${s}`))
      .join(' / ')}`
  )
  lines.push(`- 経過時間: ${record.result.elapsedMs}ms`)
  lines.push('')

  record.initialBoards.forEach((board, i) => {
    lines.push(
      boardBlock(record.versus ? `初期盤面 (P${i + 1})` : '初期盤面', board)
    )
  })

  lines.push('## 着手')
  lines.push('')
  if (record.moves.length === 0) {
    lines.push('(着手なし)')
    lines.push('')
  }
  record.moves.forEach((m, i) => {
    const piece = record.pieces[m.player]?.[m.piece]
    const pieceLabel = piece
      ? `${piece.shape}(${piece.cells.map(c => c[0]).join(',')})`
      : '?'
    const playerLabel = record.versus ? ` P${m.player + 1}` : ''
    const outcome =
      m.cleared > 0
        ? `${m.cleared}個消去 / ${m.chains}連鎖 / +${m.score}点`
        : `消去なし / +${m.score}点`
    // お邪魔落下は試行ごとに「値@列」を並べ、試行の区切りは ` | `。
    const droppedLabel = m.garbageDropped
      .map(attempt => attempt.map(([v, c]) => `${v}@${c}列`).join(','))
      .join(' | ')
    const garbage =
      record.versus && (m.garbageSent > 0 || m.garbageDropped.length > 0)
        ? ` / お邪魔 送信${m.garbageSent} 落下[${droppedLabel}]`
        : ''
    lines.push(
      `${i + 1}.${playerLabel} ${pieceLabel} を ${m.col} 列目に配置 (行 ${m.row}) — ${outcome}${garbage}`
    )
  })
  lines.push('')

  record.finalBoards.forEach((board, i) => {
    lines.push(
      boardBlock(record.versus ? `最終盤面 (P${i + 1})` : '最終盤面', board)
    )
  })

  return lines.join('\n')
}
