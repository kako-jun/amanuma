/**
 * ピース (多セル落下ブロック) のモデルと純粋関数群 (Issue #110)。
 *
 * ピースは「アンカーセル + 相対オフセットを持つセル集合」で表す
 * (`FallingBlock.cells` / `QueuedPiece.cells`)。`col` / `row` / `velocity`
 * はアンカーセルのもので、回転はアンカー中心にセルオフセットを回す。
 *
 * 本モジュールの関数はすべて `GameState` だけに依存する純粋関数
 * (回転は判定 + 適用のため mutate する。JSDoc で明示する)。
 * 形状定義と出現ウェイトの定数はここに集約する (1 箇所だけ)。
 */
import type {
  BlockValue,
  FallingBlock,
  GameState,
  PieceCell,
  PieceShape,
  QueuedPiece,
} from '../types/GameState'
import { generateBlockValue, SEVEN_PROBABILITY } from './randomBlocks'

/**
 * セル中心が水面下になるアンカー行相当の閾値 (Issue #145)。
 *
 * セル中心は `rowFloat + 0.5` で、水面は board y=0。中心が水面下に
 * あるのは `rowFloat + 0.5 > 0` のときで、定数の値は着水閾値
 * `WATER_ENTRY_ROW = -0.5` (src/game/spawn.ts) と共通。ただし境界の
 * 述語は異なる: `enteredWater` は `nextRow >= -0.5` (水面到達で着水)
 * とするのに対し、沈水の棄却は `rowFloat > -0.5` の厳密な超過のみで、
 * 中心がちょうど水面にある場合は許容する。
 * spawn.ts は本モジュールに依存するため循環 import を避け、ここでは
 * 同値を定数として参照する (値を変えるときは spawn.ts と揃えること)。
 */
const WATER_ENTRY_ROW_VALUE = -0.5

/**
 * 保留中のお邪魔の値の並び (受け取り順) を返す (Issue #145)。mutate しない。
 *
 * モデル側の参照元は `GameState.pendingGarbage` のみ (設計は
 * src/types/GameState.ts のフィールドコメント参照)。PlayerBoard が
 * 運用キューと同期を取るため、純粋関数はここを読むだけでよい。
 * フィールドが無い局面 (シングル・旧セーブ等) は空として扱う。
 */
export function pendingGarbageOf(state: GameState): readonly BlockValue[] {
  return state.pendingGarbage ?? []
}

/**
 * 保留中のお邪魔が占める盤面座標 (col, row) の集合を返す (Issue #145)。
 *
 * 並び順に水面のすぐ上 (row -1) へ左から置き、列数を超えた分は
 * 1 段ずつ上へ折り返す — BoardRenderer の描画規則と同一の配置。
 * 保留が列数以下なら row -1 の列 [0, 件数) がそのまま占有範囲になる。
 * mutate しない。
 */
export function pendingGarbagePositions(
  state: GameState
): readonly { col: number; row: number }[] {
  return pendingGarbageOf(state).map((_, i) => ({
    col: i % state.cols,
    row: -1 - Math.floor(i / state.cols),
  }))
}

/**
 * 形状ごとの正規 (スポーン時) セルオフセット。
 *
 * アンカーセルは常に (0, 0) で、配列の先頭に置く。スポーン時の向きは
 * この定義そのもの:
 * - domino: 横向き (アンカーの右に 1 セル)
 * - l: 縦棒が下へ伸び、足が最下段で右へ出る
 * - j: l の鏡像 (足が最下段で左へ出る)
 * - straight: 横向き (アンカーが左端)
 */
export const SHAPE_CELL_OFFSETS: Record<
  PieceShape,
  readonly { dCol: number; dRow: number }[]
> = {
  single: [{ dCol: 0, dRow: 0 }],
  domino: [
    { dCol: 0, dRow: 0 },
    { dCol: 1, dRow: 0 },
  ],
  l: [
    { dCol: 0, dRow: 0 },
    { dCol: 0, dRow: 1 },
    { dCol: 1, dRow: 1 },
  ],
  j: [
    { dCol: 0, dRow: 0 },
    { dCol: 0, dRow: 1 },
    { dCol: -1, dRow: 1 },
  ],
  straight: [
    { dCol: 0, dRow: 0 },
    { dCol: 1, dRow: 0 },
    { dCol: 2, dRow: 0 },
  ],
}

/**
 * 形状の出現ウェイト (合計 1.0)。
 *
 * 1 セル 50% / 2 セル 20% / 3 セル 30% (3 セルは L・J・直線へ等分)。
 * Issue #110 の初期値で、調整はここの数値だけで完結させる。
 */
