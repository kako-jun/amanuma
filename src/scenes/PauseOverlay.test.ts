/**
 * PauseOverlay のユニットテスト (Issue #43、テクスチャ未読み込み環境)。
 *
 * jsdom 環境では plates のテクスチャが null のままなので、見出しは
 * Text フォールバックになる。本ファイルはその前提で:
 * - 初期状態は非表示で、setPaused(true/false) が可視を切り替えること。
 * - eventMode が 'none' (表示専用で入力を奪わない) であること。
 * - 暗転が UI_BG を RESULT_OVERLAY_DIM_ALPHA で敷く Graphics で、
 *   layout のビュー寸法ちょうどに描かれること (Graphics の rect / fill
 *   実引数をスパイで固定する、BoardRenderer.test.ts と同じ流儀)。
 * - 見出し定数 (表示高さ 64 / 幅キャップ landscape 720・portrait 380)
 *   とフォールバック文言 'PAUSE' を固定する。
 *
 * テクスチャがある場合の Sprite 経路とスケール計算は
 * PauseOverlay.assets.test.ts が固定する。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Graphics, Text } from 'pixi.js'
import {
  PAUSE_HEADING_DISPLAY_HEIGHT_PX,
  PAUSE_HEADING_FALLBACK_TEXT,
  PAUSE_HEADING_MAX_WIDTH_PX,
  PauseOverlay,
} from './PauseOverlay'
import { RESULT_OVERLAY_DIM_ALPHA } from './resultOverlay'
import { UI_BG } from '../constants/colors'
import { VIEW_H, VIEW_W } from './layout'

interface Internals {
  dim: Graphics
  heading: Text
}
const internals = (o: PauseOverlay): Internals =>
  o as unknown as Internals

describe('PauseOverlay (Issue #43、フォールバック経路)', () => {
  let overlay: PauseOverlay | null = null

  afterEach(() => {
    overlay?.destroy({ children: true })
    overlay = null
    vi.restoreAllMocks()
  })

  it('P43-U01: 既定は非表示で、子は暗転 Graphics + フォールバック Text (PAUSE) の 2 点、eventMode は none', () => {
    overlay = new PauseOverlay()
    expect(overlay.visible).toBe(false)
    expect(overlay.isPausedShown).toBe(false)
    expect(overlay.eventMode).toBe('none')
    expect(overlay.children).toHaveLength(2)
    expect(overlay.children[0]).toBeInstanceOf(Graphics)
    const heading = internals(overlay).heading
    expect(heading).toBeInstanceOf(Text)
    expect(heading.text).toBe('PAUSE')
    expect(heading.text).toBe(PAUSE_HEADING_FALLBACK_TEXT)
    expect(heading.anchor.x).toBe(0.5)
    expect(heading.anchor.y).toBe(0.5)
    expect(heading.eventMode).toBe('none')
    // 暗転 Graphics も入力を奪わない (コンテナ・見出しと揃えて none)。
    expect(internals(overlay).dim).toBe(overlay.children[0])
    expect(internals(overlay).dim.eventMode).toBe('none')
    // 見出しはビュー中央 (原点) に置かれる。
    expect(heading.x).toBe(0)
    expect(heading.y).toBe(0)
  })

  it('P43-U02: setPaused(true/false) で visible と isPausedShown が対で切り替わり、繰り返しても冪等', () => {
    overlay = new PauseOverlay()
    overlay.setPaused(true)
    expect(overlay.visible).toBe(true)
    expect(overlay.isPausedShown).toBe(true)
    overlay.setPaused(true)
    expect(overlay.isPausedShown).toBe(true)
    overlay.setPaused(false)
    expect(overlay.visible).toBe(false)
    expect(overlay.isPausedShown).toBe(false)
    overlay.setPaused(false)
    expect(overlay.isPausedShown).toBe(false)
  })

  it('P43-U03: 暗転は UI_BG を RESULT_OVERLAY_DIM_ALPHA でビュー全体へ敷く (生成時の既定は横長ビュー寸法)', () => {
    const rectSpy = vi.spyOn(Graphics.prototype, 'rect')
    const fillSpy = vi.spyOn(Graphics.prototype, 'fill')
    overlay = new PauseOverlay()
    // 既定レイアウト (VIEW_W × VIEW_H、中心原点) で 1 回描かれる。
    expect(rectSpy).toHaveBeenCalledWith(
      -VIEW_W / 2,
      -VIEW_H / 2,
      VIEW_W,
      VIEW_H
    )
    expect(fillSpy).toHaveBeenCalledWith({
      color: UI_BG,
      alpha: RESULT_OVERLAY_DIM_ALPHA,
    })
    // 暗転の濃さはリザルトオーバーレイと共有の 0.55 (DESIGN.md §6)。
    expect(RESULT_OVERLAY_DIM_ALPHA).toBe(0.55)
    expect(UI_BG).toBe(0x0f0f1a)
  })

  it('P43-U04: layout は暗転を渡されたビュー寸法で描き直し、濃さはモードによらず同じ', () => {
    overlay = new PauseOverlay()
    const rectSpy = vi.spyOn(Graphics.prototype, 'rect')
    const fillSpy = vi.spyOn(Graphics.prototype, 'fill')

    overlay.layout(420, 740, 'portrait')
    expect(rectSpy).toHaveBeenLastCalledWith(-210, -370, 420, 740)
    expect(fillSpy).toHaveBeenLastCalledWith({
      color: UI_BG,
      alpha: RESULT_OVERLAY_DIM_ALPHA,
    })

    overlay.layout(800, 650, 'landscape')
    expect(rectSpy).toHaveBeenLastCalledWith(-400, -325, 800, 650)
    expect(fillSpy).toHaveBeenLastCalledWith({
      color: UI_BG,
      alpha: RESULT_OVERLAY_DIM_ALPHA,
    })
    // 見出しはどちらのモードでもビュー中央 (原点) のまま。
    const heading = internals(overlay).heading
    expect(heading.x).toBe(0)
    expect(heading.y).toBe(0)
  })

  it('P43-U05: 見出し寸法の定数を固定する (表示高さ 64、幅キャップ landscape 720 / portrait 380)', () => {
    expect(PAUSE_HEADING_DISPLAY_HEIGHT_PX).toBe(64)
    expect(PAUSE_HEADING_MAX_WIDTH_PX).toEqual({
      landscape: 720,
      portrait: 380,
    })
    expect(PAUSE_HEADING_FALLBACK_TEXT).toBe('PAUSE')
  })

  it('P43-U06: フォールバック Text は layout でスケールされず (寸法計算は Sprite 経路のみ)、文言も変わらない', () => {
    overlay = new PauseOverlay()
    const heading = internals(overlay).heading
    overlay.layout(420, 740, 'portrait')
    overlay.layout(800, 650, 'landscape')
    expect(heading.scale.x).toBe(1)
    expect(heading.scale.y).toBe(1)
    expect(heading.text).toBe('PAUSE')
  })
})
