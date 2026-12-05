/**
 * ゲーム画面のレイアウト計算 (純粋関数, Issue #75)。
 *
 * 盤面・Next パネル・HUD の配置はすべてここで計算し、シーン側は結果を
 * 適用するだけにする。DOM / PixiJS の表示オブジェクトに依存しないため
 * 単体テストで寸法を固定できる。
 *
 * 下寄せの定義 (Issue #75 方針1): 余白は盤面矩形ではなく「ビーカー
 * プレート写真の見た目の底面」から測る。プレート写真は盤面矩形より下に
 * {@link beakerPlateBottomOverflowPx} だけはみ出す (BEAKER_INNER.bottom
 * が 1 未満のため) ので、盤面矩形基準で余白を取ると写真の底が画面下端に
 * 近づかない。
 */
import { BEAKER_INNER } from '../assets/plates'

/** 横長ビューの論理サイズ (従来の誌面ページサイズ)。 */
export const VIEW_W = 800
export const VIEW_H = 650

/**
 * ビーカープレート底面から画面下端までの余白 [px] (Issue #75)。
 *
 * 変更前は上下中央寄せで、プレート底面〜画面下端は約 34.8px
 * (盤面矩形基準では約 85px) の死にスペースがあった。本定数で
 * 16px に定義し、盤面にアンカーされる要素 (水面・ブロック・エフェクト・
 * Next パネル) は盤面ごと一体で追従する。
 */
export const BEAKER_BOTTOM_MARGIN_PX = 16

/** Next パネルが盤面右端の外側に置かれる間隔 [px] (DESIGN.md §4)。 */
export const NEXT_PANEL_GAP_PX = 12
/** Next パネルの幅 [px] (「次」プレビュー 40px, DESIGN.md §4)。 */
export const NEXT_PANEL_WIDTH_PX = 40

/**
 * プレート写真が盤面矩形の下にはみ出す量 [px]。
 *
 * 写真の水域 (BEAKER_INNER) が盤面矩形に一致するようスケールするため、
 * 写真全体の高さは boardHeight / (bottom - top) になり、下端は
 * boardHeight * (1 - bottom) / (bottom - top) だけ盤面の下に出る。
 * 240×480 の盤面では約 50.2px。
 */
export function beakerPlateBottomOverflowPx(boardHeightPx: number): number {
  return (
    (boardHeightPx * (1 - BEAKER_INNER.bottom)) /
    (BEAKER_INNER.bottom - BEAKER_INNER.top)
  )
}

/** プレート写真が盤面矩形の左にはみ出す量 [px] (同上の横方向版)。 */
export function beakerPlateLeftOverflowPx(boardWidthPx: number): number {
  return (
    (boardWidthPx * BEAKER_INNER.left) /
    (BEAKER_INNER.right - BEAKER_INNER.left)
  )
}

/**
 * 下端アンカー時の盤面上端 y [px] (ビュー左上原点)。
 *
 * プレート底面 = boardTop + boardHeight + overflow が
 * viewHeight - BEAKER_BOTTOM_MARGIN_PX に一致するよう逆算する。
 */
export function boardTopForBottomAnchor(
  viewHeightPx: number,
  boardHeightPx: number
): number {
  return (
    viewHeightPx -
    BEAKER_BOTTOM_MARGIN_PX -
    beakerPlateBottomOverflowPx(boardHeightPx) -
    boardHeightPx
  )
}

export interface BoardPosition {
  x: number
  y: number
}

/**
 * シングルプレイの盤面位置 (ビュー左上原点, 横長)。
 *
 * 横方向は従来通り盤面単体を中央寄せし、縦方向だけ下端アンカーに変える
 * (Issue #75 方針1: 横持ちの挙動は下寄せのみ反映)。
 */
export function singleBoardPosition(
  viewWidthPx: number,
  viewHeightPx: number,
  boardWidthPx: number,
  boardHeightPx: number
): BoardPosition {
  return {
    x: (viewWidthPx - boardWidthPx) / 2,
    y: boardTopForBottomAnchor(viewHeightPx, boardHeightPx),
  }
}
