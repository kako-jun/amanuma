/**
 * 完成したリプレイ動画の共有 (Issue #352)。
 *
 * ready 状態の動画行の主導線は Web Share API のファイル共有
 * (`navigator.share({ files })`) で、使えない環境では呼び出し側
 * (ReplayScene) がダウンロードへフォールバックする。本モジュールは
 * その可否判定と `File` 化だけを担い、実際の共有シート表示・状態
 * 遷移は持たない (共有の成否でシーンの状態は変わらない)。
 *
 * 設計 (videoRecorder.ts の流儀):
 * - 依存は注入可能: `navigator` 相当と `File` コンストラクタを
 *   差し替えられる。テストではフェイクで賄う。
 * - 判定は純粋関数として export する: `buildVideoFile` (Blob →
 *   File 化) と `canShareVideoFile` (共有可否)。
 * - **機能検出で黙って false** を返す: `share` が無い / `canShare`
 *   が無い / `canShare` が throw する / File 化できない、いずれでも
 *   「共有不可」として扱い、呼び出し側はダウンロードへ倒れる。
 */

/**
 * `navigator` のうち共有判定・実行に使う部分 (構造的部分型)。
 * テストではこの形のフェイクを注入できる。
 */
export interface ShareNavigatorLike {
  share?: (data: ShareData) => Promise<void>
  canShare?: (data: ShareData) => boolean
}

/**
 * ReplayScene が依存する動画共有の口 (構造的部分型)。
 * `canShareFile` が true の環境では動画行の ready ラベルが
 * 「シェア」になり、タップで `shareFile` が呼ばれる。false の環境
 * ではラベルが「保存」になり、タップはダウンロードになる。
 */
export interface ReplayVideoShareLike {
  /** この環境で blob をファイル共有できるか。 */
  canShareFile(blob: Blob, filename: string): boolean
  /**
   * ファイル共有シートを開く。利用者のキャンセルでは
   * `AbortError` で reject する (呼び出し側はエラー扱いしない)。
   * ユーザージェスチャの文脈を保つため、タップハンドラから
   * 同期的に (await を挟まず) 呼ぶこと。
   */
  shareFile(blob: Blob, filename: string): Promise<void>
}

/** 共有の注入依存。 */
export interface NavigatorVideoShareDeps {
  /**
   * `navigator` 相当。undefined ならグローバル、null なら共有不可
   * として扱う。
   */
  navigatorLike?: ShareNavigatorLike | null
  /**
   * File コンストラクタ (テスト注入用)。undefined ならグローバル、
   * null なら File 化不可として扱う。
   */
  fileCtor?: typeof File | null
}

function globalNavigator(): ShareNavigatorLike | null {
  return typeof navigator !== 'undefined'
    ? (navigator as ShareNavigatorLike)
    : null
}

function globalFileCtor(): typeof File | null {
  return typeof File !== 'undefined' ? File : null
}

/**
 * 保持中の Blob を共有・保存用の `File` にする (純粋関数)。
 * ファイル名と Blob の type をそのまま引き継ぐ。File 化できない
 * 環境 (コンストラクタが無い / throw する) では null。
 */
export function buildVideoFile(
  blob: Blob,
  filename: string,
  fileCtor: typeof File | null
): File | null {
  if (fileCtor === null) return null
  try {
    return new fileCtor([blob], filename, { type: blob.type })
  } catch {
    return null
  }
}

/**
 * その File を Web Share API で共有できるか (純粋関数)。
 * `navigator.share` が無い、または `canShare({ files })` が false /
 * throw のいずれでも false (= ダウンロードへフォールバック)。
 */
export function canShareVideoFile(
  nav: ShareNavigatorLike | null,
  file: File | null
): boolean {
  if (nav === null || file === null) return false
  if (typeof nav.share !== 'function') return false
  if (typeof nav.canShare !== 'function') return false
  try {
    return nav.canShare({ files: [file] })
  } catch {
    return false
  }
}

/** グローバルの `navigator` / `File` を使う共有の実体。 */
export class NavigatorVideoShare implements ReplayVideoShareLike {
  private readonly deps: NavigatorVideoShareDeps

  constructor(deps: NavigatorVideoShareDeps = {}) {
    this.deps = deps
  }

  private nav(): ShareNavigatorLike | null {
    if (this.deps.navigatorLike !== undefined) return this.deps.navigatorLike
    return globalNavigator()
  }

  private fileCtor(): typeof File | null {
    if (this.deps.fileCtor !== undefined) return this.deps.fileCtor
    return globalFileCtor()
  }

  canShareFile(blob: Blob, filename: string): boolean {
    const file = buildVideoFile(blob, filename, this.fileCtor())
    return canShareVideoFile(this.nav(), file)
  }

  /**
   * ファイル共有シートを開く。async 関数だが本体の `nav.share`
   * 呼び出しは最初の await より前に同期的に行われるため、タップの
   * ジェスチャ文脈から直接呼べば transient activation は保たれる。
   * 共有できない環境で呼ばれた場合は throw する (呼び出し側は
   * 事前に `canShareFile` で判定するのが前提)。
   */
  async shareFile(blob: Blob, filename: string): Promise<void> {
    const nav = this.nav()
    const file = buildVideoFile(blob, filename, this.fileCtor())
    if (nav === null || file === null || typeof nav.share !== 'function') {
      throw new Error('Web Share API is not available for files')
    }
    await nav.share({ files: [file] })
  }
}
