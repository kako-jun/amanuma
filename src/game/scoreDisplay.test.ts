/**
 * ニキシー管スコア表示の純粋ロジック (Issue #109)。
 *
 * - `formatScoreDigits`: 0 埋め 6 桁、桁あふれは伸ばす、異常値の防御。
 * - `formatElapsedMs`: 正典形式 `M:SS.mmm` (Issue #236 でライブ /
 *   リザルト統一)、分の境界と時に繰り上げないことの固定。
 * - `formatDeltaDigits`: 0 埋めしない `+N`、非正値は null (Issue #236)。
 * - 差分 (`deltaAfterGain` / `isDeltaVisible` / `deltaAlphaAt`): 窓の
 *   内側では合算して張り直し、外側では新規開始、フェード曲線。
 * - `scoreGainForClear` の一本化: `runChain` の実加点と必ず一致する
 *   ことを、実際の連鎖 (2 段) を回して固定する。
 * - 寸法 (`nixieUnitLayout` / `nixieRowWidthPx`): モード別の構図と
 *   scale の線形性。
 */
import { describe, expect, it } from 'vitest'
import type { BlockValue, BoardCell, GameState } from '../types/GameState'
import { runChain } from './ChainRunner'
import { singleCellPiece } from './piece'
import {
  DELTA_DIGIT_COUNT,
  DELTA_FADE_IN_MS,
  DELTA_FADE_OUT_MS,
  DELTA_VISIBLE_MS,
  MOVES_DIGIT_COUNT,
  NIXIE_MOVES_GLYPH_HEIGHT_PX,
  NIXIE_CHAIN_LABEL,
  NIXIE_CHAIN_LABEL_SLOT_WIDTH_PX,
  NIXIE_TARGETS_LABEL,
  NIXIE_TARGETS_LABEL_SLOT_WIDTH_PX,
  NIXIE_TIME_ROW_GLYPH_BUDGET,
  NIXIE_DIGIT_ALPHA_GAIN,
  NIXIE_DIGIT_COLOR_GAIN,
  NIXIE_FLICKER_AMPLITUDE,
  NIXIE_FLICKER_PHASE_STEP_RAD,
  NIXIE_FLICKER_RATE_RAD_PER_MS,
  NIXIE_FLICKER_SECONDARY_PHASE_FACTOR,
  NIXIE_FLICKER_SECONDARY_RATE_RATIO,
  NIXIE_FLICKER_SECONDARY_WEIGHT,
  NIXIE_GLYPH_ASPECT,
  NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO,
  NIXIE_DIGIT_FILAMENT_END_RATIO,
  NIXIE_COLON_INK_START_RATIO,
  NIXIE_DIGIT_478_INK_START_RATIO,
  NIXIE_DIGIT_INK_START_RATIO,
  NIXIE_DIGIT_ONE_INK_START_RATIO,
  NIXIE_DOT_INK_START_RATIO,
  NIXIE_DOT_GLYPH_WIDTH_RATIO,
  NIXIE_SLASH_GLYPH_WIDTH_RATIO,
  CHAIN_DIGIT_COUNT,
  REMAINING_TARGETS_DIGIT_COUNT,
  deltaAfterGain,
  deltaAlphaAt,
  formatChainDigits,
  formatDeltaDigits,
  formatElapsedMs,
  formatMovesDigits,
  formatRemainingTargetsDigits,
  formatScoreDigits,
  hasRemainingTargets,
  isDeltaVisible,
  shouldShowChain,
  nixieDigitStrengthMatrix,
  nixieFilamentCoreCentreAlignmentShiftPx,
  nixieFilamentCoreRightCompensationPx,
  nixieFlickerAt,
  nixieGlyphInkStartInsetPx,
  nixieRowLeadingInkInsetPx,
  nixieRowTextWidthPx,
  nixieRowWidthPx,
  nixieUnitLayout,
  SCORE_DIGIT_COUNT,
  scoreGainForClear,
  TIME_MILLISECONDS_DIGIT_COUNT,
  TIME_SECONDS_DIGIT_COUNT,
  type ScoreDelta,
} from './scoreDisplay'
import * as scoreDisplayModule from './scoreDisplay'

describe('formatScoreDigits (Issue #109)', () => {
  it('NX-01: 0 埋めで 6 桁に揃える', () => {
    expect(SCORE_DIGIT_COUNT).toBe(6)
    expect(formatScoreDigits(0)).toBe('000000')
    expect(formatScoreDigits(80)).toBe('000080')
    expect(formatScoreDigits(123456)).toBe('123456')
  })

  it('NX-02: 6 桁を超えたら切り捨てずに伸ばす', () => {
    expect(formatScoreDigits(1234567)).toBe('1234567')
  })

  it('NX-03: 負値・非有限値・小数は防御的に丸める', () => {
    expect(formatScoreDigits(-5)).toBe('000000')
    expect(formatScoreDigits(Number.NaN)).toBe('000000')
    expect(formatScoreDigits(Number.POSITIVE_INFINITY)).toBe('000000')
    expect(formatScoreDigits(80.9)).toBe('000080')
  })

  it('NX-04: 桁数は引数で変えられる', () => {
    expect(formatScoreDigits(7, 3)).toBe('007')
    expect(formatScoreDigits(1234, 3)).toBe('1234')
  })

  it('NX-21: 6 桁ちょうどの境界と、桁あふれ開始点の境界ペア', () => {
    expect(formatScoreDigits(999999)).toBe('999999')
    expect(formatScoreDigits(1000000)).toBe('1000000')
  })
})

