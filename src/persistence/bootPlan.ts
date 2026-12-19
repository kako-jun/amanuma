/**
 * 起動プランの純粋決定ロジック (Issue #133 / #372)。
 *
 * 起動・リロードは復元候補の有無にかかわらず必ずタイトル画面に着地
 * する。復元候補は「このセッションの つづきから 候補」として保持する
 * だけにし、プレイヤーがタイトル画面で明示的に「つづきから」を選んだ
 * ときに初めてその保存内容で再開する。
 *
 * Issue #372 で候補の型は全モード共通の `ResumeSave` になった:
 * - ローカル候補は resume スロット (`loadResume`) が検証済みの
 *   ResumeSave をそのまま候補にする (終端 state を含む保存は codec が
 *   棄却済み)。
 * - URL `?state=` 候補は従来通り単一 GameState であり、single 相当
 *   (棋譜スナップショットは未開始) として包んで候補にする。URL 候補が
 *   ローカル候補より優先される優先順位は従来通り。
 *
 * 本モジュールは I/O を持たない純粋関数だけを提供する。候補の読み取り
 * (URL / localStorage) は不純アダプタ (`saveStorage.ts`) と `main.ts`
 * 側の責務。
 */

import type { GameState } from '../types/GameState'
import { isResumableStatus } from './gameStateCodec'
import type { ResumeSave } from './resumeCodec'
import { emptyKifuRecorderSnapshot } from '../kifu/recorder'

/** 起動プラン (Issue #133 / #372)。 */
export interface BootPlan {
  /**
   * タイトル画面の「つづきから」で再開できる保留中の復元候補。
   * 候補が無い / 不正 / 終端状態のときは null で、その場合は
   * 「つづきから」自体を表示しない。
   */
  pendingContinue: ResumeSave | null
  /**
   * pendingContinue が URL クエリ `?state=` 由来か。
   * 呼び出し側 (main.ts) が `?state=` パラメータ除去の判定に使う:
   * URL 由来の候補を捕捉したら param を除去し、共有 URL が毎リロード
   * localStorage の進捗を握り潰し続けないようにする (Issue #56 の
   * rationale は Issue #133 でも維持する)。
   */
  continueFromUrl: boolean
}

/**
 * 復元候補 (URL 由来・localStorage 由来) から起動プランを決める純粋関数。
 *
 * 優先順位: URL 候補 (再開可能な単一 GameState) → ローカル ResumeSave。
 * どちらの候補が採用されても自動開始はせず、タイトル画面 +
 * 「つづきから」候補として返す。
 *
 * @param urlState URL クエリ `?state=` から読んだ候補 (不在 / 検証 NG なら null)。
 * @param localSave localStorage レジュームスロットから読んだ候補 (同上)。
 */
export function planBootRestore(
  urlState: GameState | null,
  localSave: ResumeSave | null
): BootPlan {
  if (urlState !== null && isResumableStatus(urlState.status)) {
    return {
      pendingContinue: {
        kind: 'single',
        state: urlState,
        kifu: emptyKifuRecorderSnapshot(),
      },
      continueFromUrl: true,
    }
  }
  if (localSave !== null) {
    return { pendingContinue: localSave, continueFromUrl: false }
  }
  return { pendingContinue: null, continueFromUrl: false }
}
