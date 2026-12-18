/**
 * 問題パネル (Issue #169、DOM オーバーレイ)。
 *
 * 最小限の著者/プレイヤー向け UI を canvas 外の DOM で提供する
 * (フッター表示と同じ「HTML シェル」側の仕組み。色・フォントは
 * DESIGN.md のトークン: 背景 #0f0f1a。ボタンは Issue #198 で
 * クリック可能テキストの共有スタイル (太ゴシック・白・シアングロー、
 * 枠なし) に統一した)。
 *
 * - タイトル画面の問題段 (Issue #187、単一エディタ化は Issue #267):
 *   問題開始エディタ。問題 URL を開く外部経路のゲーム内版であり、
 *   指定と開始の意味論は URL 開始と同一。エディタは 1 つの問題指定
 *   (ProblemDefinition) を正本として保持し、フォームフィールド
 *   (シード / 目標 / モード / 難易度 / お邪魔。人数はフィールドでは
 *   なく読み取り専用行、後述) と JSON テキストエリアはその 2 つの
 *   ビューである: フィールドを変えると指定を再構築してテキストへ
 *   正規化 JSON を反映し、テキストを編集して解釈できればその指定を
 *   採用してフィールドへ反映する。開始ボタンは「はじめる」1 つだけ
 *   で、テキストエリア下に置く。有効性は常に「現在テキストエリアに
 *   表示されている文字列」を解釈できるかで判定し、ボタンは有効な
 *   ときだけ押せ、押した場合は表示テキストをパースした指定をその
 *   まま開始するため、表示と開始が食い違うことは構造的に無い。
 *   シードの既定値は '1' で (Issue #320)、エディタは開いた直後から
 *   シード 1 の問題を開始できる。また開いた操作のタップが入力欄へ
 *   着地するタップスルーで自動フォーカスしないよう、入場時に
 *   1 回限りの mousedown ガードを張り、その mousedown を遮断した
 *   ときに限り続く互換 click も 1 回だけ呑む (Issue #320)。
 *   解釈できないテキストは保持したままエラーをテキストエリア下に
 *   その場表示し、開始を無効化する。シードだけ入れて他を既定のまま
 *   にするのも、このエディタによる問題開始である (シード開始という
 *   特別な機能は無い)。タイトル画面のメイン段・選択段ではエディタは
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
 * フォームでは読み取り専用の行で表示するだけである。フォームへの
 * 入場時にエディタの指定の battle をその選択で初期化し (Issue #267:
 * 入場後はエディタの現在の battle を表示する)、テキストから採用した
 * 指定の battle もこの行へ反映される。
 *
 * ゲーム本体 (PixiJS) には依存せず、表示切替とコールバックだけを持つ。
 * DOM が無い環境では全て no-op。
 *
 * 表示文は辞書 (Issue #203) から引き、パネルはページの寿命の間
 * 生き続けるため言語変更を購読してその場で差し替える。
 */
import type { GameDifficulty, GameMode } from '../types/GameState'
import type { ProblemDefinition, ProblemGoal } from '../types/Problem'
import { parseProblem, serializeProblem } from '../game/problem'
import { parseProblemFromSearch } from '../game/problemUrl'

/**
 * フォームの既定値 (Issue #187)。このうち目標 make777 / モード
 * scoreAttack / 難易度 easy / お邪魔 off は URL 開始
 * (parseProblemFromSearch) の既定と同一である。シードだけ入れた
 * 場合は旧シード開始と同じセッション (5×10 / make777) になる。
 * goalScore / goalMoves は URL 形式に既定が無いためフォーム側の
 * 初期値として置く。
 * シードは上記の列挙には含まれない: URL 側にシードの既定は無く、
 * URL 開始はシードを必須とする。シードの既定 '1' はフォーム側
 * だけの既定である (Issue #320): エディタの初期指定はシード 1 の
 * 決定的な問題であり、開いてそのまま開始できる。ユーザーが
 * シード欄を空にする従来のセマンティクス (シード無し) は変えない。
 * 人数はフォームの値ではない (Issue #223): players フェーズの選択が
 * 正本であり、ここには含まない。
 */
