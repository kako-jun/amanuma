/**
 * スポーンと Next キュー進行のユニットテスト (Issue #68)。
 *
 * 対象: `src/game/spawn.ts` の関数群 (判定系の純粋関数と、渡された
 * `state` を進める mutate 関数 `spawnNextBlock`)。
 * - `spawnNextBlock`: デシジョンテーブル (falling 有無 × スポーン位置占有 ×
 *   ignoreSpawnBlocked) とキュー進行・RNG 呼び出し回数を固定する。
 * - `enteredWater`: 着水閾値 WATER_ENTRY_ROW (-0.5) の境界値
 *   (prev は < 厳密、next は >=) を固定する。
 * - `spawnColumn` / `isSpawnBlocked`: 中央列の同値分割と占有判定の範囲。
 *
 * RNG は全てスタブ差し替えで決定論化する。`generateBlockValue` の写像:
 * r < 0.02 → 7、それ以外は [0.02, 1) を 6 等分して 1〜6
 * (r=0 → 7、r=0.5 → 3、r=0.99 → 6)。
 */
import { describe, expect, it } from 'vitest'
import {
  SPAWN_ROW,
  enteredWater,
  isSpawnBlocked,
  spawnColumn,
  spawnNextBlock,
} from './spawn'
import {
  createEmptyBoard,
  type BlockValue,
  type FallingBlock,
  type GameState,
} from '../types/GameState'

/** 空盤面の GameState (nextBlocks は [3, 5] を既定にする)。 */
function makeState(overrides: Partial<GameState> = {}): GameState {
  return {
    cols: 5,
    rows: 10,
    board: createEmptyBoard(10, 5),
    fallingBlock: null,
    nextBlocks: [3, 5],
    score: 0,
    chainCount: 0,
    status: 'playing',
    ...overrides,
  }
}

/** 呼び出し回数を数える RNG スタブ。常に value を返す。 */
function countingRng(value: number): { rng: () => number; calls: () => number } {
  let n = 0
  return {
    rng: () => {
      n++
      return value
    },
    calls: () => n,
  }
}

describe('spawnNextBlock', () => {
  it('A1: キュー先頭が value・中央列・row=SPAWN_ROW・velocity=0 の fallingBlock になり true を返す', () => {
    const state = makeState()
    const { rng } = countingRng(0.99)
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    expect(SPAWN_ROW).toBe(-1)
  })

  it('A2: キューが [旧[1], RNG生成値] に前進して長さ2を維持し、RNG はちょうど1回呼ばれる', () => {
    const state = makeState()
    const { rng, calls } = countingRng(0.99) // 生成値 6
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.nextBlocks).toEqual([5, 6])
    expect(state.nextBlocks).toHaveLength(2)
    expect(calls()).toBe(1)
  })

  it('A3: 末尾の補充値は RNG スタブの写像 (generateBlockValue) 通りに決まる', () => {
    // r=0 → 7、r=0.5 → 3、r=0.99 → 6。
    const cases: [number, BlockValue][] = [
      [0, 7],
      [0.5, 3],
      [0.99, 6],
    ]
    for (const [r, expected] of cases) {
      const state = makeState()
      expect(spawnNextBlock(state, () => r)).toBe(true)
      expect(state.nextBlocks[1]).toBe(expected)
    }
  })

  it('A4: fallingBlock が既にある場合は false で、state は深い無変更・RNG は 0 回', () => {
    const falling: FallingBlock = { value: 2, col: 1, row: 3.5, velocity: 1.25 }
    const state = makeState({ fallingBlock: falling })
    const snapshot = JSON.parse(JSON.stringify(state))
    const { rng, calls } = countingRng(0.5)
    expect(spawnNextBlock(state, rng)).toBe(false)
    expect(state).toEqual(snapshot)
    expect(state.fallingBlock).toBe(falling)
    expect(calls()).toBe(0)
  })

  it('A5: スポーン位置 (最上段・中央列) が占有されている場合は false で、無変更・RNG は 0 回', () => {
    const state = makeState()
    state.board[0][2] = 4
    const snapshot = JSON.parse(JSON.stringify(state))
    const { rng, calls } = countingRng(0.5)
    expect(spawnNextBlock(state, rng)).toBe(false)
    expect(state).toEqual(snapshot)
    expect(state.fallingBlock).toBeNull()
    expect(calls()).toBe(0)
  })

  it('A6: 占有されていても ignoreSpawnBlocked:true なら無条件にスポーンする', () => {
    const state = makeState()
    state.board[0][2] = 4
    const { rng, calls } = countingRng(0.99)
    expect(spawnNextBlock(state, rng, { ignoreSpawnBlocked: true })).toBe(true)
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
    expect(state.nextBlocks).toEqual([5, 6])
    expect(calls()).toBe(1)
  })

  it('A9 (現挙動固定・防御経路の仕様): キュー長1では不足ぶんと末尾ぶんで RNG が 2 回呼ばれる', () => {
    // 防御経路の仕様: nextBlocks は常に長さ2が不変条件 (生成元が保証) で、
    // これはキュー長不足の任意局面が渡された場合のフォールバックを固定する。
    const state = makeState({
      nextBlocks: [4] as unknown as BlockValue[],
    })
    const { rng, calls } = countingRng(0.5) // 生成値 3
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(4)
    expect(state.nextBlocks).toEqual([3, 3])
    expect(calls()).toBe(2)
  })

  it('A10 (現挙動固定・防御経路の仕様): キュー長0では先頭・2番目・末尾ぶんで RNG が 3 回呼ばれる', () => {
    // 防御経路の仕様: A9 と同じく、キュー長0の任意局面へのフォールバックを固定する。
    const state = makeState({ nextBlocks: [] as unknown as BlockValue[] })
    const { rng, calls } = countingRng(0.5) // 生成値 3
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(3)
    expect(state.nextBlocks).toEqual([3, 3])
    expect(calls()).toBe(3)
  })

  it('A11: スポーン→着地模擬→再スポーンでキューが通算2つ前進する', () => {
    const state = makeState({ nextBlocks: [1, 2] })
    const { rng } = countingRng(0.99) // 補充値は常に 6
    expect(spawnNextBlock(state, rng)).toBe(true)
    expect(state.fallingBlock?.value).toBe(1)
    expect(state.nextBlocks).toEqual([2, 6])

    // 着地模擬: fallingBlock が固定されて消える。
    state.fallingBlock = null
    expect(spawnNextBlock(state, rng)).toBe(true)
    // `= null` 代入後の narrowing で state.fallingBlock が never 扱いに
    // なるため、FallingBlock | null と明示した変数経由で観測する。
    const respawned: FallingBlock | null = state.fallingBlock as FallingBlock | null
    expect(respawned?.value).toBe(2)
    expect(state.nextBlocks).toEqual([6, 6])
  })

  it('A12: 生成された fallingBlock と新キューは入力オブジェクトと参照を共有しない', () => {
    const queue: BlockValue[] = [3, 5]
    const state = makeState({ nextBlocks: queue })
    expect(spawnNextBlock(state, () => 0.99)).toBe(true)
    // キューは新しい配列に差し替わる (入力配列そのものは書き換えられない)。
    expect(state.nextBlocks).not.toBe(queue)
    expect(queue).toEqual([3, 5])
    // fallingBlock は新規オブジェクト。
    expect(state.fallingBlock).toEqual({
      value: 3,
      col: 2,
      row: SPAWN_ROW,
      velocity: 0,
    })
  })
})

