/**
 * シード付き PRNG (Issue #169)。
 *
 * 文字列シードから決定的な乱数列を生成する。同じシードからは、再起動しても
 * 別マシンでも、常に同じ列が得られる (プラットフォーム非依存の整数演算のみで
 * 実装する: FNV-1a ハッシュ + mulberry32)。
 *
 * 本モジュールは PixiJS / DOM / Math.random / Date に依存しない純粋関数のみ。
 * 通常 (シードなし) のゲームは従来通り Math.random を使い、本モジュールは
 * シード付き開始・問題開始の経路でのみ使う。
 */

/**
 * シード文字列を 32bit 整数へハッシュする (FNV-1a)。
 * 空文字列も含め、任意の文字列に対して決定的。
 */
export function hashSeed(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * シード文字列から決定的な RNG (`() => number`, [0, 1)) を作る。
 *
 * 生成器は mulberry32。呼び出すたびに内部状態が進むため、消費順序が
 * そのまま配布列の順序になる。同じシードで 2 つの生成器を作れば、
 * 同じ順序で呼ぶ限り同一の列が得られる (対戦で両プレイヤーに同じ
 * 配布列を渡す Issue #147 / #169 の仕組みはこれに依る)。
 */
export function createSeededRng(seed: string): () => number {
  let state = hashSeed(seed) >>> 0
  // ハッシュが 0 だと初期ステップが偏るため、非ゼロ定数を混ぜる。
  state = (state ^ 0x9e3779b9) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * お邪魔値 (1..6) を RNG から 1 つ決める (Issue #169)。
 *
 * 従来のお邪魔生成 (PlayerBoard.garbageReceived の `Math.floor(rng()*6)+1`)
 * と同じ分布・同じ式。シード付きゲームではシード RNG を渡すことで、
 * お邪魔値もシードから決定的に決まる。
 */
export function generateGarbageValue(rng: () => number): number {
  return Math.floor(rng() * 6) + 1
}
