/**
 * 盤面ロジック (Issue #18)。
 *
 * - 着地計算 (`findLandingRow`)
 * - 落下ブロックの固定 (`lockFallingBlock`)
 * - 消去判定 (`findClearablePositions`)
 * - 消去実行 (`clearCells`)
 * - 重力適用 (`applyGravity` / `applyGravityStep`)
 *
 * 純粋関数を基本とするが、`GameState` を mutate する関数 (lock / clear / gravity) と
 * mutate しない判定関数 (findLandingRow / findClearablePositions) は JSDoc で
 * 明示する。後者のみテスト時に「同じ盤面で何度呼んでも結果が変わらない」前提を
 * 利用できる。
 */
import type { BlockValue, GameState, OverflowCell } from '../types/GameState'
import { fallingCells } from './piece'

/**
 * 消去位置集合におけるはみ出しセルのキー (Issue #71 / #110)。
 *
 * 盤面セルは `row * cols + col` (>= 0) で表すが、はみ出しセルは盤面外
 * (row <= -1) にあり、同列に複数存在しうるため、(col, row) から一意に
 * 決まる負のキーを割り当てる: `-1 - ((-row - 1) * 1024 + col)`。
 * 盤面キー (>= 0) とは衝突しない。
 */
const OVERFLOW_KEY_STRIDE = 1024

/** はみ出しセル (col, row) の消去位置キー。row は -1 以下。 */
export function overflowPositionKey(col: number, row: number): number {
  return -1 - ((-row - 1) * OVERFLOW_KEY_STRIDE + col)
}

/** キーがはみ出しセルのものか (負のキーか)。 */
export function isOverflowPositionKey(key: number): boolean {
  return key < 0
}

/** はみ出しセルのキーを (col, row) に戻す。 */
export function decodeOverflowPositionKey(key: number): {
  col: number
  row: number
} {
  const n = -key - 1
  return {
    col: n % OVERFLOW_KEY_STRIDE,
    row: -Math.floor(n / OVERFLOW_KEY_STRIDE) - 1,
  }
}

/** state のはみ出しセル一覧 (未設定なら空)。mutate しない。 */
export function overflowCellsOf(state: GameState): readonly OverflowCell[] {
  return state.overflowCells ?? []
}

// ----------------------------------------------------------------------
// お邪魔由来マーク (Issue #159)
// ----------------------------------------------------------------------
//
// 盤面は値しか保持しないため、お邪魔由来かどうかは `state.garbageCells`
// (盤面と同寸法の boolean グリッド) と `OverflowCell.garbage` で保持する
// (設計の詳細は GameState.garbageCells の JSDoc 参照)。以下の移動系関数は
// 全て値とマークを対で運ぶ。マークが一切無い局面ではグリッド自体を
// 作らない (フィールドの有無による往復同一性を崩さないため、
// はみ出しフィールドと同じ方針)。同じ理由で、マークを消す操作の結果
// グリッドが全 false になったら、その場でグリッド自体を取り除く
// (`setGarbageMark` の false 経路が一元的に行う — PR #167 レビュー nit)。
// これにより「マーク無しの live 局面」は、グリッドを持ったことがあるか
// どうかにかかわらず常にフィールド不在の形になり、codec の decode 側
// 正規化 (全 false → フィールド無し) と live 側で形が一致する。

/** (row, col) の盤面セルがお邪魔由来か。mutate しない。 */
export function isGarbageBoardCell(
  state: GameState,
  row: number,
  col: number
): boolean {
  return state.garbageCells?.[row]?.[col] === true
}

/** グリッドが無ければ盤面と同寸法の全 false グリッドを作る。mutate する。 */
function ensureGarbageGrid(state: GameState): boolean[][] {
  if (state.garbageCells === undefined) {
    state.garbageCells = Array.from({ length: state.rows }, () =>
      Array.from({ length: state.cols }, () => false)
    )
  }
  return state.garbageCells
}

/**
 * (row, col) の盤面セルをお邪魔由来としてマークする。mutate する。
 * お邪魔が盤面へ着地する経路 (PlayerBoard の dropPendingGarbage) 専用。
 */
export function markGarbageBoardCell(
  state: GameState,
  row: number,
  col: number
): void {
  ensureGarbageGrid(state)[row][col] = true
}

/**
 * グリッドが全 false なら、グリッド自体を取り除く。mutate する。
 * マークを消す全ての経路は `setGarbageMark` の false 経路を通るため、
 * ここで一元的に剪定すれば、最後のマークが消えた局面は常に
 * 「グリッドを持ったことのない局面」と同じ形 (フィールド不在) になる。
 * 全 false のグリッドを取り除いても `isGarbageBoardCell` の結果は
 * 変わらない (不在でも false) ため、重力系関数の途中経過で呼んでも
 * 安全であり、その後 true を書く場合は `ensureGarbageGrid` が作り直す。
 */
