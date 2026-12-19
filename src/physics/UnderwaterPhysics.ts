import type { GameDifficulty, GameState } from '../types/GameState'
import { SPAWN_ROW, WATER_ENTRY_ROW } from '../game/spawn'
import { fallingCells, pieceRotationCycleMaxDRow } from '../game/piece'

/**
 * 水中物理パラメータ。row/s 単位で扱う (1 行 = `cellSize` ピクセルだが、
 * ピクセル換算は描画側 (`BoardRenderer`) の責任で、物理計算はピクセル解像度に
 * 依存しない)。
 *
 * モデルは 1 次元 (縦方向のみ) の自由落下 + 浮力 + 粘性抵抗:
 *   `a = WATER_GRAVITY - WATER_BUOYANCY - WATER_DRAG * velocity`
 *
 * 重力 > 浮力なのでブロックは下に沈むが、粘性抵抗のおかげで急加速せず、
 * 終端速度に近づきながら「ふわっと」落ちる挙動になる。Issue #16 のゴールは
 * この縦方向の減衰振動感を出すこと。横揺れ・着水エフェクトは Issue #17 で
 * 別途追加する。
 *
 * - WATER_GRAVITY: 下向き重力加速度 [row/s^2]。通常重力より弱め。
 * - WATER_BUOYANCY: 上向き浮力 [row/s^2]。重力の約 1/3 で、ブロックは沈む方向。
 * - WATER_DRAG: 粘性抵抗係数 [1/s]。速度に比例した減衰、大きいほどブレーキ強。
 *   ふつう (normal) の値であり、難易度別の実際の抵抗は
 *   {@link waterDragForDifficulty} で導出する (Issue #362)。モデル式の
 *   `WATER_DRAG` はその導出値と読み替えること。
 * - ENTRY_DRAG: 入水ゾーンで追加される粘性抵抗係数 [1/s] (Issue #81)。
 * - ENTRY_DRAG_DEPTH_ROWS: 入水ゾーンの深さ [row] (Issue #81)。
 * - MAX_VELOCITY: 終端速度の安全上限 [row/s]。
 *
 * 空中区間 (Issue #75): ブロック中心が水面より上 (`row < WATER_ENTRY_ROW`)
 * にある間は水の中ではないため、浮力・粘性抵抗を適用せず重力のみの
 * 自由落下にする (加速度 = WATER_GRAVITY = 18 row/s^2)。スポーン位置
 * (row=-2) から中心が水面を跨ぐ (row=-0.5) までの 1.5 セルを静止から
 * 落ちると約 0.41 秒・着水速度 約 7.5 row/s (理論値 約 7.3) で、「間延びしない短い落下」
 * になる。
 *
 * 入水ゾーン (Issue #81): 水中に入った直後の深さ
 * `ENTRY_DRAG_DEPTH_ROWS` (1.5 row) の区間では、通常の粘性抵抗に加えて
 * `ENTRY_DRAG` の追加抵抗が働き、ブロックは着水速度 約 7.5 row/s (理論値 約 7.3) から
 * 約 5.2 row/s まで「ほわっと」減速してから、ゾーンを抜けた後に水中
 * 終端速度 (約 7.5 row/s) へ再加速して沈む (数値はふつうの場合)。追加抵抗の係数 (fade) は
 * 水面で最大 (1) になり、深さに対する smoothstep
 * (`fade = 1 - (3t^2 - 2t^3)`, `t = 深さ / ENTRY_DRAG_DEPTH_ROWS`) で
 * ゾーン下端で 0 に滑らかに消えるため、ゾーン退出時に加速度は跳ねない。
 * 状態は持たず深さだけから導出するので、セーブ復元 (row から導出) の
 * 設計には影響しない。ゾーンより深い水中では従来の浮力・抵抗モデルに
 * 戻る。
 */
export const WATER_GRAVITY = 18.0
export const WATER_BUOYANCY = 6.0
export const WATER_DRAG = 1.6

/**
 * 難易度別の水中粘性抵抗係数 [1/s] (Issue #362)。
 *
 * 終端速度 = (WATER_GRAVITY − WATER_BUOYANCY) / 抵抗 なので、抵抗が
 * 小さいほど速く沈む: やさしい 1.85 (≈ 6.5 row/s) / ふつう
 * {@link WATER_DRAG} 1.6 (≈ 7.5 row/s) / むずかしい 1.40 (≈ 8.6 row/s)。
 * 難易度未指定 (旧 state) はふつうとして扱う: `gameDifficultyOf` の
 * 既定 (やさしい) は初回体験と開始盤面プール選択のためのもので、
 * 落下速度の導出には使わない (Issue #362 の計画: 未指定・旧 state は
 * normal)。
 */
