/**
 * WebAudio 合成 SFX のパラメータ計算と再生 (Issue #106)。
 *
 * `public/sounds/` に mp3 実音が無いキー (`block-land` / `block-clear`) は
 * ファイル再生だと永遠に無音になるため、WebAudio で合成して鳴らす。
 *
 * 設計:
 * - パラメータ計算は純粋関数 (`glassLandParams` / `glassCrackParams`)。
 *   乱数は引数 `rand` (0 以上 1 未満を返す関数) で注入し、テストでは
 *   決定的な値で検証できる (house rule: 計算ロジックは純粋関数に分離)。
 * - 再生 (`playGlassLand` / `playGlassCrack`) は AudioContext を受け取る
 *   薄い層で、計算は持たない。SoundManager が ctx のライフサイクルと
 *   ミュート / 音量を担い、本モジュールはノード構築だけを行う。
 */

/** 乱数ソース。`Math.random` 互換 (0 以上 1 未満)。 */
export type RandFn = () => number

/**
 * 開始フェーズで少なくとも 1 ノードの start() が成功した後に投げられた
 * 失敗を示す専用エラー。既に鳴り始めているため、呼び出し側はファイル
 * 再生へフォールバックしてはいけない (二重再生になる)。生成フェーズ
 * (何も start() されていない段階) の失敗は元のエラーのまま投げられ、
 * 呼び出し側は従来通りフォールバックできる。
 */
export class SynthPartialPlaybackError extends Error {
  readonly cause: unknown
  constructor(cause: unknown) {
    super('synth playback partially started')
    this.name = 'SynthPartialPlaybackError'
    this.cause = cause
  }
}

/** 正弦波パーシャル 1 本分。 */
export interface SynthPartial {
  /** 基本周波数に対する比 (非整数比 = 非調和 = ガラスらしい響き)。 */
  ratio: number
  /** 基本パーシャルに対する相対ゲイン (0〜1)。 */
  gain: number
  /** 減衰時間 [s] (指数減衰の時定数の目安。実装は setTargetAtTime の τ)。 */
  decaySec: number
}

/** 着地音 (ウィスキーの氷のようなカラカラ) のパラメータ。 */
export interface GlassLandParams {
  /** 主打撃の基本周波数 [Hz]。 */
  baseFreq: number
  /** 主打撃のパーシャル列。 */
  partials: SynthPartial[]
  /** 主打撃のアタックノイズ (氷同士の接触音) の長さ [s]。 */
  clickDurationSec: number
  /** アタックノイズの相対ゲイン。 */
  clickGain: number
  /** アタックノイズのハイパス周波数 [Hz]。 */
  clickHighpassHz: number
  /** 副打撃 (氷がもう 1 個当たる「カラッ」) の遅延 [s]。 */
  echoDelaySec: number
  /** 副打撃の基本周波数 [Hz]。 */
  echoBaseFreq: number
  /** 副打撃のゲイン倍率 (主打撃比)。 */
  echoGainScale: number
  /** 全体のゲイン倍率。 */
  gain: number
}

/** 消去音 (パリッとヒビが入る) のパラメータ。 */
export interface GlassCrackParams {
  /** 主バースト (ノイズ) の長さ [s]。 */
  durationSec: number
  /** 主バーストのバンドパス中心周波数 [Hz]。 */
  filterFreq: number
  /** バンドパスの Q。 */
  filterQ: number
  /** ヒビが走る追随バーストの遅延 [s]。 */
  followDelaySec: number
  /** 追随バーストの長さ [s]。 */
  followDurationSec: number
  /** 追随バーストのゲイン倍率 (主バースト比)。 */
  followGainScale: number
  /** 金属的なスナップ (短い共鳴) の周波数 [Hz]。 */
  snapFreq: number
  /** スナップの減衰時間 [s]。 */
  snapDecaySec: number
  /** スナップの相対ゲイン。 */
  snapGain: number
  /** 全体のゲイン倍率。 */
  gain: number
}

/** rand の戻り値を [0, 1) に防御的に丸める (注入ミスで音が壊れないように)。 */
function unit(rand: RandFn): number {
  const v = rand()
  if (!Number.isFinite(v)) return 0
  if (v < 0) return 0
  // 1 - Number.EPSILON は浮動小数点で 1 に丸まるため、十分小さい幅で抑える。
  if (v >= 1) return 1 - 1e-9
  return v
}

function lerp(min: number, max: number, t: number): number {
  return min + (max - min) * t
}

