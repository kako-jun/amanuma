/**
 * 回転アニメーションの純粋関数テスト (Issue #141)。
 *
 * - 回転検知は「セル集合が論理回転 (1 回転、または描画間に 2 回転が
 *   入った 180° 変化) と一致する」ときだけ向き/回転数を返し、
 *   それ以外の変化 (スポーン・差し替え・不変) では null。
 * - 相対角は開始角 (∓90°) から 0 へ easeOut で収束する。
 * - オフセット回転は角度 0 で入力と完全一致し、±90° で論理回転
 *   (`rotateCells`) と一致する。
 */
import { describe, expect, it } from 'vitest'
import {
  ROTATION_ANIMATION_MS,
  detectRotationDirection,
  detectRotationQuarterTurns,
  rotateOffsetByDeg,
  rotationVisualAngleDeg,
} from './rotationAnimation'
import { rotateCells } from './piece'
import type { PieceCell } from '../types/GameState'

const domino: PieceCell[] = [
  { value: 2, dCol: 0, dRow: 0 },
  { value: 3, dCol: 1, dRow: 0 },
]

describe('ROTATION_ANIMATION_MS', () => {
  it('RA-P01: 100ms (操作感を損なわない短さ) で、単一定数として公開される', () => {
    expect(ROTATION_ANIMATION_MS).toBe(100)
  })
})

describe('detectRotationDirection', () => {
  it('RA-P02: 時計回りの論理回転を right と検知する', () => {
    expect(detectRotationDirection(domino, rotateCells(domino, 'right'))).toBe(
      'right'
    )
  })

  it('RA-P03: 反時計回りの論理回転を left と検知する', () => {
    expect(detectRotationDirection(domino, rotateCells(domino, 'left'))).toBe(
      'left'
    )
  })

  it('RA-P04: 変化なし (1 セルピースの回転含む) では null', () => {
    expect(detectRotationDirection(domino, domino)).toBeNull()
    const single: PieceCell[] = [{ value: 1, dCol: 0, dRow: 0 }]
    expect(
      detectRotationDirection(single, rotateCells(single, 'right'))
    ).toBeNull()
  })

  it('RA-P05: 回転ではない変化 (値の差し替え・移動相当) では null', () => {
    const changed: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 2, dRow: 0 },
    ]
    expect(detectRotationDirection(domino, changed)).toBeNull()
    expect(detectRotationDirection(domino, [domino[0]])).toBeNull()
  })

  it('RA-P06: 180° 回転 (2 回転ぶんの変化) は +2 (右回転 2 回分) として検知する', () => {
    // 契約変更 (Issue #141 レビュー): 以前は「1 回転ではないので null」
    // だったが、描画間に 2 回転が入った場合に描画が 180° 跳ぶのを防ぐ
    // ため、180° 変化も検知対象にした。180° の符号は任意のため +2
    // (右回転 2 回分) に統一し、向き成分は 'right' を返す。
    const twice = rotateCells(rotateCells(domino, 'right'), 'right')
    expect(detectRotationQuarterTurns(domino, twice)).toBe(2)
    expect(detectRotationDirection(domino, twice)).toBe('right')
    const twiceLeft = rotateCells(rotateCells(domino, 'left'), 'left')
    expect(detectRotationQuarterTurns(domino, twiceLeft)).toBe(2)
  })

  it('RA-P06b: 1 回転は ±1、回転でない変化・不変・差し替えでは null (回転数版)', () => {
    expect(
      detectRotationQuarterTurns(domino, rotateCells(domino, 'right'))
    ).toBe(1)
    expect(detectRotationQuarterTurns(domino, rotateCells(domino, 'left'))).toBe(
      -1
    )
    expect(detectRotationQuarterTurns(domino, domino)).toBeNull()
    const changed: PieceCell[] = [
      { value: 2, dCol: 0, dRow: 0 },
      { value: 3, dCol: 2, dRow: 0 },
    ]
    expect(detectRotationQuarterTurns(domino, changed)).toBeNull()
    expect(detectRotationQuarterTurns(domino, [domino[0]])).toBeNull()
  })
})

describe('rotationVisualAngleDeg', () => {
  it('RA-P07: 開始直後は開始角そのもの、終了後は 0', () => {
    expect(rotationVisualAngleDeg(0, -90)).toBe(-90)
    expect(rotationVisualAngleDeg(ROTATION_ANIMATION_MS, -90)).toBe(0)
    expect(rotationVisualAngleDeg(9999, -90)).toBe(0)
  })

  it('RA-P08: 中間は easeOutCubic で補間される (50% 時点で残り 12.5%)', () => {
    // easeOutCubic(0.5) = 0.875 のため、角度は開始角の 1/8 になる。
    expect(rotationVisualAngleDeg(50, -90)).toBeCloseTo(-90 * 0.125, 10)
    expect(rotationVisualAngleDeg(50, 90)).toBeCloseTo(90 * 0.125, 10)
  })

  it('RA-P09: 負の経過時間では開始角にクランプされる', () => {
    expect(rotationVisualAngleDeg(-10, -90)).toBe(-90)
  })
})

describe('rotateOffsetByDeg', () => {
  it('RA-P10: 角度 0 では入力と完全に一致する (整数のまま)', () => {
    expect(rotateOffsetByDeg(2, -1, 0)).toEqual({ x: 2, y: -1 })
  })

  it('RA-P11: +90° は論理 CW 回転 (dCol, dRow) → (-dRow, dCol) と一致する', () => {
    const o = rotateOffsetByDeg(1, 0, 90)
    expect(o.x).toBeCloseTo(0, 10)
    expect(o.y).toBeCloseTo(1, 10)
    const p = rotateOffsetByDeg(0, 1, 90)
    expect(p.x).toBeCloseTo(-1, 10)
    expect(p.y).toBeCloseTo(0, 10)
  })

  it('RA-P12: -90° は論理 CCW 回転 (dCol, dRow) → (dRow, -dCol) と一致する', () => {
    const o = rotateOffsetByDeg(1, 0, -90)
    expect(o.x).toBeCloseTo(0, 10)
    expect(o.y).toBeCloseTo(-1, 10)
  })

  it('RA-P13: 新論理オフセットを -90° 戻すと旧オフセットになる (CW 直後の見た目)', () => {
    // CW 回転後のセル (0,1) は、アニメーション開始時点 (-90°) では
    // 回転前の (1,0) の位置に見える。
    const o = rotateOffsetByDeg(0, 1, -90)
    expect(o.x).toBeCloseTo(1, 10)
    expect(o.y).toBeCloseTo(0, 10)
  })
})
