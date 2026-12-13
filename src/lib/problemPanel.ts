/**
 * 問題パネル (Issue #169、DOM オーバーレイ)。
 *
 * 最小限の著者/プレイヤー向け UI を canvas 外の DOM で提供する
 * (フッター表示と同じ「HTML シェル」側の仕組み。色・フォントは
 * DESIGN.md のトークン: 背景 #0f0f1a。ボタンは Issue #198 で
 * クリック可能テキストの共有スタイル (太ゴシック・白・シアングロー、
 * 枠なし) に統一した)。
 *
 * - タイトル画面の問題段 (Issue #187): 問題開始フォーム。問題 URL を
 *   開く外部経路のゲーム内版であり、指定と開始の意味論は URL 開始と
 *   同一。入力方法は 2 つあり、どちらも同じ 1 つの問題指定を表す:
 *   (a) フォームフィールド (シード / 目標 / モード / 難易度 /
 *   お邪魔。人数はフィールドではなく読み取り専用行、後述) で
 *   指定を組み立てる、(b) 問題 URL (またはその
 *   クエリ文字列) か問題 JSON をそのまま貼り付ける。開始ボタンは
 *   入力方法ごとに分かれており (「問題を開始」/「貼り付けで開始」)、
 *   どちらの指定で始めるかは押したボタンで一意に決まる。シードだけ入れて他を既定のまま
 *   にするのも、このフォームによる問題開始である (シード開始という
 *   特別な機能は無い)。タイトル画面のメイン段・選択段ではフォームは
 *   出ない。
 * - プレイ中 (シード付き / 問題): 現在のシード表示とコピー、
 *   共有リンクのコピー。
 *
 * 配置はモードで変わる (Issue #209 / #224): 操作要素は原則
 * 右下に置く (タイトル画面のメニューと同じ流儀) ため、'game' モードは
 * ルートへ `problem-panel--game` クラスを付けて右下に固定する。
 * 'problem' モード (タイトル問題段) も Issue #224 で右下へ移した
 * (CSS のベース配置が右下アンカー、フッターと衝突しない bottom)。
 * 誤タップが危険な「戻る」はこの原則の例外で左上のまま
 * (BackButton 側の話であり、このパネルは触らない)。
 *
 * 人数 (プレイヤー) は Issue #223 でフォームの入力ではなくなった:
 * タイトル画面の問題段 players フェーズで一級の選択として選び、
 * フォームでは読み取り専用の行で表示するだけである。開始時の
 * versus 判定は呼び出し側 (main) がその選択から決める。
 *
 * ゲーム本体 (PixiJS) には依存せず、表示切替とコールバックだけを持つ。
 * DOM が無い環境では全て no-op。
 *
 * 表示文は辞書 (Issue #203) から引き、パネルはページの寿命の間
 * 生き続けるため言語変更を購読してその場で差し替える。
 */
import type { GameDifficulty, GameMode } from '../types/GameState'
import type { ProblemGoal } from '../types/Problem'

/** 問題開始フォームの値一式 (Issue #187)。#169 の問題指定に対応する。 */
export interface ProblemFormValues {
  seed: string
  goal: ProblemGoal['type']
  /** goal = scoreWithinMoves の目標スコア (それ以外では不問)。 */
  goalScore: number
  /** goal = scoreWithinMoves の手数上限 (それ以外では不問)。 */
  goalMoves: number
  mode: GameMode
  difficulty: GameDifficulty
  garbage: boolean
}

/**
 * フォームの既定値 (Issue #187)。URL 開始 (parseProblemFromSearch) の
 * 既定と同一: 目標 make777 / モード scoreAttack /
 * 難易度 easy / お邪魔 off。シードだけ入れた場合は旧シード開始と
 * 同じセッション (5×10 / make777) になる。goalScore / goalMoves は
 * URL 形式に既定が無いためフォーム側の初期値として置く。
 * 人数はフォームの値ではない (Issue #223): players フェーズの選択が
 * 正本であり、ここには含まない。
 */
export const PROBLEM_FORM_DEFAULTS: Omit<ProblemFormValues, 'seed'> = {
  goal: 'make777',
  goalScore: 500,
  goalMoves: 10,
  mode: 'scoreAttack',
  difficulty: 'easy',
  garbage: false,
}
import { t } from './i18n'
import { onLanguageChange } from './language'

