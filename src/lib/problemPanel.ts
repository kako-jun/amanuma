/**
 * 問題パネル (Issue #169、DOM オーバーレイ)。
 *
 * 最小限の著者/プレイヤー向け UI を canvas 外の DOM で提供する
 * (フッター表示と同じ「HTML シェル」側の仕組み。色・フォントは
 * DESIGN.md のトークン: 背景 #0f0f1a。ボタンは Issue #198 で
 * クリック可能テキストの共有スタイル (太ゴシック・白・シアングロー、
 * 枠なし) に統一した)。
 *
 * - タイトル表示中: 問題テキスト (JSON) の貼り付け開始と、シード入力
 *   での開始 (シード問題) の入口。
 * - プレイ中 (シード付き / 問題): 現在のシード表示とコピー、
 *   共有リンクのコピー。
 *
 * 配置はモードで変わる (Issue #209): ゲーム画面の操作要素は原則
 * 右下に置く (タイトル画面のメニューと同じ流儀) ため、'game' モードは
 * ルートへ `problem-panel--game` クラスを付けて右下に固定する。
 * 一方 'title' モードはタイトル画面の右下をメニューが占めるため、
 * 従来通り左上に置く。誤タップが危険な「戻る」はこの原則の例外で
 * 左上のまま (BackButton 側の話であり、このパネルは触らない)。
 *
 * ゲーム本体 (PixiJS) には依存せず、表示切替とコールバックだけを持つ。
 * DOM が無い環境では全て no-op。
 *
 * 表示文は辞書 (Issue #203) から引き、パネルはページの寿命の間
 * 生き続けるため言語変更を購読してその場で差し替える。
 */
import { t } from './i18n'
import { onLanguageChange } from './language'

export interface ProblemPanelHandlers {
  /** 問題テキストで開始する (パースと開始は呼び出し側)。 */
  onImportProblem: (text: string) => void
  /** シードだけで開始する (シード問題、目標は make777)。 */
  onStartSeed: (seed: string) => void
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

export interface ProblemPanel {
  /** 表示モード: 'title' = 取り込み入口、'game' = シード表示、null = 非表示。 */
  setMode: (mode: 'title' | 'game' | null) => void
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

/** 問題パネルを生成して body へ取り付ける。 */
export function initProblemPanel(handlers: ProblemPanelHandlers): ProblemPanel {
  if (typeof document === 'undefined' || !document.body) {
    return { setMode: () => undefined, refresh: () => undefined }
  }
  const root = el('div', 'problem-panel')
  root.hidden = true

  // --- 取り込み入口 (タイトル) ---
  const importBox = el('div', 'problem-panel__section')
  const textarea = el('textarea', 'problem-panel__textarea')
  textarea.placeholder = t('panelImportPlaceholder')
  textarea.rows = 3
  const importButton = el(
    'button',
    'problem-panel__button',
    t('panelImportButton')
  )
  importButton.addEventListener('click', () => {
    const text = textarea.value.trim()
    if (text.length > 0) handlers.onImportProblem(text)
  })
  const seedRow = el('div', 'problem-panel__row')
  const seedInput = el('input', 'problem-panel__input')
  seedInput.placeholder = t('panelSeedPlaceholder')
  const seedButton = el('button', 'problem-panel__button', t('panelSeedButton'))
  seedButton.addEventListener('click', () => {
    const seed = seedInput.value.trim()
    if (seed.length > 0) handlers.onStartSeed(seed)
  })
  seedRow.append(seedInput, seedButton)
  importBox.append(textarea, importButton, seedRow)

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

  root.append(importBox, seedBox)
  document.body.appendChild(root)

  let mode: 'title' | 'game' | null = null
  const apply = (): void => {
    root.hidden = mode === null
    // 'game' モードだけ右下配置にする (Issue #209、CSS の
    // .problem-panel--game が右下アンカーを担う)。
    root.classList.toggle('problem-panel--game', mode === 'game')
    importBox.hidden = mode !== 'title'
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

  // パネルはページの寿命の間生き続ける (破棄経路は無い) ため、
  // 言語変更の購読は解除しない (Issue #203)。検証済みマーカーは
  // handlers 経由で言語依存の文言が返るため、apply() の再実行で追随
  // させる (プレイ中の言語切替でも古い言語のまま残らない)。
  onLanguageChange(() => {
    textarea.placeholder = t('panelImportPlaceholder')
    importButton.textContent = t('panelImportButton')
    seedInput.placeholder = t('panelSeedPlaceholder')
    seedButton.textContent = t('panelSeedButton')
    copySeedButton.textContent = t('panelCopySeed')
    copyLinkButton.textContent = t('panelCopyLink')
    apply()
  })

  return {
    setMode: next => {
      mode = next
      apply()
    },
    refresh: apply,
  }
}