export const PROBLEM_FORM_DEFAULTS: {
  seed: string
  goal: ProblemGoal['type']
  goalScore: number
  goalMoves: number
  mode: GameMode
  difficulty: GameDifficulty
  garbage: boolean
} = {
  seed: '1',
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
  /**
   * 表示中のテキストからパースした問題指定で問題を開始する
   * (Issue #267)。セッション構築と開始は呼び出し側。
   */
  onStartProblem: (problem: ProblemDefinition) => void
  /**
   * 問題段で選択済みの人数を返す (Issue #223)。
   * 人数はタイトル画面の問題段 players フェーズで一級の選択として
   * 選ぶものであり、フォームの入力ではない。パネルはフォームへの
   * 入場時にエディタの指定の battle をこれで初期化し (Issue #267)、
   * 読み取り専用の行として表示する。
   */
  getProblemPlayers?: () => 'single' | 'battle'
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
 * 'problem' = タイトル問題段の問題開始エディタ、'game' = プレイ中の
 * シード表示、null = 非表示。
 */
export type ProblemPanelMode = 'problem' | 'game' | null

/**
 * 現在のシーンとタイトル画面の段からパネルの表示モードを決める
 * 純粋関数 (Issue #187)。
 *
 * - タイトル画面では、問題段が開いているときだけ 'problem'
 *   (メイン段・選択段では非表示)。
 * - 問題セッション中の single / battle では 'game'。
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
  if ((sceneKey === 'single' || sceneKey === 'battle') && hasProblemSession) {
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

type InterpretedText =
  | { ok: true; problem: ProblemDefinition }
  | { ok: false; error: string }

/**
 * 表示中のテキストを問題指定として解釈する (Issue #267)。
 *
 * 入力の形で振り分ける: JSON (`{` 始まり) は parseProblem、
 * URL / クエリらしき入力はクエリ部分を取り出して
 * parseProblemFromSearch。問題パラメータを含むが不正なリンクは
 * JSON へフォールバックせず、そのエラーをそのまま返す。
 * 問題パラメータの無いリンクらしき入力は parseProblem のエラーへ
 * 落ちる。
 */
function interpretProblemText(text: string): InterpretedText {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) {
    let search: string | null = null
    try {
      search = new URL(trimmed).search
    } catch {
      const q = trimmed.indexOf('?')
      if (q >= 0) search = trimmed.slice(q)
      else if (trimmed.includes('=')) search = `?${trimmed}`
    }
    if (search !== null) {
      const linked = parseProblemFromSearch(search)
      if (linked !== null) {
        if (!linked.ok) return { ok: false, error: linked.error }
        return { ok: true, problem: linked.session.problem }
      }
    }
  }
  const parsed = parseProblem(trimmed)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  return { ok: true, problem: parsed.value }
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

  // --- 問題開始エディタ (タイトル画面の問題段、Issue #187 / #267) ---
  const formBox = el('div', 'problem-panel__section')
  const seedInput = el('input', 'problem-panel__input')
  seedInput.placeholder = t('panelSeedPlaceholder')
  seedInput.value = PROBLEM_FORM_DEFAULTS.seed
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
  // JSON テキストエリア: フィールドと同じ指定のもう 1 つのビュー。
  const jsonArea = el('textarea', 'problem-panel__textarea')
  jsonArea.placeholder = t('panelJsonPlaceholder')
  jsonArea.rows = 16
  const errorLine = el('div', 'problem-panel__error')
  const startButton = el(
    'button',
    'problem-panel__button',
    t('panelStartButton')
  )

  // エディタが保持する単一の正本の指定 (Issue #267)。初期値は
  // フィールドの既定値から組み立てた、シード既定 '1' (Issue #320)
  // を持つ (盤面は無い) 指定であり、開いた直後から開始できる。
  let currentSpec: ProblemDefinition = {
    version: 1,
    id: `problem-${PROBLEM_FORM_DEFAULTS.seed}`,
    seed: PROBLEM_FORM_DEFAULTS.seed,
    cols: 5,
    rows: 10,
    goal:
      PROBLEM_FORM_DEFAULTS.goal === 'clearTargets'
        ? { type: 'clearTargets' }
        : PROBLEM_FORM_DEFAULTS.goal === 'scoreWithinMoves'
          ? {
              type: 'scoreWithinMoves',
              targetScore: PROBLEM_FORM_DEFAULTS.goalScore,
              maxMoves: PROBLEM_FORM_DEFAULTS.goalMoves,
            }
          : { type: 'make777' },
    mode: PROBLEM_FORM_DEFAULTS.mode,
    battle: false,
    difficulty: PROBLEM_FORM_DEFAULTS.difficulty,
    garbage: PROBLEM_FORM_DEFAULTS.garbage,
  }
  // フォームへ入ってからユーザーが触れたか。エラー行は触れるまで
  // 空のままにする (開始ボタンの有効性は最初から現在のテキストで
  // 判定される)。
  let touched = false

  /** 指定を全フィールドへ反映する (人数行を含む)。 */
  const syncFieldsFromSpec = (spec: ProblemDefinition): void => {
    seedInput.value = spec.seed ?? ''
    goalSelect.value = spec.goal.type
    if (spec.goal.type === 'scoreWithinMoves') {
      goalScoreInput.value = String(spec.goal.targetScore)
      goalMovesInput.value = String(spec.goal.maxMoves)
    }
    syncGoalRows()
    modeSelect.value = spec.mode ?? 'scoreAttack'
    difficultySelect.value = spec.difficulty ?? 'easy'
    garbageInput.checked = spec.garbage ?? false
    playersValue.textContent = spec.battle ? 'バトル' : 'シングル'
  }

  /**
   * 表示中のテキストで有効性を再判定し、開始ボタンとエラー行を
   * 同期する (Issue #267)。エラー表示はエディタ全体で単一の規則:
   * 変更経路 (フィールド変更 / テキスト編集) を問わず、現在の
   * テキストの解釈から有効性とエラー行の両方を導き、エラーは
   * 触れた後 (touched) かつ解釈できないときだけ表示する。
   * フィールド変更で再生成したテキスト自体が不正な場合も、
   * テキスト編集と同じくそのエラーが表示される。
   */
  const refreshValidity = (): void => {
    const result = interpretProblemText(jsonArea.value)
    startButton.disabled = !result.ok
    errorLine.textContent = touched && !result.ok ? result.error : ''
  }

  /**
   * フィールド変更: 現在の指定を土台にフォーム軸だけを上書きして
   * 再構築し (board / dealt / title / cols / rows は引き継ぎ、
   * verification は落とす — 編集した指定は未検証、Issue #175)、
   * テキストへ正規化 JSON を反映する。battle は現在の指定から保持。
   * id はシードがあれば `problem-${seed}` へ作り直すが、シードが
   * 無いときは現在の指定の id を保持する (盤面だけの指定の id を
   * フィールド編集で潰さない)。
   */
  const onFieldChange = (): void => {
    touched = true
    const seed = seedInput.value.trim()
    // シード欄へはトリム済みの値を書き戻し、フィールドと JSON の
    // 2 つのビューが常に一致するようにする。トリムで変わらない
    // ときは代入自体をしない (キャレット位置を保つため)。
    if (seedInput.value !== seed) seedInput.value = seed
    let goal: ProblemGoal
    if (goalSelect.value === 'scoreWithinMoves') {
      goal = {
        type: 'scoreWithinMoves',
        targetScore: Number(goalScoreInput.value),
        maxMoves: Number(goalMovesInput.value),
      }
    } else if (goalSelect.value === 'clearTargets') {
      goal = { type: 'clearTargets' }
    } else {
      goal = { type: 'make777' }
    }
    const rebuilt: ProblemDefinition = {
      ...currentSpec,
      id: seed.length > 0 ? `problem-${seed}` : currentSpec.id,
      goal,
      mode: modeSelect.value as GameMode,
      difficulty: difficultySelect.value as GameDifficulty,
      garbage: garbageInput.checked,
    }
    delete rebuilt.verification
    if (seed.length > 0) rebuilt.seed = seed
    else delete rebuilt.seed
    currentSpec = rebuilt
    jsonArea.value = serializeProblem(rebuilt)
    refreshValidity()
  }

  /**
   * テキスト編集: 解釈できればその指定を採用してフィールドへ反映し、
   * テキストを正規化 JSON へ置き換える。解釈できなければテキストを
   * 保持したままエラーを表示し、開始を無効化する。
   */
  const onTextInput = (): void => {
    touched = true
    const result = interpretProblemText(jsonArea.value)
    if (result.ok) {
      currentSpec = result.problem
      syncFieldsFromSpec(result.problem)
      jsonArea.value = serializeProblem(result.problem)
    }
    refreshValidity()
  }

  seedInput.addEventListener('input', onFieldChange)
  goalSelect.addEventListener('change', () => {
    syncGoalRows()
    onFieldChange()
  })
  goalScoreInput.addEventListener('input', onFieldChange)
  goalMovesInput.addEventListener('input', onFieldChange)
  modeSelect.addEventListener('change', onFieldChange)
  difficultySelect.addEventListener('change', onFieldChange)
  garbageInput.addEventListener('change', onFieldChange)
  jsonArea.addEventListener('input', onTextInput)
  startButton.addEventListener('click', () => {
    // 表示テキストをパースした指定でだけ開始する (表示と開始が
    // 食い違う余地を残さない)。
    const result = interpretProblemText(jsonArea.value)
    if (result.ok) handlers.onStartProblem(result.problem)
  })
  jsonArea.value = serializeProblem(currentSpec)
  refreshValidity()
  formBox.append(
    fieldRow('シード', seedInput),
    fieldRow('目標', goalSelect),
    goalScoreRow,
    goalMovesRow,
    fieldRow('モード', modeSelect),
    fieldRow('プレイヤー', playersValue),
    fieldRow('難易度', difficultySelect),
    fieldRow('お邪魔', garbageInput),
    jsonArea,
    errorLine,
    startButton
  )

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

  root.append(formBox, seedBox)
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
    seedBox.hidden = mode !== 'game'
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

  // タップスルーによる自動フォーカスの遮断 (Issue #320)。経路は
  // モバイル幅の実ブラウザで実測して特定した: 人数選択のタップは
  // canvas 上の pointerdown → pointerup で処理され、pointerup の
  // 処理中にこのパネルが表示される。するとブラウザがそのタップの
  // 互換マウスイベント (mousedown) を、タップ位置に今あるパネルの
  // 入力欄 (シード欄 / JSON テキストエリア) へ配送し、その既定動作で
  // フォーカスしてソフトウェアキーボードが勝手に出る。コード内に
  // focus() 呼び出しは無く、出所はこの配送である。
  // 対策は最小にする: フォーム入場時にガードを張り、パネル内への
  // 本物の pointerdown が先に来ていない mousedown を 1 回だけ
  // preventDefault する (mousedown の既定動作がフォーカスなので、
  // これでキーボードは出ない)。ユーザーが欄をタップする場合は
  // 必ず pointerdown がパネル内に先行するため、その時点でガードは
  // 解け、通常通りフォーカスする。
  // ガードは互換 click まで拡張する (Issue #320 レビュー S1):
  // mousedown の preventDefault は後続の click の配送を止めない
  // (UI Events 仕様通り) ことが実ブラウザ再検証で分かり、タップ位置が
  // フォーム表示後に現れる「はじめる」ボタンに重なると、意図しない
  // 問題開始が起きた (バトル経路の人数行中心タップで 2/2 回再現、
  // シングル経路でも行の下部帯域のタップで再現)。そこで、ガードが
  // mousedown を実際に遮断したときに限り、そのタップに続く click を
  // 1 回だけ root のキャプチャ相で呑む (preventDefault +
  // stopPropagation でボタンの click ハンドラ等へ届かせない)。
  // フラグは遮断の瞬間にだけ立つため、正規の操作は影響を受けない:
  // ユーザーの実タップ/クリックはパネル内 pointerdown が先行して
  // ガード自体が解けるためその click は呑まれず、mousedown を経ない
  // click (キーボードの Enter/Space でのボタン起動、支援技術の合成
  // click) も遮断が起きていなければ呑まれない。呑む click のフラグは
  // (a) click を 1 回呑んだら、(b) パネル内 pointerdown で (ガードの
  // 解除と同時に)、(c) 'problem' から他モードへの退場で (退場時の
  // 解除と同時に)、(d) パネル内 keydown で (キーボード操作への移行で
  // 残留フラグを消す) 解除される。
  // ガードの有効範囲はフォーム表示中に閉じる: フォームを離れたら
  // ('problem' から他モードへ遷移したら) 解除され、残留したガードが
  // ゲーム表示側の mousedown を遮ることは無い。
  let tapThroughGuardArmed = false
  let tapThroughClickSwallowArmed = false
  root.addEventListener('pointerdown', () => {
    tapThroughGuardArmed = false
    tapThroughClickSwallowArmed = false
  })
  root.addEventListener('keydown', () => {
    tapThroughClickSwallowArmed = false
  })
  root.addEventListener('mousedown', event => {
    if (!tapThroughGuardArmed) return
    tapThroughGuardArmed = false
    tapThroughClickSwallowArmed = true
    event.preventDefault()
  })
  root.addEventListener(
    'click',
    event => {
      if (!tapThroughClickSwallowArmed) return
      tapThroughClickSwallowArmed = false
      event.preventDefault()
      event.stopPropagation()
    },
    true
  )

  /**
   * フォームへの入場 (Issue #267): 別モードから 'problem' へ移る
   * ときだけ、指定の battle を players フェーズの選択で初期化し
   * (Issue #223: フェーズが入場時の正本)、テキストを再生成する。
   * 他のフィールド値は従来通り保持される。既に 'problem' の間の
   * 再設定は入場ではない。
   */
  const enterProblemForm = (): void => {
    tapThroughGuardArmed = true
    const players = handlers.getProblemPlayers?.() ?? 'single'
    currentSpec = { ...currentSpec, battle: players === 'battle' }
    touched = false
    errorLine.textContent = ''
    jsonArea.value = serializeProblem(currentSpec)
    syncFieldsFromSpec(currentSpec)
    refreshValidity()
  }

  // パネルはページの寿命の間生き続ける (破棄経路は無い) ため、
  // 言語変更の購読は解除しない (Issue #203)。検証済みマーカーは
  // handlers 経由で言語依存の文言が返るため、apply() の再実行で追随
  // させる (プレイ中の言語切替でも古い言語のまま残らない)。
  onLanguageChange(() => {
    seedInput.placeholder = t('panelSeedPlaceholder')
    startButton.textContent = t('panelStartButton')
    jsonArea.placeholder = t('panelJsonPlaceholder')
    copySeedButton.textContent = t('panelCopySeed')
    copyLinkButton.textContent = t('panelCopyLink')
    apply()
  })

  return {
    setMode: next => {
      const entering = next === 'problem' && mode !== 'problem'
      const leaving = next !== 'problem' && mode === 'problem'
      mode = next
      if (entering) enterProblemForm()
      // 退場時にガードを解除し、有効範囲をフォーム表示中に閉じる
      // (Issue #320)。消費されずに残ったガードが 'game' 表示中の
      // パネル内 mousedown を遮らないようにするため。click を呑む
      // フラグも同時に解除し、残留フラグが退場後の click を
      // 呑まないようにする。
      if (leaving) {
        tapThroughGuardArmed = false
        tapThroughClickSwallowArmed = false
      }
      apply()
    },
    setViewOrientation: next => {
      viewOrientation = next
      apply()
    },
    refresh: apply,
  }
}