describe('isSpawnBlocked / spawnColumn', () => {
  it('A7: 占有判定は中央列のみで、他列が埋まっていてもスポーンできる', () => {
    const state = makeState()
    state.board[0][0] = 1
    state.board[0][4] = 7
    state.board[1][2] = 2 // 中央列でも最上段でなければ対象外。
    expect(isSpawnBlocked(state)).toBe(false)
    expect(spawnNextBlock(state, () => 0.5)).toBe(true)
  })

  it('A7b: 最上段・中央列が埋まっていれば isSpawnBlocked は true', () => {
    const state = makeState()
    state.board[0][2] = 1
    expect(isSpawnBlocked(state)).toBe(true)
  })

  it('A8: spawnColumn は中央列 (cols=5→2, 4→2, 1→0, 2→1)', () => {
    expect(spawnColumn(5)).toBe(2)
    expect(spawnColumn(4)).toBe(2)
    expect(spawnColumn(1)).toBe(0)
    expect(spawnColumn(2)).toBe(1)
  })
})

describe('enteredWater (閾値 -0.5 の境界値)', () => {
  it('B1: -0.6 → -0.4 は水面を跨いだので true', () => {
    expect(enteredWater(-0.6, -0.4)).toBe(true)
  })

  it('B2: -1 → -0.6 はまだ閾値に届かず false', () => {
    expect(enteredWater(-1, -0.6)).toBe(false)
  })

  it('B3: -0.4 → 0.2 は既に水中なので false', () => {
    expect(enteredWater(-0.4, 0.2)).toBe(false)
  })

  it('B4: 上向きの跨ぎ (-0.4 → -0.6) は false', () => {
    expect(enteredWater(-0.4, -0.6)).toBe(false)
  })

  it('B5: prev=-0.51, next=-0.5 ちょうどは true (next は >=)', () => {
    expect(enteredWater(-0.51, -0.5)).toBe(true)
  })

  it('B6: prev=-0.5 ちょうどは false (prev は < 厳密)', () => {
    expect(enteredWater(-0.5, -0.4)).toBe(false)
  })

  it('B7: prev=-0.5, next=-0.5 は false', () => {
    expect(enteredWater(-0.5, -0.5)).toBe(false)
  })

  it('B8: -1 → -0.99 は false (スポーン直後は着水しない)', () => {
    expect(enteredWater(-1, -0.99)).toBe(false)
  })
})