/**
 * 着地音のパラメータを決める純粋関数。
 *
 * 硬いガラスの「カラカラ」: 高い基本周波数 (2.4〜3.3 kHz) に非調和
 * パーシャル (比 1 / 2.76 / 5.40) を重ね、各パーシャルが速く減衰する。
 * さらに氷同士が当たる副打撃を 30〜70 ms 遅らせて小さく重ねることで
 * 単音の「ポン」ではなく 2 連の「カラカラ」に聞こえるようにする。
 * 毎回 rand で基本周波数・減衰・ゲインが少しずつ変わり、置くたびに
 * 同じ音にならない (バリエーション)。
 */
export function glassLandParams(rand: RandFn): GlassLandParams {
  const baseFreq = lerp(2400, 3300, unit(rand))
  const decayScale = lerp(0.85, 1.15, unit(rand))
  const echoBaseFreq = baseFreq * lerp(1.08, 1.3, unit(rand))
  return {
    baseFreq,
    partials: [
      { ratio: 1, gain: 1, decaySec: 0.16 * decayScale },
      { ratio: 2.76, gain: 0.55, decaySec: 0.1 * decayScale },
      { ratio: 5.4, gain: 0.28, decaySec: 0.055 * decayScale },
    ],
    clickDurationSec: 0.012,
    clickGain: lerp(0.35, 0.5, unit(rand)),
    clickHighpassHz: 4000,
    echoDelaySec: lerp(0.03, 0.07, unit(rand)),
    echoBaseFreq,
    echoGainScale: lerp(0.3, 0.45, unit(rand)),
    gain: lerp(0.85, 1, unit(rand)),
  }
}

/**
 * 消去音のパラメータを決める純粋関数。
 *
 * ヒビの「パリッ」: 広帯域ノイズの極短バースト (50〜80 ms) を
 * バンドパス (2.5〜4.5 kHz) で鋭くし、少し遅れた小さな追随バーストで
 * 「ヒビが走る」感じを出す。短い共鳴スナップを薄く重ねて硬さを足す。
 * 着地音 (正弦パーシャルの余韻) とは波形の性質から明確に区別される。
 */
export function glassCrackParams(rand: RandFn): GlassCrackParams {
  return {
    durationSec: lerp(0.05, 0.08, unit(rand)),
    filterFreq: lerp(2500, 4500, unit(rand)),
    filterQ: 0.9,
    followDelaySec: lerp(0.02, 0.05, unit(rand)),
    followDurationSec: 0.03,
    followGainScale: lerp(0.35, 0.5, unit(rand)),
    snapFreq: lerp(1600, 2200, unit(rand)),
    snapDecaySec: 0.03,
    snapGain: 0.25,
    gain: lerp(0.9, 1, unit(rand)),
  }
}

// ----------------------------------------------------------------------
// 再生層 (AudioContext へのノード構築のみ。計算は持たない)
// ----------------------------------------------------------------------

/** ノイズバッファをその場で作る (数十 ms ぶんなので毎回生成で十分軽い)。 */
function makeNoiseBuffer(
  ctx: AudioContext,
  durationSec: number,
  rand: RandFn
): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec))
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < len; i++) {
    // パラメータ計算と同じ防御的クランプを通し、範囲外の注入 rand でも
    // サンプルが [-1, 1] を超えないようにする。
    data[i] = unit(rand) * 2 - 1
  }
  return buffer
}

/**
 * 再生層は「ノード生成」と「接続・開始」を分ける (生成フェーズ → 開始フェーズ)。
 * 生成が途中で投げた場合、まだ何も start() されていないので部分的に
 * スケジュールされた音が残らず、呼び出し側のファイルフォールバックと
 * 二重再生にならない。
 */
interface StrikeVoice {
  osc: OscillatorNode
  g: GainNode
  startAt: number
  stopAt: number
}

/** 指数減衰する正弦パーシャル列 1 打撃ぶんのノードを生成する (開始しない)。 */
function createStrike(
  ctx: AudioContext,
  startAt: number,
  baseFreq: number,
  partials: readonly SynthPartial[],
  gainScale: number
): StrikeVoice[] {
  const voices: StrikeVoice[] = []
  for (const p of partials) {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = baseFreq * p.ratio
    const g = ctx.createGain()
    const peak = p.gain * gainScale
    g.gain.setValueAtTime(peak, startAt)
    // τ = decay/3 とし、decaySec 経過時点でほぼ聞こえなくなる。
    g.gain.setTargetAtTime(0, startAt, p.decaySec / 3)
    voices.push({ osc, g, startAt, stopAt: startAt + p.decaySec * 4 })
  }
  return voices
}

function startStrike(
  voices: readonly StrikeVoice[],
  out: GainNode,
  markStarted: () => void
): void {
  for (const v of voices) {
    v.osc.connect(v.g)
    v.g.connect(out)
    v.osc.start(v.startAt)
    // start() が返った時点でこのノードは鳴り始めている。
    markStarted()
    v.osc.stop(v.stopAt)
  }
}

