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
import type { BlockValue, GameState } from '../types/GameState'

/**
 * 消去位置集合におけるはみ出しブロックのキー (Issue #71)。
 *
 * 盤面セルは `row * cols + col` (>= 0) で表すが、はみ出しブロックは
 * 盤面外 (row -1) にあるため、衝突しない負の番兵キーを 1 つ割り当てる
 * (同時に存在しうるはみ出しは 1 つだけなので 1 キーで足りる)。
 */
export const OVERFLOW_POSITION_KEY = -1

/**
 * fallingBlock が着地すべき整数 row を返す。着地しないなら null。
 *
 * - mutate しない。
 * - 落下ブロックの真下 (`fallingBlock.col` 列) を上から走査して、最初に存在する
 *   ブロックの 1 つ上 (= 着地 row) を返す。
 * - 列内にブロックが無ければ最下段 (`rows - 1`) を返す。
 * - 列が満杯 (最上段 row 0 が占有) なら `-1` を返す (= 水面より上に乗る
 *   はみ出し着地、Issue #71)。旧仕様の「0 を返して最上段へ上書きさせる」
 *   挙動は廃止した (#70 の上書き着地の解消)。
 * - 着地 row が `fallingBlock.row` より小さい (= もう通り過ぎてる) 場合も
 *   その着地 row をそのまま返す。着地したかどうかの判定は呼び出し側が
 *   `fallingBlock.row >= landingRow` で行う (水中物理で振動して row が
 *   小さくなる可能性があるため、呼び出し側はこの比較で判定する)。
 */
export function findLandingRow(state: GameState): number | null {
  const falling = state.fallingBlock
  if (falling === null) return null
  const { col } = falling
  if (col < 0 || col >= state.cols) return null

  // 列内の最上段にあるブロックの row を探す。
  let firstBlockRow = state.rows // = 何もない場合の番兵
  for (let r = 0; r < state.rows; r++) {
    if (state.board[r][col] !== null) {
      firstBlockRow = r
      break
    }
  }

  // 満杯列では firstBlockRow = 0 となり landing = -1 (はみ出し) になる。
  return firstBlockRow - 1
}

/**
 * fallingBlock を固定し、`state.fallingBlock` を null にする。
 *
 * - mutate する。
 * - row は `Math.round` で整数化してから固定する。
 * - row = -1 (満杯列の上) の場合は盤面に入れず `state.overflowBlock` に
 *   はみ出しブロックとして固定する (Issue #71)。既にはみ出しがある場合は
 *   上書きせず no-op (同時に存在しうるはみ出しは 1 つだけ)。
 * - 固定先の盤面セルが既に占有されている場合は上書きせず no-op
 *   (= fallingBlock は残る)。占有セルへの上書き着地は二度としない (#70)。
 * - 固定先が範囲外の場合は warning なしで no-op (= fallingBlock は残る)。
 *   呼び出し側で `findLandingRow` の戻り値を使って row を確定してから呼ぶことを推奨。
 */
