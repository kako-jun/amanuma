/**
 * 合成 SFX パラメータのユニットテスト (Issue #106)。
 *
 * `glassLandParams` / `glassCrackParams` は rand 注入可能な純粋関数なので、
 * 決定的な rand で正確な値を、シード付き LCG で範囲とバリエーションを検証する。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  glassCrackParams,
  glassLandParams,
  pickVariation,
  PITCH_JITTER,
  playGlassCrack,
  playGlassLand,
  playSplash,
  splashParams,
  SynthPartialPlaybackError,
  type GlassCrackParams,
  type GlassLandParams,
  type RandFn,
  type SplashParams,
} from './sfxSynth'

/** 決定的な LCG (テスト専用)。 */
function lcg(seed: number): RandFn {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

/**
 * スクリプト列 rand (テスト専用, Issue #131 追加観点)。
 *
 * 呼び出しごとに配列の値を順に返し、枯渇したら最後の値を繰り返す。
 * バリアント選択 (1 回目の抽選)・ピッチ (2 回目)・バリアント内 lerp
 * (3 回目以降) を独立に制御できるので、抽選順序や閾値を固定できる。
 */
function scriptedRand(values: readonly number[]): RandFn {
  let i = 0
  return () => {
    const v = values[Math.min(i, values.length - 1)]
    i++
    return v
  }
}

describe('glassLandParams (着地: 硬いガラスのカラカラ)', () => {
  it('rand = 0 で下限値になる', () => {
    const p = glassLandParams(() => 0)
    expect(p.baseFreq).toBe(2400)
    expect(p.echoBaseFreq).toBeCloseTo(2400 * 1.08)
    expect(p.echoDelaySec).toBeCloseTo(0.03)
    expect(p.gain).toBeCloseTo(0.85)
  })

  it('rand = 0.5 で中間値になる', () => {
    const p = glassLandParams(() => 0.5)
    expect(p.baseFreq).toBeCloseTo(2850)
    expect(p.echoDelaySec).toBeCloseTo(0.05)
  })

  it('同じ rand 列では決定的に同じパラメータになる', () => {
    expect(glassLandParams(lcg(42))).toEqual(glassLandParams(lcg(42)))
  })

  it('パーシャルは非調和比 (1 / 2.76 / 5.40) で減衰が速い順に並ぶ', () => {
    const p = glassLandParams(lcg(7))
    expect(p.partials.map(x => x.ratio)).toEqual([1, 2.76, 5.4])
    expect(p.partials[0].decaySec).toBeGreaterThan(p.partials[1].decaySec)
    expect(p.partials[1].decaySec).toBeGreaterThan(p.partials[2].decaySec)
    for (const partial of p.partials) {
      expect(partial.gain).toBeGreaterThan(0)
      expect(partial.gain).toBeLessThanOrEqual(1)
      expect(partial.decaySec).toBeGreaterThan(0)
    }
  })

  it('乱数を振ると基本周波数にバリエーションが出て、常に想定帯域内にある', () => {
    const freqs = new Set<number>()
    for (let seed = 1; seed <= 50; seed++) {
      const p = glassLandParams(lcg(seed))
      expect(p.baseFreq).toBeGreaterThanOrEqual(2400)
      expect(p.baseFreq).toBeLessThan(3300)
      expect(p.echoDelaySec).toBeGreaterThanOrEqual(0.03)
      expect(p.echoDelaySec).toBeLessThan(0.07)
      expect(p.echoBaseFreq).toBeGreaterThan(p.baseFreq)
      expect(p.gain).toBeGreaterThanOrEqual(0.85)
      expect(p.gain).toBeLessThanOrEqual(1)
      freqs.add(p.baseFreq)
    }
    // 50 回すべて同じ音にはならない。
    expect(freqs.size).toBeGreaterThan(40)
  })

  it('異常な rand (NaN / 負値 / 1 以上) でも有限な帯域内の値になる', () => {
    for (const bad of [() => NaN, () => -1, () => 1, () => 2]) {
      const p = glassLandParams(bad)
      expect(Number.isFinite(p.baseFreq)).toBe(true)
      expect(p.baseFreq).toBeGreaterThanOrEqual(2400)
      expect(p.baseFreq).toBeLessThan(3300)
    }
  })
})

describe('glassCrackParams (消去: ヒビのパリッ)', () => {
  it('rand = 0 で下限値になる', () => {
    const p = glassCrackParams(() => 0)
    expect(p.durationSec).toBeCloseTo(0.05)
    expect(p.filterFreq).toBe(2500)
    expect(p.followDelaySec).toBeCloseTo(0.02)
    expect(p.snapFreq).toBe(1600)
  })

  it('同じ rand 列では決定的に同じパラメータになる', () => {
    expect(glassCrackParams(lcg(3))).toEqual(glassCrackParams(lcg(3)))
  })

  it('バーストは極短 (50〜80ms) で、帯域・追随バーストが想定範囲内にある', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const p = glassCrackParams(lcg(seed))
      expect(p.durationSec).toBeGreaterThanOrEqual(0.05)
      expect(p.durationSec).toBeLessThan(0.08)
      expect(p.filterFreq).toBeGreaterThanOrEqual(2500)
      expect(p.filterFreq).toBeLessThan(4500)
      expect(p.followDelaySec).toBeGreaterThanOrEqual(0.02)
      expect(p.followDelaySec).toBeLessThan(0.05)
      expect(p.followGainScale).toBeGreaterThan(0)
      expect(p.followGainScale).toBeLessThan(1)
      expect(p.snapDecaySec).toBeLessThan(p.durationSec)
    }
  })

  it('着地音とは性質が違う: 主成分はノイズバーストで余韻が短い', () => {
    const crack = glassCrackParams(lcg(9))
    const land = glassLandParams(lcg(9))
    // ヒビ音の主バーストは最長の着地パーシャル減衰より短い。
    expect(crack.durationSec).toBeLessThan(land.partials[0].decaySec)
  })
})

/**
 * 追加観点 (Issue #106 テスト設計レビュー): 悪性 rand の全フィールド堅牢化、
 * フィールド別帯域、rand 不変定数、上限近傍、rand 消費回数、連続呼出の変化。
 */
const BAD_RANDS: { name: string; rand: RandFn }[] = [
  { name: 'NaN', rand: () => NaN },
  { name: '+Infinity', rand: () => Infinity },
  { name: '-Infinity', rand: () => -Infinity },
  { name: '-1', rand: () => -1 },
  { name: '1', rand: () => 1 },
  { name: '2', rand: () => 2 },
]

function expectLandInBand(p: GlassLandParams): void {
  for (const v of [
    p.baseFreq,
    p.clickDurationSec,
    p.clickGain,
    p.clickHighpassHz,
    p.echoDelaySec,
    p.echoBaseFreq,
    p.echoGainScale,
    p.gain,
    ...p.partials.flatMap(x => [x.ratio, x.gain, x.decaySec]),
  ]) {
    expect(Number.isFinite(v)).toBe(true)
  }
  expect(p.baseFreq).toBeGreaterThanOrEqual(2400)
  expect(p.baseFreq).toBeLessThan(3300) // 厳密な上限 (rand=1 でも届かない)
  expect(p.echoDelaySec).toBeGreaterThanOrEqual(0.03)
  expect(p.echoDelaySec).toBeLessThan(0.07)
  expect(p.clickGain).toBeGreaterThanOrEqual(0.35)
  expect(p.clickGain).toBeLessThanOrEqual(0.5)
  expect(p.echoGainScale).toBeGreaterThanOrEqual(0.3)
  expect(p.echoGainScale).toBeLessThanOrEqual(0.45)
  expect(p.echoBaseFreq / p.baseFreq).toBeGreaterThanOrEqual(1.08)
  expect(p.echoBaseFreq / p.baseFreq).toBeLessThanOrEqual(1.3)
  expect(p.gain).toBeGreaterThanOrEqual(0.85)
  expect(p.gain).toBeLessThanOrEqual(1)
  const bases = [0.16, 0.1, 0.055]
  p.partials.forEach((partial, i) => {
    const scale = partial.decaySec / bases[i]
    expect(scale).toBeGreaterThanOrEqual(0.85)
    expect(scale).toBeLessThanOrEqual(1.15)
  })
}

function expectCrackInBand(p: GlassCrackParams): void {
  for (const v of [
    p.durationSec,
    p.filterFreq,
    p.filterQ,
    p.followDelaySec,
    p.followDurationSec,
    p.followGainScale,
    p.snapFreq,
    p.snapDecaySec,
    p.snapGain,
    p.gain,
  ]) {
    expect(Number.isFinite(v)).toBe(true)
  }
  expect(p.durationSec).toBeGreaterThanOrEqual(0.05)
  expect(p.durationSec).toBeLessThan(0.08)
  expect(p.filterFreq).toBeGreaterThanOrEqual(2500)
  expect(p.filterFreq).toBeLessThan(4500) // 厳密な上限
  expect(p.followDelaySec).toBeGreaterThanOrEqual(0.02)
  expect(p.followDelaySec).toBeLessThan(0.05)
  expect(p.followGainScale).toBeGreaterThanOrEqual(0.35)
  expect(p.followGainScale).toBeLessThanOrEqual(0.5)
  expect(p.snapFreq).toBeGreaterThanOrEqual(1600)
  expect(p.snapFreq).toBeLessThan(2200)
  expect(p.gain).toBeGreaterThanOrEqual(0.9)
  expect(p.gain).toBeLessThanOrEqual(1)
}

