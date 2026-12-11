/**
 * 起動プランの純粋決定ロジック (Issue #133)。
 *
 * Issue #56 では起動時に復元候補があれば即座にシングルプレイを復元起動
 * していたが、Issue #133 で仕様を変更した: リロードしても自動では
 * ゲームに直行せず、起動は必ずタイトル画面に着地する。復元候補は
 * 「このセッションの つづきから 候補」として保持するだけにし、
 * プレイヤーがタイトル画面で明示的に「つづきから」を選んだときに
 * 初めてその state で再開する。
 *
 * 本モジュールは I/O を持たない純粋関数だけを提供する。候補の検証・
 * 優先順位・終端棄却は既存の純粋コア `pickResumableState`
 * (gameStateCodec.ts) に委ね、ここでは再実装しない。
 * 候補の読み取り (URL / localStorage) は不純アダプタ
 * (`saveStorage.ts`) と `main.ts` 側の責務。
 */

import type { GameState } from '../types/GameState'
import { pickResumableState } from './gameStateCodec'

/** 起動プラン (Issue #133)。 */
export interface BootPlan {
  /**
   * 起動時にタイトル画面を表示するか。Issue #133 以降は復元候補の
   * 有無にかかわらず常に true (自動復元でゲームに直行しない)。
   * 将来の分岐に備えた明示フィールドとして残す。
   */
  showTitle: true
  /**
   * タイトル画面の「つづきから」で再開できる保留中の復元候補。
   * 候補が無い / 不正 / 終端状態 (cleared / gameover) のときは null で、
   * その場合は「つづきから」自体を表示しない。
   * 再開可能とみなす status は `pickResumableState` が使う
   * `isResumableStatus` の定義通り 'playing' / 'paused' のみ。
   */
  pendingContinue: GameState | null
  /**
   * pendingContinue が URL クエリ `?state=` 由来か。
   * 呼び出し側 (main.ts) が `?state=` パラメータ除去の判定に使う:
   * URL 由来の候補を捕捉したら param を除去し、共有 URL が毎リロード
   * localStorage の進捗を握り潰し続けないようにする (Issue #56 の
   * rationale は Issue #133 でも維持する — URL 候補も自動開始せず
   * 「つづきから」候補として捕捉する点だけが変わる)。
   */
  continueFromUrl: boolean
}

/**
 * 復元候補 (URL 由来・localStorage 由来) から起動プランを決める純粋関数。
 *
 * 優先順位と終端棄却は `pickResumableState` の規則そのまま:
 * URL 候補を最優先し、終端状態はどちらの候補も採用しない。
 * どちらの候補が採用されても自動開始はせず、タイトル画面 +
 * 「つづきから」候補として返す (Issue #133)。
 *
 * @param urlState URL クエリ `?state=` から読んだ候補 (不在 / 検証 NG なら null)。
 * @param localState localStorage セーブスロットから読んだ候補 (同上)。
 */
export function planBootRestore(
  urlState: GameState | null,
  localState: GameState | null
): BootPlan {
  const picked = pickResumableState(urlState, localState)
  return {
    showTitle: true,
    pendingContinue: picked,
    continueFromUrl: picked !== null && picked === urlState,
  }
}
