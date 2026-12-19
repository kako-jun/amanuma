// @vitest-environment jsdom
/**
 * UI 文字列辞書 (src/lib/i18n.ts) のテスト (Issue #203)。
 *
 * vitest.config は src/lib/** を node 環境で実行するため、このファイルは
 * 先頭の docblock で jsdom を指定する (localStorage が必要、
 * language.test.ts と同じ流儀)。
 *
 * 辞書の完全性 (キー集合・プレースホルダ集合・ja 文言のバイト同一) と
 * `t()` の置換規則・言語解決を固定する。ja の文言は各シーンへ
 * ハードコードされていた文字列そのものであり、I18N-04 がその全量を
 * リテラルで固定する (日本語表示を変えないためのピン)。なお
 * backButton は #204 の「もどる」統一、棋譜行は #195 の Markdown 廃止
 * に追随した文言を固定する。キー注釈 ((R) / (Esc) / [1] / [2]) と
 * replayHint は #199 で撤去し、リプレイ操作ボタンの文言
 * (replayPrev / replayNext / replayPause / replayResume) を追加した。
 * I18N-05 は欠番: 「en で各画面が英語になる」観点はシーン別テスト
 * (T203-* / TC-203-* / BB203-* / P203-*) が担う。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { STRINGS, t, type StringKey } from './i18n'
import { TITLE_MENU_LABELS } from '../scenes/TitleScene'
import { getLanguage, setLanguage } from './language'
import * as scoreDisplay from '../game/scoreDisplay'

/** テンプレート中の `{name}` プレースホルダ名の集合 (ソート済み)。 */
function placeholderNames(template: string): string[] {
  return [
    ...new Set([...template.matchAll(/\{(\w+)\}/g)].map(m => m[1])),
  ].sort()
}

