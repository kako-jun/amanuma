/**
 * WebAudio 合成 SFX のパラメータ計算と再生 (Issue #106 / #131)。
 *
 * `public/sounds/` に ogg 実音が無いキー (`block-land` / `block-clear` /
 * `block-splash`) はファイル再生だと永遠に無音になるため、WebAudio で
 * 合成して鳴らす。
 *
 * 設計:
 * - パラメータ計算は純粋関数 (`glassLandParams` / `glassCrackParams` /
 *   `splashParams`)。乱数は引数 `rand` (0 以上 1 未満を返す関数) で注入し、
 *   テストでは決定的な値で検証できる (house rule: 計算ロジックは純粋関数に分離)。
 * - バリエーション (Issue #131): 全サウンド共通で、各サウンドが持つ
 *   複数のバリアント (キャラクタープリセット) から再生ごとに 1 つを
 *   ランダムに選び、さらに再生ごとに微妙なピッチ係数 (`PITCH_JITTER`
 *   の帯域) を掛ける。選択は共通ヘルパー `pickVariation` が担い、
 *   パラメータには `variantIndex` と `pitchFactor` が含まれる。
 *   ピッチ係数は再生層が実際に周波数へ乗算する。
 * - 再生 (`playGlassLand` / `playGlassCrack` / `playSplash`) は
 *   AudioContext を受け取る薄い層で、計算は持たない。SoundManager が
 *   ctx のライフサイクルとミュート / 音量を担い、本モジュールは
 *   ノード構築だけを行う。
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

/**
 * 再生ごとのピッチ変化の帯域 (Issue #131)。ピッチ係数は
 * [1 - PITCH_JITTER, 1 + PITCH_JITTER) の範囲で一様に選ばれる
 * (±4%: 半音の約 1/3 弱。「少し高い・少し低い」が知覚できる下限寄りの
 * 控えめな幅)。全サウンド共通で、この定数が唯一の定義場所。
 */
export const PITCH_JITTER = 0.04

/** バリエーション選択の結果 (バリアント番号 + ピッチ係数)。 */
export interface Variation {
  /** 選ばれたバリアントの番号 (0 以上 variantCount 未満)。 */
  variantIndex: number
  /** 再生時に周波数へ乗算するピッチ係数 (1 が等倍)。 */
  pitchFactor: number
}

/**
 * バリアント本数を安全な整数へ丸める共有ヘルパー (純粋関数)。
 * 1 未満・非整数・非有限 (NaN / ±Infinity) は全て安全側 (1 個) に倒す。
 * `pickVariation` の本数クランプと、SoundManager のプリロード本数決定
 * (Issue #313) で同じ規則を使うため、ここを唯一の定義場所とする。
 */
export function clampVariationCount(variantCount: number): number {
  return Number.isFinite(variantCount)
    ? Math.max(1, Math.floor(variantCount) || 1)
    : 1
}

/**
 * バリエーション選択の共通ヘルパー (純粋関数, Issue #131)。
 *
 * rand を 2 回消費する: 1 回目でバリアントを一様に選び、2 回目で
 * ピッチ係数を [1 - PITCH_JITTER, 1 + PITCH_JITTER) から一様に選ぶ。
 * variantCount が 1 未満や非整数でも安全側 (1 個) に丸める。
 * 非有限 (NaN / ±Infinity) の場合も 1 個扱いとし、`variantIndex` が
 * 非有限にならないようにする。
 */
