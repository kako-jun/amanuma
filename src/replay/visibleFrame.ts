/**
 * GIF キャプチャの可視範囲計算 (Issue #346)。
 *
 * `renderer.extract.canvas(target)` に `frame` を渡さないと、対象の
 * ローカル境界全体が切り出される。本アプリの stage はシーン中心原点の
 * 誌面 (world) や stage 直下の背景スプライトを含むため、stage の
 * ローカル境界は画面に見えている範囲より大きく、タイトル / 結果 /
 * リプレイ等の全ページがタイル状に入ったコラージュになってしまう
 * (実測: 480×193、本来は 480×390)。
 *
 * そこで、画面に見えている範囲 (renderer の screen 矩形) を stage の
 * worldTransform の逆変換で stage ローカル座標へ写し、その矩形を
 * extract の `frame` として渡す。stage の変換は `refreshLayout`
 * (main.ts) が `stage.scale = displayW / viewW` と一様スケールだけを
 * 設定する (平行移動・回転なし) ため、結果はちょうど
 * `(0, 0, viewW, viewH)` になるが、式自体は平行移動・回転を含む
 * 一般の変換でも四隅の外接矩形として正しく追従する。
 */
import { Point, Rectangle, type Matrix } from 'pixi.js'

/**
 * screen 矩形 `(0, 0, screenWidth, screenHeight)` を、stage の
 * worldTransform の逆変換で stage ローカル座標へ写した外接矩形を返す。
 *
 * extract の `frame` は対象 (stage) のローカル座標で解釈されるため、
 * この戻り値をそのまま渡せば画面に見えている範囲だけが切り出される。
 * 返る canvas の実ピクセル数は extract の resolution (既定 =
 * renderer の resolution) で決まるが、縦横比はこの矩形の比と一致する。
 */
export function visibleFrameInStageSpace(
  screenWidth: number,
  screenHeight: number,
  stageWorldTransform: Matrix
): Rectangle {
  const corners = [
    new Point(0, 0),
    new Point(screenWidth, 0),
    new Point(0, screenHeight),
    new Point(screenWidth, screenHeight),
  ].map(corner => stageWorldTransform.applyInverse(corner))
  const xs = corners.map(corner => corner.x)
  const ys = corners.map(corner => corner.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return new Rectangle(
    minX,
    minY,
    Math.max(...xs) - minX,
    Math.max(...ys) - minY
  )
}