export const PIECE_SHAPE_WEIGHTS: readonly {
  shape: PieceShape
  weight: number
}[] = [
  { shape: 'single', weight: 0.5 },
  { shape: 'domino', weight: 0.2 },
  { shape: 'l', weight: 0.1 },
  { shape: 'j', weight: 0.1 },
  { shape: 'straight', weight: 0.1 },
]

/**
 * セル配置 (スポーン時の正規形) から形状を推定する。
 *
 * 落下ブロック (`FallingBlock`) は形状名を持たないため、オフセット
 * 集合を `SHAPE_CELL_OFFSETS` と照合して復元する。照合できない
 * 手構築ピースは `single` に倒す。mutate しない。
 */
export function inferPieceShape(cells: readonly PieceCell[]): PieceShape {
  const key = (list: readonly { dCol: number; dRow: number }[]): string =>
    list
      .map(c => `${c.dCol},${c.dRow}`)
      .sort()
      .join('|')
  const target = key(cells)
  for (const shape of Object.keys(SHAPE_CELL_OFFSETS) as PieceShape[]) {
    if (key(SHAPE_CELL_OFFSETS[shape]) === target) return shape
  }
  return 'single'
}

/** 値 1 つだけの 1 セルピースを作る (旧形式・お題キューの移行用)。 */
export function singleCellPiece(value: BlockValue): QueuedPiece {
  return { shape: 'single', cells: [{ value, dCol: 0, dRow: 0 }] }
}

/**
 * ランダムなピースを生成する。
 *
 * 形状は {@link PIECE_SHAPE_WEIGHTS} で抽選し、各セルの値は
 * `generateBlockValue` (従来のブロック値と同一分布) で個別に決める。
 * RNG は引数で差し替え可能 (テストで決定論化できる)。
 *
 * 干ばつ防止 (Issue #360): `sevenProbability` は各セルの値抽選へ
 * そのまま透過する。形状抽選と RNG の消費回数・順序は従来と不変。
 */
export function generatePiece(
  rng: () => number = Math.random,
  sevenProbability: number = SEVEN_PROBABILITY
): QueuedPiece {
  const r = rng()
  let acc = 0
  let shape: PieceShape = 'single'
  for (const entry of PIECE_SHAPE_WEIGHTS) {
    acc += entry.weight
    if (r < acc) {
      shape = entry.shape
      break
    }
  }
  const cells: PieceCell[] = SHAPE_CELL_OFFSETS[shape].map(offset => ({
    value: generateBlockValue(rng, sevenProbability),
    dCol: offset.dCol,
    dRow: offset.dRow,
  }))
  return { shape, cells }
}

/**
 * 落下ピースのセル集合を返す。
 *
 * `cells` が欠けている / 空の落下ブロック (任意局面の直接構築など) は
 * アンカーセルのみの 1 セルピースとして解釈する防御を含む。
 * mutate しない。
 */
export function fallingCells(falling: FallingBlock): readonly PieceCell[] {
  if (falling.cells !== undefined && falling.cells.length > 0) {
    return falling.cells
  }
  return [{ value: falling.value, dCol: 0, dRow: 0 }]
}

/** セル集合のアンカーセル (dCol = 0, dRow = 0) の値を返す。無ければ先頭。 */
export function anchorCellValue(cells: readonly PieceCell[]): BlockValue {
  const anchor = cells.find(c => c.dCol === 0 && c.dRow === 0)
  return (anchor ?? cells[0]).value
}

/** セル集合の dCol の最小値。 */
export function pieceMinDCol(cells: readonly PieceCell[]): number {
  return Math.min(...cells.map(c => c.dCol))
}

/** セル集合の dCol の最大値。 */
export function pieceMaxDCol(cells: readonly PieceCell[]): number {
  return Math.max(...cells.map(c => c.dCol))
}

/**
 * 落下ピースの最も下のセルの行 (浮動小数)。
 * 着水判定はアンカーではなくこの行で見る (Issue #110)。mutate しない。
 */
export function fallingLowestRow(falling: FallingBlock): number {
  return falling.row + pieceMaxDRow(fallingCells(falling))
}

/** セル集合の dRow の最小値。 */
export function pieceMinDRow(cells: readonly PieceCell[]): number {
  return Math.min(...cells.map(c => c.dRow))
}

/** セル集合の dRow の最大値 (= 最も下のセルのオフセット)。 */
export function pieceMaxDRow(cells: readonly PieceCell[]): number {
  return Math.max(...cells.map(c => c.dRow))
}

