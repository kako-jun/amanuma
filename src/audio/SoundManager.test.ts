/**
 * SoundManager のユニットテスト (Issue #22)。
 *
 * jsdom 環境を使う。HTMLAudioElement と AudioContext を最小限モックし、
 * - ミュート状態の persist/load
 * - SFX 再生 (404 graceful)
 * - BGM 切替
 * - unlock の冪等性
 * を検証する。
 *
 * 注: 実際の音再生は jsdom では行えないので、`new Audio(...)` の呼び出しが
 * 起こったか / `play()` が呼ばれたか / volume が設定されたか、を見る。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SoundManager,
  SPLASH_SAMPLE_COUNT,
  SFX_VARIANT_COUNTS,
  type SfxKey,
} from './SoundManager'
import { PITCH_JITTER } from './sfxSynth'

// vitest の jsdom 環境では HTMLAudioElement は存在するが、play() は
// 「Not implemented」例外を投げることがある。play を no-op に差し替える。
type AudioRec = {
  src: string
  loop: boolean
  volume: number
  paused: boolean
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  addEventListener: ReturnType<typeof vi.fn>
  playbackRate?: number
  preservesPitch?: boolean
}

let created: AudioRec[] = []
let originalAudio: typeof Audio
/** MockAudio.play() の挙動 (既定は resolve)。 */
let playBehavior: () => Promise<void> = () => Promise.resolve()
/** true なら `new Audio()` が投げる。 */
let audioCtorThrows = false

function setupAudioMock(): void {
  originalAudio = globalThis.Audio
  class MockAudio {
    src: string
    loop = false
    volume = 1.0
    paused = true
    play: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    addEventListener: ReturnType<typeof vi.fn>
    constructor(src?: string) {
      if (audioCtorThrows) throw new Error('Audio unavailable')
      this.src = src ?? ''
      this.play = vi.fn(() => {
        this.paused = false
        return playBehavior()
      })
      this.pause = vi.fn(() => {
        this.paused = true
      })
      this.addEventListener = vi.fn()
      created.push(this as unknown as AudioRec)
    }
  }
  globalThis.Audio = MockAudio as unknown as typeof Audio
}

function restoreAudioMock(): void {
  globalThis.Audio = originalAudio
  created = []
  playBehavior = () => Promise.resolve()
  audioCtorThrows = false
}

describe('SoundManager', () => {
  beforeEach(() => {
    setupAudioMock()
    if (typeof localStorage !== 'undefined') {
      localStorage.clear()
    }
  })

  afterEach(() => {
    restoreAudioMock()
  })

  describe('ミュート状態', () => {
    it('既定では muted = false', () => {
      const sm = new SoundManager()
      expect(sm.isMuted()).toBe(false)
    })

    it('options.muted で初期化できる', () => {
      const sm = new SoundManager({ muted: true })
      expect(sm.isMuted()).toBe(true)
    })

    it('toggleMute() で反転する', () => {
      const sm = new SoundManager()
      sm.toggleMute()
      expect(sm.isMuted()).toBe(true)
      sm.toggleMute()
      expect(sm.isMuted()).toBe(false)
    })

    it('setMuted で同じ値なら listener は呼ばれない', () => {
      const sm = new SoundManager({ muted: false })
      const spy = vi.fn()
      sm.onMuteChange(spy)
      sm.setMuted(false)
      expect(spy).not.toHaveBeenCalled()
    })

    it('setMuted で値が変わると listener が呼ばれる', () => {
      const sm = new SoundManager({ muted: false })
      const spy = vi.fn()
      sm.onMuteChange(spy)
      sm.setMuted(true)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith(true)
    })

    it('onMuteChange の戻り値で unsubscribe できる', () => {
      const sm = new SoundManager()
      const spy = vi.fn()
      const off = sm.onMuteChange(spy)
      off()
      sm.toggleMute()
      expect(spy).not.toHaveBeenCalled()
    })
  })

  describe('永続化', () => {
    it('persist → loadPersisted でミュート状態が復元される', () => {
      const a = new SoundManager()
      a.toggleMute() // muted = true, 自動 persist
      const b = new SoundManager()
      b.loadPersisted()
      expect(b.isMuted()).toBe(true)
    })

    it('localStorage が空なら loadPersisted は no-op', () => {
      const sm = new SoundManager({ muted: false })
      sm.loadPersisted()
      expect(sm.isMuted()).toBe(false)
    })

    it('persist は muted=false を 0 として書き込む', () => {
      const sm = new SoundManager({ muted: true })
      sm.setMuted(false)
      expect(localStorage.getItem('amanuma:muted')).toBe('0')
    })
  })

  describe('playSfx', () => {
    it('未ミュート時は Audio を生成して play する', () => {
      const sm = new SoundManager()
      sm.playSfx('block-land')
      expect(created.length).toBe(1)
      expect(created[0].src).toContain('block-land.ogg')
      expect(created[0].play).toHaveBeenCalledTimes(1)
    })

    it('ミュート時は何もしない', () => {
      const sm = new SoundManager({ muted: true })
      sm.playSfx('block-land')
      expect(created.length).toBe(0)
    })

    it('volume は sfxVolume が適用される', () => {
      const sm = new SoundManager({ sfxVolume: 0.5 })
      sm.playSfx('block-clear')
      expect(created[0].volume).toBeCloseTo(0.5)
    })

    it('error イベントを listen して 404 を黙殺する', () => {
      const sm = new SoundManager()
      sm.playSfx('ui-select')
      expect(created[0].addEventListener).toHaveBeenCalled()
      const calls = created[0].addEventListener.mock.calls
      expect(calls.some(c => c[0] === 'error')).toBe(true)
    })
  })

  describe('playBgm', () => {
    it('未ミュート時は新規 Audio で loop=true で play する', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-title')
      expect(created.length).toBe(1)
      expect(created[0].src).toContain('bgm-title.ogg')
      expect(created[0].loop).toBe(true)
      expect(created[0].play).toHaveBeenCalledTimes(1)
    })

    it('loop=false も渡せる', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-result', { loop: false })
      expect(created[0].loop).toBe(false)
    })

    it('同じ key を 2 度呼んでも 2 個目は作らない', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-game')
      sm.playBgm('bgm-game')
      expect(created.length).toBe(1)
    })

    it('異なる key を呼ぶと前を pause して新規を生成する', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-title')
      const first = created[0]
      sm.playBgm('bgm-game')
      expect(created.length).toBe(2)
      expect(first.pause).toHaveBeenCalled()
    })

    it('getCurrentBgmKey が現在の key を返す', () => {
      const sm = new SoundManager()
      expect(sm.getCurrentBgmKey()).toBeNull()
      sm.playBgm('bgm-title')
      expect(sm.getCurrentBgmKey()).toBe('bgm-title')
    })

    it('ミュート中は currentBgm を差し替えるが play は呼ばない', () => {
      const sm = new SoundManager({ muted: true })
      sm.playBgm('bgm-title')
      expect(created.length).toBe(1)
      expect(created[0].play).not.toHaveBeenCalled()
      expect(sm.getCurrentBgmKey()).toBe('bgm-title')
    })

    it('setMuted(false) でミュート解除すると play される', () => {
      const sm = new SoundManager({ muted: true })
      sm.playBgm('bgm-title')
      const bgm = created[0]
      sm.setMuted(false)
      expect(bgm.play).toHaveBeenCalled()
    })

    it('setMuted(true) で BGM が pause される', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-title')
      const bgm = created[0]
      sm.setMuted(true)
      expect(bgm.pause).toHaveBeenCalled()
    })
  })

  describe('stopBgm', () => {
    it('fadeMs=0 で即時停止し currentBgmKey を null にする', () => {
      const sm = new SoundManager()
      sm.playBgm('bgm-title')
      const bgm = created[0]
      sm.stopBgm()
      expect(bgm.pause).toHaveBeenCalled()
      expect(sm.getCurrentBgmKey()).toBeNull()
    })
  })

  describe('unlock', () => {
    it('複数回呼んでも 1 度だけ AudioContext を作る', () => {
      const sm = new SoundManager()
      sm.unlock()
      sm.unlock()
      sm.unlock()
      // AudioContext は jsdom には実装されていないかもしれないが、
      // 例外が漏れずに動くこと自体を確認する。
      expect(true).toBe(true)
    })

    it('unlock 後にミュート中 BGM の再試行は行わない', () => {
      const sm = new SoundManager({ muted: true })
      sm.playBgm('bgm-title')
      const bgm = created[0]
      sm.unlock()
      expect(bgm.play).not.toHaveBeenCalled()
    })
  })
})

/**
 * 合成 SFX の統合テスト (Issue #106)。
 *
 * AudioContext を最小限モックし、block-land / block-clear が ogg ファイル
 * ではなく WebAudio 合成で鳴ること、注入した乱数で音程が変わること、
 * 他キーは従来通りファイル再生であることを検証する。
 */
describe('SoundManager 合成 SFX (Issue #106)', () => {
  interface OscRec {
    type: string
    frequency: {
      value: number
      setValueAtTime: ReturnType<typeof vi.fn>
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>
    }
  }
  interface CtxRec {
    oscillators: OscRec[]
    bufferSources: unknown[]
  }
  let ctxInstances: CtxRec[] = []
  let originalAudioContext: unknown

  class MockAudioContext {
    currentTime = 0
    sampleRate = 48000
    state = 'running'
    destination = {}
    oscillators: OscRec[] = []
    bufferSources: unknown[] = []
    constructor() {
      ctxInstances.push(this)
    }
    resume(): Promise<void> {
      return Promise.resolve()
    }
    close(): Promise<void> {
      return Promise.resolve()
    }
    createOscillator(): unknown {
      const osc = {
        type: 'sine',
        frequency: {
          value: 0,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }
      this.oscillators.push(osc)
      return osc
    }
    createGain(): unknown {
      return {
        gain: {
          value: 0,
          setValueAtTime: vi.fn(),
          setTargetAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }
    }
    createBufferSource(): unknown {
      const src = { buffer: null, connect: vi.fn(), start: vi.fn() }
      this.bufferSources.push(src)
      return src
    }
    createBuffer(
      _channels: number,
      len: number
    ): { getChannelData: () => Float32Array } {
      return { getChannelData: () => new Float32Array(len) }
    }
    createBiquadFilter(): unknown {
      return {
        type: 'lowpass',
        frequency: { value: 0 },
        Q: { value: 0 },
        connect: vi.fn(),
      }
    }
  }

  beforeEach(() => {
    setupAudioMock()
    ctxInstances = []
    originalAudioContext = (window as unknown as { AudioContext?: unknown })
      .AudioContext
    ;(window as unknown as { AudioContext: unknown }).AudioContext =
      MockAudioContext
  })

  afterEach(() => {
    restoreAudioMock()
    ;(window as unknown as { AudioContext?: unknown }).AudioContext =
      originalAudioContext
  })

  it('block-land は Audio 要素を作らず WebAudio 合成で鳴る', () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-land')
    expect(created.length).toBe(0)
    expect(ctxInstances.length).toBe(1)
    // 主打撃 3 パーシャル + 副打撃 3 パーシャル。
    const oscs = ctxInstances[0].oscillators
    expect(oscs.length).toBe(6)
    // rand = 0 → バリアント 0 の基本周波数 2400Hz にピッチ下限
    // (1 − PITCH_JITTER, Issue #131) が掛かり、比 1 / 2.76 / 5.40。
    const pitched = 2400 * (1 - PITCH_JITTER)
    expect(oscs[0].frequency.value).toBeCloseTo(pitched)
    expect(oscs[1].frequency.value).toBeCloseTo(pitched * 2.76)
    expect(oscs[2].frequency.value).toBeCloseTo(pitched * 5.4)
  })

  it('block-land は注入乱数で毎回の音程が変わる', () => {
    const a = new SoundManager({ random: () => 0 })
    a.playSfx('block-land')
    const b = new SoundManager({ random: () => 0.5 })
    b.playSfx('block-land')
    const freqA = ctxInstances[0].oscillators[0].frequency.value
    const freqB = ctxInstances[1].oscillators[0].frequency.value
    // rand = 0 はピッチ下限が掛かる。rand = 0.5 はバリアント 1 の
    // 中間値 2850Hz でピッチ係数ちょうど 1。
    expect(freqA).toBeCloseTo(2400 * (1 - PITCH_JITTER))
    expect(freqB).toBeCloseTo(2850)
    expect(freqA).not.toBe(freqB)
  })

  it('block-clear はノイズバースト主体で鳴り、Audio 要素は作らない', () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-clear')
    expect(created.length).toBe(0)
    const ctx = ctxInstances[0]
    // 主バースト + 追随バースト = ノイズ 2 本、スナップの正弦 1 本。
    expect(ctx.bufferSources.length).toBe(2)
    expect(ctx.oscillators.length).toBe(1)
    // rand = 0 → スナップ 1600Hz にピッチ下限 (1 − PITCH_JITTER) が掛かる。
    expect(ctx.oscillators[0].frequency.value).toBeCloseTo(
      1600 * (1 - PITCH_JITTER)
    )
  })

  it('block-splash は合成ではなく実音サンプルを Audio 要素で鳴らす (Issue #165)', () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-splash')
    expect(created.length).toBe(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
    // 正常に鳴るなら合成は使わない (AudioContext も作らない)。
    expect(ctxInstances.length).toBe(0)
  })

  it('ミュート時は合成も鳴らない (AudioContext 自体を作らない)', () => {
    const sm = new SoundManager({ muted: true, random: () => 0 })
    sm.playSfx('block-land')
    sm.playSfx('block-clear')
    sm.playSfx('block-splash')
    expect(ctxInstances.length).toBe(0)
    expect(created.length).toBe(0)
  })

  it('合成対象外のキーは AudioContext があっても従来通りファイル再生', () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('ui-select')
    expect(created.length).toBe(1)
    expect(created[0].src).toContain('ui-select.ogg')
    expect(ctxInstances.length).toBe(0)
  })

  it('連続再生でも AudioContext は 1 個を使い回す', () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-land')
    sm.playSfx('block-clear')
    sm.playSfx('block-land')
    expect(ctxInstances.length).toBe(1)
  })
})

