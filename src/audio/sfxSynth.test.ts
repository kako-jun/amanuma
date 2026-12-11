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
