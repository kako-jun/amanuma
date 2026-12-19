/**
 * Web Share API (ファイル共有) の薄いラッパ (Issue #346)。
 *
 * ハイライト GIF の書き出しはシェアが主導線で、未対応環境では
 * ダウンロードへフォールバックする。本モジュールは判定と共有の
 * 実行だけを担い、フォールバック先 (ダウンロード) の判断は
 * 呼び出し側が行う。`Navigator` は注入可能で、テストでは分岐を
 * フェイクで固定できる。
 */

/** 共有の結果。呼び出し側はこの値で後続処理を決める。 */
export type ShareFilesOutcome =
  /** 共有が完了した (シェアシートで送信・保存された)。 */
  | 'shared'
  /** ユーザーがシェアシートをキャンセルした (AbortError)。 */
  | 'cancelled'
  /** ファイル共有に未対応 (share が無い / canShare が false)。 */
  | 'unsupported'
  /** 共有がそれ以外の理由で失敗した (transient activation 切れ等)。 */
  | 'failed'

/** 注入可能な最小の Navigator 形。 */
export interface NavigatorShareLike {
  share?: (data: { files?: File[] }) => Promise<void>
  canShare?: (data: { files?: File[] }) => boolean
}

function defaultNavigator(): NavigatorShareLike | null {
  if (typeof navigator === 'undefined') return null
  return navigator as NavigatorShareLike
}

/**
 * ファイル共有ができるかを判定する (純粋に近い関数)。
 * `navigator.share` があり、`canShare({ files })` が true のとき
 * だけ true。判定自体が例外を投げる環境では false に倒す。
 */
export function canShareFiles(
  files: File[],
  nav: NavigatorShareLike | null = defaultNavigator()
): boolean {
  if (nav === null || typeof nav.share !== 'function') return false
  if (typeof nav.canShare !== 'function') return false
  try {
    return nav.canShare({ files })
  } catch {
    return false
  }
}

/**
 * ファイルを OS のシェアシートで共有する (Issue #346)。
 * - 未対応: 'unsupported' (呼び出し側はダウンロードへ落とす)
 * - ユーザーのキャンセル (AbortError): 'cancelled' (何もしない)
 * - それ以外の失敗: 'failed' (呼び出し側はダウンロードへ落とす)
 */
export async function shareFiles(
  files: File[],
  nav: NavigatorShareLike | null = defaultNavigator()
): Promise<ShareFilesOutcome> {
  if (!canShareFiles(files, nav)) return 'unsupported'
  try {
    await nav!.share!({ files })
    return 'shared'
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return 'cancelled'
    }
    if (
      typeof e === 'object' &&
      e !== null &&
      (e as { name?: unknown }).name === 'AbortError'
    ) {
      return 'cancelled'
    }
    return 'failed'
  }
}
