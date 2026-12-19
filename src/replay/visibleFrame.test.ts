/**
 * GIF キャプチャ可視範囲の単体テスト (Issue #346)。
 *
 * `visibleFrameInStageSpace` は screen 矩形を stage の worldTransform の
 * 逆変換で stage ローカル座標へ写す純粋関数。恒等変換 (等倍・無移動)
 * と、スケール + 平行移動の各ケースで期待する Rectangle を固定する。
 */
import { describe, expect, it } from 'vitest'
import { Matrix, Rectangle } from 'pixi.js'
import { visibleFrameInStageSpace } from './visibleFrame'

function shape(rect: Rectangle): {
  x: number
  y: number
  width: number
  height: number
} {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

describe('visibleFrameInStageSpace (Issue #346)', () => {
  it('VF-01: 恒等変換では screen 矩形がそのまま返る', () => {
    const frame = visibleFrameInStageSpace(800, 650, new Matrix())
    expect(shape(frame)).toEqual({ x: 0, y: 0, width: 800, height: 650 })
  })

  it('VF-02: スケール 2 + 平行移動 (-100, 50) では逆変換した矩形が返る', () => {
    // world = 2 * local + (-100, 50) なので、screen の四隅 (0,0) /
    // (800,650) は stage ローカルでは (50,-25) / (450,300) に対応する。
    const transform = new Matrix(2, 0, 0, 2, -100, 50)
    const frame = visibleFrameInStageSpace(800, 650, transform)
    expect(shape(frame)).toEqual({ x: 50, y: -25, width: 400, height: 325 })
  })

  it('VF-03: 90°回転を含む変換でも screen 矩形の四隅を写した外接矩形が返る', () => {
    // 90°回転 (a=cos90°=0, b=sin90°=1, c=-sin90°=-1, d=cos90°=0)。
    // 逆変換は -90°回転 (x, y) -> (y, -x) なので、screen の四隅
    // (0,0) / (800,0) / (0,650) / (800,650) は stage ローカルでは
    // (0,0) / (0,-800) / (650,0) / (650,-800) へ写り、その外接矩形は
    // 縦横が入れ替わった (0, -800, 650, 800) になる。doc の「一般の
    // 変換でも外接矩形として正しい」という主張の担保。
    const transform = new Matrix(0, 1, -1, 0, 0, 0)
    const frame = visibleFrameInStageSpace(800, 650, transform)
    expect(shape(frame)).toEqual({ x: 0, y: -800, width: 650, height: 800 })
  })
})
