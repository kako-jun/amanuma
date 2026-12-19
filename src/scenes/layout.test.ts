/**
 * レイアウト純粋関数のユニットテスト (Issue #75)。
 *
 * 対象: `src/scenes/layout.ts` の下寄せアンカー・縦持ちレイアウト・
 * 対戦ジオメトリと、`SceneManager.setViewport` のカメラ維持。
 * BattleScene.test.ts の H1/H4/H5 はシーン実物 (中心原点) で同じ寸法を
 * 固定しているため、ここではビュー左上原点の純粋関数の値を実値で固定し、
 * 重複ではなく「純粋関数層」と「シーン適用層」の二層で守る。
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  BACK_BUTTON_HIT_WIDTH_PX,
  BACK_BUTTON_MARGIN_PX,
  BACK_BUTTON_ROW_HEIGHT_PX,
  BATTLE_NIXIE_SCALE,
  BEAKER_BOTTOM_MARGIN_PX,
  CONTACT_SHADOW_HEIGHT_PX,
  CONTACT_SHADOW_WIDTH_RATIO,
  KIFU_PREV_EXTRA_GAP_PX,
  NEXT_PANEL_GAP_PX,
  NEXT_PANEL_WIDTH_PX,
  PORTRAIT_VIEW_H,
  PORTRAIT_VIEW_W,
  SCORE_RIGHT_CLEARANCE_PX,
  SCORE_TOP_PX,
  SETUP_START_GAP_PX,
  SETUP_START_ROW_INDEX,
  TITLE_LOGO_GLYPH_ASPECT,
  TITLE_LOGO_GLYPH_HEIGHT_PX,
  TITLE_LOGO_GLYPH_WIDTH_PX,
  TITLE_LOGO_MARGIN_PX,
  TITLE_BACK_GAP_PX,
  TITLE_LOGO_PADDING_PX,
  TITLE_MENU_LEFT_MIN_MARGIN_PX,
  TITLE_MENU_RIGHT_MARGIN_PX,
  titleMenuImageMaxDisplayWidthPx,
  titleMenuImageScale,
  VIEW_H,
  VIEW_W,
  backButtonPosition,
  backNavPosition,
  beakerPlateBottomOverflowPx,
  beakerPlateLeftOverflowPx,
  beakerPlateRightOverflowPx,
  beakerPlateWidthPx,
  boardTopForBottomAnchor,
  contactShadowRect,
  containerCenterPx,
  coverScaleForView,
  fallingBlockTapRect,
  layoutModeForScene,
  layoutModeForWindow,
  optionsLayout,
  refractionSpritePlacement,
  replayControlsStack,
  resultInfoLayout,
  resultLayout,
  resultRowCenterY,
  rowHitWidthPx,
  RESULT_INFO_BLOCK_WIDTH_PX,
  RESULT_INFO_GLYPH_HEIGHT_PX,
  RESULT_INFO_HEADER_HEIGHT_PX,
  RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX,
  RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX,
  RESULT_INFO_ROW_FIT_REFERENCE_TEXT,
  RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX,
  RESULT_INFO_ROW_PITCH_PX,
  resultInfoRowFitScale,
  RESULT_INFO_DIGIT_CELL_WIDTH_PX,
  RESULT_INFO_DIGIT_FILAMENT_END_RATIO,
  RESULT_INFO_BATTLE_CENTER_GAP_PX,
  RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX,
  RESULT_INFO_BATTLE_MAX_RIGHT_X_PX,
  RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX,
  resultInfoDigitInkMaxEndXPx,
  RESULT_ROW_TOP_INK_START_X_PX,
  RESULT_ROW_PITCH_PX,
  RESULT_ROW_PITCH_PORTRAIT_PX,
  scoreDisplayAnchor,
  scoreDisplayFitScale,
  setupRowCenterY,
  titleBackPosition,
  titleBestReadoutPosition,
  TITLE_HOWTO_ROW_GAP_PITCH_RATIO,
  titleHowtoRowCenterY,
  HOWTO_DIAGRAM_HEIGHT_PX,
  HOWTO_DIAGRAM_PADDING_PX,
  HOWTO_DIAGRAM_WIDTH_PX,
  HOWTO_PANEL_MARGIN_PX,
  howtoLayout,
  titleLayout,
  titleLogoSpritePlacement,
  singleLayout,
  singleNixieScaleMaxForMode,
  battleLayout,
  battleNixieLayout,
  battleNixieScalesForStageScale,
  BATTLE_NIXIE_REFERENCE_STAGE_SCALE,
  BATTLE_NIXIE_SCORE_SCALE_MAX,
  BATTLE_NIXIE_TIME_SCALE,
  BATTLE_NIXIE_TIME_SCALE_MAX,
  viewSizeForMode,
} from './layout'
import {
  BEAKER_INNER,
  REFRACTION_OFFSET_X_PX,
  REFRACTION_OFFSET_Y_PX,
} from '../assets/plates'
import { LABEL_X } from './BackButton'
import {
  NIXIE_PAD_X_PX,
  NIXIE_SCORE_GLYPH_HEIGHT_PX,
  NIXIE_SMALL_GLYPH_HEIGHT_PX,
  nixieFilamentCoreCentreAlignmentShiftPx,
  nixieFilamentCoreRightCompensationPx,
  nixieRowLeadingInkInsetPx,
  nixieRowTextWidthPx,
  nixieUnitLayout,
} from '../game/scoreDisplay'
import { SceneManager } from './SceneManager'
import { SPAWN_ROW, spawnColumn } from '../game/spawn'
import {
  SHAPE_CELL_OFFSETS,
  pieceMaxDRow,
  pieceMinDRow,
  pieceSpawnColumn,
} from '../game/piece'
import { BattleScene } from './BattleScene'
import { HEADLINE_DISPLAY_HEIGHT_PX } from './ResultScene'
import { createInitialGameState, type PieceCell } from '../types/GameState'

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

  it('L6b: 縦長ウィンドウでも対戦は landscape', () => {
    expect(layoutModeForScene(400, 800, 'battle')).toBe('landscape')
    // result は Issue #97 で portrait 対象になった (TC-97-L-10 で固定)。
  })

  it('L6c: 横長ウィンドウではシングルプレイ中でも landscape', () => {
    expect(layoutModeForScene(800, 400, 'single')).toBe('landscape')
  })

  // Issue #85 追加スコープで title / options も portrait 対象になった
  // (従来は landscape 固定だった期待値を仕様変更に合わせて更新)。
  it('L6d: 縦長ウィンドウではタイトルも portrait、正方形 (H=W) では landscape (Issue #85)', () => {
    expect(layoutModeForScene(400, 800, 'title')).toBe('portrait')
    expect(layoutModeForScene(500, 500, 'title')).toBe('landscape')
    expect(layoutModeForScene(800, 400, 'title')).toBe('landscape')
  })

  it('TC-L-01: 縦長ウィンドウでは options も portrait、正方形 (H=W) では landscape (Issue #85)', () => {
    expect(layoutModeForScene(400, 800, 'options')).toBe('portrait')
    expect(layoutModeForScene(500, 500, 'options')).toBe('landscape')
  })

  it('TC-L-02: 横長ウィンドウでも options は landscape (Issue #85)', () => {
    expect(layoutModeForScene(800, 400, 'options')).toBe('landscape')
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

describe('battleLayout: 盤面間隔 124px とコンテンツ中央寄せ (Issue #75 方針4、Issue #317 で 96 → 124)', () => {
  const layout = battleLayout(BOARD_W, BOARD_H)

  it('V4-01: p2.x - p1.x = 240 + 124 = 364 で、P1 盤面 x=72 / P2 盤面 x=436', () => {
    expect(layout.gapPx).toBe(124)
    expect(layout.p2BoardX - layout.p1BoardX).toBe(BOARD_W + 124)
    expect(layout.p2BoardX - layout.p1BoardX).toBe(364)
    expect(layout.p1BoardX).toBe(72)
    expect(layout.p2BoardX).toBe(436)
  })

  it('V4-02: パネル込みコンテンツ幅は 656px', () => {
    expect(layout.contentWidthPx).toBe(656)
    expect(layout.contentWidthPx).toBe(
      BOARD_W * 2 + 124 + NEXT_PANEL_GAP_PX + NEXT_PANEL_WIDTH_PX
    )
  })

  it('V4-03: 左右外側マージンは 72px で一致し、コンテンツ中心のずれは 0', () => {
    const leftMargin = layout.contentLeftPx
    const rightMargin = VIEW_W - (layout.contentLeftPx + layout.contentWidthPx)
    expect(leftMargin).toBe(72)
    expect(rightMargin).toBe(72)
    const contentCenter = layout.contentLeftPx + layout.contentWidthPx / 2
    expect(contentCenter - VIEW_W / 2).toBe(0)
  })

  it('V4-13: P1 パネル全域が P2 盤面より左にあり、パネル右端→P2盤面の隙間は 72px', () => {
    const panelLeft = layout.p1BoardX + BOARD_W + NEXT_PANEL_GAP_PX
    const panelRight = panelLeft + NEXT_PANEL_WIDTH_PX
    expect(panelRight).toBeLessThan(layout.p2BoardX)
    expect(layout.p2BoardX - panelRight).toBe(72)
  })

  it('V4-15: パネル横の空きは 112px で、ON DECK (61.9px, #73 で撤去されたラベルの幅) を置いても 50.1px のクリアランスが残る寸法である', () => {
    const ON_DECK_LABEL_WIDTH_PX = 61.9 // PR #74 実測値 (幾何式で固定)
    const panelLeft = layout.p1BoardX + BOARD_W + NEXT_PANEL_GAP_PX
    const freeBesidePanel = layout.p2BoardX - panelLeft
    expect(freeBesidePanel).toBe(112)
    expect(freeBesidePanel - ON_DECK_LABEL_WIDTH_PX).toBeCloseTo(50.1)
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

describe('BattleScene: P2 パネル・ラベルのビュー内収まり (Issue #75 方針4)', () => {
  let scene: BattleScene | null = null

  afterEach(() => {
    if (scene && !scene.destroyed) scene.destroy()
    scene = null
  })

  it('V4-10/V4-11: P2 パネル右端と P2 ラベル右端がビュー (800px) 内に収まる', () => {
    scene = new BattleScene({})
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
    expect(p2PanelRightView).toBe(728)
    expect(p2PanelRightView).toBeLessThanOrEqual(VIEW_W)

    // ラベル幅は jsdom では Text.width が実測できない (canvas 計測が例外に
    // なる) ため、幾何式で固定する: ラベル左端は P2 盤面左端と一致し、
    // フォント 20px の 'P2' は 2 文字 × 20px = 40px を上限として見積もっても
    // 右端はビュー内に収まる。
    const p2LabelLeftView = internals.p2Label.x + VIEW_W / 2
    expect(p2LabelLeftView).toBe(436)
    expect(p2LabelLeftView + 40).toBeLessThanOrEqual(VIEW_W)
  })
})

/**
 * ガラスの実在感 (Issue #79) のレイアウト幾何。テスト設計の観点番号
 * (L79-*) と対応付けてある。L79-18 (env 寸法 0 / 負での戻り値固定) は
 * Infinity / NaN の現行挙動を仕様として固定するのが不自然なため見送り。
 */
describe('layout: プレート幅と接地影 (Issue #79)', () => {
  it('L79-01: beakerPlateRightOverflowPx(240) ≈ 31.0880829 で、導出式 240×(1−right)/(right−left) と一致する', () => {
    const expected =
      (BOARD_W * (1 - BEAKER_INNER.right)) /
      (BEAKER_INNER.right - BEAKER_INNER.left)
    expect(beakerPlateRightOverflowPx(BOARD_W)).toBeCloseTo(expected, 10)
    expect(beakerPlateRightOverflowPx(BOARD_W)).toBeCloseTo(31.0880829, 6)
  })

  it('L79-02: beakerPlateWidthPx(240) ≈ 310.8808290 で、左はみ出し + 240 + 右はみ出し = 240/(right−left)', () => {
    expect(beakerPlateWidthPx(BOARD_W)).toBeCloseTo(310.880829, 6)
    expect(beakerPlateWidthPx(BOARD_W)).toBeCloseTo(
      beakerPlateLeftOverflowPx(BOARD_W) +
        BOARD_W +
        beakerPlateRightOverflowPx(BOARD_W),
      10
    )
    expect(beakerPlateWidthPx(BOARD_W)).toBeCloseTo(
      BOARD_W / (BEAKER_INNER.right - BEAKER_INNER.left),
      10
    )
  })

  it('L79-03: contactShadowRect(240, 480) の実値', () => {
    const rect = contactShadowRect(BOARD_W, BOARD_H)
    expect(rect.x).toBeCloseTo(-58.4455958, 6)
    expect(rect.y).toBeCloseTo(510.2040816, 6)
    expect(rect.width).toBeCloseTo(348.1865285, 6)
    expect(rect.height).toBe(40)
  })

  it('L79-04: 影の中心線 (rect.y + height/2) はプレート底面 = 480 + 下はみ出し ≈ 530.2040816', () => {
    const rect = contactShadowRect(BOARD_W, BOARD_H)
    expect(rect.y + rect.height / 2).toBeCloseTo(
      BOARD_H + beakerPlateBottomOverflowPx(BOARD_H),
      10
    )
    expect(rect.y + rect.height / 2).toBeCloseTo(530.2040816, 6)
  })

  it('L79-05: 影の中心 x ≈ 115.6476684 で、盤面中心 120 とは一致しない (プレート中心基準)', () => {
    const rect = contactShadowRect(BOARD_W, BOARD_H)
    const centerX = rect.x + rect.width / 2
    expect(centerX).toBeCloseTo(115.6476684, 6)
    expect(centerX).not.toBeCloseTo(BOARD_W / 2, 6)
  })

  it('L79-06: 定数固定 CONTACT_SHADOW_WIDTH_RATIO=1.12 / CONTACT_SHADOW_HEIGHT_PX=40', () => {
    expect(CONTACT_SHADOW_WIDTH_RATIO).toBe(1.12)
    expect(CONTACT_SHADOW_HEIGHT_PX).toBe(40)
  })

  it('L79-07: 線形性 — 盤面2倍で影の width は2倍、height は 40 のまま', () => {
    const base = contactShadowRect(BOARD_W, BOARD_H)
    const doubled = contactShadowRect(BOARD_W * 2, BOARD_H * 2)
    expect(doubled.width).toBeCloseTo(base.width * 2, 10)
    expect(doubled.height).toBe(40)
    expect(base.height).toBe(40)
  })

  it('L79-08: 退化入力 contactShadowRect(0, 0) は width 0・x 0・y −20 (現行挙動の固定)', () => {
    const rect = contactShadowRect(0, 0)
    expect(rect.width).toBe(0)
    expect(rect.x).toBe(0)
    expect(rect.y).toBe(-20)
    expect(rect.height).toBe(40)
  })
})

describe('layout: refractionSpritePlacement (Issue #79)', () => {
  const BOARD_Y_LANDSCAPE = 103.7959 // boardTopForBottomAnchor(650, 480) の実値

  it('L79-09: 横長シングル実値 — board (280, 103.7959)、view 800×650、env 1024×1024 で scale 0.78125、x=−277、y≈−176.7959', () => {
    const p = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    })
    expect(p.scale).toBe(0.78125)
    expect(p.x).toBe(-277)
    expect(p.y).toBeCloseTo(-176.7959, 4)
  })

  it('L79-10: オフセット分離 — cover のみの幾何との差が x で +3、y で +2', () => {
    const p = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    })
    const coverScale = Math.max(VIEW_W / 1024, VIEW_H / 1024)
    const coverX = VIEW_W / 2 - (1024 * coverScale) / 2 - 280
    const coverY = VIEW_H / 2 - (1024 * coverScale) / 2 - BOARD_Y_LANDSCAPE
    expect(p.x - coverX).toBe(REFRACTION_OFFSET_X_PX)
    expect(p.x - coverX).toBe(3)
    expect(p.y - coverY).toBeCloseTo(REFRACTION_OFFSET_Y_PX, 10)
    expect(p.y - coverY).toBeCloseTo(2, 10)
  })

  it('L79-11 (DT-5 行1): 幅比 > 高さ比では scale は幅比 — env 900×1600 で scale ≈0.88889、x=−277、y≈−487.9070', () => {
    const p = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 900,
      envHeight: 1600,
    })
    expect(p.scale).toBeCloseTo(800 / 900, 10)
    expect(p.scale).toBeCloseTo(0.88889, 4)
    expect(p.x).toBeCloseTo(-277, 6)
    expect(p.y).toBeCloseTo(-487.907, 3)
  })

  it('L79-12 (DT-5 行2): 幅比 < 高さ比では scale は高さ比 — env 1600×900 で scale ≈0.72222、x≈−454.7778、y≈−101.7959', () => {
    const p = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1600,
      envHeight: 900,
    })
    expect(p.scale).toBeCloseTo(650 / 900, 10)
    expect(p.scale).toBeCloseTo(0.72222, 4)
    expect(p.x).toBeCloseTo(-454.7778, 3)
    expect(p.y).toBeCloseTo(-101.7959, 4)
  })

  it('L79-13 (DT-5 行3): 幅比 = 高さ比では scale = 1 — env 800×650 で x=−boardViewX+3、y=−boardViewY+2', () => {
    const p = refractionSpritePlacement({
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 800,
      envHeight: 650,
    })
    expect(p.scale).toBe(1)
    expect(p.x).toBe(-280 + 3)
    expect(p.y).toBeCloseTo(-BOARD_Y_LANDSCAPE + 2, 10)
  })

  it('L79-14: portrait 実値 — view 420×740、board (64, 193.7959)、env 1024×1024 で scale 0.72265625、x=−221、y≈−191.7959', () => {
    const p = refractionSpritePlacement({
      boardViewX: 64,
      boardViewY: 193.7959,
      viewW: PORTRAIT_VIEW_W,
      viewH: PORTRAIT_VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    })
    expect(p.scale).toBe(0.72265625)
    expect(p.x).toBe(-221)
    expect(p.y).toBeCloseTo(-191.7959, 4)
  })

  it('L79-15: 対戦の原点分離 — p1 (x=72) と p2 (x=436) の配置 x の差は −364、y は一致する', () => {
    const layout = battleLayout(BOARD_W, BOARD_H)
    expect(layout.p1BoardX).toBe(72)
    expect(layout.p2BoardX).toBe(436)
    const base = {
      boardViewY: layout.boardY,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    }
    const p1 = refractionSpritePlacement({
      ...base,
      boardViewX: layout.p1BoardX,
    })
    const p2 = refractionSpritePlacement({
      ...base,
      boardViewX: layout.p2BoardX,
    })
    expect(p2.x - p1.x).toBe(-364)
    expect(p2.y).toBe(p1.y)
  })

  it('L79-16: 原点感度 — boardViewX +10 で x が −10、boardViewY +10 で y が −10', () => {
    const base = {
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    }
    const p0 = refractionSpritePlacement(base)
    const px = refractionSpritePlacement({ ...base, boardViewX: 290 })
    const py = refractionSpritePlacement({
      ...base,
      boardViewY: BOARD_Y_LANDSCAPE + 10,
    })
    expect(px.x - p0.x).toBe(-10)
    expect(px.y).toBe(p0.y)
    expect(py.y - p0.y).toBeCloseTo(-10, 10)
    expect(py.x).toBe(p0.x)
  })

  it('L79-17: ステージ背景との整合 invariant — placement + 原点 − オフセットがビュー中心基準の cover 左上に一致する', () => {
    const args = {
      boardViewX: 280,
      boardViewY: BOARD_Y_LANDSCAPE,
      viewW: VIEW_W,
      viewH: VIEW_H,
      envWidth: 1024,
      envHeight: 1024,
    }
    const p = refractionSpritePlacement(args)
    expect(p.x + args.boardViewX - REFRACTION_OFFSET_X_PX).toBeCloseTo(
      args.viewW / 2 - (args.envWidth * p.scale) / 2,
      10
    )
    expect(p.y + args.boardViewY - REFRACTION_OFFSET_Y_PX).toBeCloseTo(
      args.viewH / 2 - (args.envHeight * p.scale) / 2,
      10
    )
  })
})

/**
 * スコア表示の幾何 (Issue #83、DESIGN.md §3 の Scores 規約に基づく配置)。
 *
 * スコア表示は盤面 (PlayerBoard) の子としてビュー右上に置かれるため、
 * `scoreDisplayAnchor` はビュー絶対位置 (右端 = viewW - 0 = viewW、
 * Issue #317、上端 = 8) を盤面ローカル座標へ変換する。
 * 盤面 240×480 前提の実値を両モードで固定する。
 */