export function pickVariation(rand: RandFn, variantCount: number): Variation {
  const count = clampVariationCount(variantCount)
  const variantIndex = Math.min(count - 1, Math.floor(unit(rand) * count))
  const pitchFactor = 1 + (unit(rand) * 2 - 1) * PITCH_JITTER
  return { variantIndex, pitchFactor }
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
  /** 選ばれたバリアント番号 (Issue #131)。 */
  variantIndex: number
  /** 再生時に周波数へ乗算するピッチ係数 (Issue #131)。 */
  pitchFactor: number
  /** 主打撃の基本周波数 [Hz] (ピッチ係数適用前)。 */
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
  /** 選ばれたバリアント番号 (Issue #131)。 */
  variantIndex: number
  /** 再生時に周波数へ乗算するピッチ係数 (Issue #131)。 */
  pitchFactor: number
  /** 主バースト (ノイズ) の長さ [s] (ピッチ係数適用前)。 */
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

/** 着水音 (ぽちゃん) のパラメータ (Issue #131)。 */
export interface SplashParams {
  /** 選ばれたバリアント番号。 */
  variantIndex: number
  /** 再生時に周波数へ乗算するピッチ係数。 */
  pitchFactor: number
  /** 水滴のブリップの開始周波数 [Hz] (ピッチ係数適用前)。 */
  startFreq: number
  /** ブリップの終了周波数 [Hz] (開始より低く、下降スイープになる)。 */
  endFreq: number
  /** ブリップの長さ [s]。 */
  durationSec: number
  /** 水しぶきノイズの長さ [s]。 */
  noiseDurationSec: number
  /** 水しぶきノイズのローパス周波数 [Hz]。 */
  noiseLowpassHz: number
  /** 水しぶきノイズの相対ゲイン。 */
  noiseGain: number
  /** ブリップの相対ゲイン。 */
  blipGain: number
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

/** 着地音のパーシャル比 (非調和 = ガラスらしい響き)。全バリアント共通。 */
const GLASS_LAND_PARTIAL_RATIOS = [1, 2.76, 5.4] as const
/** 着地音のパーシャル減衰の基準 [s] (decayScale を掛ける)。 */
const GLASS_LAND_PARTIAL_DECAY_BASES = [0.16, 0.1, 0.055] as const

/**
 * 着地音のバリアント (Issue #131)。3 つの帯域で全体の 2.4〜3.3 kHz を
 * 分担し、明るさ (パーシャルゲイン配分) と余韻の長さが少しずつ違う。
 * どのバリアントでも従来 (#106) の全体帯域には収まる。
 */
interface GlassLandVariant {
  baseFreqMin: number
  baseFreqMax: number
  decayScaleMin: number
  decayScaleMax: number
  /** パーシャル比 [1, 2.76, 5.40] に対するゲイン配分。 */
  partialGains: readonly [number, number, number]
}
const GLASS_LAND_VARIANTS: readonly GlassLandVariant[] = [
  // 標準: 従来中心のカラカラ。
  {
    baseFreqMin: 2400,
    baseFreqMax: 2700,
    decayScaleMin: 0.9,
    decayScaleMax: 1.05,
    partialGains: [1, 0.55, 0.28],
  },
  // 明るめ: 高次パーシャルが強く、余韻は短め。
  {
    baseFreqMin: 2700,
    baseFreqMax: 3000,
    decayScaleMin: 0.85,
    decayScaleMax: 1.0,
    partialGains: [1, 0.65, 0.35],
  },
  // 深め: 高次パーシャルが弱く、余韻は長め。
  {
    baseFreqMin: 3000,
    baseFreqMax: 3300,
    decayScaleMin: 1.0,
    decayScaleMax: 1.15,
    partialGains: [1, 0.45, 0.2],
  },
]

/**
 * 着地音のパラメータを決める純粋関数。
 *
 * 硬いガラスの「カラカラ」: 高い基本周波数 (2.4〜3.3 kHz) に非調和
 * パーシャル (比 1 / 2.76 / 5.40) を重ね、各パーシャルが速く減衰する。
 * さらに氷同士が当たる副打撃を 30〜70 ms 遅らせて小さく重ねることで
 * 単音の「ポン」ではなく 2 連の「カラカラ」に聞こえるようにする。
 * バリアント選択 + ピッチ係数 (Issue #131) に加え、バリアント内でも
 * rand で基本周波数・減衰・ゲインが少しずつ変わり、置くたびに
 * 同じ音にならない。
 */
export function glassLandParams(rand: RandFn): GlassLandParams {
  const { variantIndex, pitchFactor } = pickVariation(
    rand,
    GLASS_LAND_VARIANTS.length
  )
  const variant = GLASS_LAND_VARIANTS[variantIndex]
  const baseFreq = lerp(variant.baseFreqMin, variant.baseFreqMax, unit(rand))
  const decayScale = lerp(
    variant.decayScaleMin,
    variant.decayScaleMax,
    unit(rand)
  )
  const echoBaseFreq = baseFreq * lerp(1.08, 1.3, unit(rand))
  return {
    variantIndex,
    pitchFactor,
    baseFreq,
    partials: GLASS_LAND_PARTIAL_RATIOS.map((ratio, i) => ({
      ratio,
      gain: variant.partialGains[i],
      decaySec: GLASS_LAND_PARTIAL_DECAY_BASES[i] * decayScale,
    })),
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
 * 消去音のバリアント (Issue #131)。バーストの帯域・長さ・スナップの
 * 高さが少しずつ違う 3 種。どのバリアントでも従来 (#106) の全体帯域
 * (バースト 50〜80 ms / バンドパス 2.5〜4.5 kHz / スナップ 1.6〜2.2 kHz)
 * には収まる。
 */
interface GlassCrackVariant {
  durationMin: number
  durationMax: number
  filterFreqMin: number
  filterFreqMax: number
  snapFreqMin: number
  snapFreqMax: number
}
const GLASS_CRACK_VARIANTS: readonly GlassCrackVariant[] = [
  // 低め・短め: 鈍く短いパリッ。
  {
    durationMin: 0.05,
    durationMax: 0.065,
    filterFreqMin: 2500,
    filterFreqMax: 3200,
    snapFreqMin: 1600,
    snapFreqMax: 1800,
  },
  // 標準: 従来中心のパリッ。
  {
    durationMin: 0.055,
    durationMax: 0.075,
    filterFreqMin: 3200,
    filterFreqMax: 3900,
    snapFreqMin: 1800,
    snapFreqMax: 2000,
  },
  // 高め・長め: 鋭く少し長いパリッ。
  {
    durationMin: 0.06,
    durationMax: 0.08,
    filterFreqMin: 3900,
    filterFreqMax: 4500,
    snapFreqMin: 2000,
    snapFreqMax: 2200,
  },
]

/**
 * 消去音のパラメータを決める純粋関数。
 *
 * ヒビの「パリッ」: 広帯域ノイズの極短バースト (50〜80 ms) を
 * バンドパス (2.5〜4.5 kHz) で鋭くし、少し遅れた小さな追随バーストで
 * 「ヒビが走る」感じを出す。短い共鳴スナップを薄く重ねて硬さを足す。
 * 着地音 (正弦パーシャルの余韻) とは波形の性質から明確に区別される。
 * バリアント選択 + ピッチ係数 (Issue #131) は着地音と共通の機構。
 */
export function glassCrackParams(rand: RandFn): GlassCrackParams {
  const { variantIndex, pitchFactor } = pickVariation(
    rand,
    GLASS_CRACK_VARIANTS.length
  )
  const variant = GLASS_CRACK_VARIANTS[variantIndex]
  return {
    variantIndex,
    pitchFactor,
    durationSec: lerp(variant.durationMin, variant.durationMax, unit(rand)),
    filterFreq: lerp(variant.filterFreqMin, variant.filterFreqMax, unit(rand)),
    filterQ: 0.9,
    followDelaySec: lerp(0.02, 0.05, unit(rand)),
    followDurationSec: 0.03,
    followGainScale: lerp(0.35, 0.5, unit(rand)),
    snapFreq: lerp(variant.snapFreqMin, variant.snapFreqMax, unit(rand)),
    snapDecaySec: 0.03,
    snapGain: 0.25,
    gain: lerp(0.9, 1, unit(rand)),
  }
}

/**
 * 着水音のバリアント (Issue #131)。水滴の大きさの違いを想定した 3 種:
 * 標準のぽちゃん / 小さめで高め / 深めで低め。スイープの深さ・基本の
 * 高さ・ノイズの量と帯域が少しずつ違う。全長は 0.15〜0.35 s に収まる。
 */
interface SplashVariant {
  startFreqMin: number
  startFreqMax: number
  endFreqMin: number
  endFreqMax: number
  durationMin: number
  durationMax: number
  /** 水しぶきノイズのローパス周波数 [Hz]。 */
  noiseLowpassHz: number
  /** 水しぶきノイズの相対ゲイン。 */
  noiseGain: number
  /** ブリップの相対ゲイン。 */
  blipGain: number
}
const SPLASH_VARIANTS: readonly SplashVariant[] = [
  // 標準のぽちゃん。
  {
    startFreqMin: 560,
    startFreqMax: 680,
    endFreqMin: 210,
    endFreqMax: 270,
    durationMin: 0.2,
    durationMax: 0.26,
    noiseLowpassHz: 900,
    noiseGain: 0.25,
    blipGain: 0.5,
  },
  // 小さめ・高め: 軽いぽちゃん。
  {
    startFreqMin: 700,
    startFreqMax: 840,
    endFreqMin: 280,
    endFreqMax: 360,
    durationMin: 0.15,
    durationMax: 0.2,
    noiseLowpassHz: 1200,
    noiseGain: 0.18,
    blipGain: 0.45,
  },
  // 深め・低め: 大きな水滴のぽちゃん。
  {
    startFreqMin: 430,
    startFreqMax: 520,
    endFreqMin: 150,
    endFreqMax: 200,
    durationMin: 0.26,
    durationMax: 0.35,
    noiseLowpassHz: 700,
    noiseGain: 0.32,
    blipGain: 0.55,
  },
]

/**
 * 着水音のパラメータを決める純粋関数 (Issue #131)。
 *
 * 水の「ぽちゃん」: 正弦ブリップが短時間で下降スイープする (水滴が
 * 落ちて水面が弾む音の骨格) のに、ローパスした柔らかいノイズ
 * (水しぶき) を薄く重ねる。着地音 (ガラスのカラカラ) とは帯域も
 * 波形も明確に違う。ノイズの長さはブリップの 6 割に固定する。
 */
export function splashParams(rand: RandFn): SplashParams {
  const { variantIndex, pitchFactor } = pickVariation(
    rand,
    SPLASH_VARIANTS.length
  )
  const variant = SPLASH_VARIANTS[variantIndex]
  const durationSec = lerp(variant.durationMin, variant.durationMax, unit(rand))
  return {
    variantIndex,
    pitchFactor,
    startFreq: lerp(variant.startFreqMin, variant.startFreqMax, unit(rand)),
    endFreq: lerp(variant.endFreqMin, variant.endFreqMax, unit(rand)),
    durationSec,
    noiseDurationSec: durationSec * 0.6,
    noiseLowpassHz: variant.noiseLowpassHz,
    noiseGain: variant.noiseGain,
    blipGain: variant.blipGain,
    gain: lerp(0.85, 1, unit(rand)),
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
  rand: RandFn,
  extraDestination?: AudioNode | null
): void {
  const out = ctx.createGain()
  out.gain.value = volume * params.gain
  const t = ctx.currentTime
  // ピッチ係数 (Issue #131) は全周波数へ乗算して実際に効かせる。
  const pitch = params.pitchFactor
  // 生成フェーズ: 全ノードを先に作る。ここで投げれば何も鳴らない。
  const mainStrike = createStrike(
    ctx,
    t,
    params.baseFreq * pitch,
    params.partials,
    0.5
  )
  const clickVoice = createClick(
    ctx,
    t,
    params.clickDurationSec,
    params.clickGain,
    params.clickHighpassHz * pitch,
    rand
  )
  const echoStrike = createStrike(
    ctx,
    t + params.echoDelaySec,
    params.echoBaseFreq * pitch,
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
    // 録画用タップ (Issue #346): 通常出力はそのまま残し、もう 1 本だけ足す。
    if (extraDestination) out.connect(extraDestination)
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
  rand: RandFn,
  extraDestination?: AudioNode | null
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
  // ピッチ係数 (Issue #131) はバンドパスとスナップの周波数へ乗算する。
  const pitch = params.pitchFactor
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
    bp.frequency.value = params.filterFreq * pitch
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
  osc.frequency.value = params.snapFreq * pitch
  const g = ctx.createGain()
  g.gain.setValueAtTime(params.snapGain, t)
  g.gain.setTargetAtTime(0, t, params.snapDecaySec / 3)

  // 開始フェーズ: 生成が全て成功してから接続・開始する。
  // 着地音と同様、開始後の失敗は SynthPartialPlaybackError に包む。
  let started = false
  try {
    out.connect(ctx.destination)
    // 録画用タップ (Issue #346): 通常出力はそのまま残し、もう 1 本だけ足す。
    if (extraDestination) out.connect(extraDestination)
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

/** 着水音を再生する (Issue #131)。 */
export function playSplash(
  ctx: AudioContext,
  params: SplashParams,
  volume: number,
  rand: RandFn,
  extraDestination?: AudioNode | null
): void {
  const out = ctx.createGain()
  out.gain.value = volume * params.gain
  const t = ctx.currentTime
  // ピッチ係数はブリップのスイープとノイズのローパスへ乗算する。
  const pitch = params.pitchFactor

  // 生成フェーズ: ブリップ (下降スイープする正弦) のノードを作る。
  const osc = ctx.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(params.startFreq * pitch, t)
  osc.frequency.exponentialRampToValueAtTime(
    Math.max(1, params.endFreq * pitch),
    t + params.durationSec
  )
  const blipGainNode = ctx.createGain()
  blipGainNode.gain.setValueAtTime(params.blipGain, t)
  // τ = duration/3 とし、durationSec 経過時点でほぼ聞こえなくなる。
  blipGainNode.gain.setTargetAtTime(0, t, params.durationSec / 3)

  // 生成フェーズ: 水しぶきノイズ (ローパスで柔らかく) のノードを作る。
  const src = ctx.createBufferSource()
  src.buffer = makeNoiseBuffer(ctx, params.noiseDurationSec, rand)
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = params.noiseLowpassHz * pitch
  const noiseGainNode = ctx.createGain()
  noiseGainNode.gain.setValueAtTime(params.noiseGain, t)
  noiseGainNode.gain.setTargetAtTime(0, t, params.noiseDurationSec / 3)

  // 開始フェーズ: 生成が全て成功してから接続・開始する。
  // 他の合成音と同様、開始後の失敗は SynthPartialPlaybackError に包む。
  let started = false
  try {
    out.connect(ctx.destination)
    // 録画用タップ (Issue #346): 通常出力はそのまま残し、もう 1 本だけ足す。
    if (extraDestination) out.connect(extraDestination)
    osc.connect(blipGainNode)
    blipGainNode.connect(out)
    osc.start(t)
    started = true
    osc.stop(t + params.durationSec * 2)
    src.connect(lp)
    lp.connect(noiseGainNode)
    noiseGainNode.connect(out)
    src.start(t)
    started = true
  } catch (e) {
    if (started) throw new SynthPartialPlaybackError(e)
    throw e
  }
}
