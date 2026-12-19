/**
 * 永続化アダプタ (不純層、Issue #56 / #372)。
 *
 * dev-doctrine 規律3・4: 本モジュールは localStorage / window / URL に依存する
 * 「不純アダプタ」である。検証・シリアライズの本体は純粋コア
 * (`gameStateCodec.ts` / `resumeCodec.ts`) に委ねており、ここでは I/O を
 * 薄く包むだけで検証ロジックを再実装しない。
 *
 * 提供する出入口:
 * - localStorage 単一スロット (キー `amanuma:save:v1`) へのレジューム
 *   保存 save/load/clear (Issue #372)。中身は全モード共通の
 *   `ResumeSave` (resumeCodec) で、常に「最後に遊んだモード」の 1 件
 *   だけが入る。既存の mute キー (`amanuma:muted`) とは衝突しない。
 *   キーの `v1` はスロット識別子であり、セーブ形式のバージョン
 *   (GameState 形式は v3、ResumeSave 形式は v1) とは別物である。
 * - URL クエリ `?state=...` の GameState 読み取り (従来通り不変)。
 *
 * 後方互換は作らない (Issue #372): 旧形式 (GameState エンベロープ) や
 * 検証 NG の文字列がスロットに残っていたら、`loadResume` が読み捨てて
 * スロットを空にする (壊れたセーブが毎起動残り続けないように)。
 *
 * localStorage が無い環境 (SSR / テスト / プライベートモード) や
 * SecurityError / QuotaExceededError は SoundManager に倣って握りつぶす。
 */

import type { GameState } from '../types/GameState'
import { serializeGameState, deserializeGameState } from './gameStateCodec'
import {
  serializeResumeSave,
  deserializeResumeSave,
  type ResumeSave,
} from './resumeCodec'

/** レジューム保存スロットの localStorage キー (単一スロット)。 */
export const SAVE_STORAGE_KEY = 'amanuma:save:v1'

/** URL クエリで GameState を渡すときのパラメータ名 (`?state=...`)。 */
export const STATE_QUERY_PARAM = 'state'

/**
 * ResumeSave を localStorage の単一スロットに保存する。
 * localStorage が使えない環境では no-op (false を返す)。
 *
 * @returns 保存に成功したら true、そうでなければ false。
 */
export function saveResume(save: ResumeSave): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    localStorage.setItem(SAVE_STORAGE_KEY, serializeResumeSave(save))
    return true
  } catch {
    /* QuotaExceededError / SecurityError 等は無視 */
    return false
  }
}

/**
 * localStorage の単一スロットから ResumeSave を復元する。
 *
 * スロットが空・localStorage 不在なら null。検証 NG (旧形式を含む) の
 * 場合は null を返し、スロットを空にする (Issue #372: 読み捨て)。
 * 検証は純粋コアの `deserializeResumeSave` に委譲する。
 */
export function loadResume(): ResumeSave | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(SAVE_STORAGE_KEY)
    if (raw === null) return null
    const save = deserializeResumeSave(raw)
    if (save === null) {
      // 旧形式・壊れたセーブは読み捨ててスロットを空にする。
      try {
        localStorage.removeItem(SAVE_STORAGE_KEY)
      } catch {
        /* 無視 */
      }
      return null
    }
    return save
  } catch {
    /* SecurityError 等は無視 */
    return null
  }
}

/** localStorage のレジューム保存スロットを消去する。 */
export function clearResume(): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(SAVE_STORAGE_KEY)
  } catch {
    /* 無視 */
  }
}

/**
 * URL クエリ `?state=...` から GameState を読み取る。
 *
 * @param search `location.search` 相当の文字列 (例 `"?state=..."`)。
 *               省略時は `window.location.search` を参照する (不在環境では null)。
 * @returns 妥当な GameState、または不在 / 検証 NG なら null。
 *          検証は純粋コアの `deserializeGameState` に委譲する。
 */
export function readGameStateFromUrl(search?: string): GameState | null {
  let query = search
  if (query === undefined) {
    if (typeof window === 'undefined' || !window.location) return null
    query = window.location.search
  }
  let params: URLSearchParams
  try {
    params = new URLSearchParams(query)
  } catch {
    return null
  }
  const encoded = params.get(STATE_QUERY_PARAM)
  if (encoded === null || encoded.length === 0) return null
  return deserializeGameState(encoded)
}

/**
 * GameState を URL クエリ文字列断片 (`state=...`) に変換する。
 *
 * 意図的に export している public API。将来の共有 URL 生成 (現局面を
 * `?state=` 付き URL でシェア) で使う。`?` や他パラメータの結合は
 * 呼び出し側の責任。
 */
export function toStateQueryParam(state: GameState): string {
  // serializeGameState は既に encodeURIComponent 済みなので二重 encode しない。
  return `${STATE_QUERY_PARAM}=${serializeGameState(state)}`
}
