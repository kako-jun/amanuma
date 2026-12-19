/**
 * ブロックのスポーンと Next キュー進行 (Issue #68)。
 *
 * 規律4: スポーンまわりは `src/game/` に切り出す。判定系
 * (`spawnColumn` / `enteredWater`) は純粋関数だが、
 * `spawnNextBlock` は純粋関数ではなく、渡された `state` を進める mutate
 * 関数である (fallingBlock のセットと Next キューの前進・末尾補充を行う)。
 * RNG は引数で注入できるため、テストではスタブ差し替えで決定論化できる。
 * 従来は PlayerBoard / GameScene / main.ts にスポーン処理が重複していたが、
 * 本モジュールに一本化する。
 *
 * スポーン位置: ビーカー上空 = 盤面上方。`row = SPAWN_ROW (-2)` のブロックは
 * board y=-2..-1 の 1 セルを占め、その底面は board y=-1 の線 = 水面
 * (board y=0) のちょうど 1 セル (1 ブロック分) 上にある。つまり空中フェーズ中、
 * ホバーするブロックの底面と水面の間にはちょうど 1 セル分の空間が空く
 * (Issue #75)。ブロックはここから落ち、中心が水面 (board y=0) を跨いだ
 * 瞬間に着水スプラッシュが出る ({@link enteredWater})。
 */
import type {
  FallingBlock,
  GameDifficulty,
  GameState,
} from '../types/GameState'
import {
  anchorCellValue,
  fallingLowestRow,
  generatePiece,
  pieceMaxDRow,
  pieceSpawnColumn,
} from './piece'
import { sevenProbabilityForClears } from './randomBlocks'

/** Next キューに保持するブロック数 (次に落ちるブロックとその次のブロック)。 */
export const NEXT_QUEUE_LENGTH = 2

/**
 * スポーン行 (Issue #75 で -1 → -2 に再定義)。
 *
 * ブロックは row -2 の 1 セルを占める。その底面は board y=-1 で、
 * 水面 (board y=0) との間隔はちょうど 1 セル (= CELL_SIZE 48px)。
 * はみ出しブロック (満杯列の上に乗るブロック、Issue #71) は row -1 を
 * 占めるため、スポーン位置とは 1 セル分ずれて重ならない。落下ブロックは
 * 落下中に row -1 を通過するが、着地判定 (`findLandingRow` /
 * `fallingBlock.row >= landingRow`) は従来通りで影響を受けない。
 */
export const SPAWN_ROW = -2

/**
 * 空中フェーズの長さ (ms, Issue #71)。ふつう (normal) の値であり、
 * 難易度別の実際の長さは {@link airPhaseMsForDifficulty} で導出する
 * (Issue #362)。
 *
 * スポーンしたブロックはこの時間だけ空中に留まり、その間プレイヤーは
 * 左右移動で列を選べる。満了すると落下フェーズへ移る。↓ (高速落下) は
 * 着水前は無効なため空中フェーズを終わらせることはない (Issue #174)。
 * 空中フェーズを即時に終わらせるのはハードドロップだけである。
 * 単一定数としてここに置き、docs/rules.md にも値を明記する。
 */
export const AIR_PHASE_MS = 2000

/**
 * 難易度別の空中フェーズの長さ [ms] (Issue #362)。
 *
 * やさしいは長く (考える時間が増える)、むずかしいは短い。ふつうは
 * 従来値 {@link AIR_PHASE_MS} のまま。難易度未指定 (旧 state) は
 * ふつうとして扱う: `gameDifficultyOf` の既定 (やさしい) は初回体験と
 * 開始盤面プール選択のためのもので、落下速度の導出には使わない
 * (Issue #362 の計画: 未指定・旧 state は normal)。
 */
export function airPhaseMsForDifficulty(
  difficulty: GameDifficulty | undefined
): number {
  switch (difficulty ?? 'normal') {
    case 'easy':
      return 2600
    case 'hard':
      return 1400
    case 'normal':
      return AIR_PHASE_MS
  }
}

/**
 * 着水と判定する行の閾値。ブロック中心 (row + 0.5) が水面 (board y=0) を
 * 跨ぐ = row がこの値を跨ぐ。
 */
export const WATER_ENTRY_ROW = -0.5

/** スポーン列 (盤面中央)。 */
export function spawnColumn(cols: number): number {
  return Math.floor(cols / 2)
}

/**
 * Next キューの先頭を新しい fallingBlock としてスポーンし、キューを
 * 1 つ進めて末尾を補充する (mutate する)。
 *
 * スポーンは空中 (SPAWN_ROW) へ常に行う (Issue #71)。盤面の積み上がりは
 * スポーンを妨げない: gameover はスポーン不能ではなく、着地後の水面
 * ルール (はみ出しブロックが連鎖確定後も残っているか) で判定する。
 * 旧仕様の `isSpawnBlocked` / `ignoreSpawnBlocked` (スポーン位置の占有で
 * スポーンを止める経路) は水面ルールへの一本化に伴い廃止した。
 *
 * 干ばつ防止 (Issue #360): この呼び出しで新たに生成されたピースが
 * 7 のセルを含めば、スポーン成立後に `state.clearsSinceSeven` を
 * 0 にリセットする。スポーン不成立 (既に fallingBlock がある) の
 * 場合は従来通り何もせず、RNG も引かない。
 *
 * @returns スポーンできたら true。既に fallingBlock がある場合のみ
 *   何もせず false。
 */