describe('formatElapsedMs (Issue #109, #236 で M:SS.mmm へ統一)', () => {
  it('NX-05: 正典形式 M:SS.mmm の分境界 (分は 0 埋めしない)', () => {
    expect(formatElapsedMs(0)).toBe('0:00.000')
    expect(formatElapsedMs(999)).toBe('0:00.999')
    expect(formatElapsedMs(1000)).toBe('0:01.000')
    expect(formatElapsedMs(59_999)).toBe('0:59.999')
    expect(formatElapsedMs(60_000)).toBe('1:00.000')
    expect(formatElapsedMs(61_000)).toBe('1:01.000')
    expect(formatElapsedMs(599_999)).toBe('9:59.999')
    expect(formatElapsedMs(600_000)).toBe('10:00.000')
    expect(formatElapsedMs(3_599_999)).toBe('59:59.999')
  })

  it('NX-06: 60 分を超えても時へ繰り上げない (分は無制限に伸びる)', () => {
    expect(formatElapsedMs(3_600_000)).toBe('60:00.000')
    expect(formatElapsedMs(3_661_001)).toBe('61:01.001')
    expect(formatElapsedMs(36_000_000)).toBe('600:00.000')
  })

  it('NX-07: 負値・非有限値は 0:00.000、小数 ms は切り捨てる', () => {
    expect(formatElapsedMs(-1000)).toBe('0:00.000')
    expect(formatElapsedMs(Number.NaN)).toBe('0:00.000')
    expect(formatElapsedMs(1500.9)).toBe('0:01.500')
  })

  it('NX-35: 秒フィールドは常に 2 桁、ミリ秒フィールドは常に 3 桁 (定数とも一致)', () => {
    expect(TIME_SECONDS_DIGIT_COUNT).toBe(2)
    expect(TIME_MILLISECONDS_DIGIT_COUNT).toBe(3)
    const samples = [0, 999, 1000, 59_999, 60_000, 599_999, 600_000, 3_661_001]
    for (const ms of samples) {
      const text = formatElapsedMs(ms)
      const [, rest] = text.split(':')
      const [ss, mmm] = rest.split('.')
      expect(ss).toHaveLength(TIME_SECONDS_DIGIT_COUNT)
      expect(mmm).toHaveLength(TIME_MILLISECONDS_DIGIT_COUNT)
      expect(text).toMatch(/^\d+:\d{2}\.\d{3}$/)
    }
  })
})

describe('formatDeltaDigits (Issue #236)', () => {
  it('NX-36: 正の加点は 0 埋めしない +N (桁が伸びても切り捨てない)', () => {
    expect(formatDeltaDigits(1)).toBe('+1')
    expect(formatDeltaDigits(80)).toBe('+80')
    expect(formatDeltaDigits(180)).toBe('+180')
    expect(formatDeltaDigits(16760)).toBe('+16760')
    expect(formatDeltaDigits(60000)).toBe('+60000')
    expect(formatDeltaDigits(123456)).toBe('+123456')
    // 小数は切り捨てる (実加点は整数だが防御は formatScoreDigits と同じ)。
    expect(formatDeltaDigits(80.9)).toBe('+80')
  })

  it('NX-37: 加点でない値 (0・負値・非有限) は null (表示しない)', () => {
    expect(formatDeltaDigits(0)).toBeNull()
    expect(formatDeltaDigits(-80)).toBeNull()
    expect(formatDeltaDigits(Number.NaN)).toBeNull()
    expect(formatDeltaDigits(Number.POSITIVE_INFINITY)).toBeNull()
  })
})

describe('差分表示の窓 (Issue #109)', () => {
  const at = (value: number, shownAtMs: number): ScoreDelta => ({
    value,
    shownAtMs,
  })

  it('NX-08: 初回の加点をそのまま差分にする', () => {
    expect(deltaAfterGain(null, 80, 1000)).toEqual(at(80, 1000))
  })

  it('NX-09: 窓の内側の加点は合算して窓を張り直す', () => {
    const prev = at(80, 1000)
    expect(deltaAfterGain(prev, 120, 2500)).toEqual(at(200, 2500))
  })

  it('NX-24: 窓の内側では連鎖を越えて合算し、1 連鎖の上限 (16,760) へは丸めない', () => {
    // DELTA_DIGIT_COUNT のコメントの範囲注記の固定: 証明済みの上限は
    // 1 連鎖あたりのもので、表示中の差分は窓の内側なら連鎖を越えて
    // 合算される (実プレイで 5 桁に収まる理由はコメント側に書く)。
    // ここでは上限相当の加点が 2 回続いた場合に、合計が切り捨て・
    // 丸めされずそのまま蓄積されることだけを固定する。
    const first = deltaAfterGain(null, 16760, 1000)
    expect(first).toEqual(at(16760, 1000))
    expect(deltaAfterGain(first, 16760, 2000)).toEqual(at(33520, 2000))
  })

  it('NX-10: 窓が切れた後の加点は合算せず新規に始める', () => {
    const prev = at(80, 1000)
    const t = 1000 + DELTA_VISIBLE_MS
    expect(deltaAfterGain(prev, 120, t)).toEqual(at(120, t))
  })

  it('NX-11: 加点 0 以下・非有限では状態を変えない', () => {
    const prev = at(80, 1000)
    expect(deltaAfterGain(prev, 0, 1500)).toBe(prev)
    expect(deltaAfterGain(prev, -10, 1500)).toBe(prev)
    expect(deltaAfterGain(null, 0, 1500)).toBeNull()
  })

  it('NX-22: NaN / Infinity の加点は prev を参照のまま返し、時刻が巻き戻ったら合算せず新規に始める', () => {
    const prev = at(80, 1000)
    expect(deltaAfterGain(prev, Number.NaN, 1500)).toBe(prev)
    expect(deltaAfterGain(prev, Number.POSITIVE_INFINITY, 1500)).toBe(prev)
    // nowMs < shownAtMs では表示窓の内側とはみなさない (isDeltaVisible は
    // age < 0 を false とする) ため、合算 (200) ではなく新規 (120) になる。
    expect(deltaAfterGain(prev, 120, 500)).toEqual(at(120, 500))
  })

  it('NX-12: 表示窓の境界 (開始含む、終了含まない)', () => {
    const d = at(80, 1000)
    expect(isDeltaVisible(d, 999)).toBe(false)
    expect(isDeltaVisible(d, 1000)).toBe(true)
    expect(isDeltaVisible(d, 1000 + DELTA_VISIBLE_MS - 1)).toBe(true)
    expect(isDeltaVisible(d, 1000 + DELTA_VISIBLE_MS)).toBe(false)
    expect(isDeltaVisible(null, 1000)).toBe(false)
    expect(isDeltaVisible(at(0, 1000), 1000)).toBe(false)
  })

  it('NX-13: alpha は入り際フェードイン、末尾フェードアウト、中央は 1', () => {
    const d = at(80, 0)
    expect(deltaAlphaAt(d, 0)).toBe(0)
    expect(deltaAlphaAt(d, DELTA_FADE_IN_MS)).toBe(1)
    expect(deltaAlphaAt(d, 1500)).toBe(1)
    expect(deltaAlphaAt(d, DELTA_VISIBLE_MS - DELTA_FADE_OUT_MS)).toBe(1)
    const fading = deltaAlphaAt(d, DELTA_VISIBLE_MS - DELTA_FADE_OUT_MS / 2)
    expect(fading).toBeCloseTo(0.5, 5)
    expect(deltaAlphaAt(d, DELTA_VISIBLE_MS)).toBe(0)
    expect(deltaAlphaAt(null, 0)).toBe(0)
  })
})

