/**
 * リザルトのオーバーレイ表示に関する純粋な判定 (Issue #150)。
 *
 * Issue #150 で、勝負がついた瞬間にリザルト画面へ自動遷移するのをやめ、
 * 最後の盤面を残したまま、その上にリザルトを重ねて表示することにした。
 * 「どの盤面の上に重ねるか」「その状態でどの盤面が見えるべきか」
 * 「レイアウト判定はどのシーン基準で行うか」という判断は、PixiJS や
 * DOM に依存しない純粋関数としてここに置き、main.ts は結果を適用する
 * だけにする (layout.ts と同じ流儀)。
 */

/** リザルトを重ねる土台のゲーム画面。 */
export type ResultOverlayBase = 'single' | 'versus'

/**
 * リザルト表示時の暗転オーバーレイの不透明度。
 *
 * DESIGN.md §6 の Overlays (Dark semi-transparent bg — Pause screen,
 * game over) の流儀で、盤面の上に薄く暗転を敷いてリザルト文言の
 * 可読性を確保する。盤面そのものはこの下に残り、透けて見える
 * (不透明にして盤面を隠すことはしない)。
 */
export const RESULT_OVERLAY_DIM_ALPHA = 0.55

/**
 * 決着時点でアクティブだったゲーム画面を、リザルトの土台として返す。
 *
 * 対戦の決着 (win / lose) は対戦画面がアクティブなときにだけ起き、
 * シングルの決着 (gameover / timeAttack) はシングル画面がアクティブな
 * ときにだけ起きるため、土台は「決着時点のアクティブシーン」で決まる。
 * それ以外 (title 等) から呼ばれた場合はシングルに倒す (通常経路では
 * 起きない防御的な既定)。
 */
export function resultOverlayBaseFor(
  activeSceneKey: string
): ResultOverlayBase {
  return activeSceneKey === 'versus' ? 'versus' : 'single'
}

/**
 * シーン状態ごとの盤面可視 (Issue #146 の一括制御を #150 へ拡張)。
 *
 * - 通常は対応するゲーム画面がアクティブなときだけその盤面が見える
 *   (Issue #146: タイトル画面へ盤面・表示器が漏れないための一括制御)。
 * - リザルト表示中 (`'result'`) は、土台になったゲーム画面の盤面が
 *   リザルトの下に残って見える。これが Issue #150 の意図した
 *   「盤面 + リザルトの同時表示」であり、タイトル表示中 (盤面も
 *   リザルトも見えない) とは別の状態である。
 * - タイトル / 設定ではどちらの盤面も見えない。
 */
export function boardVisibilityForScene(
  sceneKey: string,
  overlayBase: ResultOverlayBase | null
): { single: boolean; versus: boolean } {
  return {
    single:
      sceneKey === 'single' ||
      (sceneKey === 'result' && overlayBase === 'single'),
    versus:
      sceneKey === 'versus' ||
      (sceneKey === 'result' && overlayBase === 'versus'),
  }
}

/**
 * レイアウトモード判定の基準にするシーンキー。
 *
 * リザルト表示中はカメラもビューも土台のゲーム画面のままなので、
 * ビュー寸法 (縦フレーム化の可否) は土台シーン基準で決める。特に
 * 対戦は縦長ウィンドウでも横長ビュー専用であり、リザルトを重ねた
 * ことで縦フレームに切り替わると両盤面が収まらなくなるため、
 * `'result'` 基準の判定 (portrait 対象) をそのまま使ってはならない。
 * 土台がシングルの場合はシングルもリザルトも portrait 対象で、
 * 従来のリザルト判定と結果は一致する。
 */
export function layoutSceneKeyForResult(
  sceneKey: string,
  overlayBase: ResultOverlayBase | null
): string {
  return sceneKey === 'result' && overlayBase !== null ? overlayBase : sceneKey
}
