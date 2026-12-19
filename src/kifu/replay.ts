/**
 * 棋譜リプレイエンジン (Issue #168)。
 *
 * 記録された初期盤面と着手を、実プレイと全く同じ純粋関数の列
 * (着地計算 → ロック → ロック直後 settle → 連鎖 → お邪魔落下 → 連鎖)
 * で再シミュレーションする。実プレイ側の対応箇所は
 * `PlayerBoard` のロックパス + `startChainSequence` で、お邪魔配置は
 * 共有の純粋関数 `placeGarbageValueAtColumn` を使う。待機時間はすべて
 * 0 にして即時に完了させる (演出は再生の対象ではない)。
 *
 * 決定的であることが要件: 同じ棋譜からは常に同じ最終盤面・スコアが
 * 再現されなければならない。乱数は一切使わない (配られたピースと
 * 落ちたお邪魔の値・列はすべて記録に含まれる)。
 */
import type { GameState, PieceCell, QueuedPiece } from '../types/GameState'
import { countSevens, lockFallingBlock } from '../game/board'
import {
  garbageCountForMoveScore,
  runChain,
  settleAfterLock,
  type ClearGroup,
} from '../game/ChainRunner'
import { placeGarbageValueAtColumn } from '../game/garbage'
import { isTimeAttackCleared } from '../game/mode'
import { SPAWN_ROW, spawnColumn } from '../game/spawn'
import { anchorCellValue, pieceMaxDRow, pieceSpawnColumn } from '../game/piece'
import { createStateFromBoardRows, encodeBoardRows } from './boardCodec'
import type {
  KifuGarbagePlacement,
  KifuMove,
  KifuPiece,
  KifuRecord,
} from './types'

/** 1 手ぶんの再計算結果 (記録との照合用)。 */
export interface ComputedMoveOutcome {
  cleared: number
  chains: number
  score: number
  garbageSent: number
  /** 再生で実際に配置できたお邪魔 (記録と同じ試行 × [値, 列] 構造)。 */
  garbageDropped: KifuGarbagePlacement[][]
}

/**
 * 1 手ぶんの再演詳細 (Issue #346、ハイライト検出用)。
 *
 * 照合用の {@link ComputedMoveOutcome} とは別に、ハイライト検出
 * (`src/kifu/highlights.ts`) が必要とする手ごとの材料を収集する。
 * `computedOutcomes` の形は照合の契約として変えないため、詳細は
 * 並行配列 `moveDetails` として持つ。
 */
export interface ComputedMoveDetail {
  /**
   * その手で消えたセブンラン (7 連続) の長さ一覧。
   * 初期連鎖とお邪魔 settle の連鎖の両方を含み、消去ステップの
   * 順序で並ぶ。セブンランが無ければ空配列。
   */
  sevenRunLengths: number[]
  /**
   * その手の最初の消去の直前の危険度。消去が一度も起きなければ null。
   * - `overflowCount`: はみ出しセル数 (水面 y=0 より上、敗北条件の材料)。
   * - `topmostRow`: 盤面でセルがある最小の row (盤面が空なら null)。
   */
  dangerBeforeClear: {
    overflowCount: number
    topmostRow: number | null
  } | null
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
  /** 着手ごとの再演詳細 (記録順、Issue #346)。 */
  moveDetails: ComputedMoveDetail[]
}

function cloneState(state: GameState): GameState {
  return structuredClone(state)
}

/** 棋譜のピース記録を Next キュー / 落下ピース用の形式へ変換する。 */
function queuedPieceOf(piece: KifuPiece): QueuedPiece {
  return {
    shape: piece.shape,
    cells: piece.cells.map(([value, dCol, dRow]) => ({ value, dCol, dRow })),
  }
}

/**
 * スポーン済みピース列から、その時点の落下ピースと Next キューを
 * 局面へ復元する (Issue #199)。
 *
 * 記録の `pieces` はスポーン順の列であり、インデックス `fallingIndex`
 * のピースが落下中、`fallingIndex + 1` / `+ 2` が Next キューの
 * 1 つ目 / 2 つ目になる (実プレイの `spawnNextBlock` と同じ並び)。
 * 落下位置は実プレイのスポーン規則そのもの (スポーン列・スポーン行)
 * で導く。記録に無いピース (対局終了までにスポーンされなかった
 * キュー末尾) は復元できないため、キューは記録にある範囲だけを
 * 保持する (無いものを捏造しない)。
 */