describe('layout: スコア表示アンカー (Issue #83)', () => {
  it('QA83-20: landscape 実値 → ローカル (520, -95.796)、絶対右端 800・上端 8', () => {
    const layout = singleLayout('landscape', BOARD_W, BOARD_H)
    expect(layout.viewW).toBe(800)
    expect(layout.boardX).toBe(280)
    expect(layout.boardY).toBeCloseTo(103.796, 3)

    const pos = scoreDisplayAnchor(layout.viewW, layout.boardX, layout.boardY)
    expect(pos.x).toBe(520)
    expect(pos.y).toBeCloseTo(-95.796, 3)
    // 盤面ローカル → ビュー絶対に戻すと右端 800 (= 800 - 0)、上端 8。
    expect(layout.boardX + pos.x).toBe(800)
    expect(layout.boardX + pos.x).toBe(layout.viewW - SCORE_RIGHT_CLEARANCE_PX)
    expect(layout.boardY + pos.y).toBeCloseTo(SCORE_TOP_PX, 10)
  })

  it('QA83-21: portrait 実値 → ローカル (356, -185.796)、絶対右端 420・上端 8', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    expect(layout.viewW).toBe(420)
    expect(layout.boardX).toBe(64)
    expect(layout.boardY).toBeCloseTo(193.796, 3)

    const pos = scoreDisplayAnchor(layout.viewW, layout.boardX, layout.boardY)
    expect(pos.x).toBe(356)
    expect(pos.y).toBeCloseTo(-185.796, 3)
    expect(layout.boardX + pos.x).toBe(420)
    expect(layout.boardX + pos.x).toBe(layout.viewW - SCORE_RIGHT_CLEARANCE_PX)
    expect(layout.boardY + pos.y).toBeCloseTo(SCORE_TOP_PX, 10)
  })

  it('QA83-22: 定数 SCORE_TOP_PX=8 / SCORE_RIGHT_CLEARANCE_PX=0 (Issue #317 で 48 → 0)', () => {
    expect(SCORE_TOP_PX).toBe(8)
    expect(SCORE_RIGHT_CLEARANCE_PX).toBe(0)
    // 旧値 48 の経緯: 元は右上のミュートボタンの占有帯 (本体 32px +
    // 右端マージン 8px = 40px) からさらに 8px 空けた位置として決め、
    // Issue #134 でミュートボタン撤去後も据え置かれていた。Issue #317 で
    // クリアランスを 0 にし、スロット右端をビュー右端へ一致させる。
    // 新しい導出: スコア行のフィラメント芯右端のビュー右端からの距離は
    // クリアランス + ユニット内パッド (NIXIE_PAD_X_PX) = 0 + 8 = 8px で、
    // アプリ標準の端マージン 8px に一致する。
    expect(SCORE_RIGHT_CLEARANCE_PX + NIXIE_PAD_X_PX).toBe(8)
  })

  it('QA83-23: boardViewX +10 で x が -10、boardViewY +10 で y が -10 ずれる', () => {
    const base = scoreDisplayAnchor(800, 280, 100)
    expect(scoreDisplayAnchor(800, 290, 100).x).toBe(base.x - 10)
    expect(scoreDisplayAnchor(800, 280, 110).y).toBe(base.y - 10)
    // ずらしていない軸は不変。
    expect(scoreDisplayAnchor(800, 290, 100).y).toBe(base.y)
    expect(scoreDisplayAnchor(800, 280, 110).x).toBe(base.x)
  })

  it('QA83-24: viewW=48 / 0 の退化入力でも例外なく現行の線形挙動を返す', () => {
    // viewW=48 でもクランプ無く式どおり (x = viewW - boardViewX、
    // クリアランス 0 のため viewW そのまま)。
    expect(scoreDisplayAnchor(48, 0, 0)).toEqual({ x: 48, y: 8 })
    expect(scoreDisplayAnchor(48, 30, 10)).toEqual({ x: 18, y: -2 })
    // viewW=0: クランプ等は無く、式どおりの値になる (現行挙動の固定)。
    expect(scoreDisplayAnchor(0, 0, 0)).toEqual({ x: 0, y: 8 })
  })

  it('QA83-25: layoutScoreDisplay 相当の再計算は冪等 (同一引数で同位置)', () => {
    const a = scoreDisplayAnchor(800, 280, 103.796)
    const b = scoreDisplayAnchor(800, 280, 103.796)
    expect(b).toEqual(a)
  })

  it('N317-L-01: スコア行のフィラメント芯右端は landscape でビュー右端 − 8px、portrait では上限 0.85 が効いて − 6.8px (Issue #317 受入条件 + 追加指示)', () => {
    // 純粋幾何の合成: ユニット左端 (ビュー座標) = boardX + anchor.x −
    // unit.width × eff、スコア行の芯右端 (ユニット内) = (unit.width −
    // unit.padX) × eff (N266-NXD-01 がユニット内で実測 pin 済み)。
    // 合成すると芯右端 = viewW − SCORE_RIGHT_CLEARANCE_PX − padX × eff。
    // 実効スケール eff は帯フィットとモード別上限の小さい方:
    // landscape は帯フィット等倍 (上限 1)、portrait は帯が広くても
    // 上限 0.85 (Issue #317 追加指示、スポーン空域との非重なり)。
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, BOARD_W, BOARD_H)
      const unit = nixieUnitLayout(1, 'full')
      const eff = Math.min(
        scoreDisplayFitScale(unit.height, layout.boardY - SCORE_TOP_PX),
        singleNixieScaleMaxForMode(mode)
      )
      expect(eff).toBe(mode === 'portrait' ? 0.85 : 1)
      const anchor = scoreDisplayAnchor(
        layout.viewW,
        layout.boardX,
        layout.boardY
      )
      const unitLeftView = layout.boardX + anchor.x - unit.width * eff
      const scoreCoreRightView = unitLeftView + (unit.width - unit.padX) * eff
      // 芯右端のビュー右端からの距離 = padX × eff (landscape 8 /
      // portrait 6.8)。上限適用時は「8px」ではなくスケール倍になる。
      expect(layout.viewW - scoreCoreRightView).toBeCloseTo(8 * eff, 10)
      expect(layout.viewW - scoreCoreRightView).toBeCloseTo(
        mode === 'portrait' ? 6.8 : 8,
        10
      )
      // 副次 pin: 他行は従来の相対オフセットのまま (Issue #266)。
      // 時間行は中心揃え shift(40, 22) = 2.75px ぶん内側、残ターゲット
      // 行は shift(40, 18) ぶん内側で、どちらも eff 倍される
      // (portrait: 時間行 9.1375px / 補助行 約 9.657px)。
      const timeShift = nixieFilamentCoreCentreAlignmentShiftPx(40, 22)
      expect(timeShift).toBeCloseTo(2.75, 10)
      expect(layout.viewW - (scoreCoreRightView - timeShift * eff)).toBeCloseTo(
        (8 + 2.75) * eff,
        10
      )
      expect((8 + 2.75) * eff).toBeCloseTo(
        mode === 'portrait' ? 9.1375 : 10.75,
        10
      )
      const auxShift = nixieFilamentCoreCentreAlignmentShiftPx(40, 18)
      expect(layout.viewW - (scoreCoreRightView - auxShift * eff)).toBeCloseTo(
        (8 + auxShift) * eff,
        10
      )
      expect((8 + auxShift) * eff).toBeCloseTo(
        mode === 'portrait' ? 9.657 : 11.36,
        2
      )
    }
  })

  it('N317-L-02: バトルは新幾何の絶対値 (Issue #317 追加指示で対象化)、対象外はリザルトのみでその絶対値は不変', () => {
    // バトル部分 (旧「対象外」扱いから今回の kako 指示で対象化):
    // battleNixieLayout の新幾何を絶対値で pin する — P2 スコア
    // ユニットの右端 = ビュー右端 800 ちょうど、P1 スコアの左端 =
    // 間隔帯左端 312。
    const nixie = battleNixieLayout(BOARD_W, BOARD_H)
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBeCloseTo(800, 10)
    expect(nixie.p1Score.x).toBeCloseTo(312, 10)
    // リザルト部分は不変のまま残す: リザルト情報ブロック (シングル)
    // の右端 = ビュー中心相対 +160 (ブロック幅 320 の中央寄せ)。
    const blocks = resultInfoLayout(resultLayout('landscape'), 1)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2).toBe(160)
  })
})

/**
 * 対戦のニキシー管表示の幾何 (Issue #109、Issue #317 追加指示で配置を
 * 組み替え)。
 *
 * 旧配置 (各プレイヤー表示は自盤面の右端に右寄せ、経過時間はビュー
 * 中央) は盤面のスポーン空域と重なったため廃止した。新配置: 経過時間
 * は 2 盤面の間隔帯 (312..436) の上端・帯中央、P1 スコアは間隔帯に
 * 時間の下へ積み、P2 スコアは右帯 (676..800) に置く。時間と P1 スコア
 * は x では重なる帯に居て y で分離する。盤面・Next パネル・P1/P2
 * ラベル・左上の戻るボタンとの関係を固定する。盤面 240×480 前提。
 */
describe('layout: 対戦ニキシー管表示 (Issue #109)', () => {
  const battle = battleLayout(BOARD_W, BOARD_H)
  const nixie = battleNixieLayout(BOARD_W, BOARD_H)

  it('NX109-L-01: 時間は間隔帯の上端、P1 スコアは間隔帯左端に時間の下、P2 スコアは右端がビュー右端 (Issue #317 新配置)', () => {
    expect(nixie.time.y).toBe(SCORE_TOP_PX)
    expect(nixie.time.x).toBeCloseTo(312.3947, 4)
    // P1 スコア: 左端 = 間隔帯左端 = P1 盤面右端 (312)、y は時間の
    // 下への積み重ね (8 + 時間ユニット高 20.8 + 間隔 6 = 34.8)。
    expect(nixie.p1Score.x).toBeCloseTo(battle.p1BoardX + BOARD_W, 10)
    expect(nixie.p1Score.x).toBeCloseTo(312, 10)
    expect(nixie.p1Score.y).toBeCloseTo(34.8, 10)
    // P2 スコア: 右端 = ビュー右端 800 ちょうど、y は P1 と同値。
    expect(nixie.p2Score.x).toBeCloseTo(680.96, 10)
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBeCloseTo(VIEW_W, 10)
    expect(nixie.p2Score.y).toBeCloseTo(34.8, 10)
  })

  it('NX109-L-02: 経過時間は最長文字列のインク中心が間隔帯の帯中央 (374) に来るよう置かれ、P1 とは y で分離し、P2 とは x で分離する', () => {
    // 配置は箱中心ではなくインク中心基準 (Issue #317 レビューで
    // 付け直し): インク左端 = time.x + パディング 8s、インク幅は
    // 最長文字列 '10:00.000' を小グリフ高 22s で測った実幅。
    const s = BATTLE_NIXIE_TIME_SCALE
    const inkLeft = nixie.time.x + NIXIE_PAD_X_PX * s
    const inkCenter =
      inkLeft +
      nixieRowTextWidthPx('10:00.000', NIXIE_SMALL_GLYPH_HEIGHT_PX * s) / 2
    expect(inkCenter).toBeCloseTo(374, 10)
    // 時間箱と P1 箱は x 範囲が重なる (時間 312.39..415.78 は P1 箱
    // 312..431.04 の内側) ため、非重なりは y で担保される:
    // 時間下端 + 間隔 6 = P1 上端。
    expect(nixie.time.x).toBeGreaterThan(nixie.p1Score.x)
    expect(nixie.time.x + nixie.timeUnitWidth).toBeLessThan(
      nixie.p1Score.x + nixie.scoreUnitWidth
    )
    expect(nixie.p1Score.y - (nixie.time.y + nixie.timeUnitHeight)).toBeCloseTo(
      6,
      10
    )
    // 時間箱と P2 箱は x で分離する。
    expect(nixie.time.x + nixie.timeUnitWidth).toBeLessThan(nixie.p2Score.x)
  })

  it('NX109-L-03: スコア下端はラベル帯上端より下になるが x で分離し、盤面上端 − 2 の内側に収まる。時間下端はラベル帯より上', () => {
    const labelTop = battle.boardY - 28
    // 新配置ではスコア下端 (93.08) はラベル帯上端 (75.796) より下に
    // なる (旧 bound は前提廃止)。代わりにラベル帯とは x で分離する:
    // ラベルは盤面左端から +26 の帯、スコア箱は P1 312.. / P2 680.96..。
    expect(nixie.p1Score.y + nixie.scoreUnitHeight).toBeCloseTo(93.08, 10)
    expect(nixie.p1Score.y + nixie.scoreUnitHeight).toBeGreaterThan(labelTop)
    expect(nixie.p1Score.x).toBeGreaterThan(battle.p1BoardX + 26)
    expect(nixie.p2Score.x).toBeGreaterThan(battle.p2BoardX + 26)
    // スコア下端は盤面上端 − 2 以下に収まる。
    expect(nixie.p1Score.y + nixie.scoreUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
    expect(nixie.p2Score.y + nixie.scoreUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
    // 時間下端 (28.8) はラベル帯より上 (不変部分)。
    expect(nixie.time.y + nixie.timeUnitHeight).toBeLessThan(labelTop)
  })

  it('NX109-L-04: P2 表示の右端はビュー右端 800 ちょうど (Issue #317 で右帯へ移設)', () => {
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBeCloseTo(VIEW_W, 10)
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBe(800)
  })

  it('NX109-L-05: シングルの表示器は実効スケール (帯フィット × モード別上限) 後、両モードで盤面上端より上に収まる', () => {
    // GameScene 側の幾何と同じ形: 右上アンカー (scoreDisplayAnchor) に
    // 実効スケール後のユニット高さを足しても、盤面上端 (= Next
    // パネル上端) に届かない。実効スケールは帯フィットとモード別
    // 上限 (portrait 0.85 / landscape 1、Issue #317 追加指示) の
    // 小さい方で、portrait のユニット下端はビュー座標で 87.9 になる。
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, BOARD_W, BOARD_H)
      const pos = scoreDisplayAnchor(layout.viewW, layout.boardX, layout.boardY)
      const band = layout.boardY - SCORE_TOP_PX
      const scale = Math.min(
        scoreDisplayFitScale(nixieHeightOfSingle(), band),
        singleNixieScaleMaxForMode(mode)
      )
      const unitBottomAbs =
        layout.boardY + pos.y + nixieHeightOfSingle() * scale
      expect(unitBottomAbs).toBeLessThanOrEqual(layout.boardY + 1e-9)
      expect(scale).toBe(mode === 'portrait' ? 0.85 : 1)
      expect(unitBottomAbs).toBeCloseTo(
        mode === 'portrait' ? 87.9 : SCORE_TOP_PX + nixieHeightOfSingle(),
        10
      )
      expect(unitBottomAbs).toBeLessThan(layout.boardY)
    }
  })

  it('NX109-L-06: 帯が自然高さ以上なら 1 (ちょうど等しい場合も 1)', () => {
    const h = nixieHeightOfSingle()
    expect(scoreDisplayFitScale(h, h)).toBe(1)
    expect(scoreDisplayFitScale(h, h * 2)).toBe(1)
    expect(scoreDisplayFitScale(100, 250)).toBe(1)
  })

  it('NX109-L-07: 帯が自然高さの半分なら 0.5', () => {
    const h = nixieHeightOfSingle()
    expect(scoreDisplayFitScale(h, h / 2)).toBeCloseTo(0.5, 10)
    expect(scoreDisplayFitScale(100, 50)).toBe(0.5)
  })

  it('NX109-L-08: landscape の実定数でも帯が自然高さ (94、Issue #241 / #42) を超え、フィットは 1.0 になる', () => {
    const layout = singleLayout('landscape', BOARD_W, BOARD_H)
    const band = layout.boardY - SCORE_TOP_PX
    const h = nixieHeightOfSingle()
    // Issue #241 で台座が無くなり自然高さは 71 まで下がり、
    // Issue #42 の補助行で 94 になったが、landscape の帯 (≈95.8)
    // でも等倍で収まる (旧値 ≈0.929 は台座込み高さ 103.07 前提のもの)。
    expect(h).toBeCloseTo(94, 10)
    expect(band).toBeGreaterThan(h)
    expect(scoreDisplayFitScale(h, band)).toBe(1)
    // portrait の実定数でも帯が自然高さを超え、ちょうど 1。
    const portrait = singleLayout('portrait', BOARD_W, BOARD_H)
    expect(portrait.boardY - SCORE_TOP_PX).toBeGreaterThan(h)
    expect(scoreDisplayFitScale(h, portrait.boardY - SCORE_TOP_PX)).toBe(1)
  })

  it('NX109-L-09: 退化した帯 (0 / 負) では床の 0 を返す', () => {
    const h = nixieHeightOfSingle()
    expect(scoreDisplayFitScale(h, 0)).toBe(0)
    expect(scoreDisplayFitScale(h, -10)).toBe(0)
  })
})

/** シングル表示器 (scale 1, full) の高さ (scoreDisplay の純粋関数)。 */
function nixieHeightOfSingle(): number {
  return nixieUnitLayout(1, 'full').height
}

/**
 * タイトル／設定画面の縦持ち対応 (Issue #85 追加スコープ) のレイアウト固定。
 * titleLayout / optionsLayout の実値を固定するテストはここが初出。
 * title は Issue #112 で再構成した (ロゴ画像を左上、メイン段
 * メニュー画像を右下、選択段は従来値の据え置き。メイン段は
 * Issue #187 で 4 行になり、開始位置が 1 行分上へ移動した)。
 * options は #85 で新設した画面として新規に定めた値である。
 * その実態に合う形で、両モードの実値をここで固定する。
 */
