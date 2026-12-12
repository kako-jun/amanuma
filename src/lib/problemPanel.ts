/**
 * 問題パネル (Issue #169、DOM オーバーレイ)。
 *
 * 最小限の著者/プレイヤー向け UI を canvas 外の DOM で提供する
 * (フッター表示と同じ「HTML シェル」側の仕組み。色・フォントは
 * DESIGN.md のトークン: 背景 #0f0f1a / Inter / ガラスボタン)。
 *
 * - タイトル画面の選択段 (Issue #187): 開始の種類が「シード」のときは
 *   シード入力での開始 (シード問題) の入口、「問題テキスト」のときは
 *   問題テキスト (JSON) の貼り付け開始の入口。タイトル画面のメイン段
 *   には入口を出さない。
 * - プレイ中 (シード付き / 問題): 現在のシード表示とコピー、
 *   共有リンクのコピー。
 *
 * ゲーム本体 (PixiJS) には依存せず、表示切替とコールバックだけを持つ。
 * DOM が無い環境では全て no-op。
 */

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
}

/**
 * 表示モード (Issue #187):
 * 'setup-seed' = 選択段のシード入口、'setup-text' = 選択段の問題テキスト
 * 入口、'game' = プレイ中のシード表示、null = 非表示。
 */
export type ProblemPanelMode = 'setup-seed' | 'setup-text' | 'game' | null

export interface ProblemPanel {
  /** 表示モードを設定する。 */
  setMode: (mode: ProblemPanelMode) => void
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

  // --- 取り込み入口 (タイトル画面の選択段、Issue #187) ---
  // シード入口と問題テキスト入口は別セクションにし、選択段で選んだ
  // 開始の種類に応じた一方だけを表示する。
  const textBox = el('div', 'problem-panel__section')
  const textarea = el('textarea', 'problem-panel__textarea')
  textarea.placeholder = '問題テキスト (JSON) を貼り付け'
  textarea.rows = 3
  const importButton = el('button', 'problem-panel__button', '問題を開始')
  importButton.addEventListener('click', () => {
    const text = textarea.value.trim()
    if (text.length > 0) handlers.onImportProblem(text)
  })
  const seedBoxImport = el('div', 'problem-panel__section')
  const seedRow = el('div', 'problem-panel__row')
  const seedInput = el('input', 'problem-panel__input')
  seedInput.placeholder = 'シード'
  const seedButton = el('button', 'problem-panel__button', 'シードで開始')
  seedButton.addEventListener('click', () => {
    const seed = seedInput.value.trim()
    if (seed.length > 0) handlers.onStartSeed(seed)
  })
  seedRow.append(seedInput, seedButton)
  seedBoxImport.append(seedRow)
  textBox.append(textarea, importButton)

  // --- シード表示 (プレイ中) ---
  const seedBox = el('div', 'problem-panel__section')
  const seedLabel = el('span', 'problem-panel__seed', '')
  // 解あり検証済みマーカー (Issue #175)。検証済みのときだけ出す。
  const verificationLabel = el('span', 'problem-panel__seed', '')
  verificationLabel.hidden = true
  const copySeedButton = el('button', 'problem-panel__button', 'シードをコピー')
  copySeedButton.addEventListener('click', () => {
    const seed = handlers.getSeed()
    if (seed !== null) void copyText(seed)
  })
  const copyLinkButton = el('button', 'problem-panel__button', 'リンクをコピー')
  copyLinkButton.addEventListener('click', () => {
    const url = handlers.getShareUrl()
    if (url !== null) void copyText(url)
  })
  seedBox.append(seedLabel, verificationLabel, copySeedButton, copyLinkButton)

  root.append(textBox, seedBoxImport, seedBox)
  document.body.appendChild(root)

  let mode: ProblemPanelMode = null
  const apply = (): void => {
    root.hidden = mode === null
    textBox.hidden = mode !== 'setup-text'
    seedBoxImport.hidden = mode !== 'setup-seed'
    seedBox.hidden = mode !== 'game'
    if (mode === 'game') {
      const seed = handlers.getSeed()
      seedLabel.textContent = seed !== null ? `SEED: ${seed}` : ''
      const verification = handlers.getVerificationLabel?.() ?? null
      verificationLabel.textContent = verification ?? ''
      verificationLabel.hidden = verification === null
      copySeedButton.hidden = seed === null
      // 共有リンクで表現できない問題 (盤面 / 明示配布列つき) では
      // リンクコピーを出さない (Issue #169 レビュー SHOULD-5:
      // 出しても壊れたリンクか別の問題になるため)。
      copyLinkButton.hidden = handlers.getShareUrl() === null
    }
  }
  return {
    setMode: next => {
      mode = next
      apply()
    },
    refresh: apply,
  }
}