interface ClickVoice {
  src: AudioBufferSourceNode
  hp: BiquadFilterNode
  g: GainNode
  startAt: number
}

/** ハイパス付きノイズクリック (接触音) のノードを生成する (開始しない)。 */
function createClick(
  ctx: AudioContext,
  startAt: number,
  durationSec: number,
  gainValue: number,
  highpassHz: number,
  rand: RandFn
): ClickVoice {
  const src = ctx.createBufferSource()
  src.buffer = makeNoiseBuffer(ctx, durationSec, rand)
  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = highpassHz
  const g = ctx.createGain()
  g.gain.setValueAtTime(gainValue, startAt)
  g.gain.setTargetAtTime(0, startAt, durationSec / 3)
  return { src, hp, g, startAt }
}

function startClick(
  voice: ClickVoice,
  out: GainNode,
  markStarted: () => void
): void {
  voice.src.connect(voice.hp)
  voice.hp.connect(voice.g)
  voice.g.connect(out)
  voice.src.start(voice.startAt)
  markStarted()
}

/** 着地音を再生する。`volume` は SoundManager の sfxVolume をそのまま受ける。 */
export function playGlassLand(
  ctx: AudioContext,
  params: GlassLandParams,
  volume: number,
  rand: RandFn
): void {
  const out = ctx.createGain()
  out.gain.value = volume * params.gain
  const t = ctx.currentTime
  // 生成フェーズ: 全ノードを先に作る。ここで投げれば何も鳴らない。
  const mainStrike = createStrike(ctx, t, params.baseFreq, params.partials, 0.5)
  const clickVoice = createClick(
    ctx,
    t,
    params.clickDurationSec,
    params.clickGain,
    params.clickHighpassHz,
    rand
  )
  const echoStrike = createStrike(
    ctx,
    t + params.echoDelaySec,
    params.echoBaseFreq,
    params.partials,
    0.5 * params.echoGainScale
  )
  // 開始フェーズ: 生成が全て成功してから接続・開始する。
  // 1 ノードでも start() が成功した後の失敗は SynthPartialPlaybackError
  // に包み、呼び出し側がファイル再生と二重再生しないようにする。
  let started = false
  const markStarted = (): void => {
    started = true
  }
  try {
    out.connect(ctx.destination)
    startStrike(mainStrike, out, markStarted)
    startClick(clickVoice, out, markStarted)
    startStrike(echoStrike, out, markStarted)
  } catch (e) {
    if (started) throw new SynthPartialPlaybackError(e)
    throw e
  }
}

/** 消去音を再生する。 */
export function playGlassCrack(
  ctx: AudioContext,
  params: GlassCrackParams,
  volume: number,
  rand: RandFn
): void {
  const out = ctx.createGain()
  out.gain.value = volume * params.gain
  const t = ctx.currentTime

  interface BurstVoice {
    src: AudioBufferSourceNode
    bp: BiquadFilterNode
    g: GainNode
    startAt: number
  }
  // 生成フェーズ: バーストのノードを作る (開始しない)。
  const createBurst = (
    startAt: number,
    durationSec: number,
    gainValue: number
  ): BurstVoice => {
    const src = ctx.createBufferSource()
    src.buffer = makeNoiseBuffer(ctx, durationSec, rand)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = params.filterFreq
    bp.Q.value = params.filterQ
    const g = ctx.createGain()
    g.gain.setValueAtTime(gainValue, startAt)
    g.gain.setTargetAtTime(0, startAt, durationSec / 4)
    return { src, bp, g, startAt }
  }
  const mainBurst = createBurst(t, params.durationSec, 0.9)
  const followBurst = createBurst(
    t + params.followDelaySec,
    params.followDurationSec,
    0.9 * params.followGainScale
  )

  // 硬いスナップ: ごく短い正弦共鳴を薄く重ねる (生成のみ)。
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.value = params.snapFreq
  const g = ctx.createGain()
  g.gain.setValueAtTime(params.snapGain, t)
  g.gain.setTargetAtTime(0, t, params.snapDecaySec / 3)

  // 開始フェーズ: 生成が全て成功してから接続・開始する。
  // 着地音と同様、開始後の失敗は SynthPartialPlaybackError に包む。
  let started = false
  try {
    out.connect(ctx.destination)
    for (const b of [mainBurst, followBurst]) {
      b.src.connect(b.bp)
      b.bp.connect(b.g)
      b.g.connect(out)
      b.src.start(b.startAt)
      started = true
    }
    osc.connect(g)
    g.connect(out)
    osc.start(t)
    started = true
    osc.stop(t + params.snapDecaySec * 4)
  } catch (e) {
    if (started) throw new SynthPartialPlaybackError(e)
    throw e
  }
}