describe('scoreGainForClear の一本化 (Issue #109 / #166)', () => {
  const group = (blockCount: number) => ({
    positions: new Set(Array.from({ length: blockCount }, (_, i) => i)),
    blockCount,
    isSevenRun: false,
    sevenRunLength: null,
  })
  const sevenRun = (length: number) => ({
    positions: new Set(Array.from({ length }, (_, i) => i)),
    blockCount: length,
    isSevenRun: true,
    sevenRunLength: length,
  })

  it('NX-14: 式は Issue #166 (グループ基本点 × 同時消し倍率 × 連鎖倍率)', () => {
    // グループ無しは 0。
    expect(scoreGainForClear([], 1)).toBe(0)
    // 2 個グループ単独・L1: 2²×20 ×1 ×1 = 80 (worked example)。
    expect(scoreGainForClear([group(2)], 1)).toBe(80)
    // 2 個グループ ×2 の同時消し・L1: (80+80) ×1.5 ×1 = 240。
    expect(scoreGainForClear([group(2), group(2)], 1)).toBe(240)
    // 同じ 2 グループを 2 連鎖で分けた場合の 2 段目: 80 ×1 ×3 = 240。
    expect(scoreGainForClear([group(2)], 2)).toBe(240)
    // 777 (3 連続)・L1 = 600、77777 (5 連続)・L2 = 6000×3 = 18000。
    expect(scoreGainForClear([sevenRun(3)], 1)).toBe(600)
    expect(scoreGainForClear([sevenRun(5)], 2)).toBe(18000)
  })

  function makeState(rows: string[]): GameState {
    const cols = rows[0]?.length ?? 0
    const board: BoardCell[][] = rows.map(line => {
      const row: BoardCell[] = []
      for (let i = 0; i < cols; i++) {
        const ch = line[i]
        if (ch === '.') row.push(null)
        else row.push(parseInt(ch, 10) as BlockValue)
      }
      return row
    })
    return {
      cols,
      rows: rows.length,
      board,
      fallingBlock: null,
      nextBlocks: [singleCellPiece(1), singleCellPiece(2)],
      score: 0,
      chainCount: 0,
      status: 'playing',
    }
  }

  it('NX-15: runChain の実加点は onClear ごとの scoreGainForClear の合計と一致する', async () => {
    // ChainRunner.test.ts で検証済みの 2 連鎖盤面 (Issue #166 のスコア 320)。
    const state = makeState(['..3..', '..4..', '..2..', '.5...'])
    const gains: number[] = []
    const before = state.score
    await runChain(state, {
      stepDelayMs: 0,
      gravityStepDelayMs: 0,
      onClear: (_positions, chainLevel, groups) => {
        gains.push(scoreGainForClear(groups, chainLevel))
      },
    })
    // 1 段目 (2 個グループ, 段 1) = 80、2 段目 (2 個グループ, 段 2) = 80×3 = 240。
    expect(gains).toEqual([80, 240])
    expect(state.score - before).toBe(320)
    expect(state.score - before).toBe(gains.reduce((sum, g) => sum + g, 0))
  })
})

