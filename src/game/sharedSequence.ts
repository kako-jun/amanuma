/**
 * 対戦用の共有乱数列 (Issue #147)。
 *
 * 対戦では「開始時の積みブロック」と「降ってくるブロックの列
 * (ピースの形・各セルの数字・Next キューの中身)」が 2 人で完全に
 * 共通でなければ不公平になる。各盤面が独立に `Math.random` を引くと
 * 列そのものがプレイヤーごとに別々になってしまうため、本モジュールは
 * 「マッチシードから決まる 1 本の共通列」を、消費者 (プレイヤー) ごとに
 * 独立したカーソルで引ける形で提供する。
 *
 * 方式:
 * - 列の実体はシード付き PRNG (mulberry32) が生成する値のキャッシュ配列。
 * - 消費者ごとにカーソル (何番目まで引いたか) を分けて持つため、
 *   n 番目に引く値は「その消費者が何番目に引いたか」だけで決まる。
 *   片方のプレイヤーが速く進んでも、もう片方の列は一切ずれない
 *   (インデックス方式)。
 * - ピース列とお邪魔値列は別々のサブストリーム (マッチシードから
 *   派生した別シード) にする。お邪魔の受け取りがピース列をずらしたり、
 *   ピースの引きがお邪魔値列をずらしたりすることはない。お邪魔の
 *   個数・タイミングはプレイ由来で共通化できないが、値については
 *   「各プレイヤーの n 個目のお邪魔値 = 相手の n 個目のお邪魔値」が
 *   常に成り立つ。
 *
 * 本モジュールは純粋ロジックのみ (PixiJS / DOM 非依存)。GameState には
 * 関数を持ち込まない (規律: GameState は直列化可能に保つ)。
 *
 * Issue #372: 対戦も全モード共通のレジューム対象になった。列の途中位置は
 * 消費者ごとのカーソル (描画回数) として {@link TrackedConsumer} で
 * 観測・復元でき、セーブデータ (`src/persistence/resumeCodec.ts`) には
 * その回数だけが載る (列の値そのものは従来通りシードから再生成される)。
 */

/** 32bit 整数の乗算ミックスで使う黄金比由来の定数。 */
const GOLDEN_GAMMA = 0x9e3779b9

/**
 * mulberry32: 32bit シードから `[0, 1)` の列を生成する小さな PRNG。
 *
 * 同じシードからは常に同じ列が得られる (決定論的)。暗号用途ではないが、
 * ゲームの配布列の再現性には十分で、依存も実装も最小に済む。
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * マッチシードとストリーム番号からサブストリーム用のシードを派生する。
 *
 * 番号が違えば無相関な列になるよう、整数ミックス (splitmix32 系の
 * 攪拌) を挟む。ピース列 (番号 0) とお邪魔値列 (番号 1) のように、
 * 用途ごとに別番号を与えることで互いに影響しない列が得られる。
 */
export function deriveStreamSeed(
  matchSeed: number,
  streamIndex: number
): number {
  let h = (matchSeed >>> 0) ^ Math.imul(streamIndex + 1, GOLDEN_GAMMA)
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad)
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97)
  return (h ^ (h >>> 15)) >>> 0
}

/**
 * 1 本の共通列を複数消費者で共有するストリーム。
 *
 * `createConsumer()` が返す関数は消費者専用のカーソルを持ち、その
 * 消費者が n 回目に引いた値は共通列の n 番目の値と常に一致する。
 * `reset()` は生成器とキャッシュを作り直し、全消費者のカーソルを
 * 0 へ戻す (既存の消費者関数そのものはそのまま使い続けられる)。
 */
/**
 * カーソル (描画回数) を観測・前進できる消費者 (Issue #372)。
 *
 * レジューム保存は各消費者の描画回数を保持し、復元時は reset した
 * ストリームで各消費者を保存回数だけ {@link TrackedConsumer.advance}
 * して位置を再現する。インデックス方式のため、進めた結果は未中断の
 * 消費者が同じ回数引いた列と完全一致する。
 */