function pruneGarbageGridIfEmpty(state: GameState): void {
  if (
    state.garbageCells !== undefined &&
    state.garbageCells.every(row => row.every(cell => !cell))
  ) {
    // 代入で undefined にするのではなくフィールド自体を消す
    // (`in` 演算子でも不在になるようにし、マークを持ったことのない
    // 局面と形を完全に一致させる)。
    delete state.garbageCells
  }
}

/**
 * (row, col) のマークを設定する。mutate する。
 * false の設定はグリッドが既にあるときだけ書き、無い局面にグリッドを
 * 作らない。true の設定は必要ならグリッドを作る。
 * false の設定で最後のマークが消えた場合はグリッド自体を取り除く
 * (`pruneGarbageGridIfEmpty`)。マークを消す経路は全てここを通る:
 * `clearCells` の消去、`lockFallingBlock` の固定、`applyGravity` /
 * `applyGravityStep` の列書き戻し (値がはみ出しへ押し出された場合を
 * 含む)、`applyLockedCellsGravityStep` の対象セル取り除き — いずれも
 * 書き戻しの過程で false を書くため、最終マークの消失は必ず捕捉される。
 */
function setGarbageMark(
  state: GameState,
  row: number,
  col: number,
  garbage: boolean
): void {
  if (garbage) {
    ensureGarbageGrid(state)[row][col] = true
  } else if (state.garbageCells !== undefined) {
    state.garbageCells[row][col] = false
    pruneGarbageGridIfEmpty(state)
  }
}

/**
 * fallingBlock が着地すべき整数 row を返す。着地しないなら null。
 *
 * - mutate しない。
 * - 戻り値はアンカー行。ピースが跨ぐ列ごとに、その列でピースの現在位置
 *   より下にある最初の障害物 (固定セル / 盤面の底) の 1 つ上に、最も下の
 *   ピースセルが来るアンカー行を求め、最小のものを返す (Issue #110)。
 *   1 セルピースでは従来と同一になる。
 * - 障害物は「ピースの現在位置から見て下」だけを探す (Issue #149)。
 *   旧仕様は列の最上セルを無条件に障害物としていたため、張り出しの下の
 *   空洞へ横から滑り込んだピースが、現在位置より上にあるスタック最上部を
 *   着地行として受け取り、最上部へワープして固定されてしまった。
 *   走査開始行はその列で最も上にあるピースセルの現在行 (切り上げ) と
 *   する。ピースのスパン内には固定セルは存在し得ない (横移動・回転の
 *   衝突判定が保証する) ため、通常のスタックでは開始行を最上セルに
 *   しても最下セルにしても同じ障害物が見つかり、結果は従来と一致する。
 *   多セルピースが満杯列へはみ出し着地する局面 (Issue #71 / #110) でも、
 *   ピースより上のセルは障害物にならないため従来の負の着地行を保てる。
 *   唯一の例外は、ピースのセル範囲内に固定セルがある「めり込み」局面
 *   (通常プレイでは到達不能) で、その列では最上セルを障害物とする
 *   防御分岐を残す (詳細は実装側コメント参照)。
 * - 列内に (ピースより下に) ブロックが無ければ、その列の寄与は
 *   最下段基準になる。
 * - 列が満杯 (最上段 row 0 が占有) でピースがその上に居るなら、その列の
 *   寄与は負になる (= 水面より上に乗るはみ出し着地、Issue #71)。旧仕様の
 *   「0 を返して最上段へ上書きさせる」挙動は廃止した (#70 の解消)。
 * - 着地 row が `fallingBlock.row` より小さい (= もう通り過ぎてる) 場合も
 *   その着地 row をそのまま返す。着地したかどうかの判定は呼び出し側が
 *   `fallingBlock.row >= landingRow` で行う (水中物理で振動して row が
 *   小さくなる可能性があるため、呼び出し側はこの比較で判定する)。
 */
