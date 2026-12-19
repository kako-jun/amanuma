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
 * ja の値は原則として各シーンにハードコードされていた文字列と
 * バイト単位で同一に保つ (日本語表示は Issue #203 以前と変えない)。
 * 例外は Issue #256 の区切り統一で意図的に変更した値のみ:
 * ラベルと値の区切りは全画面でコロン 1 種に統一し、ja は全角「：」、
 * en は半角 ": " とする (サウンド行・目標表示が対象。タイトル選択段の
 * モード / 難易度は従来から全角で、この規約に一致していた)。
 *
 * 英語のラベル / 操作要素 / 見出しは全て大文字で統一する
 * (Issue #284)。散文 (入力欄のプレースホルダ、エラー文、説明文)
 * は文頭大文字の通常表記のままにする。
 *
 * 演出系で英語固定のラベル (連鎖ポップアップの CHAIN、補助行の
 * CHAIN / QUOTA、BEST、BEST UPDATED! 等) は言語に依らないため
 * 本辞書には載せない (Issue #315、DESIGN.md §3)。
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
  soundOn: 'サウンド：ON',
  soundOff: 'サウンド：OFF',
  resultClear: 'クリア',
  resultGameOver: 'ゲームオーバー',
  resultWin: 'あなたの勝ち',
  resultLose: 'あなたの負け',
  resultRetry: 'もう一度',
  resultToTitle: 'タイトルへ',
  resultMoves: '{moves} 手',
  kifuRow: '棋譜',
  replayRow: 'リプレイ再生',
  goalMake777: '目標：777を作る',
  goalClearTargets: '目標：7を全部消す',
  goalScoreWithinMoves: '目標：{maxMoves}手以内に{targetScore}点',
  verifiedLabel: '解あり検証済み',
  replayPrev: '前へ',
  replayNext: '次へ',
  replayPause: '一時停止',
  replayResume: '再生',
  replayHighlights: 'ハイライト',
  replayHighlightChain: '{level}連鎖',
  replayHighlightPinch: 'ピンチ脱出',
  replayHighlightNone: 'ハイライトなし',
  replayHighlightPrevPage: '前のページ',
  replayHighlightNextPage: '次のページ',
  replayCreating: 'ハイライト作成中',
  replayShareAll: '全部シェア',
  replayVideo: '動画',
  replayVideoEncoding: '作成中',
  replayVideoSave: '保存',
  replayVideoShare: 'シェア',
  panelStartButton: 'はじめる',
  panelSeedPlaceholder: 'シード',
  panelJsonPlaceholder: '問題JSON または 問題URL を入力',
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
  soundOn: 'SOUND: ON',
  soundOff: 'SOUND: OFF',
  resultClear: 'CLEAR',
  resultGameOver: 'GAME OVER',
  resultWin: 'YOU WIN',
  resultLose: 'YOU LOSE',
  resultRetry: 'RETRY',
  resultToTitle: 'BACK TO TITLE',
  resultMoves: '{moves} MOVES',
  kifuRow: 'KIFU',
  replayRow: 'REPLAY PLAYBACK',
  goalMake777: 'GOAL: MAKE A 777',
  goalClearTargets: 'GOAL: CLEAR ALL 7S',
  goalScoreWithinMoves: 'GOAL: SCORE {targetScore} WITHIN {maxMoves} MOVES',
  verifiedLabel: 'SOLUTION VERIFIED',
  replayPrev: 'PREV',
  replayNext: 'NEXT',
  replayPause: 'PAUSE',
  replayResume: 'RESUME',
  replayHighlights: 'HIGHLIGHTS',
  replayHighlightChain: '{level} CHAIN',
  replayHighlightPinch: 'PINCH ESCAPE',
  replayHighlightNone: 'NO HIGHLIGHTS',
  replayHighlightPrevPage: 'PREV PAGE',
  replayHighlightNextPage: 'NEXT PAGE',
  replayCreating: 'CREATING HIGHLIGHTS',
  replayShareAll: 'SHARE ALL',
  replayVideo: 'VIDEO',
  replayVideoEncoding: 'ENCODING',
  replayVideoSave: 'SAVE',
  replayVideoShare: 'SHARE',
  panelStartButton: 'START',
  panelSeedPlaceholder: 'Seed',
  panelJsonPlaceholder: 'Enter challenge JSON or a challenge URL',
  panelCopySeed: 'COPY SEED',
  panelCopyLink: 'COPY LINK',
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