/**
 * セル集合を 4 方向すべてに回したときの dRow 最大値の最大値
 * (Issue #110 レビュー round3)。
 *
 * 物理の上端クランプの天井を「現在の向き」ではなく回転サイクル全体から
 * 導出するために使う。現在のセルの maxDRow から天井を決めると、空中
 * フェーズ中や落下途中の回転で天井そのものが動き、ピースがクランプで
 * 瞬間移動してしまう。サイクル最大値は回転不変なので、天井はピース
 * ごとに固定になる。形状名ではなくセル集合そのものから計算するため、
 * 手構築のセル集合でもそのまま使える。
 *
 * 形状ごとの値: single 0 / domino 1 / straight 2 / l 1 / j 1。
 * mutate しない。
 */
export function pieceRotationCycleMaxDRow(cells: readonly PieceCell[]): number {
  let max = pieceMaxDRow(cells)
  let rotated = cells
  for (let i = 0; i < 3; i++) {
    rotated = rotateCells(rotated, 'right')
    max = Math.max(max, pieceMaxDRow(rotated))
  }
  return max
}

/**
 * ピースの最も下にあるセル 1 つを返す (同点は配列順で先のもの)。
 * 着水・着地演出の代表点の算出に使う。mutate しない。
 */
export function pieceBottomCell(cells: readonly PieceCell[]): PieceCell {
  let bottom = cells[0]
  for (const cell of cells) {
    if (cell.dRow > bottom.dRow) bottom = cell
  }
  return bottom
}

/**
 * ピース全体が盤面の横幅に収まるスポーン列 (アンカー列) を返す。
 *
 * 希望列 (`desiredCol`、通常は盤面中央) を、ピースの左右のはみ出しが
 * 盤面内に収まる範囲へ寄せる。mutate しない。
 */
export function pieceSpawnColumn(
  cols: number,
  cells: readonly PieceCell[],
  desiredCol: number
): number {
  const minAnchor = -pieceMinDCol(cells)
  const maxAnchor = cols - 1 - pieceMaxDCol(cells)
  return Math.min(Math.max(desiredCol, minAnchor), maxAnchor)
}

/** 回転方向。'left' = 反時計回り (CCW)、'right' = 時計回り (CW)。 */
export type RotateDirection = 'left' | 'right'

/**
 * セルオフセットをアンカー中心に 90° 回した新しいセル集合を返す。
 *
 * 画面座標 (行は下向きが +) での回転:
 * - CW ('right'): (dCol, dRow) → (-dRow, dCol) (右のセルが下へ回る)
 * - CCW ('left'): (dCol, dRow) → (dRow, -dCol)
 *
 * アンカーセル (0, 0) は回転しても (0, 0) のまま。mutate しない。
 */
export function rotateCells(
  cells: readonly PieceCell[],
  direction: RotateDirection
): PieceCell[] {
  // -dRow / -dCol は元の値が 0 のとき -0 を生むため、各成分に + 0 して
  // -0 を +0 に正規化する (-0 は Object.is / 深い等価判定で +0 と区別される)。
  return cells.map(cell =>
    direction === 'right'
      ? { value: cell.value, dCol: -cell.dRow + 0, dRow: cell.dCol + 0 }
      : { value: cell.value, dCol: cell.dRow + 0, dRow: -cell.dCol + 0 }
  )
}

/** 回転検証の追加条件 (Issue #145)。{@link rotateFallingBlock} の引数と共用。 */
export interface RotationValidationOptions {
  /**
   * 落下ピースが空中フェーズ (容器の上空で待機中) にあるか。
   *
   * フェーズの所有者は PlayerBoard (`airPhaseRemainingMs`) で、本関数は
   * タイマーを持たないため、呼び出し側が明示的に渡す (隠れたグローバルや
   * 行からの推測はしない)。true のときだけ「沈水ルール」が効く。
   * 既定 (未指定) は false = 落下フェーズ扱いで、従来の呼び出しは不変。
   */
  inAirPhase?: boolean
}