export function findLandingRow(state: GameState): number | null {
  const falling = state.fallingBlock
  if (falling === null) return null
  const cells = fallingCells(falling)

  // ピースが跨ぐ列ごとに、その列で最も下にあるピースセルが、現在位置
  // より下の最初の障害物 / 床に接するアンカー行を求め、最も小さい
  // (= 最初に接する) ものを着地行とする。
  let landing: number | null = null
  const seenDCols = new Set<number>()
  for (const cell of cells) {
    if (seenDCols.has(cell.dCol)) continue
    seenDCols.add(cell.dCol)
    const col = falling.col + cell.dCol
    if (col < 0 || col >= state.cols) return null
    let bottomDRow = -Infinity
    let topDRow = Infinity
    for (const other of cells) {
      if (other.dCol !== cell.dCol) continue
      if (other.dRow > bottomDRow) bottomDRow = other.dRow
      if (other.dRow < topDRow) topDRow = other.dRow
    }

    // 現在位置より下の最初の固定セルを探す (Issue #149)。走査はその列で
    // 最も上にあるピースセルの現在行 (切り上げ) から始める。ピースより
    // 上にある固定セル (張り出し等) は障害物として数えない。
    //
    // 例外 (防御): ピースのセルが占める行範囲内に固定セルがある =
    // ピースがスタックにめり込んだ局面では、その列の最上セルを
    // 障害物とする (旧来の満杯列はみ出し着地の意味論を保つ)。範囲は
    // 最上セルの floor 行から最下セルの floor 行までとする。最下セルが
    // 小数行で下の障害物へ fractionally に触れているだけの通常の着地
    // 接近 (障害物は ceil 行にある) はめり込みではないため含めない。
    // 通常プレイでは横移動・回転の衝突判定と着地判定がめり込み局面を
    // 作らないため、この分岐が実プレイの着地行に影響することはない。
    const spanLo = Math.floor(falling.row + topDRow)
    const spanHi = Math.floor(falling.row + bottomDRow)
    let embedded = false
    for (
      let r = Math.max(0, spanLo);
      r <= Math.min(state.rows - 1, spanHi);
      r++
    ) {
      if (state.board[r][col] !== null) {
        embedded = true
        break
      }
    }
    const scanStart = embedded
      ? 0
      : Math.max(0, Math.ceil(falling.row + topDRow))
    let obstacleRow = state.rows // = 盤面の底 (何もない場合の番兵)
    for (let r = scanStart; r < state.rows; r++) {
      if (state.board[r][col] !== null) {
        obstacleRow = r
        break
      }
    }

    // 満杯列の上にピースが居れば obstacleRow = 0 となり、その列の寄与は
    // -1 - bottomDRow (はみ出し側) になる。
    const candidate = obstacleRow - 1 - bottomDRow
    if (landing === null || candidate < landing) landing = candidate
  }
  return landing
}

/**
 * ロックで固定されたセルの位置 (Issue #143)。
 *
 * `lockFallingBlock` が固定した各セルの (value, col, row)。row < 0 は
 * はみ出しセル。ロック直後の settle (`applyLockedCellsGravityStep`) が
 * 「ピースのセル」を識別するための実行時情報であり、GameState には
 * 保存しない (シリアライズ対象外)。
 */
export interface LockedCell {
  value: BlockValue
  col: number
  row: number
}

/**
 * fallingBlock を固定し、`state.fallingBlock` を null にする。
 *
 * - mutate する。
 * - アンカー row は `Math.round` で整数化してから、各セルを
 *   (col + dCol, row + dRow) へ固定する (Issue #110)。
 * - row < 0 のセルは盤面に入れず `state.overflowCells` へはみ出しセル
 *   として固定する (Issue #71 / #110)。
 * - 固定は全セル一括 (PR #127 レビュー): 先に全セルの固定先を検証し、
 *   1 セルでも固定できないセル (盤面範囲外 / 既に占有された盤面セル /
 *   既存はみ出しと同一 (col, row)) があれば、1 セルも置かず
 *   `fallingBlock` を残す (全体 no-op)。部分的に固定して残りのセルの
 *   値を黙って失うことはしない。占有セルへの上書き着地は二度と
 *   しない (#70)。
 * - 通常経路では着地計算 (`findLandingRow`) が固定先の空きを保証する
 *   ため、この全体 no-op は防御的な扱いに留まり、通常プレイの着地が
 *   部分固定になることは元々なかった。
 *   呼び出し側で `findLandingRow` の戻り値を使って row を確定してから呼ぶことを推奨。
 * - 戻り値 (Issue #143): 固定したセルの位置一覧 (`LockedCell[]`)。
 *   固定しなかった場合 (fallingBlock が無い / 全体 no-op) は null。
 *   呼び出し側はこれをロック直後の settle に渡し、固定されたセルの
 *   うち接地していないものをセル単位で落とす。
 */
