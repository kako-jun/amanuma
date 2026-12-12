/**
 * ニキシー管スコア表示の純粋ロジック (Issue #109)。
 *
 * スコア表示は右上の plain text (Issue #83) から、机上のニキシー管表示物
 * (生成アートワークのスプライト合成) へ置き換わる。ここにはその表示に
 * 必要な「計算」だけを置く: 数字文字列への整形、経過時間の整形、差分の
 * 表示窓の管理、表示ユニットの寸法計算。PixiJS / DOM / Date / 乱数には
 * 一切依存しない (時刻はすべて引数 `nowMs` で注入する) ため、単体テストで
 * 全挙動を固定できる。描画は `src/scenes/NixieScoreDisplay.ts` が担い、
 * シーン側は state の score と消去通知を配線するだけにする。
 *
 * 加点の式は `ChainRunner.scoreGainForClear` が唯一の定義であり、ここでは
 * 再エクスポートするだけ (差分表示が実加点とずれないための一本化)。
 */
import { scoreGainForClear } from './ChainRunner'

export { scoreGainForClear }
export type { ClearGroup } from './ChainRunner'
export {
  GARBAGE_FIRST_THRESHOLD,
  GARBAGE_SECOND_THRESHOLD,
  GARBAGE_THRESHOLD_STEP,
  SCORE_GROUP_BASE_PER_BLOCK_SQUARED,
  SCORE_SEVEN_RUN_3,
  SCORE_SEVEN_RUN_4,
  SCORE_SEVEN_RUN_5_OR_MORE,
  SCORE_SIMULTANEOUS_BONUS_PER_EXTRA_GROUP,
  chainMultiplierForLevel,
  garbageCountForMoveScore,
  groupBaseScore,
  sevenRunScoreForLength,
  simultaneousMultiplierForGroupCount,
} from './ChainRunner'

/** スコア管の桁数。実スコアがこれを超えたら切り捨てずそのまま伸ばす。 */
export const SCORE_DIGIT_COUNT = 6

/**
 * スコアを管に並べる数字文字列へ整形する (純粋関数)。
 *
 * - 0 埋めで {@link SCORE_DIGIT_COUNT} 桁に揃える (管の本数を固定する
 *   ため。実物のニキシー管表示器と同じ考え方)。
 * - 桁を超えたら切り捨てずに伸ばす (表示が実スコアと食い違うより、
 *   管が 1 本増える方が正しい)。
 * - 負値・非有限値は 0 として扱う (スコアは負にならない前提の防御)。
 */
export function formatScoreDigits(
  score: number,
  digitCount: number = SCORE_DIGIT_COUNT
): string {
  const n = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0
  return String(n).padStart(digitCount, '0')
}

/**
 * 経過時間を管に並べる文字列へ整形する (純粋関数)。
 *
 * - 1 時間未満: `MM:SS` (分も 2 桁 0 埋め)。
 * - 1 時間以上: `H:MM:SS` (時は 0 埋めしない)。シングルプレイが 1 時間を
 *   超えることは稀だが、超えた場合に 59:59 → 00:00 へ巻き戻るよりは
 *   桁が伸びる方が正しい、という判断でこの形式に決める。
 * - 秒未満は切り捨て。負値・非有限値は 0 として扱う。
 */