describe('glassLandParams / glassCrackParams 追加観点 (#106)', () => {
  it('観点1: 悪性 rand でも両関数の全フィールドが有限で帯域内 (厳密な上限付き)', () => {
    for (const { rand } of BAD_RANDS) {
      expectLandInBand(glassLandParams(rand))
      expectCrackInBand(glassCrackParams(rand))
    }
  })

  it('観点2: LCG スイープで着地のフィールド別帯域 (decayScale は全パーシャル共通)', () => {
    const bases = [0.16, 0.1, 0.055]
    for (let seed = 1; seed <= 100; seed++) {
      const p = glassLandParams(lcg(seed))
      expectLandInBand(p)
      const scales = p.partials.map((x, i) => x.decaySec / bases[i])
      // decayScale は 1 回だけ引かれ、全パーシャルに同じ倍率が掛かる。
      expect(scales[1]).toBeCloseTo(scales[0], 12)
      expect(scales[2]).toBeCloseTo(scales[0], 12)
    }
  })

  it('観点3: rand 不変の定数 (land: click 長/HP、crack: Q/追随長/スナップ減衰・ゲイン)', () => {
    const rands: RandFn[] = [
      () => 0,
      () => 0.5,
      () => 0.999999,
      () => NaN,
      lcg(11),
      lcg(99),
    ]
    for (const rand of rands) {
      const land = glassLandParams(rand)
      expect(land.clickDurationSec).toBe(0.012)
      expect(land.clickHighpassHz).toBe(4000)
      const crack = glassCrackParams(rand)
      expect(crack.filterQ).toBe(0.9)
      expect(crack.followDurationSec).toBe(0.03)
      expect(crack.snapDecaySec).toBe(0.03)
      expect(crack.snapGain).toBe(0.25)
    }
  })

  it('観点4: crack は rand≈1 で上限近傍 (ただし厳密には上限未満) になる', () => {
    for (const rand of [() => 0.999999, () => 1]) {
      const p = glassCrackParams(rand)
      expect(p.durationSec).toBeCloseTo(0.08, 4)
      expect(p.durationSec).toBeLessThan(0.08)
      expect(p.filterFreq).toBeCloseTo(4500, 1)
      expect(p.filterFreq).toBeLessThan(4500)
      expect(p.snapFreq).toBeCloseTo(2200, 1)
      expect(p.snapFreq).toBeLessThan(2200)
      expect(p.followDelaySec).toBeCloseTo(0.05, 4)
      expect(p.followDelaySec).toBeLessThan(0.05)
      expect(p.gain).toBeCloseTo(1, 4)
      expect(p.gain).toBeLessThanOrEqual(1)
    }
  })

  it('観点5: rand 消費回数は land = 9 回、crack = 8 回、splash = 6 回ちょうど (バリエーション選択 2 回 + 従来分)', () => {
    let n = 0
    const counting: RandFn = () => {
      n++
      return 0.42
    }
    n = 0
    glassLandParams(counting)
    expect(n).toBe(9)
    n = 0
    glassCrackParams(counting)
    expect(n).toBe(8)
    n = 0
    splashParams(counting)
    expect(n).toBe(6)
  })

  it('観点6: 1 本のシード付きストリームを連続で使うと呼出ごとに baseFreq が変わる', () => {
    const stream = lcg(1234)
    const a = glassLandParams(stream)
    const b = glassLandParams(stream)
    const c = glassLandParams(stream)
    expect(b.baseFreq).not.toBe(a.baseFreq)
    expect(c.baseFreq).not.toBe(b.baseFreq)
    const crackStream = lcg(77)
    const ca = glassCrackParams(crackStream)
    const cb = glassCrackParams(crackStream)
    expect(cb.filterFreq).not.toBe(ca.filterFreq)
  })
})

/**
 * 再生層の観点 (Issue #106): 記録モック AudioContext でノードグラフ・
 * 時刻・ゲイン・エンベロープを固定する。
 */
interface RecParam {
  value: number
  setValueAtTime: ReturnType<typeof vi.fn>
  setTargetAtTime: ReturnType<typeof vi.fn>
}
interface RecGain {
  kind: 'gain'
  gain: RecParam
  connect: ReturnType<typeof vi.fn>
}
interface RecOsc {
  kind: 'osc'
  type: string
  frequency: {
    value: number
    setValueAtTime: ReturnType<typeof vi.fn>
    exponentialRampToValueAtTime: ReturnType<typeof vi.fn>
  }
  connect: ReturnType<typeof vi.fn>
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}
interface RecSrc {
  kind: 'src'
  buffer: { data: Float32Array; length: number } | null
  connect: ReturnType<typeof vi.fn>
  start: ReturnType<typeof vi.fn>
}
interface RecFilter {
  kind: 'filter'
  type: string
  frequency: { value: number }
  Q: { value: number }
  connect: ReturnType<typeof vi.fn>
}

