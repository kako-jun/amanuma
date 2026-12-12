/**
 * UI 文字列の辞書 (Issue #203、全画面の英語ローカライズ)。
 *
 * 日本語を正本 (base locale) とし、`StringKey` の型は ja のキーから
 * 導出する (esuna / libra の辞書と同じ流儀を本リポジトリの慣習に
 * 合わせたもの)。英語辞書は `Record<StringKey, string>` で型付け
 * されるため、キーの追加・削除は両言語へ同時に反映しなければ
 * 型検査を通らない。
 *
 * 言語の解決は `src/lib/language.ts` の `getLanguage()` が正本で、
 * 本モジュールは文字列の対応表と `{name}` 形式のプレースホルダ
 * 置換だけを担う。`t()` の第 3 引数で言語を明示できるのは、
 * 構築時に言語を保持するシーン (TitleScene 等) が再読込なしに
 * 自分の保持値で描き直すためである。
 *
 * ja の値は各シーンにハードコードされていた文字列とバイト単位で
 * 同一に保つ (日本語表示は Issue #203 以前と変えない)。
 */
import { getLanguage, type Language } from './language'

const ja = {
  modeTimeAttack: 'タイムアタック',
  modeScoreAttack: 'スコアアタック',
  difficultyEasy: 'やさしい',
  difficultyNormal: 'ふつう',
  difficultyHard: 'むずかしい',
  setupMode: 'モード：{value}',
  setupDifficulty: '難易度：{value}',
  setupStart: 'はじめる',
  back: 'もどる',
  backButton: 'もどる',
  optionsTitle: '設定',
  soundOn: 'サウンド ON',
  soundOff: 'サウンド OFF',
  resultClear: 'クリア!',
  resultGameOver: 'ゲームオーバー',
  resultWin: 'あなたの勝ち',
  resultLose: 'あなたの負け',
  resultRetry: 'もう一度',
  resultToTitle: 'タイトルへ',
  resultMoves: '{moves} 手',
  kifuYamlRow: '棋譜 (YAML)',
  replayRow: 'リプレイ',
  problemDetail: '{moves} 手 / SCORE: {score}',
  goalMake777: '目標: 777を作る',
  goalClearTargets: '目標: 7を全部消す',
  goalScoreWithinMoves: '目標: {maxMoves}手以内に{targetScore}点',
  versusMovesDetail: 'P1: {p1} 手 / P2: {p2} 手',
  verifiedLabel: '解あり検証済み',
  replayToTitle: 'タイトルへ',
  replayPrev: '前へ',
  replayNext: '次へ',
  replayPause: '一時停止',
  replayResume: '再生',
  replayInitialStep: '初期局面 (0 / {total} 手)',
  replayStep: '{step} 手目 / {total} 手',
  panelImportButton: '問題を開始',
  panelSeedPlaceholder: 'シード',
  panelPastePlaceholder: '問題URL または 問題JSON を貼り付け',
  panelPasteButton: '貼り付けで開始',
  panelCopySeed: 'シードをコピー',
  panelCopyLink: 'リンクをコピー',
} as const

/** 辞書のキー (ja のキーが正本)。 */
export type StringKey = keyof typeof ja

const en: Record<StringKey, string> = {
  modeTimeAttack: 'TIME ATTACK',
  modeScoreAttack: 'SCORE ATTACK',
  difficultyEasy: 'EASY',
  difficultyNormal: 'NORMAL',
  difficultyHard: 'HARD',
  setupMode: 'MODE: {value}',
  setupDifficulty: 'DIFFICULTY: {value}',
  setupStart: 'START',
  back: 'BACK',
  backButton: 'BACK',
  optionsTitle: 'SETTINGS',
  soundOn: 'SOUND ON',
  soundOff: 'SOUND OFF',
  resultClear: 'CLEAR!',
  resultGameOver: 'GAME OVER',
  resultWin: 'YOU WIN',
  resultLose: 'YOU LOSE',
  resultRetry: 'RETRY',
  resultToTitle: 'BACK TO TITLE',
  resultMoves: '{moves} MOVES',
  kifuYamlRow: 'KIFU (YAML)',
  replayRow: 'REPLAY',
  problemDetail: '{moves} MOVES / SCORE: {score}',
  goalMake777: 'Goal: make a 777',
  goalClearTargets: 'Goal: clear all 7s',
  goalScoreWithinMoves: 'Goal: score {targetScore} within {maxMoves} moves',
  versusMovesDetail: 'P1: {p1} MOVES / P2: {p2} MOVES',
  verifiedLabel: 'SOLUTION VERIFIED',
  replayToTitle: 'BACK TO TITLE',
  replayPrev: 'PREV',
  replayNext: 'NEXT',
  replayPause: 'PAUSE',
  replayResume: 'RESUME',
  replayInitialStep: 'START (0 / {total} MOVES)',
  replayStep: 'MOVE {step} / {total}',
  panelImportButton: 'Start problem',
  panelSeedPlaceholder: 'Seed',
  panelPastePlaceholder: 'Paste a problem URL or problem JSON',
  panelPasteButton: 'Start from paste',
  panelCopySeed: 'Copy seed',
  panelCopyLink: 'Copy link',
}

/** 言語ごとの文字列辞書。 */
export const STRINGS: Record<Language, Record<StringKey, string>> = { ja, en }

/**
 * キーに対応する文字列を返し、`{name}` プレースホルダを
 * `params[name]` で置換する。
 *
 * `params` に無いプレースホルダはそのまま (`{name}` の形で)
 * 残す (例外は投げない)。呼び出し側がテンプレートに必要な
 * パラメータを渡し忘れた場合でも表示自体は継続できるように
 * するための、単純で予測可能な振る舞いとして固定する。
 */
export function t(
  key: StringKey,
  params?: Record<string, string | number>,
  lang: Language = getLanguage()
): string {
  const template = STRINGS[lang][key]
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  )
}
