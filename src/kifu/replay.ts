/**
 * 棋譜リプレイエンジン (Issue #168)。
 *
 * 記録された初期盤面と着手を、実プレイと全く同じ純粋関数の列
 * (着地計算 → ロック → ロック直後 settle → 連鎖 → お邪魔落下 → 連鎖)
 * で再シミュレーションする。実プレイ側の対応箇所は
 * `PlayerBoard` のロックパス + `startChainSequence` で、お邪魔配置は
 * 共有の純粋関数 `dropGarbageValues` を使う。待機時間はすべて 0 に
 * して即時に完了させる (演出は再生の対象ではない)。
 *
 * 決定的であることが要件: 同じ棋譜からは常に同じ最終盤面・スコアが
 * 再現されなければならない。乱数は一切使わない (配られたピースと
 * 落ちたお邪魔の値はすべて記録に含まれる)。
 */
import type { GameState, PieceCell } from '../types/GameState'
import { lockFallingBlock } from '../game/board'
import { runChain, settleAfterLock } from '../game/ChainRunner'
import { dropGarbageValues } from '../game/garbage'
import { is777Clear, isTimeAttack } from '../game/mode'
import { SPAWN_ROW } from '../game/spawn'
import { pieceMaxDRow } from '../game/piece'
import { createStateFromBoardRows, encodeBoardRows } from './boardCodec'
import type { KifuMove, KifuRecord } from './types'

/** 1 手ぶんの再計算結果 (記録との照合用)。 */
export interface ComputedMoveOutcome {
  cleared: number
  chains: number
  score: number
  garbageSent: number
}

/** リプレイ結果。 */
export interface KifuSimulation {
  /** 初期局面 (プレイヤーごと、ディープコピー)。 */
  initialStates: GameState[]
  /** 各着手の直後の全プレイヤー局面 (ディープコピー)。 */
  snapshots: GameState[][]
  /** 最終局面 (プレイヤーごと)。 */
  finalStates: GameState[]
  /** 着手ごとの再計算結果 (記録順)。 */
  computedOutcomes: ComputedMoveOutcome[]
}

function cloneState(state: GameState): GameState {
  return structuredClone(state)
}

const NO_DELAY = { stepDelayMs: 0, gravityStepDelayMs: 0 } as const

/**
 * 棋譜を再シミュレーションする。
 *
 * 手順 (1 手ごと):
 * 1. 記録された最終セル配置を持つピースを記録のアンカー列・
 *    アンカー行 (`row`) へ直接置いて `lockFallingBlock` で固定。
 *    着地行をスポーン位置から再計算しないのは、横移動で空洞へ
 *    滑り込ませたロックを再現するため (docs/kifu.md 参照)。
 *    ロックが no-op の手 (実プレイで固定が全体 no-op だった手) は
 *    固定も settle もせず、そのまま連鎖以降へ進む (実プレイの
 *    `startChainSequence` と同じ)。
 * 2. `settleAfterLock` でロック直後のセル単位落下 (Issue #143)。
 * 3. `runChain` で連鎖解決。消去ステップごとに cleared / chains /
 *    お邪魔送信量 (実プレイと同じ `floor(消去数 / 3)`、対戦のみ) を
 *    集計。タイムアタックの 777 達成ステップでは実プレイ
 *    (`PlayerBoard`) と同じく連鎖を打ち切り、お邪魔落下へ進まない。
 * 4. 記録された `garbageDropped` を `dropGarbageValues` で落とし、
 *    実プレイの settle と同じく「配置 → 連鎖 → 未配置分の再配置」を
 *    有界回数繰り返す。その連鎖の消去も同じ手の結果に集計する。
 * 5. 全プレイヤーの局面スナップショットを記録する。
 */
export async function simulateKifu(
  record: KifuRecord
): Promise<KifuSimulation> {
  const playerCount = record.versus ? 2 : 1
  const states: GameState[] = []
  for (let p = 0; p < playerCount; p++) {
    states.push(
      createStateFromBoardRows(
        record.initialBoards[p],
        record.cols,
        record.rows,
        record.mode,
        record.difficulty
      )
    )
  }
  const initialStates = states.map(cloneState)
  const snapshots: GameState[][] = []
  const computedOutcomes: ComputedMoveOutcome[] = []

  for (const move of record.moves) {
    const state = states[move.player]
    const outcome = await applyRecordedMove(state, move, record.versus)
    computedOutcomes.push(outcome)
    snapshots.push(states.map(cloneState))
  }

  return {
    initialStates,
    snapshots,
    finalStates: states,
    computedOutcomes,
  }
}