describe('i18n 辞書 (Issue #203)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('I18N-01: en のキー集合は ja と完全一致し、ja のキー数はちょうど 47 (#346 でハイライト用 7 キーを追加し計画追加で replayShareAll を追加 (replayRecording は GIF 化で replayCreating へ置換)、#199 で replayHint を撤去し操作ボタン 4 キーを追加、#200 で目標ラベル 3 キーを追加、#228 レビュー修正でスラッシュ複合行の 4 キー (problemDetail / battleMovesDetail / replayInitialStep / replayStep) を両言語から削除、#267 で panel* キーを単一エディタ構成の 5 件へ差し替え、#44 で chainPopup を追加、#315 で chainPopup を英語固定化し両言語から削除、#343 で replayToTitle を削除しリプレイ左上は backButton 既定へ、#345 でリプレイ動画行の 2 キー (replayVideo / replayVideoStop) を追加、#352 で replayVideoStop を削除し動画行の状態ラベル 3 キー (replayVideoEncoding / replayVideoSave / replayVideoShare) を追加)', () => {
    expect(Object.keys(STRINGS.ja)).toHaveLength(47)
    expect(Object.keys(STRINGS.en).sort()).toEqual(
      Object.keys(STRINGS.ja).sort()
    )
  })

  it('I18N-02: どちらの言語にも空文字・空白だけの値はない', () => {
    for (const lang of ['ja', 'en'] as const) {
      for (const [key, value] of Object.entries(STRINGS[lang])) {
        expect(value.trim(), `${lang}.${key}`).not.toBe('')
      }
    }
  })

  it('I18N-03: プレースホルダ名の集合はキーごとに ja / en で一致し、テンプレートキーは正確に固定される', () => {
    const expected: Partial<Record<StringKey, string[]>> = {
      setupMode: ['value'],
      setupDifficulty: ['value'],
      resultMoves: ['moves'],
      goalScoreWithinMoves: ['maxMoves', 'targetScore'],
      replayHighlightChain: ['level'],
    }
    for (const key of Object.keys(STRINGS.ja) as StringKey[]) {
      const jaNames = placeholderNames(STRINGS.ja[key])
      const enNames = placeholderNames(STRINGS.en[key])
      expect(enNames, key).toEqual(jaNames)
      // テンプレートを持つのは上の 5 キーだけで、残り 40 キーは無い。
      expect(jaNames, key).toEqual(expected[key] ?? [])
    }
  })

  it('I18N-04: STRINGS.ja は現在の ja 文言 47 件とバイト単位で一致する (#204 / #195 の追随込み、#228 レビュー修正で複合行 4 キーを削除、#256 の区切り統一込み、#267 で panel* キーを単一エディタ構成へ差し替え、#44 で chainPopup を追加、#315 で chainPopup を英語固定化し削除、#343 で replayToTitle を削除、#345 で replayVideo / replayVideoStop を追加、#346 でハイライト用 7 キーを追加、#352 で replayVideoStop を削除し replayVideoEncoding / replayVideoSave / replayVideoShare を追加)', () => {
    expect(STRINGS.ja).toEqual({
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
    })
    // Issue #343: リプレイ左上の専用キー replayToTitle は両言語とも
    // 存在しない (ラベルは backButton 既定の「もどる」/ 'BACK')。
    expect('replayToTitle' in STRINGS.ja).toBe(false)
    expect('replayToTitle' in STRINGS.en).toBe(false)
    // back と backButton は別キー (使う場所が違う) だが、文言は #204 で
    // どちらも「もどる」に統一された。en では 'BACK' で一致する。
    expect(STRINGS.ja.back).toBe('もどる')
    expect(STRINGS.ja.backButton).toBe('もどる')
    expect(STRINGS.en.back).toBe(STRINGS.en.backButton)
  })

  it('I18N-06b: パラメータ値に {…} や $& を含んでも、そのまま文字として差し込まれる (再帰置換しない)', () => {
    expect(
      t(
        'goalScoreWithinMoves',
        { maxMoves: 1, targetScore: '{maxMoves}' },
        'en'
      )
    ).toBe('GOAL: SCORE {maxMoves} WITHIN 1 MOVES')
    expect(t('resultMoves', { moves: '$&' }, 'ja')).toBe('$& 手')
  })

  it('I18N-06: プレースホルダ置換が ja / en の両方で効く', () => {
    expect(
      t('goalScoreWithinMoves', { maxMoves: 7, targetScore: 1200 }, 'ja')
    ).toBe('目標：7手以内に1200点')
    expect(
      t('goalScoreWithinMoves', { maxMoves: 7, targetScore: 1200 }, 'en')
    ).toBe('GOAL: SCORE 1200 WITHIN 7 MOVES')
    expect(t('resultMoves', { moves: 3 }, 'en')).toBe('3 MOVES')
  })

  it('I18N-07: 第 3 引数の明示言語は保存値より優先される (両方向)', () => {
    setLanguage('en')
    expect(t('optionsTitle', undefined, 'ja')).toBe('設定')
    setLanguage('ja')
    expect(t('optionsTitle', undefined, 'en')).toBe('SETTINGS')
  })

  it('I18N-08: 言語省略時は getLanguage() に従う (未設定は ja、切替に追随する)', () => {
    expect(getLanguage()).toBe('ja')
    expect(t('optionsTitle')).toBe('設定')
    setLanguage('en')
    expect(t('optionsTitle')).toBe('SETTINGS')
    setLanguage('ja')
    expect(t('optionsTitle')).toBe('設定')
  })

  it('I18N-09: 欠けたパラメータは {name} のまま残り例外は投げず、余分なパラメータは無視される', () => {
    expect(t('resultMoves', {}, 'en')).toBe('{moves} MOVES')
    expect(t('resultMoves', undefined, 'ja')).toBe('{moves} 手')
    expect(t('goalScoreWithinMoves', { maxMoves: 5 }, 'en')).toBe(
      'GOAL: SCORE {targetScore} WITHIN 5 MOVES'
    )
    expect(t('resultMoves', { moves: 3, extra: 'x' }, 'en')).toBe('3 MOVES')
  })

  it('I18N-10: 繰り返し呼んでも結果は純粋 (テンプレートは書き換わらない)', () => {
    expect(t('resultMoves', { moves: 3 }, 'ja')).toBe('3 手')
    expect(t('resultMoves', { moves: 3 }, 'ja')).toBe('3 手')
    expect(STRINGS.ja.resultMoves).toBe('{moves} 手')
  })

  it('I18N-11: 廃止されたスラッシュ複合行の辞書キー (problemDetail / battleMovesDetail / replayInitialStep / replayStep) と battleScoreAttackDetailText は存在しない (Issue #228 レビュー修正: 不在の固定)', () => {
    for (const key of [
      'problemDetail',
      'battleMovesDetail',
      'replayInitialStep',
      'replayStep',
    ] as const) {
      expect(STRINGS.ja).not.toHaveProperty(key)
      expect(STRINGS.en).not.toHaveProperty(key)
    }
    expect(scoreDisplay).not.toHaveProperty('battleScoreAttackDetailText')
    // 廃止された複合表記の断片は、どちらの辞書のどの値にも残っていない。
    for (const lang of ['ja', 'en'] as const) {
      for (const value of Object.values(STRINGS[lang])) {
        expect(value).not.toContain('/ SCORE:')
        expect(value).not.toContain('P1:')
      }
    }
  })

  it('I18N-13: ラベル:値 形のキーは区切り規約に従う — ja は全角「：」のみ、en は半角 ": " (Issue #256)', () => {
    // テンプレートキーは {value} 等を実値に置換した完成形で検証する。
    // なお言語行リテラル (OptionsScene の「言語 / Language：…」等、辞書キーでは
    // ない完成形) は、ここではなく OptionsScene.test.ts の完全一致ピンで
    // 固定されている。
    const completed: Record<string, Record<'ja' | 'en', string>> = {
      setupMode: {
        ja: t(
          'setupMode',
          { value: t('modeTimeAttack', undefined, 'ja') },
          'ja'
        ),
        en: t(
          'setupMode',
          { value: t('modeTimeAttack', undefined, 'en') },
          'en'
        ),
      },
      setupDifficulty: {
        ja: t(
          'setupDifficulty',
          { value: t('difficultyNormal', undefined, 'ja') },
          'ja'
        ),
        en: t(
          'setupDifficulty',
          { value: t('difficultyNormal', undefined, 'en') },
          'en'
        ),
      },
      soundOn: { ja: STRINGS.ja.soundOn, en: STRINGS.en.soundOn },
      soundOff: { ja: STRINGS.ja.soundOff, en: STRINGS.en.soundOff },
      goalMake777: { ja: STRINGS.ja.goalMake777, en: STRINGS.en.goalMake777 },
      goalClearTargets: {
        ja: STRINGS.ja.goalClearTargets,
        en: STRINGS.en.goalClearTargets,
      },
      goalScoreWithinMoves: {
        ja: t('goalScoreWithinMoves', { maxMoves: 7, targetScore: 1200 }, 'ja'),
        en: t('goalScoreWithinMoves', { maxMoves: 7, targetScore: 1200 }, 'en'),
      },
    }
    for (const [key, forms] of Object.entries(completed)) {
      expect(forms.ja, `${key} ja`).toContain('：')
      expect(forms.ja, `${key} ja`).not.toContain(': ')
      expect(forms.ja, `${key} ja`).not.toContain(':')
      // ja は区切りの直後に空白を置かない («サウンド： ON» のような
      // 全角コロン+空白形も弾く)。
      expect(forms.ja, `${key} ja`).not.toMatch(/[:：]\s/)
      // 区切りはコロン1種のみ: スラッシュ区切りは ja / en とも混入させない。
      expect(forms.ja, `${key} ja`).not.toContain(' / ')
      expect(forms.en, `${key} en`).toContain(': ')
      expect(forms.en, `${key} en`).not.toContain('：')
      expect(forms.en, `${key} en`).not.toContain(' / ')
    }
    // en 辞書ピンは I18N-05 欠番のためシーン別テストが担うが、#256 で
    // 変わった en のサウンド行だけはここでも新値を固定する。
    expect(STRINGS.en.soundOn).toBe('SOUND: ON')
    expect(STRINGS.en.soundOff).toBe('SOUND: OFF')
  })

  it('I18N-14: 旧リプレイ行ラベルそのもの (ja の完全一致「リプレイ」 / en の完全一致「REPLAY」) はどちらの辞書のどの値にも残っていない (Issue #270: replayRow は「リプレイ再生」 / "REPLAY PLAYBACK" へ改名。部分一致では新ラベルが引っかかるため完全一致で固定する)', () => {
    for (const value of Object.values(STRINGS.ja)) {
      expect(value).not.toBe('リプレイ')
    }
    for (const value of Object.values(STRINGS.en)) {
      expect(value).not.toBe('REPLAY')
    }
  })

  it('QA315-03: chainPopup キーは ja / en どちらの辞書にも存在しない (連鎖ポップアップのラベルは英語固定で辞書に載せない、Issue #315)', () => {
    expect(STRINGS.ja).not.toHaveProperty('chainPopup')
    expect(STRINGS.en).not.toHaveProperty('chainPopup')
  })

  it('QA315-04: どちらの辞書のどの値も「連鎖」と完全一致せず、en のどの値も単独の「CHAIN」と完全一致しない (旧ラベル文言の残存なし、Issue #315)', () => {
    for (const value of Object.values(STRINGS.ja)) {
      expect(value).not.toBe('連鎖')
    }
    for (const value of Object.values(STRINGS.en)) {
      expect(value).not.toBe('連鎖')
      expect(value).not.toBe('CHAIN')
    }
  })

  it('I18N-12: 保存値が不正値 (fr) のときは ja に倒れる', () => {
    localStorage.setItem('amanuma:lang', 'fr')
    expect(t('optionsTitle')).toBe('設定')
    expect(t('resultMoves', { moves: 2 })).toBe('2 手')
  })

  it('I18N-15: en のラベル / 操作要素 / 見出しは全て大文字で、小文字が許されるのは散文例外の 2 キーだけ (Issue #284)', () => {
    // 分類は「除外方式」: ラベル側のキーを列挙するのではなく、散文として
    // 通常表記を許す例外だけをここに明示し、en 辞書の全キーを走査する。
    // 将来キーが増えたら自動でこの検査の対象になり、新しいラベルが
    // 小文字混じりで追加されれば CI が落ちる。
    const proseExceptions: StringKey[] = [
      'panelSeedPlaceholder',
      'panelJsonPlaceholder',
    ]
    // `{name}` プレースホルダ名は識別子 (小文字を含む) であって表示文言
    // ではないため、小文字検査の前に取り除く ('MODE: {value}' /
    // '{moves} MOVES' / 'GOAL: SCORE {targetScore} WITHIN {maxMoves} MOVES'
    // が通るのはこのため)。
    const stripPlaceholders = (value: string) => value.replace(/\{[^}]*\}/g, '')
    // 例外でない全キーは小文字を含まない。
    for (const key of Object.keys(STRINGS.en) as StringKey[]) {
      if (proseExceptions.includes(key)) continue
      expect(stripPlaceholders(STRINGS.en[key]), `en.${key}`).not.toMatch(
        /[a-z]/
      )
    }
    // 例外集合そのものを固定する: 小文字を実際に含むキーの集合が例外の
    // 2 件と正確に一致すること (例外が黙って増えることも、例外指定が
    // 陳腐化して残ることも、どちらもここで落ちる)。
    const keysWithLowercase = (Object.keys(STRINGS.en) as StringKey[]).filter(
      key => /[a-z]/.test(stripPlaceholders(STRINGS.en[key]))
    )
    expect(keysWithLowercase.sort()).toEqual([...proseExceptions].sort())
  })

  it('QA319-04: en の表示値としての "PROBLEM" は、タイトルメニューラベル (TITLE_MENU_LABELS.en) と辞書 (STRINGS.en) の全値のどこにも完全一致で残っていない (Issue #319: 表示は CHALLENGE へ統一。内部識別子 kind "problem" やファイル名は対象外のため、repo 全体 grep ではなく表示値の列挙走査で固定する。I18N-14 と同じ流儀)', () => {
    for (const value of Object.values(TITLE_MENU_LABELS.en)) {
      expect(value).not.toBe('PROBLEM')
    }
    for (const value of Object.values(STRINGS.en)) {
      expect(value).not.toBe('PROBLEM')
    }
    // 置き換え先そのものもここで固定する (ゼロ件だけでは空振りを検出できない)。
    expect(TITLE_MENU_LABELS.en.problem).toBe('CHALLENGE')
    expect(STRINGS.en.panelJsonPlaceholder).toBe(
      'Enter challenge JSON or a challenge URL'
    )
    // ja の表示は完全不変 (DT-1: ja×表示は切り分け対象外で従来通り)。
    expect(TITLE_MENU_LABELS.ja.problem).toBe('問題')
    expect(STRINGS.ja.panelJsonPlaceholder).toBe(
      '問題JSON または 問題URL を入力'
    )
  })

  it('QA319-05: en の表示文 (タイトルメニューラベル全値・辞書全値) には "problem" が大小無視の部分一致でも残っていない (Issue #319: プレースホルダ文中の "problem JSON / problem URL" のような文内残存を拾うため部分一致で固定する。走査対象は表示値だけなので、内部識別子は自然に対象外)', () => {
    for (const [kind, value] of Object.entries(TITLE_MENU_LABELS.en)) {
      expect(value, `TITLE_MENU_LABELS.en.${kind}`).not.toMatch(/problem/i)
    }
    for (const [key, value] of Object.entries(STRINGS.en)) {
      expect(value, `STRINGS.en.${key}`).not.toMatch(/problem/i)
    }
  })

  it('N352-QA-31: #345 で追加され #352 で廃止された replayVideoStop キーは ja / en 両辞書に存在しない (不在の固定)', () => {
    expect('replayVideoStop' in STRINGS.ja).toBe(false)
    expect('replayVideoStop' in STRINGS.en).toBe(false)
    expect(Object.keys(STRINGS.ja)).not.toContain('replayVideoStop')
    expect(Object.keys(STRINGS.en)).not.toContain('replayVideoStop')
  })
})