export function waterDragForDifficulty(
  difficulty: GameDifficulty | undefined
): number {
  switch (difficulty ?? 'normal') {
    case 'easy':
      return 1.85
    case 'hard':
      return 1.4
    case 'normal':
      return WATER_DRAG
  }
}

export const ENTRY_DRAG = 4.0
export const ENTRY_DRAG_DEPTH_ROWS = 1.5
export const MAX_VELOCITY = 12.0

/**
 * 入水ゾーン内の追加抵抗係数 (0〜1) をブロック中心の深さから導出する。
 *
 * 水面 (`WATER_ENTRY_ROW`) で 1、ゾーン下端 (`ENTRY_DRAG_DEPTH_ROWS` の
 * 深さ) で 0 になり、その間は 0〜1 を取る。水面以浅 (`depth <= 0`) でも
 * 1 を返すが、呼び出しは水中分岐内でのみ行われるため空中区間の計算には
 * 影響しない。smoothstep で補間するため下端の前後で加速度が不連続に
 * 跳ねない (Issue #81)。
 */
function entryDragFade(row: number): number {
  const depth = row - WATER_ENTRY_ROW
  if (depth <= 0) return 1
  if (depth >= ENTRY_DRAG_DEPTH_ROWS) return 0
  const t = depth / ENTRY_DRAG_DEPTH_ROWS
  const smoothstep = t * t * (3 - 2 * t)
  return 1 - smoothstep
}

/**
 * 空中区間を静止から自由落下したブロックが `row` に達した時点の速度 [row/s]
 * (Issue #105)。`v = sqrt(2 * WATER_GRAVITY * (row - SPAWN_ROW))` で、
 * スポーン位置 (`SPAWN_ROW`) 以浅では 0。
 *
 * 長押し fast-fall を空中で離したときの「通常速度への復帰」に使う: 空中
 * 区間には粘性抵抗が無いため速度は自然減衰せず、通常落下で到達しうる
 * 速度へ明示的にクランプする必要がある (水中では抵抗で自然に減衰する)。
 */
export function freeFallVelocityAtRow(row: number): number {
  return Math.sqrt(2 * WATER_GRAVITY * Math.max(0, row - SPAWN_ROW))
}

/** タブ非アクティブ復帰時などのスパイク対策で、1 ステップで許容する最大 deltaMS。 */
const MAX_STEP_MS = 50

/** 上端 (スポーン位置 = ビーカー上空) で跳ね返るときの反発係数。`0` に近いほどぬるっと止まる。 */
const TOP_BOUNCE_COEFFICIENT = 0.5

/**
 * 1 ステップぶん `state.fallingBlock` の水中物理を進める。
 *
 * - `state.fallingBlock` が `null` なら何もしない。
 * - `deltaMS` は Pixi の `Ticker.deltaMS` (前フレームからの経過ミリ秒) を想定。
 *   タブ復帰時の巨大値で位置がジャンプしないよう、内部で {@link MAX_STEP_MS} に
 *   クランプする。`deltaMS = 0` (初回呼び出し直後など) は no-op に等価。
 * - 上端 (ピースごとの天井, 後述) では小さな反発を入れて速度を反転する
 *   (係数 0.5)。水面 (`row = 0`) はスポーン位置より下なので素通りする (Issue #68)。
 *   下端 (`row > rows - 1`) では `row` を最大値にクランプし、
 *   `velocity` を 0 にしてその場で停止させる。**着水後の board セル固定処理
 *   (`board[r][c] = value`) は本関数の責務外** (Issue #17 / #18 で実装予定)。
 *
 * `GameState` を mutate する点を除けば外部依存のない純粋関数なので、後続 Issue
 * でテストを導入したら単体検証が容易にできる (本 Issue では Vitest 未導入)。
 */