export function lockFallingBlock(state: GameState): LockedCell[] | null {
  const falling = state.fallingBlock
  if (falling === null) return null
  const anchorRow = Math.round(falling.row)
  const cells = fallingCells(falling)
  const targets: LockedCell[] = cells.map(cell => ({
    value: cell.value,
    col: falling.col + cell.dCol,
    row: anchorRow + cell.dRow,
  }))
  // 事前検証: 全セルの固定先が空いていること。はみ出し同士の重複
  // (同一ピース内の 2 セルが同じ (col, row) を指す) はオフセットの
  // 一意性から起きないが、既存はみ出しとの重複はありうる。
  const existingOverflow = state.overflowCells ?? []
  for (const target of targets) {
    if (target.col < 0 || target.col >= state.cols) return null
    if (target.row < 0) {
      if (
        existingOverflow.some(o => o.col === target.col && o.row === target.row)
      ) {
        return null
      }
      continue
    }
    if (target.row >= state.rows) return null
    if (state.board[target.row][target.col] !== null) return null
  }
  for (const target of targets) {
    if (target.row < 0) {
      // 盤面より上ははみ出しセルとして固定する (Issue #71 / #110)。
      ;(state.overflowCells ??= []).push({
        value: target.value,
        col: target.col,
        row: target.row,
      })
      continue
    }
    state.board[target.row][target.col] = target.value
    // プレイヤー自身のピースはお邪魔由来ではない (Issue #159)。固定先に
    // 残っていたマークがあれば落とす (通常は空セルなのでマークも無い)。
    setGarbageMark(state, target.row, target.col, false)
  }
  state.fallingBlock = null
  return targets
}

/**
 * 消去グループ 1 件 (Issue #166)。
 *
 * スコアリング (Issue #166) は「グループ単位」で計算するため、消去検出は
 * 位置の平坦な集合だけでなく、グループごとの構成も返せる必要がある。
 * 1 グループは次のいずれか:
 * - 合計 7 グループ: 1 つの連続区間 (縦または横) の中で合計が 7 になる
 *   部分列 1 つ。部分列同士がセルを共有することもある (例: [6,1,6] の
 *   [6,1] と [1,6]) — その場合は別グループとして数える (従来の
 *   `processSegment` が部分列を全列挙していた意味論のまま)。
 * - 7 連続グループ (特別消去): 1 つの連続区間の中で値 7 が 3 個以上
 *   連続する「最大の」連続 1 つ。長さは {@link ClearGroup.sevenRunLength}。
 *   従来の特別ルール (board.ts の `processSegment`) が抽出していた
 *   連続そのものであり、合計 7 グループとは重ならない (7 を含む部分列は
 *   単独の 7 を除き合計が 7 を超えるため、通常ルールではマッチしない)。
 *
 * 縦と横は別々に走査するため、十字型に交わる消去では交点のセルを
 * 共有する 2 グループ (縦 1 件 + 横 1 件) になる。
 */
export interface ClearGroup {
  /** グループを構成するセル位置の集合 (`row * cols + col`、はみ出しは負キー)。 */
  positions: Set<number>
  /** グループを構成するブロック数 (= `positions.size`)。 */
  blockCount: number
  /** 7 連続の特別消去グループか。 */
  isSevenRun: boolean
  /** 7 連続の長さ (`isSevenRun` のときのみ非 null、3 以上)。 */
  sevenRunLength: number | null
}

/**
 * 消去対象の座標を集合で返す (`row * cols + col` で 1 次元化)。
 *
 * - mutate しない。
 * - 縦・横の連続区間それぞれについて、全部分列 (start..end) の合計を計算し、
 *   合計が 7 なら部分列内の全セル位置を結果に追加する。
 * - 7 ブロックの特別ルール: 連続区間内で「値が 7」が連続している部分を抽出し、
 *   長さ 3 以上のときだけその位置を追加する。7+7 では消えず、7+7+7 で消える。
 * - 7 を含む合計 = 7 の部分列 (= 単独の 7 一個) は通常ルールではマッチしないので
 *   重複懸念はない。
 * - はみ出しセル (Issue #71 / #110) は自列の縦セグメントでのみ自分の行
 *   (row <= -1) の位置で参加し、キーは `overflowPositionKey(col, row)`
 *   で表す。横セグメントには参加しない。
 *
 * 計算量: 列ごと・行ごとに O(n^2) で部分列を試すが、5x10 程度なら十分軽量。
 *
 * 実装は {@link findClearGroups} の和集合であり、両者は常に対象セルが
 * 一致する (検出の一本化、Issue #166)。
 */
export function findClearablePositions(state: GameState): Set<number> {
  const result = new Set<number>()
  for (const group of findClearGroups(state)) {
    for (const key of group.positions) result.add(key)
  }
  return result
}

/**
 * 消去グループの一覧を返す (Issue #166)。
 *
 * - mutate しない。
 * - 戻り値の全グループの位置の和集合が {@link findClearablePositions} と
 *   完全に一致する (本関数が検出の正本で、平坦な集合はその射影)。
 * - 走査順は従来通り「縦 (列ごと) → 横 (行ごと)」で、各区間内では
 *   合計 7 グループ (部分列の列挙順) → 7 連続グループの順に並ぶ。
 * - お邪魔由来のブロックも通常ブロックと区別しない: グループは値と
 *   位置だけで決まり、由来情報は一切見ない (Issue #159 / #166)。
 */
