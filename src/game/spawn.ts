/**
 * ブロックのスポーンと Next キュー進行 (Issue #68)。
 *
 * 規律4: スポーンまわりは `src/game/` に切り出す。判定系
 * (`spawnColumn` / `isSpawnBlocked` / `enteredWater`) は純粋関数だが、
 * `spawnNextBlock` は純粋関数ではなく、渡された `state` を進める mutate
 * 関数である (fallingBlock のセットと Next キューの前進・末尾補充を行う)。
 * RNG は引数で注入できるため、テストではスタブ差し替えで決定論化できる。
 * 従来は PlayerBoard / GameScene / main.ts にスポーン処理が重複していたが、
 * 本モジュールに一本化する。
 *
 * スポーン位置: ビーカー上空 = 盤面上方。`row = SPAWN_ROW (-1)` は盤面の
 * 1 セル上 (board y<0) で、ブロックはここから水中物理で滑らかに落ち、
 * 中心が水面 (board y=0) を跨いだ瞬間に着水スプラッシュが出る
 * ({@link enteredWater})。
 */
import type { GameState } from '../types/GameState'
import { generateBlockValue } from './randomBlocks'

/** Next キューに保持するブロック数 (「次」と「その次」)。 */
export const NEXT_QUEUE_LENGTH = 2

/** スポーン行。盤面の 1 セル上 (ビーカー上空)。 */
export const SPAWN_ROW = -1

/**
 * 空中フェーズの長さ (ms, Issue #71)。
 *
 * スポーンしたブロックはこの時間だけ空中に留まり、その間プレイヤーは
 * 左右移動で列を選べる。満了すると落下フェーズへ移る。↓ (高速落下) を
 * 押すと空中フェーズは即時終了する。単一定数としてここに置き、
 * docs/rules.md にも値を明記する。
 */
export const AIR_PHASE_MS = 2000

/**
 * 着水と判定する行の閾値。ブロック中心 (row + 0.5) が水面 (board y=0) を
 * 跨ぐ = row がこの値を跨ぐ。
 */
export const WATER_ENTRY_ROW = -0.5

/** スポーン列 (盤面中央)。 */
export function spawnColumn(cols: number): number {
  return Math.floor(cols / 2)
}

/** スポーン位置 (最上段中央) が埋まっていてスポーン不能か。 */
export function isSpawnBlocked(state: GameState): boolean {
  return state.board[0][spawnColumn(state.cols)] !== null
}

/**
 * Next キューの先頭を新しい fallingBlock としてスポーンし、キューを
 * 1 つ進めて末尾を補充する (mutate する)。
 *
 * @returns スポーンできたら true。既に fallingBlock がある場合、または
 *   (ignoreSpawnBlocked でない限り) スポーン位置が埋まっている場合は
 *   何もせず false。gameover への遷移判断は呼び出し側の責務。
 */
export function spawnNextBlock(
  state: GameState,
  rng: () => number = Math.random,
  opts: { ignoreSpawnBlocked?: boolean } = {}
): boolean {
  if (state.fallingBlock !== null) return false
  if (!opts.ignoreSpawnBlocked && isSpawnBlocked(state)) return false
  // 防御: nextBlocks は常に NEXT_QUEUE_LENGTH 個が不変条件で、生成元
  // (loadPuzzle / gameStateCodec) が保証する。ここの ?? フォールバックは
  // initWithState 等で任意局面 (キュー長不足) が渡された場合に落とさない
  // ための防御であり、通常経路では発火しない (方針は docs/architecture.md
  // 「スポーンと Next キュー」参照)。
  const first = state.nextBlocks[0] ?? generateBlockValue(rng)
  const second = state.nextBlocks[1] ?? generateBlockValue(rng)
  state.fallingBlock = {
    value: first,
    col: spawnColumn(state.cols),
    row: SPAWN_ROW,
    velocity: 0,
  }
  state.nextBlocks = [second, generateBlockValue(rng)]
  return true
}

/**
 * fallingBlock が水面 (board y=0) に入ったかを前回行との比較で判定する。
 *
 * ブロック中心が水面を下向きに跨いだフレームでのみ true。
 * スポーン直後 (row = SPAWN_ROW) は中心がまだ上空にあるため false で、
 * 復元された落下中ブロック (既に水中) でも prevRow を初期値として
 * 渡せば誤発火しない。
 */
export function enteredWater(prevRow: number, nextRow: number): boolean {
  return prevRow < WATER_ENTRY_ROW && nextRow >= WATER_ENTRY_ROW
}