export interface TrackedConsumer {
  /** 次の値を引く (カーソルが 1 進む)。 */
  draw(): number
  /** これまでに引いた回数。 */
  cursor(): number
  /** 結果を破棄して `count` 回だけカーソルを進める (復元時の早送り)。 */
  advance(count: number): void
}

export interface SharedStream {
  /** 消費者専用カーソルを持つ rng 関数を作る。 */
  createConsumer(): () => number
  /** カーソル観測・前進が可能な消費者を作る (Issue #372)。 */
  createTrackedConsumer(): TrackedConsumer
  /**
   * 列を最初から引き直せる状態に戻す。
   * `seed` を渡すとそのシードの列に差し替わり、省略時は現在のシードで
   * 最初から再生する。全消費者のカーソルも 0 へ戻る。
   */
  reset(seed?: number): void
}

/** {@link SharedStream} を作る。`seed` がその列のシードになる。 */
export function createSharedStream(seed: number): SharedStream {
  let currentSeed = seed >>> 0
  let generator = mulberry32(currentSeed)
  // キャッシュは引いた回数だけ増え続けるが、現実的な対戦時間で引くのは
  // 数千個程度の数値であり、メモリ上は無視できる量に収まる。
  let cache: number[] = []
  const cursors: { index: number }[] = []

  function makeTrackedConsumer(): TrackedConsumer {
    const cursor = { index: 0 }
    cursors.push(cursor)
    const draw = (): number => {
      const i = cursor.index
      cursor.index += 1
      if (i < cache.length) return cache[i]
      const value = generator()
      cache.push(value)
      return value
    }
    return {
      draw,
      cursor: () => cursor.index,
      advance(count: number): void {
        for (let n = 0; n < count; n++) draw()
      },
    }
  }

  return {
    createConsumer(): () => number {
      return makeTrackedConsumer().draw
    },
    createTrackedConsumer(): TrackedConsumer {
      return makeTrackedConsumer()
    },
    reset(nextSeed?: number): void {
      if (nextSeed !== undefined) currentSeed = nextSeed >>> 0
      generator = mulberry32(currentSeed)
      cache = []
      for (const cursor of cursors) cursor.index = 0
    },
  }
}

/** 対戦で使う共有ストリーム一式 (ピース列 + お邪魔値列)。 */
export interface BattleSharedStreams {
  /** 落下ピース (形・各セル値・Next キュー補充) の列。 */
  readonly piece: SharedStream
  /** お邪魔ブロックの値 (1..6) を決める列。ピース列とは独立。 */
  readonly garbage: SharedStream
}

/** マッチシードから対戦用の共有ストリーム一式を作る。 */
export function createBattleSharedStreams(
  matchSeed: number
): BattleSharedStreams {
  return {
    piece: createSharedStream(deriveStreamSeed(matchSeed, 0)),
    garbage: createSharedStream(deriveStreamSeed(matchSeed, 1)),
  }
}

/**
 * 共有ストリーム一式をマッチシードの列へ戻す (リスタート用)。
 *
 * 同じ `matchSeed` を渡せば対戦開始時と完全に同じ列が最初から
 * 再生される。新しいシードを渡せば新しい列になる。
 */
export function resetBattleSharedStreams(
  streams: BattleSharedStreams,
  matchSeed: number
): void {
  streams.piece.reset(deriveStreamSeed(matchSeed, 0))
  streams.garbage.reset(deriveStreamSeed(matchSeed, 1))
}

/**
 * 新しいマッチシードを 1 つ引く (32bit 整数)。
 *
 * シード生成そのものは `Math.random` でよい (公平性は「配られた内容が
 * 共通であること」であって、シードの予測不能性ではない)。テストでは
 * `rng` を差し替えるか、利用側でシード自体を固定できる。
 */
export function generateMatchSeed(rng: () => number = Math.random): number {
  return Math.floor(rng() * 4294967296) >>> 0
}