export function findClearGroups(state: GameState): ClearGroup[] {
  const groups: ClearGroup[] = []
  const { rows, cols, board } = state
  const overflow = overflowCellsOf(state)

  // 縦方向: 各列を上から走査。
  // はみ出しセル (Issue #71 / #110) は自列の縦セグメントでのみ、自分の
  // 行 (row <= -1) の位置で走査に含める。同列に複数ある場合は行の
  // 昇順に並び、row 0 側へ連続する。はみ出しの無い行は区切りになる。
  // 横方向でははみ出しは参加しない (横セグメントは盤面行だけ)。
  for (let c = 0; c < cols; c++) {
    const columnOverflow = overflow
      .filter(o => o.col === c)
      .sort((a, b) => a.row - b.row)
    const overflowByRow = new Map(columnOverflow.map(o => [o.row, o.value]))
    const startRow = columnOverflow.length > 0 ? columnOverflow[0].row : 0
    let segment: { key: number; value: BlockValue }[] = []
    for (let r = startRow; r <= rows; r++) {
      const cell =
        r < 0 ? (overflowByRow.get(r) ?? null) : r < rows ? board[r][c] : null
      if (cell !== null) {
        segment.push({
          key: r < 0 ? overflowPositionKey(c, r) : r * cols + c,
          value: cell,
        })
      }
      // 区切り (null or 末尾) で segment を flush。
      if ((cell === null || r === rows) && segment.length > 0) {
        processSegment(segment, groups)
        segment = []
      }
    }
  }

  // 横方向: 各行を左から走査。
  for (let r = 0; r < rows; r++) {
    let segment: { key: number; value: BlockValue }[] = []
    for (let c = 0; c <= cols; c++) {
      const cell = c < cols ? board[r][c] : null
      if (cell !== null) {
        segment.push({ key: r * cols + c, value: cell })
      }
      if ((cell === null || c === cols) && segment.length > 0) {
        processSegment(segment, groups)
        segment = []
      }
    }
  }

  return groups
}

/**
 * 連続区間 (隣接した非 null セルの並び) に対して消去判定を適用し、
 * 見つけたグループを `groups` へ追加する (Issue #166)。
 *
 * - 全部分列 (start..end inclusive) の合計をチェック
 *   - 合計 = 7 で、かつ 7 単独 (長さ 1 で値 7) は対象外
 *   - 合計 = 7 を満たす部分列 1 つが合計 7 グループ 1 件になる
 * - 7 の連続: 区間内で値 7 が 3 個以上連続する最大の連続 1 つが
 *   7 連続グループ 1 件になる
 *
 * `entries` は `{ key, value }[]` で、key は座標を 1 次元化したもの。
 */
function processSegment(
  entries: { key: number; value: BlockValue }[],
  groups: ClearGroup[]
): void {
  const n = entries.length
  if (n === 0) return

  // 通常ルール: 合計 7 の部分列を全列挙。
  // 7 単独セル (合計 = 7 だが長さ 1) は特別ルールで扱うのでここでは除外。
  for (let start = 0; start < n; start++) {
    let sum = 0
    for (let end = start; end < n; end++) {
      sum += entries[end].value
      if (sum > 7) break // 全部正の整数なので sum > 7 で打ち切り。
      if (sum === 7) {
        const length = end - start + 1
        // 長さ 1 で値 7 の場合は特別ルール側に処理を任せる。
        if (length === 1 && entries[start].value === 7) {
          continue
        }
        const positions = new Set<number>()
        for (let i = start; i <= end; i++) {
          positions.add(entries[i].key)
        }
        groups.push({
          positions,
          blockCount: positions.size,
          isSevenRun: false,
          sevenRunLength: null,
        })
      }
    }
  }

  // 特別ルール: 値 7 が 3 個以上連続している区間 (最大の連続が 1 グループ)。
  let runStart = -1
  for (let i = 0; i <= n; i++) {
    const isSeven = i < n && entries[i].value === 7
    if (isSeven && runStart === -1) {
      runStart = i
    } else if (!isSeven && runStart !== -1) {
      const length = i - runStart
      if (length >= 3) {
        const positions = new Set<number>()
        for (let j = runStart; j < i; j++) {
          positions.add(entries[j].key)
        }
        groups.push({
          positions,
          blockCount: positions.size,
          isSevenRun: true,
          sevenRunLength: length,
        })
      }
      runStart = -1
    }
  }
}

/**
 * 与えられた座標集合のセルを null にする。
 *
 * - mutate する。
 * - 戻り値は実際に消した個数 (= 元々 null でないセルの個数)。
 */