export function spawnNextBlock(
  state: GameState,
  rng: () => number = Math.random,
  pieceSource?: () => GameState['nextBlocks'][number]
): boolean {
  if (state.fallingBlock !== null) return false
  // 干ばつ防止 (Issue #360): ソース無し経路の生成確率は state の
  // カウンタだけから決める。ソース経路ではソース側 (問題ビルド時に
  // 配線されたプロバイダ等) が確率を担うため、ここでは関与しない。
  // 変わるのは閾値の写像だけで、RNG の消費回数・順序は不変。
  const generateRaw =
    pieceSource ??
    (() =>
      generatePiece(
        rng,
        sevenProbabilityForClears(state.clearsSinceSeven ?? 0)
      ))
  // 生成の追跡 (Issue #360): この呼び出しで新たに生成されたピースが
  // 7 のセルを含んだかを記録する。既にキューにあるピースは generate を
  // 通らないため再リセットの対象にならない。スポーンが成立した時点で
  // 記録があればカウンタを 0 に戻す (下記参照)。
  let generatedSeven = false
  const generate = (): GameState['nextBlocks'][number] => {
    const piece = generateRaw()
    if (piece.cells.some(cell => cell.value === 7)) generatedSeven = true
    return piece
  }
  // 防御: nextBlocks は常に NEXT_QUEUE_LENGTH 個が不変条件で、生成元
  // (loadPuzzle / gameStateCodec) が保証する。ここの ?? フォールバックは
  // initWithState 等で任意局面 (キュー長不足) が渡された場合に落とさない
  // ための防御であり、通常経路では発火しない (方針は docs/architecture.md
  // 「スポーンと Next キュー」参照)。なお、万一キュー長不足の局面が渡ると
  // フォールバックの消費する rng の引き数が可変になり、盤面間で 1 スポーン
  // あたりの引き数がずれ得るが、本番の生成元は常に長さ 2 のキューを作る
  // ため実際には起こらない (Issue #147 レビュー注記)。
  const first = state.nextBlocks[0] ?? generate()
  const second = state.nextBlocks[1] ?? generate()
  state.fallingBlock = {
    value: anchorCellValue(first.cells),
    // スポーン列・行はピース全体が盤面の横幅に収まり、ピースの底面が
    // 1 セルピースと同じ高さ (底面 = board y=-1) でホバーするように
    // 決める (Issue #110)。
    col: pieceSpawnColumn(state.cols, first.cells, spawnColumn(state.cols)),
    row: SPAWN_ROW - pieceMaxDRow(first.cells),
    velocity: 0,
    cells: first.cells.map(cell => ({ ...cell })),
  }
  state.nextBlocks = [second, generate()]
  // 干ばつ防止のリセット (Issue #360): スポーンが成立し、この呼び出しで
  // 生成されたピース (補充・防御フォールバックの生成を含む) のいずれかが
  // 7 のセルを含んでいれば、カウンタを 0 に戻す。
  if (generatedSeven) state.clearsSinceSeven = 0
  return true
}

/**
 * fallingBlock が水面 (board y=0) に入ったかを前回行との比較で判定する。
 *
 * ブロック中心が水面を下向きに跨いだフレームでのみ true。
 * スポーン直後 (row = SPAWN_ROW) は中心がまだ上空にあるため false で、
 * 復元された落下中ブロック (既に水中) でも prevRow を初期値として
 * 渡せば誤発火しない。
 *
 * Issue #110: 多セルピースでは呼び出し側がアンカー行ではなくピースの
 * 最も下のセルの行 (`fallingLowestRow`) を渡す。1 セルピースでは
 * 従来と同一になる。
 */
export function enteredWater(prevRow: number, nextRow: number): boolean {
  return prevRow < WATER_ENTRY_ROW && nextRow >= WATER_ENTRY_ROW
}

/**
 * 落下ブロックが既に着水しているか (Issue #174)。mutate しない。
 *
 * {@link enteredWater} が「跨いだ瞬間」のエッジ検知であるのに対し、
 * こちらは現在の位置だけから導く状態述語で、ピースの最も下のセルが
 * 水面到達行 (`WATER_ENTRY_ROW`) 以上にあれば着水済みとする。復元
 * された水中ブロック (エッジを踏まずに水中から再開する) でも true に
 * なるため、fast-fall の可否判定はこちらを使う。
 */
export function hasEnteredWater(falling: FallingBlock): boolean {
  return fallingLowestRow(falling) >= WATER_ENTRY_ROW
}