export function lockFallingBlock(state: GameState): void {
  const falling = state.fallingBlock
  if (falling === null) return
  const row = Math.round(falling.row)
  const { col, value } = falling
  if (col < 0 || col >= state.cols) return
  if (row === -1) {
    if (state.overflowBlock) return
    state.overflowBlock = { value, col }
    state.fallingBlock = null
    return
  }
  if (row < 0 || row >= state.rows) return
  if (state.board[row][col] !== null) return
  state.board[row][col] = value
  state.fallingBlock = null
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
 * - はみ出しブロック (Issue #71) は自列の縦セグメントでのみ row 0 と連続
 *   として参加し、キーは `OVERFLOW_POSITION_KEY` で表す。
 *
 * 計算量: 列ごと・行ごとに O(n^2) で部分列を試すが、5x10 程度なら十分軽量。
 */
export function findClearablePositions(state: GameState): Set<number> {
  const result = new Set<number>()
  const { rows, cols, board } = state
  const overflow = state.overflowBlock ?? null

  // 縦方向: 各列を上から走査。
  // はみ出しブロック (Issue #71) は自列の縦セグメントでのみ、row 0 の
  // ブロックと連続として扱う (仮想的な row -1 として走査に含める)。
  // 横方向では row -1 のセグメントははみ出し単独になるため、横走査には
  // 含めない (単独セグメントは合計 7 になり得ず、7 単独も特別ルールで
  // 除外されるので、含めても結果は変わらない)。
  for (let c = 0; c < cols; c++) {
    let segment: { key: number; value: BlockValue }[] = []
    for (let r = -1; r <= rows; r++) {
      const cell =
        r === -1
          ? overflow !== null && overflow.col === c
            ? overflow.value
            : null
          : r < rows
            ? board[r][c]
            : null
      if (cell !== null) {
        segment.push({
          key: r === -1 ? OVERFLOW_POSITION_KEY : r * cols + c,
          value: cell,
        })
      }
      // 区切り (null or 末尾) で segment を flush。
      if ((cell === null || r === rows) && segment.length > 0) {
        processSegment(segment, result)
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
        processSegment(segment, result)
        segment = []
      }
    }
  }

  return result
}

/**
 * 連続区間 (隣接した非 null セルの並び) に対して消去判定を適用する。
 *
 * - 全部分列 (start..end inclusive) の合計をチェック
 *   - 合計 = 7 で、かつ 7 単独 (長さ 1 で値 7) は対象外
 *   - 合計 = 7 を満たす部分列内のすべての位置を `out` に追加
 * - 7 の連続: 区間内で値 7 が 3 個以上連続したらその位置を `out` に追加
 *
 * `entries` は `{ key, value }[]` で、key は座標を 1 次元化したもの。
 */
function processSegment(
  entries: { key: number; value: BlockValue }[],
  out: Set<number>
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
        for (let i = start; i <= end; i++) {
          out.add(entries[i].key)
        }
      }
    }
  }

  // 特別ルール: 値 7 が 3 個以上連続している区間。
  let runStart = -1
  for (let i = 0; i <= n; i++) {
    const isSeven = i < n && entries[i].value === 7
    if (isSeven && runStart === -1) {
      runStart = i
    } else if (!isSeven && runStart !== -1) {
      const length = i - runStart
      if (length >= 3) {
        for (let j = runStart; j < i; j++) {
          out.add(entries[j].key)
        }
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
    // はみ出しブロック (Issue #71) は盤面外キーで表される。
    if (key === OVERFLOW_POSITION_KEY) {
      if (state.overflowBlock) {
        state.overflowBlock = null
        cleared++
      }
      continue
    }
    const row = Math.floor(key / cols)
    const col = key % cols
    if (row < 0 || row >= rows || col < 0 || col >= cols) continue
    if (board[row][col] !== null) {
      board[row][col] = null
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
 * - はみ出しブロック (Issue #71) は自列の最上段より上にある値として
 *   詰め直しに参加する。自列に空きができれば盤面内へ沈み込み
 *   (`overflowBlock` は解消する)、列が満杯のままならはみ出しとして残る。
 *
 * アルゴリズム: 各列の値を上から順に集め (はみ出しは自列の先頭)、
 * 下から詰めて書き戻す。書き戻しで余った先頭側の値ははみ出しとして残す
 * (余るのは列が満杯のときのはみ出し 1 個だけ)。
 */
export function applyGravity(state: GameState): boolean {
  const { rows, cols, board } = state
  let moved = false
  const overflow = state.overflowBlock ?? null

  for (let c = 0; c < cols; c++) {
    const values: BlockValue[] = []
    if (overflow !== null && overflow.col === c) values.push(overflow.value)
    for (let r = 0; r < rows; r++) {
      const cell = board[r][c]
      if (cell !== null) values.push(cell)
    }

    // 下から詰めて書き戻す。盤面に収まらなかった分は vi 以下に残る。
    let vi = values.length - 1
    let writeRow = rows - 1
    for (; writeRow >= 0 && vi >= 0; writeRow--) {
      if (board[writeRow][c] !== values[vi]) moved = true
      board[writeRow][c] = values[vi]
      vi--
    }
    // 残りの上段は null で埋める。
    for (let r = writeRow; r >= 0; r--) {
      if (board[r][c] !== null) {
        board[r][c] = null
        moved = true
      }
    }

    if (overflow !== null && overflow.col === c) {
      if (vi < 0) {
        // はみ出しが盤面内へ沈み込んだ。
        state.overflowBlock = null
        moved = true
      }
      // vi >= 0 の場合は列が満杯で、はみ出しはそのまま残る。
    }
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
 * - はみ出しブロック (Issue #71) は自列の最上段より上 (row -1) にある
 *   ブロックとして参加し、1 ステップごとに 1 セルずつ沈む。自列に空きが
 *   あれば最終的に盤面内へ入り (`overflowBlock` は解消する)、列が満杯の
 *   ままならはみ出しとして残る。
 *
 * アルゴリズム: 列ごとに拡張座標 (pos 0 = はみ出し位置、pos r+1 = board[r])
 * でブロックを上から集め、`applyGravity` と同じ下詰め配置での各ブロックの
 * 目標 pos を求め、目標より上にあるブロックだけを pos + 1 に進める。
 * 目標 pos はブロック同士の順序を保った等間隔配置なので、1 セル進めても
 * 衝突 (同一セル占有) は起きない。
 */
export function applyGravityStep(state: GameState): boolean {
  const { rows, cols, board } = state
  let moved = false
  const overflow = state.overflowBlock ?? null

  for (let c = 0; c < cols; c++) {
    // 列内のブロックを拡張座標で上から順に集める (はみ出しは自列の先頭)。
    const entries: { pos: number; value: BlockValue }[] = []
    const hasOverflow = overflow !== null && overflow.col === c
    if (overflow !== null && overflow.col === c) {
      entries.push({ pos: 0, value: overflow.value })
    }
    for (let r = 0; r < rows; r++) {
      const cell = board[r][c]
      if (cell !== null) entries.push({ pos: r + 1, value: cell })
    }
    if (entries.length === 0) continue

    // applyGravity の下詰め配置では、先頭ブロックの目標 pos はここになる。
    const targetStart = rows + 1 - entries.length
    const newPositions = entries.map((entry, i) => {
      const target = targetStart + i
      return entry.pos < target ? entry.pos + 1 : entry.pos
    })
    if (newPositions.every((pos, i) => pos === entries[i].pos)) continue
    moved = true

    // 列を一旦空にしてから、1 セル進めた位置へ書き戻す。
    for (let r = 0; r < rows; r++) board[r][c] = null
    if (hasOverflow) state.overflowBlock = null
    entries.forEach((entry, i) => {
      const pos = newPositions[i]
      if (pos === 0) {
        state.overflowBlock = { value: entry.value, col: c }
      } else {
        board[pos - 1][c] = entry.value
      }
    })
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
  if (newCol < 0 || newCol >= state.cols) return false

  const rFloor = Math.floor(falling.row)
  const rCeil = Math.ceil(falling.row)
  for (const r of new Set([rFloor, rCeil])) {
    if (r < 0 || r >= state.rows) continue
    if (state.board[r][newCol] !== null) return false
  }
  return true
}

/**
 * 盤面に残っている 7 ブロックの個数を返す。
 *
 * - mutate しない。
 * - Issue #83 でスコア制に是正したため、現行ルールのクリア判定には使わない。
 *   はみ出し計数込みの純粋関数として、将来のパズルモード用に残す。
 */
export function countSevens(state: GameState): number {
  const { rows, cols, board } = state
  let n = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (board[r][c] === 7) n++
    }
  }
  // はみ出しブロック (Issue #71) も盤面上の 7 として数える。
  if (state.overflowBlock?.value === 7) n++
  return n
}