describe('nixieUnitLayout (Issue #109)', () => {
  it('NX-16: 行幅は グリフ幅×本数 + 間隔×(本数-1)', () => {
    // グリフ高さ 30 → 幅 20、間隔 2.4。6 本で 120 + 12 = 132。
    expect(nixieRowWidthPx(6, 30)).toBeCloseTo(132, 10)
    expect(nixieRowWidthPx(1, 30)).toBeCloseTo(20, 10)
    expect(nixieRowWidthPx(0, 30)).toBe(0)
  })

  it('NX-17: full はスコア行幅以上で、下行は予算形 (差分+間隔+時間 7 グリフ予算) で見積もる', () => {
    const layout = nixieUnitLayout(1, 'full')
    const scoreRowWidth = nixieRowWidthPx(6, 40)
    expect(layout.width).toBeGreaterThanOrEqual(scoreRowWidth)
    // 下行の下限 = 差分 (+5 桁 = 6 グリフ) + 間隔 16 + 時間 7 グリフ予算
    // (M:SS.mmm の予算は見積もりであり、9:59.999 の実幅は `.` が細い
    // グリフでも約 7.45 本分 + 間隔 7 個で約 121.6px と、7 グリフ予算
    // 約 113.2px を超える、NIXIE_TIME_ROW_GLYPH_BUDGET)。10 分以上で
    // 時間行は予算を超えて左へ伸びる (切り捨てない) が、ユニット幅は
    // この下限で決まる。
    const bottomRowWidth = nixieRowWidthPx(6, 22) + 16 + nixieRowWidthPx(7, 22)
    expect(bottomRowWidth).toBeGreaterThan(scoreRowWidth)
    expect(layout.width).toBeCloseTo(bottomRowWidth + 16, 10)
    expect(layout.scoreRow).not.toBeNull()
    // 台座は無い (Issue #241): レイアウトに台座の矩形は無く、
    // ユニット下端 = 最下行の下端 (Issue #42 で補助行が最下行)。
    expect(layout).not.toHaveProperty('base')
    expect(layout.height).toBeCloseTo(
      layout.auxRow!.y + layout.auxRow!.height,
      10
    )
    expect(layout.height).toBeCloseTo(94, 10)
  })

  it('NX-18: score モードは full より幅が狭くならない (スコア行が同じ)', () => {
    const full = nixieUnitLayout(1, 'full')
    const score = nixieUnitLayout(1, 'score')
    // full の下限は下行の合計幅で決まることがあるため、score は
    // それ以下になりうるが、スコア行幅 + 両パディングは下回らない。
    expect(score.width).toBeGreaterThanOrEqual(nixieRowWidthPx(6, 40) + 16)
    expect(full.width).toBeGreaterThanOrEqual(score.width)
  })

  it('NX-19: time モードはスコア行が無く、時間 7 グリフ予算 (NIXIE_TIME_ROW_GLYPH_BUDGET) 分の幅', () => {
    expect(NIXIE_TIME_ROW_GLYPH_BUDGET).toBe(7)
    const layout = nixieUnitLayout(1, 'time')
    expect(layout.scoreRow).toBeNull()
    expect(layout.width).toBeCloseTo(nixieRowWidthPx(7, 22) + 16, 10)
    expect(layout.smallRow.y).toBeCloseTo(4, 10)
  })

  it('NX-23: DELTA_DIGIT_COUNT はレイアウト予算に過ぎず、差分文字列は桁数で切り捨てない (Issue #166)', () => {
    // Issue #166 の新式では 1 ステップの加点が 5 桁を超えうる
    // (例: 77777 を 2 段目で消すと 18,000)。DELTA_DIGIT_COUNT は
    // レイアウト幅の見積もり専用の予算であり、実際の差分値は
    // deltaAfterGain の蓄積でも表示文字列でも丸め・切り捨てされない。
    const delta = deltaAfterGain(null, 18000, 1000)
    expect(delta).toEqual({ value: 18000, shownAtMs: 1000 })
    expect(formatDeltaDigits(delta!.value)).toBe('+18000')
    // 予算自体は従来通り 5 桁 (レイアウト見積もりの固定)。
    expect(DELTA_DIGIT_COUNT).toBe(5)
    const layout = nixieUnitLayout(1, 'full')
    const bottomRowWidth =
      nixieRowWidthPx(DELTA_DIGIT_COUNT + 1, 22) + 16 + nixieRowWidthPx(7, 22)
    expect(layout.width).toBeCloseTo(bottomRowWidth + 16, 10)
  })

  it('NX-25 (§12): スコア 19200 の管文字列は 019200、差分 60000 は +60000 のまま表示される', () => {
    expect(formatScoreDigits(19200)).toBe('019200')
    const delta = deltaAfterGain(null, 60000, 1000)
    expect(delta).toEqual({ value: 60000, shownAtMs: 1000 })
    expect(formatDeltaDigits(delta!.value)).toBe('+60000')
  })

  it('NX-20: 寸法は scale に線形', () => {
    const a = nixieUnitLayout(1, 'full')
    const b = nixieUnitLayout(0.5, 'full')
    expect(b.width).toBeCloseTo(a.width / 2, 10)
    expect(b.height).toBeCloseTo(a.height / 2, 10)
  })
})

describe('formatMovesDigits (Issue #176)', () => {
  it('M176-NX-01: 上限なしは 3 桁 0 埋めで、境界値を固定する', () => {
    expect(MOVES_DIGIT_COUNT).toBe(3)
    expect(formatMovesDigits(0)).toBe('000')
    expect(formatMovesDigits(9)).toBe('009')
    expect(formatMovesDigits(10)).toBe('010')
    expect(formatMovesDigits(99)).toBe('099')
    expect(formatMovesDigits(100)).toBe('100')
    expect(formatMovesDigits(999)).toBe('999')
  })

  it('M176-NX-02: 999 を超えたら切り捨てずに伸ばす', () => {
    expect(formatMovesDigits(1000)).toBe('1000')
    expect(formatMovesDigits(12345)).toBe('12345')
  })

  it('M176-NX-03: 上限付きは 現在を上限の桁数へ 0 埋めした 現在/上限 (Issue #236)', () => {
    expect(formatMovesDigits(7, 10)).toBe('07/10')
    expect(formatMovesDigits(0, 10)).toBe('00/10')
    expect(formatMovesDigits(10, 10)).toBe('10/10')
    // 現在手数が上限を超えたら切り捨てずに伸ばす。
    expect(formatMovesDigits(1000, 10)).toBe('1000/10')
    // 3 桁の上限では現在も 3 桁へ揃える。
    expect(formatMovesDigits(7, 100)).toBe('007/100')
    expect(formatMovesDigits(0, 100)).toBe('000/100')
    expect(formatMovesDigits(100, 100)).toBe('100/100')
  })

  it('M176-NX-04: 不正・欠落した上限は「上限なし」として plain 形になる', () => {
    const limits: (number | null | undefined)[] = [
      undefined,
      null,
      0,
      -3,
      2.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]
    for (const limit of limits) {
      expect(formatMovesDigits(7, limit)).toBe('007')
    }
  })

  it('M176-NX-05: 手数入力の防御 (負値・非有限は 0、小数は切り捨て) は上限形でも同じ', () => {
    expect(formatMovesDigits(-5)).toBe('000')
    expect(formatMovesDigits(Number.NaN)).toBe('000')
    expect(formatMovesDigits(Number.POSITIVE_INFINITY)).toBe('000')
    expect(formatMovesDigits(7.9)).toBe('007')
    expect(formatMovesDigits(-5, 10)).toBe('00/10')
    expect(formatMovesDigits(7.9, 10)).toBe('07/10')
    expect(formatMovesDigits(Number.NaN, 10)).toBe('00/10')
  })
})