export interface ProblemPanelHandlers {
  /** フォームの指定で問題を開始する (セッション構築と開始は呼び出し側)。 */
  onStartProblemForm: (values: ProblemFormValues) => void
  /**
   * 問題段で選択済みの人数を返す (Issue #223)。
   * 人数はタイトル画面の問題段 players フェーズで一級の選択として
   * 選ぶものであり、フォームの入力ではない。パネルはこれを
   * 読み取り専用の行として表示し、開始時の versus 判定は
   * 呼び出し側 (main) が同じ選択から決める。
   */
  getProblemPlayers?: () => 'single' | 'versus'
  /**
   * 貼り付けテキストで問題を開始する (URL / クエリ / JSON の解釈と
   * 開始は呼び出し側。不正なテキストでは開始しない)。
   */
  onStartPaste: (text: string) => void
  /** 現在のセッションの共有リンクを返す (無ければ null)。 */
  getShareUrl: () => string | null
  /** 現在のシードを返す (無ければ null)。 */
  getSeed: () => string | null
  /**
   * 現在の問題の検証状態ラベルを返す (Issue #175)。
   * 解あり検証済みのときだけ '解あり検証済み'、未検証なら null
   * (未検証は無表示 — 「解なし」の表示は存在しない)。
   */
  getVerificationLabel?: () => string | null
  /**
   * 現在の問題の目標ラベルを返す (Issue #200)。
   * 目標が無い (通常プレイ等) なら null で無表示。ラベルの文言は
   * 純粋関数 `problemGoalLabelKey` (src/game/problem.ts) が決める
   * 辞書キーとパラメータを、呼び出し側 (src/main.ts) が現在の言語で
   * `t(...)` により組み立てる。
   */
  getGoalLabel?: () => string | null
}

/**
 * 表示モード (Issue #187):
 * 'problem' = タイトル問題段の問題開始フォーム、'game' = プレイ中の
 * シード表示、null = 非表示。
 */
export type ProblemPanelMode = 'problem' | 'game' | null

/**
 * 現在のシーンとタイトル画面の段からパネルの表示モードを決める
 * 純粋関数 (Issue #187)。
 *
 * - タイトル画面では、問題段が開いているときだけ 'problem'
 *   (メイン段・選択段では非表示)。
 * - 問題セッション中の single / versus では 'game'。
 * - それ以外は非表示 (null)。
 *
 * シーン側に依存しないよう文字列で受け取る (visit-counter の
 * `isFooterVisibleForScene` と同じ流儀)。main.ts の
 * `syncProblemPanelMode` はこの判定を適用するだけにする。
 */
export function problemPanelModeFor(
  sceneKey: string,
  titleStage: string,
  hasProblemSession: boolean,
  problemPhase: string = 'form'
): ProblemPanelMode {
  if (sceneKey === 'title') {
    // 問題段でもフォームを出すのは人数が確定した form フェーズ
    // だけ (Issue #223)。players フェーズでは人数行だけが canvas
    // 側に出て、パネルは隠れる。
    return titleStage === 'problem' && problemPhase === 'form'
      ? 'problem'
      : null
  }
  if ((sceneKey === 'single' || sceneKey === 'versus') && hasProblemSession) {
    return 'game'
  }
  return null
}

/**
 * ゲームの現在のビューの向き (Issue #252 レビュー S1)。
 *
 * CSS の `@media (orientation: …)` はウィンドウだけを見て決まるため、
 * ゲーム側のレイアウトモード (縦長ウィンドウ かつ portrait 対応
 * シーンのときだけ portrait、対戦は常時 landscape) と食い違う
 * 場合がある (正方形ウィンドウ、縦長ウィンドウでの対戦)。
 * そのため向きは CSS ではなく、ゲームのレイアウト再計算
 * (main.ts の refreshLayout) が決めたモードを本 API で受け取り、
 * ルート要素の `problem-panel--view-portrait` /
 * `problem-panel--view-landscape` クラスとして CSS へ渡す。
 */
export type ProblemPanelViewOrientation = 'portrait' | 'landscape'

export interface ProblemPanel {
  /** 表示モードを設定する。 */
  setMode: (mode: ProblemPanelMode) => void
  /** ゲームの現在のビューの向きを設定する (Issue #252 レビュー S1)。 */
  setViewOrientation: (orientation: ProblemPanelViewOrientation) => void
  /** シード表示を現在の値へ更新する。 */
  refresh: () => void
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    /* クリップボード不可用環境では黙って諦める (表示は残る) */
  }
}

/** ラベル付きフィールドの行を作る。 */
function fieldRow(labelText: string, control: HTMLElement): HTMLElement {
  const row = el('label', 'problem-panel__field')
  const label = el('span', 'problem-panel__label', labelText)
  row.append(label, control)
  return row
}