export function stepUnderwaterPhysics(state: GameState, deltaMS: number): void {
  const falling = state.fallingBlock
  if (falling === null) return

  // 異常系: 負値・NaN は no-op、巨大値はクランプ。
  if (!Number.isFinite(deltaMS) || deltaMS <= 0) return
  const clampedMS = Math.min(deltaMS, MAX_STEP_MS)
  const dt = clampedMS / 1000

  // semi-implicit Euler: velocity を先に更新してから row を更新する。
  // 水中: a = g - b - c * v  (符号は下向きを + として定義)。
  // 入水ゾーン (Issue #81): 水面から ENTRY_DRAG_DEPTH_ROWS の深さまでは
  // 抵抗係数に ENTRY_DRAG * fade (fade は深さの smoothstep) を上乗せし、
  // 着水直後だけほわっと減速させる。状態を持たず深さから導出する。
  // 空中 (中心が水面より上, Issue #75): 浮力・抵抗なしの自由落下 a = g。
  // 区間の判定はステップ開始時点の row で行う (意図した設計)。そのため
  // 速度が大きいステップ (最大 12 row/s × 50ms = 0.6 セル) では、水面を
  // 跨ぐ 1 ステップが丸ごと自由落下加速度で計算されうる。着水速度への
  // 影響は E2 テストの実測許容 (±0.6 row/s) の範囲内であり、着水判定
  // enteredWater の意味論 (跨いだかどうか) 自体は変わらない。
  // 水中抵抗は難易度で導出する (Issue #362)。入水ゾーンの追加抵抗も
  // 同じ難易度抵抗に上乗せし、ゾーン内外で抵抗の基準を一貫させる。
  const waterDrag = waterDragForDifficulty(state.difficulty)
  const aNet =
    falling.row < WATER_ENTRY_ROW
      ? WATER_GRAVITY
      : WATER_GRAVITY -
        WATER_BUOYANCY -
        (waterDrag + ENTRY_DRAG * entryDragFade(falling.row)) *
          falling.velocity
  let nextVelocity = falling.velocity + aNet * dt

  // 終端速度の安全上限。物理パラメータ的にも MAX_VELOCITY を超えないはずだが、
  // dt スパイクや将来のパラメータ調整に備えてクランプする。
  if (nextVelocity > MAX_VELOCITY) nextVelocity = MAX_VELOCITY
  else if (nextVelocity < -MAX_VELOCITY) nextVelocity = -MAX_VELOCITY

  let nextRow = falling.row + nextVelocity * dt

  // 上端クランプ + 反発。スポーンはビーカー上空 (SPAWN_ROW, Issue #68)
  // から始まるため、水面 (row=0) はクランプせず通過させる。
  // 天井はピース依存 (Issue #110): spawnNextBlock はピースの底面が
  // 1 セルピースと同じ高さでホバーするよう、アンカー行を
  // SPAWN_ROW - pieceMaxDRow に置く (L/J は -3)。アンカー基準の
  // 一律 SPAWN_ROW クランプでは L/J が空中フェーズ終了直後の
  // 1 ステップで 1 セル瞬間移動してしまうため、天井もピースごとに
  // 導出する。
  // 天井は回転不変にする (Issue #110 レビュー round3): 現在のセルの
  // maxDRow から導出すると、空中フェーズ中 (物理を進めない間は回転
  // 自由) や落下途中の回転で天井自体が動いてしまう。例えば L を
  // アンカー -3 で反時計回りに平たくすると maxDRow が 1 → 0 になり、
  // 天井が -3 → -2 へ上がって最初の物理ステップで 1 セル瞬間移動する。
  // そのため天井は回転サイクル全体の maxDRow の最大値
  // (pieceRotationCycleMaxDRow: single 0 / domino 1 / straight 2 /
  // l・j 1) から導出し、ピースごとに固定する。天井は single では
  // 従来の SPAWN_ROW と一致し (-2)、domino -3 / straight -4 /
  // L・J -3 になる。ゲームで生成されるスポーンアンカー
  // (SPAWN_ROW - 現在の maxDRow) が天井を超えることはない。
  // 手構築・復元されたブロックがそのピースの天井より上にある場合
  // (例: L ピースで row=-4) も、天井 (L では -3) までだけ引き下げ、
  // それより下へは押し込まない。
  const topRow = SPAWN_ROW - pieceRotationCycleMaxDRow(fallingCells(falling))
  if (nextRow < topRow) {
    nextRow = topRow
    if (nextVelocity < 0) {
      nextVelocity = -nextVelocity * TOP_BOUNCE_COEFFICIENT
    }
  }

  // 下端 (コップ底側) クランプ。着水後の固定処理は Issue #17 / #18 で行う。
  const maxRow = state.rows - 1
  if (nextRow > maxRow) {
    nextRow = maxRow
    if (nextVelocity > 0) {
      nextVelocity = 0
    }
  }

  falling.velocity = nextVelocity
  falling.row = nextRow
}