describe('nixieUnitLayout の手数行と絶対寸法 (Issue #176)', () => {
  it('M176-NX-06: ユニットの外形寸法のゴールデン (幅は従来通り、高さは Issue #241 で最下行の下端まで、Issue #42 で補助行が最下行)', () => {
    // 幅は 2026-12-12 に実測した絶対値のまま (手数は既存の空きへ
    // 置くため変わらない)。高さは Issue #241 の台座撤去で最下行の
    // 下端までになり、Issue #42 の補助行で full / score は
    // 94·scale、time は 26·scale (補助行なし)。
    const golden: [number, 'full' | 'score' | 'time', number, number][] = [
      [1, 'full', 242.02666666666664, 94],
      [1, 'score', 192, 94],
      [1, 'time', 129.22666666666666, 26],
      [0.62, 'score', 119.03999999999999, 58.28],
      [0.8, 'time', 103.38133333333333, 20.8],
      [0.5, 'full', 121.01333333333332, 47],
    ]
    for (const [scale, mode, width, height] of golden) {
      const layout = nixieUnitLayout(scale, mode)
      expect(layout.width).toBeCloseTo(width, 10)
      expect(layout.height).toBeCloseTo(height, 10)
    }
  })

  it('M176-NX-07: movesRow のスロット幾何 (time は無し、full はスコア行下端揃え、score は smallRow と同一)', () => {
    expect(nixieUnitLayout(1, 'time').movesRow).toBeNull()

    const full = nixieUnitLayout(1, 'full')
    expect(full.movesRow).not.toBeNull()
    expect(full.movesRow!.height).toBe(18)
    expect(full.movesRow!.height).toBe(NIXIE_MOVES_GLYPH_HEIGHT_PX)
    // スコア行の下端揃え。
    expect(full.movesRow!.y + full.movesRow!.height).toBe(
      full.scoreRow!.y + full.scoreRow!.height
    )
    expect(full.movesRow!.y).toBeGreaterThanOrEqual(full.scoreRow!.y)

    const score = nixieUnitLayout(1, 'score')
    expect(score.movesRow).toEqual(score.smallRow)

    // scale に線形。
    expect(nixieUnitLayout(0.5, 'full').movesRow!.height).toBe(9)
  })
})