function selectOf(
  className: string,
  options: readonly (readonly [string, string])[],
  value: string
): HTMLSelectElement {
  const select = el('select', className)
  for (const [v, label] of options) {
    const opt = el('option', '', label)
    opt.value = v
    select.append(opt)
  }
  select.value = value
  return select
}

/** 問題パネルを生成して body へ取り付ける。 */
export function initProblemPanel(handlers: ProblemPanelHandlers): ProblemPanel {
  if (typeof document === 'undefined' || !document.body) {
    return {
      setMode: () => undefined,
      setViewOrientation: () => undefined,
      refresh: () => undefined,
    }
  }
  const root = el('div', 'problem-panel')
  root.hidden = true

  // --- 問題開始フォーム (タイトル画面の問題段、Issue #187) ---
  const formBox = el('div', 'problem-panel__section')
  const seedInput = el('input', 'problem-panel__input')
  seedInput.placeholder = t('panelSeedPlaceholder')
  const goalSelect = selectOf(
    'problem-panel__select',
    [
      ['make777', '777を作る'],
      ['clearTargets', '盤面の7を全て消す'],
      ['scoreWithinMoves', '手数以内に目標スコア'],
    ] as const,
    PROBLEM_FORM_DEFAULTS.goal
  )
  const goalScoreInput = el('input', 'problem-panel__input')
  goalScoreInput.type = 'number'
  goalScoreInput.min = '1'
  goalScoreInput.value = String(PROBLEM_FORM_DEFAULTS.goalScore)
  const goalMovesInput = el('input', 'problem-panel__input')
  goalMovesInput.type = 'number'
  goalMovesInput.min = '1'
  goalMovesInput.value = String(PROBLEM_FORM_DEFAULTS.goalMoves)
  const goalScoreRow = fieldRow('目標スコア', goalScoreInput)
  const goalMovesRow = fieldRow('手数上限', goalMovesInput)
  const syncGoalRows = (): void => {
    const needsScore = goalSelect.value === 'scoreWithinMoves'
    goalScoreRow.hidden = !needsScore
    goalMovesRow.hidden = !needsScore
  }
  goalSelect.addEventListener('change', syncGoalRows)
  syncGoalRows()
  const modeSelect = selectOf(
    'problem-panel__select',
    [
      ['timeAttack', 'タイムアタック'],
      ['scoreAttack', 'スコアアタック'],
    ] as const,
    PROBLEM_FORM_DEFAULTS.mode
  )
  // 人数はフォームの入力ではない (Issue #223): players フェーズで
  // 選んだ人数を読み取り専用の行で表示するだけ。
  const playersValue = el('span', 'problem-panel__value', 'シングル')
  const difficultySelect = selectOf(
    'problem-panel__select',
    [
      ['easy', 'やさしい'],
      ['normal', 'ふつう'],
      ['hard', 'むずかしい'],
    ] as const,
    PROBLEM_FORM_DEFAULTS.difficulty
  )
  const garbageInput = el('input', 'problem-panel__input')
  garbageInput.type = 'checkbox'
  garbageInput.checked = PROBLEM_FORM_DEFAULTS.garbage
  const formStartButton = el(
    'button',
    'problem-panel__button',
    t('panelImportButton')
  )
  formStartButton.addEventListener('click', () => {
    const seed = seedInput.value.trim()
    if (seed.length === 0) return
    handlers.onStartProblemForm({
      seed,
      goal: goalSelect.value as ProblemFormValues['goal'],
      goalScore: Number(goalScoreInput.value),
      goalMoves: Number(goalMovesInput.value),
      mode: modeSelect.value as GameMode,
      difficulty: difficultySelect.value as GameDifficulty,
      garbage: garbageInput.checked,
    })
  })
  formBox.append(
    fieldRow('シード', seedInput),
    fieldRow('目標', goalSelect),
    goalScoreRow,
    goalMovesRow,
    fieldRow('モード', modeSelect),
    fieldRow('プレイヤー', playersValue),
    fieldRow('難易度', difficultySelect),
    fieldRow('お邪魔', garbageInput),
    formStartButton
  )

  // --- 貼り付け (同じ問題段、同じ指定のもう 1 つの入力方法) ---
  const pasteBox = el('div', 'problem-panel__section')
  const pasteArea = el('textarea', 'problem-panel__textarea')
  pasteArea.placeholder = t('panelPastePlaceholder')
  pasteArea.rows = 3
  const pasteStartButton = el(
    'button',
    'problem-panel__button',
    t('panelPasteButton')
  )
  pasteStartButton.addEventListener('click', () => {
    const text = pasteArea.value.trim()
    if (text.length > 0) handlers.onStartPaste(text)
  })
  pasteBox.append(pasteArea, pasteStartButton)

  // --- シード表示 (プレイ中) ---
  const seedBox = el('div', 'problem-panel__section')
  const seedLabel = el('span', 'problem-panel__seed', '')
  // 解あり検証済みマーカー (Issue #175)。検証済みのときだけ出す。
  const verificationLabel = el('span', 'problem-panel__seed', '')
  verificationLabel.hidden = true
  // 現在の目標表示 (Issue #200)。目標が無いときは無表示。
  const goalLabel = el('span', 'problem-panel__goal', '')
  goalLabel.hidden = true
  const copySeedButton = el(
    'button',
    'problem-panel__button',
    t('panelCopySeed')
  )
  copySeedButton.addEventListener('click', () => {
    const seed = handlers.getSeed()
    if (seed !== null) void copyText(seed)
  })
  const copyLinkButton = el(
    'button',
    'problem-panel__button',
    t('panelCopyLink')
  )
  copyLinkButton.addEventListener('click', () => {
    const url = handlers.getShareUrl()
    if (url !== null) void copyText(url)
  })
  seedBox.append(
    seedLabel,
    goalLabel,
    verificationLabel,
    copySeedButton,
    copyLinkButton
  )

  root.append(formBox, pasteBox, seedBox)
  document.body.appendChild(root)

  let mode: ProblemPanelMode = null
  // 向きの正本はゲームのレイアウトモード (Issue #252 レビュー S1)。
  // main.ts の refreshLayout がシーン遷移とリサイズのたびに
  // setViewOrientation で同期するため、クラスが古いまま残らない。
  // 同期が来る前 (生成直後) は landscape を既定とする。
  let viewOrientation: ProblemPanelViewOrientation = 'landscape'
  const apply = (): void => {
    root.hidden = mode === null
    // 右下配置は両モード共通 (Issue #224 で 'problem' モードも
    // 右下へ移り、CSS のベース配置 .problem-panel が右下アンカーを
    // 担う)。'game' モードは .problem-panel--game クラスで幅
    // キャップ等の上書きだけを受ける (Issue #209)。
    root.classList.toggle('problem-panel--game', mode === 'game')
    root.classList.toggle(
      'problem-panel--view-portrait',
      viewOrientation === 'portrait'
    )
    root.classList.toggle(
      'problem-panel--view-landscape',
      viewOrientation === 'landscape'
    )
    formBox.hidden = mode !== 'problem'
    pasteBox.hidden = mode !== 'problem'
    seedBox.hidden = mode !== 'game'
    if (mode === 'problem') {
      // 人数行は選択済みの人数の読み取り専用表示 (Issue #223)。
      const players = handlers.getProblemPlayers?.() ?? 'single'
      playersValue.textContent = players === 'versus' ? 'バトル' : 'シングル'
    }
    if (mode === 'game') {
      const seed = handlers.getSeed()
      seedLabel.textContent = seed !== null ? `SEED: ${seed}` : ''
      const verification = handlers.getVerificationLabel?.() ?? null
      verificationLabel.textContent = verification ?? ''
      verificationLabel.hidden = verification === null
      const goal = handlers.getGoalLabel?.() ?? null
      goalLabel.textContent = goal ?? ''
      goalLabel.hidden = goal === null
      copySeedButton.hidden = seed === null
      // 共有リンクで表現できない問題 (盤面 / 明示配布列つき) では
      // リンクコピーを出さない (Issue #169 レビュー SHOULD-5:
      // 出しても壊れたリンクか別の問題になるため)。
      copyLinkButton.hidden = handlers.getShareUrl() === null
    }
  }

  // パネルはページの寿命の間生き続ける (破棄経路は無い) ため、
  // 言語変更の購読は解除しない (Issue #203)。検証済みマーカーは
  // handlers 経由で言語依存の文言が返るため、apply() の再実行で追随
  // させる (プレイ中の言語切替でも古い言語のまま残らない)。
  onLanguageChange(() => {
    seedInput.placeholder = t('panelSeedPlaceholder')
    formStartButton.textContent = t('panelImportButton')
    pasteArea.placeholder = t('panelPastePlaceholder')
    pasteStartButton.textContent = t('panelPasteButton')
    copySeedButton.textContent = t('panelCopySeed')
    copyLinkButton.textContent = t('panelCopyLink')
    apply()
  })

  return {
    setMode: next => {
      mode = next
      apply()
    },
    setViewOrientation: next => {
      viewOrientation = next
      apply()
    },
    refresh: apply,
  }
}
