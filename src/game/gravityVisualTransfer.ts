/**
 * 重力で沈む積みセルの描画補間状態の引き継ぎマッチング (Issue #164)。
 *
 * ロック直後の settle (Issue #143、`applyLockedCellsGravityStep`) と
 * 消去後の連鎖重力 (Issue #107、`applyGravityStep`) は、論理的には
 * 1 ステップにつき 1 セルずつしかセルを下へ動かさない (ステップ間隔
 * `GRAVITY_STEP_DELAY_MS` = 50ms は論理タイミングであり、本モジュールは
 * 一切触れない)。ところが描画側 (`BoardRenderer`) の補間状態は論理位置
 * をキーに保持されていたため、1 セル動くたびに旧位置の補間状態が破棄
 * され、新位置では「目標の 14px 上から速度 0」で作り直されていた。
 * 描画ブロックは毎ステップ (セルサイズ − 14) px テレポートしてから
 * 最後の 14px だけバネで追随することになり、これが「ガクガク」の正体。
 *
 * 本モジュールは描画専用の純粋関数で、前フレームと今フレームの列内
 * セル並びから「同じブロックが下へ動いた」対応付けだけを計算する。
 * 呼び出し側 (`BoardRenderer`) は対応付いたセルの補間状態 (描画位置と
 * 速度) を新キーへ移し替えるため、既存の位置バネ (SPRING_K /
 * SPRING_DAMPING) がステップを跨いで連続し、複数ステップの沈み込みが
 * 1 回の滑らかな落下として描かれ、最終セルへ正確に収束する。
 * 論理状態・判定・タイミングには一切干渉しない。
 *
 * マッチングの前提 (board.ts の重力 2 関数の性質そのもの):
 * - セルは列の中だけで動き、上下の順序は保たれる (追い越しは無い)。
 * - 1 ステップで動くのは下方向へ最大 1 セル。描画フレーム間には
 *   通常 1 ステップ、描画間隔が 50〜100 ms 程度空いた場合
 *   (長いフレーム/カクつき) でも {@link
 *   GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS} ステップまでを同一ブロック
 *   として引き継ぐ。それを超えるジャンプ (手構築・復元による差し替え
 *   等) は引き継がず、従来の生成挙動 (目標の少し上からバネで落ち着く)
 *   に委ねる。
 * - 値はブロックと一緒に移動する。値が違うセル同士は対応付けない。
 *
 * 消去されたセルは呼び出し側が補間状態ごと破棄済み (`notifyCleared`)
 * のため、前フレーム側の候補に現れない。よって本関数は「消えたセル」
 * を誤って引き継ぐことはない (ゴーストは従来通り notifyCleared だけが
 * 生成する)。
 */
import type { BlockValue } from '../types/GameState'

/**
 * 引き継ぎを認める、描画フレーム間の最大落下行数。
 *
 * 重力ステップは 50ms 間隔で進むため、通常の描画フレーム (約 16ms)
 * の間に進むのは最大 1 ステップ。2 は描画間隔が 50〜100 ms 程度
 * 空いた場合 (長いフレーム/カクつき) の余裕で、
 * これを超える移動は「同じブロックの連続落下」とはみなさない。
 */
export const GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS = 2

/** 列内の積みセル 1 個 (はみ出しセルは負の row で表す)。 */
export interface GravityCellRef {
  /** 行座標 (盤面内は 0..rows-1、はみ出しは -1 以下)。 */
  row: number
  value: BlockValue
}

/** 補間状態の引き継ぎ 1 件 (同一列内、fromRow の visual を toRow へ)。 */
export interface GravityVisualTransfer {
  fromRow: number
  toRow: number
}

/**
 * 1 列ぶんの前フレーム → 今フレームのセル対応付けを計算する。
 *
 * `prev` / `next` はどちらも row 昇順にソート済みであること
 * (呼び出し側が保証する)。順序保存・値一致・落下量が
 * `0..maxDropRows` の範囲という条件の下で、対応数を最大化し、同数なら
 * 合計落下量が最小になる対応付けを返す (列は最大でも盤面の行数 +
 * はみ出しぶんしかセルが無いため、単純な DP で十分に安い)。
 * 重力の性質 (順序保存・追い越し無し) の下では、この対応付けが
 * そのまま各ブロックの移動と一致する:
 * - 落下しなかったセルは同じ row 同士で対応付く (fromRow === toRow。
 *   呼び出し側は同一キーなので移し替えを省略できる)。合計落下量の
 *   最小化により、同値セルが上下に並ぶ曖昧なケースでも「動いて
 *   いないセルが自分の visual を保つ」側が選ばれる。
 * - 列ごと一斉に沈むラン (積み重なったセル群) は、順序対応で各セルが
 *   自分の visual を保つ。
 * - 今フレームに新規出現したセル (着地したピースのセル・初期配置等)
 *   には前フレーム側の対応が無く、結果に現れない (呼び出し側の
 *   従来の生成・引き継ぎ経路に委ねられる)。
 * - 前フレームにあって今フレームに無いセル (消去済み等) も結果に
 *   現れない。
 *
 * mutate しない。
 */
export function matchGravityVisualTransfers(
  prev: readonly GravityCellRef[],
  next: readonly GravityCellRef[],
  maxDropRows: number = GRAVITY_VISUAL_TRANSFER_MAX_DROP_ROWS
): GravityVisualTransfer[] {
  // score[i][j]: prev[i..] と next[j..] の最適対応の (対応数, 合計落下量)。
  // 対応数が多い方を優先し、同数なら合計落下量が小さい方を選ぶ。
  interface Score {
    matches: number
    drop: number
  }
  const better = (a: Score, b: Score): Score =>
    a.matches !== b.matches
      ? a.matches > b.matches
        ? a
        : b
      : a.drop <= b.drop
        ? a
        : b
  const feasible = (i: number, j: number): boolean => {
    const drop = next[j].row - prev[i].row
    return prev[i].value === next[j].value && drop >= 0 && drop <= maxDropRows
  }
  const memo = new Map<string, Score>()
  const best = (i: number, j: number): Score => {
    if (i >= prev.length || j >= next.length) return { matches: 0, drop: 0 }
    const key = `${i},${j}`
    const cached = memo.get(key)
    if (cached) return cached
    let result = better(best(i + 1, j), best(i, j + 1))
    if (feasible(i, j)) {
      const sub = best(i + 1, j + 1)
      result = better(result, {
        matches: sub.matches + 1,
        drop: sub.drop + (next[j].row - prev[i].row),
      })
    }
    memo.set(key, result)
    return result
  }

  const transfers: GravityVisualTransfer[] = []
  let i = 0
  let j = 0
  while (i < prev.length && j < next.length) {
    const target = best(i, j)
    if (feasible(i, j)) {
      const sub = best(i + 1, j + 1)
      if (
        sub.matches + 1 === target.matches &&
        sub.drop + (next[j].row - prev[i].row) === target.drop
      ) {
        transfers.push({ fromRow: prev[i].row, toRow: next[j].row })
        i++
        j++
        continue
      }
    }
    // prev[i] を見送る (消えたセル) か next[j] を見送る (新規セル) か、
    // 最適スコアを保つ側へ進む。同点なら prev 側を見送る: 動いていない
    // セル同士の対応 (落下量 0) を優先する方針と整合する。
    const skipPrev = best(i + 1, j)
    if (skipPrev.matches === target.matches && skipPrev.drop === target.drop) {
      i++
    } else {
      j++
    }
  }
  return transfers
}