describe('質感パラメータと純粋関数 (Issue #177)', () => {
  it('NX-26: 数字グリフの利得は色・alpha とも 1.0 で中立 (Issue #188 の新原画は補正不要)', () => {
    expect(NIXIE_DIGIT_COLOR_GAIN).toBe(1.0)
    expect(NIXIE_DIGIT_ALPHA_GAIN).toBe(1.0)
  })

  it('NX-27: 強化行列は 20 要素で、対角だけが利得、オフセット列は 0、呼ぶたび独立した配列を返す', () => {
    const m = nixieDigitStrengthMatrix()
    expect(m).toHaveLength(20)
    const c = NIXIE_DIGIT_COLOR_GAIN
    const a = NIXIE_DIGIT_ALPHA_GAIN
    // 行優先 4×5: 対角 (0, 6, 12) が色利得、(18) が alpha 利得。
    expect(m[0]).toBe(c)
    expect(m[6]).toBe(c)
    expect(m[12]).toBe(c)
    expect(m[18]).toBe(a)
    // オフセット列 (4, 9, 14, 19) はすべて 0 (黒を持ち上げない)。
    for (const i of [4, 9, 14, 19]) expect(m[i]).toBe(0)
    // それ以外の非対角要素もすべて 0。
    const diagonal = new Set([0, 6, 12, 18])
    m.forEach((v, i) => {
      if (!diagonal.has(i)) expect(v).toBe(0)
    })
    expect(m).toEqual([
      c,
      0,
      0,
      0,
      0,
      0,
      c,
      0,
      0,
      0,
      0,
      0,
      c,
      0,
      0,
      0,
      0,
      0,
      a,
      0,
    ])
    // 繰り返し呼んでも値は等しいが、配列そのものは独立している
    // (片方を書き換えても他方・次回分へ漏れない)。
    const m1 = nixieDigitStrengthMatrix()
    const m2 = nixieDigitStrengthMatrix()
    expect(m1).toEqual(m2)
    expect(m1).not.toBe(m2)
    m1[0] = 999
    expect(m2[0]).toBe(c)
    expect(nixieDigitStrengthMatrix()[0]).toBe(c)
  })

  it('NX-28: 影のパラメータ・矩形関数は export されておらず、レイアウトに台座も無い (Issue #241 で撤去)', () => {
    // ユニット背後の影 (Issue #177) と台座は Issue #241 で撤去した。
    // 影まわりの定数・関数がモジュールに残っていないことを固定する。
    for (const name of [
      'NIXIE_SHADOW_PEAK_ALPHA',
      'NIXIE_SHADOW_MARGIN_RATIO',
      'NIXIE_SHADOW_FEATHER_RATIO',
      'NIXIE_BASE_HEIGHT_RATIO',
      'NIXIE_BASE_OVERLAP_PX',
      'nixieShadowRect',
      'NixieShadowRect',
    ]) {
      expect(scoreDisplayModule).not.toHaveProperty(name)
    }
    for (const mode of ['full', 'score', 'time'] as const) {
      expect(nixieUnitLayout(1, mode)).not.toHaveProperty('base')
    }
  })

  it('NX-29: ユニット高さは全モード・全 scale で最下行の下端ちょうど (full / score は 94·scale、time は 26·scale、Issue #241 / #42)', () => {
    for (const scale of [0.5, 0.62, 0.8, 1]) {
      for (const mode of ['full', 'score', 'time'] as const) {
        const layout = nixieUnitLayout(scale, mode)
        const bottom =
          layout.auxRow !== null
            ? layout.auxRow.y + layout.auxRow.height
            : layout.smallRow.y + layout.smallRow.height
        expect(layout.height).toBeCloseTo(bottom, 10)
        expect(layout.height).toBeCloseTo(
          (mode === 'time' ? 26 : 94) * scale,
          10
        )
      }
    }
  })

  it('NX-30: 明滅倍率は密な掃引でも常に 1 ± 0.02 の範囲に収まる', () => {
    expect(NIXIE_FLICKER_AMPLITUDE).toBe(0.02)
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (let glyphIndex = 0; glyphIndex <= 12; glyphIndex++) {
      for (let t = -1000; t <= 100_000; t += 61) {
        const v = nixieFlickerAt(t, glyphIndex)
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    // 浮動小数の丸め誤差ぶんだけ緩める (数学的な範囲は [0.98, 1.02])。
    expect(min).toBeGreaterThanOrEqual(0.98 - 1e-9)
    expect(max).toBeLessThanOrEqual(1.02 + 1e-9)
    // 範囲の下限・上限付近まで実際に振れている (定数 1 ではない)。
    expect(min).toBeLessThan(0.99)
    expect(max).toBeGreaterThan(1.01)
  })

  it('NX-31: 明滅の長時間平均は 1.0 に一致し、残りの明滅定数も値で固定する', () => {
    expect(NIXIE_FLICKER_RATE_RAD_PER_MS).toBe(0.011)
    expect(NIXIE_FLICKER_SECONDARY_PHASE_FACTOR).toBe(2)
    expect(NIXIE_FLICKER_SECONDARY_RATE_RATIO).toBe(2.33)
    expect(NIXIE_FLICKER_SECONDARY_WEIGHT).toBe(0.3)
    expect(NIXIE_FLICKER_PHASE_STEP_RAD).toBe(2.4)
    for (const glyphIndex of [0, 1, 5, 12]) {
      let sum = 0
      let count = 0
      for (let t = 0; t <= 200_000; t += 2) {
        sum += nixieFlickerAt(t, glyphIndex)
        count++
      }
      const mean = sum / count
      expect(Math.abs(mean - 1)).toBeLessThan(0.001)
    }
  })

  it('NX-32: 明滅は桁ごとに異なり、原点 (t=0, 桁 0) ではちょうど 1', () => {
    expect(nixieFlickerAt(0, 0)).toBe(1)
    const vectors: number[][] = []
    for (let glyphIndex = 0; glyphIndex <= 5; glyphIndex++) {
      const samples: number[] = []
      for (let t = 0; t <= 4000; t += 16) {
        samples.push(nixieFlickerAt(t, glyphIndex))
      }
      vectors.push(samples)
    }
    // 少なくとも 2 本のベクトルは一致しない (全桁同期ではない)。
    const distinct = new Set(vectors.map(v => v.join(',')))
    expect(distinct.size).toBeGreaterThan(1)
    // 具体的に、ある時刻で桁間の値がばらついているサンプルが存在する。
    const hasSpread = vectors[0].some((_, i) => {
      const atTime = vectors.map(v => v[i])
      return Math.max(...atTime) - Math.min(...atTime) > 0.001
    })
    expect(hasSpread).toBe(true)
  })

  it('NX-33: 明滅は決定的で、非有限な時刻は 1、添字は floor / 0 へ正規化され、例外を投げない', () => {
    // 決定性: 同じ入力は常に同じ出力。
    for (const [t, i] of [
      [0, 0],
      [1234.5, 3],
      [-987, 12],
      [100_000, 7],
    ] as const) {
      expect(nixieFlickerAt(t, i)).toBe(nixieFlickerAt(t, i))
    }
    // 非有限な時刻は明滅なし (ちょうど 1)。
    for (const t of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(nixieFlickerAt(t, 0)).toBe(1)
      expect(nixieFlickerAt(t, 5)).toBe(1)
    }
    // 小数の添字は floor される。
    expect(nixieFlickerAt(1234.5, 2.9)).toBe(nixieFlickerAt(1234.5, 2))
    expect(nixieFlickerAt(1234.5, 0.5)).toBe(nixieFlickerAt(1234.5, 0))
    // 負・非有限の添字は 0 として扱われる。
    expect(nixieFlickerAt(1234.5, -3)).toBe(nixieFlickerAt(1234.5, 0))
    expect(nixieFlickerAt(1234.5, Number.NaN)).toBe(nixieFlickerAt(1234.5, 0))
    expect(nixieFlickerAt(1234.5, Number.POSITIVE_INFINITY)).toBe(
      nixieFlickerAt(1234.5, 0)
    )
    // どの組み合わせでも例外を投げない。
    expect(() => {
      nixieFlickerAt(Number.NaN, Number.NaN)
      nixieFlickerAt(Number.POSITIVE_INFINITY, -1)
      nixieFlickerAt(-1000, 1e9)
    }).not.toThrow()
  })

  it('NX-34: グリフのアスペクトは共通キャンバス 96×144 の比率そのもの (Issue #188)', () => {
    // tools/make-nixie-assets.py の GLYPH_CANVAS_W/H と一致させること。
    expect(NIXIE_GLYPH_ASPECT).toBe(96 / 144)
  })

  it('NX-35: フィラメントコア右端比率は原画実測の 70/96 (Issue #258)', () => {
    expect(NIXIE_DIGIT_FILAMENT_END_RATIO).toBe(70 / 96)
  })

  it('NX-36: 右アンカー補正量は末尾グリフのスロット幅 × (1 − 70/96) (Issue #258)', () => {
    // 通常グリフ (高さ 40): スロット 40×(96/144)=26.667、補正 ≈7.222。
    expect(nixieFilamentCoreRightCompensationPx('000120', 40)).toBeCloseTo(
      40 * NIXIE_GLYPH_ASPECT * (1 - 70 / 96),
      10
    )
    // 高さ 22 では ≈3.972 (補正量はグリフ高さに比例する)。
    expect(nixieFilamentCoreRightCompensationPx('0:00.000', 22)).toBeCloseTo(
      22 * NIXIE_GLYPH_ASPECT * (1 - 70 / 96),
      10
    )
    // 末尾が細グリフならそのスロット幅で数える。
    expect(nixieFilamentCoreRightCompensationPx('07/', 22)).toBeCloseTo(
      22 * NIXIE_GLYPH_ASPECT * NIXIE_SLASH_GLYPH_WIDTH_RATIO * (1 - 70 / 96),
      10
    )
    expect(nixieFilamentCoreRightCompensationPx('0.', 22)).toBeCloseTo(
      22 * NIXIE_GLYPH_ASPECT * NIXIE_DOT_GLYPH_WIDTH_RATIO * (1 - 70 / 96),
      10
    )
    // 空文字列は補正なし。
    expect(nixieFilamentCoreRightCompensationPx('', 40)).toBe(0)
  })

  it('NX-38: フィラメントコア幅比率は原画実測の 44/96 (Issue #266)', () => {
    // 測定の出所: nixie-digit-0.png を画素実測すると、フィラメントコア
    // (alpha ≥ 128) は x = 26..70、すなわちコア幅はスロット幅の 44/96。
    expect(NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO).toBe(44 / 96)
  })

  it('NX-39: 中心揃えのずらし量はコア幅の差の半分 (符号付き、クランプなし) (Issue #266)', () => {
    // full の基準 40 → 時間行 22: (40 − 22) 分のコア幅差の半分 = 2.75。
    expect(nixieFilamentCoreCentreAlignmentShiftPx(40, 22)).toBeCloseTo(
      2.75,
      10
    )
    // 対戦 score (scale 0.62): 24.8 → 13.64 で 1.705。
    expect(
      nixieFilamentCoreCentreAlignmentShiftPx(40 * 0.62, 22 * 0.62)
    ).toBeCloseTo(1.705, 10)
    // リザルト情報ブロックの高さ 48 → 22: 26 × (2/3) × (44/96) / 2
    // = 3.97222…。
    expect(nixieFilamentCoreCentreAlignmentShiftPx(48, 22)).toBeCloseTo(
      (26 * (2 / 3) * (44 / 96)) / 2,
      10
    )
    // 高さが等しければずらしはちょうど 0。
    expect(nixieFilamentCoreCentreAlignmentShiftPx(40, 40)).toBe(0)
    expect(nixieFilamentCoreCentreAlignmentShiftPx(22, 22)).toBe(0)
    // 対象行の方が大きい場合は負 (右ずらし) になり、クランプされない。
    expect(nixieFilamentCoreCentreAlignmentShiftPx(22, 40)).toBeCloseTo(
      -2.75,
      10
    )
  })

  it('NX-40: 中心揃えのずらし量の導出ピン — (基準高さ − 対象高さ) × アスペクト × コア幅比率 / 2 (Issue #266)', () => {
    expect(nixieFilamentCoreCentreAlignmentShiftPx(40, 22)).toBeCloseTo(
      ((40 - 22) * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
        2,
      10
    )
    // 31 → 17: (31 − 17) 分で 2.13888…。
    expect(nixieFilamentCoreCentreAlignmentShiftPx(31, 17)).toBeCloseTo(
      ((31 - 17) * NIXIE_GLYPH_ASPECT * NIXIE_DIGIT_FILAMENT_CORE_WIDTH_RATIO) /
        2,
      10
    )
    expect(nixieFilamentCoreCentreAlignmentShiftPx(31, 17)).toBeCloseTo(
      2.138888888888889,
      10
    )
  })
})

describe('nixieRowTextWidthPx とインク開始インクセット (Issue #271)', () => {
  it('NX-37: 行幅は GlyphRow の規則そのもの (通常グリフ = 高さ×96/144、"." ×0.45、"/" ×0.55、間隔 0.08×高さ) で既知値を固定する', () => {
    // リザルト情報ブロックの基準行とフィット対象行 (グリフ高さ 48)。
    expect(nixieRowTextWidthPx('99:59.999', 48)).toBeCloseTo(301.12, 10)
    expect(nixieRowTextWidthPx('100:00.000', 48)).toBeCloseTo(336.96, 10)
    // "999:59.999" は "100:00.000" と同じセル構成 (全幅 9 本 + ドット)。
    expect(nixieRowTextWidthPx('999:59.999', 48)).toBeCloseTo(336.96, 10)
    expect(nixieRowTextWidthPx('1000:00.000', 48)).toBeCloseTo(372.8, 10)
    // 数字のみ・スラッシュ混じり・短い時間。
    expect(nixieRowTextWidthPx('999999', 48)).toBeCloseTo(211.2, 10)
    expect(nixieRowTextWidthPx('07/10', 48)).toBeCloseTo(160.96, 10)
    expect(nixieRowTextWidthPx('0:00.000', 48)).toBeCloseTo(265.28, 10)
    expect(nixieRowTextWidthPx('3.5', 48)).toBeCloseTo(86.08, 10)
    // 空文字列は 0、1 グリフは間隔なしでセル幅ちょうど。
    expect(nixieRowTextWidthPx('', 48)).toBe(0)
    expect(nixieRowTextWidthPx('7', 48)).toBeCloseTo(32, 10)
    // 高さに線形 (高さ 22 では 48 の 22/48 倍)。
    for (const t of ['99:59.999', '100:00.000', '07/10', '999999']) {
      expect(nixieRowTextWidthPx(t, 22)).toBeCloseTo(
        (nixieRowTextWidthPx(t, 48) * 22) / 48,
        10
      )
    }
  })

  it('NX-38: インク左端比率は原画実測 (数字 0・2・3・5・6・9 は 28/96、4・7・8 は 27/96、"1" 36/96、":" 42/96、"." 42/96) で、先頭インク内余白は先頭グリフだけで決まる', () => {
    expect(NIXIE_DIGIT_INK_START_RATIO).toBe(28 / 96)
    expect(NIXIE_DIGIT_478_INK_START_RATIO).toBe(27 / 96)
    expect(NIXIE_DIGIT_ONE_INK_START_RATIO).toBe(36 / 96)
    expect(NIXIE_COLON_INK_START_RATIO).toBe(42 / 96)
    expect(NIXIE_DOT_INK_START_RATIO).toBe(42 / 96)
    // グリフ高さ 48 (セル幅 32) での内余白 [px] を全数字で固定する。
    for (const d of ['0', '2', '3', '5', '6', '9']) {
      expect(nixieGlyphInkStartInsetPx(d, 48)).toBeCloseTo(28 / 3, 10)
    }
    for (const d of ['4', '7', '8']) {
      expect(nixieGlyphInkStartInsetPx(d, 48)).toBeCloseTo(9, 10)
    }
    expect(nixieGlyphInkStartInsetPx('9', 48)).toBeCloseTo(28 / 3, 10)
    expect(nixieGlyphInkStartInsetPx('0', 48)).toBeCloseTo(28 / 3, 10)
    expect(nixieGlyphInkStartInsetPx('1', 48)).toBeCloseTo(12, 10)
    expect(nixieGlyphInkStartInsetPx(':', 48)).toBeCloseTo(14, 10)
    // '.' は自身の細セル (32 × 0.45) に対する 42/96。
    expect(nixieGlyphInkStartInsetPx('.', 48)).toBeCloseTo(6.3, 10)
    // 実測の無いグリフは 0 (保守側: 必要以上に縮める側)。
    expect(nixieGlyphInkStartInsetPx('/', 48)).toBe(0)
    expect(nixieGlyphInkStartInsetPx('+', 48)).toBe(0)
    // 行の先頭インク内余白は先頭グリフのみで決まる。
    expect(nixieRowLeadingInkInsetPx('400:00.000', 48)).toBeCloseTo(9, 10)
    expect(nixieRowLeadingInkInsetPx('100:00.000', 48)).toBeCloseTo(12, 10)
    expect(nixieRowLeadingInkInsetPx('99:59.999', 48)).toBeCloseTo(28 / 3, 10)
    expect(nixieRowLeadingInkInsetPx('999999', 48)).toBeCloseTo(28 / 3, 10)
    expect(nixieRowLeadingInkInsetPx('', 48)).toBe(0)
  })
})

describe('補助行の純粋ロジック (Issue #42)', () => {
  it('N42-01: 連鎖は段数 1 以上でのみ表示し、2 桁 0 埋め、超過は伸ばす', () => {
    expect(CHAIN_DIGIT_COUNT).toBe(2)
    expect(shouldShowChain(0)).toBe(false)
    expect(shouldShowChain(-1)).toBe(false)
    expect(shouldShowChain(Number.NaN)).toBe(false)
    expect(shouldShowChain(1)).toBe(true)
    expect(formatChainDigits(0)).toBeNull()
    expect(formatChainDigits(1)).toBe('01')
    expect(formatChainDigits(9)).toBe('09')
    expect(formatChainDigits(12)).toBe('12')
    expect(formatChainDigits(123)).toBe('123')
    expect(formatChainDigits(2.9)).toBe('02')
  })

  it('N42-02: 残ターゲットは 2 桁 0 埋め (0 も出す)、超過は伸ばす、異常値は 0', () => {
    expect(REMAINING_TARGETS_DIGIT_COUNT).toBe(2)
    expect(formatRemainingTargetsDigits(0)).toBe('00')
    expect(formatRemainingTargetsDigits(3)).toBe('03')
    expect(formatRemainingTargetsDigits(50)).toBe('50')
    expect(formatRemainingTargetsDigits(100)).toBe('100')
    expect(formatRemainingTargetsDigits(-2)).toBe('00')
    expect(formatRemainingTargetsDigits(Number.NaN)).toBe('00')
  })

  it('N42-03: ターゲット有無は問題目標が優先し、無ければタイムアタックのみ', () => {
    // 問題目標なし: タイムアタックのみ。
    expect(hasRemainingTargets(true, null)).toBe(true)
    expect(hasRemainingTargets(false, null)).toBe(false)
    // clearTargets 問題: モードによらずターゲットあり。
    expect(hasRemainingTargets(true, 'clearTargets')).toBe(true)
    expect(hasRemainingTargets(false, 'clearTargets')).toBe(true)
    // それ以外の問題: タイムアタックでもターゲットなし (PlayerBoard
    // の決着分岐と一致)。
    expect(hasRemainingTargets(true, 'make777')).toBe(false)
    expect(hasRemainingTargets(true, 'scoreWithinMoves')).toBe(false)
    expect(hasRemainingTargets(false, 'make777')).toBe(false)
  })

  it('N42-04: 補助行レイアウト (time は無し、full/score は小表示行の下、幅は不変)', () => {
    expect(nixieUnitLayout(1, 'time').auxRow).toBeNull()
    expect(nixieUnitLayout(1, 'time').auxChainDigitsX).toBeNull()
    for (const mode of ['full', 'score'] as const) {
      const layout = nixieUnitLayout(1, mode)
      expect(layout.auxRow).not.toBeNull()
      expect(layout.auxRow!.height).toBe(18)
      expect(layout.auxRow!.y).toBe(
        layout.smallRow.y + layout.smallRow.height + 5
      )
      expect(layout.height).toBe(layout.auxRow!.y + layout.auxRow!.height)
      // 連鎖数字の左端はパディング + ラベルスロット (38) + 間隔 (5)。
      expect(layout.auxChainDigitsX).toBe(layout.padX + 38 + 5)
    }
    // 幅は Issue #42 以前と同一 (補助行は内容幅の内側に収まる)。
    expect(nixieUnitLayout(1, 'full').width).toBeCloseTo(242.02666666666664, 10)
    expect(nixieUnitLayout(0.62, 'score').height).toBeCloseTo(58.28, 10)
  })
})

describe('補助行ラベル定数 (Issue #328)', () => {
  it('QA328-01: NIXIE_TARGETS_LABEL は "QUOTA" そのもの、対の NIXIE_CHAIN_LABEL は "CHAIN" のまま (言語に依らない定数として固定)', () => {
    expect(NIXIE_TARGETS_LABEL).toBe('QUOTA')
    expect(NIXIE_CHAIN_LABEL).toBe('CHAIN')
  })

  it('QA328-02: ラベルスロット幅は CHAIN 側 38px / TARGETS 側 43px の対で固定する (Issue #328 で 46 → 43)', () => {
    expect(NIXIE_CHAIN_LABEL_SLOT_WIDTH_PX).toBe(38)
    expect(NIXIE_TARGETS_LABEL_SLOT_WIDTH_PX).toBe(43)
  })
})
