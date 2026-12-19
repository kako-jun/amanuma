/**
 * ブロック生成 (Issue #18)。
 *
 * 旧スリーセブン仕様: 1〜6 を各 17%、7 を 2% (= 計 104% に揺らぐが、
 * 内部実装では 1〜6 は累積閾値で振り分け、7 だけ別判定で正確に 2% にする)。
 *
 * Issue #360 で「7 の干ばつ防止」を追加した: 最後に 7 が出てから消した
 * ブロック数 (`GameState.clearsSinceSeven`) に応じて 7 の確率が段階的に
 * 上がる。確率はカウンタだけから決まる純粋関数
 * {@link sevenProbabilityForClears} で求め、閾値の写像だけが変わる
 * (RNG の消費回数・順序は従来と一切変えない)。
 *
 * テスタビリティのため `rng` を引数で差し替えられる。デフォルトは Math.random。
 */
import type { BlockValue } from '../types/GameState'

/** 7 の出現確率 (= 2%)。 */
export const SEVEN_PROBABILITY = 0.02

/**
 * 干ばつ防止の確率ステップ表 (Issue #360)。
 *
 * `minClears` は「最後に 7 が出てから消したブロック数」の下限で、
 * その値以上になったら対応する `probability` (セルごとの 7 の確率) が
 * 適用される。基本確率 ({@link SEVEN_PROBABILITY}) から上限 8% まで
 * 15 消去ごとに +1.5 ポイントずつ上がる。難易度とは直交し、確率に
 * 難易度は一切絡めない。
 */
export const SEVEN_DROUGHT_STEPS: readonly {
  minClears: number
  probability: number
}[] = [
  { minClears: 0, probability: SEVEN_PROBABILITY },
  { minClears: 15, probability: 0.035 },
  { minClears: 30, probability: 0.05 },
  { minClears: 45, probability: 0.065 },
  { minClears: 60, probability: 0.08 },
]

/**
 * 最後に 7 が出てから消したブロック数から、次に生成するセルの
 * 7 の確率を求める純粋関数 (Issue #360)。
 *
 * カウンタだけから決まり、副作用は無い。負数・非整数・非有限の
 * 入力は安全側に倒す: 非有限は 0 として扱い、負数は 0 へ切り上げ、
 * 非整数は切り捨ててからステップ表を引く。
 */
export function sevenProbabilityForClears(clearsSinceSeven: number): number {
  const clears = Number.isFinite(clearsSinceSeven)
    ? Math.max(0, Math.floor(clearsSinceSeven))
    : 0
  let probability = SEVEN_PROBABILITY
  for (const step of SEVEN_DROUGHT_STEPS) {
    if (clears >= step.minClears) probability = step.probability
  }
  return probability
}

/**
 * 1〜7 のブロックを生成する。
 *
 * 出現確率:
 * - `7`: `sevenProbability` (既定は `SEVEN_PROBABILITY` = 2%)
 * - `1`〜`6`: 残り (1 - sevenProbability) を 6 等分
 *
 * 旧仕様 (1〜6 各 17%、7 が 2%) は合計が 104% で歪なため、本実装では
 * 「7 を抜き出し、残りを 1〜6 で等分」する形に正規化する。
 *
 * 干ばつ防止 (Issue #360): 呼び出し側は
 * {@link sevenProbabilityForClears} で求めた確率を第 2 引数で渡せる。
 * 変わるのは閾値の写像だけで、RNG は従来通り 1 回だけ消費する。
 * お邪魔の値生成 (1〜6) には本関数を使わないため影響しない。
 *
 * @param rng `() => number` で `[0, 1)` を返す。テスト時に差し替え可。
 * @param sevenProbability このセルの 7 の確率。既定は基本確率 2%。
 */
export function generateBlockValue(
  rng: () => number = Math.random,
  sevenProbability: number = SEVEN_PROBABILITY
): BlockValue {
  const r = rng()
  if (r < sevenProbability) return 7

  // 残り [sevenProbability, 1.0) を 6 等分。
  const remaining = r - sevenProbability
  const span = (1 - sevenProbability) / 6
  const idx = Math.min(5, Math.floor(remaining / span))
  return (idx + 1) as BlockValue
}