export function clearCells(state: GameState, positions: Set<number>): number {
  let cleared = 0
  const { cols, rows, board } = state
  for (const key of positions) {
    // はみ出しセル (Issue #71 / #110) は盤面外キーで表される。
    if (isOverflowPositionKey(key)) {
      const { col, row } = decodeOverflowPositionKey(key)
      const list = state.overflowCells ?? []
      const idx = list.findIndex(o => o.col === col && o.row === row)
      if (idx >= 0) {
        list.splice(idx, 1)
        cleared++
      }
      continue
    }
    const row = Math.floor(key / cols)
    const col = key % cols
    if (row < 0 || row >= rows || col < 0 || col >= cols) continue
    if (board[row][col] !== null) {
      board[row][col] = null
      // マークはセルと一緒に消える (Issue #159)。はみ出し側はセル自体が
      // リストから除かれるため、マーク (OverflowCell.garbage) も一緒に消える。
      setGarbageMark(state, row, col, false)
      cleared++
    }
  }
  return cleared
}

/**
 * 重力適用。各列で null セルを下に詰める (= 上のブロックが落ちる)。
 *
 * - mutate する。
 * - 戻り値: 1 つでもセルが動いたかどうか。
 * - はみ出しセル (Issue #71 / #110) は自列の列の先頭の値として
 *   詰め直しに参加する。自列に空きができれば盤面内へ沈み込み、
 *   列が満杯のままならはみ出しとして残る。
 *
 * アルゴリズム: 各列の値を上から順に集め (はみ出しは自列の先頭、行順)、
 * 下から詰めて書き戻す。書き戻しで余った先頭側の値は、row 0 の直上に
 * 詰めたはみ出しセルとして残す。
 */
export function applyGravity(state: GameState): boolean {
  const { rows, cols, board } = state
  let moved = false
  const previousOverflow = overflowCellsOf(state)
  const nextOverflow: OverflowCell[] = []

  for (let c = 0; c < cols; c++) {
    // 値とお邪魔由来マーク (Issue #159) を対で集める。マークは値と
    // 一緒に下詰めされ、盤面へ書き戻る / はみ出しへ押し出される。
    const values: { value: BlockValue; garbage: boolean }[] = []
    const columnOverflow = previousOverflow
      .filter(o => o.col === c)
      .sort((a, b) => a.row - b.row)
    for (const o of columnOverflow) {
      values.push({ value: o.value, garbage: o.garbage === true })
    }
    for (let r = 0; r < rows; r++) {
      const cell = board[r][c]
      if (cell !== null) {
        values.push({ value: cell, garbage: isGarbageBoardCell(state, r, c) })
      }
    }

    // 下から詰めて書き戻す。盤面に収まらなかった分は vi 以下に残る。
    let vi = values.length - 1
    let writeRow = rows - 1
    for (; writeRow >= 0 && vi >= 0; writeRow--) {
      if (
        board[writeRow][c] !== values[vi].value ||
        isGarbageBoardCell(state, writeRow, c) !== values[vi].garbage
      ) {
        moved = true
      }
      board[writeRow][c] = values[vi].value
      setGarbageMark(state, writeRow, c, values[vi].garbage)
      vi--
    }
    // 残りの上段は null で埋める。
    for (let r = writeRow; r >= 0; r--) {
      if (board[r][c] !== null) {
        board[r][c] = null
        moved = true
      }
      setGarbageMark(state, r, c, false)
    }

    // 盤面に収まらなかった先頭側の値は、row 0 の直上に詰めた
    // はみ出しセルとして残る (行順は値の順序を保つ)。
    const leftover = vi + 1
    const newColumnOverflow: OverflowCell[] = []
    for (let i = 0; i < leftover; i++) {
      newColumnOverflow.push({
        value: values[i].value,
        col: c,
        row: i - leftover,
        ...(values[i].garbage ? { garbage: true } : {}),
      })
    }
    if (
      JSON.stringify(
        columnOverflow.map(o => [o.value, o.row, o.garbage === true])
      ) !==
      JSON.stringify(
        newColumnOverflow.map(o => [o.value, o.row, o.garbage === true])
      )
    ) {
      moved = true
    }
    nextOverflow.push(...newColumnOverflow)
  }

  // はみ出しが関与する場合のみフィールドを書き換える (無関係な局面で
  // フィールドの有無を変えて往復同一性を崩さないため)。
  if (previousOverflow.length > 0 || nextOverflow.length > 0) {
    state.overflowCells = nextOverflow
  }

  return moved
}