export function formatElapsedMs(elapsedMs: number): string {
  const totalSec = Number.isFinite(elapsedMs)
    ? Math.max(0, Math.floor(elapsedMs / 1000))
    : 0
  const sec = totalSec % 60
  const min = Math.floor(totalSec / 60) % 60
  const hour = Math.floor(totalSec / 3600)
  const mm = String(min).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return hour > 0 ? `${hour}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 差分 (`+N`) の表示窓 [ms]。加点から この時間だけ小さい管に出す。 */
export const DELTA_VISIBLE_MS = 3000
/** 差分表示のフェードイン [ms]。 */
export const DELTA_FADE_IN_MS = 120
/** 差分表示のフェードアウト [ms] (表示窓の末尾で使う)。 */
export const DELTA_FADE_OUT_MS = 600

/**
 * 差分表示の状態 (ランタイム状態、GameState には入れない)。
 *
 * `value` は表示中の加点合計、`shownAtMs` は最後の加点を反映した時刻
 * (表示側の蓄積時計。壁時計ではない)。
 */
export interface ScoreDelta {
  value: number
  shownAtMs: number
}

/**
 * 加点を差分表示へ反映する (純粋関数)。
 *
 * - 表示窓の内側で次の加点が来たら合算し、窓をその時点から張り直す
 *   (連鎖の各段が個別に点滅せず、連鎖全体の加点として読める)。
 * - 窓が切れていたら新しい差分として始める。
 * - 加点が 0 以下・非有限なら状態を変えない。
 */
export function deltaAfterGain(
  prev: ScoreDelta | null,
  gain: number,
  nowMs: number
): ScoreDelta | null {
  if (!Number.isFinite(gain) || gain <= 0) return prev
  if (prev !== null && isDeltaVisible(prev, nowMs)) {
    return { value: prev.value + gain, shownAtMs: nowMs }
  }
  return { value: gain, shownAtMs: nowMs }
}

// ----------------------------------------------------------------------
// 質感の調整 (Issue #177): 数字の濃さ・柔らかい影・微妙な明滅
//
// いずれも描画だけの処理で、レイアウト寸法・表示文字列・差分の窓には
// 一切触れない。パラメータはすべてここに名前付き定数として置き、
// 計算は純粋関数にする (時刻は引数 `nowMs` で注入する。壁時計・乱数には
// 依存しない)。
// ----------------------------------------------------------------------

/**
 * 数字グリフの色利得 (Issue #177)。
 *
 * グリフは「輝度→alpha」変換済みの生成アートワークで、数字の読みにくさは
 * フィラメントの中間調が痩せて見えることに起因する。原画を再生成せず、
 * 描画時に ColorMatrix の線形利得で持ち上げる: 明部はクランプで飽和する
 * ため、結果としてガンマ補正に近い「中間調が相対的に持ち上がる」効き方に
 * なる。色利得は発光色そのものの強さ。
 */
export const NIXIE_DIGIT_COLOR_GAIN = 1.18

/**
 * 数字グリフの alpha 利得 (Issue #177)。輝度→alpha のグリフでは alpha が
 * そのままフィラメントの太さ・濃さになるため、色利得より強めに掛けて
 * 数字の輪郭をはっきりさせる。
 */
export const NIXIE_DIGIT_ALPHA_GAIN = 1.35

/** ColorMatrix (4×5 = 20 要素、行優先) のタプル型。Pixi の `ColorMatrix` と同形。 */
export type NixieColorMatrix = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

/**
 * 数字グリフ強化用の ColorMatrix (4×5、行優先) を返す (純粋関数)。
 * RGB は {@link NIXIE_DIGIT_COLOR_GAIN} 倍、alpha は
 * {@link NIXIE_DIGIT_ALPHA_GAIN} 倍し、オフセットは持たない
 * (黒い部分を持ち上げて管全体が白むことを避けるため)。
 */
export function nixieDigitStrengthMatrix(): NixieColorMatrix {
  const c = NIXIE_DIGIT_COLOR_GAIN
  const a = NIXIE_DIGIT_ALPHA_GAIN
  return [c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, a, 0]
}

/**
 * ユニット背後の柔らかい黒い影の最大 alpha (Issue #177)。
 * 中心部でもこの値までしか暗くならず、縁では 0 まで落ちる
 * ({@link NIXIE_SHADOW_FEATHER_RATIO})。硬い縁の黒い板にはしない。
 */
export const NIXIE_SHADOW_PEAK_ALPHA = 0.5

/**
 * 影がユニットの外へ広がる量 = ユニット高さ × この比率 [px 相当]。
 * 影の矩形はユニットより一回り大きく取り、その外周側がフェザーの
 * 落ちきる領域になる。
 */
export const NIXIE_SHADOW_MARGIN_RATIO = 0.18

/**
 * 影テクスチャのフェザー幅 = 各辺の寸法 × この比率。
 * テクスチャ生成側 (シーン層) が各辺からこの比率ぶんだけ線形に
 * alpha を落とすため、影の alpha は外周の全辺で必ず 0 に達する。
 */
export const NIXIE_SHADOW_FEATHER_RATIO = 0.38

/** 影の矩形 (ユニット左上原点、レイアウトと同じ座標系)。 */
export interface NixieShadowRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 影の矩形をレイアウトから計算する (純粋関数)。ユニットを全方向へ
 * {@link NIXIE_SHADOW_MARGIN_RATIO} ぶん広げた矩形で、この矩形の
 * 外周で影の alpha が 0 になる。
 */
export function nixieShadowRect(layout: NixieUnitLayout): NixieShadowRect {
  const margin = layout.height * NIXIE_SHADOW_MARGIN_RATIO
  return {
    x: -margin,
    y: -margin,
    width: layout.width + margin * 2,
    height: layout.height + margin * 2,
  }
}

/**
 * 明滅の振幅 (Issue #177)。倍率は 1 ± この値の範囲に収まる。
 * 実物のニキシー管の小さな明るさの揺らぎを狙う値で、目障りに
 * ならないよう数 % に抑える。
 */
export const NIXIE_FLICKER_AMPLITUDE = 0.035

/** 明滅の主成分の角速度 [rad/ms]。周期は約 570ms。 */
export const NIXIE_FLICKER_RATE_RAD_PER_MS = 0.011

/**
 * 明滅の副成分の角速度 = 主成分 × この比率。非整数比にすることで
 * 単純な正弦波の繰り返しに見えず、揺らぎとして読めるようにする。
 */
export const NIXIE_FLICKER_SECONDARY_RATE_RATIO = 2.33

/** 明滅の副成分の重み (主成分の重みは 1 − これ)。 */
export const NIXIE_FLICKER_SECONDARY_WEIGHT = 0.3

/**
 * 明滅の副成分の位相倍率 (桁位相に対する倍率)。副成分の位相を主成分の
 * ちょうど 2 倍にずらし、両成分が同じ位相で重なって単調な合成波に
 * ならないようにする。
 */
export const NIXIE_FLICKER_SECONDARY_PHASE_FACTOR = 2

/**
 * 桁ごとの位相ずらし [rad/桁] (Issue #177)。桁の添字 × この値だけ
 * 位相をずらし、全桁が同期して明滅する人工感を避ける (実物の
 * 個体差の模倣)。位相は添字だけから決まる決定的な値で、乱数は使わない。
 */
export const NIXIE_FLICKER_PHASE_STEP_RAD = 2.4

/**
 * 時刻 `nowMs`・桁添字 `glyphIndex` における明滅の明るさ倍率 (純粋関数)。
 *
 * - 主成分と副成分の正弦波の重み付き和で、時間平均はちょうど 1.0
 *   (正弦波の平均 0)、範囲は 1 ± {@link NIXIE_FLICKER_AMPLITUDE}。
 * - 時刻は表示器の蓄積時計 (シーン層が `update` で進める `nowMs`) を
 *   注入する。壁時計・乱数には依存しないため単体テストで固定できる。
 * - 非有限な時刻は 1 (明滅なし) として扱う。桁添字は 0 以上の整数へ
 *   正規化する。
 * - 差分行では行のフェード alpha にこの倍率を乗算して合成する
 *   (フェードを置き換えない)。
 */
export function nixieFlickerAt(nowMs: number, glyphIndex: number): number {
  if (!Number.isFinite(nowMs)) return 1
  const index = Number.isFinite(glyphIndex)
    ? Math.max(0, Math.floor(glyphIndex))
    : 0
  const phase = index * NIXIE_FLICKER_PHASE_STEP_RAD
  const w = NIXIE_FLICKER_RATE_RAD_PER_MS
  const primary = Math.sin(nowMs * w + phase)
  const secondary = Math.sin(
    nowMs * w * NIXIE_FLICKER_SECONDARY_RATE_RATIO +
      phase * NIXIE_FLICKER_SECONDARY_PHASE_FACTOR
  )
  const wave =
    primary * (1 - NIXIE_FLICKER_SECONDARY_WEIGHT) +
    secondary * NIXIE_FLICKER_SECONDARY_WEIGHT
  return 1 + NIXIE_FLICKER_AMPLITUDE * wave
}

/** 差分が `nowMs` 時点で表示中か (純粋関数)。 */
export function isDeltaVisible(
  delta: ScoreDelta | null,
  nowMs: number
): boolean {
  if (delta === null || delta.value <= 0) return false
  const age = nowMs - delta.shownAtMs
  return age >= 0 && age < DELTA_VISIBLE_MS
}

/**
 * 差分表示の不透明度 (純粋関数)。表示窓の外では 0、入り際は
 * {@link DELTA_FADE_IN_MS} で立ち上がり、末尾 {@link DELTA_FADE_OUT_MS}
 * で消えていく。
 */
export function deltaAlphaAt(delta: ScoreDelta | null, nowMs: number): number {
  if (!isDeltaVisible(delta, nowMs) || delta === null) return 0
  const age = nowMs - delta.shownAtMs
  const fadeIn = Math.min(1, age / DELTA_FADE_IN_MS)
  const fadeOut = Math.min(1, (DELTA_VISIBLE_MS - age) / DELTA_FADE_OUT_MS)
  return Math.max(0, Math.min(fadeIn, fadeOut))
}

// ----------------------------------------------------------------------
// 表示ユニットの寸法 (純粋関数)
// ----------------------------------------------------------------------

/**
 * グリフ (数字・記号) のアスペクト比 (幅 / 高さ)。
 *
 * 後処理スクリプト `tools/make-nixie-assets.py` が全グリフを 96×144 の
 * 共通キャンバスへ揃えるため、テクスチャ寸法に依存せずこの定数で
 * 配置計算が完結する。キャンバス寸法を変えたらここも合わせること。
 */
export const NIXIE_GLYPH_ASPECT = 96 / 144

/** グリフ間の間隔 = グリフ高さ × この比率。 */
export const NIXIE_GLYPH_GAP_RATIO = 0.08

/** 台座写真 (`nixie-base.png`, 512×89) のアスペクト比 (高さ / 幅)。 */
export const NIXIE_BASE_HEIGHT_RATIO = 89 / 512

/** 主表示 (合計スコア) のグリフ高さ [px] (scale = 1 のとき)。 */
export const NIXIE_SCORE_GLYPH_HEIGHT_PX = 40
/** 小表示 (差分・経過時間) のグリフ高さ [px] (scale = 1 のとき)。 */
export const NIXIE_SMALL_GLYPH_HEIGHT_PX = 22
/** ユニットの左右パディング [px] (scale = 1 のとき)。 */
export const NIXIE_PAD_X_PX = 8
/** ユニットの上パディング [px] (scale = 1 のとき)。 */
export const NIXIE_PAD_TOP_PX = 4
/** スコア行と小表示行の間隔 [px] (scale = 1 のとき)。 */
export const NIXIE_ROW_GAP_PX = 5
/**
 * 台座の上端が小表示行の下端へ食い込む量 [px] (scale = 1 のとき)。
 * 管の足元が台座の天板に「挿さって」見えるための重なり。
 */
export const NIXIE_BASE_OVERLAP_PX = 10
/** 差分と経過時間の間隔 [px] (scale = 1 のとき、full 表示の下行)。 */
export const NIXIE_SMALL_ROW_GAP_PX = 16

/**
 * 差分表示の最大桁数 (`+` + 5 桁)。
 *
 * Issue #109 時点では旧式 (消去数×10 + 段数×50) の上限 16,760 から
 * 5 桁と見積もっていたが、Issue #166 の新式 (グループ基本点 × 同時消し
 * 倍率 × 連鎖倍率 n(n+1)/2、77777 = 6,000 点) では 1 ステップでも
 * 5 桁を超えうる (例: 77777 を 2 段目で消すと 18,000)。本定数は
 * レイアウト幅の見積もりにだけ使う予算であり、実際の差分文字列は
 * 桁数で切り捨てない (合計スコアと同じく、必要なら行が伸びる)。
 * `deltaAfterGain` は表示窓 (3 秒) の内側に来た加点を連鎖の境界を
 * 越えても合算するため、表示値はさらに大きくなりうる。
 */
export const DELTA_DIGIT_COUNT = 5

/**
 * 表示モード。
 * - `full`: スコア + 差分 + 経過時間 (シングルプレイ)。
 * - `score`: スコア + 差分のみ (対戦の各プレイヤー用コンパクト表示)。
 * - `time`: 経過時間のみ (対戦の共有時計)。
 */
export type NixieDisplayMode = 'full' | 'score' | 'time'

/** グリフ `count` 本を高さ `glyphHeightPx` で並べたときの行幅 [px]。 */
export function nixieRowWidthPx(count: number, glyphHeightPx: number): number {
  if (count <= 0) return 0
  const glyphW = glyphHeightPx * NIXIE_GLYPH_ASPECT
  const gap = glyphHeightPx * NIXIE_GLYPH_GAP_RATIO
  return count * glyphW + (count - 1) * gap
}

/** 表示ユニットのレイアウト一式 (ユニット左上原点、scale 適用済み)。 */
export interface NixieUnitLayout {
  width: number
  height: number
  /** 左右パディング [px]。 */
  padX: number
  /** スコア行 (mode が 'time' のときは null)。 */
  scoreRow: { y: number; height: number } | null
  /** 小表示行 (差分・経過時間)。 */
  smallRow: { y: number; height: number }
  /** 台座写真の矩形。 */
  base: { y: number; height: number }
}

/**
 * 表示ユニットのレイアウトを計算する (純粋関数)。
 *
 * 構図 (上から): スコア行 → 小表示行 (左に差分、右に経過時間) → 台座
 * (小表示行の下端に少し食い込ませ、管が台座に立つ構図にする)。
 * - `full`: 幅はスコア行 (6 桁) が決める。下行は差分 (+5 桁) と
 *   経過時間 (最長形 H:MM:SS = 7 グリフ) を両端に置くため、その合計幅も
 *   下限になる (1 時間以上で時間行が左へ伸びても差分行と重ならない)。
 * - `score`: 下行は差分だけ (経過時間なし)。
 * - `time`: 経過時間だけの 1 行ユニット。スコア行は無い。幅は `full`
 *   と同じく最長形 H:MM:SS (7 グリフ) で見積もる (1 時間以上でも
 *   時間行が台座からはみ出さないため)。
 * 寸法はすべて scale 倍される (対戦のコンパクト表示用)。
 */
export function nixieUnitLayout(
  scale: number,
  mode: NixieDisplayMode
): NixieUnitLayout {
  const s = scale
  const padX = NIXIE_PAD_X_PX * s
  const padTop = NIXIE_PAD_TOP_PX * s
  const scoreH = NIXIE_SCORE_GLYPH_HEIGHT_PX * s
  const smallH = NIXIE_SMALL_GLYPH_HEIGHT_PX * s

  const scoreRowWidth = nixieRowWidthPx(SCORE_DIGIT_COUNT, scoreH)
  const deltaRowWidth = nixieRowWidthPx(DELTA_DIGIT_COUNT + 1, smallH)
  // 1 時間以上の "H:MM:SS" (7 グリフ)。full の下行は右寄せの時間行が
  // 左へ伸びても差分行と重ならないよう、また 'time' 単独ユニットでは
  // 時間行が台座からはみ出さないよう、最長形で幅を見積もる。
  const timeRowMaxWidth = nixieRowWidthPx(7, smallH)

  let contentWidth: number
  if (mode === 'time') {
    contentWidth = timeRowMaxWidth
  } else if (mode === 'score') {
    contentWidth = Math.max(scoreRowWidth, deltaRowWidth)
  } else {
    contentWidth = Math.max(
      scoreRowWidth,
      deltaRowWidth + NIXIE_SMALL_ROW_GAP_PX * s + timeRowMaxWidth
    )
  }
  const width = contentWidth + padX * 2

  const scoreRow = mode === 'time' ? null : { y: padTop, height: scoreH }
  const smallRowY =
    mode === 'time' ? padTop : padTop + scoreH + NIXIE_ROW_GAP_PX * s
  const smallRow = { y: smallRowY, height: smallH }
  const rowsBottom = smallRowY + smallH
  const baseHeight = width * NIXIE_BASE_HEIGHT_RATIO
  const baseY = rowsBottom - NIXIE_BASE_OVERLAP_PX * s
  return {
    width,
    height: baseY + baseHeight,
    padX,
    scoreRow,
    smallRow,
    base: { y: baseY, height: baseHeight },
  }
}