/**
 * 回転後のセル集合が、アンカー列 `anchorCol` で成立するかを判定する。
 *
 * - 全セルが列 [0, cols) の範囲内にあること
 * - 全セルの行 (浮動小数のアンカー行 + dRow) が rows 未満であること
 *   (盤面より上、負の行は可)
 * - 盤面内 (行 >= 0) のセルが、既に固定された盤面セルと重ならないこと。
 *   アンカー行が浮動小数で揺れるため、衝突判定は `canMoveFallingTo` と
 *   同じく floor / ceil の両方の整数行で見る
 * - 保留中のお邪魔干渉 (Issue #145): セルが保留お邪魔の占有位置
 *   ({@link pendingGarbagePositions}: row -1 の段、折り返し含む) と
 *   重ならないこと。行の扱いは盤面衝突と同じ floor / ceil の両方で見る。
 *   保留が無ければこの検査は無条件に通る (シングル等は従来通り)。
 * - 沈水ルール (Issue #145、空中フェーズのみ): `options.inAirPhase` が
 *   true のとき、いずれかのセルの中心 (`rowFloat + 0.5`) が水面
 *   (board y=0) より下になる姿勢は不可。直線 3 マスは軸が端のブロック
 *   のため、スポーン (アンカー行 -2) で縦にすると最下セルが row 0
 *   (中心 +0.5) に届き、空中待機中なのに先端が沈んで見えるため。
 *   落下フェーズでは本ルールは適用せず、通常の入水は従来通り。
 *
 * mutate しない。
 */
function canPlaceCells(
  state: GameState,
  cells: readonly PieceCell[],
  anchorCol: number,
  anchorRow: number,
  options: RotationValidationOptions = {}
): boolean {
  const garbagePositions = pendingGarbagePositions(state)
  for (const cell of cells) {
    const col = anchorCol + cell.dCol
    if (col < 0 || col >= state.cols) return false
    const rowFloat = anchorRow + cell.dRow
    if (rowFloat >= state.rows) return false
    // 沈水ルール (空中フェーズのみ、Issue #145): セル中心が水面下に
    // なる姿勢は不可。閾値は着水判定 (WATER_ENTRY_ROW) と同値。
    if (options.inAirPhase === true && rowFloat > WATER_ENTRY_ROW_VALUE) {
      return false
    }
    const rFloor = Math.floor(rowFloat)
    const rCeil = Math.ceil(rowFloat)
    for (const r of new Set([rFloor, rCeil])) {
      // 保留お邪魔干渉 (Issue #145): 占有位置は盤面の上 (負の行) に
      // あるため、盤面範囲のスキップより前に見る。
      if (garbagePositions.some(p => p.row === r && p.col === col)) {
        return false
      }
      if (r < 0 || r >= state.rows) continue
      if (state.board[r][col] !== null) return false
    }
  }
  return true
}

/** 回転時に試すアンカー列キック (この順に試す)。 */
export const ROTATION_KICKS: readonly number[] = [0, -1, 1]

/**
 * 落下ピースをアンカー中心に 90° 回転させる (Issue #110 / #145)。
 *
 * - mutate する (成功時のみ)。失敗したら state は一切変わらない。
 * - その場で成立しなければ、アンカー列キック [0, -1, +1] の順に試す。
 *   Issue #145 の追加検証 (保留お邪魔干渉・空中フェーズの沈水ルール) は
 *   全キック候補に同じく適用する (`canPlaceCells` 参照)。
 * - 回転可否は「結果のみ」で判定する (Issue #141): 判定は回転後の最終
 *   セル配置 (`canPlaceCells`) に対してだけ行い、回転途中の掃引経路
 *   (中間姿勢) は一切衝突判定しない。描画側の滑らかな回転アニメーション
 *   (`src/game/rotationAnimation.ts`) も描画専用で、本関数の結果には
 *   干渉しない。
 * - 空中フェーズ・落下フェーズのどちらでも呼べる (フェーズ管理は
 *   呼び出し側の責務で、本関数はタイマーに触れない)。空中フェーズか
 *   どうかは `options.inAirPhase` で明示的に渡すこと (沈水ルールの
 *   適用可否が変わる。未指定は落下フェーズ扱い)。
 *
 * @returns 回転できたら true。
 */
export function rotateFallingBlock(
  state: GameState,
  direction: RotateDirection,
  options: RotationValidationOptions = {}
): boolean {
  const falling = state.fallingBlock
  if (falling === null) return false
  const rotated = rotateCells(fallingCells(falling), direction)
  for (const kick of ROTATION_KICKS) {
    const anchorCol = falling.col + kick
    if (!canPlaceCells(state, rotated, anchorCol, falling.row, options)) {
      continue
    }
    falling.cells = rotated
    falling.col = anchorCol
    // アンカーセルの値は回転しても変わらないが、不変条件
    // (value = アンカーセルの値) をここで明示的に保つ。
    falling.value = anchorCellValue(rotated)
    return true
  }
  return false
}
