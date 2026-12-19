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
import {
  BEAKER_INNER,
  REFRACTION_OFFSET_X_PX,
  REFRACTION_OFFSET_Y_PX,
} from '../assets/plates'
import {
  NIXIE_DIGIT_FILAMENT_END_RATIO,
  NIXIE_GLYPH_ASPECT,
  NIXIE_PAD_X_PX,
  NIXIE_SMALL_GLYPH_HEIGHT_PX,
  nixieRowFitScale,
  nixieRowLeadingInkInsetPx,
  nixieRowTextWidthPx,
  nixieUnitLayout,
} from '../game/scoreDisplay'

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
/** Next パネルの幅 [px] (1 つ目のプレビュー 40px, DESIGN.md §4)。 */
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

/**
 * プレート写真が盤面矩形の左にはみ出す量 [px] (同上の横方向版)。
 *
 * 本番経路でも使う: {@link beakerPlateWidthPx} がプレート幅の導出に、
 * {@link contactShadowRect} が接地影の配置導出に使う。テスト / 幾何検証
 * (プレート左右端がビュー内に収まることの確認) からも参照される。
 */
export function beakerPlateLeftOverflowPx(boardWidthPx: number): number {
  return (
    (boardWidthPx * BEAKER_INNER.left) /
    (BEAKER_INNER.right - BEAKER_INNER.left)
  )
}

/** プレート写真が盤面矩形の右にはみ出す量 [px] (左版の対称)。 */
export function beakerPlateRightOverflowPx(boardWidthPx: number): number {
  return (
    (boardWidthPx * (1 - BEAKER_INNER.right)) /
    (BEAKER_INNER.right - BEAKER_INNER.left)
  )
}

/** プレート写真全体の幅 [px] (左はみ出し + 盤面幅 + 右はみ出し)。 */
export function beakerPlateWidthPx(boardWidthPx: number): number {
  return (
    beakerPlateLeftOverflowPx(boardWidthPx) +
    boardWidthPx +
    beakerPlateRightOverflowPx(boardWidthPx)
  )
}

/** 接地影の楕円の高さ [px] (Issue #79、Issue #205 で 32 → 40 に拡大)。 */
export const CONTACT_SHADOW_HEIGHT_PX = 40
/** 接地影の幅 = プレート幅 × この比率 (Issue #79、Issue #205 で 1.08 → 1.12 に拡大)。 */
export const CONTACT_SHADOW_WIDTH_RATIO = 1.12

/**
 * 接地影の矩形 (Issue #79、PlayerBoard ローカル座標、純粋関数)。
 * プレート底面 (盤面下端 + 下はみ出し) を中心線として地面に沿う。
 */
export function contactShadowRect(
  boardWidthPx: number,
  boardHeightPx: number
): { x: number; y: number; width: number; height: number } {
  const plateWidth = beakerPlateWidthPx(boardWidthPx)
  const width = plateWidth * CONTACT_SHADOW_WIDTH_RATIO
  const plateLeft = -beakerPlateLeftOverflowPx(boardWidthPx)
  const centerX = plateLeft + plateWidth / 2
  const groundY = boardHeightPx + beakerPlateBottomOverflowPx(boardHeightPx)
  return {
    x: centerX - width / 2,
    y: groundY - CONTACT_SHADOW_HEIGHT_PX / 2,
    width,
    height: CONTACT_SHADOW_HEIGHT_PX,
  }
}

export interface BackdropContext {
  /** 盤面のビュー左上原点 [px]。 */
  boardViewX: number
  boardViewY: number
  viewW: number
  viewH: number
}

/**
 * 屈折スプライトの配置 (Issue #79、純粋関数)。
 *
 * 屈折スプライトは env テクスチャ全体をステージ背景と同じ cover 変換
 * (coverScale = max(viewW/envW, viewH/envH)、中心 = ビュー中心) で表示
 * する。PlayerBoard ローカル座標 (盤面左上が原点、anchor 0 前提) で
 * 背景と位置が一致する左上位置と一様スケールを返し、最後に屈折の
 * ずらし (REFRACTION_OFFSET_X/Y_PX) を加える。
 */