/**
 * 重力を 1 セル分だけ適用する (Issue #107)。
 *
 * - mutate する。
 * - 戻り値: 1 つでもセルが動いたかどうか。呼び出し側は false になるまで
 *   繰り返し呼ぶことで落下を段階的に進められる。
 * - 各ブロックは最終位置 (`applyGravity` が一括で置く位置) に向けて
 *   最大 1 セルだけ進む。繰り返し呼ぶと `applyGravity` 1 回と完全に同じ
 *   最終盤面に収束し、収束後は false を返して何も変えない (冪等)。
 * - はみ出しセル (Issue #71 / #110) は自列の行座標 (負) にあるセル
 *   として参加し、1 ステップごとに 1 セルずつ沈む。自列に空きが
 *   あれば最終的に盤面内へ入り、列が満杯のままならはみ出しとして残る。
 *
 * アルゴリズム: 列ごとにブロックを行座標 (はみ出しは負、盤面は
 * 0..rows-1) で上から集め、`applyGravity` と同じ下詰め配置での各
 * ブロックの目標行を求め、目標より上にあるブロックだけを行 + 1 に進める。
 * 目標 pos はブロック同士の順序を保った等間隔配置なので、1 セル進めても
 * 衝突 (同一セル占有) は起きない。
 */
export function applyGravityStep(state: GameState): boolean {
  const { rows, cols, board } = state
  let moved = false
  const previousOverflow = overflowCellsOf(state)
  let nextOverflow: OverflowCell[] | null = null

  for (let c = 0; c < cols; c++) {
    // 列内のブロックを行座標 (はみ出しは負、盤面は 0..rows-1) で
    // 上から順に集める。お邪魔由来マーク (Issue #159) も値と対で運ぶ。
    const entries: { pos: number; value: BlockValue; garbage: boolean }[] = []
    const columnOverflow = previousOverflow
      .filter(o => o.col === c)
      .sort((a, b) => a.row - b.row)
    for (const o of columnOverflow) {
      entries.push({ pos: o.row, value: o.value, garbage: o.garbage === true })
    }
    for (let r = 0; r < rows; r++) {
      const cell = board[r][c]
      if (cell !== null) {
        entries.push({
          pos: r,
          value: cell,
          garbage: isGarbageBoardCell(state, r, c),
        })
      }
    }
    if (entries.length === 0) continue

    // applyGravity の下詰め配置では、先頭ブロックの目標行はここになる。
    const targetStart = rows - entries.length
    const newPositions = entries.map((entry, i) => {
      const target = targetStart + i
      return entry.pos < target ? entry.pos + 1 : entry.pos
    })
    if (newPositions.every((pos, i) => pos === entries[i].pos)) continue
    moved = true

    // 列を一旦空にしてから、1 セル進めた位置へ書き戻す。
    for (let r = 0; r < rows; r++) {
      board[r][c] = null
      setGarbageMark(state, r, c, false)
    }
    if (nextOverflow === null) {
      nextOverflow = previousOverflow.filter(o => o.col !== c)
    } else {
      nextOverflow = nextOverflow.filter(o => o.col !== c)
    }
    entries.forEach((entry, i) => {
      const pos = newPositions[i]
      if (pos < 0) {
        nextOverflow!.push({
          value: entry.value,
          col: c,
          row: pos,
          ...(entry.garbage ? { garbage: true } : {}),
        })
      } else {
        board[pos][c] = entry.value
        setGarbageMark(state, pos, c, entry.garbage)
      }
    })
  }

  if (nextOverflow !== null) {
    nextOverflow.sort((a, b) => a.col - b.col || a.row - b.row)
    state.overflowCells = nextOverflow
  }

  return moved
}

/**
 * ロックしたピースのセルだけに重力を 1 セル分適用する (Issue #143)。
 *
 * - mutate する (`state` と `cells` の各要素の row)。
 * - 戻り値: 対象セルのうち 1 つでも動いたかどうか。呼び出し側は false に
 *   なるまで繰り返し呼ぶことで、ロックしたセルをセル単位で落とし切れる
 *   (連結の解除)。対象外のセルは一切動かさない。
 * - 各対象セルは、自列にある対象外セルのうち自分の真下に最も近いもの
 *   (無ければ床) と、その下に既に接地した対象セルとに支持される位置まで
 *   落ちる。対象セル同士の上下順序は保たれる。同列の対象セルは下のもの
 *   から目標行を決めるため、1 セル進めても衝突は起きない
 *   (`applyGravityStep` と同じ考え方)。
 * - はみ出しの対象セル (row < 0) も自列の行座標にあるセルとして参加し、
 *   自列に空きがあれば 1 ステップごとに 1 セルずつ沈んで盤面内へ入る。
 *   満杯列の上では支持が row 0 になるため動かず、はみ出しとして残る
 *   (Issue #70 / #71 の意味論は変えない)。
 * - 既に全対象セルが接地していれば false を返して何も変えない (冪等)。
 *   1 セルピースは着地時点で必ず接地しているため、常に従来通り no-op。
 */