/**
 * 合成 SFX のフォールバック / 音量 / ライフサイクル追加観点 (Issue #106)。
 *
 * ゲイン値と接続先まで記録するモックで、sfxVolume の伝播、AudioContext
 * 不在・生成失敗・再生途中失敗時のファイルフォールバック、suspended の
 * resume、unlock との相互作用、同一マネージャ内のバリエーションを固定する。
 */
describe('SoundManager 合成 SFX フォールバック等 (#106 追加観点)', () => {
  interface GainRec {
    gain: { value: number }
    connect: ReturnType<typeof vi.fn>
  }
  interface OscRec2 {
    frequency: { value: number }
    start: ReturnType<typeof vi.fn>
  }
  interface RichCtx {
    gains: GainRec[]
    oscillators: OscRec2[]
    bufferSources: unknown[]
    resume: ReturnType<typeof vi.fn>
    state: string
  }
  let richInstances: RichCtx[] = []
  let savedAudioContext: unknown
  let savedWebkitAudioContext: unknown

  function makeRichContextClass(
    opts: {
      state?: string
      resumeImpl?: () => Promise<void>
      throwOnOscillator?: boolean
      throwOnBufferSource?: boolean
      throwOnOscStartAtIndex?: number
    } = {}
  ): new () => RichCtx {
    return class RichAudioContext {
      currentTime = 0
      sampleRate = 48000
      state = opts.state ?? 'running'
      destination = { kind: 'destination' }
      gains: GainRec[] = []
      oscillators: OscRec2[] = []
      bufferSources: unknown[] = []
      resume: ReturnType<typeof vi.fn> = vi.fn(
        opts.resumeImpl ?? (() => Promise.resolve())
      )
      constructor() {
        richInstances.push(this as unknown as RichCtx)
      }
      close(): Promise<void> {
        return Promise.resolve()
      }
      createOscillator(): unknown {
        if (opts.throwOnOscillator) throw new Error('oscillator unavailable')
        const idx = this.oscillators.length
        const osc = {
          type: 'sine',
          frequency: { value: 0 },
          connect: vi.fn(),
          start: vi.fn(() => {
            if (opts.throwOnOscStartAtIndex === idx) {
              throw new Error('oscillator start failed')
            }
          }),
          stop: vi.fn(),
        }
        this.oscillators.push(osc)
        return osc
      }
      createGain(): unknown {
        const node: GainRec = {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            setTargetAtTime: vi.fn(),
          } as GainRec['gain'],
          connect: vi.fn(),
        }
        this.gains.push(node)
        return node
      }
      createBufferSource(): unknown {
        if (opts.throwOnBufferSource)
          throw new Error('buffer source unavailable')
        const src = { buffer: null, connect: vi.fn(), start: vi.fn() }
        this.bufferSources.push(src)
        return src
      }
      createBuffer(
        _channels: number,
        len: number
      ): { getChannelData: () => Float32Array } {
        return { getChannelData: () => new Float32Array(len) }
      }
      createBiquadFilter(): unknown {
        return {
          type: 'lowpass',
          frequency: { value: 0 },
          Q: { value: 0 },
          connect: vi.fn(),
        }
      }
    } as unknown as new () => RichCtx
  }

  function setContexts(ac: unknown, webkit: unknown): void {
    const w = window as unknown as Record<string, unknown>
    if (ac === undefined) delete w.AudioContext
    else w.AudioContext = ac
    if (webkit === undefined) delete w.webkitAudioContext
    else w.webkitAudioContext = webkit
  }

  beforeEach(() => {
    setupAudioMock()
    richInstances = []
    const w = window as unknown as Record<string, unknown>
    savedAudioContext = w.AudioContext
    savedWebkitAudioContext = w.webkitAudioContext
  })

  afterEach(() => {
    restoreAudioMock()
    setContexts(savedAudioContext, savedWebkitAudioContext)
  })

  it('観点13: sfxVolume が合成マスターゲインへ届く (0.5 × gain 0.85 = 0.425)', () => {
    setContexts(makeRichContextClass(), undefined)
    const sm = new SoundManager({ sfxVolume: 0.5, random: () => 0 })
    sm.playSfx('block-land')
    expect(richInstances).toHaveLength(1)
    const master = richInstances[0].gains[0]
    expect(master.gain.value).toBeCloseTo(0.425, 12)
    expect(master.connect).toHaveBeenCalledWith(
      (richInstances[0] as unknown as { destination: unknown }).destination
    )
    // volume = 0 ではマスターゲイン 0 (ノードは作られるが無音)。
    const sm0 = new SoundManager({ sfxVolume: 0, random: () => 0 })
    sm0.playSfx('block-land')
    expect(richInstances[1].gains[0].gain.value).toBe(0)
    // 範囲外のコンストラクタ音量は clamp01 されてから合成へ渡る。
    const smOver = new SoundManager({ sfxVolume: 2, random: () => 0 })
    smOver.playSfx('block-land')
    expect(richInstances[2].gains[0].gain.value).toBeCloseTo(0.85, 12)
    const smUnder = new SoundManager({ sfxVolume: -1, random: () => 0 })
    smUnder.playSfx('block-clear')
    expect(richInstances[3].gains[0].gain.value).toBe(0)
  })

  it('観点14: AudioContext が無い環境では ogg ファイル再生へフォールバックする', () => {
    setContexts(undefined, undefined)
    const sm = new SoundManager({ sfxVolume: 0.5, random: () => 0 })
    sm.playSfx('block-land')
    sm.playSfx('block-clear')
    expect(created).toHaveLength(2)
    expect(created[0].src).toBe('/sounds/block-land.ogg')
    expect(created[1].src).toBe('/sounds/block-clear.ogg')
    expect(created[0].volume).toBeCloseTo(0.5)
    expect(created[1].volume).toBeCloseTo(0.5)
    expect(created[0].play).toHaveBeenCalledTimes(1)
    expect(created[1].play).toHaveBeenCalledTimes(1)
    expect(richInstances).toHaveLength(0)
  })

  it('観点14b: webkitAudioContext だけがある環境では合成経路が使われる', () => {
    setContexts(undefined, makeRichContextClass())
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-land')
    expect(created).toHaveLength(0)
    expect(richInstances).toHaveLength(1)
    expect(richInstances[0].oscillators.length).toBe(6)
  })

  it('観点15: AudioContext 生成が投げるとファイルへ落ち、次回は生成を再試行する', () => {
    let attempts = 0
    class ThrowingContext {
      constructor() {
        attempts++
        throw new Error('AudioContext unavailable')
      }
    }
    setContexts(ThrowingContext, undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-land')
    expect(attempts).toBe(1)
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('block-land.ogg')
    // 失敗はキャッシュされない: 次の再生でもう一度生成を試みる。
    sm.playSfx('block-clear')
    expect(attempts).toBe(2)
    expect(created).toHaveLength(2)
    expect(created[1].src).toContain('block-clear.ogg')
    // 後から生成できるようになれば合成へ復帰する。
    setContexts(makeRichContextClass(), undefined)
    sm.playSfx('block-land')
    expect(richInstances).toHaveLength(1)
    expect(richInstances[0].oscillators.length).toBe(6)
    expect(created).toHaveLength(2)
  })

  it('観点16: 再生途中で createOscillator が投げても同じ呼出内でファイルへ落ち、例外は漏れない', () => {
    setContexts(makeRichContextClass({ throwOnOscillator: true }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-land')).not.toThrow()
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('block-land.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
  })

  it('観点16b: block-clear で createBufferSource が投げてもファイルへ落ちる', () => {
    setContexts(makeRichContextClass({ throwOnBufferSource: true }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-clear')).not.toThrow()
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('block-clear.ogg')
  })

  it('観点17: suspended な context では resume() を呼ぶが、拒否されればノードをスケジュールせずファイルへ落ちる', async () => {
    // 旧契約 (resume 拒否でもノードをスケジュールする) は破棄した:
    // suspended のままスケジュールすると、凍った currentTime に溜まった
    // ノードが後から一斉に鳴ってしまうため、合成は失敗扱いにして
    // ファイル再生にフォールバックするのが新しい契約。
    setContexts(
      makeRichContextClass({
        state: 'suspended',
        resumeImpl: () => Promise.reject(new Error('resume denied')),
      }),
      undefined
    )
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-land')).not.toThrow()
    const ctx = richInstances[0]
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    // suspended のままではノードはスケジュールされない。
    expect(ctx.oscillators.length).toBe(0)
    expect(ctx.bufferSources.length).toBe(0)
    // 代わりにファイル再生へフォールバックする。
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('block-land.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
    // suspended のまま 2 回目を再生すると resume は再度呼ばれ、再度ファイルへ落ちる。
    sm.playSfx('block-land')
    expect(ctx.resume).toHaveBeenCalledTimes(2)
    expect(ctx.oscillators.length).toBe(0)
    expect(created).toHaveLength(2)
    // resume の拒否は飲み込まれる (未処理拒否があれば Vitest が検出する)。
    await Promise.resolve()
    await Promise.resolve()
  })

  it('観点17b: interrupted な context は suspended と同様に扱う (resume 試行・ノード無し・ファイルへ落ちる)', async () => {
    // iOS Safari の 'interrupted' でも、凍った currentTime へノードを
    // スケジュールすると後から一斉に鳴るため、suspended と同じ契約にする。
    setContexts(
      makeRichContextClass({
        state: 'interrupted',
        resumeImpl: () => Promise.reject(new Error('resume denied')),
      }),
      undefined
    )
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-land')).not.toThrow()
    const ctx = richInstances[0]
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    expect(ctx.oscillators.length).toBe(0)
    expect(ctx.bufferSources.length).toBe(0)
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('block-land.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    await Promise.resolve()
  })

  it('観点17c: resume() が同期的に投げても unlock() は投げず BGM 再試行が走り、playSfx も投げない', () => {
    setContexts(
      makeRichContextClass({
        state: 'suspended',
        resumeImpl: () => {
          throw new Error('sync resume throw')
        },
      }),
      undefined
    )
    const sm = new SoundManager({ random: () => 0 })
    sm.playBgm('bgm-title')
    const bgm = created[0]
    expect(bgm.play).toHaveBeenCalledTimes(1)
    bgm.paused = true
    // resume の同期 throw が ensureContext から漏れると、unlock の
    // BGM 再試行まで巻き添えで止まってしまう。
    expect(() => sm.unlock()).not.toThrow()
    expect(bgm.play).toHaveBeenCalledTimes(2)
    // 合成キーでも同期 throw は漏れず、ファイル再生へフォールバックする。
    expect(() => sm.playSfx('block-land')).not.toThrow()
    expect(created).toHaveLength(2)
    expect(created[1].src).toContain('block-land.ogg')
    expect(created[1].play).toHaveBeenCalledTimes(1)
  })

  it('観点17d: 後続ボイスの start() が投げても、先行ボイスが鳴り始めていればファイルへ落とさない (二重再生防止)', () => {
    // 主打撃 2 本目 (index 1) の start が失敗する。1 本目は開始済みなので
    // 合成は再生済み扱いにし、ファイル Audio は作らない。
    setContexts(makeRichContextClass({ throwOnOscStartAtIndex: 1 }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-land')).not.toThrow()
    const ctx = richInstances[0]
    expect(ctx.oscillators.length).toBeGreaterThan(1)
    expect(ctx.oscillators[0].start).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(0)
  })

  it('観点18: unlock と合成再生は context を 1 個に共有し、生成失敗でも unlock は投げない', () => {
    setContexts(makeRichContextClass(), undefined)
    const a = new SoundManager({ random: () => 0 })
    a.unlock()
    a.playSfx('block-land')
    expect(richInstances).toHaveLength(1)

    const b = new SoundManager({ random: () => 0 })
    b.playSfx('block-land')
    b.unlock()
    expect(richInstances).toHaveLength(2) // b 用の 1 個だけが増える

    class ThrowingContext {
      constructor() {
        throw new Error('no context')
      }
    }
    setContexts(ThrowingContext, undefined)
    const c = new SoundManager()
    expect(() => c.unlock()).not.toThrow()
  })

  it('観点18b: 合成再生が先に context を作った後でも unlock() が resume と BGM 再試行を行い、context は増えない', () => {
    setContexts(makeRichContextClass({ state: 'suspended' }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    // 先に BGM を開始するが、オートプレイ拒否で paused のまま残る想定。
    sm.playBgm('bgm-title')
    const bgm = created[0]
    expect(bgm.play).toHaveBeenCalledTimes(1)
    bgm.paused = true
    // 合成再生が context を先に作る (suspended なので resume が 1 回試みられ、
    // 合成自体はファイルへフォールバックする)。
    sm.playSfx('block-land')
    expect(richInstances).toHaveLength(1)
    const ctx = richInstances[0]
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    // その後の unlock() でも context は使い回され、resume が再試行され、
    // paused な BGM の再生も再試行される (旧実装はここで early-return していた)。
    sm.unlock()
    expect(richInstances).toHaveLength(1)
    expect(ctx.resume).toHaveBeenCalledTimes(2)
    expect(bgm.play).toHaveBeenCalledTimes(2)
  })

  it('観点19: context 生成後にミュートすると、それ以降の合成再生はノードを作らない', () => {
    setContexts(makeRichContextClass(), undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-land')
    expect(richInstances[0].oscillators.length).toBe(6)
    sm.setMuted(true)
    sm.playSfx('block-land')
    sm.playSfx('block-clear')
    expect(richInstances).toHaveLength(1)
    expect(richInstances[0].oscillators.length).toBe(6)
    expect(created).toHaveLength(0)
  })

  it('観点20: 同一マネージャでも連続する着地音はシード付き乱数で周波数が変わる', () => {
    setContexts(makeRichContextClass(), undefined)
    let s = 42 >>> 0
    const lcg = (): number => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 0x100000000
    }
    const sm = new SoundManager({ random: lcg })
    sm.playSfx('block-land')
    sm.playSfx('block-land')
    const oscs = richInstances[0].oscillators
    expect(oscs).toHaveLength(12)
    expect(oscs[6].frequency.value).not.toBe(oscs[0].frequency.value)
    // 再生周波数 = 基本周波数 (2400〜3300) × ピッチ係数 (Issue #131)。
    const lo = 2400 * (1 - PITCH_JITTER)
    const hi = 3300 * (1 + PITCH_JITTER)
    expect(oscs[0].frequency.value).toBeGreaterThanOrEqual(lo)
    expect(oscs[0].frequency.value).toBeLessThan(hi)
    expect(oscs[6].frequency.value).toBeGreaterThanOrEqual(lo)
    expect(oscs[6].frequency.value).toBeLessThan(hi)
  })

  it('観点21: 既定 RNG (Math.random) でも両合成キーがエラーなく鳴る', () => {
    setContexts(makeRichContextClass(), undefined)
    const sm = new SoundManager()
    expect(() => {
      sm.playSfx('block-land')
      sm.playSfx('block-clear')
    }).not.toThrow()
    expect(created).toHaveLength(0)
    expect(richInstances[0].oscillators.length).toBeGreaterThan(0)
    expect(richInstances[0].bufferSources.length).toBeGreaterThan(0)
  })

  it('観点22: 高速な連鎖消去 ×5 は共有 context 上に独立したバースト集合を作る', () => {
    setContexts(makeRichContextClass(), undefined)
    const sm = new SoundManager({ random: () => 0.25 })
    for (let i = 0; i < 5; i++) sm.playSfx('block-clear')
    expect(richInstances).toHaveLength(1)
    const ctx = richInstances[0]
    // 1 回あたりノイズバースト 2 本 + スナップ osc 1 本。
    expect(ctx.bufferSources).toHaveLength(10)
    expect(ctx.oscillators).toHaveLength(5)
    expect(created).toHaveLength(0)
    // context があっても合成対象外キー (chain-up) は従来通りファイル再生。
    sm.playSfx('chain-up')
    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('chain-up.ogg')
    expect(ctx.bufferSources).toHaveLength(10)
  })
})

/**
 * 着水音の SoundManager 統合追加観点 (Issue #131 テスト設計、#165 で
 * 実音サンプル再生に追随)。
 *
 * 合成ノードの記録ができるモックで、サンプルの選択とピッチ倍率 (観点37)、
 * 共有ストリーム (観点38)、音量 0 / 0.5 (観点43 残り)、失敗時の合成
 * フォールバックと二重再生防止 (観点47・48)、既定 RNG と context 再利用
 * (観点49 残り) を固定する。
 */
describe('SoundManager 着水音の追加観点 (#131)', () => {
  interface GainRec {
    gain: {
      value: number
      setValueAtTime: ReturnType<typeof vi.fn>
      setTargetAtTime: ReturnType<typeof vi.fn>
    }
    connect: ReturnType<typeof vi.fn>
  }
  interface OscRec {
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
  interface SrcRec {
    buffer: unknown
    connect: ReturnType<typeof vi.fn>
    start: ReturnType<typeof vi.fn>
  }
  interface SplashCtx {
    gains: GainRec[]
    oscillators: OscRec[]
    bufferSources: SrcRec[]
    resume: ReturnType<typeof vi.fn>
    state: string
  }
  let instances: SplashCtx[] = []
  let savedAudioContext: unknown
  let savedWebkitAudioContext: unknown

  function lcg(seed: number): () => number {
    let s = seed >>> 0
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 0x100000000
    }
  }

  function makeCtxClass(
    opts: {
      state?: string
      throwOnBufferSource?: boolean
      throwOnSrcStart?: boolean
    } = {}
  ): new () => SplashCtx {
    return class MockSplashContext {
      currentTime = 0
      sampleRate = 48000
      state = opts.state ?? 'running'
      destination = { kind: 'destination' }
      gains: GainRec[] = []
      oscillators: OscRec[] = []
      bufferSources: SrcRec[] = []
      resume: ReturnType<typeof vi.fn> = vi.fn(() => Promise.resolve())
      constructor() {
        instances.push(this as unknown as SplashCtx)
      }
      close(): Promise<void> {
        return Promise.resolve()
      }
      createGain(): GainRec {
        const node: GainRec = {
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
      createOscillator(): OscRec {
        const node: OscRec = {
          type: 'sine',
          frequency: {
            value: 0,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        this.oscillators.push(node)
        return node
      }
      createBufferSource(): SrcRec {
        if (opts.throwOnBufferSource) {
          throw new Error('buffer source unavailable')
        }
        const node: SrcRec = {
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(() => {
            if (opts.throwOnSrcStart) {
              throw new Error('buffer source start failed')
            }
          }),
        }
        this.bufferSources.push(node)
        return node
      }
      createBuffer(
        _channels: number,
        len: number
      ): { getChannelData: () => Float32Array } {
        return { getChannelData: () => new Float32Array(len) }
      }
      createBiquadFilter(): unknown {
        return {
          type: 'lowpass',
          frequency: { value: 0 },
          Q: { value: 0 },
          connect: vi.fn(),
        }
      }
    } as unknown as new () => SplashCtx
  }

  function setContexts(ac: unknown, webkit: unknown): void {
    const w = window as unknown as Record<string, unknown>
    if (ac === undefined) delete w.AudioContext
    else w.AudioContext = ac
    if (webkit === undefined) delete w.webkitAudioContext
    else w.webkitAudioContext = webkit
  }

  beforeEach(() => {
    setupAudioMock()
    instances = []
    const w = window as unknown as Record<string, unknown>
    savedAudioContext = w.AudioContext
    savedWebkitAudioContext = w.webkitAudioContext
  })

  afterEach(() => {
    restoreAudioMock()
    setContexts(savedAudioContext, savedWebkitAudioContext)
  })

  it('観点37 (i): 着水サンプルは注入乱数で 3 本から選ばれ、ピッチ倍率は ±PITCH_JITTER 内で再生ごとに変わる (#165)', () => {
    setContexts(makeCtxClass(), undefined)
    // 乱数 2 回消費 = [バリアント選択, ピッチ]。0 → 1 本目・下限。
    // 0.5 → 2 本目 (index 1)・ちょうど 1.0。0.999 → 3 本目・上限直下。
    const seqs: Array<[number, number]> = [
      [0, 0],
      [0.5, 0.5],
      [0.999, 0.999],
    ]
    const expectSrc = [1, 2, 3]
    seqs.forEach(([a, b], i) => {
      const q = [a, b]
      const sm = new SoundManager({ random: () => q.shift() ?? 0 })
      sm.playSfx('block-splash')
      expect(created[i].src).toBe(`/sounds/block-splash-${expectSrc[i]}.ogg`)
    })
    expect(SPLASH_SAMPLE_COUNT).toBe(3)
    expect(created[0].playbackRate).toBeCloseTo(1 - PITCH_JITTER, 12)
    expect(created[1].playbackRate).toBeCloseTo(1, 12)
    expect(created[2].playbackRate).toBeGreaterThan(1 + PITCH_JITTER - 0.001)
    expect(created[2].playbackRate).toBeLessThan(1 + PITCH_JITTER)
    // ピッチが変わる形 (速度だけでなく preservesPitch を切る)。
    for (const a of created) expect(a.preservesPitch).toBe(false)
    expect(instances).toHaveLength(0)
  })

  it('観点37 (i-b): 連続再生で全ピッチ倍率が帯域内に収まり、3 本とも選ばれうる', () => {
    setContexts(makeCtxClass(), undefined)
    const sm = new SoundManager({ random: lcg(12345) })
    for (let i = 0; i < 60; i++) sm.playSfx('block-splash')
    expect(created).toHaveLength(60)
    const srcs = new Set(created.map(a => a.src))
    expect(srcs).toEqual(
      new Set([1, 2, 3].map(n => `/sounds/block-splash-${n}.ogg`))
    )
    for (const a of created) {
      expect(a.playbackRate).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
      expect(a.playbackRate).toBeLessThan(1 + PITCH_JITTER)
    }
    expect(new Set(created.map(a => a.playbackRate)).size).toBeGreaterThan(1)
  })

  it('観点37 (ii): 連続する block-clear はスナップ周波数が変わり、帯域内に収まる', () => {
    setContexts(makeCtxClass(), undefined)
    const sm = new SoundManager({ random: lcg(12345) })
    sm.playSfx('block-clear')
    sm.playSfx('block-clear')
    expect(instances).toHaveLength(1)
    expect(created).toHaveLength(0)
    const oscs = instances[0].oscillators
    // crack は 1 回あたりスナップ osc 1 本。
    expect(oscs).toHaveLength(2)
    const freqs = oscs.map(o => o.frequency.value)
    expect(freqs[1]).not.toBe(freqs[0])
    for (const f of freqs) {
      expect(f).toBeGreaterThanOrEqual(1600 * (1 - PITCH_JITTER))
      expect(f).toBeLessThan(2200 * (1 + PITCH_JITTER))
    }
  })

  it('観点38: 1 本の共有ストリームで land → crack → splash → land が単一 context に合成ノードを作り (splash はサンプル再生)、2 回の land は周波数が違う', () => {
    setContexts(makeCtxClass(), undefined)
    const sm = new SoundManager({ random: lcg(999) })
    expect(() => {
      sm.playSfx('block-land')
      sm.playSfx('block-clear')
      sm.playSfx('block-splash')
      sm.playSfx('block-land')
    }).not.toThrow()
    expect(instances).toHaveLength(1)
    const ctx = instances[0]
    // splash は合成を使わず Audio 要素で鳴る (Issue #165)。
    expect(created).toHaveLength(1)
    // osc: land 6 + crack スナップ 1 + land 6。
    expect(ctx.oscillators).toHaveLength(13)
    // ノイズ: land クリック 1 + crack バースト 2 + land 1。
    expect(ctx.bufferSources).toHaveLength(4)
    // 2 回目の land の主打撃 (index 7) は 1 回目 (index 0) と周波数が違う。
    expect(ctx.oscillators[7].frequency.value).not.toBe(
      ctx.oscillators[0].frequency.value
    )
  })

  it('観点43 (残り): splash は sfxVolume を Audio の volume にそのまま渡す (0 でも 0.5 でも要素は作られる)', () => {
    const sm0 = new SoundManager({ sfxVolume: 0, random: () => 0 })
    sm0.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].volume).toBe(0)
    expect(created[0].play).toHaveBeenCalledTimes(1)

    const smHalf = new SoundManager({ sfxVolume: 0.5, random: () => 0 })
    smHalf.playSfx('block-splash')
    expect(created).toHaveLength(2)
    expect(created[1].volume).toBeCloseTo(0.5, 12)
  })

  /** Audio 要素の 'error' リスナを取り出して呼ぶ。 */
  function fireError(a: AudioRec): void {
    const call = a.addEventListener.mock.calls.find(c => c[0] === 'error')
    expect(call).toBeDefined()
    ;(call![1] as () => void)()
  }

  it('観点47 (i): 404・デコード失敗 (error イベント) で合成にフォールバックし、2 回目の error や play reject でも二重に鳴らない (#165)', async () => {
    setContexts(makeCtxClass(), undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.playSfx('block-splash')
    expect(instances).toHaveLength(0)
    expect(() => fireError(created[0])).not.toThrow()
    expect(instances).toHaveLength(1)
    expect(instances[0].oscillators).toHaveLength(1)
    expect(instances[0].bufferSources).toHaveLength(1)
    // 再度 error が来ても合成は 1 回のまま。
    fireError(created[0])
    expect(instances[0].oscillators).toHaveLength(1)

    // error → play reject の両方が来る場合も合成は 1 回。
    playBehavior = () => Promise.reject(new Error('NotSupportedError'))
    const sm2 = new SoundManager({ random: () => 0 })
    sm2.playSfx('block-splash')
    fireError(created[1])
    await Promise.resolve()
    await Promise.resolve()
    expect(instances).toHaveLength(2)
    expect(instances[1].oscillators).toHaveLength(1)
  })

  it('観点47 (ii): autoplay 拒否など play() の reject で合成にフォールバックし、未処理 rejection を出さない (#165)', async () => {
    setContexts(makeCtxClass(), undefined)
    playBehavior = () => Promise.reject(new Error('NotAllowedError'))
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-splash')).not.toThrow()
    await Promise.resolve()
    await Promise.resolve()
    expect(created).toHaveLength(1)
    expect(instances).toHaveLength(1)
    expect(instances[0].oscillators).toHaveLength(1)
    expect(instances[0].bufferSources).toHaveLength(1)
  })

  it('観点47 (iii): play() が同期 throw / new Audio が throw / Audio 不在でも落ちず合成にフォールバックする (#165)', () => {
    setContexts(makeCtxClass(), undefined)
    playBehavior = () => {
      throw new Error('sync throw')
    }
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.playSfx('block-splash')).not.toThrow()
    expect(instances).toHaveLength(1)
    expect(instances[0].oscillators).toHaveLength(1)

    playBehavior = () => Promise.resolve()
    audioCtorThrows = true
    expect(() => sm.playSfx('block-splash')).not.toThrow()
    expect(instances[0].oscillators).toHaveLength(2)
    audioCtorThrows = false

    const saved = globalThis.Audio
    // @ts-expect-error Audio 不在環境を再現
    delete globalThis.Audio
    try {
      expect(() => sm.playSfx('block-splash')).not.toThrow()
    } finally {
      globalThis.Audio = saved
    }
    expect(instances[0].oscillators).toHaveLength(3)
  })

  it('観点48: AudioContext 不在・suspended でフォールバック先が鳴らせなくても例外は出ない (無音) — 旧 block-splash.ogg へは落ちない (#165)', () => {
    // AudioContext が作れない環境。
    setContexts(undefined, undefined)
    playBehavior = () => Promise.reject(new Error('NotAllowedError'))
    const smNoCtx = new SoundManager({ random: () => 0 })
    expect(() => {
      smNoCtx.playSfx('block-splash')
      fireError(created[0])
    }).not.toThrow()
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')

    // suspended のまま resume しても running にならない context。
    setContexts(makeCtxClass({ state: 'suspended' }), undefined)
    const smSuspended = new SoundManager({ random: () => 0 })
    smSuspended.playSfx('block-splash')
    expect(() => fireError(created[1])).not.toThrow()
    expect(instances).toHaveLength(1)
    // 凍った currentTime へはノードをスケジュールしない。
    expect(instances[0].oscillators).toHaveLength(0)
    expect(created).toHaveLength(2)
  })

  it('観点49 (残り): 既定 RNG (Math.random) でも block-splash がエラーなくサンプル再生され、splash を含む連続再生でも context は land / clear 用に 1 個', () => {
    setContexts(makeCtxClass(), undefined)
    const sm = new SoundManager()
    expect(() => sm.playSfx('block-splash')).not.toThrow()
    expect(created).toHaveLength(1)
    expect(created[0].src).toMatch(/^\/sounds\/block-splash-[123]\.ogg$/)
    expect(instances).toHaveLength(0)

    const sm2 = new SoundManager({ random: () => 0 })
    sm2.playSfx('block-land')
    sm2.playSfx('block-splash')
    sm2.playSfx('block-clear')
    sm2.playSfx('block-splash')
    // sm2 の context は land / clear 用に 1 個だけ (splash は context 不要)。
    expect(instances).toHaveLength(1)
    // splash 2 回 + 先の 1 回。
    expect(created).toHaveLength(3)
  })
})

/**
 * ファイル SFX バリアント一般化の観点テスト (Issue #302)。
 *
 * `variantCounts` 注入による実効テーブルのマージ／スナップショット、
 * 本数の同値分割・境界、バリアント再生の正常系／異常系、合成キー経路、
 * splash の本数源、BGM／ミュート回帰を固定する。pickVariation 本体の
 * 帯域や splash 既定 3 本の選択・フォールバック最大 1 回など、既存
 * テストで充足済みの観点は重複させない。
 */
describe('SoundManager ファイルSFXバリアント一般化 (Issue #302)', () => {
  interface CtxRec302 {
    oscillators: Array<{ frequency: { value: number } }>
    bufferSources: unknown[]
  }
  let ctxInstances: CtxRec302[] = []
  let savedAudioContext: unknown
  let savedWebkitAudioContext: unknown

  class MockCtx302 {
    currentTime = 0
    sampleRate = 48000
    state = 'running'
    destination = {}
    oscillators: CtxRec302['oscillators'] = []
    bufferSources: unknown[] = []
    constructor() {
      ctxInstances.push(this as unknown as CtxRec302)
    }
    resume(): Promise<void> {
      return Promise.resolve()
    }
    close(): Promise<void> {
      return Promise.resolve()
    }
    createOscillator(): unknown {
      const osc = {
        type: 'sine',
        frequency: {
          value: 0,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }
      this.oscillators.push(osc)
      return osc
    }
    createGain(): unknown {
      return {
        gain: {
          value: 0,
          setValueAtTime: vi.fn(),
          setTargetAtTime: vi.fn(),
        },
        connect: vi.fn(),
      }
    }
    createBufferSource(): unknown {
      const src = { buffer: null, connect: vi.fn(), start: vi.fn() }
      this.bufferSources.push(src)
      return src
    }
    createBuffer(
      _channels: number,
      len: number
    ): { getChannelData: () => Float32Array } {
      return { getChannelData: () => new Float32Array(len) }
    }
    createBiquadFilter(): unknown {
      return {
        type: 'lowpass',
        frequency: { value: 0 },
        Q: { value: 0 },
        connect: vi.fn(),
      }
    }
  }

  function setContexts(ac: unknown, webkit: unknown): void {
    const w = window as unknown as Record<string, unknown>
    if (ac === undefined) delete w.AudioContext
    else w.AudioContext = ac
    if (webkit === undefined) delete w.webkitAudioContext
    else w.webkitAudioContext = webkit
  }

  /** キュー式の決定的乱数。消費回数も数える (枯渇後は 0 を返す)。 */
  function scriptedRandom(values: number[]): {
    fn: () => number
    calls: () => number
  } {
    const q = [...values]
    let n = 0
    return {
      fn: () => {
        n++
        return q.shift() ?? 0
      },
      calls: () => n,
    }
  }

  function lcg(seed: number): () => number {
    let s = seed >>> 0
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 0x100000000
    }
  }

  /** Audio 要素の 'error' リスナを取り出して呼ぶ。 */
  function fireError(a: AudioRec): void {
    const call = a.addEventListener.mock.calls.find(c => c[0] === 'error')
    expect(call).toBeDefined()
    ;(call![1] as () => void)()
  }

  beforeEach(() => {
    setupAudioMock()
    ctxInstances = []
    const w = window as unknown as Record<string, unknown>
    savedAudioContext = w.AudioContext
    savedWebkitAudioContext = w.webkitAudioContext
    setContexts(MockCtx302, undefined)
  })

  afterEach(() => {
    restoreAudioMock()
    setContexts(savedAudioContext, savedWebkitAudioContext)
  })

  describe('テーブル／マージ／未設定', () => {
    it('T-01: SFX_VARIANT_COUNTS は { block-splash: 3 } ちょうどで SPLASH_SAMPLE_COUNT と一致する', () => {
      expect(SFX_VARIANT_COUNTS).toEqual({ 'block-splash': 3 })
      expect(Object.keys(SFX_VARIANT_COUNTS)).toEqual(['block-splash'])
      expect(SFX_VARIANT_COUNTS['block-splash']).toBe(SPLASH_SAMPLE_COUNT)
    })

    it('T-02: variantCounts 未指定では通常キーは単一ファイル、splash は既定 3 本', () => {
      const sm = new SoundManager({ random: () => 0 })
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select.ogg')
      sm.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-1.ogg')
      const smMax = new SoundManager({ random: () => 0.999 })
      smMax.playSfx('block-splash')
      expect(created[2].src).toBe('/sounds/block-splash-3.ogg')
    })

    it('T-03: variantCounts: {} でも既定は消えない (T-02 と同一)', () => {
      const sm = new SoundManager({ variantCounts: {}, random: () => 0 })
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select.ogg')
      sm.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-1.ogg')
      const smMax = new SoundManager({
        variantCounts: {},
        random: () => 0.999,
      })
      smMax.playSfx('block-splash')
      expect(created[2].src).toBe('/sounds/block-splash-3.ogg')
    })

    it('T-04: 部分注入 { ui-select: 2 } はマージされ、splash の既定 3 本が消えない', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0.999,
      })
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select-2.ogg')
      sm.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-3.ogg')
    })

    it('T-05: { block-splash: undefined } の明示注入は既定 3 に落ちる', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-splash': undefined },
        random: () => 0.999,
      })
      sm.playSfx('block-splash')
      expect(created[0].src).toBe('/sounds/block-splash-3.ogg')
      const smMin = new SoundManager({
        variantCounts: { 'block-splash': undefined },
        random: () => 0,
      })
      smMin.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-1.ogg')
    })

    it('T-06: 生成後に注入元オブジェクトを書き換えても既存インスタンスは不変で、新規インスタンスには効く (スナップショット)', () => {
      const counts: Partial<Record<SfxKey, number>> = { 'ui-select': 2 }
      const sm1 = new SoundManager({
        variantCounts: counts,
        random: () => 0.999,
      })
      counts['ui-select'] = 5
      const sm2 = new SoundManager({
        variantCounts: counts,
        random: () => 0.999,
      })
      sm1.playSfx('ui-select')
      // スナップショット時点の本数 2 のまま (書き換えた 5 なら -5 になる)。
      expect(created[0].src).toBe('/sounds/ui-select-2.ogg')
      sm2.playSfx('ui-select')
      expect(created[1].src).toBe('/sounds/ui-select-5.ogg')
      // 注入元の書き換えが既定テーブル自体を汚染していない。
      expect(SFX_VARIANT_COUNTS).toEqual({ 'block-splash': 3 })
    })

    it('T-35: { ui-select: Infinity } の非有限エントリは落ちて未登録扱い = 単一ファイル・無加工で鳴る', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': Infinity },
        random: () => 0,
      })
      sm.playSfx('ui-select')
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/ui-select.ogg')
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
      expect(created[0].play).toHaveBeenCalledTimes(1)
    })
  })

  describe('本数の同値分割・境界', () => {
    it('T-07: count=1 は {key}.ogg で playbackRate / preservesPitch とも未代入', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 1 },
        random: () => 0,
      })
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select.ogg')
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
    })

    it('T-08: count=2 は -1 / -2 のみで、ピッチ付きで再生される', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: lcg(42),
      })
      for (let i = 0; i < 40; i++) sm.playSfx('ui-select')
      expect(created).toHaveLength(40)
      const srcs = new Set(created.map(a => a.src))
      expect(srcs).toEqual(
        new Set(['/sounds/ui-select-1.ogg', '/sounds/ui-select-2.ogg'])
      )
      for (const a of created) {
        expect(a.preservesPitch).toBe(false)
        expect(a.playbackRate).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
        expect(a.playbackRate).toBeLessThan(1 + PITCH_JITTER)
      }
    })

    it('T-09: count=3 と count=4 は上限番号まで到達可能 (N 一般性)', () => {
      const r3 = scriptedRandom([0, 0, 0.999, 0])
      const sm3 = new SoundManager({
        variantCounts: { 'ui-select': 3 },
        random: r3.fn,
      })
      sm3.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select-1.ogg')
      sm3.playSfx('ui-select')
      expect(created[1].src).toBe('/sounds/ui-select-3.ogg')

      const r4 = scriptedRandom([0.999, 0])
      const sm4 = new SoundManager({
        variantCounts: { 'block-spawn': 4 },
        random: r4.fn,
      })
      sm4.playSfx('block-spawn')
      expect(created[2].src).toBe('/sounds/block-spawn-4.ogg')
    })

    it('T-10: count=0 は単一ファイル', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-spawn': 0 },
        random: () => 0,
      })
      sm.playSfx('block-spawn')
      expect(created[0].src).toBe('/sounds/block-spawn.ogg')
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
    })

    it('T-11: count=-5 は単一ファイル', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-spawn': -5 },
        random: () => 0,
      })
      sm.playSfx('block-spawn')
      expect(created[0].src).toBe('/sounds/block-spawn.ogg')
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
    })

    it('T-12: count=NaN は単一ファイル', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-spawn': NaN },
        random: () => 0,
      })
      sm.playSfx('block-spawn')
      expect(created[0].src).toBe('/sounds/block-spawn.ogg')
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
    })

    it('T-13: count=2.9 は -1 / -2 のみ (-3 は出ない、現行挙動の固定)', () => {
      const r = scriptedRandom([0, 0, 0.5, 0, 0.999, 0, 0.999, 0])
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2.9 },
        random: r.fn,
      })
      for (let i = 0; i < 4; i++) sm.playSfx('ui-select')
      expect(created.map(a => a.src)).toEqual([
        '/sounds/ui-select-1.ogg',
        '/sounds/ui-select-2.ogg',
        '/sounds/ui-select-2.ogg',
        '/sounds/ui-select-2.ogg',
      ])
    })

    it('T-14: 番号境界 (count=2): draw 0.5−ε → -1、0.5 → -2、0 → -1 (-0 ではない)', () => {
      const eps = Number.EPSILON
      const cases: Array<[number, string]> = [
        [0.5 - eps, '/sounds/ui-select-1.ogg'],
        [0.5, '/sounds/ui-select-2.ogg'],
        [0, '/sounds/ui-select-1.ogg'],
      ]
      cases.forEach(([draw, expected], i) => {
        const r = scriptedRandom([draw, 0])
        const sm = new SoundManager({
          variantCounts: { 'ui-select': 2 },
          random: r.fn,
        })
        sm.playSfx('ui-select')
        expect(created[i].src).toBe(expected)
      })
    })
  })

  describe('バリアント再生の正常系', () => {
    it('T-15: pitch draw 0 → playbackRate は下限ちょうど、0.5 → 1.0、0.999 → 上限未満', () => {
      const r = scriptedRandom([0, 0, 0, 0.5, 0, 0.999])
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: r.fn,
      })
      sm.playSfx('ui-select')
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
      sm.playSfx('ui-select')
      expect(created[1].playbackRate).toBe(1)
      sm.playSfx('ui-select')
      expect(created[2].playbackRate).toBeGreaterThan(1.03)
      expect(created[2].playbackRate).toBeLessThan(1 + PITCH_JITTER)
    })

    it('T-16: バリアント経路では preservesPitch === false', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      sm.playSfx('ui-select')
      expect(created[0].preservesPitch).toBe(false)
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
    })

    it('T-17: バリアント経路でも volume = sfxVolume で、カスタム basePath が番号付き src に反映される', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        sfxVolume: 0.5,
        basePath: '/assets/',
        random: () => 0,
      })
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/assets/ui-select-1.ogg')
      expect(created[0].volume).toBeCloseTo(0.5, 12)
    })

    it('T-18: バリアント経路でも error listener が登録される', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 3 },
        random: () => 0,
      })
      sm.playSfx('ui-select')
      const calls = created[0].addEventListener.mock.calls
      expect(calls.some(c => c[0] === 'error')).toBe(true)
    })

    it('T-19: 乱数消費回数はバリアント経路で 1 再生ちょうど 2 回、単一経路で 0 回', () => {
      const rv = scriptedRandom([])
      const smVariant = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: rv.fn,
      })
      smVariant.playSfx('ui-select')
      expect(rv.calls()).toBe(2)

      const rs = scriptedRandom([])
      const smSingle = new SoundManager({ random: rs.fn })
      smSingle.playSfx('ui-select')
      expect(rs.calls()).toBe(0)
    })

    it('T-20: 連続 2 再生で毎回選び直す (src と rate が変わる)', () => {
      const r = scriptedRandom([0, 0, 0.999, 0.999])
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 3 },
        random: r.fn,
      })
      sm.playSfx('ui-select')
      sm.playSfx('ui-select')
      expect(created[0].src).toBe('/sounds/ui-select-1.ogg')
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
      expect(created[1].src).toBe('/sounds/ui-select-3.ogg')
      expect(created[1].playbackRate).toBeGreaterThan(1.03)
      expect(created[1].playbackRate).toBeLessThan(1 + PITCH_JITTER)
      expect(r.calls()).toBe(4)
    })

    it('T-21: バリアントキー 5 連打で独立した Audio が 5 個でき、各々帯域内の rate を持つ', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: lcg(7),
      })
      for (let i = 0; i < 5; i++) sm.playSfx('ui-select')
      expect(created).toHaveLength(5)
      expect(new Set(created).size).toBe(5)
      for (const a of created) {
        expect(a.play).toHaveBeenCalledTimes(1)
        expect(a.src).toMatch(/^\/sounds\/ui-select-[12]\.ogg$/)
        expect(a.preservesPitch).toBe(false)
        expect(a.playbackRate).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
        expect(a.playbackRate).toBeLessThan(1 + PITCH_JITTER)
      }
    })
  })

  describe('異常系 (通常キー)', () => {
    it('T-22: Audio 不在では例外なし・合成フォールバックなし', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      const saved = globalThis.Audio
      // @ts-expect-error Audio 不在環境を再現
      delete globalThis.Audio
      try {
        expect(() => sm.playSfx('ui-select')).not.toThrow()
      } finally {
        globalThis.Audio = saved
      }
      expect(created).toHaveLength(0)
      expect(ctxInstances).toHaveLength(0)
    })

    it('T-23: new Audio が throw しても例外なし・無音・再試行なし', () => {
      audioCtorThrows = true
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      expect(() => sm.playSfx('ui-select')).not.toThrow()
      expect(created).toHaveLength(0)
      expect(ctxInstances).toHaveLength(0)
    })

    it('T-24: play() reject は黙殺され、合成フォールバックも Audio 追加生成もない', async () => {
      playBehavior = () => Promise.reject(new Error('NotAllowedError'))
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      expect(() => sm.playSfx('ui-select')).not.toThrow()
      await Promise.resolve()
      await Promise.resolve()
      expect(created).toHaveLength(1)
      expect(ctxInstances).toHaveLength(0)
    })

    it('T-25: error イベント発火でも何も起きない (合成も 2 個目の Audio もなし)', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      sm.playSfx('ui-select')
      expect(() => fireError(created[0])).not.toThrow()
      expect(created).toHaveLength(1)
      expect(ctxInstances).toHaveLength(0)
    })

    it('T-26: 失敗経路で console.error / console.warn が呼ばれない', async () => {
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        playBehavior = () => Promise.reject(new Error('NotAllowedError'))
        const sm = new SoundManager({
          variantCounts: { 'ui-select': 2 },
          random: () => 0,
        })
        sm.playSfx('ui-select')
        fireError(created[0])
        audioCtorThrows = true
        expect(() => sm.playSfx('ui-select')).not.toThrow()
        audioCtorThrows = false
        await Promise.resolve()
        await Promise.resolve()
        expect(errSpy).not.toHaveBeenCalled()
        expect(warnSpy).not.toHaveBeenCalled()
      } finally {
        errSpy.mockRestore()
        warnSpy.mockRestore()
      }
    })

    it('T-34: 非 splash のファイルキーで play() が同期 throw しても例外なし・無音で終わる (フォールバックなし)', () => {
      playBehavior = () => {
        throw new Error('sync throw')
      }
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      expect(() => sm.playSfx('ui-select')).not.toThrow()
      // Audio は 1 個作られるが、合成フォールバックも追加生成もない。
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/ui-select-1.ogg')
      expect(ctxInstances).toHaveLength(0)
    })

    it('T-40: バリアント登録キーで異常 rand (NaN / 1 以上) でも src は正規の番号付きで rate は帯域内', () => {
      for (const bad of [() => NaN, () => 1, () => 2]) {
        const sm = new SoundManager({
          variantCounts: { 'ui-select': 3 },
          random: bad,
        })
        expect(() => sm.playSfx('ui-select')).not.toThrow()
      }
      expect(created).toHaveLength(3)
      for (const a of created) {
        expect(a.src).toMatch(/^\/sounds\/ui-select-[123]\.ogg$/)
        expect(a.preservesPitch).toBe(false)
        expect(a.playbackRate).toBeGreaterThanOrEqual(1 - PITCH_JITTER)
        expect(a.playbackRate).toBeLessThan(1 + PITCH_JITTER)
      }
    })
  })

  describe('合成キー経路', () => {
    it('T-27: { block-land: 3 } 注入 + AudioContext 利用可では合成優先で Audio 生成ゼロ', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-land': 3 },
        random: () => 0,
      })
      sm.playSfx('block-land')
      expect(created).toHaveLength(0)
      expect(ctxInstances).toHaveLength(1)
      // 主打撃 3 パーシャル + 副打撃 3 パーシャル (合成が実際に鳴った)。
      expect(ctxInstances[0].oscillators).toHaveLength(6)
    })

    it('T-28: { block-land: 3 } 注入 + AudioContext 無しではファイル落下時に番号付き + ピッチ付き', () => {
      setContexts(undefined, undefined)
      const r = scriptedRandom([0.999, 0])
      const sm = new SoundManager({
        variantCounts: { 'block-land': 3 },
        random: r.fn,
      })
      sm.playSfx('block-land')
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/block-land-3.ogg')
      expect(created[0].preservesPitch).toBe(false)
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
    })

    it('T-39: { block-clear: 3 } 注入 + AudioContext 無しではファイル落下時に番号付き + ピッチ付き (T-28 と対称)', () => {
      setContexts(undefined, undefined)
      const r = scriptedRandom([0.999, 0])
      const sm = new SoundManager({
        variantCounts: { 'block-clear': 3 },
        random: r.fn,
      })
      sm.playSfx('block-clear')
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/block-clear-3.ogg')
      expect(created[0].preservesPitch).toBe(false)
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
    })
  })

  describe('splash 本数源 (回帰 + 新規)', () => {
    it('T-29: { block-splash: 2 } では -1 / -2 のみで、フォールバック機構 (error → 合成・最大 1 回) は不変', () => {
      const sm = new SoundManager({
        variantCounts: { 'block-splash': 2 },
        random: lcg(12345),
      })
      for (let i = 0; i < 40; i++) sm.playSfx('block-splash')
      expect(created).toHaveLength(40)
      const srcs = new Set(created.map(a => a.src))
      expect(srcs).toEqual(
        new Set(['/sounds/block-splash-1.ogg', '/sounds/block-splash-2.ogg'])
      )
      expect(ctxInstances).toHaveLength(0)
      // error で合成へフォールバックし、2 回目の error でも二重に鳴らない。
      const last = created[created.length - 1]
      fireError(last)
      expect(ctxInstances).toHaveLength(1)
      expect(ctxInstances[0].oscillators).toHaveLength(1)
      fireError(last)
      expect(ctxInstances[0].oscillators).toHaveLength(1)
    })

    it('T-30: { block-splash: 5 } では -5 まで到達可能', () => {
      const r = scriptedRandom([0.999, 0])
      const sm = new SoundManager({
        variantCounts: { 'block-splash': 5 },
        random: r.fn,
      })
      sm.playSfx('block-splash')
      expect(created[0].src).toBe('/sounds/block-splash-5.ogg')
    })

    it('T-31: { block-splash: 1 } でも block-splash-1.ogg + ピッチ付き (注入で本数を変えた場合の定義済み挙動: splash は常時番号付きファイルを使う)', () => {
      // 本数=1 の splash は #302 以前は到達不能だったため、これは従来の
      // 「現行契約」ではなく、#302 で今回定義した意味論である:
      // splash は本数によらず常時番号付きファイル + ピッチ付きで鳴る。
      const sm = new SoundManager({
        variantCounts: { 'block-splash': 1 },
        random: () => 0,
      })
      sm.playSfx('block-splash')
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
      expect(created[0].preservesPitch).toBe(false)
      expect(created[0].playbackRate).toBe(1 - PITCH_JITTER)
    })

    it('T-36: { block-splash: Infinity } の非有限注入は既定 3 本に戻り、-1..-3 から選ばれる', () => {
      const smMin = new SoundManager({
        variantCounts: { 'block-splash': Infinity },
        random: () => 0,
      })
      smMin.playSfx('block-splash')
      expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
      const smMax = new SoundManager({
        variantCounts: { 'block-splash': Infinity },
        random: () => 0.999,
      })
      smMax.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-3.ogg')
      expect(created[1].preservesPitch).toBe(false)
    })

    it('T-37: { block-splash: NaN } の非有限注入は既定 3 本に戻る (T-05 の undefined と対)', () => {
      const smMin = new SoundManager({
        variantCounts: { 'block-splash': NaN },
        random: () => 0,
      })
      smMin.playSfx('block-splash')
      expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
      const smMax = new SoundManager({
        variantCounts: { 'block-splash': NaN },
        random: () => 0.999,
      })
      smMax.playSfx('block-splash')
      expect(created[1].src).toBe('/sounds/block-splash-3.ogg')
      expect(created[1].preservesPitch).toBe(false)
    })
  })

  describe('BGM / ミュート回帰', () => {
    it('T-32: variantCounts 注入済みでも playBgm は {bgm}.ogg・loop・volume 従来通りで rate / preservesPitch 無代入', () => {
      const sm = new SoundManager({
        variantCounts: { 'ui-select': 2 },
        random: () => 0,
      })
      sm.playBgm('bgm-title')
      expect(created).toHaveLength(1)
      expect(created[0].src).toBe('/sounds/bgm-title.ogg')
      expect(created[0].loop).toBe(true)
      expect(created[0].volume).toBeCloseTo(0.4, 12)
      expect(created[0].play).toHaveBeenCalledTimes(1)
      expect(created[0].playbackRate).toBeUndefined()
      expect(created[0].preservesPitch).toBeUndefined()
    })

    it('T-33: ミュート時にバリアントキーを再生しても Audio 生成ゼロかつ乱数消費ゼロ', () => {
      const r = scriptedRandom([])
      const sm = new SoundManager({
        muted: true,
        variantCounts: { 'ui-select': 2 },
        random: r.fn,
      })
      sm.playSfx('ui-select')
      expect(created).toHaveLength(0)
      expect(r.calls()).toBe(0)
    })
  })
})