describe('layout: titleLayout / optionsLayout の実値固定 (Issue #85)', () => {
  it('TC-85-L-10: titleLayout(800, 650) は Issue #112 構図の実値 (ロゴ左上 / メニュー右下) で固定される', () => {
    expect(titleLayout(800, 650)).toEqual({
      mode: 'landscape',
      viewW: 800,
      viewH: 650,
      logoX: -380,
      logoY: -305,
      logoWidth: 600,
      logoHeight: 600 * TITLE_LOGO_GLYPH_ASPECT,
      menuRightX: 392,
      menuStartY: 87,
      menuLineHeight: 60,
      menuImageHeight: 88,
      menuHitWidth: 320,
      setupRightX: 392,
      setupStartY: 127,
      setupLineHeight: 60,
      setupStartGapPx: 20,
    })
    // Issue #228: 選択段の行間はメイン段の行間と同一 (関係の固定)。
    const layout = titleLayout(800, 650)
    expect(layout.setupLineHeight).toBe(layout.menuLineHeight)
  })

  it('TC-85-L-11: titleLayout(420, 740) の全フィールドが 420×740 縦フレーム構図の実値と一致する', () => {
    expect(titleLayout(420, 740)).toEqual({
      mode: 'portrait',
      viewW: 420,
      viewH: 740,
      logoX: -190,
      logoY: -350,
      logoWidth: 380,
      logoHeight: 380 * TITLE_LOGO_GLYPH_ASPECT,
      menuRightX: 202,
      menuStartY: 125,
      menuLineHeight: 62,
      menuImageHeight: 84,
      menuHitWidth: 320,
      setupRightX: 202,
      setupStartY: 167,
      setupLineHeight: 62,
      setupStartGapPx: 20,
    })
    const layout = titleLayout(420, 740)
    expect(layout.setupLineHeight).toBe(layout.menuLineHeight)
  })

  it('TC-45-L-01: titleBestReadoutPosition は landscape (800×650)、セーブなしで絶対値に固定される (導出ピン、Issue #307)', () => {
    // 手計算による導出 (実装と同じ式をなぞる循環ピンではなく、
    // レイアウト定数からの絶対値)。Issue #307 で BEST 読み出しは
    // ロゴ下から右下メニュースタック先頭行のすぐ上へ移った:
    //   menuRightX = 800/2 − 8 (TITLE_MENU_RIGHT_MARGIN_PX) = 392
    //   最終行 (設定) の中心 = 650/2 − 28 (下マージン)
    //     − 60/2 (行ピッチ半分) = 267
    //   menuStartY (先頭行「シングル」の中心) = 267 − 3 × 60 = 87
    //   セーブなしでは先頭行は「シングル」なので、読み出しの中心は
    //   その 1 ピッチ上: centerY = 87 − 60 = 27
    //   rightX はメニューの右端そのもの = 392
    const layout = titleLayout(800, 650)
    expect(layout.menuStartY).toBe(87)
    expect(layout.menuLineHeight).toBe(60)
    expect(layout.menuRightX).toBe(392)
    expect(titleBestReadoutPosition(layout, false)).toEqual({
      rightX: 392,
      centerY: 27,
    })
  })

  it('TC-45-L-03: titleBestReadoutPosition は landscape (800×650)、セーブありでは先頭行が「つづきから」になる分だけさらに 1 ピッチ上になる (導出ピン、Issue #307)', () => {
    // 手計算による導出 (TC-45-L-01 と同じ定数から):
    //   セーブがあるとき先頭行は「つづきから」で、その中心は
    //   「シングル」の 1 ピッチ上 = 87 − 60 = 27
    //   読み出しの中心はそのさらに 1 ピッチ上: centerY = 27 − 60 = −33
    //   rightX は不変 = 392
    const layout = titleLayout(800, 650)
    expect(titleBestReadoutPosition(layout, true)).toEqual({
      rightX: 392,
      centerY: -33,
    })
  })

  it('TC-45-L-02: titleBestReadoutPosition は portrait (420×740)、セーブなしで絶対値に固定される (導出ピン、Issue #307)', () => {
    // 手計算による導出:
    //   menuRightX = 420/2 − 8 = 202
    //   最終行 (設定) の中心 = 740/2 − 28 − 62/2 = 311
    //   menuStartY = 311 − 3 × 62 = 125
    //   セーブなし: centerY = 125 − 62 = 63、rightX = 202
    const layout = titleLayout(420, 740)
    expect(layout.menuStartY).toBe(125)
    expect(layout.menuLineHeight).toBe(62)
    expect(layout.menuRightX).toBe(202)
    expect(titleBestReadoutPosition(layout, false)).toEqual({
      rightX: 202,
      centerY: 63,
    })
  })

  it('TC-45-L-04: titleBestReadoutPosition は portrait (420×740)、セーブありではさらに 1 ピッチ上になる (導出ピン、Issue #307)', () => {
    // 手計算による導出 (TC-45-L-02 と同じ定数から):
    //   先頭行「つづきから」の中心 = 125 − 62 = 63
    //   読み出しの中心 = 63 − 62 = 1、rightX は不変 = 202
    const layout = titleLayout(420, 740)
    expect(titleBestReadoutPosition(layout, true)).toEqual({
      rightX: 202,
      centerY: 1,
    })
  })

  it('TC-85-L-12: portrait では全要素がフレーム (半高 370) 内に収まる', () => {
    const layout = titleLayout(420, 740)
    const halfH = layout.viewH / 2
    // 最後尾メニュー (4 項目目) の中心と、その hitArea 下端。
    const lastCenterY = layout.menuStartY + 3 * layout.menuLineHeight
    expect(lastCenterY).toBe(311)
    expect(lastCenterY + layout.menuLineHeight / 2).toBe(342)
    expect(lastCenterY + layout.menuLineHeight / 2).toBeLessThanOrEqual(halfH)
    // ロゴの上端・左端もフレーム内。
    expect(layout.logoY).toBe(-350)
    expect(layout.logoY).toBeGreaterThanOrEqual(-halfH)
    expect(layout.logoX).toBeGreaterThanOrEqual(-layout.viewW / 2)
    expect(layout.logoX + layout.logoWidth).toBeLessThanOrEqual(
      layout.viewW / 2
    )
    // 全メニュー項目の中心がフレーム内にある。
    for (let i = 0; i < 4; i++) {
      const cy = layout.menuStartY + i * layout.menuLineHeight
      expect(Math.abs(cy)).toBeLessThanOrEqual(halfH)
    }
  })

  it('TC-187-L-01: メイン段 4 行と「つづきから」行のタップ判定 (中心 ± 行高/2) が両向きともビュー高内に収まり、選択段は Issue #228 の下端アンカー値 (127/167、行間 = メイン段行間) (Issue #187)', () => {
    // メイン段は 4 行 (シングル / バトル / 問題 / 設定) に増えたが、
    // 下端アンカーのため最終行の位置は不変で、増えた分は上方向へ
    // 伸びる。先頭の 1 行上に出る「つづきから」まで含めて全行の
    // タップ判定がビュー内に収まることをここで守る。
    const cases = [
      { viewW: 800, viewH: 650, centers: [87, 147, 207, 267], cont: 27 },
      { viewW: 420, viewH: 740, centers: [125, 187, 249, 311], cont: 63 },
    ] as const
    for (const { viewW, viewH, centers, cont } of cases) {
      const layout = titleLayout(viewW, viewH)
      const halfH = viewH / 2
      const actual = Array.from(
        { length: 4 },
        (_, i) => layout.menuStartY + i * layout.menuLineHeight
      )
      expect(actual).toEqual([...centers])
      for (const cy of [...actual, cont]) {
        expect(cy - layout.menuLineHeight / 2).toBeGreaterThanOrEqual(-halfH)
        expect(cy + layout.menuLineHeight / 2).toBeLessThanOrEqual(halfH)
      }
      expect(layout.menuStartY - layout.menuLineHeight).toBe(cont)
    }
    // 選択段の先頭位置は Issue #224 の下端アンカー + Issue #228 の
    // 行間統一で決まる値 (127/167)。
    expect(titleLayout(800, 650).setupStartY).toBe(127)
    expect(titleLayout(420, 740).setupStartY).toBe(167)
    // 選択段のタップ判定帯は行ピッチでタイル状に並ぶ (重なり・隙間なし)。
    for (const l of [titleLayout(800, 650), titleLayout(420, 740)]) {
      const rows = [0, 1, 2].map(i => setupRowCenterY(l, i))
      expect(rows[1] - rows[0]).toBe(l.setupLineHeight)
      expect(rows[2] - rows[1]).toBe(l.setupLineHeight + SETUP_START_GAP_PX)
    }
  })

  it('TC-85-L-13: ロゴ寸法は両寸法とも logoWidth × TITLE_LOGO_GLYPH_ASPECT の導出式を満たす (Issue #194 でグリフ部の比へ)', () => {
    for (const [viewW, viewH] of [
      [800, 650],
      [420, 740],
    ] as const) {
      const layout = titleLayout(viewW, viewH)
      expect(layout.logoHeight).toBe(layout.logoWidth * TITLE_LOGO_GLYPH_ASPECT)
      expect(layout.logoHeight).toBeGreaterThan(0)
      expect(layout.logoWidth).toBeLessThanOrEqual(
        viewW - 40 // 左右マージン 20 × 2
      )
    }
  })

  it('TC-85-L-14: optionsLayout(800, 650) の全フィールドが新規に定めた 800×650 構図の実値と一致する', () => {
    expect(optionsLayout(800, 650)).toEqual({
      mode: 'landscape',
      viewW: 800,
      viewH: 650,
      headingY: -110,
      soundRowY: 207,
      languageRowY: 267,
      backRowY: -294,
      rowHeight: 60,
      backRowHeight: BACK_BUTTON_ROW_HEIGHT_PX,
      rowsRightX: 392,
      backX: -392,
    })
    // もどる行の中心は BackButton 例外の行高 (46) の半分で決まる
    // (TitleScene のもどる行と同じ関係、Issue #228 レビュー修正)。
    expect(optionsLayout(800, 650).backRowY).toBe(
      -650 / 2 + 8 + BACK_BUTTON_ROW_HEIGHT_PX / 2
    )
    // Issue #228: 設定行のピッチはタイトルメインメニューの行間と同一。
    expect(optionsLayout(800, 650).rowHeight).toBe(
      titleLayout(800, 650).menuLineHeight
    )
  })

  it('TC-85-L-15: optionsLayout(420, 740) の全フィールドが縦フレーム構図の実値と一致する', () => {
    expect(optionsLayout(420, 740)).toEqual({
      mode: 'portrait',
      viewW: 420,
      viewH: 740,
      headingY: -216,
      soundRowY: 249,
      languageRowY: 311,
      backRowY: -339,
      rowHeight: 62,
      backRowHeight: BACK_BUTTON_ROW_HEIGHT_PX,
      rowsRightX: 202,
      backX: -202,
    })
    expect(optionsLayout(420, 740).backRowY).toBe(
      -740 / 2 + 8 + BACK_BUTTON_ROW_HEIGHT_PX / 2
    )
    expect(optionsLayout(420, 740).rowHeight).toBe(
      titleLayout(420, 740).menuLineHeight
    )
  })

  it('TC-85-L-16: options portrait の設定 2 行は Issue #228 でピッチ = 判定高さとなり隙間なくタイル状に並び (死域なし)、もどる行は左上で分離し、rowHeight はモード別 60/62', () => {
    const portrait = optionsLayout(420, 740)
    const soundTop = portrait.soundRowY - portrait.rowHeight / 2
    const soundBottom = portrait.soundRowY + portrait.rowHeight / 2
    const languageTop = portrait.languageRowY - portrait.rowHeight / 2
    const languageBottom = portrait.languageRowY + portrait.rowHeight / 2
    // もどる行の帯は設定行の rowHeight ではなく BackButton 例外の
    // backRowHeight (46) で張る (Issue #228 レビュー修正)。
    const backTop = portrait.backRowY - portrait.backRowHeight / 2
    const backBottom = portrait.backRowY + portrait.backRowHeight / 2
    expect([soundTop, soundBottom]).toEqual([218, 280])
    expect([languageTop, languageBottom]).toEqual([280, 342])
    expect([backTop, backBottom]).toEqual([-362, -316])
    // ピッチ = 判定高さのため、2 行の帯は辺を共有してタイル状に並ぶ。
    expect(languageTop - soundBottom).toBe(0)
    expect(portrait.languageRowY - portrait.soundRowY).toBe(portrait.rowHeight)
    // もどる行は Issue #224 で左上の独立要素となり、設定行とは隣接しない。
    expect(backBottom).toBeLessThan(soundTop)
    expect(portrait.rowHeight).toBe(62)
    expect(optionsLayout(800, 650).rowHeight).toBe(60)
  })

  it('TC-85-L-17: titleLayout / optionsLayout は決定的で、戻りオブジェクトの破壊が次回結果に影響しない', () => {
    const t1 = titleLayout(420, 740)
    expect(titleLayout(420, 740)).toEqual(t1)
    const o1 = optionsLayout(420, 740)
    expect(optionsLayout(420, 740)).toEqual(o1)
    // 戻り値を破壊しても次の呼び出しは元の実値を返す (共有オブジェクトでない)。
    t1.menuStartY = 9999
    o1.soundRowY = 9999
    expect(titleLayout(420, 740).menuStartY).toBe(125)
    expect(optionsLayout(420, 740).soundRowY).toBe(249)
  })

  it('TC-99-L-01: 構図は寸法のアスペクトで決まる (正方形は landscape、縦長は portrait) (Issue #99)', () => {
    expect(titleLayout(500, 500).mode).toBe('landscape')
    expect(titleLayout(500, 501).mode).toBe('portrait')
    expect(optionsLayout(500, 500).mode).toBe('landscape')
    expect(optionsLayout(500, 501).mode).toBe('portrait')
  })

  it('TC-99-L-02: 非標準寸法では各アンカーが viewH に追従し、標準寸法の相対間隔を保つ (Issue #99 / #224)', () => {
    // landscape 構図で高さだけ 650 → 700 に広げると、ロゴは
    // 上端からの距離 (20) を保って 25px 下がり、メニューは下端
    // アンカーのため同じく 25px 下がる (Issue #112 構図)。
    const title = titleLayout(800, 700)
    expect(title.logoY).toBe(-330)
    expect(title.logoX).toBe(-380)
    expect(title.logoWidth).toBe(600)
    expect(title.menuStartY).toBe(112)
    // 選択段は Issue #224 で下端アンカー: 高さ +50 で先頭も +25 下がる。
    expect(title.setupStartY).toBe(152)
    expect(title.setupLineHeight).toBe(60)
    // 設定は見出しだけ上端アンカー (215)、設定行は下端アンカー、
    // もどる行は左上アンカーで追従する (Issue #224)。
    const options = optionsLayout(800, 700)
    expect(options.headingY).toBe(-135)
    expect(options.soundRowY).toBe(232)
    expect(options.languageRowY).toBe(292)
    expect(options.backRowY).toBe(-319)
  })

  it('TC-99-L-03: portrait 非標準寸法 (420×800) では上端・下端アンカーがそのまま伸び、landscape の短い寸法 (800×600) ではずれの符号が逆になる (Issue #99)', () => {
    // portrait 構図で高さだけ 740 → 800 に広げても、ロゴの上端
    // マージン (20) とメニューの下端マージン (28) は保たれる。
    const title = titleLayout(420, 800)
    expect(title.logoY).toBe(-400 + 20)
    expect(title.logoY).toBe(-380)
    expect(title.logoX).toBe(-190)
    expect(title.menuStartY).toBe(155)

    const options = optionsLayout(420, 800)
    expect(options.headingY).toBe(-400 + 154)
    expect(options.headingY).toBe(-246)
    // Issue #224: 設定行は下端アンカー (言語行が最下行)、もどる行は左上アンカー。
    // Issue #228: 設定行の行ピッチ = 判定高さ 62 (portrait) のため半ピッチは 31。
    // もどる行は BackButton 例外 (46) のため半分は 23 (レビュー修正)。
    expect(options.languageRowY).toBe(400 - 28 - 31)
    expect(options.soundRowY).toBe(options.languageRowY - 62)
    expect(options.backRowY).toBe(-400 + 8 + 23)
    expect([options.soundRowY, options.languageRowY, options.backRowY]).toEqual(
      [279, 341, -369]
    )

    // 800×600 (標準 650 より 50px 低い): 上端アンカーは -viewH/2 に
    // 追従するため、標準寸法からのずれは +25 (800×700 の −25 と符号が逆)。
    const shortTitle = titleLayout(800, 600)
    expect(shortTitle.logoY).toBe(-280)
    expect(shortTitle.logoY - titleLayout(800, 650).logoY).toBe(25)
    expect(shortTitle.logoY - titleLayout(800, 650).logoY).toBeGreaterThan(0)
    const shortOptions = optionsLayout(800, 600)
    expect(shortOptions.headingY).toBe(-85)
    expect(shortOptions.headingY - optionsLayout(800, 650).headingY).toBe(25)
  })

  it('TC-99-L-04: options の配置は viewW アンカー (rowsRightX / backX、Issue #224) 以外 viewW に依存せず、title は端アンカーのため viewW で決まるフィールド以外が一致し、viewW / viewH は引数をそのまま返す (Issue #99 / #112)', () => {
    // viewW を除いた浅いコピーを作り、残りの全フィールドを比較する。
    const withoutViewW = <L extends { viewW: number }>(
      layout: L
    ): Omit<L, 'viewW'> => {
      const copy: Partial<L> = { ...layout }
      delete copy.viewW
      return copy as Omit<L, 'viewW'>
    }
    // Issue #224 で options にも viewW アンカーのフィールド
    // (rowsRightX / backX) が増えたため、それらも除いて比較する。
    const withoutViewWAnchors = (layout: ReturnType<typeof optionsLayout>) => {
      const copy: Partial<ReturnType<typeof optionsLayout>> = {
        ...withoutViewW(layout),
      }
      delete copy.rowsRightX
      delete copy.backX
      return copy
    }
    expect(withoutViewWAnchors(optionsLayout(1000, 650))).toEqual(
      withoutViewWAnchors(optionsLayout(800, 650))
    )
    expect(withoutViewWAnchors(optionsLayout(300, 740))).toEqual(
      withoutViewWAnchors(optionsLayout(420, 740))
    )
    // title はロゴ左端・メニュー右端が viewW アンカー (Issue #112)
    // のため、寸法で決まるフィールドは幅で変わるが、行間などの
    // 構図定数は幅に依存しない。
    for (const [a, b] of [
      [titleLayout(1000, 650), titleLayout(800, 650)],
      [titleLayout(300, 740), titleLayout(420, 740)],
    ] as const) {
      expect(a.menuLineHeight).toBe(b.menuLineHeight)
      expect(a.menuImageHeight).toBe(b.menuImageHeight)
      expect(a.menuHitWidth).toBe(b.menuHitWidth)
      expect(a.setupStartY).toBe(b.setupStartY)
      expect(a.setupLineHeight).toBe(b.setupLineHeight)
      expect(a.logoY).toBe(b.logoY)
    }
    expect(titleLayout(1000, 650).logoX).toBe(-480)
    expect(titleLayout(1000, 650).menuRightX).toBe(492)
    expect(titleLayout(300, 740).logoWidth).toBe(260)

    // 非標準寸法でも viewW / viewH は引数のエコーである。
    expect([
      titleLayout(1000, 650).viewW,
      titleLayout(1000, 650).viewH,
    ]).toEqual([1000, 650])
    expect([titleLayout(300, 740).viewW, titleLayout(300, 740).viewH]).toEqual([
      300, 740,
    ])
    expect([
      optionsLayout(1000, 650).viewW,
      optionsLayout(1000, 650).viewH,
    ]).toEqual([1000, 650])
    expect([
      optionsLayout(300, 740).viewW,
      optionsLayout(300, 740).viewH,
    ]).toEqual([300, 740])
  })

  it('TC-99-L-05: 構図定数フィールドは非標準寸法でも同構図の標準値と一致する (Issue #99 / #112)', () => {
    // setupStartY は Issue #224 で下端アンカー (viewH 依存) になったため
    // 構図定数フィールドからは外す。
    const constFields = [
      'menuLineHeight',
      'menuImageHeight',
      'menuHitWidth',
      'setupLineHeight',
      'logoWidth',
    ] as const
    // landscape 構図: 800×700 は 800×650 と構図定数が全て一致する
    // (logo / menu の位置だけが端アンカーでずれる)。
    const land = titleLayout(800, 700)
    const landCanon = titleLayout(800, 650)
    for (const k of constFields) expect(land[k]).toBe(landCanon[k])
    expect([land.menuLineHeight, land.menuImageHeight]).toEqual([60, 88])
    expect([land.setupStartY, land.setupLineHeight]).toEqual([152, 60])
    // portrait 構図: 420×800 は 420×740 と構図定数が全て一致する。
    const port = titleLayout(420, 800)
    const portCanon = titleLayout(420, 740)
    for (const k of constFields) expect(port[k]).toBe(portCanon[k])
    expect([port.menuLineHeight, port.menuImageHeight]).toEqual([62, 84])
    expect([port.setupStartY, port.setupLineHeight]).toEqual([197, 62])
  })

  it('TC-99-L-06: モード一貫性スイープ — 境界前後を含む寸法で title / options / layoutModeForWindow の mode が常に一致する (Issue #99)', () => {
    const cases: [number, number, 'landscape' | 'portrait'][] = [
      [500, 499, 'landscape'],
      [501, 500, 'landscape'],
      [500, 501, 'portrait'],
      [800, 700, 'landscape'],
      [700, 800, 'portrait'],
      [420, 740, 'portrait'],
      [740, 420, 'landscape'],
    ]
    for (const [w, h, expected] of cases) {
      expect(layoutModeForWindow(w, h)).toBe(expected)
      expect(titleLayout(w, h).mode).toBe(expected)
      expect(optionsLayout(w, h).mode).toBe(expected)
      expect(titleLayout(w, h).mode).toBe(optionsLayout(w, h).mode)
    }
  })

  it('TC-99-L-07: 奇数寸法でも丸めは入らない — 800×651 で半端な .5 がそのまま返る (Issue #99)', () => {
    expect(titleLayout(800, 651).logoY).toBe(-305.5)
    expect(titleLayout(800, 651).logoX).toBe(-380)
    expect(titleLayout(800, 651).menuStartY).toBe(87.5)
    expect(optionsLayout(800, 651).headingY).toBe(-110.5)
    expect(optionsLayout(800, 651).soundRowY).toBe(207.5)
    expect(optionsLayout(800, 651).languageRowY).toBe(267.5)
    expect(optionsLayout(800, 651).backRowY).toBe(-294.5)
  })

  it('TC-99-M-01: ゲート合成値の固定 — layoutModeForScene + viewSizeForMode の合成で、縦長ウィンドウでは title / options が {420, 740}、battle は {800, 650}、横長・正方形では全シーン {800, 650}、合成寸法の mode はゲート結果と一致する (Issue #99)', () => {
    // このテストが固定するのは layoutModeForScene → viewSizeForMode の
    // 合成値と、合成寸法を layout 関数へ渡したときの mode 一貫性まで。
    // main.ts の refreshLayout がこの合成を実際に使っているか (配線自体) は
    // このテストでは検証しておらず、コード読みで確認している。
    expect(viewSizeForMode(layoutModeForScene(400, 800, 'title'))).toEqual({
      width: 420,
      height: 740,
    })
    expect(viewSizeForMode(layoutModeForScene(400, 800, 'options'))).toEqual({
      width: 420,
      height: 740,
    })
    // 対戦は portrait 対象外のため、縦長ウィンドウでも横長サイズが渡る。
    expect(viewSizeForMode(layoutModeForScene(400, 800, 'battle'))).toEqual({
      width: 800,
      height: 650,
    })
    for (const [w, h] of [
      [800, 600],
      [500, 500],
    ] as const) {
      for (const scene of [
        'single',
        'title',
        'options',
        'battle',
        'result',
      ] as const) {
        expect(viewSizeForMode(layoutModeForScene(w, h, scene))).toEqual({
          width: 800,
          height: 650,
        })
      }
    }
    // 合成した寸法を titleLayout / optionsLayout へ渡すと、返る mode が
    // ゲート結果 (layoutModeForScene) と一致する。
    for (const [w, h] of [
      [400, 800],
      [800, 600],
      [500, 500],
    ] as const) {
      for (const scene of ['title', 'options'] as const) {
        const mode = layoutModeForScene(w, h, scene)
        const size = viewSizeForMode(mode)
        const layout =
          scene === 'title'
            ? titleLayout(size.width, size.height)
            : optionsLayout(size.width, size.height)
        expect(layout.mode).toBe(mode)
      }
    }
  })
})