export function refractionSpritePlacement(args: {
  boardViewX: number
  boardViewY: number
  viewW: number
  viewH: number
  envWidth: number
  envHeight: number
}): { x: number; y: number; scale: number } {
  const coverScale = Math.max(
    args.viewW / args.envWidth,
    args.viewH / args.envHeight
  )
  return {
    x:
      args.viewW / 2 -
      (args.envWidth * coverScale) / 2 -
      args.boardViewX +
      REFRACTION_OFFSET_X_PX,
    y:
      args.viewH / 2 -
      (args.envHeight * coverScale) / 2 -
      args.boardViewY +
      REFRACTION_OFFSET_Y_PX,
    scale: coverScale,
  }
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

/**
 * スコア表示 (Issue #83) の上端マージン [px] (ビュー左上原点)。
 * 左上の戻るボタン (Issue #134、{@link BACK_BUTTON_MARGIN_PX}) と上端を揃える。
 */
export const SCORE_TOP_PX = 8

/**
 * スコア表示のユニット右端からビュー右端までの距離 [px]
 * (Issue #83、Issue #317 で 48 → 0 に改定)。
 *
 * 寄せの基準はユニットの箱ではなく数字インクである: スコア行の
 * フィラメント芯右端は、ユニット右端から `NIXIE_PAD_X_PX` (8px、
 * `src/game/scoreDisplay.ts`) だけ内側のマージン線にアンカーされる
 * (Issue #258)。よって本値を 0 とすると、帯フィットが等倍の現行
 * ビューでは芯右端がビュー右端からちょうど 8px になり、タイトル
 * メニューのインク右端 (8px、`TITLE_MENU_RIGHT_MARGIN_PX`) と
 * 「もどる」の左マージン (8px、`BACK_BUTTON_MARGIN_PX`) と同じ
 * アプリ内標準の端マージンに揃う (改定前は 48 + 8 = 56px 内側で、
 * 数字群だけが画面右端から離れすぎていた)。
 *
 * ユニット右端に来る他の要素も 0 で問題ないことを Issue #317 で
 * 実コードから確認した:
 * - スコア行のグリフセル右端は芯右端補正 (約 7.22px) の分だけ
 *   マージン線より右に出るが、それでもユニット右端から約 0.78px
 *   内側に収まる (セル右端がビュー外へ出ることはない。インクの
 *   芯は上記のとおり 8px 内側)。スコア行の艶は行に追従し同範囲。
 * - 小表示行 (経過時間) と補助行 (残ターゲット) の右アンカー行は
 *   Issue #266 の桁中心揃えで芯がさらに内側へずれるため、芯右端は
 *   ビュー右端からそれぞれ約 10.75px / 約 11.36px になる
 *   (行同士の整列ルールは本変更では一切動かさない)。
 * - plain text フォールバックの右アンカーはユニット幅 − padX で、
 *   ユニット外へ出ない。対戦専用のアクセントバーはユニット下端の
 *   全幅帯であり、本アンカーを使うシングル / リプレイ (シングル)
 *   には付かない (対戦側は `battleNixieLayout` が P1 を間隔帯の
 *   左端、P2 をビュー右端へ置く配置であり、本定数の対象外)。
 *
 * 右上の帯の干渉も Issue #317 で確認した: 左上の「もどる」
 * (x = 8 から判定幅込みで約 121px まで) はユニット左端
 * (landscape 約 558px / portrait はスケール上限 0.85 適用後
 * 約 214.28px、{@link SINGLE_PORTRAIT_NIXIE_SCALE_MAX} 参照) に
 * 届かず、Next パネルは
 * 盤面上端 (landscape y ≈ 103.8px) から下にありユニット下端
 * (y = 102px) と重ならず、一時停止は盤面上のオーバーレイで右上の
 * 帯には常設要素が無く、問題パネル (HTML シェル) は右下固定である。
 *
 * 歴史: 48px は Issue #83 当時、ビュー右上に固定配置されていた
 * ミュートボタン (32px、本体右端から 8px マージン = 右端から 40px
 * の帯) からさらに 8px 空けた値だった。ミュートボタンは Issue #134
 * で撤去され根拠を失っていたため、Issue #317 で据え置きをやめる。
 */
export const SCORE_RIGHT_CLEARANCE_PX = 0

/**
 * 戻るボタン (Issue #134) のビュー左上からのマージン [px]。
 * スコア表示の上端 ({@link SCORE_TOP_PX}) と揃える。
 */
export const BACK_BUTTON_MARGIN_PX = 8

/**
 * 戻るボタンのタップ判定の高さ [px] (Issue #134)。
 * 導入当時は設定画面の行高 ({@link optionsLayout}) やタイトル画面の
 * portrait 行間と揃えた 46px であったが、Issue #228 でそれらの行高は
 * 横長 60px / 縦長 62px に統一された。「もどる」は 20px の
 * 素テキスト行の例外として本値を 46px のまま据え置く
 * (DESIGN.md の最小タップターゲットは 48px であり、本値はその
 * 原則からではなく、この例外としての据え置きから決めている)。
 */
export const BACK_BUTTON_ROW_HEIGHT_PX = 46

/**
 * 戻るボタンのタップ判定の幅 [px] (Issue #134)。
 *
 * ラベル「もどる」の実測幅には依存しない固定値にする (Text.width の実測は
 * canvas 計測に依存し、環境によっては例外になるため)。判定矩形は
 * ラベルローカル座標で x = 0 起点 (BackButton.ts の hitArea 参照) なので、
 * 左側の余白は無く、ラベル実幅 (全角 3 字 × 20px = 60px、共有
 * スタイルは letterSpacing 0 (Issue #198)、BackButton.ts の
 * LABEL_WIDTH_PX の導出参照) との差分約 50px の余白は実質すべて
 * 右側に付く。それでも
 * なお対戦の P1 表示 (自盤面右寄せ) や盤面には届かない幅に収める。
 */
export const BACK_BUTTON_HIT_WIDTH_PX = 110

/**
 * 戻るボタンの配置 (ビュー左上原点、純粋関数、Issue #134)。
 *
 * 戻るボタンは `app.stage` 直下のオーバーレイとしてゲーム画面
 * (シングル / 対戦) の左上にだけ表示される。返り値はボタン
 * コンテナ (BackButton) の原点であり、タップ判定行の左上隅そのもの
 * ではない。実際の判定矩形 (ビュー座標) は、コンテナ内のラベルが
 * x = LABEL_X (3px、BackButton.ts) に置かれ、その hitArea が
 * ラベルローカル座標で x = 0 起点のため、x は返り値 + 3px 〜
 * 返り値 + 3px + {@link BACK_BUTTON_HIT_WIDTH_PX} になる。y は
 * ラベルの y (= 行高の半分 23px) と hitArea の y (= -23px) が
 * 相殺するため、返り値と一致する。ビューの寸法 (横長 / 縦長) に
 * よらず左上マージンで固定する。
 */
export function backButtonPosition(): { x: number; y: number } {
  return { x: BACK_BUTTON_MARGIN_PX, y: BACK_BUTTON_MARGIN_PX }
}

/**
 * 中心原点シーン内の戻りナビゲーション要素の配置 (Issue #235)。
 *
 * リザルト / リプレイのようにシーン中心を原点とする画面では、左上の
 * 戻り要素 (BackButton) のコンテナ原点をビューの左上隅から
 * {@link BACK_BUTTON_MARGIN_PX} の位置に置く。stage 直下に置く
 * ゲーム画面の {@link backButtonPosition} (ビュー左上原点) と同じ
 * 見た目の位置になるよう、中心原点へ変換した値を返す。
 */
export function backNavPosition(
  viewW: number,
  viewH: number
): { x: number; y: number } {
  return {
    x: -viewW / 2 + BACK_BUTTON_MARGIN_PX,
    y: -viewH / 2 + BACK_BUTTON_MARGIN_PX,
  }
}

/**
 * スコア表示のアンカー点 (右上) の PlayerBoard ローカル座標 (Issue #83)。
 *
 * スコア表示はシングルの盤面 (PlayerBoard) の子として world に載るため、
 * ビュー右上の絶対位置を盤面ローカル座標へ変換して返す。盤面のビュー
 * 座標は main.ts のレイアウト再計算が動かすので、再計算のたびに本関数で
 * 引き直すことで横長 / 縦長のどちらのビューでも右上を保つ。
 * 返り値の x はユニットの右端 (= ビュー右端そのもの、Issue #317 で
 * {@link SCORE_RIGHT_CLEARANCE_PX} = 0) であり、数字インクの芯右端は
 * そこからユニット内のパディング (8px) だけ内側に来る。
 * リプレイ (シングル) も同じアンカーを使う (ReplayScene)。
 */
export function scoreDisplayAnchor(
  viewWidthPx: number,
  boardViewX: number,
  boardViewY: number
): { x: number; y: number } {
  return {
    x: viewWidthPx - SCORE_RIGHT_CLEARANCE_PX - boardViewX,
    y: SCORE_TOP_PX - boardViewY,
  }
}

/**
 * シングル表示器を「盤面上端より上の帯」に収めるためのフィット
 * スケール (純粋関数、Issue #109)。
 *
 * 表示器は上端 {@link SCORE_TOP_PX} から吊るすため、使える帯は
 * `boardTop - SCORE_TOP_PX` しかない。ユニットの自然高さ (scale 1)
 * が帯を超える場合は帯にちょうど収まるよう縮小し、帯が十分に
 * 広い場合は 1 (等倍) のままにする: `min(1, band / unitHeight)`。
 * Issue #241 で台座を撤去して自然高さは 71px になり、Issue #42 の
 * 補助行で 94px になったが、
 * landscape (帯 ≈ 95.80px) でも portrait (帯 ≈ 185.80px) でも
 * 1 のまま変わらない (台座があった頃は landscape で ≈ 0.929)。
 *
 * 退化した帯 (0 以下) では 0 を返す: 表示器は高さ 0 に潰れて
 * 見えなくなるが、帯を超えて盤面側へはみ出すより正しい、という
 * 判断でこの床に決める (実際のビュー寸法では起きない)。
 * 自然高さが 0 以下・非有限の場合も同様に 0 を返す。
 */
export function scoreDisplayFitScale(
  unitHeightPx: number,
  bandHeightPx: number
): number {
  if (!(unitHeightPx > 0) || !(bandHeightPx > 0)) return 0
  return Math.min(1, bandHeightPx / unitHeightPx)
}

/**
 * 縦長シングルのメータースケール上限 (Issue #317 追加指示、2026-12-19)。
 *
 * 縦長ビュー (420 幅) では盤面が右寄り (盤面 64..304、盤面上端 193.8)
 * で、等倍のユニット (full@1 = 242.03×94) をビュー右端 (420) へ
 * 寄せると箱が 177.97..420 × 8..102 となり、盤面右列の上空に懸かって
 * L / J のスポーン最上セル (x 160..208, y 49.8..97.8) が箱へ入る
 * (kako の実プレイ指摘: スコアが降るブロックの表示と重なって邪魔)。
 * そこで縦長シングルだけスケールに上限 0.85 を設ける。導出:
 * - ユニット左端 = 420 − 242.03×0.85 = 214.28 で、L / J スポーンの
 *   アンカー列右端 (208) から 6.28px 離れる。
 * - ユニット下端 = 8 + 94×0.85 = 87.9 で、single / domino / straight
 *   のスポーン頂点 (97.8) から 9.9px 離れる。
 * → スポーン姿勢ではどのセルもメーターの箱に入らない。
 *
 * 残存 (許容する操作隅): 空中フェーズで右壁際で意図的に回転させた
 * 場合のみ、最上セル (row −4) がメーター左端のインク (MOVES /
 * スコア) へ届きうる。一時的な操作隅として文書化のうえ許容する
 * (DESIGN.md §3 の #317 項参照)。
 */
export const SINGLE_PORTRAIT_NIXIE_SCALE_MAX = 0.85

/**
 * レイアウトモードに応じたシングルメーターのスケール上限を返す
 * (純粋関数、Issue #317 追加指示)。
 *
 * portrait のときだけ {@link SINGLE_PORTRAIT_NIXIE_SCALE_MAX}、
 * landscape は 1 (上限なし = 従来通り帯フィットのみ)。リプレイの
 * シングルは常時横長ビュー幾何 (ReplayScene は portrait 幾何を
 * 持たない) のため対象外で、本関数は使わない。
 */
export function singleNixieScaleMaxForMode(mode: LayoutMode): number {
  return mode === 'portrait' ? SINGLE_PORTRAIT_NIXIE_SCALE_MAX : 1
}

/**
 * 対戦のニキシー管スコア表示のスケール (Issue #109)。
 *
 * 対戦は盤面 2 つ + Next パネルで横幅いっぱい (コンテンツ 656px) を
 * 使うため、シングルと同じ寸法の表示器は置けない。各プレイヤーの
 * 表示 (スコア + 差分) は 0.62 倍に縮小し、経過時間は対戦全体で
 * 1 つを共有して 0.8 倍で置く。置き場所は Issue #317 の追加指示で
 * 組み替えた: 時間は 2 盤面の間隔帯の上端、P1 スコアは間隔帯、
 * P2 スコアは右帯であり、いずれも各盤面のスポーン空域の外にある
 * ({@link battleNixieLayout})。
 */
export const BATTLE_NIXIE_SCALE = 0.62
/** 対戦の共有経過時間表示のスケール (Issue #109)。 */
export const BATTLE_NIXIE_TIME_SCALE = 0.8

/** 対戦のニキシー管表示のスケール一式 (Issue #314)。 */
export interface BattleNixieScales {
  /** 各プレイヤー表示 (スコア + 差分) のスケール。 */
  score: number
  /** 共有の経過時間表示のスケール。 */
  time: number
}

/**
 * 対戦メーターの基準ステージスケール (Issue #314)。
 *
 * 対戦のメータースケール (スコア 0.62 / 経過時間 0.8) は、ステージ
 * スケールが概ね 0.8 以上の画面を想定して決めたもので、そのとき画面上の
 * スコアグリフは 40 × 0.62 × 0.8 ≈ 19.8 CSS px になる。ステージスケールが
 * それを下回るとグリフが可読性を割る大きさまで縮むため、縦長ウィンドウ
 * では {@link battleNixieScalesForStageScale} で補正する。
 */
export const BATTLE_NIXIE_REFERENCE_STAGE_SCALE = 0.8

/**
 * 対戦メーター補正のスコアスケール上限 (Issue #314、Issue #317 の
 * 追加指示で付け直し)。
 *
 * Issue #317 の組み替えでスコアユニットは帯 (間隔帯 / 右帯、ともに
 * 幅 {@link BATTLE_BOARD_GAP_PX} = 124) の中に収めることになった
 * ため、上限は 帯幅 / スコア自然幅 = 124 / 192 とする (両プレイヤー
 * 共通)。旧導出 (帯フィットで 1.0、盤面上端までの帯に下端が収まる
 * こと) は、ユニットが盤面の真上にあった旧配置のものであり廃止する。
 */
export const BATTLE_NIXIE_SCORE_SCALE_MAX = 124 / 192
/**
 * 対戦メーター補正の経過時間スケール上限 (Issue #314、Issue #317 の
 * 追加指示で付け直し)。
 *
 * 時間は間隔帯 (312..436、中心 374) に、最長文字列のインク中心が
 * 帯の中央に来るよう置く ({@link battleNixieLayout})。実描画では
 * 'time' モードの時間行は `NixieScoreDisplay.refreshTimeRow` で
 * 左アンカー (container.x = padX) に描かれ、fit 縮小は無いため、
 * 最長文字列 '10:00.000' の実インクは時間 scale t のとき
 * [箱左端 + 8t, 箱左端 + 8t + 138.0133t] である (138.0133 は
 * scale 1 でのインク幅)。上限の導出はこの実モデルによる:
 * 最長インク幅 138.0133t が帯幅 124 に左右各 4px 以上の余白を
 * 持って収まる条件は (124 − 8) / 138.0133 = 0.8405… であり、
 * 上限は 0.84 とする (0.85 では余白が 3.34px まで縮み不足する)。
 * 従来の「箱中心から対称にはみ出す」モデルによる導出と、旧配置
 * (P2 スコアインクとの間隔から決めた 0.94) はいずれも廃止する
 * (前者は実描画モデルと違い、後者は旧配置のものである)。
 *
 * 積み重ね検証 (両上限同時): 時間 + 間隔 + スコアの高さは
 * 8 + 26×0.84 + {@link BATTLE_TIME_SCORE_GAP_PX} (6) +
 * 94×(124/192) = 96.55 で、盤面上端 − 2 (101.8) の内側に収まる。
 */
export const BATTLE_NIXIE_TIME_SCALE_MAX = 0.84

/**
 * バトルで共有時間ユニットの下端と両スコアユニットの上端の間隔 [px]
 * (Issue #317 追加指示)。
 *
 * 時間とスコアは間隔帯の中で縦に積む (時間は帯の上端、P1 スコアは
 * その下) ため、行同士が視覚的に貼り付かない最小の間隔として置く。
 * 積み重ね全体の高さ検証は {@link BATTLE_NIXIE_TIME_SCALE_MAX} 側。
 */
export const BATTLE_TIME_SCORE_GAP_PX = 6

/**
 * ステージスケールに応じた対戦メーターのスケールを返す (純粋関数、
 * Issue #314)。
 *
 * 対戦は縦長ウィンドウでも 800×650 の横長ビューのまま表示するため、
 * 375×667 の縦長スマートフォンではステージスケールが 375/800 = 0.469
 * まで下がり、スコアグリフは 40 × 0.62 × 0.469 ≈ 11.6 CSS px
 * (フィラメント芯は約 8px) まで縮んで文字がかすれて読めなくなる。
 * レンダラーの解像度は devicePixelRatio 裏付けであり原因ではない:
 * 原因はユニットスケール × レターボックススケールの二重縮小である。
 *
 * 補正は縦長ウィンドウでステージスケールが基準
 * ({@link BATTLE_NIXIE_REFERENCE_STAGE_SCALE}) を下回るときだけ行い、
 * 画面上のグリフ寸法が基準時の寸法へ戻るよう基準 / 実スケールの比で
 * 拡大する。上限はチャンネルごとに別で、スコアは
 * {@link BATTLE_NIXIE_SCORE_SCALE_MAX} = 124/192 ≈ 0.6458 (帯幅 /
 * 自然幅、Issue #317 で付け直し)、経過時間は
 * {@link BATTLE_NIXIE_TIME_SCALE_MAX} = 0.84 (最長文字列のインクが
 * 間隔帯に収まる条件、Issue #317 で付け直し)。導出は各定数の
 * ドキュメント参照。機構そのもの (基準 0.8、比での拡大、縦長窓
 * のみ) は Issue #314 から不変で、Issue #317 で変えたのは上限値と
 * その導出だけである。トレードオフ: 縦長窓ではスコアグリフは
 * stage 0.469 で約 12.1 CSS px となり、#314 の水準 (18.75 CSS px)
 * より小さくなる — スポーン空域と重ならないことを優先した結果
 * である (DESIGN.md §3 の #317 項参照)。
 *
 * 縦長ウィンドウでない場合、ステージスケールが非有限・0 以下・基準以上
 * の場合は従来のスケール ({@link BATTLE_NIXIE_SCALE} /
 * {@link BATTLE_NIXIE_TIME_SCALE}) をそのまま返すため、横長ウィンドウと
 * シングルプレイは不変である。
 */
export function battleNixieScalesForStageScale(
  stageScale: number,
  portraitWindow: boolean
): BattleNixieScales {
  if (
    !portraitWindow ||
    !Number.isFinite(stageScale) ||
    stageScale <= 0 ||
    stageScale >= BATTLE_NIXIE_REFERENCE_STAGE_SCALE
  ) {
    return { score: BATTLE_NIXIE_SCALE, time: BATTLE_NIXIE_TIME_SCALE }
  }
  const ratio = BATTLE_NIXIE_REFERENCE_STAGE_SCALE / stageScale
  return {
    score: Math.min(BATTLE_NIXIE_SCORE_SCALE_MAX, BATTLE_NIXIE_SCALE * ratio),
    time: Math.min(
      BATTLE_NIXIE_TIME_SCALE_MAX,
      BATTLE_NIXIE_TIME_SCALE * ratio
    ),
  }
}

/** 対戦のニキシー管表示のレイアウト一式 (ビュー左上原点、Issue #109)。 */
export interface BattleNixieLayout {
  /** P1 表示 (スコア + 差分) の左上。 */
  p1Score: { x: number; y: number }
  /** P2 表示 (スコア + 差分) の左上。 */
  p2Score: { x: number; y: number }
  /** 共有の経過時間表示の左上。 */
  time: { x: number; y: number }
  /** 各プレイヤー表示の寸法 [px]。 */
  scoreUnitWidth: number
  scoreUnitHeight: number
  /** 経過時間表示の寸法 [px]。 */
  timeUnitWidth: number
  timeUnitHeight: number
}

/**
 * 対戦のニキシー管表示の配置を計算する (純粋関数、Issue #109、
 * Issue #317 の追加指示で配置を組み替え)。
 *
 * 置き場所の根拠 (中心はスポーン空域との非重なり):
 * 旧配置 (各スコアは自盤面の右端へ右寄せ、時間はビュー上端中央) では
 * P1 スコア箱が自盤面のスポーン中央列と重なり、時間インクが P2 の
 * 0 列スポーン域へ届いていた (降るブロックの表示と重なって邪魔、
 * kako の実プレイ指摘 2026-12-19)。kako の指示は「容器の右端より
 * 右に飛び出せばいい」「2 人共通の時間は中央でなくていい」であり、
 * 重ならないことを最優先に、メーター帯を盤面の外の帯へ移した:
 * - 盤面は P1 72..312 / P2 436..676 ({@link battleLayout}) で、
 *   間隔帯 312..436 (124) と右帯 676..800 (124) が空き帯になる。
 * - 共有時間は間隔帯の上端に置く (y = {@link SCORE_TOP_PX})。
 *   x は箱中心ではなく「最長文字列のインク中心」基準である:
 *   'time' モードの時間行は左アンカー (container.x = padX) で
 *   fit 縮小が無いため、最長文字列 '10:00.000' の実インクは
 *   [箱左端 + 8s, 箱左端 + 8s + 138.0133s] (s = 時間スケール)
 *   となり、その中心が間隔帯の中央 (374) に来るよう箱左端を
 *   決める。旧来の箱中心配置では上限時 (s = 0.84) にインク右端が
 *   442.37 となり、間隔帯右端 (436) を超えて P2 の 0 列スポーン域
 *   (y 11.4..29.8 は空中フェーズのセル帯 7.8..55.8 の内側) へ
 *   6.4px 届いていた。実測: 基準 s = 0.8 では timeX = 312.39
 *   (インク 318.79..429.20)、上限 s = 0.84 では timeX = 309.31
 *   (インク 316.03..431.96、帯への余白 左右各 4.03px)。
 *   上限時、箱の左端 (309.31) は帯左端 (312) の外へ 2.69px 出るが、
 *   それは左パディングの透明域のみであり、グリフセルとインクは
 *   帯内にある。両盤面のスポーン空域の外である。
 * - P1 スコアは間隔帯に置く: 左端 = P1 盤面右端 (312)、
 *   y = SCORE_TOP_PX + 時間ユニット高 + {@link BATTLE_TIME_SCORE_GAP_PX}。
 *   P1 盤面の上空には何も懸からない。
 * - P2 スコアは右帯に置く: ユニット右端 = ビュー右端 (800)、
 *   y は P1 と同値で両スコア行を整列させる。P2 盤面の上空にも
 *   何も懸からない (右帯は P2 の Next パネルの張り出しの真上だが、
 *   パネルは盤面上端 (y ≈ 103.8) から下であり、積み重ねの下端は
 *   両上限同時でも 96.55 に収まる —
 *   {@link BATTLE_NIXIE_TIME_SCALE_MAX} の積み重ね検証参照)。
 * - 帰属 (どちらのスコアか) はユニット自体は変えず、各ユニットの
 *   アクセントバーと差分 (Issue #259) が担う。
 * - 左上の戻るボタン (Issue #134) とは、どのユニットも盤面左端
 *   より右の帯に収まるため重ならない。
 *
 * 残存 (許容する隅): 7 桁スコアのインクは箱左端から最大約 4.6px
 * (上限スケール時) だけ箱の左へ伸びて自盤面の上空にかかる
 * (テスト N317R-C-06 の再導出では 4.6141px、P1 のインク左端
 * 307.3859。Issue #236 / #314 で許容済みの同種の隅)。
 *
 * `scales` は Issue #314 の縦長ウィンドウ補正用で、省略時は従来の
 * スケール ({@link BATTLE_NIXIE_SCALE} / {@link BATTLE_NIXIE_TIME_SCALE})
 * で計算する (配置の組み替えはスケールによらず同じ規則)。
 */
export function battleNixieLayout(
  boardWidthPx: number,
  boardHeightPx: number,
  scales: BattleNixieScales = {
    score: BATTLE_NIXIE_SCALE,
    time: BATTLE_NIXIE_TIME_SCALE,
  }
): BattleNixieLayout {
  const battle = battleLayout(boardWidthPx, boardHeightPx)
  const scoreUnit = nixieUnitLayout(scales.score, 'score')
  const timeUnit = nixieUnitLayout(scales.time, 'time')
  // 間隔帯 = P1 盤面右端 .. P2 盤面左端。その左端と中心が配置の基準。
  const gapBandLeftPx = battle.p1BoardX + boardWidthPx
  const gapBandCenterPx = (gapBandLeftPx + battle.p2BoardX) / 2
  // 共有時間の x: 最長文字列のインクが間隔帯の中央に来る位置。
  // 時間行は左アンカー (インク左端 = 箱左端 + padX·s) で fit 縮小が
  // 無いため、箱左端は 帯中心 − padX·s − 最長インク幅 / 2 とする
  // (導出と実測値は本関数のドキュメントと
  // {@link BATTLE_NIXIE_TIME_SCALE_MAX} 参照)。
  const timeXPx =
    gapBandCenterPx -
    NIXIE_PAD_X_PX * scales.time -
    nixieRowTextWidthPx(
      '10:00.000',
      NIXIE_SMALL_GLYPH_HEIGHT_PX * scales.time
    ) /
      2
  // 両スコアは時間の下に同高で整列させる。
  const scoreYPx = SCORE_TOP_PX + timeUnit.height + BATTLE_TIME_SCORE_GAP_PX
  return {
    p1Score: {
      x: gapBandLeftPx,
      y: scoreYPx,
    },
    p2Score: {
      x: VIEW_W - scoreUnit.width,
      y: scoreYPx,
    },
    time: { x: timeXPx, y: SCORE_TOP_PX },
    scoreUnitWidth: scoreUnit.width,
    scoreUnitHeight: scoreUnit.height,
    timeUnitWidth: timeUnit.width,
    timeUnitHeight: timeUnit.height,
  }
}

/** 縦長ビューの論理サイズ (縦持ちシングルプレイ専用, Issue #75)。 */
export const PORTRAIT_VIEW_W = 420
export const PORTRAIT_VIEW_H = 740

/** レイアウトモード。ウィンドウのアスペクトで決まる。 */
export type LayoutMode = 'landscape' | 'portrait'

/** ウィンドウ寸法からレイアウトモードを判定する (縦長 = portrait)。 */
export function layoutModeForWindow(
  windowWidthPx: number,
  windowHeightPx: number
): LayoutMode {
  return windowHeightPx > windowWidthPx ? 'portrait' : 'landscape'
}

/**
 * シーン種別 (`SceneManager` の `SceneKey` と同じ値域)。
 *
 * layout.ts は純粋関数の層なので SceneManager には依存せず、文字列
 * リテラルの union として独自に定義する。値域の一致は main.ts の
 * `SceneKeySyncCheck` が型レベルで表明しており、片方だけ変えると
 * コンパイルエラーになる。
 */
export type LayoutSceneKey =
  | 'title'
  | 'single'
  | 'battle'
  | 'result'
  | 'options'
  | 'replay'
  | 'howto'

/**
 * portrait レイアウトを持つシーン (Issue #75 / #85 / #97)。
 *
 * - single: 縦フレーム盤面レイアウト (#75)
 * - title / options: 縦フレーム構図 (#85 追加スコープ)
 * - result: 縦フレーム構図 (#97 追加スコープ)
 *
 * 対戦は縦レイアウトの対象外で、縦長ウィンドウでも
 * 横長ビューのまま表示する。
 */
const PORTRAIT_SCENES: readonly LayoutSceneKey[] = [
  'single',
  'title',
  'options',
  'result',
  'howto',
]

/**
 * 実際に使うレイアウトモードを判定する (Issue #75 / #85)。
 *
 * 縦長ウィンドウで portrait になるのは {@link PORTRAIT_SCENES} の
 * シーンのみ。横長ウィンドウでは常に landscape。
 */
export function layoutModeForScene(
  windowWidthPx: number,
  windowHeightPx: number,
  sceneKey: LayoutSceneKey
): LayoutMode {
  return layoutModeForWindow(windowWidthPx, windowHeightPx) === 'portrait' &&
    PORTRAIT_SCENES.includes(sceneKey)
    ? 'portrait'
    : 'landscape'
}

/** モードに対応するビューの論理サイズ。 */
export function viewSizeForMode(mode: LayoutMode): {
  width: number
  height: number
} {
  return mode === 'portrait'
    ? { width: PORTRAIT_VIEW_W, height: PORTRAIT_VIEW_H }
    : { width: VIEW_W, height: VIEW_H }
}

export interface BoardPosition {
  x: number
  y: number
}

/**
 * 対戦の 2 盤面の間隔 [px] (Issue #75 方針4、Issue #317 の追加指示で
 * 96 → 124 に改定)。
 *
 * 旧根拠 (撤去済み ON DECK ラベルのクリアランス: 間隔 96 でパネル横の
 * 空き 84px、ラベルを置いても P2 盤面まで 22.1px) は Issue #317 で
 * 廃止する。新根拠はメーター帯の確保: 間隔を 124 にすると盤面は
 * P1 72..312 / P2 436..676 になり、コンテンツの左右マージン 72/72、
 * 間隔帯 312..436 と右帯 676..800 がともに 124 になり、両帯が
 * {@link battleNixieLayout} のメーター (時間 + P1 スコア / P2 スコア)
 * の置き場になる。これ以上広げると右帯が 124 を割り、左右マージン
 * 均等条件での最大である。コンテンツ全体 (下記 {@link battleLayout})
 * は 656px で、800px ビューに 72px ずつの左右マージンを取って
 * 中央に収まる。
 */
export const BATTLE_BOARD_GAP_PX = 124

/** 対戦のレイアウト一式 (ビュー左上原点)。 */
export interface BattleLayout {
  viewW: number
  viewH: number
  /** 2 盤面の間隔 [px]。 */
  gapPx: number
  /** P1 盤面の左上。 */
  p1BoardX: number
  /** P2 盤面の左上。 */
  p2BoardX: number
  /** 両盤面共通の上端 (下端アンカー, 方針1)。 */
  boardY: number
  /** コンテンツ全体 (P2 の Next パネルの張り出し込み) の左端。 */
  contentLeftPx: number
  /** コンテンツ全体の幅 [px]。 */
  contentWidthPx: number
}

/**
 * 対戦のレイアウトを計算する (Issue #75 方針4)。
 *
 * 中央寄せの単位は盤面だけではなく、P2 の Next パネルが盤面右端から
 * 外側へ張り出す分 (gap 12px + 幅 40px = 52px) を含めたコンテンツ
 * 全体とする。これによりペア全体が 1 つの構図としてビューの中央に
 * 置かれ、外側マージンが左右均等になる (変更前は盤面のみを中央寄せ
 * していたため、コンテンツの中心が 26px 右にずれていた)。
 * P1 の Next パネルは 2 盤面の間の空間に収まる (盤面右端から 12px、
 * パネル右端から相手盤面まで 72px、Issue #317 で間隔 124 化に追随)。
 *
 * 対戦は横長ビュー専用 (縦レイアウトの対象外)。
 */
export function battleLayout(
  boardWidthPx: number,
  boardHeightPx: number
): BattleLayout {
  const contentWidthPx =
    boardWidthPx * 2 +
    BATTLE_BOARD_GAP_PX +
    NEXT_PANEL_GAP_PX +
    NEXT_PANEL_WIDTH_PX
  const contentLeftPx = (VIEW_W - contentWidthPx) / 2
  return {
    viewW: VIEW_W,
    viewH: VIEW_H,
    gapPx: BATTLE_BOARD_GAP_PX,
    p1BoardX: contentLeftPx,
    p2BoardX: contentLeftPx + boardWidthPx + BATTLE_BOARD_GAP_PX,
    boardY: boardTopForBottomAnchor(VIEW_H, boardHeightPx),
    contentLeftPx,
    contentWidthPx,
  }
}

/** シングルプレイのレイアウト一式 (ビュー左上原点)。 */
export interface SingleLayout {
  mode: LayoutMode
  viewW: number
  viewH: number
  /** 盤面の左上。 */
  boardX: number
  boardY: number
  /**
   * Next パネルの左上 (盤面にアンカーされる要素として一体で追従)。
   *
   * nextPanelX / nextPanelY は本番コードからは未使用で、テスト /
   * 幾何検証 (パネルがビュー内に収まることの確認) のために保持している。
   */
  nextPanelX: number
  nextPanelY: number
}

/**
 * シングルプレイのレイアウトを計算する (Issue #75 方針2)。
 *
 * - landscape: 従来の 800×650 ビュー。横は盤面単体の中央寄せ、縦は
 *   下端アンカー (方針1)。
 * - portrait: 420×740 の縦フレームに「1人用として必要な領域」
 *   (盤面 + Next パネル) を 1 単位として構成する。横は盤面+Next の
 *   コンテンツ幅 (240 + 12 + 40 = 292px) を中央寄せし、プレート写真の
 *   左はみ出し (約 39.8px) を含めてもフレーム内に収まる。縦は横長と
 *   同じ下端アンカーで、盤面上端より上に空中フェーズのブロック
 *   (SPAWN_ROW 分) と余白が確保される。レターボックス縮小ではない
 *   ため、盤面は等倍のままプレイできる。
 *
 * 対戦は portrait の対象外 (横長ビューのまま表示する)。
 */
export function singleLayout(
  mode: LayoutMode,
  boardWidthPx: number,
  boardHeightPx: number
): SingleLayout {
  const { width: viewW, height: viewH } = viewSizeForMode(mode)
  const boardY = boardTopForBottomAnchor(viewH, boardHeightPx)
  const boardX =
    mode === 'portrait'
      ? (viewW - (boardWidthPx + NEXT_PANEL_GAP_PX + NEXT_PANEL_WIDTH_PX)) / 2
      : (viewW - boardWidthPx) / 2
  return {
    mode,
    viewW,
    viewH,
    boardX,
    boardY,
    nextPanelX: boardX + boardWidthPx + NEXT_PANEL_GAP_PX,
    nextPanelY: boardY,
  }
}

/**
 * タイトルロゴのドットフィールド (グリフ部) の寸法 [px] (Issue #194)。
 * 生成スクリプト (tools/make-title-assets.py) のドット格子寸法
 * (124 列 × 7 行 × セル 24px) から決まる。
 */
export const TITLE_LOGO_GLYPH_WIDTH_PX = 2976
export const TITLE_LOGO_GLYPH_HEIGHT_PX = 168

/**
 * タイトルロゴ画像のキャンバス四周の余白 [px] (Issue #194)。
 * 生成スクリプトの LOGO_PADDING_PX と一致する。ドロップシャドウと
 * グローのハローが切れないよう設けた余白で、ドットフィールドは
 * キャンバスの (PADDING, PADDING) の位置に置かれる。
 */
export const TITLE_LOGO_PADDING_PX = 64

/** タイトルロゴ画像 (title-logo.png) のキャンバス寸法 [px] (Issue #194)。 */
export const TITLE_LOGO_CANVAS_WIDTH_PX =
  TITLE_LOGO_GLYPH_WIDTH_PX + TITLE_LOGO_PADDING_PX * 2
export const TITLE_LOGO_CANVAS_HEIGHT_PX =
  TITLE_LOGO_GLYPH_HEIGHT_PX + TITLE_LOGO_PADDING_PX * 2

/**
 * タイトルロゴ画像 (title-logo.png、3104×296) の高さ / 幅の比。
 * 生成スクリプト (tools/make-title-assets.py) の出力寸法から決まる。
 * 余白込みのキャンバス全体の比であり、グリフ部の比ではない
 * (グリフ部の比は {@link TITLE_LOGO_GLYPH_ASPECT})。
 */
export const TITLE_LOGO_ASPECT =
  TITLE_LOGO_CANVAS_HEIGHT_PX / TITLE_LOGO_CANVAS_WIDTH_PX

/** タイトルロゴのグリフ部 (ドットフィールド) の高さ / 幅の比。 */
export const TITLE_LOGO_GLYPH_ASPECT =
  TITLE_LOGO_GLYPH_HEIGHT_PX / TITLE_LOGO_GLYPH_WIDTH_PX

/** タイトルロゴの左上マージン [px] (Issue #112 / #186)。 */
export const TITLE_LOGO_MARGIN_PX = 20
/**
 * タイトルメニュー (メイン段) の右マージン [px]。
 * Issue #193: ユーザーの明示指定により、メニューはロゴ (左 20px) より
 * 画面端に近い 8px とする。意図的に非対称であり、共有定数へ戻さないこと。
 */
export const TITLE_MENU_RIGHT_MARGIN_PX = 8
/** タイトルメニュー (メイン段) の下マージン [px] (Issue #112)。 */
export const TITLE_MENU_BOTTOM_MARGIN_PX = 28

/**
 * タイトルメニュー画像行の左側の最小余白 [px] (Issue #319)。
 *
 * 画像行は右端アンカー (右マージン
 * {@link TITLE_MENU_RIGHT_MARGIN_PX} = 8px) のため、幅の広い行は
 * 左端が画面外へ出うる。左側にも最低この余白を残すことを
 * {@link titleMenuImageScale} の fit cap の条件にする。値の根拠:
 * ロゴの左マージン 20px ({@link TITLE_LOGO_MARGIN_PX}) はロゴ専用の
 * 構図値でありメニュー行には転用しない。メニュー行自身の端の規則は
 * 右マージン 8px (Issue #193) であり、リザルト操作行の fit cap
 * (Issue #280、`resultReplayEnPortraitMaxDisplayWidthPx`) も
 * 「左クリアランス = 右マージン」と対称に取った先例があるため、
 * 本値も右マージンと同値の 8px とする (DESIGN.md §3 の例外表 (vi))。
 */
export const TITLE_MENU_LEFT_MIN_MARGIN_PX = 8

/**
 * タイトルメニュー画像行の表示幅上限 [px] (Issue #319)。
 *
 * 右端アンカーの行が左側の最小余白
 * ({@link TITLE_MENU_LEFT_MIN_MARGIN_PX}) を割り込まないための上限で、
 * `viewW − 右マージン − 左最小余白`。標準ビュー (横長 800 /
 * 縦長 420) では最長の英語 CHALLENGE 行 (縦長表示幅 ≈367.0px) でも
 * 上限 (縦長 404px) に届かないため、cap は発動しない。
 */
export function titleMenuImageMaxDisplayWidthPx(viewW: number): number {
  return viewW - TITLE_MENU_RIGHT_MARGIN_PX - TITLE_MENU_LEFT_MIN_MARGIN_PX
}

/**
 * タイトルメニュー画像行の表示スケール (純粋関数、Issue #319)。
 *
 * 原則は全行一律に表示高さ基準: `menuImageHeight / texHeight`
 * (landscape 88 / portrait 84)。例外は fit cap のみ: 高さ基準の
 * 表示幅が {@link titleMenuImageMaxDisplayWidthPx} を超える行だけ、
 * 表示幅が上限にちょうど収まるよう均一に縮小する (リザルト情報行の
 * Issue #275 `resultInfoRowFitScale`、リザルト操作行の Issue #280
 * `resultRowImageScale` と同種の「はみ出す場合だけ縮める」scoped
 * shrink、DESIGN.md §3 の例外表 (vi))。上限以下の行は従来式のまま
 * (計算結果も従来と等価) で、行の位置・ピッチ・タップ判定
 * (menuHitWidth) は変えない。
 *
 * 退化ガード: 上限幅が 0 以下になるビュー幅 (viewW ≤ 16) では
 * cap を無効化し、高さ基準の scale をそのまま返す。
 *
 * 発動例: 英語 CHALLENGE (852×195) は縦長では高さ基準で
 * 852 × 84/195 ≈ 367.0px 幅になり、ビュー幅 375px では左端が
 * 画面端にちょうど接し、360px では約 15px 画面外へ出る
 * (Issue #319 で PROBLEM 716px 幅から広がった退行)。ビュー幅
 * 360px では上限 344px が効き、スケールは 344/852 ≈ 0.4038
 * (高さ基準 84/195 ≈ 0.4308 に対する縮小率 ≈0.9373、表示高さ
 * ≈78.7px) になって左端が左最小余白 8px の位置に収まる。
 */
export function titleMenuImageScale(
  texWidth: number,
  texHeight: number,
  menuImageHeight: number,
  viewW: number
): number {
  const heightScale = menuImageHeight / texHeight
  const maxDisplayWidth = titleMenuImageMaxDisplayWidthPx(viewW)
  // 退化ガード: 上限幅が 0 以下になるビュー幅 (viewW ≤ 16) では
  // cap 側の scale が 0 以下になり行が潰れてしまうため、cap を
  // 無効化して高さ基準の scale を返す (実在ビューでは到達しないが、
  // 純粋関数の防御として置く)。
  if (maxDisplayWidth <= 0) return heightScale
  return Math.min(heightScale, maxDisplayWidth / texWidth)
}

/**
 * 操作行のタップ判定幅 [px] (Issue #337 の原則、Issue #340 で全画面化)。
 *
 * 原則: 判定幅 = `max(その行クラスの下限, 実効表示幅)`。判定が表示より
 * 狭くならないことを保証する薄い純粋関数で、下限と実効表示幅の
 * 導出は呼び出し側が担う (画像行はテクスチャ寸法 × スケール、
 * テキスト行は実測記録の最大表示幅定数を渡す — 実物の `Text.width`
 * は読まない)。Issue #337 でタイトルメイン段の
 * 画像行 (`TitleScene.placeMenuImageEntry`) に入った式と同型であり、
 * Issue #340 で結果画面の画像行・設定画面とリプレイ画面のテキスト行
 * へ広げた際に、式の正本をここへ 1 つに切り出した (TitleScene は
 * #337 適用済みの式のままで、本関数へは寄せていない)。
 *
 * 退化ガード: 実効表示幅が有限でない / 0 以下の場合 (テクスチャ
 * 欠落、計測不能で実効表示幅が 0 になる場合)
 * は下限をそのまま返す。`max` は縮小方向には働かないため、表示幅が
 * 下限未満の行は従来幅のまま据え置かれる。
 *
 * 契約: 下限側 (`floorPx`) は内部の正の定数専用であり、本関数は
 * 下限が正であること等の妥当性を検証しない。
 */
export function rowHitWidthPx(floorPx: number, displayWidthPx: number): number {
  if (!Number.isFinite(displayWidthPx) || displayWidthPx <= 0) return floorPx
  return Math.max(floorPx, displayWidthPx)
}

/**
 * タイトル画面のレイアウト一式 (Issue #85 追加スコープ、Issue #99 で
 * 全面表示＋オーバーレイ単一機構へ移行、Issue #112 で再構成)。
 *
 * 座標は TitleScene ローカル座標 (中心 = 画面中心) で返す。
 * 受け取った実際のビュー寸法 (viewW / viewH) から構図を決める
 * (縦長 = portrait、`layoutModeForWindow` と同じ規則)。
 *
 * Issue #112 の構図 (承認済み合成図):
 * - ロゴは LED ドットマトリクス画像 1 点を左上に浮かせる
 *   (左上隅から {@link TITLE_LOGO_MARGIN_PX} のマージン)。
 *   中央のヒーロービーカーとテキストロゴ組は廃止した (Issue #113)。
 * - メイン段メニューは画像行を右下に積み、右端で揃える
 *   (右マージン {@link TITLE_MENU_RIGHT_MARGIN_PX} = 8px — ロゴの左
 *   マージン 20px より端に近い非対称配置、Issue #193、最終行の下端は
 *   下マージン {@link TITLE_MENU_BOTTOM_MARGIN_PX})。常設行は
 *   シングル / バトル / 問題 / 設定の 4 行で (問題は Issue #187)、
 *   「つづきから」は先頭行の 1 行上に同じピッチで現れる
 *   (常設行は動かない、Issue #133)。
 * - 選択段 (モード / 難易度 / はじめる) は従来通りの素テキスト行で、
 *   行間 (setupLineHeight) は Issue #228 でメイン段の行間と同一にした。Issue #224 で選択段は
 *   右下へ移り下端アンカーになった: 最終の操作行「はじめる」の中心を
 *   下マージン基準に置き、先頭行 (setupStartY) はそこから逆算する
 *   (setupStartY フィールドのドキュメント参照)。Issue #201 の
 *   追加間隔 ({@link SETUP_START_GAP_PX}) は難易度→はじめる の間に
 *   保つ。「もどる」は Issue #224 で段の行スタックから外れた左上の
 *   独立要素であり、{@link titleBackPosition} が配置する
 *   (問題段の「もどる」も同じ要素・同じ配置)。
 * 全面写真の cover 計算はこの viewW / viewH を使うため、
 * どのビュー寸法でも写真がビュー全体を覆う。
 */
export interface TitleLayout {
  mode: LayoutMode
  viewW: number
  viewH: number
  /**
   * ロゴのグリフ部の左上 x (左端アンカー、Issue #194)。
   * スプライト自体の左上は余白の分だけここから左へずれる
   * ({@link titleLogoSpritePlacement} 参照)。
   */
  logoX: number
  /** ロゴのグリフ部の左上 y (上端アンカー、Issue #194)。 */
  logoY: number
  /** ロゴのグリフ部の表示幅 [px] (キャンバス全体の幅ではない、Issue #194)。 */
  logoWidth: number
  /**
   * ロゴのグリフ部の表示高さ [px] (= logoWidth × TITLE_LOGO_GLYPH_ASPECT)。
   * TitleScene は {@link titleLogoSpritePlacement} からスケールを導く
   * ため生産コードの消費者は無く、レイアウト契約としてテスト/
   * 将来利用のために保持する。
   */
  logoHeight: number
  /** メイン段メニュー行の右端 x (右寄せアンカー)。 */
  menuRightX: number
  /** メイン段メニュー先頭項目 (シングル) の中心 y。 */
  menuStartY: number
  /**
   * 選択段の行バンドの右端 x (Issue #224)。
   * メイン段メニューと同じ右マージン ({@link TITLE_MENU_RIGHT_MARGIN_PX})
   * で、行バンド (ヒット幅 620px) はこの右端から左へ張る。
   */
  setupRightX: number
  /** メイン段メニュー行間 (= タップ判定の行高) [px]。 */
  menuLineHeight: number
  /** メイン段メニュー画像の表示高さ [px] (幅は画像比で決まる)。 */
  menuImageHeight: number
  /** メイン段メニューのタップ判定幅 [px] (右端から左へ)。 */
  menuHitWidth: number
  /**
   * 選択段の先頭項目の中心 y (landscape 127 / portrait 167)。
   *
   * Issue #224 で選択段は右下へ移り、下端アンカーになった:
   * 最終の操作行「はじめる」(行 2) の中心が
   * `viewH/2 − TITLE_MENU_BOTTOM_MARGIN_PX − setupLineHeight/2`
   * (landscape 267 / portrait 311) に来るよう、先頭行を逆算した値。
   * 「はじめる」直前の追加間隔 ({@link SETUP_START_GAP_PX}) は
   * 従来通り行 1→2 の間に保つ。「もどる」は Issue #224 で段の
   * 行スタックから外れ、左上の独立要素になった
   * ({@link titleBackPosition})。
   */
  setupStartY: number
  /** 選択段の行間 (= タップ判定の行高) [px]。Issue #228 でメイン段の行間と同一にした。 */
  setupLineHeight: number
  /**
   * 「はじめる」行の直前に挿入する追加の縦間隔 [px] (Issue #201)。
   * {@link SETUP_START_GAP_PX} と同値。
   */
  setupStartGapPx: number
}

/**
 * 選択段で「難易度」行と「はじめる」行の間に挿入する追加の縦間隔 [px]
 * (Issue #201)。
 *
 * 選択段の行ピッチ (Issue #228 以降はメイン段と同じ横長 60 / 縦長 62)
 * の約 1/3 にあたる 20px とし、
 * 「はじめる」を行群 (モード / 難易度) から視覚的に切り離す。行の
 * タップ判定の高さは setupLineHeight のまま変えないため、この間隔は
 * 難易度行と「はじめる」行の判定の間の死域になる (意図通り)。
 */
export const SETUP_START_GAP_PX = 20

/**
 * 選択段で追加間隔が入る最初の行の添字 (Issue #201)。
 * 0=モード, 1=難易度, 2=はじめる。添字 3 は Issue #224 以前の
 * 「もどる」行の名残で、現行の行スタックには存在しない
 * ({@link setupRowCenterY} のドキュメント参照)。
 */
export const SETUP_START_ROW_INDEX = 2

/**
 * 選択段の行の中心 y を返す (純粋関数、Issue #201)。
 *
 * 行 0 / 1 は `setupStartY + rowIndex × setupLineHeight` の従来位置、
 * 行 2 (はじめる) 以降は {@link SETUP_START_GAP_PX} 分だけ下へずれる。
 * そのため 難易度→はじめる の中心間距離はピッチ + gap になる。
 * TitleScene の構築時と `applyLayout` の両方がこの関数を共用する。
 *
 * 行 3 は Issue #224 で行スタックから外れた「もどる」の旧位置であり、
 * 生産コードに消費者はいない (「もどる」は {@link titleBackPosition}
 * が配置する)。index 3 の値はレイアウト契約として TC-201-L-02 が
 * pin するのみである。
 */
export function setupRowCenterY(
  layout: Pick<
    TitleLayout,
    'setupStartY' | 'setupLineHeight' | 'setupStartGapPx'
  >,
  rowIndex: number
): number {
  return (
    layout.setupStartY +
    rowIndex * layout.setupLineHeight +
    (rowIndex >= SETUP_START_ROW_INDEX ? layout.setupStartGapPx : 0)
  )
}

/**
 * タイトル画面のレイアウトを計算する (純粋関数、Issue #99 / #112)。
 *
 * 選択段は Issue #224 で下端アンカーになった: 最終の操作行
 * 「はじめる」(行 2) の中心を下マージン基準に置き、setupStartY は
 * そこから行ピッチ 2 つ分 + Issue #201 の追加間隔だけ上へ逆算した
 * 先頭行 (行 0) の中心である (landscape 127 / portrait 167)。
 */
export function titleLayout(viewW: number, viewH: number): TitleLayout {
  const mode = layoutModeForWindow(viewW, viewH)
  const portrait = mode === 'portrait'
  const menuLineHeight = portrait ? 62 : 60
  // 選択段の行ピッチもメイン段と同一にする (Issue #228: 選択段は
  // メイン段とそっくり。行の文字サイズが OPERABLE_FONT_SIZE_PX に
  // なったため、ピッチがメイン段未満だと行同士が重なる)。
  const setupLineHeight = menuLineHeight
  const logoWidth = portrait
    ? viewW - TITLE_LOGO_MARGIN_PX * 2
    : Math.min(600, viewW - TITLE_LOGO_MARGIN_PX * 2)
  // メイン段は下端アンカー: 最終行 (設定) の中心を先に決め、
  // 先頭行 (シングル) は 3 行分上になる (Issue #187 で問題行を追加し
  // 常設行は シングル / バトル / 問題 / 設定 の 4 行になった)。
  const lastRowCenterY =
    viewH / 2 - TITLE_MENU_BOTTOM_MARGIN_PX - menuLineHeight / 2
  // 選択段も下端アンカー (Issue #224): 最終の操作行「はじめる」
  // (行 2) の中心をメイン段と同じ下マージン基準に置き、先頭行は
  // 行ピッチ 2 つ分 + 追加間隔 (SETUP_START_GAP_PX) だけ上になる。
  const startRowCenterY =
    viewH / 2 - TITLE_MENU_BOTTOM_MARGIN_PX - setupLineHeight / 2
  return {
    mode,
    viewW,
    viewH,
    logoX: -viewW / 2 + TITLE_LOGO_MARGIN_PX,
    logoY: -viewH / 2 + TITLE_LOGO_MARGIN_PX,
    logoWidth,
    logoHeight: logoWidth * TITLE_LOGO_GLYPH_ASPECT,
    menuRightX: viewW / 2 - TITLE_MENU_RIGHT_MARGIN_PX,
    menuStartY: lastRowCenterY - 3 * menuLineHeight,
    menuLineHeight,
    menuImageHeight: portrait ? 84 : 88,
    menuHitWidth: 320,
    setupRightX: viewW / 2 - TITLE_MENU_RIGHT_MARGIN_PX,
    setupStartY: startRowCenterY - 2 * setupLineHeight - SETUP_START_GAP_PX,
    setupLineHeight,
    setupStartGapPx: SETUP_START_GAP_PX,
  }
}

/**
 * ロゴ下端とタイトル画面「もどる」行の間の間隔 [px] (Issue #224)。
 */
export const TITLE_BACK_GAP_PX = 12

/**
 * タイトル画面の「もどる」行の配置 (中心原点座標、純粋関数、Issue #224)。
 *
 * 選択段・問題段の「もどる」は行スタックから外した独立要素で、
 * 全画面共通の例外として左上に置く (ゲーム画面の BackButton と
 * 同じ扱い)。ただしタイトル画面の左上にはロゴが居るため、x は
 * 左マージン ({@link BACK_BUTTON_MARGIN_PX}) 基準、行の中心 y は
 * ロゴのグリフ下端より {@link TITLE_BACK_GAP_PX} + 行高の半分だけ
 * 下に置き、ロゴと重ねない。返り値の x は行の左端 (ラベルは
 * 左端固定アンカーでここから右へ伸びる)。
 */
export function titleBackPosition(layout: TitleLayout): {
  x: number
  y: number
} {
  return {
    x: -layout.viewW / 2 + BACK_BUTTON_MARGIN_PX,
    y:
      layout.logoY +
      layout.logoHeight +
      TITLE_BACK_GAP_PX +
      BACK_BUTTON_ROW_HEIGHT_PX / 2,
  }
}

/**
 * タイトルロゴスプライトの配置 (純粋関数、Issue #194)。
 *
 * {@link TitleLayout} の logoX / logoY / logoWidth はグリフ部
 * (ドットフィールド) の幾何であり、画像キャンバスは四周に
 * {@link TITLE_LOGO_PADDING_PX} の余白を持つ。グリフ部が従来と
 * 同じ位置・大きさに来るよう、スプライト (anchor 0,0) のスケールは
 * グリフ幅基準で決め、左上は余白の表示分だけ左上へずらす。
 * スプライト全体の表示幅は logoWidth × (キャンバス幅 / グリフ幅)
 * になる。
 */
export function titleLogoSpritePlacement(layout: TitleLayout): {
  x: number
  y: number
  scale: number
} {
  const scale = layout.logoWidth / TITLE_LOGO_GLYPH_WIDTH_PX
  return {
    x: layout.logoX - TITLE_LOGO_PADDING_PX * scale,
    y: layout.logoY - TITLE_LOGO_PADDING_PX * scale,
    scale,
  }
}

/**
 * BEST 読み出しのニキシー管グリフ高さ [px] (Issue #45)。
 *
 * 導出: BEST はタイトルの常設の静かな読み出しであり、結果の
 * ヘッドライン読み出し (リザルト情報ブロックの 48px) ではない。
 * ニキシー家系で「静かな読み出し」の寸法はライブ表示器の小行
 * ({@link NIXIE_SMALL_GLYPH_HEIGHT_PX} = 22px、経過時間・差分の
 * 行) であり、それをそのまま使う。タイトル構図の主役 (ロゴと
 * 右下メニュー) を圧迫しない大きさに収まる。読み出し全体の幅は
 * ラベル ≈45.8px + ラベル間隔 {@link TITLE_BEST_LABEL_GAP_PX}
 * (12px) + 6 桁 (書式は `formatScoreDigits`) の行幅
 * 6 × 22 × (96/144) + 5 × 22 × 0.08 ≈ 96.8px で合計 ≈154.6px
 * になり、Issue #307 以降は右下メニュースタックの右端
 * (menuRightX) から左へこの幅だけ伸びる。横長・縦長のどちらでも
 * ロゴにもメニュー行にも触れずに収まる。
 */
export const TITLE_BEST_GLYPH_HEIGHT_PX = NIXIE_SMALL_GLYPH_HEIGHT_PX

/**
 * BEST 読み出しのラベルと数字列の間隔 [px] (Issue #45)。
 * リザルト情報ブロックではラベル–数字間隔はセル基準で ≈26px
 * あるが、あちらは右アンカーの数字列との間隔であり、こちらは
 * 左から inline に並ぶ 1 行なので、ラベルの字面の直後に数字が
 * 続いて読める 12px とする (タイトル画面フッターの要素間隔
 * gap 12px とも一致する)。
 */
export const TITLE_BEST_LABEL_GAP_PX = 12

/**
 * タイトル画面メイン段の BEST 読み出しの配置 (中心原点座標、
 * 純粋関数、Issue #45、Issue #307 で移設)。
 *
 * 記録はシングルのスコアアタックだけのものであるため、ユーザーの
 * 指示「ならスコアはシングルのすぐ上に出すべき」(2026-12-14、
 * Issue #307) により、読み出しは右下メニュースタックの先頭行の
 * すぐ上に置く。右端はメニューの右端 (layout.menuRightX) に揃え、
 * 中心 y はスタック先頭行の中心から行ピッチ 1 つ分上である。
 * 先頭行は通常は「シングル」(menuStartY) だが、再開可能なセーブが
 * あるときは「つづきから」がその 1 行上に現れる (Issue #133) ため、
 * その場合は先頭行がさらにもう 1 ピッチ上になり、読み出しも
 * それに追随して行と重ならない。返り値は読み出しの右端 x と
 * 中心 y であり、コンテナの左上は TitleScene が読み出し全体の幅と
 * グリフ高さから導く。読み出しはメイン段でのみ表示する
 * (TitleScene 側の規則)。
 */
export function titleBestReadoutPosition(
  layout: TitleLayout,
  continueAvailable: boolean
): { rightX: number; centerY: number } {
  const topRowCenterY =
    layout.menuStartY - (continueAvailable ? layout.menuLineHeight : 0)
  return {
    rightX: layout.menuRightX,
    centerY: topRowCenterY - layout.menuLineHeight,
  }
}

/**
 * あそびかた入口行とスタック先頭行の間隔 (行ピッチ比、Issue #365)。
 *
 * あそびかた行はメイン段の常設スタックには積まず、先頭行から
 * 通常の行ピッチより少し広い間隔 (約 1.5 倍) を空けて分離配置する
 * (承認済みモック)。間隔はピッチ比で持ち、向き (ピッチ 60 / 62) に
 * 追随させる。
 */
export const TITLE_HOWTO_ROW_GAP_PITCH_RATIO = 1.5

/**
 * タイトル画面メイン段のあそびかた入口行の中心 y (中心原点座標、
 * 純粋関数、Issue #365)。
 *
 * 基準はスタック先頭行: 再開可能なセーブがあるときは「つづきから」
 * 行 ({@link titleBestReadoutPosition} と同じ先頭行の定義)、無いときは
 * 「シングル」行 (menuStartY)。その中心から行ピッチ ×
 * {@link TITLE_HOWTO_ROW_GAP_PITCH_RATIO} (1.5) だけ上が入口行の
 * 中心である。BEST 読み出しのアンカー
 * ({@link titleBestReadoutPosition}) は本関数とは独立で、従来通り
 * 変えない (配置計算は互いに影響しない)。
 */
export function titleHowtoRowCenterY(
  layout: TitleLayout,
  continueAvailable: boolean
): number {
  const topRowCenterY =
    layout.menuStartY - (continueAvailable ? layout.menuLineHeight : 0)
  return topRowCenterY - layout.menuLineHeight * TITLE_HOWTO_ROW_GAP_PITCH_RATIO
}

/**
 * あそびかた図シート (howto-diagram.png) の幅 / 高さ [px] (Issue #365)。
 * 確定版アセットの実寸 (2304×3072) であり、配置計算はこの比だけを使う。
 */
export const HOWTO_DIAGRAM_WIDTH_PX = 2304
export const HOWTO_DIAGRAM_HEIGHT_PX = 3072

/**
 * あそびかた画面のパネルとビューの間の余白 [px] (Issue #365)。
 * パネルはビューの四辺からこの分だけ内側に取る。パネルの縁は広い
 * フェザーで背景へ溶けるため、この余白はパネルの輪郭ではなく
 * 図の置き場の外限として効く。
 */
export const HOWTO_PANEL_MARGIN_PX = 24

/**
 * あそびかた画面で図の周りに取るパディング [px] (Issue #365)。
 * パネル内側の四辺にこの幅を取り、残りの領域へ図を収める。
 * 図の四辺フェザー (HowToScene が実行時に掛ける) はこのパディングの
 * 内側で完結する。
 */
export const HOWTO_DIAGRAM_PADDING_PX = 28

/**
 * あそびかた画面のレイアウト一式 (Issue #365)。
 *
 * 座標は HowToScene ローカル座標 (中心 = 画面中心) で返す。
 * パネルはビュー中央に置き、四辺に {@link HOWTO_PANEL_MARGIN_PX} の
 * 余白を残す。図はパネル内側に {@link HOWTO_DIAGRAM_PADDING_PX} の
 * パディングを取り、シートの縦横比 (3:4) を保ったまま収まる最大の
 * 大きさでパネル中央に置く。「もどる」(BackButton) は全画面共通の
 * 左上マージン基準に置く。
 */
export interface HowtoLayout {
  mode: LayoutMode
  viewW: number
  viewH: number
  /** パネルの左上 x (中心原点)。 */
  panelX: number
  /** パネルの左上 y (中心原点)。 */
  panelY: number
  /** パネルの幅 [px]。 */
  panelWidth: number
  /** パネルの高さ [px]。 */
  panelHeight: number
  /** 図の左上 x (中心原点)。 */
  diagramX: number
  /** 図の左上 y (中心原点)。 */
  diagramY: number
  /** 図の表示幅 [px]。 */
  diagramWidth: number
  /** 図の表示高さ [px]。 */
  diagramHeight: number
  /** 「もどる」(BackButton) の左端 x (左上マージン基準)。 */
  backX: number
  /** 「もどる」(BackButton) の上端 y (左上マージン基準)。 */
  backY: number
}

/** あそびかた画面のレイアウトを計算する (純粋関数、Issue #365)。 */
export function howtoLayout(viewW: number, viewH: number): HowtoLayout {
  const mode = layoutModeForWindow(viewW, viewH)
  const panelWidth = viewW - HOWTO_PANEL_MARGIN_PX * 2
  const panelHeight = viewH - HOWTO_PANEL_MARGIN_PX * 2
  const availW = panelWidth - HOWTO_DIAGRAM_PADDING_PX * 2
  const availH = panelHeight - HOWTO_DIAGRAM_PADDING_PX * 2
  // シートの比 (幅:高さ = 3:4) を保ち、パディング内側へ収まる最大。
  const diagramScale = Math.min(
    availW / HOWTO_DIAGRAM_WIDTH_PX,
    availH / HOWTO_DIAGRAM_HEIGHT_PX
  )
  const diagramWidth = HOWTO_DIAGRAM_WIDTH_PX * diagramScale
  const diagramHeight = HOWTO_DIAGRAM_HEIGHT_PX * diagramScale
  return {
    mode,
    viewW,
    viewH,
    panelX: -panelWidth / 2,
    panelY: -panelHeight / 2,
    panelWidth,
    panelHeight,
    diagramX: -diagramWidth / 2,
    diagramY: -diagramHeight / 2,
    diagramWidth,
    diagramHeight,
    backX: -viewW / 2 + BACK_BUTTON_MARGIN_PX,
    backY: -viewH / 2 + BACK_BUTTON_MARGIN_PX,
  }
}

/**
 * 設定画面のレイアウト一式 (Issue #85 追加スコープ、Issue #99 で
 * 全面表示＋オーバーレイ単一機構へ移行)。
 *
 * 座標は OptionsScene ローカル座標 (中心 = 画面中心) で返す。
 * 見出しは上端から (portrait 154 / landscape 215) px の表示要素。
 * 設定行 (サウンド / 言語) は Issue #224 で右下スタックになり、
 * Issue #228 で行ピッチ・文字サイズともタイトルメインメニューと
 * 同一になった: 最下行 (言語行) の中心は下マージン基準、サウンド行は
 * その 1 ピッチ上。「もどる」行だけは全画面共通の例外として左上
 * (文字サイズも BackButton の 20px のまま)。
 */
export interface OptionsLayout {
  mode: LayoutMode
  viewW: number
  viewH: number
  /** 見出し「設定」の y。 */
  headingY: number
  /** サウンド行の中心 y。 */
  soundRowY: number
  /** 言語行の中心 y (Issue #183)。 */
  languageRowY: number
  /** もどる行の中心 y。 */
  backRowY: number
  /** 行高 (= タップ判定の高さ) [px]。設定行 (サウンド / 言語) のもの。 */
  rowHeight: number
  /**
   * もどる行の判定高さ [px] (Issue #228 レビュー修正)。
   * もどる行は BackButton 例外のため、設定行の行高ではなく
   * {@link BACK_BUTTON_ROW_HEIGHT_PX} (46) に従う (TitleScene の
   * もどる行と同じ)。
   */
  backRowHeight: number
  /**
   * 設定行バンドの右端 x (Issue #224)。
   * タイトルメニューと同じ右マージンで、各行のバンド (ヒット幅ぶん)
   * はこの右端から左へ張り、ラベルはこの右端 (rowsRightX) に
   * 右アンカーする (Issue #272。旧 #201 のバンド左端固定アンカーは廃止)。
   */
  rowsRightX: number
  /** もどる行の左端 x (Issue #224、左上マージン基準)。 */
  backX: number
}

/** 設定画面のレイアウトを計算する (純粋関数、Issue #99)。 */
export function optionsLayout(viewW: number, viewH: number): OptionsLayout {
  const mode = layoutModeForWindow(viewW, viewH)
  const portrait = mode === 'portrait'
  // 行ピッチ (= タップ判定の高さ) はタイトルメインメニューと同一に
  // する (Issue #228)。ただし「もどる」行は BackButton 例外で、
  // 中心・判定高さとも BACK_BUTTON_ROW_HEIGHT_PX (46) に従う
  // (TitleScene のもどる行と同じ。文字サイズも例外の 20px)。
  const rowHeight = portrait ? 62 : 60
  // 見出しは表示要素のため従来位置のまま (上端アンカー、Issue #224
  // でも動かさない)。
  const headingY = -viewH / 2 + (portrait ? 154 : 215)
  // 設定行は右下スタック (Issue #224): 最下行 (言語行) の中心を
  // タイトルメニューと同じ下マージン基準に置き、サウンド行は
  // 1 ピッチだけ上に置く (Issue #228 で行間もメインメニューと同一に
  // した。従来は portrait 80 / landscape 64 の独自間隔だった)。
  const languageRowY = viewH / 2 - TITLE_MENU_BOTTOM_MARGIN_PX - rowHeight / 2
  const soundRowY = languageRowY - rowHeight
  return {
    mode,
    viewW,
    viewH,
    headingY,
    soundRowY,
    languageRowY,
    // もどる行は全画面共通の例外として左上 (Issue #224):
    // BackButton と同じマージン・行高 (BACK_BUTTON_ROW_HEIGHT_PX)
    // で上端から吊るす。
    backRowY:
      -viewH / 2 + BACK_BUTTON_MARGIN_PX + BACK_BUTTON_ROW_HEIGHT_PX / 2,
    rowHeight,
    backRowHeight: BACK_BUTTON_ROW_HEIGHT_PX,
    rowsRightX: viewW / 2 - TITLE_MENU_RIGHT_MARGIN_PX,
    backX: -viewW / 2 + BACK_BUTTON_MARGIN_PX,
  }
}

/**
 * リザルト画面のレイアウト一式 (Issue #97)。
 *
 * 座標は ResultScene ローカル座標 (中心 = 画面中心) で返す。
 * landscape は従来の 800×650 構図そのまま (見出し -120 / スコア -40)。
 * portrait は 420×740 の縦フレーム全体に構図を広げる: 見出しを
 * 上部へ、スコアをその下へ、操作行グループを下半分へ縦に間隔を
 * 取って配置する (横長構図を縮小して中央に置くレターボックスでは
 * ない)。
 *
 * 操作行グループ (Issue #224 で右下化、Issue #226 で見た目統一):
 * もう一度 / 棋譜 / リプレイ再生は枠なし文字行の
 * 1 つの縦スタックであり、ここではグループの右端・最下行の下端・
 * 行ピッチだけを返す。各行の中心 y は行数に応じて
 * {@link resultRowCenterY} が最下行の下端から逆算する (行数が
 * 変わっても最下行の下端は動かない、Issue #224 の不変条件)。
 * 「タイトルへ」は Issue #235 で戻りナビゲーション級として左上
 * (BackButton 扱い) へ移り、本スタックには含まれない。
 */
export interface ResultLayout {
  mode: LayoutMode
  viewW: number
  viewH: number
  /** 見出しの y。 */
  headlineY: number
  /** スコアの y。 */
  scoreY: number
  /**
   * 操作行グループの最下行の下端 y (Issue #226)。
   * `viewH/2 − TITLE_MENU_BOTTOM_MARGIN_PX` で、行数によらず固定。
   */
  rowsBottomY: number
  /** 操作行の行ピッチ [px] (= 各行のタップ判定の高さ、{@link RESULT_ROW_PITCH_PX})。 */
  rowPitchPx: number
  /** 操作行グループの右端 x (Issue #224)。 */
  rowsRightX: number
}

/**
 * リザルト操作行の行ピッチ [px] (Issue #226、Issue #228 で改定)。
 * Issue #228 でタイトルメインメニューの行間と同一にした
 * (landscape 60)。portrait は {@link RESULT_ROW_PITCH_PORTRAIT_PX}。
 */
export const RESULT_ROW_PITCH_PX = 60

/** リザルト操作行の行ピッチ [px] (portrait、Issue #228)。 */
export const RESULT_ROW_PITCH_PORTRAIT_PX = 62

/**
 * リザルト画面のレイアウトを計算する (純粋関数)。
 *
 * portrait の見出し位置 (Issue #316): 縦フレームではライブ表示器
 * (シングル `full`、等倍) がビュー上端の帯を占める: 上端は
 * {@link SCORE_TOP_PX} (8)、ユニット高さは 94px
 * (`nixieUnitLayout(1, 'full')`) なので、中心原点では下端が
 * 8 + 94 − 740/2 = −268 になる。旧見出し (中心 −260、高さ 64px、
 * `HEADLINE_DISPLAY_HEIGHT_PX`) は矩形上端が −292 で表示器の下端へ
 * 24px 食い込み、インク同士でも見出しインク上端 (−286.2、画像内の
 * インク帯は表示高さの 5.8..58.4px) が補助行 (CHAIN / QUOTA) の
 * 下端 −268 より約 18px 上にあったため、補助行が出ているラン
 * (お題の QUOTA 等) では見出しが右上の数字に被っていた。なお
 * インク帯 5.8..58.4px は見出しアセット 4 点
 * (`result-heading-en-{cleared,gameover,lose,win}.png`、いずれも
 * 高さ 308px) の alpha チャンネル解析 (PIL で alpha > 0 の画素の
 * bounding box を取得) による実測で、全点ともインクの y 範囲は
 * 28..281px (下端は排他) で一致し、表示高さ 64px へ換算した値が
 * 5.8..58.4px になる (最悪ケース = 全点共通値)。そこで
 * 見出しと情報ブロックを一体で 40px 下げ (headlineY −220 /
 * scoreY −140)、見出し矩形の上端 (−252) と表示器下端 (−268) の
 * 間に 16px の間隔を確保した。両者を同じ量だけ動かすため、
 * 見出し下端〜情報ブロック上端の間隔 (48px) と scoreY −
 * headlineY = 80 の関係は従来通りであり、情報ブロック内部の
 * 幾何 (#228 / #245 / #271 の導出) は一切変わらない。landscape は
 * 表示器下端 (−223) と見出し上端 (−152) の間に 71px あり元から
 * 被らないため不変。対戦は土台が landscape 固定で本 portrait 値を
 * 使わない。
 */
export function resultLayout(mode: LayoutMode): ResultLayout {
  const { width: viewW, height: viewH } = viewSizeForMode(mode)
  return {
    mode,
    viewW,
    viewH,
    headlineY: mode === 'portrait' ? -220 : -120,
    scoreY: mode === 'portrait' ? -140 : -40,
    rowsBottomY: viewH / 2 - TITLE_MENU_BOTTOM_MARGIN_PX,
    rowPitchPx:
      mode === 'portrait' ? RESULT_ROW_PITCH_PORTRAIT_PX : RESULT_ROW_PITCH_PX,
    rowsRightX: viewW / 2 - TITLE_MENU_RIGHT_MARGIN_PX,
  }
}

// ----------------------------------------------------------------------
// リザルト情報ブロック (Issue #228 追加指示)
// ----------------------------------------------------------------------

/**
 * リザルト情報ブロックの行ピッチ [px] (Issue #245 で 42 → 62)。
 * 情報ブロックは見出しの下に置く表示要素で、TIME / SCORE / MOVES の
 * 3 行を全リザルト種別で同じ順序・同じ位置に並べる (統一レイアウト)。
 * ピッチはグリフ高さ {@link RESULT_INFO_GLYPH_HEIGHT_PX} (48) +
 * 行間 14px で、拡大前の行間 (42 − 30 = 12px) と同程度の間隔を保つ。
 */
export const RESULT_INFO_ROW_PITCH_PX = 62

/**
 * リザルト情報のニキシー管グリフ高さ [px] (Issue #245 で 30 → 48)。
 *
 * ユーザー指示: 「クリア時やゲームオーバー時にその下に表示されてる
 * 情報のフォントが小さすぎる」。情報ブロックは HUD のメーターでは
 * なく結果のヘッドライン読み出しであり、一目で読める大きさが要る。
 * ライブ表示の小行 (`NIXIE_SMALL_GLYPH_HEIGHT_PX` = 22) の約 2.18 倍
 * (48 / 22) とし、拡大前の 30 (小行の約 1.36 倍) から大きく引き上げた。
 * 上限側の拘束は TIME 行の幅: `M:SS.mmm` は通常グリフ換算 7.45 本 +
 * 間隔 7 個で 48px では約 265px になり、ブロック幅 320px
 * ({@link RESULT_INFO_BLOCK_WIDTH_PX}) の内側にラベル列との間隔
 * (セル基準の理論値で約 14px) を残して収まる。Issue #248 でラベル列は
 * ブロック左端の外へ {@link RESULT_INFO_LABEL_LEFT_OFFSET_PX} だけ
 * ずらしたため、セル基準の理論値ではラベル–数字間隔は約 26px になる。
 * ただし画素実測のインク間隔はこれとは別で、PR #249 の
 * スクリーンショット実測では 26px → 38px (+12px) だった。理論値と
 * 実測値が 12px ずれるのは、先頭グリフのフィラメントがセル左端より
 * 内側から始まるなど、インクがセル矩形の端まで届かないためである
 * (理論値はセル矩形基準、実測値はインク端基準)。ブロック幅は対戦
 * 配置の導出にも使うため 320 のまま変えない。
 */
export const RESULT_INFO_GLYPH_HEIGHT_PX = 48

/**
 * リザルト情報ブロック 1 プレイヤー分の幅 [px] (数字列とラベル列の
 * 基準幅)。ラベル列は Issue #248 でこの幅の左端からさらに外側
 * (左) へ {@link RESULT_INFO_LABEL_LEFT_OFFSET_PX} だけずらして
 * 置かれるため、ラベル列自体はこの幅の内側には収まっていない。
 */
export const RESULT_INFO_BLOCK_WIDTH_PX = 320

/**
 * リザルト情報ブロックのラベル列 (TIME / SCORE / MOVES のラベルと
 * 対戦のプレイヤーヘッダ) をブロック左端から左へずらす量 [px]
 * (Issue #248)。
 *
 * ユーザー指示: 「timeという文字と近すぎるので破綻しない程度に
 * 離したほうがいい」。数字側は動かせない: 対戦では末尾数字の
 * インク端と操作行「度」インクの間隔が ≈3.667px (最小 3px、
 * {@link RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX} の導出) しかなく
 * 右への余地がないため、ラベル列だけを左へずらして間隔を広げる。
 * ブロック幅 320・中心 ±172 も変えない。
 *
 * 現行の間隔 (セル基準の理論値): 最も長い TIME 行では数字が
 * 約 265px で、ブロック幅 320 − 265 = 55px がラベル + 間隔であり、
 * ラベル "TIME" の幅約 41px を引くと約 14px になる
 * ({@link RESULT_INFO_GLYPH_HEIGHT_PX} のコメント参照)。12px
 * ずらすと TIME 行のラベル–数字間隔はセル基準で約 26px になる。
 * これは画素実測のインク間隔とは別物である: PR #249 の
 * スクリーンショット実測 (シングル landscape、TIME 行) では
 * ラベル右端 → 先頭数字左端のインク間隔は 26px → 38px (+12px)
 * だった。理論値 (約 14px → 約 26px) と実測値が 12px ずれるのは、
 * 先頭グリフのフィラメントがセル左端より内側から始まるなど、
 * インクがセル矩形の端まで届かないためである。
 *
 * ずらし後の検証値:
 * - 対戦中央: P2 のラベルは中央へ 12px 寄って x = 0 から始まるが、
 *   P1 の数字インク端 (最悪で約 −20.7) とのインク間隔は約 21px
 *   あり、重ならない。
 * - 対戦 P1 のラベル左端は −344 で、landscape の半幅 400 の
 *   内側に収まる。
 * - シングル portrait はラベル左端が中心から −172 で、半幅 210 に
 *   対して 38px の余白が残る。
 */
export const RESULT_INFO_LABEL_LEFT_OFFSET_PX = 12

/**
 * 最上段のリザルト操作行アートワーク (もう一度) のうち、MOVES 行の
 * 数字帯 (Issue #245 の拡大後は scene y 91..139) と y が重なる範囲で
 * 最も右の数字に干渉するインク (「度」) の開始 x [px] (landscape)。
 *
 * 測定の出所 (Issue #228 レビュー修正 3 で再実測): 権威ある
 * スクリーンショット `20261213-228-fix3-result-battle.png`
 * (800×650、スケール 1.0) を画素実測した。レイアウト座標は
 * 画素 x − 400 (800 幅の中心)。白コアの閾値 200 / 240 の両方で
 * 一致: 数字帯内のインクは「も」+173..199 / 「う」+225..255 /
 * 「度」+327..369 の 3 塊に分かれ、右寄せ数字が右から近づく相手は
 * 「度」の +327 である。レビュー修正 2 の実測は中心オフセットに
 * −392 を使っていたため絶対座標がすべて ≈+8 ずれていた
 * (旧値 +335 は誤り)。従来の中心 ±205 (右端 +365) では MOVES の
 * 2・3 桁目が「度」の画に重なっていた、という定性的な結論は不変。
 * Issue #245 の拡大後の数字帯 (91..139) でも、スクリーンショット
 * `20261213-245-after-battle-landscape-ja.png` の画素実測で同じ
 * 3 塊 (「度」開始 +327) を再確認した: 表示中の末尾数字「1」の
 * インク端は +317 (導出値 +317.333 と一致) で間隔は 10px、
 * 数字インクと操作行インクの最小 2 次元距離は約 5.8px だった。
 */
export const RESULT_ROW_TOP_INK_START_X_PX = 327

/**
 * ニキシー数字グリフのフィラメント (発光線) インクがグリフセル幅に
 * 占める右端の比率 (最悪値、全数字共通の上限)。
 *
 * 測定の出所: グリフ原画 `src/assets/nixie-digit-*.png`
 * (96×144 共通キャンバス) を画素実測した (Issue #244 で再実測)。
 * フィラメントコア (alpha > 200 かつ R > 100) の最も右の画素は
 * 数字 4 で x = 69 (右端 = 70/96 ≈ 0.729)、数字 2・3・5〜9 は
 * x = 68 (69/96)、数字 1 は x = 52 (53/96)、数字 0 は x = 67
 * (68/96)。#244 の一様ズーム (1.4 倍) でフィラメントが枠のより
 * 多くを占めるようになったため、右端比率は旧値 63/96 から上がり、
 * 数字インクのセル内内側余白はセル幅の約 27% になった。それでも
 * 数字インクはセル右端まで届かないので、「ブロック右端が操作行
 * インク塊の x 範囲内側にあっても数字インクは交わらない」ことは
 * 引き続き成り立ち、拘束条件はブロック端ではなく数字インク端で
 * 立てる (レビュー修正 3)。
 *
 * 値の正典は `src/game/scoreDisplay.ts` の
 * `NIXIE_DIGIT_FILAMENT_END_RATIO` (Issue #258 で一本化) であり、
 * 本定数はその再エクスポートとして導出する (値は同一)。
 */
export const RESULT_INFO_DIGIT_FILAMENT_END_RATIO =
  NIXIE_DIGIT_FILAMENT_END_RATIO

/**
 * リザルト情報の数字グリフ 1 セルの幅 [px]
 * (= グリフ高さ × {@link NIXIE_GLYPH_ASPECT} = 48 × 96/144 = 32)。
 * 数字行は右寄せで、末尾グリフのセル右端がブロック右端に一致する
 * (GlyphRow の行幅は末尾セルの右端で終わる)。
 */
export const RESULT_INFO_DIGIT_CELL_WIDTH_PX =
  RESULT_INFO_GLYPH_HEIGHT_PX * NIXIE_GLYPH_ASPECT

/**
 * 右端が `blockRightXPx` の数字行について、末尾数字のフィラメント
 * インクが到達しうる最大の x [px] (純粋関数)。
 * = セル左端 (blockRight − セル幅) + セル幅 × フィラメント右端比率。
 * ブロック右端 +332 では 332 − 32 + 32×(70/96) ≈ 323.333。
 */
export function resultInfoDigitInkMaxEndXPx(blockRightXPx: number): number {
  return (
    blockRightXPx -
    RESULT_INFO_DIGIT_CELL_WIDTH_PX +
    RESULT_INFO_DIGIT_CELL_WIDTH_PX * RESULT_INFO_DIGIT_FILAMENT_END_RATIO
  )
}

/**
 * リザルト情報ブロックのラベル ("TIME") のインク右端がブロック左端
 * からどれだけ内側 (右) にあるか [px] (Issue #271 で導出)。
 *
 * 導出: PR #249 のスクリーンショット実測では、"9:59.999" の TIME 行
 * でラベル–数字のインク間隔は 38px だった。"9:59.999" の幾何は
 * 行幅 265.3px・先頭 '9' のインク内余白 28/96 × 32 ≈ 9.3px
 * (`nixieGlyphInkStartInsetPx` の実測比率) なので、数字インク開始は
 * ブロック左端 + (320 − 265.3 + 9.3) = +64.0、よってラベルインク
 * 右端は 64.0 − 38 = +26.0、すなわちブロック左端 +26px である。
 * ラベル列のセル左端はブロック左端 −12
 * ({@link RESULT_INFO_LABEL_LEFT_OFFSET_PX}) だが、拘束はセルでは
 * なくインク端で立てるため本値を使う。
 */
export const RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX = 26

/**
 * リザルト情報行フィットの基準文字列 (Issue #271)。
 *
 * ユーザー指摘: 「クリア時のタイムの分が2桁でもギリギリの幅だ
 * 3桁ははいらない。そのタイムが出たら破綻するのでは」。分が無制限に
 * 伸びる正典形式 `M:SS.mmm` (Issue #236、形式自体は変えない) では、
 * 3 桁分 ("100:00.000"、行幅 337.0px) がブロック幅 320px を超える。
 * そこで「2 桁分の最大幅までは現行表示と完全に同一 (スケール 1)」
 * を不変条件とし、基準は 2 桁分の最大文字列である本値に取る。
 * 本値の行幅は設計グリフ高さ 48 で 301.1px、その先頭インク開始は
 * ブロック左端 +28.2px で、ラベルインク右端 (+26px) とのインク
 * 間隔は約 2.2px — ユーザーの言う「ギリギリ」の実測的な姿である。
 */
export const RESULT_INFO_ROW_FIT_REFERENCE_TEXT = '99:59.999'

/**
 * 基準文字列の自然な行幅 [px] (設計グリフ高さ 48 で 301.1px)。
 * 自然幅がこれ以下の行はフィットしない (スケール 1 で従来通り)。
 */
export const RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX = nixieRowTextWidthPx(
  RESULT_INFO_ROW_FIT_REFERENCE_TEXT,
  RESULT_INFO_GLYPH_HEIGHT_PX
)

/**
 * 基準文字列におけるラベル–数字のインク間隔 [px] (約 2.2px)。
 * = (ブロック幅 − 基準行のインク・スパン) − ラベルインク右端
 * オフセット。フィット後の行はこの間隔を下回らないことが
 * {@link resultInfoRowFitScale} の拘束 (ii) である。
 */
export const RESULT_INFO_LABEL_INK_GAP_AT_REFERENCE_PX =
  RESULT_INFO_BLOCK_WIDTH_PX -
  (RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX -
    nixieRowLeadingInkInsetPx(
      RESULT_INFO_ROW_FIT_REFERENCE_TEXT,
      RESULT_INFO_GLYPH_HEIGHT_PX
    )) -
  RESULT_INFO_LABEL_INK_RIGHT_END_OFFSET_PX

/**
 * リザルト情報ブロックの 1 行に対する一様フィットスケール
 * (純粋関数、Issue #271)。
 *
 * 自然幅が基準行 ({@link RESULT_INFO_ROW_FIT_REFERENCE_TEXT}) 以下
 * の行は必ず 1 (配置・寸法は現行と完全に同一)。基準を超えた行だけ、
 * 次の 2 条件を両方満たす最大の一様スケールへ縮小する:
 * (i) フィット後の行幅 ≤ ブロック幅
 *     {@link RESULT_INFO_BLOCK_WIDTH_PX} (320px)。
 * (ii) フィット後の先頭グリフのインク開始 x が、基準行を等倍で
 *     置いたときの先頭インク開始 x 以上 (右) であること。右アンカー
 *     行ではインク開始 = 右端 − スケール × (行幅 − 先頭インク内余白)
 *     なので、この条件は スケール ≤ 基準行のインク・スパン /
 *     当該行のインク・スパン と等価であり、ラベルインクとの間隔が
 *     基準行の約 2.2px を下回らないことを保証する。
 * 拘束は (ii) が支配的である: "100:00.000" (行幅 337.0px、先頭 '1'
 * のインク内余白 36/96 × 32 = 12px) では (i) は 320/337.0 ≈ 0.950、
 * (ii) は 291.8/325.0 ≈ 0.898 となり、フィット後は幅約 302.6px・
 * グリフ高さ約 43.1px。"999:59.999" でも (ii) が支配的で
 * スケール約 0.891・幅約 300.1px・高さ約 42.8px になる。
 *
 * 対戦側の既存導出 (Issue #246 / #249) への影響: 行の右セル端は
 * ブロック右端に固定されたままで、縮小は行の左端を右へ寄せ高さを
 * 下げるだけである。末尾グリフのインク右端はセル内余白が縮む分
 * (最悪でも 32 × 26/96 × (1 − スケール) ≈ 0.9px) だけ右へ寄るが、
 * 「度」インクとの最小間隔を決める MOVES 行は最長でも "07/10"
 * (約 161px、"999" は約 104px) で基準幅に届かず決して縮小しないため
 * その導出は不変であり、中央のラベル間隔もインク基準で約 19.8px
 * 以上を保ち重ならない。
 */
export function resultInfoRowFitScale(text: string): number {
  const h = RESULT_INFO_GLYPH_HEIGHT_PX
  const naturalWidth = nixieRowTextWidthPx(text, h)
  if (naturalWidth <= RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX) return 1
  // (i) ブロック幅へ収めるスケール (既存の nixieRowFitScale の流儀)。
  const widthFit = nixieRowFitScale(naturalWidth, RESULT_INFO_BLOCK_WIDTH_PX)
  // (ii) 先頭インク開始位置のスケール: インク・スパン (行幅 − 先頭
  // インク内余白) の比。浮動小数の丸めで境界を僅かに割らないよう、
  // nixieRowFitScale と同じく 1e-9 の余裕を持たせる。
  const referenceInkSpan =
    RESULT_INFO_ROW_FIT_REFERENCE_WIDTH_PX -
    nixieRowLeadingInkInsetPx(RESULT_INFO_ROW_FIT_REFERENCE_TEXT, h)
  const inkSpan = naturalWidth - nixieRowLeadingInkInsetPx(text, h)
  const inkFit = inkSpan > 0 ? (referenceInkSpan / inkSpan) * (1 - 1e-9) : 1
  return Math.min(widthFit, inkFit)
}

/**
 * 対戦で要求する数字インク同士の最小間隔 [px]: 末尾数字の
 * フィラメントインク端と「度」インク開始の間に最低この間隔を取る。
 */
export const RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX = 3

/**
 * 対戦 2 ブロックの中央での間隔 [px]: これはブロック端同士の
 * 距離である (P2 のブロック左端 − P1 のブロック右端
 * = 2 × 中心オフセット − ブロック幅)。中心を小さくしすぎると
 * 今度は中央で P1 の数字と P2 のラベルが重なるため、オフセットには
 * 下限もある (中心 ±140 / 右端 +300 では中央の重なりが −20..+20 の
 * 40px 幅で発生することを fix3 試行で確認した)。
 * Issue #244 では中心 ±169 で 18px だったが、Issue #245 のグリフ
 * 拡大 (セル幅 20 → 32) でフィラメントのセル内内側余白が広がり、
 * 数字インク側の上限が右端 +332 (中心 ±172) へ上がったため、
 * ブロック端同士の距離は 24px になった。
 * Issue #248 後の実際のラベル間隔はこの 24px ではない: P2 のラベル
 * 左端はブロック左端 (+12) ではなく 0 (ブロック左端から
 * {@link RESULT_INFO_LABEL_LEFT_OFFSET_PX} だけ左) であるため、
 * P1 の数字列右端 (ブロック右端 −12) とのセル基準の間隔は 12px、
 * P1 の数字インク端 (最悪で約 −20.7) とのインク基準の間隔は
 * 約 20.7px であり、重ならない
 * ({@link RESULT_INFO_BATTLE_MAX_RIGHT_X_PX} の導出を参照)。
 */
export const RESULT_INFO_BATTLE_CENTER_GAP_PX = 24

/**
 * 対戦リザルト情報ブロックの右端 x [px] (landscape)。
 *
 * 導出 (レビュー修正 3 で数字インク基準に reformulate、Issue #244 で
 * グリフ再実測、Issue #245 でグリフ拡大に合わせて更新):
 * - 上限 (数字インク側): 数字インク端が「度」開始 (+327) から
 *   最小間隔 {@link RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX} (3px)
 *   以上手前に来る条件は、フィラメントのセル内内側余白
 *   (セル幅 × (1 − 比率) = 32 × 26/96 ≈ 8.667px) を使って
 *   右端 ≤ 327 − 3 + 8.667 ≈ 332.667、整数では 332。
 * - 下限 (中央間隔側): 中央間隔 20px に必要な中心
 *   ≥ (ブロック幅 + 20) / 2 = 170 (右端 ≥ 330) は上限 (332) の
 *   内側に収まるため、上限いっぱいの右端 332 (中心 ±172) を取り、
 *   中央間隔は 24px になる
 *   ({@link RESULT_INFO_BATTLE_CENTER_GAP_PX})。中央の重なりは
 *   無い (間隔は正)。
 * ブロック右端 +332 自体は「度」塊のコア x 範囲 (+327..369) の
 * 内側にあるが、拘束はブロック端ではなく数字インク端であり、
 * そちらは {@link RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX} の間隔を保つ。
 */
export const RESULT_INFO_BATTLE_MAX_RIGHT_X_PX = Math.floor(
  RESULT_ROW_TOP_INK_START_X_PX -
    RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX +
    RESULT_INFO_DIGIT_CELL_WIDTH_PX * (1 - RESULT_INFO_DIGIT_FILAMENT_END_RATIO)
)

/**
 * 対戦での実際の数字インク間隔 [px]: 「度」インク開始 −
 * 末尾数字フィラメントインクの最大到達 x
 * = 327 − 323.333 ≈ 3.667 (最悪値、数字 4 が末尾の場合)。
 * 最小間隔 {@link RESULT_INFO_BATTLE_MIN_DIGIT_INK_GAP_PX} (3px)
 * 以上は保たれる。MOVES「001」のように末尾が数字 1 (比率 53/96)
 * の場合はインク端 = 332 − 32 + 32×(53/96) ≈ +317.667 で、間隔は
 * 約 9.3px になる。
 */
export const RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX =
  RESULT_ROW_TOP_INK_START_X_PX -
  resultInfoDigitInkMaxEndXPx(RESULT_INFO_BATTLE_MAX_RIGHT_X_PX)

/**
 * 対戦リザルトのプレイヤーヘッダ (P1 / P2) 行の高さ [px]。
 * ヘッダは TIME 行の上に置く対戦専用の追加要素で、データ行
 * (TIME / SCORE / MOVES) の位置には影響しない。左右対称。
 */
export const RESULT_INFO_HEADER_HEIGHT_PX = 26

/** リザルト情報ブロック 1 プレイヤー分の配置 (中心原点座標)。 */
export interface ResultInfoBlockLayout {
  /** ブロックの中心 x。シングルは 0、対戦は左右対称の 2 位置。 */
  centerX: number
  /** プレイヤーヘッダの中心 y (シングルでは null: ヘッダ無し)。 */
  headerCenterY: number | null
  /** TIME / SCORE / MOVES 各行の中心 y (この順で固定)。 */
  rowCenterYs: [number, number, number]
}

/**
 * リザルト情報ブロックの配置を計算する (純粋関数、Issue #228)。
 *
 * 統一レイアウトの規則:
 * - データ行 (TIME / SCORE / MOVES) の中心 y は全種別で完全に同一:
 *   ブロックの上端は全種別で `scoreY` (従来のスコア行位置) に固定し、
 *   項目は TIME → SCORE → MOVES の順で共通の行ピッチで並ぶ。
 * - シングルは 1 ブロックを画面中央に置く。対戦は 2 ブロックを
 *   画面中央に対して左右対称に置く (各ブロック中心は自プレイヤーの
 *   盤面側の半分に載る水平配置)。プレイヤーヘッダ (P1 / P2) は
 *   対戦専用の追加要素として TIME 行の「上」に置き、データ行は
 *   動かさない。ヘッダの帯 (scoreY − ヘッダ高 .. scoreY) は見出し
 *   (headlineY 中心・高さ 64px) の下端との間に両向きとも 22px の
 *   間隔が残る位置である。
 * - 対戦ブロックの中心オフセットは、最上段の操作行アートワークとの
 *   干渉で決まる (Issue #228 レビュー修正 2、導出はレビュー修正 3 で
 *   数字インク基準に reformulate): ブロック右端
 *   (= 中心 + ブロック幅/2) が {@link RESULT_INFO_BATTLE_MAX_RIGHT_X_PX}
 *   以下になる最大のオフセットを取る (landscape では中心 ±172、
 *   右端 +332。拘束はブロック端ではなく数字インク端: 末尾数字の
 *   フィラメントインクは最悪でも約 +323.333 までしか届かず、「度」
 *   インク開始 +327 との間隔は約 3.7px
 *   ({@link RESULT_INFO_BATTLE_DIGIT_INK_GAP_PX})。ブロック右端
 *   +332 自体は「度」塊の x 範囲内側にある。中央については
 *   {@link RESULT_INFO_BATTLE_CENTER_GAP_PX} = 24px はブロック端
 *   同士の距離であり (Issue #245 で 18px から 24px に変化; 導出は
 *   {@link RESULT_INFO_BATTLE_MAX_RIGHT_X_PX} を参照)、Issue #248
 *   後の実際のラベル間隔は、P2 のラベル左端が 0 であるためセル
 *   基準で 12px・インク基準で約 20.7px で、重ならない。
 *   portrait では対戦リザルト自体が表示されない (対戦の
 *   土台は landscape 固定で、リザルトは土台のモードを使う) ため、
 *   幾何の規則は「ブロックがビュー幅に収まる最大のオフセット」
 *   (中心 ±50、右端 = ビュー右端 +210) とし、landscape の
 *   クリアランス規則は適用しない。なおこの「ブロックがビュー幅に
 *   収まる」はブロック本体についての規則であり、ラベル列は例外
 *   である: portrait 対戦の理論配置では P1 のラベル / ヘッダの
 *   x = −50 − 160 − 12 = −222 となり、ビュー左端 −210 を最大
 *   12px 超える。ただし上記のとおりこの組合せ (portrait × 対戦)
 *   は実表示されないため、このはみ出しは対象外とする。
 */
export function resultInfoLayout(
  layout: Pick<ResultLayout, 'mode' | 'scoreY'>,
  playerCount: number
): ResultInfoBlockLayout[] {
  const battle = playerCount >= 2
  const topY = layout.scoreY
  const { width: viewW } = viewSizeForMode(layout.mode)
  const battleCenter = Math.min(
    RESULT_INFO_BATTLE_MAX_RIGHT_X_PX - RESULT_INFO_BLOCK_WIDTH_PX / 2,
    viewW / 2 - RESULT_INFO_BLOCK_WIDTH_PX / 2
  )
  const centers = playerCount >= 2 ? [-battleCenter, battleCenter] : [0]
  return centers.map(centerX => ({
    centerX,
    headerCenterY: battle ? topY - RESULT_INFO_HEADER_HEIGHT_PX / 2 : null,
    rowCenterYs: [
      topY + RESULT_INFO_ROW_PITCH_PX / 2,
      topY + RESULT_INFO_ROW_PITCH_PX * 1.5,
      topY + RESULT_INFO_ROW_PITCH_PX * 2.5,
    ] as [number, number, number],
  }))
}

/**
 * リザルト操作行の中心 y を返す (純粋関数、Issue #226)。
 *
 * 行は上から rowIndex = 0..rowCount-1 の順 (もう一度 →
 * 棋譜 → リプレイ再生) で、最下行 (rowIndex = rowCount-1) の下端が
 * {@link ResultLayout.rowsBottomY} に一致するよう、最下行から
 * 行ピッチずつ上へ逆算する。
 */
export function resultRowCenterY(
  layout: Pick<ResultLayout, 'rowsBottomY' | 'rowPitchPx'>,
  rowIndex: number,
  rowCount: number
): number {
  return (
    layout.rowsBottomY -
    layout.rowPitchPx / 2 -
    (rowCount - 1 - rowIndex) * layout.rowPitchPx
  )
}

/**
 * リプレイ操作スタックで「棋譜」行と「前へ」行の境界にだけ入れる
 * 追加間隔 [px] (Issue #354、Issue #370 で値を改定)。
 *
 * kako の実読フィードバック (2026-12-19、Issue #354): リプレイ
 * 画面で棋譜行と前へ行が他の行間と同じ 1 ピッチで詰まって見える
 * ため、この境界だけを少し離す。当初は追加 12px (境界間隔 72px)
 * とした。
 *
 * Issue #370 (2026-12-20): kako がタイトル画面の「あそびかた」行と
 * 先頭行の間隔 (Issue #365、{@link TITLE_HOWTO_ROW_GAP_PITCH_RATIO}
 * = 1.5 ピッチ) を承認し、「リプレイ時の棋譜とその下の間隔も
 * 合わせてね」と指示したため、本境界も同じ間隔に揃える。リプレイ
 * 側のピッチは 60px 固定のため、追加間隔 30px で境界間隔は
 * 60 + 30 = 90px = 1.5 ピッチとなり、タイトル側 (横向き) と同値に
 * なる。他の境界には入れない。
 */
export const KIFU_PREV_EXTRA_GAP_PX = 30

/**
 * リプレイ操作スタックの配置 (中心原点座標、純粋関数、Issue #226)。
 *
 * 操作要素 (前へ / 一時停止・再生 / 次へ) はタイトル
 * メインメニューと同じ見た目・配置の流儀で、右下の縦スタックにする:
 * スタックの右端 = ビュー右端 − {@link TITLE_MENU_RIGHT_MARGIN_PX}、
 * 最下行 (次へ) の下端 = ビュー下端 − 下マージン、各行の中心は
 * そこから行高 (= 行ピッチ) ずつ上へ並ぶ。返り値の rowCenterYs は
 * 呼び出し側の表示順 (上→下) と同じ順序である。「タイトルへ」は
 * Issue #235 で戻りナビゲーション級として左上 (BackButton 扱い) へ
 * 移り、本スタックには含まれない。Issue #354 で、呼び出し側が
 * options を渡した場合だけ特定の境界に追加間隔を入れられる
 * (リプレイ操作スタックの棋譜→前への境界のみ。詳細は
 * {@link KIFU_PREV_EXTRA_GAP_PX} と options のコメント参照)。
 */
export function replayControlsStack(
  viewW: number,
  viewH: number,
  rowHeightPx: number,
  rowCount: number,
  options?: {
    /**
     * 追加間隔 [px] と、その間隔を入れる境界の下側の行の index
     * (Issue #354)。`extraGapBeforeIndex` より上 (index が小さい)
     * の行群だけを `extraGapPx` だけ上へずらし、境界より下の行の
     * 中心 y は従来と完全に同じに保つ (スタックは上へだけ伸びる)。
     * 境界が範囲外 (0 以下 / rowCount 以上) の場合と、options 自体を
     * 省略した場合は追加間隔なし = 従来と完全に同一の配置になる。
     * ハイライトパネルの行配置は本オプションを渡さないため不変。
     */
    extraGapPx?: number
    extraGapBeforeIndex?: number
  }
): { rightX: number; rowCenterYs: number[] } {
  const bottomY = viewH / 2 - TITLE_MENU_BOTTOM_MARGIN_PX
  const gapBefore = options?.extraGapBeforeIndex
  const extraGapPx =
    gapBefore !== undefined &&
    gapBefore > 0 &&
    gapBefore < rowCount &&
    options?.extraGapPx !== undefined &&
    Number.isFinite(options.extraGapPx) &&
    options.extraGapPx > 0
      ? options.extraGapPx
      : 0
  const rowCenterYs: number[] = []
  for (let i = 0; i < rowCount; i++) {
    rowCenterYs.push(
      bottomY -
        rowHeightPx / 2 -
        (rowCount - 1 - i) * rowHeightPx -
        (extraGapPx > 0 && gapBefore !== undefined && i < gapBefore
          ? extraGapPx
          : 0)
    )
  }
  return {
    rightX: viewW / 2 - TITLE_MENU_RIGHT_MARGIN_PX,
    rowCenterYs,
  }
}

/**
 * 全面写真 (full-bleed) の cover スケール (純粋関数)。
 *
 * テクスチャがビュー全体を覆うために必要な一様スケール
 * (= max(viewW / texW, viewH / texH))。タイトル / 設定の各シーンが
 * 自ビューの寸法で全面写真を敷く際の共通計算で、
 * シーン側はこの結果をスプライトへ反映するだけにする。
 * (リザルト画面は全面写真を持たず、ステージの backdrop を使う。)
 */
export function coverScaleForView(
  viewWidthPx: number,
  viewHeightPx: number,
  textureWidthPx: number,
  textureHeightPx: number
): number {
  return Math.max(viewWidthPx / textureWidthPx, viewHeightPx / textureHeightPx)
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

/**
 * コンテナ (ビーカー) の中心 [px] (canvas CSS px 座標系、Issue #144)。
 *
 * タップ左右判定の基準は、落下ブロックでも画面 (canvas) の中心でも
 * 盤面の中心でもなく、コンテナ = ビーカー (プレート写真) の中心で
 * ある。幾何は描画が使うものと同一: プレート幅は
 * {@link beakerPlateWidthPx}、プレート左端は盤面左端から
 * {@link beakerPlateLeftOverflowPx} だけ左、中心は
 * {@link contactShadowRect} の centerX と同じ導出 (プレート左端 +
 * プレート幅 / 2)。ビュー座標の中心を、`fallingBlockTapRect` の横
 * スケールと同じ `canvasCssWidthPx / viewWPx` で canvas CSS px へ
 * 変換する。
 *
 * 盤面幅 240px の場合: 左はみ出し ≈ 39.79px、プレート幅 ≈ 310.88px、
 * 中心は盤面左端 + 約 115.65px (盤面中心の +120px とは異なる)。
 * シングル・対戦の各盤面で共用する (対戦は P1 / P2 それぞれの盤面
 * 左端を渡す)。
 */
export function containerCenterPx(args: {
  /** 盤面の左端 [px] (ビュー左上原点)。 */
  boardViewXPx: number
  /** 盤面の幅 [px] (ビュー座標)。 */
  boardWidthPx: number
  /** ビューの論理幅 [px]。 */
  viewWPx: number
  /** canvas の CSS 幅 [px]。 */
  canvasCssWidthPx: number
}): number {
  const plateLeftPx =
    args.boardViewXPx - beakerPlateLeftOverflowPx(args.boardWidthPx)
  const centerViewPx = plateLeftPx + beakerPlateWidthPx(args.boardWidthPx) / 2
  const scaleX = args.canvasCssWidthPx / args.viewWPx
  return centerViewPx * scaleX
}

/**
 * 落下ブロックの矩形を canvas CSS px 座標系で返す (Issue #84)。
 *
 * 本関数の矩形が供給するのはタップ分類の列ストリップ (上下ゾーン)
 * の基準だけである (左右判定はコンテナ中心基準、Issue #144)。
 * ビュー座標 (論理 px) で表したブロックの位置 (列・行) を、canvas の
 * 実表示サイズに合わせてスケールする。横はビュー幅と canvas CSS 幅の
 * 比、縦はビュー高と canvas CSS 高の比がそのまま拡大率になる (canvas は
 * ビュー全体を等倍率で表示する)。
 *
 * 返り値の startPx〜endPx がブロック自身の横幅 (列ストリップ)、
 * topPx〜bottomPx がブロック自身の縦幅の範囲で、TouchManager 側は
 * この矩形を基準にタップの上下ゾーンを分類する。左右判定の基準
 * (コンテナ中心) は本関数の返り値には含めず、呼び出し側が
 * {@link containerCenterPx} で求めて矩形と合わせて provider から
 * 返す (Issue #144)。row は落下ブロックの
 * 論理 row で、空中フェーズでは SPAWN_ROW (-2) になるため topPx は
 * 負値になりうる (盤面より上空の矩形として正しい)。
 */
export function fallingBlockTapRect(args: {
  /** 盤面の左端 [px] (ビュー左上原点)。 */
  boardViewXPx: number
  /** 盤面の上端 [px] (ビュー左上原点)。 */
  boardViewYPx: number
  /** 落下ブロックの列インデックス (0..cols-1)。多セルピースでは最も左のセルの列 (Issue #110)。 */
  col: number
  /** 落下ブロックの行 (論理 row。空中フェーズでは SPAWN_ROW)。多セルピースでは最も上のセルの行 (Issue #110)。 */
  row: number
  /** ピースの横幅 [セル] (Issue #110)。省略時は 1。 */
  colSpan?: number
  /** ピースの縦幅 [セル] (Issue #110)。省略時は 1。 */
  rowSpan?: number
  /** 1 セルの一辺 [px] (ビュー座標)。 */
  cellSizePx: number
  /** ビューの論理幅 [px]。 */
  viewWPx: number
  /** ビューの論理高 [px]。 */
  viewHPx: number
  /** canvas の CSS 幅 [px]。 */
  canvasCssWidthPx: number
  /** canvas の CSS 高 [px]。 */
  canvasCssHeightPx: number
}): { startPx: number; endPx: number; topPx: number; bottomPx: number } {
  const colSpan = args.colSpan ?? 1
  const rowSpan = args.rowSpan ?? 1
  const startViewPx = args.boardViewXPx + args.col * args.cellSizePx
  const topViewPx = args.boardViewYPx + args.row * args.cellSizePx
  const scaleX = args.canvasCssWidthPx / args.viewWPx
  const scaleY = args.canvasCssHeightPx / args.viewHPx
  return {
    startPx: startViewPx * scaleX,
    endPx: (startViewPx + args.cellSizePx * colSpan) * scaleX,
    topPx: topViewPx * scaleY,
    bottomPx: (topViewPx + args.cellSizePx * rowSpan) * scaleY,
  }
}
