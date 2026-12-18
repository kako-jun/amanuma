/**
 * 連鎖ポップアップの純粋ロジック (Issue #44)。
 *
 * 連鎖が 2 段以上に伸びた瞬間、盤面中央に「N CHAIN」を大きく出す
 * 一過性の表示 (ニキシー提示、DESIGN.md §3 の family (3)) の
 * タイミングとポーズ計算だけをここに置く。PixiJS / DOM / Date /
 * 乱数には一切依存しない (時刻はすべて引数 `nowMs` で注入する)
 * ため、`scoreDisplay.ts` の差分フェードと同じ流儀で単体テストで
 * 全挙動を固定できる。描画は `src/scenes/ChainPopup.ts` が担う。
 *
 * 時間軸 (トリガーからの経過):
 * - 出現区間 [0, {@link CHAIN_POPUP_APPEAR_MS}): スケールが
 *   {@link CHAIN_POPUP_START_SCALE} からピークへ膨らみ、1.0 へ
 *   落ち着く (easeOutBack 相当のオーバーシュート。直線補間は
 *   DESIGN.md §1 のモーション言語で禁止)。alpha は区間頭の
 *   {@link CHAIN_POPUP_FADE_IN_MS} で 0 → 1 へランプインする
 *   (Issue #44 の「フェードイン」)。
 * - 保持区間 [{@link CHAIN_POPUP_APPEAR_MS}, {@link CHAIN_POPUP_HOLD_UNTIL_MS}):
 *   スケール 1.0 / alpha 1 で静止。
 * - フェード区間 [{@link CHAIN_POPUP_HOLD_UNTIL_MS}, {@link CHAIN_POPUP_TOTAL_MS}):
 *   alpha 1 → 0、上へ {@link CHAIN_POPUP_FADE_RISE_PX} px 漂いながら
 *   スケールが僅かに (+4%) 膨らんで消える。
 * 全長は {@link CHAIN_POPUP_TOTAL_MS} = 900ms (Issue #44 の
 * 「フェードイン → フェードアウト ≈0.6s コア」に出現 180ms と
 * 保持を合わせた尾まで含めた長さ)。
 */

/** ポップアップを出す最小連鎖段 (1 連鎖では出さない)。 */
export const CHAIN_POPUP_MIN_LEVEL = 2

/**
 * ポップアップのラベル (英語固定、Issue #315)。
 *
 * 演出系のラベルは日本語モードでも英語つづりだけにする、という
 * kako の指示 (2026-12-18) により、言語に依らず常に "CHAIN"。
 * 補助行の CHAIN / TARGET、BEST、BEST UPDATED! と同じ先例で、
 * 英語固定ゆえ i18n 辞書には載せない (DESIGN.md §3)。
 */
export const CHAIN_POPUP_LABEL = 'CHAIN'

/** 出現区間の長さ [ms] (膨らんで落ち着くまで)。 */
export const CHAIN_POPUP_APPEAR_MS = 180

/**
 * 出現区間頭のフェードインの長さ [ms] (Issue #44 の「フェードイン」)。
 *
 * 導出: 出現区間 (180ms) の前半分。alpha は easeOutSine で
 * 0 → 1 へ立ち上がり、ピーク到達 (出現の 55% = 99ms) の前に
 * 完全不透明へ達し、落ち着き (180ms) より十分前に終わる。
 * スプリングの膨らみと競合しない短さに置く。
 */
export const CHAIN_POPUP_FADE_IN_MS = 90

/** 数字行とラベルの間隔 [px] (行レイアウト {@link chainPopupRowLayout} が使う)。 */
export const CHAIN_POPUP_GAP_PX = 10

/** トリガーからフェード開始までの長さ [ms] (出現 + 保持)。 */
export const CHAIN_POPUP_HOLD_UNTIL_MS = 600

/** フェード区間の長さ [ms]。 */
export const CHAIN_POPUP_FADE_MS = 300

/** 表示全体の長さ [ms] (保持終了 + フェード)。 */
export const CHAIN_POPUP_TOTAL_MS =
  CHAIN_POPUP_HOLD_UNTIL_MS + CHAIN_POPUP_FADE_MS

/** 出現開始時のスケール (小さく現れて膨らむ)。 */
export const CHAIN_POPUP_START_SCALE = 0.6

/**
 * 出現ピークの基礎オーバーシュート (落ち着き先 1.0 に対する上乗せ)。
 * easeOutBack (c1 = 1.70158) のピーク超過 ≈0.10 と同帯域に置く。
 */
export const CHAIN_POPUP_BASE_OVERSHOOT = 0.12

/**
 * 連鎖段ごとのピーク上乗せ [1 段あたり]。段が伸びるほど派手に
 * 膨らむが、{@link CHAIN_POPUP_LEVEL_OVERSHOOT_MAX} で頭打ちにし、
 * 大連鎖でも盤面を覆う大きさにはしない。
 */
export const CHAIN_POPUP_LEVEL_OVERSHOOT_STEP = 0.05