describe('layout: titleLayout の左右端マージン (Issue #186 / #193)', () => {
  it('TC-193-L-01: ロゴ左マージンは 20、メニュー右マージンは 8 で、明示的に非対称な別定数として固定する (Issue #193)', () => {
    expect(TITLE_LOGO_MARGIN_PX).toBe(20)
    expect(TITLE_MENU_RIGHT_MARGIN_PX).toBe(8)
    expect(TITLE_MENU_RIGHT_MARGIN_PX).not.toBe(TITLE_LOGO_MARGIN_PX)
  })

  it('TC-193-L-02: titleLayout(800, 650) は左マージン 20px / 右マージン 8px で、menuRightX = 392 (logoX = -380)', () => {
    const layout = titleLayout(800, 650)
    expect(layout.logoX + layout.viewW / 2).toBe(20)
    expect(layout.logoX + layout.viewW / 2).toBe(TITLE_LOGO_MARGIN_PX)
    expect(layout.viewW / 2 - layout.menuRightX).toBe(8)
    expect(layout.viewW / 2 - layout.menuRightX).toBe(
      TITLE_MENU_RIGHT_MARGIN_PX
    )
    expect(layout.menuRightX).toBe(392)
    expect(layout.logoX).toBe(-380)
  })

  it('TC-193-L-03: titleLayout(420, 740) は左マージン 20px / 右マージン 8px で、menuRightX = 202 (logoX = -190)', () => {
    const layout = titleLayout(420, 740)
    expect(layout.logoX + layout.viewW / 2).toBe(20)
    expect(layout.logoX + layout.viewW / 2).toBe(TITLE_LOGO_MARGIN_PX)
    expect(layout.viewW / 2 - layout.menuRightX).toBe(8)
    expect(layout.viewW / 2 - layout.menuRightX).toBe(
      TITLE_MENU_RIGHT_MARGIN_PX
    )
    expect(layout.menuRightX).toBe(202)
    expect(layout.logoX).toBe(-190)
  })

  it('TC-193-L-04: titleLayout(500, 500) の全フィールドが正方形 landscape 構図の実値と一致し、左マージン 20px / 右マージン 8px', () => {
    const layout = titleLayout(500, 500)
    expect(layout).toEqual({
      mode: 'landscape',
      viewW: 500,
      viewH: 500,
      logoX: -230,
      logoY: -230,
      logoWidth: 460,
      logoHeight: 460 * TITLE_LOGO_GLYPH_ASPECT,
      menuRightX: 242,
      menuStartY: 12,
      menuLineHeight: 60,
      menuImageHeight: 88,
      menuHitWidth: 320,
      setupRightX: 242,
      setupStartY: 52,
      setupLineHeight: 60,
      setupStartGapPx: 20,
    })
    expect(layout.logoX + 250).toBe(20)
    expect(250 - layout.menuRightX).toBe(8)
  })

  it('TC-193-L-05: 寸法スイープ — どの寸法でも左マージンは 20px、右マージンは 8px', () => {
    const cases: {
      viewW: number
      viewH: number
      mode: 'landscape' | 'portrait'
      logoX: number
      menuRightX: number
    }[] = [
      {
        viewW: 1000,
        viewH: 650,
        mode: 'landscape',
        logoX: -480,
        menuRightX: 492,
      },
      {
        viewW: 800,
        viewH: 700,
        mode: 'landscape',
        logoX: -380,
        menuRightX: 392,
      },
      {
        viewW: 800,
        viewH: 651,
        mode: 'landscape',
        logoX: -380,
        menuRightX: 392,
      },
      {
        viewW: 800,
        viewH: 600,
        mode: 'landscape',
        logoX: -380,
        menuRightX: 392,
      },
      {
        viewW: 300,
        viewH: 740,
        mode: 'portrait',
        logoX: -130,
        menuRightX: 142,
      },
      {
        viewW: 420,
        viewH: 800,
        mode: 'portrait',
        logoX: -190,
        menuRightX: 202,
      },
      {
        viewW: 500,
        viewH: 501,
        mode: 'portrait',
        logoX: -230,
        menuRightX: 242,
      },
      {
        viewW: 700,
        viewH: 800,
        mode: 'portrait',
        logoX: -330,
        menuRightX: 342,
      },
    ]
    for (const c of cases) {
      const layout = titleLayout(c.viewW, c.viewH)
      expect(layout.mode).toBe(c.mode)
      expect(layout.logoX).toBe(c.logoX)
      expect(layout.menuRightX).toBe(c.menuRightX)
      expect(layout.logoX + c.viewW / 2).toBe(20)
      expect(c.viewW / 2 - layout.menuRightX).toBe(8)
    }
  })

  it('TC-186-L-06: ロゴのフィールドだけを切り出しても従来値のまま (logoX / logoY / logoWidth / logoHeight の非回帰)', () => {
    const cases: {
      viewW: number
      viewH: number
      logoX: number
      logoY: number
      logoWidth: number
    }[] = [
      { viewW: 800, viewH: 650, logoX: -380, logoY: -305, logoWidth: 600 },
      { viewW: 420, viewH: 740, logoX: -190, logoY: -350, logoWidth: 380 },
      { viewW: 500, viewH: 500, logoX: -230, logoY: -230, logoWidth: 460 },
      { viewW: 1000, viewH: 650, logoX: -480, logoY: -305, logoWidth: 600 },
      { viewW: 300, viewH: 740, logoX: -130, logoY: -350, logoWidth: 260 },
    ]
    for (const c of cases) {
      const layout = titleLayout(c.viewW, c.viewH)
      expect(layout.logoX).toBe(c.logoX)
      expect(layout.logoY).toBe(c.logoY)
      expect(layout.logoWidth).toBe(c.logoWidth)
      expect(layout.logoHeight).toBe(c.logoWidth * TITLE_LOGO_GLYPH_ASPECT)
    }
  })

  it('TC-186-L-07: メニュー右端以外の構図フィールドの集中ピン (setupStartY は Issue #224 の下端アンカー値)', () => {
    const land = titleLayout(800, 650)
    expect(land.mode).toBe('landscape')
    expect(land.menuStartY).toBe(87)
    expect(land.menuLineHeight).toBe(60)
    expect(land.menuImageHeight).toBe(88)
    expect(land.menuHitWidth).toBe(320)
    expect(land.setupStartY).toBe(127)
    expect(land.setupLineHeight).toBe(60)

    const port = titleLayout(420, 740)
    expect(port.mode).toBe('portrait')
    expect(port.menuStartY).toBe(125)
    expect(port.menuLineHeight).toBe(62)
    expect(port.menuImageHeight).toBe(84)
    expect(port.menuHitWidth).toBe(320)
    expect(port.setupStartY).toBe(167)
    expect(port.setupLineHeight).toBe(62)
  })

  it('TC-193-L-06: 旧共有マージン定数は layout.ts に無く、src 内のどのファイルからも参照されない (Issue #193)', () => {
    // T112-02 と同じ raw ソーススキャン (import.meta.glob ?raw) を
    // src 全体へ広げた静的ガード。定数名そのものをこのテストファイルに
    // 書くとスキャン対象に自己ヒットするため、名前は分割して組み立てる。
    const removedName = 'TITLE_EDGE' + '_MARGIN_PX'
    const sources = import.meta.glob<string>('../**/*.ts', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
    const paths = Object.keys(sources)
    // スキャンが空振りしていないこと (layout.ts を含み src 全域を覆う)。
    expect(paths.length).toBeGreaterThan(10)
    const layoutPath = paths.find(
      p => p === './layout.ts' || p.endsWith('/scenes/layout.ts')
    )
    expect(layoutPath).toBeDefined()
    expect(sources[layoutPath as string]).not.toContain(removedName)
    for (const p of paths) {
      expect(sources[p], p).not.toContain(removedName)
    }
  })
})

describe('layout: titleLogoSpritePlacement のグリフ矩形不変性 (Issue #194)', () => {
  /**
   * スプライト配置 + 余白インセットから画面上のグリフ矩形を復元する。
   * グリフ矩形 = スプライト原点 + PADDING×scale を左上とし、
   * 幅・高さは配置スケール × グリフ画素寸法 (TITLE_LOGO_GLYPH_WIDTH_PX /
   * TITLE_LOGO_GLYPH_HEIGHT_PX) で導出する。layout.logoWidth 経由にすると
   * 「配置がグリフ寸法を保つ」こと自体を仮定してしまうため、配置から
   * 独立に寸法を組み立てる。
   */
  function glyphRect(viewW: number, viewH: number) {
    const layout = titleLayout(viewW, viewH)
    const placement = titleLogoSpritePlacement(layout)
    return {
      x: placement.x + TITLE_LOGO_PADDING_PX * placement.scale,
      y: placement.y + TITLE_LOGO_PADDING_PX * placement.scale,
      width: placement.scale * TITLE_LOGO_GLYPH_WIDTH_PX,
      height: placement.scale * TITLE_LOGO_GLYPH_HEIGHT_PX,
      scale: placement.scale,
    }
  }

  it('TC-194-L-01: landscape 800×650 のグリフ矩形は変更前 (原点 (−380, −305), 幅 600) のまま', () => {
    const rect = glyphRect(800, 650)
    expect(rect.scale).toBe(600 / TITLE_LOGO_GLYPH_WIDTH_PX)
    expect(rect.x).toBeCloseTo(-380, 10)
    expect(rect.y).toBeCloseTo(-305, 10)
    expect(rect.width).toBe(600)
    expect(rect.height).toBeCloseTo(
      (600 * TITLE_LOGO_GLYPH_HEIGHT_PX) / TITLE_LOGO_GLYPH_WIDTH_PX,
      10
    )
    expect(rect.height).toBeCloseTo(600 * (168 / 2976), 10)
  })

  it('TC-194-L-02: portrait 420×740 のグリフ矩形は変更前 (原点 (−190, −350), 幅 380) のまま', () => {
    const rect = glyphRect(420, 740)
    expect(rect.scale).toBe(380 / TITLE_LOGO_GLYPH_WIDTH_PX)
    expect(rect.x).toBeCloseTo(-190, 10)
    expect(rect.y).toBeCloseTo(-350, 10)
    expect(rect.width).toBe(380)
    expect(rect.height).toBeCloseTo(
      (380 * TITLE_LOGO_GLYPH_HEIGHT_PX) / TITLE_LOGO_GLYPH_WIDTH_PX,
      10
    )
  })

  it('TC-194-L-03: landscape 800×700 のグリフ矩形 y は変更前の −330 のまま', () => {
    const rect = glyphRect(800, 700)
    expect(rect.x).toBeCloseTo(-380, 10)
    expect(rect.y).toBeCloseTo(-330, 10)
    expect(rect.width).toBe(600)
  })
})

describe('layout: layoutModeForScene の境界補完 (Issue #85)', () => {
  it('TC-85-L-20: 境界+1 (500×501) で title / options / single が portrait', () => {
    expect(layoutModeForScene(500, 501, 'title')).toBe('portrait')
    expect(layoutModeForScene(500, 501, 'options')).toBe('portrait')
    expect(layoutModeForScene(500, 501, 'single')).toBe('portrait')
  })

  it('TC-85-L-21: 境界+1 (500×501) でも battle は landscape', () => {
    expect(layoutModeForScene(500, 501, 'battle')).toBe('landscape')
    // result は Issue #97 で portrait 対象になった (TC-97-L-11 で固定)。
  })

  it('TC-85-L-22: 境界−1 (501×500) では全 5 シーン landscape', () => {
    for (const scene of [
      'single',
      'title',
      'options',
      'battle',
      'result',
    ] as const) {
      expect(layoutModeForScene(501, 500, scene)).toBe('landscape')
    }
  })

  it('TC-85-L-23: 正方形 (500×500) では single / battle / result が landscape', () => {
    expect(layoutModeForScene(500, 500, 'single')).toBe('landscape')
    expect(layoutModeForScene(500, 500, 'battle')).toBe('landscape')
    expect(layoutModeForScene(500, 500, 'result')).toBe('landscape')
  })
})

describe('layout: fallingBlockTapRect (Issue #84)', () => {
  /** scale=1 (view 800×650 = canvas 800×650) の基準引数。 */
  const base = {
    boardViewXPx: 40,
    boardViewYPx: 100,
    col: 2,
    row: 3,
    cellSizePx: 48,
    viewWPx: 800,
    viewHPx: 650,
    canvasCssWidthPx: 800,
    canvasCssHeightPx: 650,
  }

  it('TM-L01: scale=1 で startPx=boardX+col*48, endPx=+48, topPx=boardY+row*48, bottomPx=+48', () => {
    const rect = fallingBlockTapRect(base)
    expect(rect.startPx).toBe(40 + 2 * 48)
    expect(rect.endPx).toBe(40 + 2 * 48 + 48)
    expect(rect.topPx).toBe(100 + 3 * 48)
    expect(rect.bottomPx).toBe(100 + 3 * 48 + 48)
  })

  it('TM-L02: col=0 では startPx=boardX ちょうど', () => {
    const rect = fallingBlockTapRect({ ...base, col: 0 })
    expect(rect.startPx).toBe(40)
    expect(rect.endPx).toBe(88)
  })

  it('TM-L03: col=4 (最終列) でも線形に右へずれる', () => {
    const rect = fallingBlockTapRect({ ...base, col: 4 })
    expect(rect.startPx).toBe(40 + 4 * 48)
    expect(rect.endPx).toBe(40 + 5 * 48)
  })

  it('TM-L04: scaleX≠scaleY (view 800×650 → canvas 400×650) では横のみ 0.5 倍', () => {
    const rect = fallingBlockTapRect({ ...base, canvasCssWidthPx: 400 })
    expect(rect.startPx).toBe((40 + 2 * 48) * 0.5)
    expect(rect.endPx).toBe((40 + 3 * 48) * 0.5)
    expect(rect.topPx).toBe(100 + 3 * 48)
    expect(rect.bottomPx).toBe(100 + 4 * 48)
  })

  it('TM-L05: portrait (view 420×740 → canvas 420×370) では縦のみ 0.5 倍', () => {
    const rect = fallingBlockTapRect({
      boardViewXPx: 64,
      boardViewYPx: 194,
      col: 1,
      row: 2,
      cellSizePx: 48,
      viewWPx: 420,
      viewHPx: 740,
      canvasCssWidthPx: 420,
      canvasCssHeightPx: 370,
    })
    expect(rect.startPx).toBe(64 + 48)
    expect(rect.endPx).toBe(64 + 96)
    expect(rect.topPx).toBe((194 + 96) * 0.5)
    expect(rect.bottomPx).toBe((194 + 144) * 0.5)
  })

  it('TM-L06: row=-2, boardY=0 では topPx=-96*scaleY, bottomPx=-48*scaleY (負値)', () => {
    const rect = fallingBlockTapRect({ ...base, boardViewYPx: 0, row: -2 })
    expect(rect.topPx).toBe(-96)
    expect(rect.bottomPx).toBe(-48)
  })

  it('TM-L07: row=-2, boardY=103.8 では topPx が小さな正値 (7.8) になる', () => {
    const rect = fallingBlockTapRect({ ...base, boardViewYPx: 103.8, row: -2 })
    expect(rect.topPx).toBeCloseTo(7.8, 10)
    expect(rect.bottomPx).toBeCloseTo(55.8, 10)
  })

  it('TM-L08: row=2.5 (小数行) でも線形に追従する', () => {
    const rect = fallingBlockTapRect({ ...base, row: 2.5 })
    expect(rect.topPx).toBe(100 + 2.5 * 48)
    expect(rect.bottomPx).toBe(100 + 3.5 * 48)
  })

  it('TM-L09: 不変条件 — 幅 = 48*scaleX、高さ = 48*scaleY (非等倍スケールでも)', () => {
    const rect = fallingBlockTapRect({ ...base, canvasCssWidthPx: 400 })
    expect(rect.endPx - rect.startPx).toBe(48 * 0.5)
    expect(rect.bottomPx - rect.topPx).toBe(48 * 1)
  })
})

describe('layout: containerCenterPx (Issue #144)', () => {
  it('TM-LC01: 導出式と一致する — (boardViewX − 左はみ出し + プレート幅/2) × (canvasCssWidth / viewW)', () => {
    const boardW = 240
    const expected =
      (86 -
        beakerPlateLeftOverflowPx(boardW) +
        beakerPlateWidthPx(boardW) / 2) *
      (800 / 800)
    expect(
      containerCenterPx({
        boardViewXPx: 86,
        boardWidthPx: boardW,
        viewWPx: 800,
        canvasCssWidthPx: 800,
      })
    ).toBeCloseTo(expected, 10)
  })

  it('TM-LC02: 実値ピン — boardViewX=0, boardW=240, viewW=800, canvasCssWidth=800 で盤面左端 + 約 115.65 (盤面中心 120 ではない)', () => {
    // BEAKER_INNER left=0.128 / right=0.9: 左はみ出し = 240*0.128/0.772
    // ≈ 39.7927、プレート幅 ≈ 310.8808、中心 = -39.7927 + 155.4404
    // ≈ 115.6477。
    const center = containerCenterPx({
      boardViewXPx: 0,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 800,
    })
    expect(center).toBeCloseTo(115.65, 2)
    expect(center).not.toBeCloseTo(120, 2)
  })

  it('TM-LC03: canvasCssWidth=400 (scale 0.5) では中心も半分になる', () => {
    const at800 = containerCenterPx({
      boardViewXPx: 0,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 800,
    })
    const at400 = containerCenterPx({
      boardViewXPx: 0,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 400,
    })
    expect(at400).toBeCloseTo(at800 / 2, 10)
  })

  it('TM-LC04: boardViewX のオフセットは中心へそのまま (× scale) 乗る', () => {
    const base = containerCenterPx({
      boardViewXPx: 0,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 800,
    })
    const shifted = containerCenterPx({
      boardViewXPx: 86,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 800,
    })
    expect(shifted - base).toBeCloseTo(86, 10)
    const shiftedHalfScale = containerCenterPx({
      boardViewXPx: 86,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 400,
    })
    const baseHalfScale = containerCenterPx({
      boardViewXPx: 0,
      boardWidthPx: 240,
      viewWPx: 800,
      canvasCssWidthPx: 400,
    })
    expect(shiftedHalfScale - baseHalfScale).toBeCloseTo(43, 10)
  })
})

describe('layout: resultLayout の実値固定 (Issue #97)', () => {
  it('TC-97-L-01: resultLayout(landscape) は従来の 800×650 構図の実値と一致する', () => {
    const layout = resultLayout('landscape')
    expect(layout).toEqual({
      mode: 'landscape',
      viewW: 800,
      viewH: 650,
      headlineY: -120,
      scoreY: -40,
      rowsBottomY: 297,
      rowPitchPx: 60,
      rowsRightX: 392,
    })
    expect(layout.viewW).toBe(VIEW_W)
    expect(layout.viewH).toBe(VIEW_H)
    expect(layout.rowPitchPx).toBe(RESULT_ROW_PITCH_PX)
    // Issue #228: リザルト行ピッチはタイトルメインメニューの行間と同一。
    expect(layout.rowPitchPx).toBe(titleLayout(800, 650).menuLineHeight)
  })

  it('TC-97-L-02: resultLayout(portrait) は 420×740 縦フレーム構図の実値と一致する', () => {
    const layout = resultLayout('portrait')
    expect(layout).toEqual({
      mode: 'portrait',
      viewW: 420,
      viewH: 740,
      headlineY: -220,
      scoreY: -140,
      rowsBottomY: 342,
      rowPitchPx: 62,
      rowsRightX: 202,
    })
    expect(layout.viewW).toBe(PORTRAIT_VIEW_W)
    expect(layout.viewH).toBe(PORTRAIT_VIEW_H)
    expect(layout.rowPitchPx).toBe(RESULT_ROW_PITCH_PORTRAIT_PX)
    expect(layout.rowPitchPx).toBe(titleLayout(420, 740).menuLineHeight)
  })

  it('TC-97-L-03: 両モードとも {viewW, viewH} は viewSizeForMode と一致する', () => {
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = resultLayout(mode)
      const size = viewSizeForMode(mode)
      expect({ viewW: layout.viewW, viewH: layout.viewH }).toEqual({
        viewW: size.width,
        viewH: size.height,
      })
    }
  })

  it('TC-97-L-04: 両モードとも score − headline = 80、rowsBottomY − scoreY = 337 L / 482 P、先頭行中心 (n=2) − scoreY = 247 L / 389 P で先頭行中心 > scoreY', () => {
    const portrait = resultLayout('portrait')
    const landscape = resultLayout('landscape')
    for (const layout of [landscape, portrait]) {
      expect(layout.scoreY - layout.headlineY).toBe(80)
      const firstRowCenter = resultRowCenterY(layout, 0, 2)
      expect(firstRowCenter).toBeGreaterThan(layout.scoreY)
    }
    expect(landscape.rowsBottomY - landscape.scoreY).toBe(337)
    expect(portrait.rowsBottomY - portrait.scoreY).toBe(482)
    expect(resultRowCenterY(landscape, 0, 2) - landscape.scoreY).toBe(247)
    expect(resultRowCenterY(portrait, 0, 2) - portrait.scoreY).toBe(389)
  })

  it('TC-316-L-01: 見出し矩形は両モードとも土台のライブ表示器 (右上メーター) の下端に被らない (Issue #316)', () => {
    // 見出し表示高さは ResultScene の正典定数 HEADLINE_DISPLAY_HEIGHT_PX。
    // シングル表示器 (full・等倍): 上端 SCORE_TOP_PX、ユニット高さは
    // nixieUnitLayout(1, 'full')。中心原点での下端は
    // SCORE_TOP_PX + height − viewH/2。
    const unit = nixieUnitLayout(1, 'full')
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = resultLayout(mode)
      const meterBottom = SCORE_TOP_PX + unit.height - layout.viewH / 2
      const headlineTop = layout.headlineY - HEADLINE_DISPLAY_HEIGHT_PX / 2
      expect(headlineTop).toBeGreaterThan(meterBottom)
    }
    // portrait は間隔 16px (旧配置は矩形で 24px の重なりだった)。
    const portrait = resultLayout('portrait')
    const portraitMeterBottom = SCORE_TOP_PX + unit.height - portrait.viewH / 2
    expect(
      portrait.headlineY - HEADLINE_DISPLAY_HEIGHT_PX / 2 - portraitMeterBottom
    ).toBe(16)
    // landscape は間隔 71px (元から被らない側も等値で固定する)。
    const landscapeLayout = resultLayout('landscape')
    const landscapeMeterBottom =
      SCORE_TOP_PX + unit.height - landscapeLayout.viewH / 2
    expect(
      landscapeLayout.headlineY -
        HEADLINE_DISPLAY_HEIGHT_PX / 2 -
        landscapeMeterBottom
    ).toBe(71)
    // 対戦表示器 (score・BATTLE_NIXIE_SCALE 倍) は landscape 土台でのみ
    // 現れ、その下端 (SCORE_TOP_PX + 58.28 − 325 ≈ −258.7) に対しても
    // 見出し上端 (−152) は十分に下にある。
    const battleUnit = nixieUnitLayout(BATTLE_NIXIE_SCALE, 'score')
    const landscape = resultLayout('landscape')
    const battleMeterBottom =
      SCORE_TOP_PX + battleUnit.height - landscape.viewH / 2
    expect(
      landscape.headlineY - HEADLINE_DISPLAY_HEIGHT_PX / 2
    ).toBeGreaterThan(battleMeterBottom)
    // 下げた見出し・情報ブロックが操作行スタックと新たにぶつから
    // ないこと: 情報ブロック最下行 (MOVES) の下端は scoreY +
    // ピッチ 2.5 + グリフ半分。3 行スタックの最上行の上端より上に
    // 収まる (portrait で間隔 117px)。
    const infoBottom =
      portrait.scoreY +
      RESULT_INFO_ROW_PITCH_PX * 2.5 +
      RESULT_INFO_GLYPH_HEIGHT_PX / 2
    const stackTop = portrait.rowsBottomY - portrait.rowPitchPx * 3
    expect(infoBottom).toBeLessThan(stackTop)
  })

  it('N226-R-05: resultRowCenterY の表 (L {297,48} / P {342,48} / 合成 {100,10})', () => {
    const L = { rowsBottomY: 297, rowPitchPx: 48 }
    const P = { rowsBottomY: 342, rowPitchPx: 48 }
    const centers = (
      layout: { rowsBottomY: number; rowPitchPx: number },
      n: number
    ): number[] =>
      Array.from({ length: n }, (_, i) => resultRowCenterY(layout, i, n))
    expect(centers(L, 1)).toEqual([273])
    expect(centers(L, 2)).toEqual([225, 273])
    expect(centers(L, 3)).toEqual([177, 225, 273])
    expect(centers(L, 4)).toEqual([129, 177, 225, 273])
    expect(centers(P, 2)).toEqual([270, 318])
    expect(centers(P, 4)).toEqual([174, 222, 270, 318])
    expect(centers({ rowsBottomY: 100, rowPitchPx: 10 }, 2)).toEqual([85, 95])
  })

  it('N226-RP-01: replayControlsStack の表 (実寸・n=1・合成寸法) と、呼び出しごとに新しい配列を返すこと', () => {
    expect(replayControlsStack(800, 650, 48, 4)).toEqual({
      rightX: 392,
      rowCenterYs: [129, 177, 225, 273],
    })
    expect(replayControlsStack(800, 650, 48, 1)).toEqual({
      rightX: 392,
      rowCenterYs: [273],
    })
    // 合成寸法 (400, 400, 40, 2): rightX = 200 − 8 = 192、
    // bottomY = 200 − 28 = 172、中心 = 172 − 20 − (1−i)×40 → [112, 152]。
    expect(replayControlsStack(400, 400, 40, 2)).toEqual({
      rightX: 192,
      rowCenterYs: [112, 152],
    })
    const a = replayControlsStack(800, 650, 48, 4)
    const b = replayControlsStack(800, 650, 48, 4)
    expect(a.rowCenterYs).toEqual(b.rowCenterYs)
    expect(a.rowCenterYs).not.toBe(b.rowCenterYs)
  })

  it('TC-97-L-05: resultLayout は決定的で、戻りオブジェクトの破壊が次回結果に影響しない', () => {
    const p1 = resultLayout('portrait')
    expect(resultLayout('portrait')).toEqual(p1)
    // 戻り値を破壊しても次の呼び出しは元の実値を返す (共有オブジェクトでない)。
    p1.headlineY = 9999
    expect(resultLayout('portrait').headlineY).toBe(-220)
    expect(resultLayout('landscape').headlineY).toBe(-120)
  })

  it('TC-97-L-10: 縦長ウィンドウ (400×800) では result も portrait (Issue #97)', () => {
    expect(layoutModeForScene(400, 800, 'result')).toBe('portrait')
  })

  it('TC-97-L-11: 境界+1 (500×501) でも result は portrait (Issue #97)', () => {
    expect(layoutModeForScene(500, 501, 'result')).toBe('portrait')
  })

  it('TC-97-L-12: 横長ウィンドウ (800×400) では result は landscape', () => {
    expect(layoutModeForScene(800, 400, 'result')).toBe('landscape')
  })
})

describe('layout: replayControlsStack の追加間隔 (Issue #354)', () => {
  it('P354-L-01: 棋譜→前への境界にだけ追加間隔が入り、その境界の間隔は 60+30=90px (1.5 ピッチ、Issue #370)、他の隣接間隔は全て 60px のまま', () => {
    expect(KIFU_PREV_EXTRA_GAP_PX).toBe(30)
    // 実寸 (800×650・ピッチ 60) の 4 行 (棋譜 + 下 3 行)、
    // 境界は前へ行 (index 1) の上。
    const { rowCenterYs } = replayControlsStack(800, 650, 60, 4, {
      extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
      extraGapBeforeIndex: 1,
    })
    expect(rowCenterYs).toEqual([57, 147, 207, 267])
    const gaps = rowCenterYs.slice(1).map((y, i) => y - rowCenterYs[i])
    expect(gaps).toEqual([90, 60, 60])
    expect(gaps[0]).toBe(60 + KIFU_PREV_EXTRA_GAP_PX)
    // 境界より下の 3 行は追加間隔なしの結果と完全一致する。
    expect(rowCenterYs.slice(1)).toEqual(
      replayControlsStack(800, 650, 60, 4).rowCenterYs.slice(1)
    )
  })

  it('P354-L-02: options 省略・境界が範囲外では追加間隔なし = 従来と完全同一 (棋譜行が無いリプレイの経路)', () => {
    const base4 = replayControlsStack(800, 650, 60, 4)
    expect(base4.rowCenterYs).toEqual([87, 147, 207, 267])
    expect(replayControlsStack(800, 650, 60, 5).rowCenterYs).toEqual([
      27, 87, 147, 207, 267,
    ])
    expect(replayControlsStack(800, 650, 60, 3).rowCenterYs).toEqual([
      147, 207, 267,
    ])
    // 境界 index が 0 (上にずらす行が無い) / rowCount (下に境界が
    // 無い) の場合も追加間隔は入らない。
    expect(
      replayControlsStack(800, 650, 60, 4, {
        extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
        extraGapBeforeIndex: 0,
      })
    ).toEqual(base4)
    expect(
      replayControlsStack(800, 650, 60, 4, {
        extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
        extraGapBeforeIndex: 4,
      })
    ).toEqual(base4)
    expect(
      replayControlsStack(800, 650, 60, 4, { extraGapBeforeIndex: 1 })
    ).toEqual(base4)
  })

  it('P354-L-03: 6 行フル構成 (動画+ハイライト+棋譜+下 3 行) では境界 (前へ = index 3) より上の 3 行だけが 30px 上へずれ、下 3 行は不変', () => {
    const base = replayControlsStack(800, 650, 60, 6).rowCenterYs
    expect(base).toEqual([-33, 27, 87, 147, 207, 267])
    const { rowCenterYs } = replayControlsStack(800, 650, 60, 6, {
      extraGapPx: KIFU_PREV_EXTRA_GAP_PX,
      extraGapBeforeIndex: 3,
    })
    expect(rowCenterYs).toEqual([-63, -3, 57, 147, 207, 267])
    expect(rowCenterYs.slice(0, 3)).toEqual(
      base.slice(0, 3).map(y => y - KIFU_PREV_EXTRA_GAP_PX)
    )
    expect(rowCenterYs.slice(3)).toEqual(base.slice(3))
  })
})

