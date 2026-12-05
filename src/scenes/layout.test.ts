/**
 * レイアウト純粋関数のユニットテスト (Issue #75)。
 *
 * 対象: `src/scenes/layout.ts` の下寄せアンカー・縦持ちレイアウト・
 * 対戦ジオメトリと、`SceneManager.setViewport` のカメラ維持。
 * VersusScene.test.ts の H1/H4/H5 はシーン実物 (中心原点) で同じ寸法を
 * 固定しているため、ここではビュー左上原点の純粋関数の値を実値で固定し、
 * 重複ではなく「純粋関数層」と「シーン適用層」の二層で守る。
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  BEAKER_BOTTOM_MARGIN_PX,
  NEXT_PANEL_GAP_PX,
  NEXT_PANEL_WIDTH_PX,
  PORTRAIT_VIEW_H,
  PORTRAIT_VIEW_W,
  VIEW_H,
  VIEW_W,
  beakerPlateBottomOverflowPx,
  beakerPlateLeftOverflowPx,
  boardTopForBottomAnchor,
  layoutModeForScene,
  layoutModeForWindow,
  singleLayout,
  versusLayout,
  viewSizeForMode,
} from './layout'
import { BEAKER_INNER } from '../assets/plates'
import { SceneManager } from './SceneManager'
import { VersusScene } from './VersusScene'
import { createInitialGameState } from '../types/GameState'

const BOARD_W = 240 // 5 列 × 48px
const BOARD_H = 480 // 10 行 × 48px

describe('layout: ビーカープレートのはみ出しと下端アンカー (Issue #75 方針1)', () => {
  it('L1: beakerPlateBottomOverflowPx(480) は BEAKER_INNER 導出で約 50.2px', () => {
    const expected =
      (BOARD_H * (1 - BEAKER_INNER.bottom)) /
      (BEAKER_INNER.bottom - BEAKER_INNER.top)
    expect(beakerPlateBottomOverflowPx(BOARD_H)).toBeCloseTo(expected, 10)
    expect(beakerPlateBottomOverflowPx(BOARD_H)).toBeCloseTo(50.2, 1)
  })

  it('L2: landscape の盤面上端は約 103.8 で、プレート底面余白がちょうど 16px', () => {
    expect(BEAKER_BOTTOM_MARGIN_PX).toBe(16)
    const layout = singleLayout('landscape', BOARD_W, BOARD_H)
    expect(layout.boardY).toBeCloseTo(103.8, 1)
    const plateBottom =
      layout.boardY + BOARD_H + beakerPlateBottomOverflowPx(BOARD_H)
    expect(VIEW_H - plateBottom).toBeCloseTo(BEAKER_BOTTOM_MARGIN_PX, 10)
    // boardTopForBottomAnchor 単体でも同じアンカーになる。
    expect(boardTopForBottomAnchor(VIEW_H, BOARD_H)).toBeCloseTo(
      layout.boardY,
      10
    )
  })
})

describe('layout: portrait シングルレイアウト (Issue #75 方針2)', () => {
  it('L3a: 盤面・Next・プレート左右端が 420 幅に収まる', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    expect(layout.viewW).toBe(PORTRAIT_VIEW_W)
    expect(layout.boardX).toBeGreaterThanOrEqual(0)
    // Next パネル右端がビュー内に収まる。
    expect(layout.nextPanelX + NEXT_PANEL_WIDTH_PX).toBeLessThanOrEqual(
      PORTRAIT_VIEW_W
    )
    // プレート写真の左右端 (盤面からのはみ出し込み) もフレーム内。
    const plateLeft = layout.boardX - beakerPlateLeftOverflowPx(BOARD_W)
    const plateWidth = BOARD_W / (BEAKER_INNER.right - BEAKER_INNER.left)
    expect(plateLeft).toBeGreaterThanOrEqual(0)
    expect(plateLeft + plateWidth).toBeLessThanOrEqual(PORTRAIT_VIEW_W)
    // プレート底面余白は portrait でも 16px (下端アンカー共有)。
    const plateBottom =
      layout.boardY + BOARD_H + beakerPlateBottomOverflowPx(BOARD_H)
    expect(PORTRAIT_VIEW_H - plateBottom).toBeCloseTo(
      BEAKER_BOTTOM_MARGIN_PX,
      10
    )
  })

  it('L3b: 盤面は等倍 (240×480 前提の座標) で、盤面+Next が 1 単位で左右対称に中央寄せされる', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    // コンテンツ幅 240 + 12 + 40 = 292 を 420 の中央に置く: 左 64。
    expect(layout.boardX).toBe(64)
    expect(layout.boardY).toBeCloseTo(193.8, 1)
    expect(layout.nextPanelX).toBe(layout.boardX + BOARD_W + NEXT_PANEL_GAP_PX)
    expect(layout.nextPanelX).toBe(316)
    const rightMargin =
      PORTRAIT_VIEW_W - (layout.nextPanelX + NEXT_PANEL_WIDTH_PX)
    expect(rightMargin).toBe(layout.boardX)
  })
})

describe('layout: layoutModeForWindow の境界 (Issue #75 方針2)', () => {
  it('L4a: 正方形 (width == height) は landscape', () => {
    expect(layoutModeForWindow(500, 500)).toBe('landscape')
  })

  it('L4b: height が width より 1 大きいと portrait、1 小さいと landscape', () => {
    expect(layoutModeForWindow(500, 501)).toBe('portrait')
    expect(layoutModeForWindow(500, 499)).toBe('landscape')
    expect(layoutModeForWindow(501, 500)).toBe('landscape')
  })

  it('L4c: viewSizeForMode は portrait=420×740 / landscape=800×650 を返す', () => {
    expect(viewSizeForMode('portrait')).toEqual({
      width: PORTRAIT_VIEW_W,
      height: PORTRAIT_VIEW_H,
    })
    expect(viewSizeForMode('landscape')).toEqual({
      width: VIEW_W,
      height: VIEW_H,
    })
  })
})

describe('layout: layoutModeForScene のシーン別ゲーティング (Issue #75 方針2)', () => {
  it('L6a: 縦長ウィンドウ × シングルプレイ中のみ portrait', () => {
    expect(layoutModeForScene(400, 800, 'single')).toBe('portrait')
  })

  it('L6b: 縦長ウィンドウでもタイトル / 対戦 / リザルトは landscape', () => {
    expect(layoutModeForScene(400, 800, 'title')).toBe('landscape')
    expect(layoutModeForScene(400, 800, 'versus')).toBe('landscape')
    expect(layoutModeForScene(400, 800, 'result')).toBe('landscape')
  })

  it('L6c: 横長ウィンドウではシングルプレイ中でも landscape', () => {
    expect(layoutModeForScene(800, 400, 'single')).toBe('landscape')
  })
})

describe('SceneManager.setViewport (Issue #75 方針2)', () => {
  it('L5: ビューポート変更後もカメラ中心 (誌面座標) が維持され、画面中心への写像だけが変わる', async () => {
    const sm = new SceneManager(VIEW_W, VIEW_H)
    sm.registerScene('single', { x: 1500, y: 325, scale: 1 })
    await sm.navigateTo('single')
    expect(sm.world.x).toBeCloseTo(VIEW_W / 2 - 1500, 5)

    sm.setViewport(PORTRAIT_VIEW_W, PORTRAIT_VIEW_H)
    // カメラ自体は不変。
    expect(sm.getCamera()).toEqual({ x: 1500, y: 325, scale: 1 })
    // world は新しいビューポート中心にカメラ中心が来るよう再計算される。
    expect(sm.world.x).toBeCloseTo(PORTRAIT_VIEW_W / 2 - 1500, 5)
    expect(sm.world.y).toBeCloseTo(PORTRAIT_VIEW_H / 2 - 325, 5)
    expect(sm.world.scale.x).toBeCloseTo(1, 5)
  })
})

describe('versusLayout: 盤面間隔 96px とコンテンツ中央寄せ (Issue #75 方針4)', () => {
  const layout = versusLayout(BOARD_W, BOARD_H)

  it('V4-01: p2.x - p1.x = 240 + 96 = 336 で、P1 盤面 x=86 / P2 盤面 x=422', () => {
    expect(layout.gapPx).toBe(96)
    expect(layout.p2BoardX - layout.p1BoardX).toBe(BOARD_W + 96)
    expect(layout.p2BoardX - layout.p1BoardX).toBe(336)
    expect(layout.p1BoardX).toBe(86)
    expect(layout.p2BoardX).toBe(422)
  })

  it('V4-02: パネル込みコンテンツ幅は 628px', () => {
    expect(layout.contentWidthPx).toBe(628)
    expect(layout.contentWidthPx).toBe(
      BOARD_W * 2 + 96 + NEXT_PANEL_GAP_PX + NEXT_PANEL_WIDTH_PX
    )
  })

  it('V4-03: 左右外側マージンは 86px で一致し、コンテンツ中心のずれは 0', () => {
    const leftMargin = layout.contentLeftPx
    const rightMargin = VIEW_W - (layout.contentLeftPx + layout.contentWidthPx)
    expect(leftMargin).toBe(86)
    expect(rightMargin).toBe(86)
    const contentCenter = layout.contentLeftPx + layout.contentWidthPx / 2
    expect(contentCenter - VIEW_W / 2).toBe(0)
  })

  it('V4-13: P1 パネル全域が P2 盤面より左にあり、パネル右端→P2盤面の隙間は 44px', () => {
    const panelLeft = layout.p1BoardX + BOARD_W + NEXT_PANEL_GAP_PX
    const panelRight = panelLeft + NEXT_PANEL_WIDTH_PX
    expect(panelRight).toBeLessThan(layout.p2BoardX)
    expect(layout.p2BoardX - panelRight).toBe(44)
  })

  it('V4-15: パネル横の空きは 84px で、ON DECK (61.9px, #73 で撤去されたラベルの幅) を置いても 22.1px のクリアランスが残る寸法である', () => {
    const ON_DECK_LABEL_WIDTH_PX = 61.9 // PR #74 実測値 (幾何式で固定)
    const panelLeft = layout.p1BoardX + BOARD_W + NEXT_PANEL_GAP_PX
    const freeBesidePanel = layout.p2BoardX - panelLeft
    expect(freeBesidePanel).toBe(84)
    expect(freeBesidePanel - ON_DECK_LABEL_WIDTH_PX).toBeCloseTo(22.1)
    expect(freeBesidePanel).toBeGreaterThan(
      ON_DECK_LABEL_WIDTH_PX + NEXT_PANEL_GAP_PX
    )
  })

  it('V4-17: 間隔拡大後も盤面 y は下端アンカー不変で、プレート底面余白は 16px', () => {
    expect(layout.boardY).toBeCloseTo(
      boardTopForBottomAnchor(VIEW_H, BOARD_H),
      10
    )
    expect(layout.boardY).toBeCloseTo(103.8, 1)
    const plateBottom =
      layout.boardY + BOARD_H + beakerPlateBottomOverflowPx(BOARD_H)
    expect(VIEW_H - plateBottom).toBeCloseTo(BEAKER_BOTTOM_MARGIN_PX, 10)
  })
})

describe('VersusScene: P2 パネル・ラベルのビュー内収まり (Issue #75 方針4)', () => {
  let scene: VersusScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('V4-10/V4-11: P2 パネル右端と P2 ラベル右端がビュー (800px) 内に収まる', () => {
    scene = new VersusScene({})
    scene.initWithStates(createInitialGameState(), createInitialGameState())

    // シーン原点は画面中心なので +VIEW_W/2 でビュー左上原点に変換する。
    const internals = scene as unknown as {
      p2Label: { x: number }
    }
    const p2PanelRightView =
      scene.p2.x +
      VIEW_W / 2 +
      BOARD_W +
      NEXT_PANEL_GAP_PX +
      NEXT_PANEL_WIDTH_PX
    expect(p2PanelRightView).toBe(714)
    expect(p2PanelRightView).toBeLessThanOrEqual(VIEW_W)

    // ラベル幅は jsdom では Text.width が実測できない (canvas 計測が例外に
    // なる) ため、幾何式で固定する: ラベル左端は P2 盤面左端と一致し、
    // フォント 20px の 'P2' は 2 文字 × 20px = 40px を上限として見積もっても
    // 右端はビュー内に収まる。
    const p2LabelLeftView = internals.p2Label.x + VIEW_W / 2
    expect(p2LabelLeftView).toBe(422)
    expect(p2LabelLeftView + 40).toBeLessThanOrEqual(VIEW_W)
  })
})