/**
 * ファイル SFX の WebAudio バッファ再生の統合観点 (Issue #313)。
 *
 * SampleBank を実物で組み込んだ SoundManager に対し、fetch を
 * グローバルスタブし (SampleBank は SoundManager のコンストラクタ時点で
 * グローバル fetch を捕捉するため、`new SoundManager()` の前にスタブする)、
 * decodeAudioData を持つ #313 用モック AudioContext を新規に用意して、
 * unlock() のプリロードと経路選択 (WebAudio / HTMLAudio / synth
 * フォールバック) を固定する。既存モッククラスには触らない。
 *
 * 各テストは冒頭で「unlock 後に fetch が呼ばれたこと」を確認し、
 * バンク有効化の前提を固定する (バンク無効化状態での偽陽性防止)。
 * 非同期 flush は microtask + macrotask の await で統一する。
 */
describe('SoundManager WebAudio バッファ再生 (Issue #313)', () => {
  interface BankSrcRec {
    buffer: { byte: number } | null
    playbackRate: { value: number }
    connect: ReturnType<typeof vi.fn>
    start: ReturnType<typeof vi.fn>
  }
  interface BankGainRec {
    gain: {
      value: number
      setValueAtTime: ReturnType<typeof vi.fn>
      setTargetAtTime: ReturnType<typeof vi.fn>
    }
    connect: ReturnType<typeof vi.fn>
  }
  interface BankOscRec {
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
  interface BankCtx {
    currentTime: number
    state: string
    destination: { kind: string }
    sources: BankSrcRec[]
    gains: BankGainRec[]
    oscillators: BankOscRec[]
    resume: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    decodeAudioData: ReturnType<typeof vi.fn>
  }

  const CTX_TIME = 3.75
  let instances: BankCtx[] = []
  let savedAudioContext: unknown
  let savedWebkitAudioContext: unknown
  let savedFetch: typeof fetch
  /** fetch スタブの挙動。テストごとに切り替える。 */
  let fetchMode: 'ok' | '404' | 'deferred' = 'ok'
  let deferredResolvers: Array<
    (v: {
      ok: boolean
      status: number
      arrayBuffer: () => Promise<ArrayBuffer>
    }) => void
  > = []

  /** URL のバリアント番号を 1 バイト目に埋めた ArrayBuffer を作る。 */
  function encodeUrl(url: string): ArrayBuffer {
    const m = /-(\d+)\.ogg$/.exec(url)
    const ab = new ArrayBuffer(1)
    new Uint8Array(ab)[0] = m ? Number(m[1]) : 0
    return ab
  }

  function okFetchResponse(url: string): {
    ok: boolean
    status: number
    arrayBuffer: () => Promise<ArrayBuffer>
  } {
    return {
      ok: true,
      status: 200,
      arrayBuffer: () => Promise.resolve(encodeUrl(url)),
    }
  }

  const fetchStub = vi.fn((url: string) => {
    if (fetchMode === '404') {
      return Promise.resolve({
        ok: false,
        status: 404,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    }
    if (fetchMode === 'deferred') {
      return new Promise<{
        ok: boolean
        status: number
        arrayBuffer: () => Promise<ArrayBuffer>
      }>(resolve => {
        deferredResolvers.push(() => resolve(okFetchResponse(url)))
      })
    }
    return Promise.resolve(okFetchResponse(url))
  })

  /** deferred モードの保留中 fetch を全て成功で解決する。 */
  function resolveDeferredFetches(): void {
    const rs = deferredResolvers
    deferredResolvers = []
    for (const r of rs) r(okFetchResponse(''))
  }

  async function flushAsync(): Promise<void> {
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
    await Promise.resolve()
  }

  function makeBankCtxClass(
    opts: { state?: string; withDecode?: boolean } = {}
  ): new () => BankCtx {
    return class MockBankContext {
      currentTime = CTX_TIME
      sampleRate = 48000
      state = opts.state ?? 'running'
      destination = { kind: 'destination' }
      sources: BankSrcRec[] = []
      gains: BankGainRec[] = []
      oscillators: BankOscRec[] = []
      resume: ReturnType<typeof vi.fn> = vi.fn(() => Promise.resolve())
      close: ReturnType<typeof vi.fn> = vi.fn(() => Promise.resolve())
      decodeAudioData =
        opts.withDecode === false
          ? (undefined as unknown as ReturnType<typeof vi.fn>)
          : vi.fn((data: ArrayBuffer) =>
              Promise.resolve({ byte: new Uint8Array(data)[0] })
            )
      constructor() {
        instances.push(this as unknown as BankCtx)
      }
      createBufferSource(): BankSrcRec {
        const src: BankSrcRec = {
          buffer: null,
          playbackRate: { value: 1 },
          connect: vi.fn(),
          start: vi.fn(),
        }
        this.sources.push(src)
        return src
      }
      createGain(): BankGainRec {
        const node: BankGainRec = {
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
      createOscillator(): BankOscRec {
        const node: BankOscRec = {
          type: 'sine',
          frequency: {
            value: 0,
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        this.oscillators.push(node)
        return node
      }
      createBuffer(
        _channels: number,
        len: number
      ): { getChannelData: () => Float32Array } {
        return { getChannelData: () => new Float32Array(len) }
      }
      createBiquadFilter(): unknown {
        return {
          type: 'lowpass',
          frequency: { value: 0 },
          Q: { value: 0 },
          connect: vi.fn(),
        }
      }
    } as unknown as new () => BankCtx
  }

  function setContexts(ac: unknown, webkit: unknown): void {
    const w = window as unknown as Record<string, unknown>
    if (ac === undefined) delete w.AudioContext
    else w.AudioContext = ac
    if (webkit === undefined) delete w.webkitAudioContext
    else w.webkitAudioContext = webkit
  }

  /** fetch スタブに渡った URL 一覧。 */
  function fetchedUrls(): string[] {
    return fetchStub.mock.calls.map(c => c[0])
  }

  beforeEach(() => {
    setupAudioMock()
    instances = []
    fetchMode = 'ok'
    deferredResolvers = []
    fetchStub.mockClear()
    savedFetch = globalThis.fetch
    globalThis.fetch = fetchStub as unknown as typeof fetch
    const w = window as unknown as Record<string, unknown>
    savedAudioContext = w.AudioContext
    savedWebkitAudioContext = w.webkitAudioContext
    setContexts(makeBankCtxClass(), undefined)
  })

  afterEach(() => {
    restoreAudioMock()
    globalThis.fetch = savedFetch
    setContexts(savedAudioContext, savedWebkitAudioContext)
  })

  it('SM-01: unlock で block-splash-1/2/3.ogg の fetch がちょうど 3 回走る', async () => {
    const sm = new SoundManager()
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    expect(fetchedUrls()).toEqual([
      '/sounds/block-splash-1.ogg',
      '/sounds/block-splash-2.ogg',
      '/sounds/block-splash-3.ogg',
    ])
  })

  it('SM-02: プリロード本数は注入で変わり (1→1 本 / 5→5 本 / 0→1 本 / 2→2 本 / 2.9→2 本)、unlock を 2 回連続で呼んでも既定 3 本のまま増えない', async () => {
    const cases: Array<{
      injected: number
      expected: number
    }> = [
      { injected: 1, expected: 1 },
      { injected: 5, expected: 5 },
      { injected: 0, expected: 1 },
      { injected: 2, expected: 2 },
      { injected: 2.9, expected: 2 },
    ]
    for (const { injected, expected } of cases) {
      fetchStub.mockClear()
      const sm = new SoundManager({
        variantCounts: { 'block-splash': injected },
      })
      sm.unlock()
      await flushAsync()
      expect(fetchStub).toHaveBeenCalledTimes(expected)
    }
    // unlock の二重呼び出しではプリロードは増えない。
    fetchStub.mockClear()
    const sm = new SoundManager()
    sm.unlock()
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
  })

  it('SM-02b: プリロード本数への NaN / Infinity 注入は #302 の文書化済み挙動として既定 3 本に戻る (非有限値はコンストラクタで落とされる)', async () => {
    // 観点表の境界値 (NaN・Infinity→1 本) は clampVariationCount 単体の
    // 規則だが、SoundManager 経由では buildVariantCounts が非有限の
    // 注入を落として既定テーブル (3 本) が残るのが #302 で文書化された
    // 契約 (T-36 / T-37 と同じ) のため、ここでは現行契約を記録する。
    for (const injected of [Number.NaN, Number.POSITIVE_INFINITY]) {
      fetchStub.mockClear()
      const sm = new SoundManager({
        variantCounts: { 'block-splash': injected },
      })
      sm.unlock()
      await flushAsync()
      expect(fetchStub).toHaveBeenCalledTimes(3)
    }
  })

  it('SM-03: プリロード完了後の playSfx(block-splash) は new Audio ゼロで WebAudio のみが鳴り、start の when が ctx.currentTime と厳密一致し playbackRate が注入乱数由来のピッチ係数と一致する (二重発音なし)', async () => {
    // 乱数キュー: [バリアント選択 0.5 → 2 本目, ピッチ 0 → 下限]。
    const q = [0.5, 0]
    const sm = new SoundManager({ random: () => q.shift() ?? 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(0)
    const ctx = instances[0]
    expect(ctx.sources).toHaveLength(1)
    const src = ctx.sources[0]
    expect(src.start).toHaveBeenCalledTimes(1)
    expect(src.start.mock.calls[0][0]).toBe(CTX_TIME)
    expect(src.start.mock.calls[0][0]).toBe(ctx.currentTime)
    expect(src.playbackRate.value).toBe(1 - PITCH_JITTER)
    // 選ばれた 2 本目のバッファが使われている。
    expect(src.buffer?.byte).toBe(2)
    // 音量は sfxVolume (既定 0.7) が gain へそのまま伝播する。
    expect(ctx.gains[0].gain.value).toBe(0.7)
  })

  it('SM-04: unlock 直後 (プリロード flush 前) の playSfx(block-splash) は従来通り Audio 要素を作る', async () => {
    fetchMode = 'deferred'
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    // バンク有効化の前提: unlock でプリロード fetch が走っている。
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
    expect(instances[0].sources).toHaveLength(0)
    resolveDeferredFetches()
    await flushAsync()
  })

  it('SM-05: suspended のままプリロードが完了しても playSfx(block-splash) は Audio 経路に落ちる', async () => {
    setContexts(makeBankCtxClass({ state: 'suspended' }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(instances[0].sources).toHaveLength(0)
  })

  it('SM-06: プリロードが 404 の場合は Audio 経路で鳴り、error 時の synth フォールバックは最大 1 回 (従来仕様不変)', async () => {
    fetchMode = '404'
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    const ctx = instances[0]
    expect(ctx.sources).toHaveLength(0)
    const call = created[0].addEventListener.mock.calls.find(
      c => c[0] === 'error'
    )
    expect(call).toBeDefined()
    const onError = call![1] as () => void
    onError()
    // synth フォールバック (playSplash) が 1 回だけ発火する。
    expect(ctx.oscillators).toHaveLength(1)
    onError()
    expect(ctx.oscillators).toHaveLength(1)
  })

  it('SM-07: 一般キーは 1 回目が Audio 経路 + ロード開始、2 回目は Audio を作らず BufferSource で playbackRate が厳密に 1', async () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('ui-select')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/ui-select.ogg')
    await flushAsync()
    // 1 回目の再生で ui-select.ogg のロードが開始され完了している。
    expect(fetchedUrls()).toContain('/sounds/ui-select.ogg')
    sm.playSfx('ui-select')
    expect(created).toHaveLength(1)
    const ctx = instances[0]
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].playbackRate.value).toBe(1)
    expect(ctx.sources[0].start.mock.calls[0][0]).toBe(CTX_TIME)
  })

  it('SM-08: 一般バリアントキーは 2 回目で番号付き URL のバッファを使い、ピッチ係数が同帯域で伝播する', async () => {
    // 乱数キュー: 1 回目・2 回目とも [バリアント選択 0.5 → 2 本目, ピッチ 0 → 下限]。
    const q = [0.5, 0, 0.5, 0]
    const sm = new SoundManager({
      variantCounts: { 'ui-select': 3 },
      random: () => q.shift() ?? 0,
    })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('ui-select')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/ui-select-2.ogg')
    await flushAsync()
    expect(fetchedUrls()).toContain('/sounds/ui-select-2.ogg')
    sm.playSfx('ui-select')
    expect(created).toHaveLength(1)
    const ctx = instances[0]
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].buffer?.byte).toBe(2)
    expect(ctx.sources[0].playbackRate.value).toBe(1 - PITCH_JITTER)
    expect(ctx.sources[0].playbackRate.value).toBeGreaterThanOrEqual(
      1 - PITCH_JITTER
    )
    expect(ctx.sources[0].playbackRate.value).toBeLessThan(1 + PITCH_JITTER)
  })

  it('SM-09: destroy 後は playSfx(block-splash) が Audio 経路に戻る', async () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(0)
    expect(instances[0].sources).toHaveLength(1)
    sm.destroy()
    expect(instances[0].close).toHaveBeenCalledTimes(1)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(instances[0].sources).toHaveLength(1)
  })

  it('SM-10: プリロード未完了で destroy すると、解決後もバッファは使われない (世代ガード統合)', async () => {
    fetchMode = 'deferred'
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.destroy()
    resolveDeferredFetches()
    await flushAsync()
    // 新しい context を作らせて (合成キー) から splash を鳴らす:
    // 世代ガードが効いていればバッファは登録されておらず Audio 経路。
    sm.playSfx('block-land')
    expect(instances).toHaveLength(2)
    const newCtx = instances[1]
    // land の合成クリック用に BufferSource が 1 本だけ作られている。
    expect(newCtx.sources).toHaveLength(1)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(newCtx.sources).toHaveLength(1)
  })

  it('SM-11: ミュート時は fetch・Audio・BufferSource のいずれも発生しない', () => {
    const sm = new SoundManager({ muted: true, random: () => 0 })
    sm.playSfx('block-splash')
    sm.playSfx('ui-select')
    sm.playSfx('block-land')
    expect(fetchStub).not.toHaveBeenCalled()
    expect(created).toHaveLength(0)
    expect(instances).toHaveLength(0)
  })

  it('SM-12: playSfx(block-land) は合成優先のままで fetch は増えない (バンク不関与)', async () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-land')
    expect(fetchStub).toHaveBeenCalledTimes(3)
    expect(created).toHaveLength(0)
    expect(instances[0].oscillators.length).toBeGreaterThan(0)
  })

  it('SM-13: decodeAudioData の無い ctx では unlock しても fetch が走らず従来経路のみになる (機能検出無効環境)', async () => {
    setContexts(makeBankCtxClass({ withDecode: false }), undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).not.toHaveBeenCalled()
    sm.playSfx('block-splash')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(instances[0].sources).toHaveLength(0)
  })

  it('SM-14: Audio 不在環境では synth フォールバックが発火し例外は出ない (乱数消費回数は固定しない)', async () => {
    fetchMode = 'deferred'
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    // バンク有効化の前提: unlock でプリロード fetch が走っている
    // (ただし deferred のためバッファは未準備)。
    expect(fetchStub).toHaveBeenCalledTimes(3)
    const saved = globalThis.Audio
    // @ts-expect-error Audio 不在環境を再現
    delete globalThis.Audio
    try {
      expect(() => sm.playSfx('block-splash')).not.toThrow()
    } finally {
      globalThis.Audio = saved
    }
    // フォールバック先の合成 splash が鳴っている (osc 1 本 + ノイズ 1 本)。
    const ctx = instances[0]
    expect(ctx.oscillators).toHaveLength(1)
    expect(ctx.sources).toHaveLength(1)
    resolveDeferredFetches()
    await flushAsync()
  })

  it('SM-15: destroy でバッファが破棄されたことは、新しい ctx を作らせても block-splash が Audio 経路に戻ることで分かる (sampleBank.clear の配線固定)', async () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('block-splash')
    expect(created).toHaveLength(0)
    expect(instances[0].sources).toHaveLength(1)
    sm.destroy()
    // 合成キーで新しい ctx を生成させる。ctx が null のままでは
    // clear の有無によらず Audio 経路に戻ってしまう (SM-09 の弱点) ため、
    // 新 ctx 経由でもバッファが使われないことをここで固定する。
    sm.playSfx('block-land')
    expect(instances).toHaveLength(2)
    const newCtx = instances[1]
    // land 合成のクリック用に BufferSource が 1 本だけ作られている。
    expect(newCtx.sources).toHaveLength(1)
    sm.playSfx('block-splash')
    // バッファが clear で破棄されていれば WebAudio では鳴らず、
    // ロードを再開しつつ今回の再生は Audio 経路になる。
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-splash-1.ogg')
    expect(newCtx.sources).toHaveLength(1)
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(4)
    expect(fetchedUrls()).toContain('/sounds/block-splash-1.ogg')
  })

  it('SM-16: Audio 不在でも、バッファ準備済みの一般キーは WebAudio で鳴る (playFileSfx の経路順序)', async () => {
    const sm = new SoundManager({ random: () => 0 })
    sm.unlock()
    await flushAsync()
    expect(fetchStub).toHaveBeenCalledTimes(3)
    sm.playSfx('ui-select')
    expect(created).toHaveLength(1)
    await flushAsync()
    // 1 回目の再生で ui-select.ogg のロードが開始され完了している。
    expect(fetchedUrls()).toContain('/sounds/ui-select.ogg')
    const saved = globalThis.Audio
    // @ts-expect-error Audio 不在環境を再現
    delete globalThis.Audio
    try {
      expect(() => sm.playSfx('ui-select')).not.toThrow()
    } finally {
      globalThis.Audio = saved
    }
    // Audio 要素は増えず、WebAudio の BufferSource で鳴っている。
    expect(created).toHaveLength(1)
    const ctx = instances[0]
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].playbackRate.value).toBe(1)
    expect(ctx.sources[0].start.mock.calls[0][0]).toBe(CTX_TIME)
  })
})

// ----------------------------------------------------------------------
// Issue #345: SE 録画タップ (テスト設計書 N345-SM 系)。
//
// 実装は設計書の想定 (常設バス) と異なり、SE バスは遅延生成である:
// `beginSeRecording()` で初めてバスが作られ、それ以前の SE は
// destination 直結、生成後の SE はバス経由になる。本ブロックは
// その実挙動に合わせて観点を読み替えて固定する:
// - SM-01: 「バスの新設」は begin の瞬間に起きる (unlock / 再生では
//   作られない)。
// - SM-04: end の解除は実装ではバス側の `bus.disconnect(dest)` で
//   行われる (dest 側の disconnect ではない)。
// ----------------------------------------------------------------------

describe('SoundManager SE 録画タップ (Issue #345)', () => {
  interface TapGain {
    kind: 'gain'
    gain: {
      value: number
      setValueAtTime: ReturnType<typeof vi.fn>
      setTargetAtTime: ReturnType<typeof vi.fn>
    }
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  }
  interface TapStreamDest {
    kind: 'streamDest'
    stream: { kind: string }
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  }
  interface TapCtx {
    destination: { kind: string }
    gains: TapGain[]
    oscillators: { start: ReturnType<typeof vi.fn> }[]
    streamDests: TapStreamDest[]
  }

  function makeTapContextClass(
    opts: { noStreamDest?: boolean; throwStreamDest?: boolean } = {}
  ): { cls: new () => TapCtx; instances: TapCtx[] } {
    const instances: TapCtx[] = []
    class TapAudioContext {
      currentTime = 0
      sampleRate = 48000
      state = 'running'
      destination = { kind: 'destination' }
      gains: TapGain[] = []
      oscillators: { start: ReturnType<typeof vi.fn> }[] = []
      bufferSources: unknown[] = []
      streamDests: TapStreamDest[] = []
      resume: ReturnType<typeof vi.fn> = vi.fn(() => Promise.resolve())
      constructor() {
        instances.push(this as unknown as TapCtx)
      }
      close(): Promise<void> {
        return Promise.resolve()
      }
      createGain(): TapGain {
        const node: TapGain = {
          kind: 'gain',
          gain: {
            // 実 GainNode の既定値 1 (バスは加工なし)。
            value: 1,
            setValueAtTime: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        }
        this.gains.push(node)
        return node
      }
      createOscillator(): unknown {
        const osc = {
          type: 'sine',
          frequency: { value: 0 },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }
        this.oscillators.push(osc)
        return osc
      }
      createBufferSource(): unknown {
        const src = { buffer: null, connect: vi.fn(), start: vi.fn() }
        this.bufferSources.push(src)
        return src
      }
      createBuffer(
        _channels: number,
        len: number
      ): { getChannelData: () => Float32Array } {
        return { getChannelData: () => new Float32Array(len) }
      }
      createBiquadFilter(): unknown {
        return {
          type: 'lowpass',
          frequency: { value: 0 },
          Q: { value: 0 },
          connect: vi.fn(),
        }
      }
      createMediaStreamDestination(): TapStreamDest {
        if (opts.noStreamDest) {
          // メソッド自体が無い環境はクラス定義側で再現する想定だが、
          // ここでは到達しない (下の分岐で外す)。
          throw new Error('not implemented')
        }
        if (opts.throwStreamDest) {
          throw new Error('createMediaStreamDestination failed')
        }
        const node: TapStreamDest = {
          kind: 'streamDest',
          stream: { kind: 'tap-stream' },
          connect: vi.fn(),
          disconnect: vi.fn(),
        }
        this.streamDests.push(node)
        return node
      }
    }
    if (opts.noStreamDest) {
      delete (TapAudioContext.prototype as unknown as Record<string, unknown>)
        .createMediaStreamDestination
    }
    return {
      cls: TapAudioContext as unknown as new () => TapCtx,
      instances,
    }
  }

  let savedAudioContext: unknown
  let savedWebkitAudioContext: unknown

  function setContexts(ac: unknown, webkit: unknown): void {
    const w = window as unknown as Record<string, unknown>
    if (ac === undefined) delete w.AudioContext
    else w.AudioContext = ac
    if (webkit === undefined) delete w.webkitAudioContext
    else w.webkitAudioContext = webkit
  }

  beforeEach(() => {
    setupAudioMock()
    const w = window as unknown as Record<string, unknown>
    savedAudioContext = w.AudioContext
    savedWebkitAudioContext = w.webkitAudioContext
  })

  afterEach(() => {
    restoreAudioMock()
    setContexts(savedAudioContext, savedWebkitAudioContext)
  })

  it('N345-SM-01: SE バスは beginSeRecording で遅延生成され destination へ 1 回だけ接続される (gain 1、生成前は destination 直結)', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    // 生成前: 合成 SE のマスターは destination 直結で、バスは無い。
    sm.playSfx('block-land')
    expect(instances).toHaveLength(1)
    const ctx = instances[0]
    const gainsBefore = ctx.gains.length
    expect(ctx.gains[0].connect).toHaveBeenCalledWith(ctx.destination)
    // begin でバスが 1 つだけ作られ、destination へ接続される。
    const stream = sm.beginSeRecording()
    expect(stream).not.toBeNull()
    expect(ctx.gains).toHaveLength(gainsBefore + 1)
    const bus = ctx.gains[gainsBefore]
    expect(bus.gain.value).toBe(1)
    const toDestination = bus.connect.mock.calls.filter(
      args => args[0] === ctx.destination
    )
    expect(toDestination).toHaveLength(1)
    // 再度の begin でもバスは増えない。
    sm.beginSeRecording()
    expect(ctx.gains).toHaveLength(gainsBefore + 1)
  })

  it('N345-SM-02: begin 後の合成 SE はバス経由になり、Audio 要素は作られない', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.beginSeRecording()
    const ctx = instances[0]
    const bus = ctx.gains[0]
    sm.playSfx('block-land')
    const master = ctx.gains[1]
    expect(master.connect).toHaveBeenCalledTimes(1)
    expect(master.connect).toHaveBeenCalledWith(bus)
    expect(master.connect).not.toHaveBeenCalledWith(ctx.destination)
    expect(created).toHaveLength(0)
  })

  it('N345-SM-03: beginSeRecording は createMediaStreamDestination を 1 回呼び、そのノードをバスへ接続して stream と同一参照を返す', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    const stream = sm.beginSeRecording()
    const ctx = instances[0]
    expect(ctx.streamDests).toHaveLength(1)
    const dest = ctx.streamDests[0]
    expect(stream).toBe(dest.stream)
    const bus = ctx.gains[0]
    expect(bus.connect).toHaveBeenCalledWith(dest)
  })

  it('N345-SM-04: endSeRecording はバス側の disconnect(dest) を 1 回呼び、以後も SE はバス経由の通常経路で鳴る', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.beginSeRecording()
    const ctx = instances[0]
    const bus = ctx.gains[0]
    const dest = ctx.streamDests[0]
    sm.endSeRecording()
    expect(bus.disconnect).toHaveBeenCalledTimes(1)
    expect(bus.disconnect).toHaveBeenCalledWith(dest)
    expect(dest.disconnect).not.toHaveBeenCalled()
    // バス自体は残るため、再生はバス → destination の経路で続く。
    sm.playSfx('block-land')
    const master = ctx.gains[1]
    expect(master.connect).toHaveBeenCalledWith(bus)
  })

  it('N345-SM-05: begin の二重呼び出しでは MediaStreamDestination は 1 個だけで、同じ stream が返る', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    const first = sm.beginSeRecording()
    const second = sm.beginSeRecording()
    const ctx = instances[0]
    expect(ctx.streamDests).toHaveLength(1)
    expect(second).toBe(first)
    const bus = ctx.gains[0]
    const toDest = bus.connect.mock.calls.filter(
      args => args[0] === ctx.streamDests[0]
    )
    expect(toDest).toHaveLength(1)
  })

  it('N345-SM-06: end の単独・二重呼び出しは例外なく no-op で、余分な disconnect は起きない', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(() => sm.endSeRecording()).not.toThrow()
    sm.beginSeRecording()
    const ctx = instances[0]
    const bus = ctx.gains[0]
    sm.endSeRecording()
    expect(() => sm.endSeRecording()).not.toThrow()
    expect(bus.disconnect).toHaveBeenCalledTimes(1)
  })

  it('N345-SM-07: AudioContext を作れない環境では begin は例外なく null で、その後のファイル再生は従来どおり動く', () => {
    setContexts(undefined, undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(sm.beginSeRecording()).toBeNull()
    sm.playSfx('block-land')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-land.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
  })

  it('N345-SM-08: createMediaStreamDestination が無い / throw する環境では begin は例外なく null で、通常再生は壊れない', () => {
    // 欠落ケース: バス自体も作られず、再生は destination 直結のまま。
    const missing = makeTapContextClass({ noStreamDest: true })
    setContexts(missing.cls, undefined)
    const smA = new SoundManager({ random: () => 0 })
    expect(smA.beginSeRecording()).toBeNull()
    smA.playSfx('block-land')
    const ctxA = missing.instances[0]
    expect(ctxA.gains[0].connect).toHaveBeenCalledWith(ctxA.destination)
    expect(created).toHaveLength(0)

    // throw ケース: null が返り、合成 SE は (生成済みバス経由で) 鳴る。
    const throwing = makeTapContextClass({ throwStreamDest: true })
    setContexts(throwing.cls, undefined)
    const smB = new SoundManager({ random: () => 0 })
    expect(smB.beginSeRecording()).toBeNull()
    expect(() => smB.playSfx('block-land')).not.toThrow()
    const ctxB = throwing.instances[0]
    expect(ctxB.oscillators.length).toBeGreaterThan(0)
    expect(created).toHaveLength(0)
  })

  it('N345-SM-09: ctx 未生成で begin が null の後でも、ctx 確立後の begin は stream を返す (失敗はキャッシュされない)', () => {
    setContexts(undefined, undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(sm.beginSeRecording()).toBeNull()
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    sm.playSfx('block-land')
    expect(instances).toHaveLength(1)
    const stream = sm.beginSeRecording()
    expect(stream).not.toBeNull()
    expect(stream).toBe(instances[0].streamDests[0].stream)
  })

  it('N345-SM-10: BGM は録画タップに接続しない (HTMLAudio のまま、追加の destination 生成・接続なし)', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    sm.beginSeRecording()
    const ctx = instances[0]
    const bus = ctx.gains[0]
    const connectCallsBefore = bus.connect.mock.calls.length
    sm.playBgm('bgm-title')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/bgm-title.ogg')
    expect(created[0].loop).toBe(true)
    expect(created[0].play).toHaveBeenCalledTimes(1)
    expect(sm.getCurrentBgmKey()).toBe('bgm-title')
    expect(ctx.streamDests).toHaveLength(1)
    expect(bus.connect.mock.calls.length).toBe(connectCallsBefore)
  })

  it('N345-SM-11: ミュート時は begin 済みでもノードが作られず (タップ先へも流れない)、解除後はバス経由で再び鳴る', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ muted: true, random: () => 0 })
    expect(sm.beginSeRecording()).not.toBeNull()
    const ctx = instances[0]
    const gainsBefore = ctx.gains.length
    sm.playSfx('block-land')
    sm.playSfx('block-clear')
    expect(ctx.gains).toHaveLength(gainsBefore)
    expect(ctx.oscillators).toHaveLength(0)
    expect(created).toHaveLength(0)
    sm.setMuted(false)
    sm.playSfx('block-land')
    const master = ctx.gains[gainsBefore]
    expect(master.connect).toHaveBeenCalledWith(ctx.gains[0])
  })

  it('N345-SM-12: begin → end → begin では新しい destination ノードがバスへ接続され、新しい stream が返る', () => {
    const { cls, instances } = makeTapContextClass()
    setContexts(cls, undefined)
    const sm = new SoundManager({ random: () => 0 })
    const stream1 = sm.beginSeRecording()
    const ctx = instances[0]
    const bus = ctx.gains[0]
    const dest1 = ctx.streamDests[0]
    sm.endSeRecording()
    const stream2 = sm.beginSeRecording()
    expect(ctx.streamDests).toHaveLength(2)
    const dest2 = ctx.streamDests[1]
    expect(stream2).not.toBe(stream1)
    expect(stream2).toBe(dest2.stream)
    expect(bus.connect).toHaveBeenCalledWith(dest2)
    // end 済みノードへの接続は残留しない (disconnect 済み)。
    expect(bus.disconnect).toHaveBeenCalledTimes(1)
    expect(bus.disconnect).toHaveBeenCalledWith(dest1)
  })

  it('N345-SM-13: AudioContext の無い環境では begin は null で、ファイル SFX は従来どおり Audio 要素で鳴る (タップ対象外の固定)', () => {
    setContexts(undefined, undefined)
    const sm = new SoundManager({ random: () => 0 })
    expect(sm.beginSeRecording()).toBeNull()
    sm.playSfx('block-land')
    expect(created).toHaveLength(1)
    expect(created[0].src).toBe('/sounds/block-land.ogg')
    expect(created[0].play).toHaveBeenCalledTimes(1)
  })
})