describe('layout: coverScaleForView (Issue #97)', () => {
  // 注: テクスチャ寸法が 0 / 負の縮退入力は本関数の契約外であり、
  // 意図的に実値を固定しない (呼び出し側は実テクスチャ寸法のみを渡す)。

  it('TC-97-L-20: coverScaleForView(800, 650, 100, 100) は 8 (横辺が律速)', () => {
    expect(coverScaleForView(800, 650, 100, 100)).toBe(8)
  })

  it('TC-97-L-21: coverScaleForView(420, 740, 200, 100) は 7.4 (縦辺が律速)', () => {
    expect(coverScaleForView(420, 740, 200, 100)).toBe(7.4)
  })

  it('TC-97-L-22: coverScaleForView(420, 740, 840, 1480) は 0.5 (縮小側)', () => {
    expect(coverScaleForView(420, 740, 840, 1480)).toBe(0.5)
  })

  it('TC-97-L-23: coverScaleForView(800, 650, 200, 100) は 6.5', () => {
    expect(coverScaleForView(800, 650, 200, 100)).toBe(6.5)
  })

  it('TC-97-L-24: 等倍は 1、一辺だけ半分のテクスチャは 2', () => {
    expect(coverScaleForView(420, 740, 420, 740)).toBe(1)
    expect(coverScaleForView(420, 740, 420, 370)).toBe(2)
    expect(coverScaleForView(420, 740, 210, 740)).toBe(2)
  })

  it('TC-97-L-25: coverScaleForView(800, 650, 333, 222) は 650/222 に一致する (割り切れない寸法)', () => {
    expect(coverScaleForView(800, 650, 333, 222)).toBeCloseTo(650 / 222, 10)
  })

  it('TC-97-L-26: cover 不変条件 — 拡大後は両辺を覆い、少なくとも一辺がちょうど一致する', () => {
    const cases: [number, number, number, number][] = [
      [800, 650, 100, 100],
      [420, 740, 200, 100],
      [420, 740, 840, 1480],
      [800, 650, 200, 100],
      [420, 740, 420, 740],
      [420, 740, 420, 370],
      [420, 740, 210, 740],
      [800, 650, 333, 222],
    ]
    for (const [viewW, viewH, texW, texH] of cases) {
      const scale = coverScaleForView(viewW, viewH, texW, texH)
      expect(texW * scale).toBeGreaterThanOrEqual(viewW)
      expect(texH * scale).toBeGreaterThanOrEqual(viewH)
      const widthExact = Math.abs(texW * scale - viewW) < 1e-9
      const heightExact = Math.abs(texH * scale - viewH) < 1e-9
      expect(widthExact || heightExact).toBe(true)
    }
  })
})

describe('layout: 戻るボタン (Issue #134)', () => {
  it('BB134-01: backButtonPosition は左上マージン (8, 8) で固定', () => {
    expect(BACK_BUTTON_MARGIN_PX).toBe(8)
    expect(backButtonPosition()).toEqual({ x: 8, y: 8 })
    // スコア表示の上端と揃える (同じ帯に並ぶ画面端クローム)。
    expect(backButtonPosition().y).toBe(SCORE_TOP_PX)
  })

  it('BB134-02: タップ判定は高さ 46px × 幅 110px (Issue #228 で設定画面の行高とは分離: options の行高はメインメニューピッチ 60/62 になったが、BackButton の行高は 46 のまま)', () => {
    expect(BACK_BUTTON_HIT_WIDTH_PX).toBe(110)
    expect(BACK_BUTTON_ROW_HEIGHT_PX).toBe(46)
  })

  it('BB134-03: 戻るボタンの占有帯はシングル / 対戦の盤面と重ならない', () => {
    // 判定矩形 (backButtonRect、下の定義参照) がどちらのレイアウトでも
    // 盤面より左上にあり、その下端も盤面上端に届かない (= 帯全体が
    // 盤面の上) ことを固定する。
    const rect = backButtonRect()
    const single = singleLayout('landscape', BOARD_W, BOARD_H)
    expect(rect.y + rect.h).toBeLessThan(single.boardY)
    expect(rect.x).toBeLessThan(single.boardX)
    expect(rect.y).toBeLessThan(single.boardY)
    const battle = battleLayout(BOARD_W, BOARD_H)
    expect(rect.x).toBeLessThan(battle.p1BoardX)
    expect(rect.y).toBeLessThan(battle.boardY)
    const portrait = singleLayout('portrait', BOARD_W, BOARD_H)
    expect(rect.x).toBeLessThan(portrait.boardX)
    expect(rect.y).toBeLessThan(portrait.boardY)
  })

  /** 矩形同士が面積を持って重なるか (辺の接触は重なりに数えない)。 */
  function rectsIntersect(
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number }
  ): boolean {
    return (
      a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
    )
  }

  /**
   * 戻るボタンのタップ判定矩形 (ビュー左上原点)。
   *
   * backButtonPosition() はボタン コンテナの原点を返す。ラベルは
   * コンテナ内で x = LABEL_X (BackButton.ts) に置かれ、hitArea は
   * ラベルローカル座標で x = 0 起点なので、ビュー座標の x は
   * pos.x + LABEL_X になる。y はラベルの y (行高の半分) と
   * hitArea の y (-行高の半分) が相殺し、pos.y と一致する。
   */
  function backButtonRect(): { x: number; y: number; w: number; h: number } {
    const pos = backButtonPosition()
    return {
      x: pos.x + LABEL_X,
      y: pos.y,
      w: BACK_BUTTON_HIT_WIDTH_PX,
      h: BACK_BUTTON_ROW_HEIGHT_PX,
    }
  }

  it('BB134-04: タップ判定矩形 (110×46) は横長 / 縦長どちらのビューにも収まる', () => {
    const rect = backButtonRect()
    for (const [viewW, viewH] of [
      [VIEW_W, VIEW_H],
      [PORTRAIT_VIEW_W, PORTRAIT_VIEW_H],
    ]) {
      expect(rect.x).toBeGreaterThanOrEqual(0)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.w).toBeLessThanOrEqual(viewW)
      expect(rect.y + rect.h).toBeLessThanOrEqual(viewH)
    }
  })

  it('BB134-05: 対戦のニキシー表示 (P1 / 共有時間) とシングルのスコア表示に重ならない', () => {
    const button = backButtonRect()
    // 対戦: P1 スコアユニットと共有経過時間ユニット (battleNixieLayout)。
    const battle = battleNixieLayout(BOARD_W, BOARD_H)
    const p1Unit = {
      x: battle.p1Score.x,
      y: battle.p1Score.y,
      w: battle.scoreUnitWidth,
      h: battle.scoreUnitHeight,
    }
    const timeUnit = {
      x: battle.time.x,
      y: battle.time.y,
      w: battle.timeUnitWidth,
      h: battle.timeUnitHeight,
    }
    expect(rectsIntersect(button, p1Unit)).toBe(false)
    expect(rectsIntersect(button, timeUnit)).toBe(false)
    // シングル: スコア表示は右上アンカー (右端 = viewW、Issue #317、上端 = 8) で、
    // 寸法は full ユニットの自然寸法に帯フィットスケールを掛けたもの
    // (GameScene.layoutScoreDisplay と同じ導出。full は最も幅広の
    // モードで左端が最もボタンへ近づくため、この形で重ななければ
    // 幅の狭い time モードでも重ならない)。
    for (const mode of ['landscape', 'portrait'] as const) {
      const layout = singleLayout(mode, BOARD_W, BOARD_H)
      const unit = nixieUnitLayout(1, 'full')
      const fit = Math.min(
        scoreDisplayFitScale(unit.height, layout.boardY - SCORE_TOP_PX),
        singleNixieScaleMaxForMode(mode)
      )
      const scoreRect = {
        x: layout.viewW - SCORE_RIGHT_CLEARANCE_PX - unit.width * fit,
        y: SCORE_TOP_PX,
        w: unit.width * fit,
        h: unit.height * fit,
      }
      expect(rectsIntersect(button, scoreRect)).toBe(false)
    }
  })

  it('BB134-06: backButtonPosition は毎回新しい {x:8, y:8} を返し、破壊しても影響しない', () => {
    const first = backButtonPosition()
    const second = backButtonPosition()
    expect(first).toEqual({ x: 8, y: 8 })
    expect(second).toEqual({ x: 8, y: 8 })
    expect(first).not.toBe(second)
    first.x = 999
    first.y = 999
    expect(backButtonPosition()).toEqual({ x: 8, y: 8 })
  })
})

describe('layout: optionsLayout の言語行 (Issue #183)', () => {
  it('TC-183-L-01: 言語行はサウンド行の直下で、間隔は行ピッチそのもの (landscape 60 / portrait 62、Issue #228)、行高はモード別 (もどる行は Issue #224 で左上)', () => {
    const landscape = optionsLayout(800, 650)
    expect(landscape.languageRowY).toBe(
      landscape.soundRowY + landscape.rowHeight
    )
    expect(landscape.languageRowY - landscape.soundRowY).toBe(60)
    expect(landscape.backRowY).toBe(-294)
    expect(landscape.rowHeight).toBe(60)

    const portrait = optionsLayout(420, 740)
    expect(portrait.languageRowY).toBe(portrait.soundRowY + portrait.rowHeight)
    expect(portrait.languageRowY - portrait.soundRowY).toBe(62)
    expect(portrait.backRowY).toBe(-339)
    expect(portrait.rowHeight).toBe(62)
  })
})

describe('T112: titleLayout にヒーロー系フィールドは無い (Issue #112/#113)', () => {
  it('T112-02: heroHeight / heroCenterY / bubbleTopY を持たない (landscape / portrait)', () => {
    const landscape = titleLayout(800, 650)
    expect(landscape).not.toHaveProperty('heroHeight')
    expect(landscape).not.toHaveProperty('heroCenterY')
    expect(landscape).not.toHaveProperty('bubbleTopY')
    const portrait = titleLayout(420, 740)
    expect(portrait).not.toHaveProperty('heroHeight')
    expect(portrait).not.toHaveProperty('heroCenterY')
    expect(portrait).not.toHaveProperty('bubbleTopY')
  })
})

/**
 * 選択段の「はじめる」直前の追加間隔 (Issue #201)。
 *
 * 行ピッチは据え置きで、行 2 (はじめる) 以降だけが SETUP_START_GAP_PX
 * 分下がる。難易度→はじめる の中心間距離はピッチ + gap、
 * はじめる→もどる は通常ピッチのままであることを両向きで固定する。
 */
describe('layout: setupRowCenterY の追加間隔 (Issue #201)', () => {
  it('TC-201-L-01: SETUP_START_GAP_PX は 20 で、titleLayout の setupStartGapPx は両向きとも 20、追加間隔は行 2 から入る', () => {
    expect(SETUP_START_GAP_PX).toBe(20)
    expect(SETUP_START_ROW_INDEX).toBe(2)
    expect(titleLayout(800, 650).setupStartGapPx).toBe(20)
    expect(titleLayout(420, 740).setupStartGapPx).toBe(20)
    expect(titleLayout(800, 650).setupStartGapPx).toBe(SETUP_START_GAP_PX)
    expect(titleLayout(420, 740).setupStartGapPx).toBe(SETUP_START_GAP_PX)
  })

  it('TC-201-L-02: setupRowCenterY は landscape で [127, 187, 267, 327]、portrait で [167, 229, 311, 373] (Issue #224 の下端アンカー + Issue #228 の行間統一)', () => {
    const landscape = titleLayout(800, 650)
    expect([0, 1, 2, 3].map(i => setupRowCenterY(landscape, i))).toEqual([
      127, 187, 267, 327,
    ])
    const portrait = titleLayout(420, 740)
    expect([0, 1, 2, 3].map(i => setupRowCenterY(portrait, i))).toEqual([
      167, 229, 311, 373,
    ])
  })

  it('TC-201-L-03: 難易度→はじめる はピッチ + 20 でモード→難易度 (ピッチ) より広く、はじめる→もどる はピッチのまま (両向き)', () => {
    for (const layout of [titleLayout(800, 650), titleLayout(420, 740)]) {
      const pitch = layout.setupLineHeight
      const centers = [0, 1, 2, 3].map(i => setupRowCenterY(layout, i))
      const modeToDifficulty = centers[1] - centers[0]
      const difficultyToStart = centers[2] - centers[1]
      const startToBack = centers[3] - centers[2]
      expect(modeToDifficulty).toBe(pitch)
      expect(difficultyToStart).toBe(pitch + 20)
      expect(difficultyToStart).toBe(pitch + SETUP_START_GAP_PX)
      expect(difficultyToStart).toBeGreaterThan(modeToDifficulty)
      expect(startToBack).toBe(pitch)
    }
  })
})

describe('titleBackPosition (Issue #224)', () => {
  it('P224-L-30: titleBackPosition は x=−viewW/2+8、中心 y − ロゴ下端 = TITLE_BACK_GAP_PX(12) + 行高半分(23) の純粋関数定義そのもの (両向き)', () => {
    const landscape = titleLayout(800, 650)
    const lp = titleBackPosition(landscape)
    expect(lp.x).toBe(-800 / 2 + 8)
    expect(lp.x).toBe(-392)
    expect(lp.y - (landscape.logoY + landscape.logoHeight)).toBe(12 + 23)
    expect(lp.y - (landscape.logoY + landscape.logoHeight)).toBe(
      TITLE_BACK_GAP_PX + BACK_BUTTON_ROW_HEIGHT_PX / 2
    )
    const portrait = titleLayout(420, 740)
    const pp = titleBackPosition(portrait)
    expect(pp.x).toBe(-420 / 2 + 8)
    expect(pp.x).toBe(-202)
    expect(pp.y - (portrait.logoY + portrait.logoHeight)).toBe(12 + 23)
  })
})

describe('backNavPosition (Issue #235)', () => {
  it('P235-L-01: backNavPosition は中心原点で左上隅 + BACK_BUTTON_MARGIN_PX(8) を返す (landscape 800×650 / portrait 420×740)', () => {
    expect(BACK_BUTTON_MARGIN_PX).toBe(8)
    expect(backNavPosition(800, 650)).toEqual({ x: -392, y: -317 })
    expect(backNavPosition(800, 650)).toEqual({
      x: -800 / 2 + BACK_BUTTON_MARGIN_PX,
      y: -650 / 2 + BACK_BUTTON_MARGIN_PX,
    })
    expect(backNavPosition(420, 740)).toEqual({ x: -202, y: -362 })
    expect(backNavPosition(420, 740)).toEqual({
      x: -420 / 2 + BACK_BUTTON_MARGIN_PX,
      y: -740 / 2 + BACK_BUTTON_MARGIN_PX,
    })
  })

  it('P235-L-02: 中心原点 → ビュー左上原点へ戻すと backButtonPosition と一致し、合成寸法でも定義通りで決定的', () => {
    for (const [viewW, viewH] of [
      [800, 650],
      [420, 740],
      [500, 500],
      [1000, 300],
    ] as const) {
      const p = backNavPosition(viewW, viewH)
      // ビュー左上原点へ戻した位置が stage 直下の BackButton と同じ。
      expect(p.x + viewW / 2).toBe(backButtonPosition().x)
      expect(p.y + viewH / 2).toBe(backButtonPosition().y)
      expect(backNavPosition(viewW, viewH)).toEqual(p)
      expect(backNavPosition(viewW, viewH)).not.toBe(p)
    }
  })
})

describe('layout: resultInfoLayout の統一レイアウト (Issue #228)', () => {
  it('N228-L-01: 情報ブロックの寸法定数は layout.ts の公開値そのもの (行ピッチ 62 / グリフ高 48 / ブロック幅 320 / ヘッダ高 26)', () => {
    expect(RESULT_INFO_ROW_PITCH_PX).toBe(62)
    expect(RESULT_INFO_GLYPH_HEIGHT_PX).toBe(48)
    expect(RESULT_INFO_BLOCK_WIDTH_PX).toBe(320)
    expect(RESULT_INFO_HEADER_HEIGHT_PX).toBe(26)
  })

  it('N245-L-01: リザルト情報のグリフ高はライブ小行の 2 倍以上を下回らない (Issue #245 の拡大が縮まないための固定)', () => {
    // Issue #245: ユーザー指示「クリア時やゲームオーバー時にその下に
    // 表示されてる情報のフォントが小さすぎる」を受けて 30 → 48 へ
    // 拡大した。情報ブロックは HUD のメーターではなく結果の
    // ヘッドライン読み出しなので、ライブ小行
    // (NIXIE_SMALL_GLYPH_HEIGHT_PX = 22) の 2 倍以上 (48 / 22 ≈ 2.18)
    // を維持すること — これを下回る縮小は #245 の指示に反する。
    expect(
      RESULT_INFO_GLYPH_HEIGHT_PX / NIXIE_SMALL_GLYPH_HEIGHT_PX
    ).toBeGreaterThanOrEqual(2)
  })

  it('N228-L-02: シングルは中央 1 ブロック・ヘッダ無しで、行中心は scoreY 基準にピッチ 62 で並ぶ (両向き)', () => {
    const land = resultInfoLayout(resultLayout('landscape'), 1)
    expect(land).toHaveLength(1)
    expect(land[0].centerX).toBe(0)
    expect(land[0].headerCenterY).toBeNull()
    expect(land[0].rowCenterYs).toEqual([-9, 53, 115])
    const port = resultInfoLayout(resultLayout('portrait'), 1)
    expect(port).toHaveLength(1)
    expect(port[0].centerX).toBe(0)
    expect(port[0].headerCenterY).toBeNull()
    expect(port[0].rowCenterYs).toEqual([-109, -47, 15])
    for (const blocks of [land, port]) {
      const ys = blocks[0].rowCenterYs
      expect(ys[1] - ys[0]).toBe(RESULT_INFO_ROW_PITCH_PX)
      expect(ys[2] - ys[1]).toBe(RESULT_INFO_ROW_PITCH_PX)
    }
  })

  it('N228-L-03: 対戦は 2 ブロックが左右対称 (中心の和 = 0) で、データ行の y はシングルと完全に同一、ヘッダは TIME 行の上に置く (両向き、Issue #228 レビュー修正)', () => {
    const land = resultInfoLayout(resultLayout('landscape'), 2)
    expect(land).toHaveLength(2)
    // 中心は関係式で固定する (レビュー修正 2、導出はレビュー修正 3 で
    // 数字インク基準に reformulate): ブロック右端 (= 中心 + 幅/2) が
    // 対戦右端の上限に一致する (landscape: 中心 ±172、右端 +332。
    // Issue #245 のグリフ拡大でセル幅が広がり上限が上がった)。
    expect(land.map(b => b.centerX)).toEqual([-172, 172])
    expect(land[1].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2).toBe(
      RESULT_INFO_BATTLE_MAX_RIGHT_X_PX
    )
    expect(RESULT_INFO_BATTLE_MAX_RIGHT_X_PX).toBe(332)
    // アンカーの実測値そのものを固定する (レビュー修正 3): fix3
    // スクリーンショット (800×650、レイアウト座標 = 画素 x − 400、
    // 白コア閾値 200/240 で一致) の「度」塊開始は +327。旧値 +335 は
    // 中心オフセット −392 の誤りによるもので、ここがずれると
    // 下の数字インク間隔のピンも一緒に崩れる。
    expect(RESULT_ROW_TOP_INK_START_X_PX).toBe(327)
    // 拘束はブロック端ではなく数字インク端で立てる: 末尾グリフの
    // セル右端 = ブロック右端だが、フィラメントインクはグリフ原画
    // (nixie-digit-*.png、96×144) の実測でセル幅の 70/96 までしか
    // 届かない (Issue #244 で再実測: 最悪値は数字 4 の x = 69、
    // 右端 = 70/96。旧値は 63/96)。セル幅はグリフ高さ × アスペクト
    // から幾何で出す (定数同士の引き算だけでは誤実測を検出できない
    // ため)。
    expect(RESULT_INFO_DIGIT_CELL_WIDTH_PX).toBe(
      RESULT_INFO_GLYPH_HEIGHT_PX * (96 / 144)
    )
    expect(RESULT_INFO_DIGIT_CELL_WIDTH_PX).toBe(32)
    expect(RESULT_INFO_DIGIT_FILAMENT_END_RATIO).toBe(70 / 96)
    // 最悪値の数字インク端: 右端 +332 のセル [300, 332] に対し
    // 300 + 32×(70/96) ≈ 323.333。「度」開始 +327 との間隔は
    // 約 3.667px (= 327 − (332 − 32 + 32×(70/96))) で、要求最小
    // 間隔 (3px) 以上・4px 未満であること (右端を 1px 右へずらすと
    // 最小間隔を割る = 上限として効く)。
    expect(
      resultInfoDigitInkMaxEndXPx(RESULT_INFO_BATTLE_MAX_RIGHT_X_PX)
    ).toBeCloseTo(323.3333333333333, 6)
    expect(RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX).toBeCloseTo(
      3.6666666666666856,
      6
    )
    expect(RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX).toBeGreaterThanOrEqual(
      RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX
    )
    expect(
      RESULT_ROW_TOP_INK_START_X_PX -
        resultInfoDigitInkMaxEndXPx(RESULT_INFO_BATTLE_MAX_RIGHT_X_PX + 1)
    ).toBeLessThan(RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX)
    // ブロック右端自体は「度」塊のコア範囲 (+327..369) の内側に
    // ある — それでも交わらないのは数字インクがセル右端まで
    // 届かないためであり、ブロック端基準の間隔は存在しない。
    expect(RESULT_INFO_BATTLE_MAX_RIGHT_X_PX).toBeGreaterThan(
      RESULT_ROW_TOP_INK_START_X_PX
    )
    // 中央の間隔: これはブロック端同士の距離であり、P2 のブロック
    // 左端 (= 中心 − 幅/2) − P1 のブロック右端 (= −中心 + 幅/2)
    // = 2×中心 − 幅 が CENTER_GAP を確保する (中心をこれ以上
    // 小さくすると中央で数字とラベルが重なる)。
    // Issue #245 で中心が ±169 → ±172 になったため、ブロック端
    // 同士の距離は 18px → 24px になった。Issue #248 後の実際の
    // ラベル間隔は 24px ではない: P2 のラベル左端はブロック左端
    // ではなく中心 − 幅/2 − ずらし量 12 (= 0) で、セル基準では
    // 12px、P1 の数字インク端 (最悪約 −20.7) とのインク基準では
    // 約 20.7px で、重ならない。
    expect(RESULT_INFO_BATTLE_CENTER_GAP_PX).toBe(24)
    expect(
      land[1].centerX -
        RESULT_INFO_BLOCK_WIDTH_PX / 2 -
        (-land[1].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2)
    ).toBe(RESULT_INFO_BATTLE_CENTER_GAP_PX)
    // ブロック中心は自プレイヤー側の半分に載る。
    expect(land[0].centerX).toBeLessThan(0)
    expect(land[1].centerX).toBeGreaterThan(0)
    expect(land[0].centerX + land[1].centerX).toBe(0)
    // データ行 (TIME / SCORE / MOVES) はシングルと完全に同じ y。
    const singleLand = resultInfoLayout(resultLayout('landscape'), 1)
    expect(land[0].rowCenterYs).toEqual([-9, 53, 115])
    expect(land[1].rowCenterYs).toEqual([-9, 53, 115])
    expect(land[0].rowCenterYs).toEqual(singleLand[0].rowCenterYs)
    expect(land[1].rowCenterYs).toEqual(singleLand[0].rowCenterYs)
    // ヘッダは対戦専用の追加要素で、TIME 行の上 (ブロック上端
    // scoreY より上) に置く: 中心 = scoreY − ヘッダ高/2、下端 = scoreY。
    expect(land[0].headerCenterY).toBe(-53)
    expect(land[1].headerCenterY).toBe(-53)
    expect(land[0].headerCenterY).toBe(
      resultLayout('landscape').scoreY - RESULT_INFO_HEADER_HEIGHT_PX / 2
    )
    expect(
      (land[0].headerCenterY ?? 0) + RESULT_INFO_HEADER_HEIGHT_PX / 2
    ).toBe(resultLayout('landscape').scoreY)
    expect(land[0].headerCenterY).toBeLessThan(land[0].rowCenterYs[0])
    const port = resultInfoLayout(resultLayout('portrait'), 2)
    const singlePort = resultInfoLayout(resultLayout('portrait'), 1)
    // portrait の対戦リザルトは表示されない (対戦の土台は landscape
    // 固定) ため、幾何は「ブロックがビュー幅に収まる最大のオフセット」
    // (中心 ±50、右端 = ビュー右端 +210) で固定する。
    expect(port.map(b => b.centerX)).toEqual([-50, 50])
    expect(port[1].centerX + RESULT_INFO_BLOCK_WIDTH_PX / 2).toBe(
      resultLayout('portrait').viewW / 2
    )
    expect(port[0].headerCenterY).toBe(-153)
    expect(port[0].rowCenterYs).toEqual([-109, -47, 15])
    expect(port[0].rowCenterYs).toEqual(singlePort[0].rowCenterYs)
    expect(port[1].rowCenterYs).toEqual(port[0].rowCenterYs)
  })

  it('N228-L-04: データ行の幾何は scoreY だけに依存し、対戦の中心オフセットだけが mode (ビュー幅) から決まる (レビュー修正 2)', () => {
    const a = resultInfoLayout({ mode: 'landscape', scoreY: -100 }, 2)
    const b = resultInfoLayout({ mode: 'portrait', scoreY: -100 }, 2)
    // 行 y とヘッダ y は両モード同一 (データ行位置の統一は不変)。
    expect(a.map(x => x.rowCenterYs)).toEqual(b.map(x => x.rowCenterYs))
    expect(a.map(x => x.headerCenterY)).toEqual(b.map(x => x.headerCenterY))
    // 中心は mode 由来: landscape は数字インククリアランス上限、portrait は
    // ビュー幅に収まる上限で決まる。
    expect(a.map(x => x.centerX)).toEqual([-172, 172])
    expect(b.map(x => x.centerX)).toEqual([-50, 50])
    // シングルは mode によらず中央 1 ブロックで、幾何は scoreY のみ。
    const c = resultInfoLayout({ mode: 'landscape', scoreY: 0 }, 1)
    expect(c[0].rowCenterYs).toEqual([
      RESULT_INFO_ROW_PITCH_PX / 2,
      RESULT_INFO_ROW_PITCH_PX * 1.5,
      RESULT_INFO_ROW_PITCH_PX * 2.5,
    ])
    expect(resultInfoLayout({ mode: 'portrait', scoreY: 0 }, 1)).toEqual(c)
  })
})