/** 記録された 1 手を局面へ適用し、再計算した結果を返す (mutate する)。 */
async function applyRecordedMove(
  state: GameState,
  move: KifuMove,
  versus: boolean
): Promise<ComputedMoveOutcome> {
  const scoreBefore = state.score
  let cleared = 0
  let chains = 0
  let garbageSent = 0
  // タイムアタックの 777 達成 (Issue #108)。PlayerBoard と同じく
  // onClear (消去直前・消去前の盤面) で検知し、そのステップで
  // 連鎖を打ち切る。
  let timeAttackCompleted = false
  const onClear = (positions: Set<number>, chainLevel: number): void => {
    cleared += positions.size
    if (chainLevel > chains) chains = chainLevel
    if (isTimeAttack(state) && is777Clear(state, positions)) {
      timeAttackCompleted = true
    }
    // お邪魔送信量は PlayerBoard の onClear と同じ規則。ただし
    // シングルでは送信自体が存在しない (記録値も常に 0) ため、
    // 集計は対戦のときだけ行う。
    if (versus) garbageSent += Math.floor(positions.size / 3)
  }
  const chainOptions = {
    ...NO_DELAY,
    onClear,
    shouldStopAfterStep: () => timeAttackCompleted,
  }

  const cells: PieceCell[] = move.cells.map(([value, dCol, dRow]) => ({
    value,
    dCol,
    dRow,
  }))
  const anchor = cells.find(c => c.dCol === 0 && c.dRow === 0) ?? cells[0]
  state.fallingBlock = {
    value: anchor.value,
    col: move.col,
    row: SPAWN_ROW - pieceMaxDRow(cells),
    velocity: 0,
    cells,
  }
  // 記録されたアンカー行へ直接置く (着地の再計算はしない)。
  state.fallingBlock.row = move.row
  // 配置自体が盤面の範囲外なら記録の破損として loud に失敗する
  // (col はパーサで範囲検証しない方針のため、ここで弾く)。
  // 範囲内なのに固定できない場合は「ロックが全体 no-op だった手」
  // であり、下でそのまま連鎖へ進むのが正しい再現になる。
  for (const cell of cells) {
    const targetCol = move.col + cell.dCol
    const targetRow = move.row + cell.dRow
    if (targetCol < 0 || targetCol >= state.cols || targetRow >= state.rows) {
      throw new Error(
        `replay: move of player ${move.player} places a cell out of board at (${targetCol}, ${targetRow})`
      )
    }
  }
  const lockedCells = lockFallingBlock(state)
  if (lockedCells !== null) {
    await settleAfterLock(state, lockedCells, {
      gravityStepDelayMs: 0,
    })
  }
  // lockedCells === null は「ロックが全体 no-op だった手」: 実プレイ
  // でも固定・settle は起きず連鎖シーケンスだけが走るため、ここでも
  // そのまま連鎖へ進む (fallingBlock は残るが、次の手で上書きされる)。
  await runChain(state, chainOptions)

  if (timeAttackCompleted) {
    // 777 達成でラン終了: 実プレイではお邪魔 settle・水面判定・
    // 次スポーンのいずれよりも前に終了が確定する。
    state.status = 'cleared'
  } else {
    // お邪魔落下 (ターン境界)。実プレイの settlePendingGarbage と同じ
    // 有界ループ: 配置できたら連鎖を解決し、空きができれば残りを再配置。
    let remaining = [...move.garbageDropped]
    const maxAttempts = remaining.length + 1
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (remaining.length === 0) break
      const result = dropGarbageValues(state, remaining)
      remaining = result.unplaced
      if (result.placedValues.length === 0) break
      await runChain(state, chainOptions)
    }
    if (timeAttackCompleted) state.status = 'cleared'
  }

  return {
    cleared,
    chains,
    score: state.score - scoreBefore,
    garbageSent,
  }
}

/** 記録と再計算の不一致 1 件。 */
export interface KifuMismatch {
  /** 着手インデックス (最終盤面・スコアの不一致では null)。 */
  moveIndex: number | null
  field: string
  expected: unknown
  actual: unknown
}

/** 検証結果。 */
export interface KifuVerification {
  ok: boolean
  mismatches: KifuMismatch[]
  simulation: KifuSimulation
}

/**
 * 棋譜を再生し、再計算結果 (各着手の消去・連鎖・スコア・お邪魔送信、
 * 最終盤面、最終スコア) を記録と照合する。
 */
export async function verifyKifu(
  record: KifuRecord
): Promise<KifuVerification> {
  const simulation = await simulateKifu(record)
  const mismatches: KifuMismatch[] = []

  record.moves.forEach((move, i) => {
    const computed = simulation.computedOutcomes[i]
    // garbageSent は対戦でのみ意味を持つ (シングルでは送信自体が
    // 無く、記録値・再計算値とも常に 0 のため照合対象外)。
    const fields: (keyof ComputedMoveOutcome)[] = record.versus
      ? ['cleared', 'chains', 'score', 'garbageSent']
      : ['cleared', 'chains', 'score']
    for (const field of fields) {
      if (computed[field] !== move[field]) {
        mismatches.push({
          moveIndex: i,
          field,
          expected: move[field],
          actual: computed[field],
        })
      }
    }
    // garbageDropped は再生への入力として使うため照合対象外
    // (落下した結果は最終盤面の照合に現れる)。
  })

  simulation.finalStates.forEach((state, p) => {
    const encoded = encodeBoardRows(state)
    const recorded = record.finalBoards[p]
    if (JSON.stringify(encoded) !== JSON.stringify(recorded)) {
      mismatches.push({
        moveIndex: null,
        field: `finalBoards[${p}]`,
        expected: recorded,
        actual: encoded,
      })
    }
    if (state.score !== record.result.scores[p]) {
      mismatches.push({
        moveIndex: null,
        field: `result.scores[${p}]`,
        expected: record.result.scores[p],
        actual: state.score,
      })
    }
  })

  return { ok: mismatches.length === 0, mismatches, simulation }
}