function applySpawnedPieces(
  state: GameState,
  pieces: readonly KifuPiece[],
  fallingIndex: number
): void {
  const falling = pieces[fallingIndex]
  if (falling) {
    const queued = queuedPieceOf(falling)
    state.fallingBlock = {
      value: anchorCellValue(queued.cells),
      col: pieceSpawnColumn(state.cols, queued.cells, spawnColumn(state.cols)),
      row: SPAWN_ROW - pieceMaxDRow(queued.cells),
      velocity: 0,
      cells: queued.cells,
    }
  } else {
    state.fallingBlock = null
  }
  state.nextBlocks = [pieces[fallingIndex + 1], pieces[fallingIndex + 2]]
    .filter((p): p is KifuPiece => p !== undefined)
    .map(queuedPieceOf)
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
 * 3. `runChain` で連鎖解決。消去ステップごとに cleared / chains を
 *    集計し、スコアは `runChain` が実プレイと同じ式
 *    (`scoreGainForClear`、Issue #166) で `state.score` へ加える。
 *    お邪魔送信量はステップごとには換算せず、手全体 (お邪魔 settle
 *    の連鎖を含む) の合計スコアを実プレイと同じ純粋関数
 *    `garbageCountForMoveScore` (しきい値ラダー、Issue #166) で
 *    最後に 1 回だけ換算する (対戦のみ)。ただし対戦の決着手より
 *    後ろに記録された相手の手は、決着時点の盤面凍結 (Issue #150)
 *    で実プレイ側の送信自体が起きていないため、換算せず 0 とする
 *    (`findDecidingMoveIndex` 参照)。
 *    タイムアタック (Issue #148) のクリア判定も実プレイと同じ:
 *    777 は通常の消去として連鎖を最後まで解き、連鎖完了後 (および
 *    お邪魔 settle 後) に「固定前の 7 が 1 個以上あり、盤面の 7 が
 *    0 個」ならクリア。連鎖完了時点でクリアしていれば実プレイと
 *    同じくお邪魔落下へ進まない。
 * 4. 記録された `garbageDropped` の試行を順に再現する: 各試行の
 *    (値, 列) を共有の配置関数 `placeGarbageValueAtColumn` でその列へ
 *    落とし、実プレイの settle と同じく試行ごとに連鎖を解決してから
 *    次の試行へ進む。その連鎖の消去・加点も同じ手の結果に集計する。
 * 5. 全プレイヤーの局面スナップショットを記録する。
 * 6. スナップショットには表示用の落下ピース / Next キューも載せる
 *    (Issue #199): 初期局面はスポーン列の先頭から、手の直後は
 *    その手の次のスポーンから `applySpawnedPieces` で復元する。
 *    終端 (クリア / 水面ルールの gameover) ではスポーンしない。
 */
export async function simulateKifu(
  record: KifuRecord
): Promise<KifuSimulation> {
  const playerCount = record.battle ? 2 : 1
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
  // 初期局面の落下ピース / Next キューは、記録のスポーン列の先頭から
  // 復元する (Issue #199)。盤面だけの初期局面ではリプレイ画面に
  // Next が出ないため、ここで実プレイ開始時と同じ並びを載せる。
  for (let p = 0; p < playerCount; p++) {
    applySpawnedPieces(states[p], record.pieces[p] ?? [], 0)
  }
  const initialStates = states.map(cloneState)
  const snapshots: GameState[][] = []
  const computedOutcomes: ComputedMoveOutcome[] = []
  const moveDetails: ComputedMoveDetail[] = []

  // 対戦の決着手のインデックス (記録順)。決着を起こしたプレイヤーの
  // 最後の手が決着手であり、それより後ろに記録された相手の手は、
  // 決着時点の凍結 (Issue #150) でシーケンスが打ち切られた手である
  // (実プレイではその手のお邪魔はフラッシュされず送られない —
  // `applyRecordedMove` の garbageSent 計算参照)。決着手の特定は
  // result からのみ決まる: トップアウト決着 (kind 'win') では敗者、
  // タイムアタック決着では勝者が決着を起こした側になる。
  const decidingMoveIndex = findDecidingMoveIndex(record)

  for (let i = 0; i < record.moves.length; i++) {
    const move = record.moves[i]
    const state = states[move.player]
    const { outcome, detail } = await applyRecordedMove(
      state,
      move,
      record.battle,
      decidingMoveIndex >= 0 && i > decidingMoveIndex
    )
    computedOutcomes.push(outcome)
    moveDetails.push(detail)
    // 手が終わった境界では、実プレイと同じく次のピースがスポーンし
    // Next キューが 1 つ進んだ局面が表示される (Issue #199)。終端
    // (クリア / ゲームオーバー) ではスポーンは起きないため、
    // status が 'playing' のときだけ復元する。着手しなかった側の
    // 落下ピース / キューはクローンでそのまま保持される。
    const moverState = states[move.player]
    if (moverState.status === 'playing') {
      applySpawnedPieces(
        moverState,
        record.pieces[move.player] ?? [],
        move.piece + 1
      )
    }
    snapshots.push(states.map(cloneState))
  }

  return {
    initialStates,
    snapshots,
    finalStates: states,
    computedOutcomes,
    moveDetails,
  }
}

/**
 * 対戦の決着手 (記録順のインデックス) を返す。該当なし (シングル /
 * 勝者なし) は -1。
 *
 * 根拠: 決着を起こした側のシーケンスは決着時点で既に終わっており
 * (gameover / クリアはシーケンス継続の終端分岐で確定する)、その手は
 * 記録の捕捉順でも相手の未完の手より前に来る。相手が決着時点で
 * シーケンス中だった場合、その手は静定後に捕捉され決着手の後ろに
 * 記録される (BattleScene.finishKifu の遅延確定)。
 */
function findDecidingMoveIndex(record: KifuRecord): number {
  if (!record.battle) return -1
  const winner = record.result.winner
  if (winner === null) return -1
  const decidingPlayer =
    record.result.kind === 'timeAttack' ? winner : 1 - winner
  let index = -1
  record.moves.forEach((move, i) => {
    if (move.player === decidingPlayer) index = i
  })
  return index
}

/** 盤面でセルがある最小の row (盤面が空なら null)。 */
function topmostOccupiedRow(state: GameState): number | null {
  for (let r = 0; r < state.rows; r++) {
    if (state.board[r].some(cell => cell !== null)) return r
  }
  return null
}

/** 記録された 1 手を局面へ適用し、再計算した結果と詳細を返す (mutate する)。 */
async function applyRecordedMove(
  state: GameState,
  move: KifuMove,
  battle: boolean,
  postDecision = false
): Promise<{ outcome: ComputedMoveOutcome; detail: ComputedMoveDetail }> {
  const scoreBefore = state.score
  let cleared = 0
  let chains = 0
  const detail: ComputedMoveDetail = {
    sevenRunLengths: [],
    dangerBeforeClear: null,
  }
  let dangerCaptured = false
  const computedGarbageDropped: KifuGarbagePlacement[][] = []
  // タイムアタックのクリア判定ゲート (Issue #148): 実プレイ
  // (PlayerBoard) と同じく、トリガーとなったピースが固定される前の
  // 盤面の 7 の個数を保持する。固定後に取ると固定したピース自身の
  // 7 がゲートを武装させてしまうため、必ずロックより前に取る。
  const sevensAtSequenceStart = countSevens(state)
  const onClear = (
    positions: Set<number>,
    chainLevel: number,
    groups: readonly ClearGroup[]
  ): void => {
    cleared += positions.size
    if (chainLevel > chains) chains = chainLevel
    // ハイライト詳細 (Issue #346): セブンランはこのステップの
    // groups から集める。onClear は clearCells の直前に呼ばれる
    // ため、最初の呼び出し時点の state が「最初の消去の直前」の
    // 盤面そのものであり、危険度はここでだけ取る。
    for (const group of groups) {
      if (group.isSevenRun && group.sevenRunLength !== null) {
        detail.sevenRunLengths.push(group.sevenRunLength)
      }
    }
    if (!dangerCaptured) {
      dangerCaptured = true
      detail.dangerBeforeClear = {
        overflowCount: state.overflowCells?.length ?? 0,
        topmostRow: topmostOccupiedRow(state),
      }
    }
  }
  const chainOptions = {
    ...NO_DELAY,
    onClear,
  }
  // 実プレイと同じクリア判定: 連鎖 (と settle) が解決した時点で、
  // ゲートを通過し盤面の 7 が 0 個ならクリアでラン終了。
  const timeAttackCleared = (): boolean =>
    sevensAtSequenceStart > 0 && isTimeAttackCleared(state)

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

  if (timeAttackCleared()) {
    // タイムアタック達成でラン終了: 実プレイではお邪魔 settle・
    // 水面判定・次スポーンのいずれよりも前に終了が確定する。
    state.status = 'cleared'
  } else {
    // お邪魔落下 (ターン境界)。実プレイの settlePendingGarbage と
    // 同じく「試行ごとに配置 → 連鎖」を繰り返すが、配置は記録された
    // (値, 列) をそのまま使う: 実プレイの列割り当てはキューの
    // インデックス順の巡回で、配置できなかった値は読み飛ばされる
    // ため、値の並びから列を再導出すると別の列へ落ちてしまう
    // (PR #171 レビュー round 3)。着地計算は実プレイと共有の
    // placeGarbageValueAtColumn が担う。
    for (const attempt of move.garbageDropped) {
      const placedAttempt: KifuGarbagePlacement[] = []
      for (const [value, col] of attempt) {
        if (placeGarbageValueAtColumn(state, value, col)) {
          placedAttempt.push([value, col] as KifuGarbagePlacement)
        }
      }
      computedGarbageDropped.push(placedAttempt)
      // 実プレイは「1 個も配置できなかった試行」で settle を打ち切る
      // (連鎖も走らない)。記録上の試行はすべて 1 個以上配置できた
      // はずなので、ここに来るのは再生が実プレイからずれた場合だけ
      // であり、打ち切りも含めて実プレイの規則通りに振る舞う。
      if (placedAttempt.length === 0) break
      await runChain(state, chainOptions)
    }
    // 実プレイはお邪魔 settle 後にもクリア判定を行う (水面判定より前)。
    if (timeAttackCleared()) state.status = 'cleared'
  }

  // 水面ルール (Issue #199 で再生にも導入): 全て終わって盤面が確定した
  // 時点ではみ出しセルが残っていれば gameover で、実プレイでは次
  // ピースのスポーンは起きない。スナップショットの終端判定 (スポーン
  // 復元の可否) に使うためのもので、照合対象の結果には影響しない。
  // なお実プレイのもう 1 つの gameover 条件「盤内に入り切らなかった
  // 未配置のお邪魔」は、記録に残らない (配置できた分だけが
  // garbageDropped に記録される) ため再生では再現できない。
  if (state.status !== 'cleared' && (state.overflowCells?.length ?? 0) > 0) {
    state.status = 'gameover'
  }

  const score = state.score - scoreBefore
  const outcome: ComputedMoveOutcome = {
    cleared,
    chains,
    score,
    // お邪魔送信量 (Issue #166): 実プレイの flushMoveGarbage と同じく、
    // 手全体の合計スコア (初期連鎖 + お邪魔 settle の連鎖) を
    // しきい値ラダーで 1 回だけ換算する。シングルでは送信自体が
    // 存在しない (記録値も常に 0) ため、換算は対戦のときだけ行う。
    // 例外は決着後に記録された相手の手 (postDecision): 決着時点の
    // 盤面凍結 (Issue #150) でシーケンスが打ち切られ、実プレイでは
    // フラッシュ自体が起きないため、スコアがラダーに達していても
    // 送信は 0 が正しい再現になる。
    garbageSent: battle
      ? postDecision
        ? 0
        : garbageCountForMoveScore(score)
      : 0,
    garbageDropped: computedGarbageDropped,
  }
  return { outcome, detail }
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
 * 棋譜を再生し、再計算結果 (各着手の消去・連鎖・スコア・お邪魔送信・
 * お邪魔配置、最終盤面、最終スコア) を記録と照合する。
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
    const fields: ('cleared' | 'chains' | 'score' | 'garbageSent')[] =
      record.battle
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
    // garbageDropped は再生への入力でもあるが、再生で実際に配置
    // できた試行 × (値, 列) と記録を構造ごと照合する: 記録された
    // 配置が再生局面では配置できない (= 再生が実プレイからずれて
    // いる) 場合に、最終盤面の差異だけでなくこのフィールドでも
    // 不一致として現れる。
    if (
      JSON.stringify(computed.garbageDropped) !==
      JSON.stringify(move.garbageDropped)
    ) {
      mismatches.push({
        moveIndex: i,
        field: 'garbageDropped',
        expected: move.garbageDropped,
        actual: computed.garbageDropped,
      })
    }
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
