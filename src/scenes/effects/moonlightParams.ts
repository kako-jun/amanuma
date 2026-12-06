/**
 * 月明かりの出現パラメータ決定と、時刻ごとの姿勢の計算 (Issue #82 第2期)。
 *
 * kako 自身の別プロジェクト selona の
 * `lib/shared/widgets/museum/moonlight/moonlight_params.dart` からの移植。
 * 乱数は `() => number` (このコードベースの `RandomSource` 互換) で受け、
 * selona の `Random.nextDouble / nextInt / nextBool` はそれぞれ
 * `rng()` / `floor(rng() * n)` / `rng() < 0.5` に読み替えている。
 * 描画・タイマーはここに持たない (純粋関数だけ)。スケジューリングと
 * Pixi 描画は {@link MoonlightRays} が担う。
 *
 * selona 側にあって amanuma へ移植していないもの:
 * - テキストの多い画面向けのピーク上限 (`kMoonlightTextHeavy*`):
 *   amanuma には該当画面が無いため省略。
 * - 色行列 (`moonlightColorMatrix`): selona は Canvas の色行列で
 *   合成していたが、amanuma では Pixi の tint × screen 合成で等価に
 *   表現するため、`moonlightTint` の RGB 係数だけを移植する。
 */
import type { RandomSource } from './BubbleParticleSystem'

/** 素材 (`fx-ray-{1..4}.webp`、selona の ray1..4) の枚数。 */
export const MOONLIGHT_IMAGE_COUNT = 4
/** 各画像の光の根元の x 位置 (幅比、y = 0)。selona `kMoonlightPivotX`。 */
export const MOONLIGHT_PIVOT_X = [0.9, 0.93, 0.95, 0.88] as const
/** 画像の縦横比 (高さ / 幅)。素材は 1024×1536 (縮小後も 512×768 で不変)。 */
export const MOONLIGHT_IMAGE_ASPECT = 1.5
/** 画像をビュー幅に対して何倍の幅で置くか。 */
export const MOONLIGHT_BASE_WIDTH_FACTOR = 1.8
/** 出現間隔 [秒]。出現が終わってから次までの待ち。 */
export const MOONLIGHT_MIN_INTERVAL_SEC = 30
export const MOONLIGHT_MAX_INTERVAL_SEC = 120
/** 出現の長さ [秒] の範囲。 */
export const MOONLIGHT_MIN_DURATION_SEC = 2
export const MOONLIGHT_MAX_DURATION_SEC = 11
/** ピーク不透明度の下限と上限。 */
export const MOONLIGHT_MIN_PEAK = 0.06
export const MOONLIGHT_MAX_PEAK = 0.4
/** 縦のゆるい移動量 (ビュー幅比)。`0.04 * 0.3`。横移動の向きに掛ける。 */
export const MOONLIGHT_VERTICAL_DRIFT_FACTOR = 0.04 * 0.3
/** 2 枚目の濃さの係数。 */
export const MOONLIGHT_SECOND_LAYER_GAIN = 0.65
/** 2 枚が重なる確率。 */
export const MOONLIGHT_DOUBLE_PROBABILITY = 0.12
/** 色相 (青、度)。色は白と青の間だけ = 彩度だけを変える。 */
export const MOONLIGHT_HUE = 215
export const MOONLIGHT_MIN_SATURATION = 0.08
export const MOONLIGHT_MAX_SATURATION = 0.6

function range(rng: RandomSource, lo: number, hi: number): number {
  return lo + rng() * (hi - lo)
}

function nextInt(rng: RandomSource, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.floor(rng() * n)))
}

function nextBool(rng: RandomSource): boolean {
  return rng() < 0.5
}