/** 連鎖段によるピーク上乗せの上限。 */
export const CHAIN_POPUP_LEVEL_OVERSHOOT_MAX = 0.2

/** 出現区間内でピークへ達する位置の比率 (残りで 1.0 へ落ち着く)。 */
export const CHAIN_POPUP_PEAK_AT_RATIO = 0.55

/** フェードで上へ漂う距離 [px]。 */
export const CHAIN_POPUP_FADE_RISE_PX = 10

/** フェード末尾のスケール上乗せ (落ち着き先 1.0 に対する比率)。 */
export const CHAIN_POPUP_FADE_SCALE_GROWTH = 0.04

/**
 * 盤面幅フィットの左右マージン [px] (片側)。内容が盤面幅を
 * 超えるときだけ、この余白を残して一様に縮小する
 * ({@link chainPopupFitScale})。
 */
export const CHAIN_POPUP_SIDE_MARGIN_PX = 8

/** ポップアップのランタイム状態 (シーン層が保持し、GameState には入れない)。 */
export interface ChainPopupState {
  /** 現在表示中 (または表示済み) の連鎖段。未表示なら 0。 */
  chainLevel: number
  /** トリガー時刻 [ms] (呼び出し側の蓄積時計)。未表示なら null。 */
  triggeredAtMs: number | null
}

/** 初期状態 (未表示) を作る。 */
export function createChainPopupState(): ChainPopupState {
  return { chainLevel: 0, triggeredAtMs: null }
}

/**
 * 連鎖段 `chainLevel` の出現ピークスケール。
 *
 * 導出: 落ち着き先 1.0 + 基礎オーバーシュート
 * {@link CHAIN_POPUP_BASE_OVERSHOOT} + 段ごとの上乗せ
 * (最小段 {@link CHAIN_POPUP_MIN_LEVEL} で 0、1 段ごとに
 * {@link CHAIN_POPUP_LEVEL_OVERSHOOT_STEP}、上限
 * {@link CHAIN_POPUP_LEVEL_OVERSHOOT_MAX})。
 */
export function chainPopupPeakScale(chainLevel: number): number {
  const level = Number.isFinite(chainLevel)
    ? Math.max(CHAIN_POPUP_MIN_LEVEL, Math.floor(chainLevel))
    : CHAIN_POPUP_MIN_LEVEL
  const bonus = Math.min(
    CHAIN_POPUP_LEVEL_OVERSHOOT_STEP * (level - CHAIN_POPUP_MIN_LEVEL),
    CHAIN_POPUP_LEVEL_OVERSHOOT_MAX
  )
  return 1 + CHAIN_POPUP_BASE_OVERSHOOT + bonus
}

/**
 * ポップアップをトリガーする (状態を書き換える)。
 *
 * `chainLevel` が {@link CHAIN_POPUP_MIN_LEVEL} 未満なら何もしない
 * (表示中のポップアップもそのまま)。表示中の再トリガーは段を
 * 差し替えて時間軸を最初からやり直す (連鎖ステップごとに
 * 再パルスする、Issue #44 の仕様)。
 */
export function triggerChainPopup(
  state: ChainPopupState,
  chainLevel: number,
  nowMs: number
): ChainPopupState {
  if (!Number.isFinite(chainLevel) || chainLevel < CHAIN_POPUP_MIN_LEVEL) {
    return state
  }
  if (!Number.isFinite(nowMs)) return state
  state.chainLevel = Math.floor(chainLevel)
  state.triggeredAtMs = nowMs
  return state
}

/** ある時刻におけるポップアップのポーズ。 */
export interface ChainPopupPose {
  visible: boolean
  /** 不透明度 (0..1)。 */
  alpha: number
  /** スケール (フィット縮小は含まない、パルス分のみ)。 */
  scale: number
  /** 基準位置からの y オフセット [px] (フェードで負 = 上へ)。 */
  risePx: number
}

const HIDDEN_POSE: ChainPopupPose = {
  visible: false,
  alpha: 0,
  scale: CHAIN_POPUP_START_SCALE,
  risePx: 0,
}

/** 有機イージング (sine 出力側): 立ち上がりが速く、終わりが滑らか。 */
function easeOutSine(t: number): number {
  return Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2)
}