export function applyLockedCellsGravityStep(
  state: GameState,
  cells: readonly LockedCell[]
): boolean {
  if (cells.length === 0) return false
  const { rows, board } = state
  let moved = false

  // 列ごとに処理する (対象セルは列を跨いで干渉しない)。
  const cols = [...new Set(cells.map(c => c.col))]
  for (const col of cols) {
    const targets = cells.filter(c => c.col === col)
    const targetKeys = new Set(targets.map(c => c.row))

    // 支持になる対象外セルの行 (はみ出しは負、盤面は 0..rows-1)。
    const blockers: number[] = []
    for (const o of overflowCellsOf(state)) {
      if (o.col === col && !targetKeys.has(o.row)) blockers.push(o.row)
    }
    for (let r = 0; r < rows; r++) {
      if (board[r][col] !== null && !targetKeys.has(r)) blockers.push(r)
    }

    // 目標行: 下の対象セルから順に、真下の支持 (blocker か床) と
    // 既に決まった下の対象セルの目標行 - 1 のうち小さい方。現在行より
    // 上へは動かさない。
    const sorted = [...targets].sort((a, b) => b.row - a.row)
    const targetRowOf = new Map<LockedCell, number>()
    let settledBelow: number | null = null
    for (const cell of sorted) {
      let support = rows // 床の番兵 (row = rows の直上が最下段)。
      for (const b of blockers) {
        if (b > cell.row && b < support) support = b
      }
      let target = support - 1
      if (settledBelow !== null) target = Math.min(target, settledBelow - 1)
      target = Math.max(target, cell.row)
      targetRowOf.set(cell, target)
      settledBelow = target
    }
    if (sorted.every(c => targetRowOf.get(c) === c.row)) continue

    // 列内の対象セルを一旦取り除いてから、1 セル進めた位置へ書き戻す。
    if (state.overflowCells) {
      state.overflowCells = state.overflowCells.filter(
        o => !(o.col === col && targetKeys.has(o.row))
      )
    }
    for (const cell of targets) {
      if (cell.row >= 0) {
        board[cell.row][col] = null
        setGarbageMark(state, cell.row, col, false)
      }
    }
    for (const cell of targets) {
      const target = targetRowOf.get(cell)!
      if (cell.row < target) {
        cell.row += 1
        moved = true
      }
      if (cell.row < 0) {
        ;(state.overflowCells ??= []).push({
          value: cell.value,
          col,
          row: cell.row,
        })
      } else {
        board[cell.row][col] = cell.value
        // 対象セルはロックしたプレイヤー自身のピースであり、お邪魔由来
        // マークは付かない (Issue #159)。支持側 (対象外) のセルは動か
        // ないため、そのマークもそのまま残る。
        setGarbageMark(state, cell.row, col, false)
      }
    }
  }

  return moved
}

/**
 * fallingBlock を `newCol` 列に移動できるかを判定する (Issue #20)。
 *
 * - mutate しない。
 * - fallingBlock が null なら false。
 * - `newCol` が盤面範囲外なら false。
 * - 落下中ブロックは row が浮動小数で揺れるため、衝突判定では
 *   `Math.floor(falling.row)` と `Math.ceil(falling.row)` の両方の整数行をチェックする
 *   (どちらかの行で既にブロックがある列へは横移動禁止)。
 * - 板上に占有セルが無く、範囲内であれば true。
 *
 * 呼び出し側 (`GameScene`) は本関数で確認したうえで `state.fallingBlock.col` を
 * 書き換える。
 */
export function canMoveFallingTo(state: GameState, newCol: number): boolean {
  const falling = state.fallingBlock
  if (falling === null) return false
  if (!Number.isInteger(newCol)) return false

  // ピースの全セルについて、移動先で盤面内に収まり、固定済みセルと
  // 重ならないことを確認する (Issue #110)。
  for (const cell of fallingCells(falling)) {
    const col = newCol + cell.dCol
    if (col < 0 || col >= state.cols) return false
    const rowFloat = falling.row + cell.dRow
    if (Math.floor(rowFloat) >= state.rows) return false
    const rFloor = Math.floor(rowFloat)
    const rCeil = Math.ceil(rowFloat)
    for (const r of new Set([rFloor, rCeil])) {
      if (r < 0 || r >= state.rows) continue
      if (state.board[r][col] !== null) return false
    }
  }
  return true
}

/**
 * 盤面に残っている 7 ブロックの個数を返す。
 *
 * - mutate しない。
 * - Issue #148: タイムアタック (= お題ゲーム) のクリア判定
 *   (`isTimeAttackCleared` in `src/game/mode.ts`) が使う。はみ出しセルも
 *   盤面上の 7 として数える。
 */
export function countSevens(state: GameState): number {
  const { rows, cols, board } = state
  let n = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (board[r][c] === 7) n++
    }
  }
  // はみ出しセル (Issue #71 / #110) も盤面上の 7 として数える。
  for (const o of overflowCellsOf(state)) {
    if (o.value === 7) n++
  }
  return n
}