function ease(t: number): number {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/** 次の出現までの待ち時間 [秒] (30〜120 秒の一様乱数)。 */
export function nextMoonlightIntervalSec(rng: RandomSource): number {
  return range(rng, MOONLIGHT_MIN_INTERVAL_SEC, MOONLIGHT_MAX_INTERVAL_SEC)
}

/** 1 枚分のパラメータ。 */
export interface MoonlightLayerParams {
  /** 0..3 */
  imageIndex: number
  /** 左右反転 */
  flip: boolean
  /** 基準角度 (度、±10) */
  baseAngleDeg: number
  /** 出現の間に振れる回転量 (度、符号つき。絶対値 4〜9) */
  swingDeg: number
  /** ビュー中央からの位置のずれ (ビュー幅・高さに対する比) */
  offsetX: number
  offsetY: number
  /** 大きさ (0.9〜1.3) */
  scale: number
  /** 彩度 (0.08〜0.6)。色相は青 215° 固定 */
  saturation: number
  /** 横移動の向き (-1 / +1) */
  travelDir: number
  /** 濃さの係数。1 枚目は 1.0、2 枚目は 0.65 */
  gain: number
}

export function randomMoonlightLayer(
  rng: RandomSource,
  opts: { excludeImage?: number; gain?: number } = {}
): MoonlightLayerParams {
  let idx = nextInt(rng, MOONLIGHT_IMAGE_COUNT)
  if (opts.excludeImage !== undefined && idx === opts.excludeImage) {
    idx =
      (idx + 1 + nextInt(rng, MOONLIGHT_IMAGE_COUNT - 1)) %
      MOONLIGHT_IMAGE_COUNT
  }
  const swing = range(rng, 4, 9) * (nextBool(rng) ? 1 : -1)
  return {
    imageIndex: idx,
    flip: nextBool(rng),
    baseAngleDeg: range(rng, -10, 10),
    swingDeg: swing,
    offsetX: range(rng, -0.34, 0.34),
    offsetY: range(rng, -0.13, 0),
    scale: range(rng, 0.9, 1.3),
    saturation: range(rng, MOONLIGHT_MIN_SATURATION, MOONLIGHT_MAX_SATURATION),
    travelDir: nextBool(rng) ? 1 : -1,
    gain: opts.gain ?? 1,
  }
}

/** 1 回の出現 (1〜2 枚)。 */
export interface MoonlightAppearance {
  /** 出ている長さ [秒] (2〜11) */
  durationSec: number
  /** ピーク不透明度 (0.06〜0.40) */
  peak: number
  layers: MoonlightLayerParams[]
}

/** 出現の長さの重み付き抽選: 20% → 2〜4 秒、15% → 4〜6 秒、65% → 6〜11 秒。 */
export function randomMoonlightDurationSec(rng: RandomSource): number {
  const p = rng()
  if (p < 0.2) return range(rng, MOONLIGHT_MIN_DURATION_SEC, 4)
  if (p < 0.35) return range(rng, 4, 6)
  return range(rng, 6, MOONLIGHT_MAX_DURATION_SEC)
}

/**
 * ピーク不透明度の重み付き抽選:
 * 10% → 0.06〜0.12、10% → 0.12〜0.20、72% → 0.20〜0.35、8% → 0.35〜0.40。
 */
export function randomMoonlightPeak(rng: RandomSource): number {
  const p = rng()
  let v: number
  if (p < 0.1) {
    v = range(rng, MOONLIGHT_MIN_PEAK, 0.12)
  } else if (p < 0.2) {
    v = range(rng, 0.12, 0.2)
  } else if (p < 0.92) {
    v = range(rng, 0.2, 0.35)
  } else {
    v = range(rng, 0.35, MOONLIGHT_MAX_PEAK)
  }
  return Math.min(MOONLIGHT_MAX_PEAK, Math.max(MOONLIGHT_MIN_PEAK, v))
}

export function randomMoonlightAppearance(
  rng: RandomSource
): MoonlightAppearance {
  const durationSec = randomMoonlightDurationSec(rng)
  const first = randomMoonlightLayer(rng)
  const layers = [first]
  if (rng() < MOONLIGHT_DOUBLE_PROBABILITY) {
    layers.push(
      randomMoonlightLayer(rng, {
        excludeImage: first.imageIndex,
        gain: MOONLIGHT_SECOND_LAYER_GAIN,
      })
    )
  }
  return { durationSec, peak: randomMoonlightPeak(rng), layers }
}

/**
 * 不透明度の包絡 (0..1)。フェードイン → 保持 → フェードアウト。
 * フェードインは出現長の 22% (0.6〜2.0 秒にクランプ)、フェードアウトは
 * 33% (0.8〜3.0 秒にクランプ)、どちらも smoothstep。
 */
export function moonlightEnvelope(tSec: number, durSec: number): number {
  const fadeIn = Math.min(2, Math.max(0.6, durSec * 0.22))
  const fadeOut = Math.min(3, Math.max(0.8, durSec * 0.33))
  if (tSec <= 0 || tSec >= durSec) return 0
  if (tSec < fadeIn) return ease(tSec / fadeIn)
  if (tSec > durSec - fadeOut) {
    return 1 - ease((tSec - (durSec - fadeOut)) / fadeOut)
  }
  return 1
}

/** ある時刻の 1 枚の姿勢。 */
export interface MoonlightPose {
  /** 光の根元のビュー上の位置 [px]。回転・拡大・反転の軸 */
  pivot: { x: number; y: number }
  angleRad: number
  /** 反転時は負 */
  scaleX: number
  scaleY: number
  /** 0..MOONLIGHT_MAX_PEAK (2 枚目は 0.65 倍) */
  alpha: number
  /** 画像の論理幅 (拡大前) [px] */
  imageWidth: number
  /** 画像の論理高さ (拡大前) [px] */
  imageHeight: number
  /** 画像の根元 x (拡大前、画像左端からの px) */
  pivotXInImage: number
}

/**
 * 出現開始から `tSec` 秒後の、1 枚の姿勢 (selona の `moonlightPoseAt`)。
 *
 * 回転・拡大は根元 (画像の上端付近) を軸にする。横移動は速さ一定
 * (約 9 秒でビュー幅の 20% 動く速さ × 出現長/9、クランプ 1.2) で、
 * 短い出現ほど動く量も少ない。縦移動は横移動の向きに連動する。
 */
export function moonlightPoseAt(args: {
  appearance: MoonlightAppearance
  layer: MoonlightLayerParams
  tSec: number
  view: { width: number; height: number }
}): MoonlightPose {
  const { appearance, layer, tSec, view } = args
  const dur = appearance.durationSec
  const u = Math.min(1, Math.max(0, tSec / dur))
  const w = view.width * MOONLIGHT_BASE_WIDTH_FACTOR
  const h = w * MOONLIGHT_IMAGE_ASPECT
  const s = layer.scale * (1 + 0.06 * u)
  const fl = layer.flip ? -1 : 1
  const angleDeg = layer.baseAngleDeg + layer.swingDeg * (ease(u) - 0.5)
  const travel =
    view.width * 0.2 * Math.min(1.2, Math.max(0, dur / 9))
  const dx = layer.travelDir * travel * (u - 0.5)
  const dy =
    layer.travelDir * view.width * MOONLIGHT_VERTICAL_DRIFT_FACTOR * (u - 0.5) * 2
  const pivx = MOONLIGHT_PIVOT_X[layer.imageIndex] * w
  const px = view.width / 2 + layer.offsetX * view.width + dx + s * fl * (pivx - w / 2)
  const py = view.height / 2 + dy + layer.offsetY * view.height + s * (0 - h / 2)
  return {
    pivot: { x: px, y: py },
    angleRad: (angleDeg * Math.PI) / 180,
    scaleX: fl * s,
    scaleY: s,
    alpha: Math.min(
      MOONLIGHT_MAX_PEAK,
      Math.max(
        0,
        appearance.peak * moonlightEnvelope(tSec, dur) * layer.gain
      )
    ),
    imageWidth: w,
    imageHeight: h,
    pivotXInImage: pivx,
  }
}

/**
 * 色 (白〜青) の RGB 係数 (各 0..1、最大成分が 1 になるよう正規化)。
 * HSV(215°, saturation, 1) を RGB に変換したもの。Pixi の tint は
 * 乗算なので、この係数をそのまま tint 色に使う。
 */
export function moonlightTint(saturation: number): {
  r: number
  g: number
  b: number
} {
  const h = ((MOONLIGHT_HUE % 360) + 360) % 360
  const s = Math.min(1, Math.max(0, saturation))
  const c = s // value = 1 なので chroma = saturation
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = 1 - c
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) {
    r = c
    g = x
  } else if (h < 120) {
    r = x
    g = c
  } else if (h < 180) {
    g = c
    b = x
  } else if (h < 240) {
    g = x
    b = c
  } else if (h < 300) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }
  const rr = r + m
  const gg = g + m
  const bb = b + m
  const max = Math.max(rr, gg, bb)
  return { r: rr / max, g: gg / max, b: bb / max }
}

/** tint 係数を Pixi の tint 色 (0xRRGGBB) に変換する。 */
export function moonlightTintColor(saturation: number): number {
  const { r, g, b } = moonlightTint(saturation)
  return (
    (Math.round(r * 255) << 16) |
    (Math.round(g * 255) << 8) |
    Math.round(b * 255)
  )
}