/** 有機イージング (sine 両端): 両端が滑らかな S 字。 */
function easeInOutSine(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return -(Math.cos(Math.PI * c) - 1) / 2
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * `nowMs` 時点のポーズを返す (純粋関数)。
 *
 * 出現区間は 2 相に分ける: 前半
 * ({@link CHAIN_POPUP_PEAK_AT_RATIO} まで) で開始スケールから
 * ピークへ easeOut で膨らみ、後半でピークから 1.0 へ easeInOut で
 * 落ち着く。これによりピーク値は {@link chainPopupPeakScale} と
 * 正確に一致し、easeOutBack と同じ「行き過ぎて戻る」読みになる。
 */
export function chainPopupPose(
  state: ChainPopupState,
  nowMs: number
): ChainPopupPose {
  if (state.triggeredAtMs === null || !Number.isFinite(nowMs)) {
    return { ...HIDDEN_POSE }
  }
  const elapsed = nowMs - state.triggeredAtMs
  // トリガーより前の時刻 (負の経過) は非有限時刻と同じく隠す。
  if (elapsed < 0 || elapsed >= CHAIN_POPUP_TOTAL_MS) {
    return { ...HIDDEN_POSE }
  }
  if (elapsed < CHAIN_POPUP_APPEAR_MS) {
    const p = elapsed / CHAIN_POPUP_APPEAR_MS
    const peak = chainPopupPeakScale(state.chainLevel)
    const scale =
      p < CHAIN_POPUP_PEAK_AT_RATIO
        ? lerp(
            CHAIN_POPUP_START_SCALE,
            peak,
            easeOutSine(p / CHAIN_POPUP_PEAK_AT_RATIO)
          )
        : lerp(
            peak,
            1,
            easeInOutSine(
              (p - CHAIN_POPUP_PEAK_AT_RATIO) / (1 - CHAIN_POPUP_PEAK_AT_RATIO)
            )
          )
    // フェードイン: 区間頭 FADE_IN_MS で alpha 0 → 1 (easeOutSine)。
    const alpha = easeOutSine(Math.min(1, elapsed / CHAIN_POPUP_FADE_IN_MS))
    return { visible: true, alpha, scale, risePx: 0 }
  }
  if (elapsed < CHAIN_POPUP_HOLD_UNTIL_MS) {
    return { visible: true, alpha: 1, scale: 1, risePx: 0 }
  }
  const q = (elapsed - CHAIN_POPUP_HOLD_UNTIL_MS) / CHAIN_POPUP_FADE_MS
  const e = easeInOutSine(q)
  return {
    visible: true,
    alpha: 1 - e,
    scale: 1 + CHAIN_POPUP_FADE_SCALE_GROWTH * e,
    risePx: -CHAIN_POPUP_FADE_RISE_PX * e,
  }
}

/**
 * 内容幅を盤面幅へ収める一様スケール (純粋関数)。
 *
 * 自然幅が「盤面幅 − 左右マージン」に収まる場合は 1 (等倍、
 * 従来と同一表示)。超える場合だけ、左右に
 * {@link CHAIN_POPUP_SIDE_MARGIN_PX} の余白を残す最大スケールへ
 * 縮小する。計測不能な幅 (0 以下・非有限) は等倍に倒す
 * (装飾レイヤーは計測失敗で壊れない、という契約)。
 */
export function chainPopupFitScale(
  contentWidthPx: number,
  boardWidthPx: number
): number {
  if (!Number.isFinite(contentWidthPx) || contentWidthPx <= 0) return 1
  if (!Number.isFinite(boardWidthPx) || boardWidthPx <= 0) return 1
  const available = boardWidthPx - 2 * CHAIN_POPUP_SIDE_MARGIN_PX
  if (available <= 0) return 1
  return Math.min(1, available / contentWidthPx)
}

/** ポップアップ行 (数字グリフ + ラベル) のレイアウト (純粋関数)。 */
export interface ChainPopupRowLayout {
  /** 行全体の自然幅 [px] (グリフ幅 + gap + ラベル幅)。 */
  contentWidthPx: number
  /** 盤面幅へのフィット縮小 ({@link chainPopupFitScale})。 */
  fitScale: number
  /** 数字行の左端 x [px] (行中心を原点とする)。 */
  glyphXPx: number
  /** ラベルの左端 x [px] (行中心を原点とする)。 */
  labelXPx: number
}

/**
 * 行レイアウトを計算する (純粋関数)。
 *
 * 行全体をその中心が原点に来るよう中央寄せする: 数字行は
 * 内容幅の左端から、ラベルは数字行の右へ
 * {@link CHAIN_POPUP_GAP_PX} を空けて置く。計測不能な幅
 * (0 以下・非有限) は 0 として扱う (装飾レイヤーは計測失敗で
 * 壊れない、という契約は {@link chainPopupFitScale} と同じ)。
 */
export function chainPopupRowLayout(
  glyphWidthPx: number,
  labelWidthPx: number,
  boardWidthPx: number
): ChainPopupRowLayout {
  const glyph =
    Number.isFinite(glyphWidthPx) && glyphWidthPx > 0 ? glyphWidthPx : 0
  const label =
    Number.isFinite(labelWidthPx) && labelWidthPx > 0 ? labelWidthPx : 0
  const contentWidthPx = glyph + CHAIN_POPUP_GAP_PX + label
  return {
    contentWidthPx,
    fitScale: chainPopupFitScale(contentWidthPx, boardWidthPx),
    glyphXPx: -contentWidthPx / 2,
    labelXPx: -contentWidthPx / 2 + glyph + CHAIN_POPUP_GAP_PX,
  }
}