describe('layout: resultInfoRowFitScale の行フィット (Issue #271)', () => {
  const H = RESULT_INFO_GLYPH_HEIGHT_PX
  // 基準行を等倍で置いたときの先頭インク開始位置 (ブロック左端基準)。
  const referenceInkStartFromBlockLeft =
    RESULT_INFO_BLOCK_WIDTH_PX -
    RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX +
    nixieRowLeadingInkInsetPx(RESULT_INFO_ROW_FIT_REFERENCE_TEXT, H)
  // 文字列 text をフィットした後の先頭インク開始位置 (ブロック左端基準)。
  const fittedInkStartFromBlockLeft = (text: string): number => {
    const scale = resultInfoRowFitScale(text)
    return (
      RESULT_INFO_BLOCK_WIDTH_PX -
      nixieRowTextWidthPx(text, H) * scale +
      nixieRowLeadingInkInsetPx(text, H) * scale
    )
  }

  it('N271-L-01: 基準定数は導出値そのもの (基準行 "99:59.999" / 基準幅 301.12 / ラベルインク右端 +26 / 基準インク間隔 ≈2.21)', () => {
    expect(RESULT_INFO_ROW_FIT_REFERENCE_TEXT).toBe('99:59.999')
    expect(RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX).toBeCloseTo(301.12, 10)
    expect(RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX).toBe(
      nixieRowTextWidthPx('99:59.999', H)
    )
    expect(RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX).toBe(26)
    expect(RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX).toBeCloseTo(
      2.2133333333333334,
      10
    )
    // 基準行の先頭インク開始はブロック左端 +28.2133 で、ラベルインク
    // 右端 (+26) との間隔がちょうど基準間隔になる。
    expect(referenceInkStartFromBlockLeft).toBeCloseTo(28.21333333333333, 10)
    expect(
      referenceInkStartFromBlockLeft - RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX
    ).toBeCloseTo(RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX, 10)
  })

  it('N271-L-02: 境界の恒等性 — 基準行とそれ以下の現実的な TIME / SCORE / MOVES 文字列はすべてスケールちょうど 1 (現行レイアウト不変)', () => {
    // 基準行そのもの。
    expect(resultInfoRowFitScale('99:59.999')).toBe(1)
    // それより短い現実的な TIME (分 1 桁・ゼロ)。
    for (const t of ['9:59.999', '0:00.000', '1:01.001', '61:01.001']) {
      expect(resultInfoRowFitScale(t)).toBe(1)
    }
    // SCORE (6 桁 0 埋め、超過して 7 桁に伸びても基準幅以下)。
    for (const t of ['999999', '000000', '1000000', '1234567']) {
      expect(resultInfoRowFitScale(t)).toBe(1)
    }
    // MOVES (3 桁 0 埋め、上限形、超過 4 桁)。
    for (const t of ['999', '007', '07/10', '1000', '1234']) {
      expect(resultInfoRowFitScale(t)).toBe(1)
    }
    // 空行も 1。
    expect(resultInfoRowFitScale('')).toBe(1)
  })

  it('N271-L-03: フィットケース "100:00.000" — スケール ≈0.89792 で幅はブロック幅以内に収まり、先頭インク開始は基準行以上 (ラベルインク間隔は基準を下回らない)', () => {
    const text = '100:00.000'
    // "100:00.000" と "999:59.999" はどちらも全幅グリフ 9 本 + ドットで
    // セル幅は同一 (336.96)。372.8 は "1000:00.000" の幅。
    expect(nixieRowTextWidthPx(text, H)).toBeCloseTo(336.96, 10)
    const scale = resultInfoRowFitScale(text)
    expect(scale).toBeLessThan(1)
    expect(scale).toBeCloseTo(0.89791564, 6)
    const fittedWidth = nixieRowTextWidthPx(text, H) * scale
    expect(fittedWidth).toBeCloseTo(302.5617, 4)
    expect(fittedWidth).toBeLessThanOrEqual(RESULT_INFO_BLOCK_WIDTH_PX)
    // グリフ高さは 48 × スケール ≈ 43.1。
    expect(H * scale).toBeCloseTo(43.09995, 4)
    // 先頭インク開始 (ブロック右端 − フィット幅 + フィット後内余白) は
    // 基準行を等倍で置いたとき以上であること。
    const inkStart = fittedInkStartFromBlockLeft(text)
    expect(inkStart).toBeGreaterThanOrEqual(referenceInkStartFromBlockLeft)
    // 言い換え: フィット後のラベル–数字インク間隔は基準間隔を下回らない。
    const gapAfterFit = inkStart - RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX
    expect(gapAfterFit).toBeGreaterThanOrEqual(
      RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX
    )
    expect(gapAfterFit).toBeCloseTo(
      RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX,
      4
    )
  })

  it('N271-L-03b: フィットケース "400:00.000" — 先頭 \'4\' のインク左端は 27/96 (内余白 9px) で、スケール ≈0.88970 でも先頭インク開始は基準行以上', () => {
    const text = '400:00.000'
    expect(nixieRowTextWidthPx(text, H)).toBeCloseTo(336.96, 10)
    expect(nixieRowLeadingInkInsetPx(text, H)).toBeCloseTo(9, 10)
    const scale = resultInfoRowFitScale(text)
    expect(scale).toBeCloseTo(0.88970199, 6)
    expect(nixieRowTextWidthPx(text, H) * scale).toBeCloseTo(299.794, 3)
    expect(H * scale).toBeCloseTo(42.7057, 4)
    expect(fittedInkStartFromBlockLeft(text)).toBeGreaterThanOrEqual(
      referenceInkStartFromBlockLeft
    )
    expect(
      fittedInkStartFromBlockLeft(text) -
        RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX
    ).toBeGreaterThanOrEqual(RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX)
  })

  it('N271-L-04: 単調性 — "1000:00.000" (自然幅 372.8) もブロック幅以内で同じインク開始保証を満たし、長い文字列ほどスケールは下がり続け正のまま', () => {
    const scale100 = resultInfoRowFitScale('100:00.000')
    const text = '1000:00.000'
    expect(nixieRowTextWidthPx(text, H)).toBeCloseTo(372.8, 10)
    const scale = resultInfoRowFitScale(text)
    expect(scale).toBeCloseTo(0.80872136, 6)
    expect(scale).toBeLessThan(scale100)
    expect(nixieRowTextWidthPx(text, H) * scale).toBeLessThanOrEqual(
      RESULT_INFO_BLOCK_WIDTH_PX
    )
    expect(fittedInkStartFromBlockLeft(text)).toBeGreaterThanOrEqual(
      referenceInkStartFromBlockLeft
    )
    // さらに長い文字列でもスケールは scale100 を上回らず、0 以下にも
    // ならない (切り捨てではなく縮小で収める規則)。
    for (const t of ['10000:00.000', '99999:59.999', '100000:00.000']) {
      const s = resultInfoRowFitScale(t)
      expect(s).toBeGreaterThan(0)
      expect(s).toBeLessThanOrEqual(scale100)
      expect(nixieRowTextWidthPx(t, H) * s).toBeLessThanOrEqual(
        RESULT_INFO_BLOCK_WIDTH_PX
      )
      expect(fittedInkStartFromBlockLeft(t)).toBeGreaterThanOrEqual(
        referenceInkStartFromBlockLeft
      )
    }
    // 先頭が '9' の 3 桁分 ("999:59.999"、セル幅は "100:00.000" と同一
    // 336.96) は先頭インク内余白が小さい分だけスケールがさらに小さい。
    const scale999 = resultInfoRowFitScale('999:59.999')
    expect(nixieRowTextWidthPx('999:59.999', H)).toBeCloseTo(336.96, 10)
    expect(scale999).toBeCloseTo(0.89060719, 6)
    expect(scale999).toBeLessThan(scale100)
    expect(nixieRowTextWidthPx('999:59.999', H) * scale999).toBeLessThanOrEqual(
      RESULT_INFO_BLOCK_WIDTH_PX
    )
    expect(fittedInkStartFromBlockLeft('999:59.999')).toBeGreaterThanOrEqual(
      referenceInkStartFromBlockLeft
    )
  })
})