class RecordingAudioContext {
  currentTime = 0
  sampleRate = 48000
  state = 'running'
  destination = { kind: 'destination' as const }
  gains: RecGain[] = []
  oscillators: RecOsc[] = []
  bufferSources: RecSrc[] = []
  filters: RecFilter[] = []
  buffers: { data: Float32Array; length: number }[] = []
  /** この index の osc の start() を投げさせる (開始フェーズ失敗の再現)。 */
  oscStartThrowIndex: number | null = null
  /** この index の buffer source の start() を投げさせる。 */
  srcStartThrowIndex: number | null = null
  resume(): Promise<void> {
    return Promise.resolve()
  }
  close(): Promise<void> {
    return Promise.resolve()
  }
  createGain(): RecGain {
    const node: RecGain = {
      kind: 'gain',
      gain: {
        value: 0,
        setValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }
    this.gains.push(node)
    return node
  }
  createOscillator(): RecOsc {
    const idx = this.oscillators.length
    const node: RecOsc = {
      kind: 'osc',
      type: 'sine',
      frequency: {
        value: 0,
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      start: vi.fn(() => {
        if (this.oscStartThrowIndex === idx) {
          throw new Error('oscillator start failed')
        }
      }),
      stop: vi.fn(),
    }
    this.oscillators.push(node)
    return node
  }
  createBufferSource(): RecSrc {
    const idx = this.bufferSources.length
    const node: RecSrc = {
      kind: 'src',
      buffer: null,
      connect: vi.fn(),
      start: vi.fn(() => {
        if (this.srcStartThrowIndex === idx) {
          throw new Error('buffer source start failed')
        }
      }),
    }
    this.bufferSources.push(node)
    return node
  }
  createBuffer(
    _channels: number,
    len: number,
    _rate: number
  ): { getChannelData: () => Float32Array } {
    const data = new Float32Array(len)
    const buf = { data, length: len }
    this.buffers.push(buf)
    return { getChannelData: () => data }
  }
  createBiquadFilter(): RecFilter {
    const node: RecFilter = {
      kind: 'filter',
      type: 'lowpass',
      frequency: { value: 0 },
      Q: { value: 0 },
      connect: vi.fn(),
    }
    this.filters.push(node)
    return node
  }
}

function asCtx(c: RecordingAudioContext): AudioContext {
  return c as unknown as AudioContext
}

describe('playGlassLand 再生層 (#106)', () => {
  it('観点7: ノードグラフ — osc 6 本 + buffer 1 本、マスターゲインは volume×gain で destination へ', () => {
    const ctx = new RecordingAudioContext()
    const params = glassLandParams(() => 0) // gain 0.85
    playGlassLand(asCtx(ctx), params, 0.7, () => 0.5)
    expect(ctx.oscillators).toHaveLength(6)
    expect(ctx.bufferSources).toHaveLength(1)
    const master = ctx.gains[0]
    expect(master.gain.value).toBeCloseTo(0.7 * 0.85, 12)
    expect(master.connect).toHaveBeenCalledTimes(1)
    expect(master.connect).toHaveBeenCalledWith(ctx.destination)
    // パーシャル周波数 = baseFreq × pitchFactor × ratio (主打撃 3 + 副打撃 3)、
    // 全て sine。ピッチ係数 (Issue #131) が実際に乗算されることを固定する。
    const ratios = [1, 2.76, 5.4]
    ctx.oscillators.forEach((osc, i) => {
      expect(osc.type).toBe('sine')
      const base = i < 3 ? params.baseFreq : params.echoBaseFreq
      expect(osc.frequency.value).toBeCloseTo(
        base * params.pitchFactor * ratios[i % 3],
        8
      )
    })
    // volume = 0 ではマスターゲイン 0。
    const ctx2 = new RecordingAudioContext()
    playGlassLand(asCtx(ctx2), params, 0, () => 0.5)
    expect(ctx2.gains[0].gain.value).toBe(0)
  })

  it('観点8: 副打撃の時刻・ゲイン倍率、stop 時刻とエンベロープ τ', () => {
    const ctx = new RecordingAudioContext()
    ctx.currentTime = 2
    const params = glassLandParams(() => 0.5)
    playGlassLand(asCtx(ctx), params, 1, () => 0.5)
    const t = 2
    // 主打撃は t、副打撃は t + echoDelaySec に始まる。
    for (let i = 0; i < 3; i++) {
      expect(ctx.oscillators[i].start).toHaveBeenCalledWith(t)
      expect(ctx.oscillators[i + 3].start).toHaveBeenCalledWith(
        t + params.echoDelaySec
      )
    }
    // ゲインノード順: [master, 主×3, click, 副×3]。ピークは
    // 主 = partial.gain × 0.5、副 = partial.gain × 0.5 × echoGainScale。
    params.partials.forEach((p, i) => {
      const mainGain = ctx.gains[1 + i]
      expect(mainGain.gain.setValueAtTime).toHaveBeenCalledWith(p.gain * 0.5, t)
      const echoGain = ctx.gains[5 + i]
      expect(echoGain.gain.setValueAtTime).toHaveBeenCalledWith(
        p.gain * 0.5 * params.echoGainScale,
        t + params.echoDelaySec
      )
      // stop = start + decaySec × 4、τ = decaySec / 3。
      expect(ctx.oscillators[i].stop).toHaveBeenCalledWith(t + p.decaySec * 4)
      expect(ctx.oscillators[i + 3].stop).toHaveBeenCalledWith(
        t + params.echoDelaySec + p.decaySec * 4
      )
      expect(mainGain.gain.setTargetAtTime).toHaveBeenCalledWith(
        0,
        t,
        p.decaySec / 3
      )
      expect(echoGain.gain.setTargetAtTime).toHaveBeenCalledWith(
        0,
        t + params.echoDelaySec,
        p.decaySec / 3
      )
    })
  })

  it('観点9: クリック — バッファ長は floor(sampleRate×duration)、HP 周波数、波形は rand×2−1', () => {
    const ctx = new RecordingAudioContext()
    const params = glassLandParams(() => 0)
    playGlassLand(asCtx(ctx), params, 1, () => 0.75)
    expect(ctx.buffers).toHaveLength(1)
    const buf = ctx.buffers[0]
    expect(buf.length).toBe(
      Math.floor(ctx.sampleRate * params.clickDurationSec)
    )
    // rand = 0.75 → 全サンプル 0.5 (= 0.75×2−1) で [-1, 1] 内。
    for (const v of buf.data) {
      expect(v).toBeCloseTo(0.5, 6)
      expect(v).toBeGreaterThanOrEqual(-1)
      expect(v).toBeLessThanOrEqual(1)
    }
    const hp = ctx.filters[0]
    expect(hp.type).toBe('highpass')
    expect(hp.frequency.value).toBeCloseTo(
      params.clickHighpassHz * params.pitchFactor,
      8
    )
    // クリックのゲインピークは clickGain。
    const clickGainNode = ctx.gains[4]
    expect(clickGainNode.gain.setValueAtTime).toHaveBeenCalledWith(
      params.clickGain,
      0
    )
  })

  it('観点9b: 範囲外の rand でもノイズサンプルは [-1, 1] を超えない (unit クランプ)', () => {
    const ctx = new RecordingAudioContext()
    const params = glassLandParams(() => 0)
    playGlassLand(asCtx(ctx), params, 1, () => 2)
    for (const v of ctx.buffers[0].data) {
      expect(v).toBeLessThanOrEqual(1)
      expect(v).toBeCloseTo(1, 6)
    }
    const ctx2 = new RecordingAudioContext()
    playGlassLand(asCtx(ctx2), params, 1, () => -1)
    for (const v of ctx2.buffers[0].data) {
      expect(v).toBeGreaterThanOrEqual(-1)
      expect(v).toBeCloseTo(-1, 6)
    }
  })

  it('観点9c: 生成途中の失敗では何も start() されない (部分スケジュール防止)', () => {
    const ctx = new RecordingAudioContext()
    ctx.createBufferSource = () => {
      throw new Error('buffer source unavailable')
    }
    const params = glassLandParams(() => 0)
    expect(() => playGlassLand(asCtx(ctx), params, 1, () => 0.5)).toThrow()
    // 主打撃の osc は生成済みでも、クリック生成の失敗時点で未開始。
    expect(ctx.oscillators.length).toBeGreaterThan(0)
    for (const osc of ctx.oscillators) {
      expect(osc.start).not.toHaveBeenCalled()
    }
    expect(ctx.bufferSources).toHaveLength(0)
  })

  it('観点9d: 後続ボイスの start() 失敗は SynthPartialPlaybackError になる (開始済みと区別できる)', () => {
    const ctx = new RecordingAudioContext()
    ctx.oscStartThrowIndex = 1 // 主打撃 2 本目で失敗させる
    const params = glassLandParams(() => 0)
    let caught: unknown = null
    try {
      playGlassLand(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    // 1 本目は既に鳴り始めている (だからフォールバック禁止)。
    expect(ctx.oscillators[0].start).toHaveBeenCalledTimes(1)
    expect(ctx.oscillators[1].start).toHaveBeenCalledTimes(1)
  })

  it('観点9e: 最初のボイスの start() 失敗は通常エラー (何も鳴っていないのでフォールバック可)', () => {
    const ctx = new RecordingAudioContext()
    ctx.oscStartThrowIndex = 0
    const params = glassLandParams(() => 0)
    let caught: unknown = null
    try {
      playGlassLand(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBeInstanceOf(SynthPartialPlaybackError)
  })

  it('観点11 (land): currentTime = 12.5 のとき全 start/stop が 12.5 オフセットされる', () => {
    const ctx = new RecordingAudioContext()
    ctx.currentTime = 12.5
    const params = glassLandParams(() => 0)
    playGlassLand(asCtx(ctx), params, 1, () => 0.5)
    for (const osc of ctx.oscillators) {
      const startAt = osc.start.mock.calls[0][0] as number
      const stopAt = osc.stop.mock.calls[0][0] as number
      expect(startAt).toBeGreaterThanOrEqual(12.5)
      expect(stopAt).toBeGreaterThan(startAt)
    }
    expect(ctx.oscillators[0].start).toHaveBeenCalledWith(12.5)
    expect(ctx.oscillators[3].start).toHaveBeenCalledWith(
      12.5 + params.echoDelaySec
    )
    expect(ctx.bufferSources[0].start).toHaveBeenCalledWith(12.5)
  })

  it('観点12: params は再生で変更されず、2 回の再生は互いに素なノード集合を作る', () => {
    const ctx = new RecordingAudioContext()
    const params = glassLandParams(lcg(5))
    const snapshot = JSON.parse(JSON.stringify(params)) as GlassLandParams
    playGlassLand(asCtx(ctx), params, 0.8, lcg(6))
    expect(params).toEqual(snapshot)
    const firstOscs = [...ctx.oscillators]
    const firstGains = [...ctx.gains]
    playGlassLand(asCtx(ctx), params, 0.8, lcg(7))
    expect(params).toEqual(snapshot)
    expect(ctx.oscillators).toHaveLength(12)
    for (const osc of ctx.oscillators.slice(6)) {
      expect(firstOscs).not.toContain(osc)
    }
    for (const g of ctx.gains.slice(firstGains.length)) {
      expect(firstGains).not.toContain(g)
    }
  })
})

describe('playGlassCrack 再生層 (#106)', () => {
  it('観点10: バースト 2 本 (t / t+followDelay)、帯域と Q、追随ゲイン、スナップの stop', () => {
    const ctx = new RecordingAudioContext()
    const params = glassCrackParams(() => 0.5)
    playGlassCrack(asCtx(ctx), params, 0.6, () => 0.5)
    expect(ctx.bufferSources).toHaveLength(2)
    expect(ctx.bufferSources[0].start).toHaveBeenCalledWith(0)
    expect(ctx.bufferSources[1].start).toHaveBeenCalledWith(
      params.followDelaySec
    )
    expect(ctx.filters).toHaveLength(2)
    for (const f of ctx.filters) {
      expect(f.type).toBe('bandpass')
      // ピッチ係数 (Issue #131) がバンドパスにも乗算される。
      expect(f.frequency.value).toBeCloseTo(
        params.filterFreq * params.pitchFactor,
        8
      )
      expect(f.Q.value).toBe(params.filterQ)
    }
    // ゲイン順: [master, 主バースト, 追随バースト, スナップ]。
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.6 * params.gain, 12)
    expect(ctx.gains[0].connect).toHaveBeenCalledWith(ctx.destination)
    expect(ctx.gains[1].gain.setValueAtTime).toHaveBeenCalledWith(0.9, 0)
    expect(ctx.gains[2].gain.setValueAtTime).toHaveBeenCalledWith(
      0.9 * params.followGainScale,
      params.followDelaySec
    )
    // スナップ: snapFreq × pitchFactor の正弦、stop = t + snapDecaySec × 4。
    expect(ctx.oscillators).toHaveLength(1)
    const snap = ctx.oscillators[0]
    expect(snap.type).toBe('sine')
    expect(snap.frequency.value).toBeCloseTo(
      params.snapFreq * params.pitchFactor,
      8
    )
    expect(snap.start).toHaveBeenCalledWith(0)
    expect(snap.stop).toHaveBeenCalledWith(params.snapDecaySec * 4)
    expect(ctx.gains[3].gain.setValueAtTime).toHaveBeenCalledWith(
      params.snapGain,
      0
    )
  })

  it('観点10b (crack): スナップ生成の失敗ではバーストも start() されない (部分スケジュール防止)', () => {
    const ctx = new RecordingAudioContext()
    ctx.createOscillator = () => {
      throw new Error('oscillator unavailable')
    }
    const params = glassCrackParams(() => 0)
    expect(() => playGlassCrack(asCtx(ctx), params, 1, () => 0.5)).toThrow()
    expect(ctx.bufferSources).toHaveLength(2)
    for (const src of ctx.bufferSources) {
      expect(src.start).not.toHaveBeenCalled()
    }
  })

  it('観点10c (crack): 追随バーストの start() 失敗は SynthPartialPlaybackError になる', () => {
    const ctx = new RecordingAudioContext()
    ctx.srcStartThrowIndex = 1 // 追随バーストで失敗させる
    const params = glassCrackParams(() => 0)
    let caught: unknown = null
    try {
      playGlassCrack(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    // 主バーストは既に鳴り始めている。
    expect(ctx.bufferSources[0].start).toHaveBeenCalledTimes(1)
    expect(ctx.bufferSources[1].start).toHaveBeenCalledTimes(1)
  })

  it('観点11 (crack): currentTime = 12.5 のとき全 start/stop が 12.5 オフセットされる', () => {
    const ctx = new RecordingAudioContext()
    ctx.currentTime = 12.5
    const params = glassCrackParams(() => 0)
    playGlassCrack(asCtx(ctx), params, 1, () => 0.5)
    expect(ctx.bufferSources[0].start).toHaveBeenCalledWith(12.5)
    expect(ctx.bufferSources[1].start).toHaveBeenCalledWith(
      12.5 + params.followDelaySec
    )
    expect(ctx.oscillators[0].start).toHaveBeenCalledWith(12.5)
    expect(ctx.oscillators[0].stop).toHaveBeenCalledWith(
      12.5 + params.snapDecaySec * 4
    )
  })

  it('観点12 (crack): params は変更されず、2 回の再生は互いに素なノード集合を作る', () => {
    const ctx = new RecordingAudioContext()
    const params = glassCrackParams(lcg(8))
    const snapshot = JSON.parse(JSON.stringify(params)) as GlassCrackParams
    playGlassCrack(asCtx(ctx), params, 1, lcg(9))
    expect(params).toEqual(snapshot)
    const firstSrcs = [...ctx.bufferSources]
    playGlassCrack(asCtx(ctx), params, 1, lcg(10))
    expect(params).toEqual(snapshot)
    expect(ctx.bufferSources).toHaveLength(4)
    for (const s of ctx.bufferSources.slice(2)) {
      expect(firstSrcs).not.toContain(s)
    }
  })
})

/**
 * バリエーション機構 (Issue #131): バリアント選択 + ピッチ係数。
 * 全サウンド共通の `pickVariation` と、各 params が variantIndex /
 * pitchFactor を帯域内で返すことを検証する。
 */
describe('pickVariation / バリエーション機構 (#131)', () => {
  it('rand = 0 でバリアント 0 とピッチ下限 (1 − PITCH_JITTER) になる', () => {
    const v = pickVariation(() => 0, 3)
    expect(v.variantIndex).toBe(0)
    expect(v.pitchFactor).toBeCloseTo(1 - PITCH_JITTER, 12)
  })

  it('rand ≈ 1 で最終バリアントとピッチ上限近傍 (ただし上限未満) になる', () => {
    const v = pickVariation(() => 0.999999, 3)
    expect(v.variantIndex).toBe(2)
    expect(v.pitchFactor).toBeCloseTo(1 + PITCH_JITTER, 4)
    expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
  })

  it('LCG スイープで全バリアントが出現し、ピッチ係数は常に対称帯域内にある', () => {
    // 1 本のストリームを連続消費する (シードを振った LCG の初回値は
    // 近接して偏るため、バリアント出現の検証には向かない)。
    const stream = lcg(12345)
    const seen = new Set<number>()
    for (let i = 0; i < 100; i++) {
      const v = pickVariation(stream, 3)
      expect(v.variantIndex).toBeGreaterThanOrEqual(0)
      expect(v.variantIndex).toBeLessThan(3)
      expect(v.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
      expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
      seen.add(v.variantIndex)
    }
    expect(seen).toEqual(new Set([0, 1, 2]))
  })

  it('異常な rand / variantCount でも安全側に丸まる', () => {
    for (const { rand } of BAD_RANDS) {
      const v = pickVariation(rand, 3)
      expect(Number.isFinite(v.pitchFactor)).toBe(true)
      expect(v.variantIndex).toBeGreaterThanOrEqual(0)
      expect(v.variantIndex).toBeLessThan(3)
    }
    expect(pickVariation(() => 0.5, 0).variantIndex).toBe(0)
    expect(pickVariation(() => 0.5, NaN).variantIndex).toBe(0)
  })

  it('全 params 関数が variantIndex (0〜2) と帯域内の pitchFactor を返す', () => {
    for (let seed = 1; seed <= 100; seed++) {
      for (const p of [
        glassLandParams(lcg(seed)),
        glassCrackParams(lcg(seed)),
        splashParams(lcg(seed)),
      ]) {
        expect(p.variantIndex).toBeGreaterThanOrEqual(0)
        expect(p.variantIndex).toBeLessThanOrEqual(2)
        expect(p.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
        expect(p.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
      }
    }
    // バリアントは実際に全種が出現する (固定されていない)。
    // 1 本のストリームを連続消費して集める (理由は pickVariation の
    // スイープテストと同じ)。
    const collect = (
      fn: (rand: RandFn) => { variantIndex: number }
    ): Set<number> => {
      const stream = lcg(777)
      const seen = new Set<number>()
      for (let i = 0; i < 100; i++) seen.add(fn(stream).variantIndex)
      return seen
    }
    expect(collect(glassLandParams)).toEqual(new Set([0, 1, 2]))
    expect(collect(glassCrackParams)).toEqual(new Set([0, 1, 2]))
    expect(collect(splashParams)).toEqual(new Set([0, 1, 2]))
  })
})

describe('splashParams (着水: ぽちゃん, #131)', () => {
  it('rand = 0 でバリアント 0 の下限値になる', () => {
    const p = splashParams(() => 0)
    expect(p.variantIndex).toBe(0)
    expect(p.pitchFactor).toBeCloseTo(1 - PITCH_JITTER, 12)
    expect(p.startFreq).toBe(560)
    expect(p.endFreq).toBe(210)
    expect(p.durationSec).toBeCloseTo(0.2)
    expect(p.noiseDurationSec).toBeCloseTo(0.12)
    expect(p.gain).toBeCloseTo(0.85)
  })

  it('同じ rand 列では決定的に同じパラメータになる', () => {
    expect(splashParams(lcg(21))).toEqual(splashParams(lcg(21)))
  })

  it('常に下降スイープで、全長は 0.15〜0.35 s の範囲内にある', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const p = splashParams(lcg(seed))
      expect(p.endFreq).toBeLessThan(p.startFreq)
      expect(p.startFreq).toBeGreaterThanOrEqual(430)
      expect(p.startFreq).toBeLessThan(840)
      expect(p.durationSec).toBeGreaterThanOrEqual(0.15)
      expect(p.durationSec).toBeLessThan(0.35)
      expect(p.noiseDurationSec).toBeCloseTo(p.durationSec * 0.6, 12)
      expect(p.noiseGain).toBeGreaterThan(0)
      expect(p.blipGain).toBeGreaterThan(0)
      expect(p.gain).toBeGreaterThanOrEqual(0.85)
      expect(p.gain).toBeLessThanOrEqual(1)
    }
  })

  it('悪性 rand でも全フィールドが有限で帯域内', () => {
    for (const { rand } of BAD_RANDS) {
      const p = splashParams(rand)
      for (const v of [
        p.startFreq,
        p.endFreq,
        p.durationSec,
        p.noiseDurationSec,
        p.noiseLowpassHz,
        p.noiseGain,
        p.blipGain,
        p.gain,
        p.pitchFactor,
      ]) {
        expect(Number.isFinite(v)).toBe(true)
      }
      expect(p.endFreq).toBeLessThan(p.startFreq)
    }
  })
})

describe('playSplash 再生層 (#131)', () => {
  it('ノードグラフ — osc 1 本 + ノイズ 1 本、マスターゲインは volume×gain で destination へ', () => {
    const ctx = new RecordingAudioContext()
    const params = splashParams(() => 0) // gain 0.85
    playSplash(asCtx(ctx), params, 0.7, () => 0.5)
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.bufferSources).toHaveLength(1)
    const master = ctx.gains[0]
    expect(master.gain.value).toBeCloseTo(0.7 * 0.85, 12)
    expect(master.connect).toHaveBeenCalledWith(ctx.destination)
    // ブリップは startFreq×pitch → endFreq×pitch へ下降スイープする。
    const osc = ctx.oscillators[0]
    expect(osc.type).toBe('sine')
    expect(osc.frequency.setValueAtTime).toHaveBeenCalledWith(
      params.startFreq * params.pitchFactor,
      0
    )
    expect(osc.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      params.endFreq * params.pitchFactor,
      params.durationSec
    )
    expect(osc.start).toHaveBeenCalledWith(0)
    expect(osc.stop).toHaveBeenCalledWith(params.durationSec * 2)
    // ノイズはローパス (lowpassHz × pitch) を通る。
    expect(ctx.filters).toHaveLength(1)
    expect(ctx.filters[0].type).toBe('lowpass')
    expect(ctx.filters[0].frequency.value).toBeCloseTo(
      params.noiseLowpassHz * params.pitchFactor,
      8
    )
    expect(ctx.bufferSources[0].start).toHaveBeenCalledWith(0)
    // ゲイン順: [master, ブリップ, ノイズ]。ピークは params 通り。
    expect(ctx.gains[1].gain.setValueAtTime).toHaveBeenCalledWith(
      params.blipGain,
      0
    )
    expect(ctx.gains[2].gain.setValueAtTime).toHaveBeenCalledWith(
      params.noiseGain,
      0
    )
  })

  it('生成途中の失敗では何も start() されない (部分スケジュール防止)', () => {
    const ctx = new RecordingAudioContext()
    ctx.createBufferSource = () => {
      throw new Error('buffer source unavailable')
    }
    const params = splashParams(() => 0)
    expect(() => playSplash(asCtx(ctx), params, 1, () => 0.5)).toThrow()
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.oscillators[0].start).not.toHaveBeenCalled()
  })

  it('ノイズ側の start() 失敗は SynthPartialPlaybackError になる (ブリップ開始済み)', () => {
    const ctx = new RecordingAudioContext()
    ctx.srcStartThrowIndex = 0
    const params = splashParams(() => 0)
    let caught: unknown = null
    try {
      playSplash(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect(ctx.oscillators[0].start).toHaveBeenCalledTimes(1)
  })

  it('params は再生で変更されない', () => {
    const ctx = new RecordingAudioContext()
    const params = splashParams(lcg(31))
    const snapshot = JSON.parse(JSON.stringify(params)) as SplashParams
    playSplash(asCtx(ctx), params, 0.8, lcg(32))
    expect(params).toEqual(snapshot)
  })
})

/**
 * バリエーション機構の追加観点 (Issue #131 テスト設計):
 * バリアント閾値の境界、抽選順序、分布、縮退した variantCount、
 * ピッチ係数の正確な写像と悪性 rand の縮退を固定する。
 */
describe('pickVariation 追加観点 (#131)', () => {
  it('観点3: バリアント閾値の境界は floor 意味論 (1/3, 2/3 ちょうどで次へ進む)', () => {
    const EPS = 1e-9
    const cases: { draw: number; index: number }[] = [
      { draw: 0, index: 0 },
      { draw: 1 / 3 - EPS, index: 0 },
      { draw: 1 / 3, index: 1 },
      { draw: 2 / 3 - EPS, index: 1 },
      { draw: 2 / 3, index: 2 },
      { draw: 1 - EPS, index: 2 },
    ]
    for (const { draw, index } of cases) {
      expect(pickVariation(scriptedRand([draw, 0.5]), 3).variantIndex).toBe(
        index
      )
    }
  })

  it('観点4: 抽選順序は 1 回目 = バリアント、2 回目 = ピッチ (入れ替えると落ちる)', () => {
    const fns = [glassLandParams, glassCrackParams, splashParams]
    for (const fn of fns) {
      // 1 回目が大きく 2 回目が 0: 最終バリアント + ピッチ下限。
      // 抽選が入れ替わっていたら variantIndex は 0 になる。
      const hiFirst = fn(scriptedRand([0.99, 0, 0.5]))
      expect(hiFirst.variantIndex).toBe(2)
      expect(hiFirst.pitchFactor).toBeCloseTo(1 - PITCH_JITTER, 12)
      // 鏡像: 1 回目が 0 で 2 回目が大きい: バリアント 0 + ピッチ帯域の上端寄り。
      const loFirst = fn(scriptedRand([0, 0.99, 0.5]))
      expect(loFirst.variantIndex).toBe(0)
      expect(loFirst.pitchFactor).toBeCloseTo(
        1 + (0.99 * 2 - 1) * PITCH_JITTER,
        12
      )
      expect(loFirst.pitchFactor).toBeGreaterThan(1 + PITCH_JITTER / 2)
    }
  })

  it('観点8: 分布の健全性 — 3000 回で各バリアントが 25%〜42%、ピッチは両半分に広がる', () => {
    const N = 3000
    const stream = lcg(12345)
    const counts = [0, 0, 0]
    const pitches = new Set<number>()
    let below = 0
    let aboveOrEqual = 0
    for (let i = 0; i < N; i++) {
      const v = pickVariation(stream, 3)
      counts[v.variantIndex]++
      pitches.add(v.pitchFactor)
      if (v.pitchFactor < 1) below++
      else aboveOrEqual++
    }
    for (const c of counts) {
      expect(c).toBeGreaterThanOrEqual(N * 0.25)
      expect(c).toBeLessThanOrEqual(N * 0.42)
    }
    // ピッチ係数は連続値として十分に多様で、帯域の両半分に分布する。
    expect(pitches.size).toBeGreaterThan(500)
    expect(below).toBeGreaterThan(500)
    expect(aboveOrEqual).toBeGreaterThan(500)

    // 各 params 関数でも同じ分布になる (1 本のストリームを連続消費)。
    for (const fn of [glassLandParams, glassCrackParams, splashParams]) {
      const s = lcg(12345)
      const fnCounts = [0, 0, 0]
      for (let i = 0; i < N; i++) fnCounts[fn(s).variantIndex]++
      for (const c of fnCounts) {
        expect(c).toBeGreaterThanOrEqual(N * 0.25)
        expect(c).toBeLessThanOrEqual(N * 0.42)
      }
    }
  })

  it('観点9: 縮退した variantCount (1 / 負値 / 小数 / 2 / 4) でも安全で、ピッチは帯域内', () => {
    // variantCount = 1: 常に index 0 だが、ピッチは抽選で変わる。
    expect(pickVariation(scriptedRand([0.99, 0]), 1).variantIndex).toBe(0)
    expect(pickVariation(scriptedRand([0.99, 0.99]), 1).variantIndex).toBe(0)
    const pLow = pickVariation(scriptedRand([0.5, 0]), 1).pitchFactor
    const pHigh = pickVariation(scriptedRand([0.5, 0.99]), 1).pitchFactor
    expect(pLow).toBeCloseTo(1 - PITCH_JITTER, 12)
    expect(pHigh).toBeGreaterThan(pLow)
    // 負値 (-5) は 1 として扱われる。
    expect(pickVariation(scriptedRand([0.99, 0.5]), -5).variantIndex).toBe(0)
    // 小数 (2.9) は 2 として扱われ、index 2 には決してならない。
    const fracStream = lcg(4242)
    const fracSeen = new Set<number>()
    for (let i = 0; i < 200; i++) {
      fracSeen.add(pickVariation(fracStream, 2.9).variantIndex)
    }
    expect(fracSeen).toEqual(new Set([0, 1]))
    // variantCount = 2 / 4 では全 index に到達できる。
    expect(pickVariation(scriptedRand([0.49, 0.5]), 2).variantIndex).toBe(0)
    expect(pickVariation(scriptedRand([0.5, 0.5]), 2).variantIndex).toBe(1)
    const fourSeen = new Set(
      [0, 0.25, 0.5, 0.75, 0.99].map(
        d => pickVariation(scriptedRand([d, 0.5]), 4).variantIndex
      )
    )
    expect(fourSeen).toEqual(new Set([0, 1, 2, 3]))
    // どの縮退ケースでもピッチ係数は帯域内にある。
    for (const count of [1, -5, 2.9, 2, 4]) {
      for (const { rand } of BAD_RANDS) {
        const v = pickVariation(rand, count)
        expect(v.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
        expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
      }
      const v = pickVariation(scriptedRand([0.99, 0.99]), count)
      expect(v.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
      expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
    }
  })

  it('観点9b: variantCount = Infinity でも variantIndex は 0 に収まり、ピッチは帯域内', () => {
    // 非有限の本数は 1 個扱いに縮退する (有限ガード)。どの抽選でも
    // variantIndex は有限な範囲 (0) に収まる。
    for (const draws of [
      [0, 0],
      [0.99, 0.99],
      [0.5, 0.5],
    ]) {
      const v = pickVariation(scriptedRand(draws), Infinity)
      expect(Number.isFinite(v.variantIndex)).toBe(true)
      expect(v.variantIndex).toBe(0)
      expect(v.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
      expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
    }
    // 悪性 rand と組み合わせても帯域を出ない。
    for (const { rand } of BAD_RANDS) {
      const v = pickVariation(rand, Infinity)
      expect(v.variantIndex).toBe(0)
      expect(v.pitchFactor).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
      expect(v.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
    }
  })

  it('観点11 (残り): splashParams は 1 本のストリームの連続呼出で毎回変わる', () => {
    const stream = lcg(2024)
    const seq = [
      splashParams(stream),
      splashParams(stream),
      splashParams(stream),
    ]
    for (let i = 1; i < seq.length; i++) {
      const changed =
        seq[i].startFreq !== seq[i - 1].startFreq ||
        seq[i].pitchFactor !== seq[i - 1].pitchFactor
      expect(changed).toBe(true)
    }
  })

  it('観点12: PITCH_JITTER は 0.04 ちょうど', () => {
    expect(PITCH_JITTER).toBe(0.04)
  })

  it('観点14: ピッチ写像の内点は正確 (2 回目の抽選 0.25 / 0.5 / 0.75)', () => {
    const cases: { draw: number; pitch: number }[] = [
      { draw: 0.25, pitch: 1 - PITCH_JITTER / 2 },
      { draw: 0.5, pitch: 1 },
      { draw: 0.75, pitch: 1 + PITCH_JITTER / 2 },
    ]
    for (const { draw, pitch } of cases) {
      const v = pickVariation(scriptedRand([0, draw]), 3)
      expect(v.pitchFactor).toBeCloseTo(pitch, 12)
    }
  })

  it('観点16 (残り): rand = 1 / 0.999999 でも上限に届かず、非有限 rand は rand = 0 の挙動に縮退する', () => {
    for (const rand of [() => 1, () => 0.999999]) {
      const land = glassLandParams(rand)
      expect(land.baseFreq).toBeLessThan(3300)
      expect(land.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
      const splash = splashParams(rand)
      expect(splash.startFreq).toBeLessThan(840)
      expect(splash.durationSec).toBeLessThan(0.35)
      expect(splash.pitchFactor).toBeLessThan(1 + PITCH_JITTER)
    }
    // NaN / ±Infinity は unit() で 0 に潰れる: バリアント 0 + ピッチ下限。
    for (const rand of [() => NaN, () => Infinity, () => -Infinity]) {
      const v = pickVariation(rand, 3)
      expect(v.variantIndex).toBe(0)
      expect(v.pitchFactor).toBeCloseTo(1 - PITCH_JITTER, 12)
    }
  })
})

/**
 * バリアント別プリセットの追加観点 (Issue #131 テスト設計)。
 * スクリプト列 rand でバリアントを強制し、残りの抽選を両端に寄せて、
 * バリアントごとの帯域と離散フィールドを固定する。
 */
describe('バリアント別プリセット (#131)', () => {
  const VARIANT_DRAWS = [0, 0.5, 0.99] // → variantIndex 0 / 1 / 2
  const HI = 0.999999

  it('観点5: land のバリアント別プリセット (基本周波数帯・パーシャルゲイン・減衰スケール帯)', () => {
    const bases = [0.16, 0.1, 0.055]
    const table = [
      { freq: [2400, 2700], gains: [1, 0.55, 0.28], decay: [0.9, 1.05] },
      { freq: [2700, 3000], gains: [1, 0.65, 0.35], decay: [0.85, 1.0] },
      { freq: [3000, 3300], gains: [1, 0.45, 0.2], decay: [1.0, 1.15] },
    ]
    table.forEach((row, variant) => {
      const draw = VARIANT_DRAWS[variant]
      // 残りの抽選を全て 0: 各 lerp は下限ちょうどになる。
      const lo = glassLandParams(scriptedRand([draw, 0.5, 0]))
      expect(lo.variantIndex).toBe(variant)
      expect(lo.baseFreq).toBe(row.freq[0])
      expect(lo.partials.map(x => x.gain)).toEqual(row.gains)
      lo.partials.forEach((partial, i) => {
        expect(partial.decaySec / bases[i]).toBeCloseTo(row.decay[0], 12)
      })
      // 残りの抽選を全て 1−ε: 上限未満で上限近傍になる。
      const hi = glassLandParams(scriptedRand([draw, 0.5, HI]))
      expect(hi.variantIndex).toBe(variant)
      expect(hi.baseFreq).toBeGreaterThan(row.freq[0])
      expect(hi.baseFreq).toBeLessThan(row.freq[1])
      expect(hi.baseFreq).toBeCloseTo(row.freq[1], 0)
      expect(hi.partials.map(x => x.gain)).toEqual(row.gains)
      hi.partials.forEach((partial, i) => {
        const scale = partial.decaySec / bases[i]
        expect(scale).toBeGreaterThan(row.decay[0])
        expect(scale).toBeLessThan(row.decay[1])
        expect(scale).toBeCloseTo(row.decay[1], 3)
      })
    })
  })

  it('観点6: crack のバリアント別プリセット (長さ・バンドパス・スナップの帯)', () => {
    const table = [
      { duration: [0.05, 0.065], filter: [2500, 3200], snap: [1600, 1800] },
      { duration: [0.055, 0.075], filter: [3200, 3900], snap: [1800, 2000] },
      { duration: [0.06, 0.08], filter: [3900, 4500], snap: [2000, 2200] },
    ]
    table.forEach((row, variant) => {
      const draw = VARIANT_DRAWS[variant]
      const lo = glassCrackParams(scriptedRand([draw, 0.5, 0]))
      expect(lo.variantIndex).toBe(variant)
      expect(lo.durationSec).toBeCloseTo(row.duration[0], 12)
      expect(lo.filterFreq).toBe(row.filter[0])
      expect(lo.snapFreq).toBe(row.snap[0])
      const hi = glassCrackParams(scriptedRand([draw, 0.5, HI]))
      expect(hi.variantIndex).toBe(variant)
      for (const [value, min, max] of [
        [hi.durationSec, row.duration[0], row.duration[1]],
        [hi.filterFreq, row.filter[0], row.filter[1]],
        [hi.snapFreq, row.snap[0], row.snap[1]],
      ] as const) {
        expect(value).toBeGreaterThan(min)
        expect(value).toBeLessThan(max)
        expect(value).toBeCloseTo(max, 0)
      }
    })
  })

  it('観点7: splash のバリアント別プリセット (スイープ帯・長さ帯・離散フィールド)', () => {
    const table = [
      {
        start: [560, 680],
        end: [210, 270],
        duration: [0.2, 0.26],
        lowpass: 900,
        noiseGain: 0.25,
        blipGain: 0.5,
      },
      {
        start: [700, 840],
        end: [280, 360],
        duration: [0.15, 0.2],
        lowpass: 1200,
        noiseGain: 0.18,
        blipGain: 0.45,
      },
      {
        start: [430, 520],
        end: [150, 200],
        duration: [0.26, 0.35],
        lowpass: 700,
        noiseGain: 0.32,
        blipGain: 0.55,
      },
    ]
    table.forEach((row, variant) => {
      const draw = VARIANT_DRAWS[variant]
      const lo = splashParams(scriptedRand([draw, 0.5, 0]))
      expect(lo.variantIndex).toBe(variant)
      expect(lo.startFreq).toBe(row.start[0])
      expect(lo.endFreq).toBe(row.end[0])
      expect(lo.durationSec).toBeCloseTo(row.duration[0], 12)
      // 離散フィールドは抽選によらずバリアントの定数ちょうど。
      expect(lo.noiseLowpassHz).toBe(row.lowpass)
      expect(lo.noiseGain).toBe(row.noiseGain)
      expect(lo.blipGain).toBe(row.blipGain)
      const hi = splashParams(scriptedRand([draw, 0.5, HI]))
      expect(hi.variantIndex).toBe(variant)
      for (const [value, min, max] of [
        [hi.startFreq, row.start[0], row.start[1]],
        [hi.endFreq, row.end[0], row.end[1]],
        [hi.durationSec, row.duration[0], row.duration[1]],
      ] as const) {
        expect(value).toBeGreaterThan(min)
        expect(value).toBeLessThan(max)
        expect(value).toBeCloseTo(max, 0)
      }
      expect(hi.noiseLowpassHz).toBe(row.lowpass)
      expect(hi.noiseGain).toBe(row.noiseGain)
      expect(hi.blipGain).toBe(row.blipGain)
    })
  })
})

/**
 * splashParams の帯域ヘルパー (Issue #131 テスト設計観点40)。
 * land / crack の expectLandInBand / expectCrackInBand と対になる形で、
 * 着水音の全帯域と離散フィールドの取りうる値を固定する。
 */
function expectSplashInBand(p: SplashParams): void {
  for (const v of [
    p.startFreq,
    p.endFreq,
    p.durationSec,
    p.noiseDurationSec,
    p.noiseLowpassHz,
    p.noiseGain,
    p.blipGain,
    p.gain,
    p.pitchFactor,
  ]) {
    expect(Number.isFinite(v)).toBe(true)
  }
  expect(p.endFreq).toBeGreaterThanOrEqual(150)
  expect(p.endFreq).toBeLessThan(360)
  expect(p.endFreq).toBeLessThan(p.startFreq)
  expect([700, 900, 1200]).toContain(p.noiseLowpassHz)
  expect([0.18, 0.25, 0.32]).toContain(p.noiseGain)
  expect([0.45, 0.5, 0.55]).toContain(p.blipGain)
  // rand = 1 でも全長 0.35s に厳密に届かない。
  expect(p.durationSec).toBeLessThan(0.35)
}

describe('splashParams 帯域ヘルパー (#131)', () => {
  it('観点40: LCG シード 1〜100 と全 BAD_RANDS で splash が帯域内にある', () => {
    for (let seed = 1; seed <= 100; seed++) {
      expectSplashInBand(splashParams(lcg(seed)))
    }
    for (const { rand } of BAD_RANDS) {
      expectSplashInBand(splashParams(rand))
    }
  })
})

/**
 * ピッチ分離の差分配信 (Issue #131 テスト設計観点20 / 21)。
 * 手組み params を pitchFactor だけ変えて 2 回再生し、周波数を持つ
 * ノード値だけが正確に 1.04 / 0.96 倍され、それ以外 (時刻・ゲイン・
 * Q・長さ) が完全一致することを固定する。
 */
describe('ピッチ分離の差分配信 (#131)', () => {
  const P_LO = 0.96
  const P_HI = 1.04
  const RATIO = P_HI / P_LO

  function expectSameNonFrequency(
    a: RecordingAudioContext,
    b: RecordingAudioContext
  ): void {
    expect(b.oscillators).toHaveLength(a.oscillators.length)
    a.oscillators.forEach((osc, i) => {
      expect(b.oscillators[i].start.mock.calls).toEqual(osc.start.mock.calls)
      expect(b.oscillators[i].stop.mock.calls).toEqual(osc.stop.mock.calls)
    })
    expect(b.bufferSources).toHaveLength(a.bufferSources.length)
    a.bufferSources.forEach((src, i) => {
      expect(b.bufferSources[i].start.mock.calls).toEqual(src.start.mock.calls)
    })
    expect(b.buffers.map(x => x.length)).toEqual(a.buffers.map(x => x.length))
    expect(b.gains).toHaveLength(a.gains.length)
    a.gains.forEach((g, i) => {
      expect(b.gains[i].gain.value).toBe(g.gain.value)
      expect(b.gains[i].gain.setValueAtTime.mock.calls).toEqual(
        g.gain.setValueAtTime.mock.calls
      )
      expect(b.gains[i].gain.setTargetAtTime.mock.calls).toEqual(
        g.gain.setTargetAtTime.mock.calls
      )
    })
  }

  it('観点20 (land): pitchFactor だけ変えると全周波数が 1.04/0.96 倍、それ以外は一致', () => {
    const base: GlassLandParams = {
      variantIndex: 0,
      pitchFactor: P_LO,
      baseFreq: 2500,
      partials: [
        { ratio: 1, gain: 1, decaySec: 0.16 },
        { ratio: 2.76, gain: 0.55, decaySec: 0.1 },
        { ratio: 5.4, gain: 0.28, decaySec: 0.055 },
      ],
      clickDurationSec: 0.012,
      clickGain: 0.4,
      clickHighpassHz: 4000,
      echoDelaySec: 0.05,
      echoBaseFreq: 2800,
      echoGainScale: 0.4,
      gain: 0.9,
    }
    const ctxLo = new RecordingAudioContext()
    playGlassLand(asCtx(ctxLo), base, 0.7, () => 0.5)
    const ctxHi = new RecordingAudioContext()
    playGlassLand(asCtx(ctxHi), { ...base, pitchFactor: P_HI }, 0.7, () => 0.5)
    ctxLo.oscillators.forEach((osc, i) => {
      expect(ctxHi.oscillators[i].frequency.value).toBeCloseTo(
        osc.frequency.value * RATIO,
        6
      )
    })
    // クリックのハイパス周波数もピッチでスケールする。
    expect(ctxHi.filters[0].frequency.value).toBeCloseTo(
      ctxLo.filters[0].frequency.value * RATIO,
      6
    )
    expectSameNonFrequency(ctxLo, ctxHi)
  })

  it('観点20 (crack): バンドパスとスナップだけがスケールし、Q・時刻・ゲインは一致', () => {
    const base: GlassCrackParams = {
      variantIndex: 1,
      pitchFactor: P_LO,
      durationSec: 0.06,
      filterFreq: 3000,
      filterQ: 0.9,
      followDelaySec: 0.03,
      followDurationSec: 0.03,
      followGainScale: 0.4,
      snapFreq: 1800,
      snapDecaySec: 0.03,
      snapGain: 0.25,
      gain: 0.95,
    }
    const ctxLo = new RecordingAudioContext()
    playGlassCrack(asCtx(ctxLo), base, 0.6, () => 0.5)
    const ctxHi = new RecordingAudioContext()
    playGlassCrack(asCtx(ctxHi), { ...base, pitchFactor: P_HI }, 0.6, () => 0.5)
    ctxLo.filters.forEach((f, i) => {
      expect(ctxHi.filters[i].frequency.value).toBeCloseTo(
        f.frequency.value * RATIO,
        6
      )
      // Q は周波数ではないので変わらない。
      expect(ctxHi.filters[i].Q.value).toBe(f.Q.value)
    })
    expect(ctxHi.oscillators[0].frequency.value).toBeCloseTo(
      ctxLo.oscillators[0].frequency.value * RATIO,
      6
    )
    expectSameNonFrequency(ctxLo, ctxHi)
  })

  it('観点20 (splash): スイープ両端とローパスだけがスケールし、ランプ終了時刻・ゲインは一致', () => {
    const base: SplashParams = {
      variantIndex: 0,
      pitchFactor: P_LO,
      startFreq: 600,
      endFreq: 240,
      durationSec: 0.22,
      noiseDurationSec: 0.132,
      noiseLowpassHz: 900,
      noiseGain: 0.25,
      blipGain: 0.5,
      gain: 0.9,
    }
    const ctxLo = new RecordingAudioContext()
    playSplash(asCtx(ctxLo), base, 0.7, () => 0.5)
    const ctxHi = new RecordingAudioContext()
    playSplash(asCtx(ctxHi), { ...base, pitchFactor: P_HI }, 0.7, () => 0.5)
    const oscLo = ctxLo.oscillators[0]
    const oscHi = ctxHi.oscillators[0]
    const startLo = oscLo.frequency.setValueAtTime.mock.calls[0] as [
      number,
      number,
    ]
    const startHi = oscHi.frequency.setValueAtTime.mock.calls[0] as [
      number,
      number,
    ]
    expect(startHi[0]).toBeCloseTo(startLo[0] * RATIO, 6)
    expect(startHi[1]).toBe(startLo[1]) // 開始時刻は不変。
    const rampLo = oscLo.frequency.exponentialRampToValueAtTime.mock
      .calls[0] as [number, number]
    const rampHi = oscHi.frequency.exponentialRampToValueAtTime.mock
      .calls[0] as [number, number]
    expect(rampHi[0]).toBeCloseTo(rampLo[0] * RATIO, 6)
    expect(rampHi[1]).toBe(rampLo[1]) // ランプ終了時刻は不変。
    expect(ctxHi.filters[0].frequency.value).toBeCloseTo(
      ctxLo.filters[0].frequency.value * RATIO,
      6
    )
    expectSameNonFrequency(ctxLo, ctxHi)
  })

  it('観点21: splash の終了周波数は pitch を掛けても 1 未満にならない (exponentialRamp の下限クランプ)', () => {
    const params: SplashParams = {
      variantIndex: 2,
      pitchFactor: P_LO,
      startFreq: 430,
      endFreq: 0.5,
      durationSec: 0.3,
      noiseDurationSec: 0.18,
      noiseLowpassHz: 700,
      noiseGain: 0.32,
      blipGain: 0.55,
      gain: 0.9,
    }
    const ctx = new RecordingAudioContext()
    playSplash(asCtx(ctx), params, 1, () => 0.5)
    // endFreq × pitch = 0.48 だが、ランプ目標は Math.max(1, ...) = 1 になる。
    expect(
      ctx.oscillators[0].frequency.exponentialRampToValueAtTime
    ).toHaveBeenCalledWith(1, params.durationSec)
    const target = (
      ctx.oscillators[0].frequency.exponentialRampToValueAtTime.mock
        .calls[0] as [number, number]
    )[0]
    expect(target).toBeGreaterThan(0)
  })
})

/**
 * 部分再生の境界とエラーペイロード (Issue #131 テスト設計観点45 / 46)。
 * 「最初のノードの start() 失敗 = 通常エラー (フォールバック可)」と
 * 「開始後の失敗 = SynthPartialPlaybackError」の境界を、残りの
 * ノード位置についても固定し、cause が元のエラーオブジェクト
 * そのものであることを確認する。
 */
describe('部分再生境界とエラーペイロード (#131)', () => {
  it('観点45 (splash): ブリップ (最初のノード) の start() 失敗は通常エラー', () => {
    const ctx = new RecordingAudioContext()
    ctx.oscStartThrowIndex = 0
    const params = splashParams(() => 0)
    let caught: unknown = null
    try {
      playSplash(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBeInstanceOf(SynthPartialPlaybackError)
    // ノイズ側は開始されていない。
    expect(ctx.bufferSources[0].start).not.toHaveBeenCalled()
  })

  it('観点45 (crack): 両バースト開始後のスナップ start() 失敗は SynthPartialPlaybackError', () => {
    const ctx = new RecordingAudioContext()
    ctx.oscStartThrowIndex = 0 // スナップは crack で唯一の osc。
    const params = glassCrackParams(() => 0)
    let caught: unknown = null
    try {
      playGlassCrack(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect(ctx.bufferSources[0].start).toHaveBeenCalledTimes(1)
    expect(ctx.bufferSources[1].start).toHaveBeenCalledTimes(1)
  })

  it('観点45 (land): 主打撃開始後のクリック start() 失敗は SynthPartialPlaybackError', () => {
    const ctx = new RecordingAudioContext()
    ctx.srcStartThrowIndex = 0 // クリックは land で唯一の buffer source。
    const params = glassLandParams(() => 0)
    let caught: unknown = null
    try {
      playGlassLand(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    // 主打撃 3 本は開始済み。
    for (let i = 0; i < 3; i++) {
      expect(ctx.oscillators[i].start).toHaveBeenCalledTimes(1)
    }
  })

  it('観点45 (crack): 最初のバーストの start() 失敗は通常エラー', () => {
    const ctx = new RecordingAudioContext()
    ctx.srcStartThrowIndex = 0
    const params = glassCrackParams(() => 0)
    let caught: unknown = null
    try {
      playGlassCrack(asCtx(ctx), params, 1, () => 0.5)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(Error)
    expect(caught).not.toBeInstanceOf(SynthPartialPlaybackError)
    expect(ctx.bufferSources[1].start).not.toHaveBeenCalled()
    expect(ctx.oscillators[0].start).not.toHaveBeenCalled()
  })

  it('観点46: SynthPartialPlaybackError は name と元のエラーオブジェクト (cause) を保持する', () => {
    // land: 2 本目の osc の start で既知のエラーオブジェクトを投げる。
    const landBoom = new Error('land boom')
    const landCtx = new RecordingAudioContext()
    const origLandOsc = landCtx.createOscillator.bind(landCtx)
    let landOscCount = 0
    landCtx.createOscillator = () => {
      const node = origLandOsc()
      landOscCount++
      if (landOscCount === 2) {
        node.start = vi.fn(() => {
          throw landBoom
        })
      }
      return node
    }
    let caught: unknown = null
    try {
      playGlassLand(
        asCtx(landCtx),
        glassLandParams(() => 0),
        1,
        () => 0.5
      )
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect((caught as Error).name).toBe('SynthPartialPlaybackError')
    expect((caught as SynthPartialPlaybackError).cause).toBe(landBoom)

    // crack: スナップの start で投げる (両バースト開始後)。
    const crackBoom = new Error('crack boom')
    const crackCtx = new RecordingAudioContext()
    const origCrackOsc = crackCtx.createOscillator.bind(crackCtx)
    crackCtx.createOscillator = () => {
      const node = origCrackOsc()
      node.start = vi.fn(() => {
        throw crackBoom
      })
      return node
    }
    caught = null
    try {
      playGlassCrack(
        asCtx(crackCtx),
        glassCrackParams(() => 0),
        1,
        () => 0.5
      )
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect((caught as Error).name).toBe('SynthPartialPlaybackError')
    expect((caught as SynthPartialPlaybackError).cause).toBe(crackBoom)

    // splash: ノイズの start で投げる (ブリップ開始後)。
    const splashBoom = new Error('splash boom')
    const splashCtx = new RecordingAudioContext()
    const origSplashSrc = splashCtx.createBufferSource.bind(splashCtx)
    splashCtx.createBufferSource = () => {
      const node = origSplashSrc()
      node.start = vi.fn(() => {
        throw splashBoom
      })
      return node
    }
    caught = null
    try {
      playSplash(
        asCtx(splashCtx),
        splashParams(() => 0),
        1,
        () => 0.5
      )
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect((caught as Error).name).toBe('SynthPartialPlaybackError')
    expect((caught as SynthPartialPlaybackError).cause).toBe(splashBoom)
  })
})

/**
 * playSplash の再生衛生 (Issue #131 テスト設計観点50)。
 * land / crack で固定済みの衛生観点 (互いに素なノード集合・時刻
 * オフセット・バッファ長とサンプル範囲・エンベロープ・接続グラフ)
 * を着水音についても固定する。
 */
describe('playSplash 再生衛生 (#131)', () => {
  it('観点50 (i): 2 回の再生は互いに素なノード集合を作る', () => {
    const ctx = new RecordingAudioContext()
    const params = splashParams(lcg(41))
    playSplash(asCtx(ctx), params, 0.8, lcg(42))
    const firstOscs = [...ctx.oscillators]
    const firstSrcs = [...ctx.bufferSources]
    const firstGains = [...ctx.gains]
    const firstFilters = [...ctx.filters]
    playSplash(asCtx(ctx), params, 0.8, lcg(43))
    expect(ctx.oscillators).toHaveLength(2)
    expect(ctx.bufferSources).toHaveLength(2)
    expect(firstOscs).not.toContain(ctx.oscillators[1])
    expect(firstSrcs).not.toContain(ctx.bufferSources[1])
    for (const g of ctx.gains.slice(firstGains.length)) {
      expect(firstGains).not.toContain(g)
    }
    for (const f of ctx.filters.slice(firstFilters.length)) {
      expect(firstFilters).not.toContain(f)
    }
  })

  it('観点50 (ii): currentTime = 12.5 のときブリップ開始/停止・ランプ終了・ノイズ開始が 12.5 オフセットされる', () => {
    const ctx = new RecordingAudioContext()
    ctx.currentTime = 12.5
    const params = splashParams(() => 0)
    playSplash(asCtx(ctx), params, 1, () => 0.5)
    const osc = ctx.oscillators[0]
    expect(osc.start).toHaveBeenCalledWith(12.5)
    expect(osc.stop).toHaveBeenCalledWith(12.5 + params.durationSec * 2)
    expect(osc.frequency.setValueAtTime).toHaveBeenCalledWith(
      params.startFreq * params.pitchFactor,
      12.5
    )
    expect(osc.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      params.endFreq * params.pitchFactor,
      12.5 + params.durationSec
    )
    expect(ctx.bufferSources[0].start).toHaveBeenCalledWith(12.5)
  })

  it('観点50 (iii): ノイズバッファ長は floor(sampleRate × noiseDurationSec)、サンプルは [-1, 1] 内', () => {
    const params = splashParams(() => 0)
    const cases: { rand: RandFn; sample: number }[] = [
      { rand: () => 0.75, sample: 0.5 },
      { rand: () => 2, sample: 1 },
      { rand: () => -1, sample: -1 },
    ]
    for (const { rand, sample } of cases) {
      const ctx = new RecordingAudioContext()
      playSplash(asCtx(ctx), params, 1, rand)
      expect(ctx.buffers).toHaveLength(1)
      const buf = ctx.buffers[0]
      expect(buf.length).toBe(
        Math.floor(ctx.sampleRate * params.noiseDurationSec)
      )
      for (const v of buf.data) {
        expect(v).toBeGreaterThanOrEqual(-1)
        expect(v).toBeLessThanOrEqual(1)
        expect(v).toBeCloseTo(sample, 6)
      }
    }
  })

  it('観点50 (iv): ゲインエンベロープ — ブリップは durationSec/3、ノイズは noiseDurationSec/3 の τ で減衰する', () => {
    const ctx = new RecordingAudioContext()
    const params = splashParams(() => 0)
    playSplash(asCtx(ctx), params, 1, () => 0.5)
    // ゲイン順: [master, ブリップ, ノイズ]。
    expect(ctx.gains[1].gain.setTargetAtTime).toHaveBeenCalledWith(
      0,
      0,
      params.durationSec / 3
    )
    expect(ctx.gains[2].gain.setTargetAtTime).toHaveBeenCalledWith(
      0,
      0,
      params.noiseDurationSec / 3
    )
  })

  it('観点50 (v): 接続グラフ — osc → ブリップゲイン → master、source → ローパス → ノイズゲイン → master', () => {
    const ctx = new RecordingAudioContext()
    const params = splashParams(() => 0)
    playSplash(asCtx(ctx), params, 1, () => 0.5)
    const master = ctx.gains[0]
    const blipGain = ctx.gains[1]
    const noiseGain = ctx.gains[2]
    const lp = ctx.filters[0]
    expect(ctx.oscillators[0].connect).toHaveBeenCalledWith(blipGain)
    expect(blipGain.connect).toHaveBeenCalledWith(master)
    expect(ctx.bufferSources[0].connect).toHaveBeenCalledWith(lp)
    expect(lp.connect).toHaveBeenCalledWith(noiseGain)
    expect(noiseGain.connect).toHaveBeenCalledWith(master)
    expect(master.connect).toHaveBeenCalledWith(ctx.destination)
  })
})

// ----------------------------------------------------------------------
// Issue #345: 出力先 (SE バス) の注入 (テスト設計書 N345-SX 系)。
// 出力先は各再生関数の第 5 引数 `output` で渡す。未指定では従来通り
// `ctx.destination` 直結 (既存 観点7 / 10 / playSplash の pin がその
// 条件の pin として残る)。
// ----------------------------------------------------------------------

describe('出力先 (SE バス) の注入 (Issue #345)', () => {
  const fakeBus = (): AudioNode => ({ kind: 'se-bus' }) as unknown as AudioNode

  it('N345-SX-01: playGlassLand の出力先がバスになる (ノード構成・ゲインは 観点7 と同一)', () => {
    const ctx = new RecordingAudioContext()
    const bus = fakeBus()
    const params = glassLandParams(() => 0) // gain 0.85
    playGlassLand(asCtx(ctx), params, 0.7, () => 0.5, bus)
    expect(ctx.oscillators).toHaveLength(6)
    expect(ctx.bufferSources).toHaveLength(1)
    const master = ctx.gains[0]
    expect(master.gain.value).toBeCloseTo(0.7 * 0.85, 12)
    expect(master.connect).toHaveBeenCalledTimes(1)
    expect(master.connect).toHaveBeenCalledWith(bus)
    expect(master.connect).not.toHaveBeenCalledWith(ctx.destination)
  })

  it('N345-SX-02: playGlassCrack の出力先がバスになる (バースト構成は 観点10 と同一)', () => {
    const ctx = new RecordingAudioContext()
    const bus = fakeBus()
    const params = glassCrackParams(() => 0)
    playGlassCrack(asCtx(ctx), params, 0.7, () => 0.5, bus)
    // バースト 2 本 + スナップ 1 本。
    expect(ctx.bufferSources).toHaveLength(2)
    expect(ctx.oscillators).toHaveLength(1)
    const master = ctx.gains[0]
    expect(master.connect).toHaveBeenCalledTimes(1)
    expect(master.connect).toHaveBeenCalledWith(bus)
    expect(master.connect).not.toHaveBeenCalledWith(ctx.destination)
  })

  it('N345-SX-03: playSplash の出力先がバスになる (ブリップ / ノイズ構成は既存と同一)', () => {
    const ctx = new RecordingAudioContext()
    const bus = fakeBus()
    const params = splashParams(() => 0) // gain 0.85
    playSplash(asCtx(ctx), params, 0.7, () => 0.5, bus)
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.bufferSources).toHaveLength(1)
    const master = ctx.gains[0]
    expect(master.gain.value).toBeCloseTo(0.7 * 0.85, 12)
    expect(master.connect).toHaveBeenCalledTimes(1)
    expect(master.connect).toHaveBeenCalledWith(bus)
    expect(master.connect).not.toHaveBeenCalledWith(ctx.destination)
  })

  it('N345-SX-04: 出力先を渡さない場合は 3 関数とも従来どおり ctx.destination へ接続する', () => {
    const landCtx = new RecordingAudioContext()
    playGlassLand(
      asCtx(landCtx),
      glassLandParams(() => 0),
      0.7,
      () => 0.5
    )
    expect(landCtx.gains[0].connect).toHaveBeenCalledWith(landCtx.destination)
    const crackCtx = new RecordingAudioContext()
    playGlassCrack(
      asCtx(crackCtx),
      glassCrackParams(() => 0),
      0.7,
      () => 0.5
    )
    expect(crackCtx.gains[0].connect).toHaveBeenCalledWith(crackCtx.destination)
    const splashCtx = new RecordingAudioContext()
    playSplash(
      asCtx(splashCtx),
      splashParams(() => 0),
      0.7,
      () => 0.5
    )
    expect(splashCtx.gains[0].connect).toHaveBeenCalledWith(
      splashCtx.destination
    )
  })

  it('N345-SX-05: バス経由でも後続ボイスの start 失敗は SynthPartialPlaybackError になる (観点9d の接続先差し替え)', () => {
    const ctx = new RecordingAudioContext()
    ctx.oscStartThrowIndex = 1 // 主打撃 2 本目で失敗させる
    const bus = fakeBus()
    const params = glassLandParams(() => 0)
    let caught: unknown = null
    try {
      playGlassLand(asCtx(ctx), params, 1, () => 0.5, bus)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(SynthPartialPlaybackError)
    expect(ctx.oscillators[0].start).toHaveBeenCalledTimes(1)
    // 接続先はバスのまま (エラー経路でも destination へ逃げない)。
    expect(ctx.gains[0].connect).toHaveBeenCalledWith(bus)
  })
})
