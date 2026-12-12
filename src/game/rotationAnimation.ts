/**
 * 回転の滑らかな描画アニメーションの補間計算 (Issue #141)。
 *
 * 論理回転は入力の瞬間に即時適用される (結果のみで判定する
 * `rotateFallingBlock`、Issue #110 / #141)。本モジュールは描画専用の
 * 純粋関数群で、「論理回転がいつ・どちら向きに起きたか」をセル集合の
 * 変化から検知し、見かけの角度を旧向きから新向きへ補間するための
 * 計算だけを担う。衝突判定は一切行わない (描画は論理状態へ干渉しない)。
 *
 * 角度の約束: 論理セルオフセットに対して「相対角 [deg]」を適用して
 * 描く。回転直後は相対角が ∓90° (旧向きと一致) で、そこから 0°
 * (論理向きそのもの) へ easeOut で戻る。画面座標 (行は下向きが +) では
 * 正の角度が時計回りに見える。
 */
import type { PieceCell } from '../types/GameState'
import { rotateCells, type RotateDirection } from './piece'
import { clamp01, easeOutCubic } from './nextAnimation'

/** 回転アニメーション全体の長さ [ms]。操作感を損なわない短さにする。 */
export const ROTATION_ANIMATION_MS = 100

/** セル集合が (値・オフセットとも) 完全に一致するか。mutate しない。 */
function cellsEqual(a: readonly PieceCell[], b: readonly PieceCell[]): boolean {
  if (a.length !== b.length) return false
  return a.every(
    (cell, i) =>
      cell.value === b[i].value &&
      cell.dCol === b[i].dCol &&
      cell.dRow === b[i].dRow
  )
}

/**
 * セル集合の変化が論理回転かどうかを判定し、向きを返す。
 *
 * - `rotateCells(prev, dir)` と `next` が完全に一致するときだけ、その
 *   向きを返す。それ以外の変化 (スポーン・固定・手構築の差し替え等)
 *   では null を返し、アニメーションは始動しない。
 * - 180° 回転 (2 回転ぶんの変化) は {@link detectRotationQuarterTurns}
 *   が +2 として検知する。本関数はその向き成分として 'right' を返す
 *   (180° の符号は任意のため、+2 = 右回転 2 回分に統一する)。
 * - 1 セルピースは回転してもセル集合が変わらないため常に null
 *   (見た目の回転が無いことと一致する)。呼び出し側のコードパスは
 *   形状によらず一様でよい。
 *
 * mutate しない。
 */
export function detectRotationDirection(
  prev: readonly PieceCell[],
  next: readonly PieceCell[]
): RotateDirection | null {
  const quarterTurns = detectRotationQuarterTurns(prev, next)
  if (quarterTurns === null) return null
  return quarterTurns > 0 ? 'right' : 'left'
}

/**
 * セル集合の変化が論理回転かどうかを判定し、回転量を 1/4 回転単位の
 * 符号付き整数で返す (右回転 = +1、左回転 = -1、180° 回転 = +2)。
 *
 * - 描画間隔の間に 2 回の回転入力が入ると、描画側が観測する変化は
 *   180° ぶんになる。その場合もアニメーションを始動できるよう、
 *   2 回転ぶんの一致も検知する (180° の符号は任意のため +2 に統一)。
 * - それ以外の変化 (スポーン・固定・手構築の差し替え・不変等) では
 *   null を返し、アニメーションは始動しない。
 * - 1 セルピースは回転してもセル集合が変わらないため常に null。
 *
 * mutate しない。
 */
export function detectRotationQuarterTurns(
  prev: readonly PieceCell[],
  next: readonly PieceCell[]
): number | null {
  if (prev.length !== next.length || prev.length <= 1) return null
  if (cellsEqual(prev, next)) return null
  if (cellsEqual(rotateCells(prev, 'right'), next)) return 1
  if (cellsEqual(rotateCells(prev, 'left'), next)) return -1
  if (cellsEqual(rotateCells(rotateCells(prev, 'right'), 'right'), next)) {
    return 2
  }
  return null
}

/**
 * 回転アニメーションの現在相対角 [deg] を返す。
 *
 * `fromDeg` (アニメーション開始時点の相対角) から 0 へ、
 * `elapsedMs / durationMs` の easeOutCubic で補間する。開始前は
 * `fromDeg`、終了後は 0 にクランプする。
 *
 * 連続回転入力への追随 (呼び出し側の決め事): 新しい回転が検知されたら、
 * 呼び出し側は本関数で現在の相対角を求め、それに新回転ぶんの角度
 * (-90° × 検知した 1/4 回転数。180° 変化なら -180°) を加えたものを
 * 新しい `fromDeg` としてアニメーションを再始動する。
 * これにより見かけの角度は決して跳ばず、現在の見た目から新しい論理
 * 向きへ滑らかに追いつく。
 */
export function rotationVisualAngleDeg(
  elapsedMs: number,
  fromDeg: number,
  durationMs: number = ROTATION_ANIMATION_MS
): number {
  if (durationMs <= 0) return 0
  const t = easeOutCubic(clamp01(elapsedMs / durationMs))
  // fromDeg が負で t = 1 のとき -0 になるため + 0 で正規化する
  // (rotateCells の -0 対策と同じ流儀)。
  return fromDeg * (1 - t) + 0
}

/**
 * セルオフセットを相対角 [deg] だけ回した描画用オフセット (セル単位、
 * 浮動小数) を返す。
 *
 * 画面座標 (x = 列方向右、y = 行方向下) での回転で、正の角度が時計回り。
 * 角度 0 では入力と完全に一致する整数オフセットを返すため、アニメーション
 * 非適用時の描画は従来と一致する。mutate しない。
 */
export function rotateOffsetByDeg(
  dCol: number,
  dRow: number,
  angleDeg: number
): { x: number; y: number } {
  if (angleDeg === 0) return { x: dCol, y: dRow }
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return { x: dCol * cos - dRow * sin, y: dCol * sin + dRow * cos }
}