describe('layout: 対戦ニキシー管の縦長補正 (Issue #314)', () => {
  const battle = battleLayout(BOARD_W, BOARD_H)

  it('NX314-L-01: 基準ステージスケールと従来スケールの定数値 (上限は Issue #317 で付け直し)', () => {
    expect(BATTLE_NIXIE_REFERENCE_STAGE_SCALE).toBe(0.8)
    expect(BATTLE_NIXIE_SCALE).toBe(0.62)
    expect(BATTLE_NIXIE_TIME_SCALE).toBe(0.8)
    // スコア上限 = 間隔帯幅 / スコア自然幅 = 124/192、時間上限 = 0.84
    // ((124 − 8)/138.0133 = 0.8405、最長文字列のインクが間隔帯に
    // 左右各 4px 以上の余白で収まる条件、N317R-C-05)。
    expect(BATTLE_NIXIE_SCORE_SCALE_MAX).toBe(124 / 192)
    expect(BATTLE_NIXIE_TIME_SCALE_MAX).toBe(0.84)
  })

  it('NX314-L-02: 横長ウィンドウではステージスケールによらず従来スケール', () => {
    expect(battleNixieScalesForStageScale(0.46875, false)).toEqual({
      score: 0.62,
      time: 0.8,
    })
    expect(battleNixieScalesForStageScale(0.4, false)).toEqual({
      score: 0.62,
      time: 0.8,
    })
  })

  it('NX314-L-03: 縦長でもステージスケールが基準以上なら従来スケール', () => {
    for (const stage of [0.8, 1.0, 2.0]) {
      expect(battleNixieScalesForStageScale(stage, true)).toEqual({
        score: 0.62,
        time: 0.8,
      })
    }
  })

  it('NX314-L-04: 縦長でも退化したステージスケール (0 / 負 / 非有限) では従来スケール', () => {
    for (const stage of [0, -0.5, NaN, Infinity, -Infinity]) {
      expect(battleNixieScalesForStageScale(stage, true)).toEqual({
        score: 0.62,
        time: 0.8,
      })
    }
  })

  it('NX314-L-05: 基準のすぐ下 (0.79) ではわずかに拡大し、新上限 (124/192 / 0.84) 未満に収まる', () => {
    const scales = battleNixieScalesForStageScale(0.79, true)
    expect(scales.score).toBeCloseTo(0.627848, 6)
    expect(scales.time).toBeCloseTo(0.810127, 6)
    expect(scales.score).toBeGreaterThan(BATTLE_NIXIE_SCALE)
    expect(scales.score).toBeLessThan(BATTLE_NIXIE_SCORE_SCALE_MAX)
    expect(scales.time).toBeGreaterThan(BATTLE_NIXIE_TIME_SCALE)
    expect(scales.time).toBeLessThan(BATTLE_NIXIE_TIME_SCALE_MAX)
  })

  it('NX314-L-06: 375/800 ではスコアは上限 124/192、経過時間は上限 0.84 にちょうど達する', () => {
    expect(battleNixieScalesForStageScale(375 / 800, true)).toEqual({
      score: 124 / 192,
      time: 0.84,
    })
    expect(battleNixieScalesForStageScale(0.469, true)).toEqual({
      score: 124 / 192,
      time: 0.84,
    })
  })

  it('NX314-L-07: ステージ 0.6 ではスコア・経過時間とも両キャップ (旧「スコア未キャップ」前提は新上限で崩れた)', () => {
    const scales = battleNixieScalesForStageScale(0.6, true)
    expect(scales.score).toBe(124 / 192)
    expect(scales.time).toBe(0.84)
  })

  it('NX314-L-08: ステージ 0.5 / 0.7 の補正値 (どちらも両キャップ)', () => {
    expect(battleNixieScalesForStageScale(0.5, true)).toEqual({
      score: 124 / 192,
      time: 0.84,
    })
    expect(battleNixieScalesForStageScale(0.7, true)).toEqual({
      score: 124 / 192,
      time: 0.84,
    })
  })

  it('NX314-L-09: キャップ境界 (0.768 でスコアが 124/192、0.64/0.84 で経過時間が上限 0.84)', () => {
    const at0768 = battleNixieScalesForStageScale(0.768, true)
    expect(at0768.score).toBe(124 / 192)
    // 経過時間はこの時点では未キャップ (0.8 × 0.8/0.768 = 0.8333…)。
    expect(at0768.time).toBeCloseTo(0.833333, 6)
    expect(at0768.time).toBeLessThan(0.84)
    const atTimeCap = battleNixieScalesForStageScale(0.64 / 0.84, true)
    expect(atTimeCap.time).toBe(0.84)
    // スコアはこの時点ですでに上限 (旧 0.775 の前提は廃止)。
    expect(atTimeCap.score).toBe(124 / 192)
    const at064 = battleNixieScalesForStageScale(0.64, true)
    expect(at064.time).toBe(0.84)
    expect(at064.score).toBe(124 / 192)
  })

  it('NX314-L-10: ステージが大きくなるほどスケールは単調非増加で、常に各チャンネルの [従来, 上限] 内', () => {
    const stages = [0.4, 0.5, 0.6, 0.7, 0.79]
    const all = stages.map(s => battleNixieScalesForStageScale(s, true))
    for (let i = 0; i < all.length; i++) {
      expect(all[i].score).toBeGreaterThanOrEqual(BATTLE_NIXIE_SCALE)
      expect(all[i].score).toBeLessThanOrEqual(BATTLE_NIXIE_SCORE_SCALE_MAX)
      expect(all[i].time).toBeGreaterThanOrEqual(BATTLE_NIXIE_TIME_SCALE)
      expect(all[i].time).toBeLessThanOrEqual(BATTLE_NIXIE_TIME_SCALE_MAX)
      if (i > 0) {
        expect(all[i].score).toBeLessThanOrEqual(all[i - 1].score)
        expect(all[i].time).toBeLessThanOrEqual(all[i - 1].time)
      }
    }
  })

  it('NX314-L-11: グリフ寸法の導出 (補正前 11.625px → 補正後 12.109375px、時間グリフ 8.25px → 8.6625px)', () => {
    const stage = 375 / 800
    // 補正前: 固定スケール 0.62 のままステージスケールが掛かる。
    expect(
      NIXIE_SCORE_GLYPH_HEIGHT_PX * BATTLE_NIXIE_SCALE * stage
    ).toBeCloseTo(11.625, 10)
    // 補正後: 新上限 124/192 まで引き上げられる。新上限では画面上
    // グリフは #314 当時の可読域 (18px) を割り込むが、これは
    // バグではなく kako 指示 (スポーン空域と重ならないことを最優先)
    // の帰結であり、可読性の最終判定は受入スクショへ移管した
    // (テスト設計書 §3 / DESIGN.md の #317 項)。よって 18px の
    // assertion は置かない。
    const scales = battleNixieScalesForStageScale(stage, true)
    const after = NIXIE_SCORE_GLYPH_HEIGHT_PX * scales.score * stage
    expect(after).toBeCloseTo(12.109375, 10)
    expect(after).toBeLessThan(18)
    // 経過時間の小グリフも同様に持ち上がる (上限 0.84 まで)。
    expect(NIXIE_SMALL_GLYPH_HEIGHT_PX * scales.time * stage).toBeCloseTo(
      8.6625,
      10
    )
    expect(NIXIE_SMALL_GLYPH_HEIGHT_PX * 0.8 * stage).toBeCloseTo(8.25, 10)
  })

  it('NX314-L-12: 未キャップ域 (stage 0.78 / 0.79) では画面上グリフ寸法が基準時 (19.84px) に一致し、キャップ域では 12.109375px', () => {
    for (const stage of [0.78, 0.79]) {
      const scales = battleNixieScalesForStageScale(stage, true)
      expect(NIXIE_SCORE_GLYPH_HEIGHT_PX * scales.score * stage).toBeCloseTo(
        19.84,
        10
      )
    }
    // キャップ域の例は stage 0.5 / 0.6 / 375/800 (旧「未キャップ域の
    // 例」だった 0.5 / 0.6 は新上限では両キャップ域へ移った)。
    for (const stage of [0.5, 0.6, 375 / 800]) {
      const scales = battleNixieScalesForStageScale(stage, true)
      const px = NIXIE_SCORE_GLYPH_HEIGHT_PX * scales.score * stage
      expect(px).toBeCloseTo(40 * (124 / 192) * stage, 10)
      expect(px).toBeLessThan(19.84)
    }
    expect(
      NIXIE_SCORE_GLYPH_HEIGHT_PX *
        battleNixieScalesForStageScale(375 / 800, true).score *
        (375 / 800)
    ).toBeCloseTo(12.109375, 10)
  })

  it('NX314-L-13: scales 省略時は従来スケール明示と同一で、新配置の実値と一致する', () => {
    expect(battleNixieLayout(BOARD_W, BOARD_H)).toEqual(
      battleNixieLayout(BOARD_W, BOARD_H, { score: 0.62, time: 0.8 })
    )
    const nixie = battleNixieLayout(BOARD_W, BOARD_H)
    expect(nixie.p1Score.x).toBeCloseTo(312, 10)
    expect(nixie.p1Score.y).toBeCloseTo(34.8, 10)
    expect(nixie.p2Score.x).toBeCloseTo(680.96, 10)
    expect(nixie.p2Score.y).toBeCloseTo(34.8, 10)
    expect(nixie.time.x).toBeCloseTo(312.3946666666667, 10)
    expect(nixie.time.y).toBe(8)
    expect(nixie.scoreUnitWidth).toBeCloseTo(119.04, 10)
    expect(nixie.scoreUnitHeight).toBeCloseTo(58.28, 10)
    expect(nixie.timeUnitWidth).toBeCloseTo(103.38133333333333, 10)
    expect(nixie.timeUnitHeight).toBeCloseTo(20.8, 10)
  })

  it('NX314-L-14: スケール {1,1} でもアンカーはスケール非依存 (P1 左端 = 間隔帯左端 312、P2 右端 = 800、スコア y は時間の下)', () => {
    // 旧前提 (自盤面右端へ右寄せ) は廃止。{1,1} は到達不能な参考組
    // だが、アンカー規則自体はスケールによらないことをここで固定する。
    const nixie = battleNixieLayout(BOARD_W, BOARD_H, { score: 1, time: 1 })
    expect(nixie.p1Score.x).toBeCloseTo(312, 10)
    expect(nixie.p1Score.x + nixie.scoreUnitWidth).toBeCloseTo(504, 10)
    expect(nixie.p2Score.x).toBeCloseTo(608, 10)
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBeCloseTo(800, 10)
    expect(nixie.p2Score.x + nixie.scoreUnitWidth).toBeCloseTo(VIEW_W, 10)
    // y = 8 + 時間ユニット高 (26) + 間隔 6 = 40 (両スコア同値)。
    expect(nixie.p1Score.y).toBe(40)
    expect(nixie.p2Score.y).toBe(40)
    expect(nixie.time.y).toBe(8)
  })

  it('NX314-L-15: スケール {1,1} でも経過時間は最長文字列のインク中心が間隔帯の帯中央 (374) に来るよう置かれる', () => {
    const nixie = battleNixieLayout(BOARD_W, BOARD_H, { score: 1, time: 1 })
    expect(nixie.time.x).toBeCloseTo(296.9933333333333, 10)
    // インク中心 = time.x + パディング 8 + 実幅 (scale 1) の半分。
    const inkCenter =
      nixie.time.x +
      NIXIE_PAD_X_PX +
      nixieRowTextWidthPx('10:00.000', NIXIE_SMALL_GLYPH_HEIGHT_PX) / 2
    expect(inkCenter).toBeCloseTo(374, 10)
  })

  it('NX314-L-16: 上限スケールでの表示間隔の実値 (時間箱右端 417.8648 → P2 箱左端 676 の間隔 258.1352、時間–P1 は y 間隔 6)', () => {
    // 旧 {1,1} 前提 (時間箱と P1 箱の x 間隔) は新配置では x が重なる
    // ため廃止。到達可能な上限スケール組で固定し直す。
    const nixie = battleNixieLayout(BOARD_W, BOARD_H, {
      score: 124 / 192,
      time: 0.84,
    })
    expect(nixie.time.x + nixie.timeUnitWidth).toBeCloseTo(417.8648, 10)
    expect(nixie.p2Score.x).toBeCloseTo(676, 10)
    expect(nixie.p2Score.x - (nixie.time.x + nixie.timeUnitWidth)).toBeCloseTo(
      258.1352,
      10
    )
    // 時間–P1 の分離は y 間隔 6 で固定される。
    expect(nixie.p1Score.y - (nixie.time.y + nixie.timeUnitHeight)).toBeCloseTo(
      6,
      10
    )
  })

  it('NX314-L-17: 到達可能なスケール (基準 / 両上限) ではスコア下端は盤面上端 − 2 以下に収まる', () => {
    // {1,1} では下端 134 > 盤面上端で旧前提は廃止。到達可能な
    // スケール組へスコープを絞る (基準 93.08 / 両上限 96.5483)。
    expect(battle.boardY).toBeCloseTo(103.796, 3)
    const base = battleNixieLayout(BOARD_W, BOARD_H)
    expect(base.p1Score.y + base.scoreUnitHeight).toBeCloseTo(93.08, 10)
    expect(base.p1Score.y + base.scoreUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
    const capped = battleNixieLayout(BOARD_W, BOARD_H, {
      score: 124 / 192,
      time: 0.84,
    })
    expect(capped.p1Score.y + capped.scoreUnitHeight).toBeCloseTo(96.5483, 4)
    expect(capped.p1Score.y + capped.scoreUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
    expect(capped.time.y + capped.timeUnitHeight).toBeCloseTo(29.84, 10)
    expect(capped.time.y + capped.timeUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
  })

  it('NX314-L-18: 基準スケールでも各表示の左端は自盤面のラベル帯 (盤面左端 + 26) より右 (実値 P1 214 / P2 218.96)', () => {
    const nixie = battleNixieLayout(BOARD_W, BOARD_H)
    expect(nixie.p1Score.x - (battle.p1BoardX + 26)).toBeCloseTo(214, 10)
    expect(nixie.p1Score.x - (battle.p1BoardX + 26)).toBeGreaterThan(0)
    expect(nixie.p2Score.x - (battle.p2BoardX + 26)).toBeCloseTo(218.96, 10)
    expect(nixie.p2Score.x - (battle.p2BoardX + 26)).toBeGreaterThan(0)
    expect(nixie.p1Score.x).toBeGreaterThan(battle.p1BoardX)
  })

  it('NX314-L-19: ステージ 0.6 の補正スケール (= 両キャップ値) を適用したレイアウト実値', () => {
    const nixie = battleNixieLayout(
      BOARD_W,
      BOARD_H,
      battleNixieScalesForStageScale(0.6, true)
    )
    expect(nixie.scoreUnitWidth).toBeCloseTo(124, 10)
    expect(nixie.scoreUnitHeight).toBeCloseTo(60.7083, 4)
    expect(nixie.p1Score.x).toBeCloseTo(312, 10)
    expect(nixie.p2Score.x).toBeCloseTo(676, 10)
    expect(nixie.timeUnitWidth).toBeCloseTo(108.5504, 10)
    expect(nixie.timeUnitHeight).toBeCloseTo(21.84, 10)
    expect(nixie.time.x).toBeCloseTo(309.3144, 10)
    expect(nixie.p1Score.y + nixie.scoreUnitHeight).toBeCloseTo(96.5483, 4)
    expect(nixie.p1Score.y + nixie.scoreUnitHeight).toBeLessThanOrEqual(
      battle.boardY - 2
    )
    expect(nixie.p2Score.x - (nixie.time.x + nixie.timeUnitWidth)).toBeCloseTo(
      258.1352,
      10
    )
  })

  it('NX314-L-20: スケールの効き方はスタック結合 (score は位置を動かさず幅だけ、time はスコアの y を動かす)', () => {
    // 旧前提 (score / time の独立性) は廃止: 時間スケールが両スコアの
    // y を決める (時間の下に積む) ため、timeOnly ではスコア位置が
    // 変わる。逆に scoreOnly では P1 の位置は不変 (x = 312 固定、y は
    // 時間依存) で幅だけが変わり、P2 は右端アンカーのため x が動く。
    const base = battleNixieLayout(BOARD_W, BOARD_H)
    const scoreOnly = battleNixieLayout(BOARD_W, BOARD_H, {
      score: 1,
      time: 0.8,
    })
    expect(scoreOnly.p1Score).toEqual(base.p1Score)
    expect(scoreOnly.p2Score.x).not.toBeCloseTo(base.p2Score.x, 10)
    expect(scoreOnly.p2Score.y).toBe(base.p2Score.y)
    expect(scoreOnly.scoreUnitWidth).not.toBeCloseTo(base.scoreUnitWidth, 10)
    expect(scoreOnly.time).toEqual(base.time)
    expect(scoreOnly.timeUnitWidth).toBe(base.timeUnitWidth)
    expect(scoreOnly.timeUnitHeight).toBe(base.timeUnitHeight)

    const timeOnly = battleNixieLayout(BOARD_W, BOARD_H, {
      score: 0.62,
      time: 1,
    })
    expect(timeOnly.p1Score.x).toBe(base.p1Score.x)
    expect(timeOnly.p1Score.y).not.toBeCloseTo(base.p1Score.y, 10)
    expect(timeOnly.p2Score.x).toBe(base.p2Score.x)
    expect(timeOnly.p2Score.y).toBe(timeOnly.p1Score.y)
    expect(timeOnly.scoreUnitWidth).toBe(base.scoreUnitWidth)
    expect(timeOnly.scoreUnitHeight).toBe(base.scoreUnitHeight)
    expect(timeOnly.time).not.toEqual(base.time)
    expect(timeOnly.timeUnitWidth).not.toBeCloseTo(base.timeUnitWidth, 10)
  })

  it('NX314-L-21: 375/800 の補正経由レイアウトは {score: 124/192, time: 0.84} 明示と同一', () => {
    expect(
      battleNixieLayout(
        BOARD_W,
        BOARD_H,
        battleNixieScalesForStageScale(375 / 800, true)
      )
    ).toEqual(
      battleNixieLayout(BOARD_W, BOARD_H, { score: 124 / 192, time: 0.84 })
    )
  })

  // NX314-L-22 / L-23 は新配置で前提が廃止されたため削除した:
  // L-22 (時間インク右端 vs P2 スコアインク左端の間隔) は時間と P2 が
  // 別帯になり無関係 → 後継は N317R-C-05 (間隔帯への時間インク
  // 封じ込め)。L-23 (時間 × P2 7 桁の三重の隅) は新配置では起きない
  // → 後継は N317R-C-06 (P1 7 桁インクの箱左への伸び)。
})

/**
 * Issue #317 再設計の新規固定 (N317R-*)。
 *
 * 定数名ではなく公開関数の振る舞い (battleLayout / battleNixieLayout /
 * battleNixieScalesForStageScale / singleNixieScaleMaxForMode /
 * singleLayout) で新幾何を固定する。シーン経路分 (S-03〜S-05 /
 * S-08 / B-01 / B-02 / R-01) は各シーンのテストファイルに置く。
 */
describe('layout: Issue #317 再設計の帯配置と上限 (N317R)', () => {
  const battle = battleLayout(BOARD_W, BOARD_H)
  const base = battleNixieLayout(BOARD_W, BOARD_H)
  const capped = battleNixieLayout(BOARD_W, BOARD_H, {
    score: 124 / 192,
    time: 0.84,
  })
  const BOARD1: readonly [number, number] = [72, 312]
  const BOARD2: readonly [number, number] = [436, 676]

  function boxesOf(n: typeof base): { x0: number; x1: number }[] {
    return [
      { x0: n.p1Score.x, x1: n.p1Score.x + n.scoreUnitWidth },
      { x0: n.p2Score.x, x1: n.p2Score.x + n.scoreUnitWidth },
      { x0: n.time.x, x1: n.time.x + n.timeUnitWidth },
    ]
  }
  function intersectsBoard(box: { x0: number; x1: number }): boolean {
    // 辺の接触は交差に数えない。
    return [BOARD1, BOARD2].some(([b0, b1]) => box.x0 < b1 && box.x1 > b0)
  }

  it('N317R-L-01: 帯の確定 — gap 124、P1 盤面 72..312 / P2 盤面 436..676、間隔帯 312..436、右帯 676..800、左右マージン 72、コンテンツ幅 656', () => {
    expect(battle.gapPx).toBe(124)
    expect(battle.p1BoardX).toBe(72)
    expect(battle.p1BoardX + BOARD_W).toBe(312)
    expect(battle.p2BoardX).toBe(436)
    expect(battle.p2BoardX + BOARD_W).toBe(676)
    // 間隔帯 = [P1 盤面右端, P2 盤面左端]、右帯 = [P2 盤面右端, ビュー右端]。
    expect(battle.p2BoardX - (battle.p1BoardX + BOARD_W)).toBe(124)
    expect(VIEW_W - (battle.p2BoardX + BOARD_W)).toBe(124)
    expect(battle.contentLeftPx).toBe(72)
    expect(VIEW_W - (battle.contentLeftPx + battle.contentWidthPx)).toBe(72)
    expect(battle.contentWidthPx).toBe(656)
  })

  it('N317R-L-02: 盤面非交差 (基準スケール) — 3 ユニットの箱は両盤面の x 範囲と交わらない', () => {
    const [p1, p2, time] = boxesOf(base)
    expect([time.x0, time.x1]).toEqual([
      expect.closeTo(312.3947, 4),
      expect.closeTo(415.776, 4),
    ])
    expect([p1.x0, p1.x1]).toEqual([
      expect.closeTo(312, 10),
      expect.closeTo(431.04, 10),
    ])
    expect([p2.x0, p2.x1]).toEqual([
      expect.closeTo(680.96, 10),
      expect.closeTo(800, 10),
    ])
    for (const box of boxesOf(base)) expect(intersectsBoard(box)).toBe(false)
  })

  it('N317R-L-03: 盤面非交差 (両上限スケール) — P1 箱は間隔帯ちょうど、P2 箱は右帯ちょうど、時間箱は左パディングの透明域だけが盤面 x 範囲へ 2.6856 かかる', () => {
    const [p1, p2, time] = boxesOf(capped)
    expect([time.x0, time.x1]).toEqual([
      expect.closeTo(309.3144, 10),
      expect.closeTo(417.8648, 10),
    ])
    expect([p1.x0, p1.x1]).toEqual([
      expect.closeTo(312, 10),
      expect.closeTo(436, 10),
    ])
    expect([p2.x0, p2.x1]).toEqual([
      expect.closeTo(676, 10),
      expect.closeTo(800, 10),
    ])
    expect(intersectsBoard(p1)).toBe(false)
    expect(intersectsBoard(p2)).toBe(false)
    // 時間箱だけはインク中心配置のため、箱左端が間隔帯左端 (312) の
    // 外へ 2.6856 出て P1 盤面の x 範囲へかかる。かかるのは左
    // パディング (8 × 0.84 = 6.72) の透明域のみで、グリフセル左端
    // (= time.x + 8s = 316.0344) とインクは盤面 x 範囲と交わらない
    // (インク封じ込めの実モデルは N317R-C-05)。
    expect(312 - time.x0).toBeCloseTo(2.6856, 4)
    expect(time.x0 + NIXIE_PAD_X_PX * 0.84).toBeCloseTo(316.0344, 4)
    expect(time.x0 + NIXIE_PAD_X_PX * 0.84).toBeGreaterThanOrEqual(312)
  })

  it('N317R-L-04: 時間の帯封じ込め — 基準時は箱も間隔帯 [312, 436] 内 (312.3947..415.776)、上限時は箱左端のみ 309.3144 (透明パディング) でインクは帯内、インク中心 374、y = 8', () => {
    // 基準時: 箱そのものが帯内。
    expect(base.time.x).toBeCloseTo(312.3947, 4)
    expect(base.time.x).toBeGreaterThanOrEqual(312)
    expect(base.time.x + base.timeUnitWidth).toBeCloseTo(415.776, 4)
    expect(base.time.x + base.timeUnitWidth).toBeLessThanOrEqual(436)
    // 上限時: 箱左端は帯左端の外へ 2.6856 出るが、それは左パディング
    // の透明域のみ。グリフセル左端 (= time.x + 8s) 以右は帯内。
    expect(capped.time.x).toBeCloseTo(309.3144, 10)
    expect(312 - capped.time.x).toBeCloseTo(2.6856, 4)
    expect(capped.time.x + capped.timeUnitWidth).toBeCloseTo(417.8648, 10)
    expect(capped.time.x + capped.timeUnitWidth).toBeLessThanOrEqual(436)
    expect(capped.time.x + NIXIE_PAD_X_PX * 0.84).toBeGreaterThanOrEqual(312)
    // 両スケールとも最長文字列のインク中心は帯中央 374、y = 8。
    for (const [n, s] of [
      [base, 0.8],
      [capped, 0.84],
    ] as const) {
      const inkCenter =
        n.time.x +
        NIXIE_PAD_X_PX * s +
        nixieRowTextWidthPx('10:00.000', NIXIE_SMALL_GLYPH_HEIGHT_PX * s) / 2
      expect(inkCenter).toBeCloseTo(374, 10)
      expect(n.time.y).toBe(8)
    }
  })

  it('N317R-L-05: P1 スコアの帯封じ込め — 左端 = 312、箱は間隔帯内 (基準 右端 431.04 / 上限 右端 = 436 ちょうど)', () => {
    expect(base.p1Score.x).toBe(312)
    expect(base.p1Score.x + base.scoreUnitWidth).toBeCloseTo(431.04, 10)
    expect(base.p1Score.x + base.scoreUnitWidth).toBeLessThanOrEqual(436)
    expect(capped.p1Score.x).toBe(312)
    expect(capped.p1Score.x + capped.scoreUnitWidth).toBeCloseTo(436, 10)
  })

  it('N317R-L-06: P2 スコアの帯封じ込め — 右端 = 800 (基準・上限とも)、箱は右帯内 (基準 左端 680.96 / 上限 左端 = 676 ちょうど)', () => {
    expect(base.p2Score.x + base.scoreUnitWidth).toBeCloseTo(800, 10)
    expect(base.p2Score.x).toBeCloseTo(680.96, 10)
    expect(base.p2Score.x).toBeGreaterThanOrEqual(676)
    expect(capped.p2Score.x + capped.scoreUnitWidth).toBeCloseTo(800, 10)
    expect(capped.p2Score.x).toBeCloseTo(676, 10)
  })

  it('N317R-L-07: スタック下端 — 基準 93.08 / 上限 96.5483、どちらも盤面上端 − 2 = 101.796 以下。積み重ね式 p1.y = 8 + 時間高 + 6、間隔 6', () => {
    expect(base.p1Score.y + base.scoreUnitHeight).toBeCloseTo(93.08, 10)
    expect(capped.p1Score.y + capped.scoreUnitHeight).toBeCloseTo(96.5483, 4)
    for (const n of [base, capped]) {
      expect(n.p1Score.y + n.scoreUnitHeight).toBeLessThanOrEqual(
        battle.boardY - 2
      )
      expect(battle.boardY - 2).toBeCloseTo(101.796, 3)
      expect(n.p1Score.y).toBeCloseTo(8 + n.timeUnitHeight + 6, 10)
      expect(n.p1Score.y - (n.time.y + n.timeUnitHeight)).toBeCloseTo(6, 10)
    }
  })

  it('N317R-L-08: P1 と P2 のスコア y 一致 — 基準 34.8 / 上限 35.84 / 中間 stage 0.79 は 35.0633', () => {
    const mid = battleNixieLayout(
      BOARD_W,
      BOARD_H,
      battleNixieScalesForStageScale(0.79, true)
    )
    for (const [n, y] of [
      [base, 34.8],
      [capped, 35.84],
      [mid, 35.0633],
    ] as const) {
      expect(n.p1Score.y).toBe(n.p2Score.y)
      expect(n.p1Score.y).toBeCloseTo(y, 4)
    }
  })

  it('N317R-L-09: 追随要素との非干渉 — ラベル帯とは x 分離、P1 Next パネル上端 (盤面上端) はスタック下端より下', () => {
    const labelTop = battle.boardY - 28
    expect(labelTop).toBeCloseTo(75.796, 3)
    // ラベルは盤面左上の帯 (盤面左端 + 26 まで)、メーター箱はその右。
    for (const n of [base, capped]) {
      expect(n.p1Score.x).toBeGreaterThan(battle.p1BoardX + 26)
      expect(n.p2Score.x).toBeGreaterThan(battle.p2BoardX + 26)
    }
    // P1 Next パネル (x 324..364) は盤面上端から下にあり、上限時の
    // スタック下端 (96.5483) でも重ならない。
    const panelLeft = battle.p1BoardX + BOARD_W + NEXT_PANEL_GAP_PX
    expect(panelLeft).toBe(324)
    expect(panelLeft + NEXT_PANEL_WIDTH_PX).toBe(364)
    expect(battle.boardY).toBeGreaterThan(
      capped.p1Score.y + capped.scoreUnitHeight
    )
    expect(battle.boardY).toBeGreaterThan(base.p1Score.y + base.scoreUnitHeight)
  })

  it('N317R-C-01: 上限値そのもの — battleNixieScalesForStageScale(375/800, true) = {score: 124/192, time: 0.84}', () => {
    const scales = battleNixieScalesForStageScale(375 / 800, true)
    expect(scales.score).toBe(124 / 192)
    expect(scales.score).toBeCloseTo(0.645833, 6)
    expect(scales.time).toBe(0.84)
  })

  it('N317R-C-02: 上限未満では従来比の拡大が従来通り — stage 0.79 / 0.78 は式 (基準/ステージ比) のまま新上限未満', () => {
    const at079 = battleNixieScalesForStageScale(0.79, true)
    expect(at079.score).toBeCloseTo((0.62 * 0.8) / 0.79, 10)
    expect(at079.score).toBeCloseTo(0.627848, 6)
    expect(at079.time).toBeCloseTo((0.8 * 0.8) / 0.79, 10)
    expect(at079.time).toBeCloseTo(0.810127, 6)
    const at078 = battleNixieScalesForStageScale(0.78, true)
    expect(at078.score).toBeCloseTo(0.635897, 6)
    expect(at078.time).toBeCloseTo(0.820513, 6)
    for (const sc of [at079, at078]) {
      expect(sc.score).toBeLessThan(124 / 192)
      expect(sc.time).toBeLessThan(0.84)
    }
  })

  it('N317R-C-04: キャップ境界 — stage 0.768 で score = 124/192 ちょうど / 0.769 で未満、stage 0.64/0.84 で time = 0.84 ちょうど / 0.762 で未満', () => {
    expect(battleNixieScalesForStageScale(0.768, true).score).toBe(124 / 192)
    expect(battleNixieScalesForStageScale(0.769, true).score).toBeLessThan(
      124 / 192
    )
    expect(battleNixieScalesForStageScale(0.64 / 0.84, true).time).toBe(0.84)
    const at0762 = battleNixieScalesForStageScale(0.762, true)
    expect(at0762.time).toBeCloseTo(0.839895, 6)
    expect(at0762.time).toBeLessThan(0.84)
  })

  it('N317R-C-05: 時間インク封じ込め (実モデル) — 基準・上限とも最長文字列 10:00.000 のインクは間隔帯 [312, 436] 内に各 4px 以上の余白で収まり、上限 0.84 は (124 − 8)/138.0133 = 0.8405 の 4px 余白条件で binding', () => {
    // 実モデル (Issue #317 レビューで付け直し): 描画は左アンカーで、
    // インク左端 = time.x + 8s (左パディング)、インク右端 = インク
    // 左端 + nixieRowTextWidthPx('10:00.000', 22s)。旧対称モデル
    // (係数 73.38/73.40 で帯中央から両側へ広げる) は廃止する。
    // time.x 自体は最長文字列のインクを間隔帯中央へ置く式
    // (374 − 8s − 138.0133s/2) で決まるため、インクは左右対称に
    // 余白を持つ。
    const textW1 = nixieRowTextWidthPx('10:00.000', NIXIE_SMALL_GLYPH_HEIGHT_PX)
    expect(textW1).toBeCloseTo(138.0133, 4)
    const inkRange = (
      n: typeof base,
      s: number
    ): { left: number; right: number } => {
      const left = n.time.x + NIXIE_PAD_X_PX * s
      return {
        left,
        right:
          left +
          nixieRowTextWidthPx('10:00.000', NIXIE_SMALL_GLYPH_HEIGHT_PX * s),
      }
    }
    // 基準 (s = 0.8): インク 318.7947..429.2053、余白は左右 6.7947。
    const baseInk = inkRange(base, 0.8)
    expect(baseInk.left).toBeCloseTo(318.7947, 4)
    expect(baseInk.right).toBeCloseTo(429.2053, 4)
    expect(baseInk.left - 312).toBeCloseTo(6.7947, 4)
    expect(436 - baseInk.right).toBeCloseTo(6.7947, 4)
    // 上限 (s = 0.84、battleNixieScalesForStageScale 経由の実値):
    // インク 316.0344..431.9656、余白は左右 4.0344 (各 4px 以上)。
    const capTime = battleNixieScalesForStageScale(375 / 800, true).time
    expect(capTime).toBe(0.84)
    const capInk = inkRange(capped, capTime)
    expect(capInk.left).toBeCloseTo(316.0344, 4)
    expect(capInk.right).toBeCloseTo(431.9656, 4)
    expect(capInk.left - 312).toBeCloseTo(4.0344, 4)
    expect(436 - capInk.right).toBeCloseTo(4.0344, 4)
    for (const ink of [baseInk, capInk]) {
      expect(ink.left - 312).toBeGreaterThanOrEqual(4)
      expect(436 - ink.right).toBeGreaterThanOrEqual(4)
    }
    // 上限の導出: 左右各 4px 以上の余白 ⟺ インク幅 ≤ 124 − 8 = 116
    // ⟺ s ≤ 116 / 138.0133 = 0.8405。0.84 はその内側で、0.85 では
    // 余白が (124 − 138.0133 × 0.85) / 2 = 3.3443 < 4 となり破れる
    // = 上限はこの 4px 余白条件で binding。
    expect(116 / textW1).toBeCloseTo(0.8405, 4)
    expect(capTime).toBeLessThanOrEqual(116 / textW1)
    expect((124 - textW1 * 0.85) / 2).toBeCloseTo(3.3443, 4)
    expect((124 - textW1 * 0.85) / 2).toBeLessThan(4)
    // 箱との区別: 上限時、箱の左端 (309.3144) は帯左端の外へ
    // 2.6856 出るが、それは左パディングの透明域のみ。グリフセル
    // 左端 (= time.x + 8s、インク左端と同位置) は帯内にある。
    expect(capped.time.x).toBeCloseTo(309.3144, 10)
    expect(312 - capped.time.x).toBeCloseTo(2.6856, 4)
    expect(312 - capped.time.x).toBeLessThan(NIXIE_PAD_X_PX * capTime)
    expect(capInk.left).toBeGreaterThanOrEqual(312)
  })

  it('N317R-C-06: 残存隅 — 上限スケールで P1 スコア 7 桁のインクは箱左端 (312) の左へ 4.6141px 伸びる (箱基準、許容済み)', () => {
    // 基準の明記: 伸び量は「箱左端 (312) 基準」で固定する。計画文の
    // 「約 19px」は本プリミティブ再導出では再現しなかった (6 桁位置
    // 基準でも約 16px) ため、再導出値を正とする。導出は旧 NX314-L-23
    // と同じプリミティブ: 構築スケール 0.62 のユニットで右アンカー
    // された行のセル左端・インク左端を求め、描画倍率 (上限/0.62 =
    // 1.041667) を掛ける。
    const buildUnit = nixieUnitLayout(BATTLE_NIXIE_SCALE, 'score')
    const buildGlyphH = NIXIE_SCORE_GLYPH_HEIGHT_PX * BATTLE_NIXIE_SCALE
    const cellLeftLocal =
      buildUnit.width -
      buildUnit.padX -
      nixieRowTextWidthPx('4000000', buildGlyphH) +
      nixieFilamentCoreRightCompensationPx('4000000', buildGlyphH)
    expect(cellLeftLocal).toBeCloseTo(-9.0796, 4)
    const inkLeftLocal =
      cellLeftLocal + nixieRowLeadingInkInsetPx('4000000', buildGlyphH)
    expect(inkLeftLocal).toBeCloseTo(-4.4296, 4)
    const drawRatio = 124 / 192 / BATTLE_NIXIE_SCALE
    expect(drawRatio).toBeCloseTo(1.041667, 6)
    const inkLeftView = capped.p1Score.x + inkLeftLocal * drawRatio
    expect(inkLeftView).toBeCloseTo(307.3859, 4)
    expect(capped.p1Score.x - inkLeftView).toBeCloseTo(4.6141, 4)
    // 箱レベルの非交差 (N317R-L-03) とは別記録: インクだけが一時的に
    // 自盤面上空へかかる許容済みの残存隅である。
    expect(inkLeftView).toBeLessThan(capped.p1Score.x)
    expect(inkLeftView).toBeGreaterThan(battle.p1BoardX)
  })

  it('N317R-S-01: モード→上限の戻り値 — portrait 0.85 / landscape 1 (公開関数の振る舞いで固定)', () => {
    expect(singleNixieScaleMaxForMode('portrait')).toBe(0.85)
    expect(singleNixieScaleMaxForMode('landscape')).toBe(1)
  })

  it('N317R-S-02: 上限適用時の full ユニット箱 (portrait ビュー座標) = 214.2773..420 × 8..87.9、導出の両辺 (左 6.2773 / 下 9.9)', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    const unit = nixieUnitLayout(1, 'full')
    const eff = singleNixieScaleMaxForMode('portrait')
    const anchor = scoreDisplayAnchor(
      layout.viewW,
      layout.boardX,
      layout.boardY
    )
    const left = layout.boardX + anchor.x - unit.width * eff
    const right = layout.boardX + anchor.x
    const top = SCORE_TOP_PX
    const bottom = top + unit.height * eff
    expect(unit.width * eff).toBeCloseTo(205.7227, 4)
    expect(left).toBeCloseTo(214.2773, 4)
    expect(right).toBe(420)
    expect(bottom).toBeCloseTo(87.9, 10)
    // 左辺: L/J スポーンのアンカー列右端 208 から 6.2773 離れる。
    expect(left - 208).toBeCloseTo(6.2773, 4)
    // 下辺: スポーン頂点 97.8 から 9.9 離れる。
    expect(97.8 - bottom).toBeCloseTo(9.9, 10)
  })

  // SHAPE_CELL_OFFSETS は値を持たないため、幾何だけを見る用途に
  // ダミー値 1 を付けた PieceCell 化ヘルパー。
  function shapeCells(shape: keyof typeof SHAPE_CELL_OFFSETS): PieceCell[] {
    return SHAPE_CELL_OFFSETS[shape].map(c => ({ ...c, value: 1 as const }))
  }

  it('N317R-S-06: スポーン非重なり (L) — 縦長ユニット箱と L スポーン最上セル矩形 (160..208 × 49.8..97.8) は交わらず、分離は x (間隔 6.2773)', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    const CELL = 48
    // L ピースのスポーン幾何を実プリミティブで導出する: アンカー列は
    // pieceSpawnColumn で 2、最上セルは row = SPAWN_ROW −
    // pieceMaxDRow + minDRow = −3 の dCol 0 セル。
    const cells = shapeCells('l')
    const anchorCol = pieceSpawnColumn(5, cells, spawnColumn(5))
    const topRow = SPAWN_ROW - pieceMaxDRow(cells) + pieceMinDRow(cells)
    const topCell = cells.find(c => c.dRow === pieceMinDRow(cells))!
    const cellRect = {
      x0: layout.boardX + (anchorCol + topCell.dCol) * CELL,
      x1: layout.boardX + (anchorCol + topCell.dCol + 1) * CELL,
      y0: layout.boardY + topRow * CELL,
      y1: layout.boardY + (topRow + 1) * CELL,
    }
    expect(cellRect.x0).toBeCloseTo(160, 10)
    expect(cellRect.x1).toBeCloseTo(208, 10)
    expect(cellRect.y0).toBeCloseTo(49.8, 1)
    expect(cellRect.y1).toBeCloseTo(97.8, 1)
    // ユニット箱 (N317R-S-02 と同じ 214.2773..420 × 8..87.9)。
    const unitBox = { x0: 214.2773, x1: 420, y0: 8, y1: 87.9 }
    const intersects =
      cellRect.x0 < unitBox.x1 &&
      cellRect.x1 > unitBox.x0 &&
      cellRect.y0 < unitBox.y1 &&
      cellRect.y1 > unitBox.y0
    expect(intersects).toBe(false)
    // 分離は x 方向: セル右端 208 < ユニット左端 214.2773 (間隔 6.2773)。
    expect(cellRect.x1).toBeLessThan(unitBox.x0)
    expect(unitBox.x0 - cellRect.x1).toBeCloseTo(6.2773, 4)
  })

  it('N317R-S-07: スポーン頂点の全面確認 — single / domino / straight のスポーン頂点 y = 97.8 に対しユニット下端 87.9 ≤ 97.8 − 9', () => {
    const layout = singleLayout('portrait', BOARD_W, BOARD_H)
    const CELL = 48
    const unitBottom = SCORE_TOP_PX + nixieHeightOfSingle() * 0.85
    expect(unitBottom).toBeCloseTo(87.9, 10)
    for (const shape of ['single', 'domino', 'straight'] as const) {
      const cells = shapeCells(shape)
      const topRow = SPAWN_ROW - pieceMaxDRow(cells) + pieceMinDRow(cells)
      const topY = layout.boardY + topRow * CELL
      expect(topY).toBeCloseTo(97.8, 1)
      expect(unitBottom).toBeLessThanOrEqual(topY - 9)
      expect(topY - unitBottom).toBeCloseTo(9.9, 1)
    }
  })
})

describe('layout: titleMenuImageScale の fit cap (Issue #319)', () => {
  // 英語 CHALLENGE 行の実寸 (title-menu-en-problem.png、852×195)。
  const TEX_W = 852
  const TEX_H = 195

  it('QA319-19a: 左最小余白は 8px で、表示幅上限は viewW − 右マージン 8 − 左最小余白 8 = viewW − 16 (標準ビューでは 縦長 404 / 横長 784)', () => {
    expect(TITLE_MENU_LEFT_MIN_MARGIN_PX).toBe(8)
    expect(TITLE_MENU_RIGHT_MARGIN_PX).toBe(8)
    expect(titleMenuImageMaxDisplayWidthPx(420)).toBe(404)
    expect(titleMenuImageMaxDisplayWidthPx(800)).toBe(784)
    expect(titleMenuImageMaxDisplayWidthPx(360)).toBe(344)
  })

  it('QA319-19b: 標準ビュー (縦長 420 / 横長 800) では CHALLENGE 行の scale は高さ基準のまま 1.0 倍 (縦長 84/195 / 横長 88/195) で、表示幅は上限未満 (fit cap 非発動 = 従来と同一表示)', () => {
    // 縦長: 高さ基準の表示幅 852×84/195 ≈ 367.02 < 上限 404。
    expect(titleMenuImageScale(TEX_W, TEX_H, 84, 420)).toBe(84 / 195)
    expect(TEX_W * titleMenuImageScale(TEX_W, TEX_H, 84, 420)).toBeCloseTo(
      367.02,
      2
    )
    // 横長: 高さ基準の表示幅 852×88/195 ≈ 384.49 < 上限 784。
    expect(titleMenuImageScale(TEX_W, TEX_H, 88, 800)).toBe(88 / 195)
    expect(TEX_W * titleMenuImageScale(TEX_W, TEX_H, 88, 800)).toBeCloseTo(
      384.49,
      2
    )
  })

  it('QA319-19c: ビュー幅 360 (縦長) では fit cap が発動し、scale = 上限 344/852 ≈ 0.4038 (高さ基準 84/195 に対する縮小率 ≈0.9373)、表示幅は上限ちょうど 344px で、右マージン 8px を引いた左端が左最小余白 8px に収まる', () => {
    const scale = titleMenuImageScale(TEX_W, TEX_H, 84, 360)
    expect(scale).toBeCloseTo(344 / 852, 10)
    expect(scale).toBeCloseTo(0.4038, 4)
    // 高さ基準スケールに対する縮小率: (344/852) / (84/195) ≈ 0.9373。
    expect(scale / (84 / 195)).toBeCloseTo(0.9373, 4)
    // 表示幅は上限ちょうど、表示高さは 195×344/852 ≈ 78.73px。
    expect(TEX_W * scale).toBeCloseTo(344, 10)
    expect(TEX_H * scale).toBeCloseTo(78.73, 2)
    // 左端 (ビュー左上原点) = viewW − 右マージン − 表示幅 = 360−8−344 = 8。
    const leftEdge = 360 - TITLE_MENU_RIGHT_MARGIN_PX - TEX_W * scale
    expect(leftEdge).toBeCloseTo(TITLE_MENU_LEFT_MIN_MARGIN_PX, 10)
  })

  it('QA319-19d: 境界 — 高さ基準の表示幅が上限とちょうどのとき scale は高さ基準と一致し、上限が 1px 狭いと cap 側が効き、1px 広いと高さ基準に戻る (合成寸法: テクスチャ 400×100 / 表示高 50 → 高さ基準幅 200、上限 = viewW − 16)', () => {
    // viewW 216: 上限 200 = 高さ基準幅 200 ちょうど → scale 0.5 (両式一致)。
    expect(titleMenuImageMaxDisplayWidthPx(216)).toBe(200)
    expect(titleMenuImageScale(400, 100, 50, 216)).toBe(0.5)
    // viewW 215: 上限 199 < 200 → cap が効いて scale = 199/400 = 0.4975。
    expect(titleMenuImageScale(400, 100, 50, 215)).toBeCloseTo(199 / 400, 10)
    expect(400 * titleMenuImageScale(400, 100, 50, 215)).toBeCloseTo(199, 10)
    // viewW 217: 上限 201 > 200 → 高さ基準 0.5 のまま (cap 非発動)。
    expect(titleMenuImageScale(400, 100, 50, 217)).toBe(0.5)
  })

  it('QA319-19e: 退化ガード — 上限幅が 0 以下になるビュー幅 (viewW ≤ 16) では cap を無効化し、高さ基準の scale が返る (ガードが無いと scale は 0 以下になる)', () => {
    // viewW 16: 上限 0 ちょうど → 高さ基準 0.5。
    expect(titleMenuImageMaxDisplayWidthPx(16)).toBe(0)
    expect(titleMenuImageScale(400, 100, 50, 16)).toBe(0.5)
    // viewW 8 / 0: 上限は負になるが、返るのは高さ基準 0.5 のまま。
    expect(titleMenuImageScale(400, 100, 50, 8)).toBe(0.5)
    expect(titleMenuImageScale(400, 100, 50, 0)).toBe(0.5)
  })
})

describe('layout: rowHitWidthPx の判定幅原則 (Issue #340)', () => {
  it('QA340-L01: 表示幅 519 (下限 520 未満) では下限 520 が勝つ', () => {
    expect(rowHitWidthPx(520, 519)).toBe(520)
  })

  it('QA340-L02: 表示幅 520 (下限ちょうど) では 520 (境界)', () => {
    expect(rowHitWidthPx(520, 520)).toBe(520)
  })

  it('QA340-L03: 表示幅 521 (下限超) では表示幅 521 へ広がる', () => {
    expect(rowHitWidthPx(520, 521)).toBe(521)
  })

  it('QA340-L04: 浮動小数境界 — 519.999 では下限 520、520.001 では表示幅そのまま', () => {
    expect(rowHitWidthPx(520, 519.999)).toBe(520)
    expect(rowHitWidthPx(520, 520.001)).toBe(520.001)
  })

  it('QA340-L05: 表示幅 0 (テクスチャ欠落・計測不能) では下限を返す', () => {
    expect(rowHitWidthPx(520, 0)).toBe(520)
  })

  it('QA340-L06: 表示幅が負 (-1) では下限を返す', () => {
    expect(rowHitWidthPx(520, -1)).toBe(520)
  })

  it('QA340-L07: 表示幅 NaN では下限を返す', () => {
    expect(rowHitWidthPx(520, Number.NaN)).toBe(520)
  })

  it('QA340-L08: 表示幅 ±Infinity では下限を返す', () => {
    expect(rowHitWidthPx(520, Number.POSITIVE_INFINITY)).toBe(520)
    expect(rowHitWidthPx(520, Number.NEGATIVE_INFINITY)).toBe(520)
  })

  it('QA340-L09: 下限 140 でも 139/140/141 → 140/140/141 (下限は定数決め打ちでない)', () => {
    expect(rowHitWidthPx(140, 139)).toBe(140)
    expect(rowHitWidthPx(140, 140)).toBe(140)
    expect(rowHitWidthPx(140, 141)).toBe(141)
  })

  it('QA340-L10: Result 実測ケース — rowHitWidthPx(520, 1257×88/195) ≈ 567.2615', () => {
    expect(rowHitWidthPx(520, (1257 * 88) / 195)).toBeCloseTo(567.2615, 4)
    expect(rowHitWidthPx(520, (1257 * 88) / 195)).toBeCloseTo(
      (1257 * 88) / 195,
      10
    )
  })
})

describe('layout: あそびかた入口行とあそびかた画面 (Issue #365)', () => {
  // 土台の実測値 (titleLayout の既存ピン TC-85-L-10 / L-11 と同じ定数):
  //   landscape (800×650): menuStartY 87 / ピッチ 60 / menuHitWidth 320
  //   portrait  (420×740): menuStartY 125 / ピッチ 62 / menuHitWidth 320
  // あそびかた行はスタック先頭行の 1.5 ピッチ上 (GAP 比 1.5)。

  it('TC365-L01: titleHowtoRowCenterY は landscape・セーブなしで −3 (87 − 60×1.5、先頭行は「シングル」)', () => {
    expect(titleHowtoRowCenterY(titleLayout(800, 650), false)).toBe(-3)
  })

  it('TC365-L02: titleHowtoRowCenterY は landscape・セーブありで −63 ((87−60) − 60×1.5、先頭行は「つづきから」)', () => {
    expect(titleHowtoRowCenterY(titleLayout(800, 650), true)).toBe(-63)
  })

  it('TC365-L03: titleHowtoRowCenterY は portrait・セーブなしで 32 (125 − 62×1.5)', () => {
    expect(titleHowtoRowCenterY(titleLayout(420, 740), false)).toBe(32)
  })

  it('TC365-L04: titleHowtoRowCenterY は portrait・セーブありで −30 ((125−62) − 62×1.5)', () => {
    expect(titleHowtoRowCenterY(titleLayout(420, 740), true)).toBe(-30)
  })

  it('TC365-L05: TITLE_HOWTO_ROW_GAP_PITCH_RATIO は 1.5 に固定される (値ピン)', () => {
    expect(TITLE_HOWTO_ROW_GAP_PITCH_RATIO).toBe(1.5)
  })

  it('TC365-L06: あそびかた行の中心は BEST 読み出し中心の 0.5 ピッチ上 (関係ピン、continue 両方・両向き)', () => {
    for (const [w, h] of [
      [800, 650],
      [420, 740],
    ] as const) {
      const layout = titleLayout(w, h)
      for (const cont of [false, true]) {
        expect(titleHowtoRowCenterY(layout, cont)).toBeCloseTo(
          titleBestReadoutPosition(layout, cont).centerY -
            layout.menuLineHeight * 0.5,
          10
        )
      }
    }
  })

  it('TC365-L07: howtoLayout(800, 650) の全フィールドが実値で固定される (パネル 752×602 / 図は高さ拘束 409.5×546)', () => {
    // 手計算: パネル = ビュー − 余白 24×2 → 752×602 (左上 −376, −301)。
    // 図の可用域 = パネル − パディング 28×2 → 696×546。
    // 3:4 収納は高さ律速: 546 × (2304/3072) = 409.5、図 左上 (−204.75, −273)。
    // Back = 左上マージン基準: (−400+8, −325+8) = (−392, −317)。
    expect(howtoLayout(800, 650)).toEqual({
      mode: 'landscape',
      viewW: 800,
      viewH: 650,
      panelX: -376,
      panelY: -301,
      panelWidth: 752,
      panelHeight: 602,
      diagramX: -204.75,
      diagramY: -273,
      diagramWidth: 409.5,
      diagramHeight: 546,
      backX: -392,
      backY: -317,
    })
  })

  it('TC365-L08: howtoLayout(420, 740) の全フィールドが実値で固定される (パネル 372×692 / 図は幅拘束 316×421.33…)', () => {
    // 手計算: パネル = 420−48 × 740−48 = 372×692 (左上 −186, −346)。
    // 可用域 = 316×636。3:4 収納は幅律速: 316 × (3072/2304) = 421.333…、
    // 図 左上 (−158, −210.666…)。Back = (−210+8, −370+8) = (−202, −362)。
    const l = howtoLayout(420, 740)
    expect(l.mode).toBe('portrait')
    expect(l.viewW).toBe(420)
    expect(l.viewH).toBe(740)
    expect(l.panelX).toBe(-186)
    expect(l.panelY).toBe(-346)
    expect(l.panelWidth).toBe(372)
    expect(l.panelHeight).toBe(692)
    expect(l.diagramX).toBe(-158)
    expect(l.diagramWidth).toBe(316)
    expect(l.diagramHeight).toBeCloseTo(421.3333333333, 10)
    expect(l.diagramY).toBeCloseTo(-210.6666666667, 10)
    expect(l.backX).toBe(-202)
    expect(l.backY).toBe(-362)
  })

  it('TC365-L09: 図の拘束は viewH=650 固定で viewW 513 / 513.5 / 514 の境界で幅拘束→一致→高さ拘束へ切り替わる', () => {
    // 可用高は常に 650−48−56 = 546。幅拘束と高さ拘束が一致するのは
    // 可用幅 = 546×3/4 = 409.5 のとき、すなわち viewW = 409.5+48+56 = 513.5。
    const w513 = howtoLayout(513, 650)
    expect(w513.diagramWidth).toBe(409)
    expect(w513.diagramHeight).toBeCloseTo((409 * 4) / 3, 10)
    expect(w513.diagramHeight).toBeLessThan(546)
    const w5135 = howtoLayout(513.5, 650)
    expect(w5135.diagramWidth).toBeCloseTo(409.5, 10)
    expect(w5135.diagramHeight).toBeCloseTo(546, 10)
    const w514 = howtoLayout(514, 650)
    expect(w514.diagramHeight).toBeCloseTo(546, 10)
    expect(w514.diagramWidth).toBeCloseTo(409.5, 10)
    expect(w514.diagramWidth).toBeLessThan(410)
  })

  it('TC365-L10: 図は両向きとも対パネル可用域 (パディング内側) に収まり、3:4 比を保つ', () => {
    for (const [w, h] of [
      [800, 650],
      [420, 740],
    ] as const) {
      const l = howtoLayout(w, h)
      const availW = l.panelWidth - HOWTO_DIAGRAM_PADDING_PX * 2
      const availH = l.panelHeight - HOWTO_DIAGRAM_PADDING_PX * 2
      expect(l.diagramWidth).toBeLessThanOrEqual(availW + 1e-9)
      expect(l.diagramHeight).toBeLessThanOrEqual(availH + 1e-9)
      // どちらか一辺は可用域いっぱい (最大収納)。
      expect(
        Math.min(availW - l.diagramWidth, availH - l.diagramHeight)
      ).toBeCloseTo(0, 9)
      expect(l.diagramWidth / l.diagramHeight).toBeCloseTo(3 / 4, 12)
      // 図はパネル中央: 左上 = パネル左上 + パディング + 余り半分。
      expect(l.diagramX).toBeCloseTo(
        l.panelX + HOWTO_DIAGRAM_PADDING_PX + (availW - l.diagramWidth) / 2,
        9
      )
      expect(l.diagramY).toBeCloseTo(
        l.panelY + HOWTO_DIAGRAM_PADDING_PX + (availH - l.diagramHeight) / 2,
        9
      )
    }
  })

  it('TC365-L11: あそびかたレイアウト定数は実値で固定される (余白 24 / パディング 28 / 図シート 2304×3072)', () => {
    expect(HOWTO_PANEL_MARGIN_PX).toBe(24)
    expect(HOWTO_DIAGRAM_PADDING_PX).toBe(28)
    expect(HOWTO_DIAGRAM_WIDTH_PX).toBe(2304)
    expect(HOWTO_DIAGRAM_HEIGHT_PX).toBe(3072)
  })

  it("TC365-L12: layoutModeForScene は 'howto' を portrait 対象シーンとして扱う (縦長窓 → portrait / 横長窓 → landscape)", () => {
    expect(layoutModeForScene(420, 740, 'howto')).toBe('portrait')
    expect(layoutModeForScene(800, 650, 'howto')).toBe('landscape')
  })
})
