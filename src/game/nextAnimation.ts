/**
 * Next 表示のキュー進行アニメーションの補間計算 (Issue #103)。
 *
 * Next パネル (`src/scenes/NextPanel.ts`) のキュー変化を滑らかに見せる
 * ための純粋関数の置き場。PixiJS の表示オブジェクトには一切触れず、
 * 「経過時間 → 各プレビューの位置・サイズ・alpha」の計算だけを担う。
 * シーン側は結果のポーズをスプライト等へ適用するだけにする。
 *
 * アニメーションの構成 (キューが 1 つ進んだとき):
 * - flying: 旧 1 つ目が 1 つ目ポーズからスポーン位置ポーズへ飛ぶ。
 * - promoted: 旧 2 つ目が 2 つ目ポーズから 1 つ目ポーズへ昇格する
 *   (位置・サイズ・alpha を補間)。
 * - entering: 新しい 2 つ目が 2 つ目ポーズの少し下・透明から定位置へ
 *   入ってくる。
 */

/** プレビュー 1 個の描画ポーズ (パネルローカル座標, px)。 */
export interface PreviewPose {
  x: number
  y: number
  /** 一辺 [px]。 */
  size: number
  alpha: number
}

/** キュー進行アニメーション全体の長さ [ms]。 */
export const NEXT_QUEUE_ANIMATION_MS = 300

/** 新しい 2 つ目が定位置より下から入ってくる距離 [px]。 */
export const NEXT_ENTER_OFFSET_PX = 20

/** 0..1 にクランプする。 */
export function clamp01(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

/** easeOutCubic (開始が速く、終わりに向けて滑らかに減速する)。 */
export function easeOutCubic(t: number): number {
  const c = clamp01(t)
  return 1 - Math.pow(1 - c, 3)
}

/** 線形補間。 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** 2 つのポーズを t (0..1、そのままの比率) で補間する。 */
export function interpolatePose(
  from: PreviewPose,
  to: PreviewPose,
  t: number
): PreviewPose {
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    size: lerp(from.size, to.size, t),
    alpha: lerp(from.alpha, to.alpha, t),
  }
}

/** 経過時間 [ms] からアニメーションの進行率 (0..1) を返す。 */
export function animationProgress(
  elapsedMs: number,
  durationMs: number = NEXT_QUEUE_ANIMATION_MS
): number {
  if (durationMs <= 0) return 1
  return clamp01(elapsedMs / durationMs)
}

/** キュー進行 1 回ぶんの 3 ポーズ。 */
export interface QueueAdvancePoses {
  /** 旧 1 つ目: 1 つ目ポーズ → スポーン位置ポーズ。 */
  flying: PreviewPose
  /** 旧 2 つ目: 2 つ目ポーズ → 1 つ目ポーズ。 */
  promoted: PreviewPose
  /** 新 2 つ目: 2 つ目ポーズの下・透明 → 2 つ目ポーズ。 */
  entering: PreviewPose
}

/**
 * キュー進行アニメーションの各ポーズを進行率から計算する。
 *
 * `progress` は 0..1 の生の進行率で、イージングは本関数が適用する。
 * `spawnPose` は 1 つ目の到達点 = 落下ブロックのスポーン位置
 * (パネルローカル座標)。到達点で実物の落下ブロック描画へ引き継ぐため、
 * 呼び出し側は落下ブロックのセル位置・サイズに一致するポーズを渡すこと
 * (BoardRenderer が重ねる sin 横揺れ ±2.4px はポーズには含めないため、
 * 引き継ぎ時にその分だけの横ずれは残る)。
 */
export function queueAdvancePoses(
  progress: number,
  firstPose: PreviewPose,
  secondPose: PreviewPose,
  spawnPose: PreviewPose
): QueueAdvancePoses {
  const t = easeOutCubic(progress)
  return {
    flying: interpolatePose(firstPose, spawnPose, t),
    promoted: interpolatePose(secondPose, firstPose, t),
    entering: interpolatePose(
      {
        x: secondPose.x,
        y: secondPose.y + NEXT_ENTER_OFFSET_PX,
        size: secondPose.size,
        alpha: 0,
      },
      secondPose,
      t
    ),
  }
}

/**
 * 2 つ目だけが差し替わったときの入場ポーズ (下・透明 → 定位置)。
 * キュー進行ではない局面差し替え (復元等) でも 2 つ目が滑らかに入る。
 */
export function enteringSecondPose(
  progress: number,
  secondPose: PreviewPose
): PreviewPose {
  const t = easeOutCubic(progress)
  return interpolatePose(
    {
      x: secondPose.x,
      y: secondPose.y + NEXT_ENTER_OFFSET_PX,
      size: secondPose.size,
      alpha: 0,
    },
    secondPose,
    t
  )
}
