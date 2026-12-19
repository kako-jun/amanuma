/**
 * サウンドマネージャ (Issue #22)。
 *
 * WebAudio API + HTMLAudioElement のシンプルな組み合わせで、
 * SFX (短い効果音) と BGM (ループ再生) を扱う。
 *
 * 設計方針:
 * - 重い音声ライブラリ (Howler / Tone) は導入しない。`HTMLAudioElement` で
 *   足りる範囲を意図的に選ぶ。
 * - **アセットが無くても落ちない**。`Audio` の `error` イベントは黙って無視する。
 *   将来 `public/sounds/` に音ファイルを置けばそのまま鳴り出す。
 * - 例外 1: ファイル SFX は、キーごとに登録されたバリアント本数
 *   (`SFX_VARIANT_COUNTS`) が 2 以上の場合、番号付きファイル
 *   (`{key}-{1..N}.ogg`) から再生ごとにランダムに 1 本選び、
 *   `playbackRate` で ±4% のピッチ揺らぎを付けて鳴らす
 *   (Issue #52 / #165 / #302)。現在登録があるのは `block-splash`
 *   (着水のぽちゃん, 3 本) のみで、`block-splash` は加えて
 *   読み込み・再生に失敗したら WebAudio 合成 (`playSplash`) に
 *   フォールバックする。
 * - ファイル SFX の再生経路 (Issue #313): `SampleBank`
 *   (`src/audio/sampleBank.ts`) にデコード済みバッファがあれば
 *   WebAudio (`AudioBufferSourceNode`) で `ctx.currentTime` に即時
 *   スケジュールして鳴らす (HTMLAudio の取得・デコード待ちラグを消す)。
 *   バッファ未準備ならロードを開始しつつ、今回の再生は従来の
 *   HTMLAudio クローン方式 (`new Audio(src)`) で行う。`unlock()` で
 *   `block-splash` の全バリアントのプリロードを開始する。
 *   `fetch` / `decodeAudioData` / `createBufferSource` のいずれかが
 *   無い環境ではバンクのロードは黙って無効化され、加えて
 *   `createGain` が無い環境ではバンクの再生が常に失敗扱いになるため、
 *   いずれの場合も再生は従来経路になる。BGM は対象外 (従来通り HTMLAudio)。
 * - リプレイ動画録画 (Issue #345) 用に SE タップを持つ:
 *   `beginSeRecording()` が SE バス (GainNode) を遅延生成して
 *   destination へ接続し、`createMediaStreamDestination` の stream を
 *   返す。以後の WebAudio 経路の SE (SampleBank + 合成) はバス経由に
 *   なり、録画側はその stream から効果音だけを拾える。BGM と
 *   HTMLAudio 経路のファイル SFX はタップ対象外 (後者は WebAudio
 *   バッファ準備済みのときだけバスを通る)。
 * - 例外 2: `block-land` (硬いガラスのカラカラ) と `block-clear` (ヒビの
 *   パリッ) は ogg 実音が無いため、
 *   WebAudio 合成 (`sfxSynth.ts`) で鳴らす (Issue #106 / #131)。合成には
 *   AudioContext が必要で、作れない環境では従来のファイル再生に
 *   フォールバックする。合成パラメータは注入可能な乱数で毎回変わる:
 *   複数バリアントからのランダム選択 + 微妙なピッチ変化 (Issue #131) に
 *   バリアント内の連続ジッタが重なり、置くたびに同じ音にならない。
 * - ファイル SFX は同時再生に耐える: WebAudio 経路は再生ごとに
 *   `AudioBufferSourceNode` を作り、HTMLAudio 経路はクローン
 *   (`new Audio(src)`) を毎回作る。再生終了後の片付けはどちらも
 *   ブラウザ側の GC に任せる。
 * - BGM は 1 個の `HTMLAudioElement` を使い回し、`fadeMs` を指定された場合は
 *   `volume` 補間でクロスフェードする。
 * - ミュート状態は `localStorage` (key: `amanuma:muted`) に永続化する。
 *   `loadPersisted()` で復元、`setMuted` / `toggleMute` で更新時に自動保存。
 * - `unlock()` を初回ユーザー操作時に呼ぶと、Safari/iOS 系のオートプレイ
 *   ポリシーを回避できる (空の `AudioContext` を resume するだけ)。
 *
 * 注意: PixiJS の WebAudio とは独立に動く。Pixi 側のリソース管理に
 * 巻き込まれないので、シーン遷移時に勝手に停止されない。
 */

import { SampleBank } from './sampleBank'
import {
  clampVariationCount,
  glassCrackParams,
  glassLandParams,
  playGlassCrack,
  playGlassLand,
  pickVariation,
  playSplash,
  splashParams,
  SynthPartialPlaybackError,
  type RandFn,
} from './sfxSynth'

export type SfxKey =
  | 'block-land'
  | 'block-spawn'
  | 'block-splash'
  | 'block-clear'
  | 'chain-up'
  | 'puzzle-cleared'
  | 'game-over'
  | 'ui-select'

export type BgmKey = 'bgm-title' | 'bgm-game' | 'bgm-battle' | 'bgm-result'

export interface SoundManagerOptions {
  /** 初期ミュート (loadPersisted で上書きされる)。 */
  muted?: boolean
  /** SFX 音量 0.0 〜 1.0。既定 0.7。 */
  sfxVolume?: number
  /** BGM 音量 0.0 〜 1.0。既定 0.4。 */
  bgmVolume?: number
  /** アセットの配置ルート。既定 `/sounds/`。 */
  basePath?: string
  /**
   * 合成 SFX のバリエーション用乱数 (0 以上 1 未満)。既定 `Math.random`。
   * テストで決定的な値を注入するために使う。
   */
  random?: RandFn
  /**
   * ファイル SFX のバリアント本数の上書き (Issue #302)。
   * `random` と同じテスト注入用オプションであり、既定テーブル
   * `SFX_VARIANT_COUNTS` にマージされ、テストでバリアント出し分けを
   * 決定的に検証するために使う。本番挙動は `SFX_VARIANT_COUNTS`
   * のみで決まる。
   * 非有限 (undefined / NaN / ±Infinity) の値はコンストラクタで
   * 落とされ、既定テーブル側の値が残る (未登録キーは未登録扱い)。
   * 特に `block-splash` は、注入で undefined / 欠落にしても既定の
   * `SPLASH_SAMPLE_COUNT` (3) に戻るため、splash のバリアントを
   * 注入で無効化はできない。
   */
  variantCounts?: Partial<Record<SfxKey, number>>
}

/**
 * 着水音 (`block-splash`) のサンプル数 (Issue #165)。
 * `public/sounds/block-splash-{1..N}.ogg` を再生ごとにランダムに 1 本選ぶ。
 */
export const SPLASH_SAMPLE_COUNT = 3

/**
 * ファイル SFX のバリアント本数テーブル (Issue #302)。
 *
 * 定義テーブルは不変 (`Object.freeze` 済み、型も `Readonly`)。
 * 本数が 2 以上のキーは、ファイル再生時に `{key}-{1..N}.ogg` から
 * 再生ごとにランダムに 1 本選び、±`PITCH_JITTER` のピッチ揺らぎを
 * 付けて鳴らす。本数が 1 以下または未登録のキーは従来通り
 * `{key}.ogg` の単一ファイルを揺らぎなしで再生する。
 * ただし `block-splash` は専用経路 (`playSplashSample`) で対象外:
 * 本数が 1 以下でも `pickVariation` のクランプで
 * `block-splash-1.ogg` + ピッチ付きになる。
 * 初期値は現行と同一で、`block-splash` のみ登録する。
 */
export const SFX_VARIANT_COUNTS: Readonly<Partial<Record<SfxKey, number>>> =
  Object.freeze({
    'block-splash': SPLASH_SAMPLE_COUNT,
  })

/** localStorage キー。 */
const STORAGE_KEY = 'amanuma:muted'

/**
 * BGM のフェード補間で使う最小タイマー間隔 (ms)。
 * 16ms ≒ 60fps。requestAnimationFrame と独立に動かしたいので setInterval を使う。
 */
const FADE_TICK_MS = 16

export class SoundManager {
  private muted: boolean
  private sfxVolume: number
  private bgmVolume: number
  private basePath: string
  private readonly random: RandFn
  /** ファイル SFX の実効バリアント本数 (`SFX_VARIANT_COUNTS` に注入分をマージしたもの)。 */
  private readonly variantCounts: Partial<Record<SfxKey, number>>
  /**
   * Safari/iOS のオートプレイ解除と合成 SFX (block-land / block-clear、
   * および block-splash のフォールバック) の再生に使う。加えてファイル
   * SFX の WebAudio バッファ再生 (Issue #313) のデコード・再生にも使う。
   * 合成キーにはこの context が必須で、作れない環境ではファイル再生に
   * フォールバックする。
   */
  private ctx: AudioContext | null = null
  /**
   * ファイル SFX のデコード済みバッファキャッシュ (Issue #313)。
   * context は生成せず `this.ctx` を覗くだけで借りる (生成・resume は
   * `ensureContext` / `unlock` の責務)。
   */
  private readonly sampleBank: SampleBank
  /**
   * SE バス (Issue #345)。リプレイ動画録画の音声タップ用で、録画開始
   * (`beginSeRecording`) のときに遅延生成し、`ctx.destination` へ
   * 接続する。バスが存在する間、SE の出力先 (SampleBank / 合成 SFX)
   * は destination 直結からバス経由へ切り替わる (バス → destination
   * のため通常再生の聞こえ方は不変)。録画中は加えて
   * `seStreamDest` へも分岐し、その stream を MediaRecorder が拾う。
   * バス未生成 (録画未経験) の間は従来通り destination 直結であり、
   * 既存の再生経路・テストピンはそのまま保たれる。BGM (HTMLAudio)
   * はバスにもタップにも一切接続しない。
   */
  private seBus: GainNode | null = null
  /** 録画タップ先 (`beginSeRecording` でバスへ接続、end で解除)。 */
  private seStreamDest: MediaStreamAudioDestinationNode | null = null
  private currentBgm: HTMLAudioElement | null = null
  private currentBgmKey: BgmKey | null = null
  /** 進行中のフェードを止めるためのインターバル ID。 */
  private fadeTimer: ReturnType<typeof setInterval> | null = null
  /** ミュート切替や永続化リスナー (UI 表示更新用)。 */
  private readonly muteListeners: Set<(muted: boolean) => void> = new Set()

  constructor(opts: SoundManagerOptions = {}) {
    this.muted = opts.muted ?? false
    this.sfxVolume = clamp01(opts.sfxVolume ?? 0.7)
    this.bgmVolume = clamp01(opts.bgmVolume ?? 0.4)
    this.basePath = opts.basePath ?? '/sounds/'
    this.random = opts.random ?? Math.random
    this.variantCounts = buildVariantCounts(opts.variantCounts)
    this.sampleBank = new SampleBank({
      getContext: () => this.ctx,
      // SE バスが生成済みならバス経由、無ければ null (= destination
      // 直結、SampleBank 側の既定) (Issue #345)。
      getOutput: () => this.seBus,
    })
  }

  /**
   * 初回ユーザー操作 (pointerdown / keydown) で呼ぶ。
   * - `AudioContext` を作って `resume()` する (オートプレイ解除)。
   * - 既に作成済みでも `ensureContext()` を必ず通し、suspended なら
   *   `resume()` を再試行してから BGM 再試行を行う。合成 SFX が先に
   *   context を作っている場合でも、ここで resume / BGM 再試行が
   *   スキップされないようにするため。
   *
   * ファイル再生の SFX/BGM 自体は HTMLAudioElement 経由でも鳴るが、
   * 「ユーザー操作直後」というフラグを作っておくと、続く HTMLAudio.play()
   * も許可される (主にモバイル Safari 対策)。加えてここで AudioContext が
   * 用意できるため、着水音の全バリアントのプリロード (事前デコード) を
   * 開始し、着水の瞬間に遅延ゼロで鳴らせるようにする (Issue #313)。
   */
  unlock(): void {
    this.ensureContext()
    // unlock 直後に BGM の play() が許可される可能性があるので、
    // currentBgm が pause 状態 (= 前回 play 失敗) なら再度試す。
    if (this.currentBgm && this.currentBgm.paused && !this.muted) {
      const p = this.currentBgm.play()
      if (p && typeof p.then === 'function') {
        p.catch(() => {
          /* still blocked: 無視 */
        })
      }
    }
    // 着水音の全バリアントを事前デコードする (Issue #313)。
    // fire-and-forget で、失敗は SampleBank 側で黙殺される。
    const splashCount = clampVariationCount(
      this.variantCounts['block-splash'] ?? SPLASH_SAMPLE_COUNT
    )
    for (let i = 1; i <= splashCount; i++) {
      this.sampleBank.load(`${this.basePath}block-splash-${i}.ogg`)
    }
  }

  // ----------------------------------------------------------------------
  // SFX
  // ----------------------------------------------------------------------

  /**
   * 単発の効果音を再生する。
   * - ミュート時は何もしない。
   * - ファイル未配置 (404) や再生失敗は黙って無視する。
   * - ファイル SFX はバッファ準備済みなら WebAudio で即時発音し、
   *   未準備なら毎回 `new Audio()` する従来経路で鳴らす (Issue #313)。
   *   どちらも複数同時再生も可。
   */
  playSfx(key: SfxKey): void {
    if (this.muted) return
    // 着水音は実音サンプルの出し分け (失敗時は合成へフォールバック, Issue #165)。
    if (key === 'block-splash') {
      this.playSplashSample()
      return
    }
    // 合成キー (block-land / block-clear) は WebAudio 合成を
    // 優先する。AudioContext が作れない環境ではファイル再生にフォールバックする。
    if (this.playSynth(key)) return
    this.playFileSfx(key)
  }

  /**
   * ファイル SFX の共通再生経路 (Issue #302)。
   *
   * - 実効バリアント本数が 2 以上のキー: `pickVariation` で
   *   `{key}-{1..N}.ogg` から 1 本を選び、`preservesPitch = false` +
   *   `playbackRate = pitchFactor` でピッチ揺らぎを付ける。
   * - 本数が 1 以下または未登録のキー: 従来通り `{key}.ogg` の単一
   *   ファイルを再生し、`playbackRate` / `preservesPitch` には触らない。
   *
   * 再生はまず SampleBank の WebAudio 経路を試す (Issue #313、
   * `playSplashSample` と同じ順序): バッファ準備済みなら即時発音して
   * 終わり、未準備ならロードを開始して今回の再生は HTMLAudio 経路で
   * 行う。WebAudio 経路は `Audio` に依存しないため、`Audio` が無い
   * 環境でもバッファ準備済みなら鳴る (未準備ならロードを開始するが、
   * 今回の再生自体は行われない)。
   *
   * いずれも 404 や再生失敗は黙って無視する (フォールバックしない)。
   */
  private playFileSfx(key: SfxKey): void {
    const count = this.variantCounts[key] ?? 0
    let src: string
    let pitchFactor: number | null = null
    if (count >= 2) {
      const variation = pickVariation(this.random, count)
      src = `${this.basePath}${key}-${variation.variantIndex + 1}.ogg`
      pitchFactor = variation.pitchFactor
    } else {
      src = `${this.basePath}${key}.ogg`
    }
    // バッファ準備済みなら WebAudio で遅延ゼロ発音 (Issue #313)。
    // playbackRate = ピッチ係数で、HTMLAudio の preservesPitch = false
    // + playbackRate と等価 (ピッチなしのキーは等倍 1)。
    if (this.sampleBank.play(src, this.sfxVolume, pitchFactor ?? 1)) return
    if (typeof Audio === 'undefined') return
    let audio: HTMLAudioElement
    try {
      audio = new Audio(src)
    } catch {
      return
    }
    audio.volume = this.sfxVolume
    if (pitchFactor !== null) {
      // pitchFactor 倍の再生速度 = pitchFactor 倍のピッチ。preservesPitch が
      // 既定 true だとピッチが変わらないので false にする (未対応環境は
      // 速度だけ変わる)。
      audio.preservesPitch = false
      audio.playbackRate = pitchFactor
    }
    // 404 や decode 失敗で error が飛んでくる。listener を貼って黙殺。
    audio.addEventListener('error', () => {
      /* asset missing: 無視 */
    })
    try {
      const p = audio.play()
      if (p && typeof p.then === 'function') {
        p.catch(() => {
          /* オートプレイ拒否や 404: 無視 */
        })
      }
    } catch {
      /* play() の同期 throw も黙って無視する (フォールバックしない) */
    }
  }

  /**
   * 着水音 (Issue #165)。`block-splash-{1..N}.ogg` から 1 本を注入乱数で選び、
   * ±`PITCH_JITTER` のピッチ揺らぎを付けて再生する。
   *
   * 再生経路 (Issue #313): SampleBank にデコード済みバッファがあれば
   * WebAudio で着水の瞬間に即時発音する (`unlock()` で全バリアントを
   * プリロード済み)。バッファ未準備ならロードを開始しつつ、今回の再生は
   * HTMLAudio 経路 (`new Audio` + `playbackRate` +
   * `preservesPitch = false`) で行う。
   *
   * HTMLAudio 経路では、次のいずれでも合成音 (`playSplash`) に
   * フォールバックし、例外は投げない:
   * Audio 不在 / コンストラクタ例外 / `error` イベント (404・デコード失敗) /
   * `play()` の reject (autoplay 拒否など)。フォールバックは 1 再生につき
   * 最大 1 回 (error と reject の両方が来ても二重に鳴らさない)。
   *
   * 本数源: 実効本数は `variantCounts['block-splash'] ??
   * SPLASH_SAMPLE_COUNT`。注入で undefined / 欠落にした場合は既定の
   * `SPLASH_SAMPLE_COUNT` (3) に戻るため、splash のバリアントを
   * 注入で無効化はできない (コンストラクタで非有限値が落ちて
   * 既定テーブル側の値が残ることも同じ帰結になる)。
   */
  private playSplashSample(): void {
    const { variantIndex, pitchFactor } = pickVariation(
      this.random,
      this.variantCounts['block-splash'] ?? SPLASH_SAMPLE_COUNT
    )
    const src = `${this.basePath}block-splash-${variantIndex + 1}.ogg`
    // バッファ準備済みなら WebAudio で遅延ゼロ発音 (Issue #313)。
    // 未準備なら SampleBank.play がロードを開始し、今回の再生は
    // 下の HTMLAudio 経路 (失敗時 synth フォールバック含む) に委ねる。
    if (this.sampleBank.play(src, this.sfxVolume, pitchFactor)) return
    let fellBack = false
    const fallback = (): void => {
      if (fellBack) return
      fellBack = true
      this.playSynth('block-splash')
    }
    if (typeof Audio === 'undefined') {
      fallback()
      return
    }
    let audio: HTMLAudioElement
    try {
      audio = new Audio(src)
    } catch {
      fallback()
      return
    }
    audio.volume = this.sfxVolume
    // pitchFactor 倍の再生速度 = pitchFactor 倍のピッチ。preservesPitch が
    // 既定 true だとピッチが変わらないので false にする (未対応環境は
    // 速度だけ変わる)。
    audio.preservesPitch = false
    audio.playbackRate = pitchFactor
    audio.addEventListener('error', fallback)
    try {
      const p = audio.play()
      if (p && typeof p.then === 'function') p.catch(fallback)
    } catch {
      fallback()
    }
  }

  // ----------------------------------------------------------------------
  // SE 録画タップ (Issue #345)
  // ----------------------------------------------------------------------

  /**
   * SE の録画タップを開始し、タップ先の `MediaStream` を返す
   * (リプレイ動画録画用)。SE バス (GainNode) を遅延生成して
   * `ctx.destination` へ接続し (以降の SE 出力はバス経由になるが、
   * バス → destination のため聞こえ方は不変)、
   * `createMediaStreamDestination` の stream 先をバスへ追加接続する。
   * 効果音 (SampleBank の WebAudio 経路と合成 SFX) だけがバスを通る
   * ため、録音されるのは SE のみで、BGM (HTMLAudio) は入らない。
   *
   * 機能検出に失敗する環境 (AudioContext が作れない /
   * `createGain` / `createMediaStreamDestination` が無い) では
   * null を返し、呼び出し側は映像のみの録画へフォールバックする。
   * 既にタップ中の場合は同じ stream を返す。
   */
  beginSeRecording(): MediaStream | null {
    const ctx = this.ensureContext()
    if (ctx === null) return null
    if (typeof ctx.createGain !== 'function') return null
    if (typeof ctx.createMediaStreamDestination !== 'function') return null
    try {
      if (this.seBus === null) {
        const bus = ctx.createGain()
        bus.connect(ctx.destination)
        this.seBus = bus
      }
      if (this.seStreamDest === null) {
        const dest = ctx.createMediaStreamDestination()
        this.seBus.connect(dest)
        this.seStreamDest = dest
      }
      return this.seStreamDest.stream
    } catch {
      return null
    }
  }

  /**
   * SE の録画タップを解除する (`beginSeRecording` の stream 先を
   * バスから外す)。バス自体は残し、SE はバス → destination の
   * 通常再生へ戻る (聞こえ方はタップ中と同じ)。タップ中でなければ
   * 何もしない。
   */
  endSeRecording(): void {
    if (this.seStreamDest === null) return
    const dest = this.seStreamDest
    this.seStreamDest = null
    try {
      this.seBus?.disconnect(dest)
    } catch {
      /* モック等の disconnect 失敗は無視 */
    }
  }

  // ----------------------------------------------------------------------
  // BGM
  // ----------------------------------------------------------------------

  /**
   * BGM を再生する。
   * - 同じ key が既に再生中なら no-op。
   * - 異なる key なら、前の BGM をフェードアウトしながら新しい BGM をフェードインする。
   * - ミュート中は currentBgm を差し替えるが play() は呼ばない。setMuted(false) 時に再開。
   */
  playBgm(key: BgmKey, opts: { loop?: boolean; fadeMs?: number } = {}): void {
    if (typeof Audio === 'undefined') return
    if (this.currentBgmKey === key && this.currentBgm) {
      // 同じトラックは何もしない (上書き fade で音量が暴れるのを防ぐ)。
      return
    }

    const loop = opts.loop ?? true
    const fadeMs = opts.fadeMs ?? 0

    // 前の BGM のフェードを停止。
    this.stopFadeTimer()

    const prev = this.currentBgm
    let next: HTMLAudioElement
    try {
      next = new Audio(`${this.basePath}${key}.ogg`)
    } catch {
      return
    }
    next.loop = loop
    next.volume = fadeMs > 0 ? 0 : this.bgmVolume
    next.addEventListener('error', () => {
      /* asset missing: 無視 */
    })

    this.currentBgm = next
    this.currentBgmKey = key

    if (!this.muted) {
      const p = next.play()
      if (p && typeof p.then === 'function') {
        p.catch(() => {
          /* オートプレイ拒否は unlock 後に再試行 */
        })
      }
    }

    if (fadeMs <= 0) {
      // 即時切替。
      if (prev) {
        prev.pause()
        prev.src = ''
      }
      return
    }

    // クロスフェード。
    const steps = Math.max(1, Math.floor(fadeMs / FADE_TICK_MS))
    let i = 0
    const prevStartVol = prev ? prev.volume : 0
    const target = this.bgmVolume
    this.fadeTimer = setInterval(() => {
      i++
      const t = Math.min(1, i / steps)
      next.volume = target * t
      if (prev) prev.volume = prevStartVol * (1 - t)
      if (t >= 1) {
        if (prev) {
          prev.pause()
          prev.src = ''
        }
        this.stopFadeTimer()
      }
    }, FADE_TICK_MS)
  }

  /** 現在の BGM を止める。fadeMs > 0 ならフェードアウト。 */
  stopBgm(fadeMs: number = 0): void {
    const cur = this.currentBgm
    if (!cur) return
    this.stopFadeTimer()

    if (fadeMs <= 0) {
      cur.pause()
      cur.src = ''
      this.currentBgm = null
      this.currentBgmKey = null
      return
    }

    const steps = Math.max(1, Math.floor(fadeMs / FADE_TICK_MS))
    const startVol = cur.volume
    let i = 0
    this.fadeTimer = setInterval(() => {
      i++
      const t = Math.min(1, i / steps)
      cur.volume = startVol * (1 - t)
      if (t >= 1) {
        cur.pause()
        cur.src = ''
        if (this.currentBgm === cur) {
          this.currentBgm = null
          this.currentBgmKey = null
        }
        this.stopFadeTimer()
      }
    }, FADE_TICK_MS)
  }

  /** 現在再生中の BGM キー (デバッグ・テスト用)。 */
  getCurrentBgmKey(): BgmKey | null {
    return this.currentBgmKey
  }

  // ----------------------------------------------------------------------
  // ミュート / 永続化
  // ----------------------------------------------------------------------

  setMuted(muted: boolean): void {
    if (this.muted === muted) return
    this.muted = muted
    if (this.currentBgm) {
      if (muted) {
        this.currentBgm.pause()
      } else {
        const p = this.currentBgm.play()
        if (p && typeof p.then === 'function') {
          p.catch(() => {
            /* 無視 */
          })
        }
      }
    }
    this.persist()
    for (const l of [...this.muteListeners]) l(muted)
  }

  isMuted(): boolean {
    return this.muted
  }

  toggleMute(): void {
    this.setMuted(!this.muted)
  }

  /** ミュート切替の通知を受け取る (設定画面等の UI 用)。 */
  onMuteChange(listener: (muted: boolean) => void): () => void {
    this.muteListeners.add(listener)
    return () => {
      this.muteListeners.delete(listener)
    }
  }

  /**
   * localStorage からミュート状態を復元する。
   * localStorage 自体が無い環境 (SSR, テスト, プライベートモード) では no-op。
   */
  loadPersisted(): void {
    try {
      if (typeof localStorage === 'undefined') return
      const v = localStorage.getItem(STORAGE_KEY)
      if (v === '1') this.muted = true
      else if (v === '0') this.muted = false
    } catch {
      /* SecurityError 等は無視 */
    }
  }

  /** 現在のミュート状態を localStorage に保存する。 */
  persist(): void {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.setItem(STORAGE_KEY, this.muted ? '1' : '0')
    } catch {
      /* QuotaExceededError 等は無視 */
    }
  }

  // ----------------------------------------------------------------------
  // 内部ヘルパ
  // ----------------------------------------------------------------------

  /**
   * AudioContext を (無ければ作って) 返す。作れない環境では null。
   * running でなければ resume を試みる (失敗・同期 throw は無視)。
   * unlock() と合成 SFX の両方から使う。
   */
  private ensureContext(): AudioContext | null {
    if (this.ctx === null) {
      try {
        const Ctor =
          typeof window !== 'undefined'
            ? ((
                window as typeof window & {
                  AudioContext?: typeof AudioContext
                  webkitAudioContext?: typeof AudioContext
                }
              ).AudioContext ??
              (
                window as typeof window & {
                  webkitAudioContext?: typeof AudioContext
                }
              ).webkitAudioContext)
            : undefined
        if (Ctor === undefined) return null
        this.ctx = new Ctor()
      } catch {
        // AudioContext 作成失敗。SFX/BGM は HTMLAudio で動くので致命的ではない。
        this.ctx = null
        return null
      }
    }
    if (this.ctx.state !== 'running') {
      // 'suspended' だけでなく iOS Safari の 'interrupted' も含め、
      // running でなければ resume を試みる。resume は Promise だが、
      // await 不要 (失敗時の処理は無し)。同期的 throw を返す奇妙な
      // 実装もあるので、呼び出し自体も try/catch で守り、unlock() の
      // BGM 再試行などが巻き添えで止まらないようにする。
      try {
        const r = this.ctx.resume()
        if (r && typeof r.then === 'function') {
          r.catch(() => {
            /* 失敗しても致命的ではないので無視 */
          })
        }
      } catch {
        /* 同期 throw も致命的ではないので無視 */
      }
    }
    return this.ctx
  }

  /**
   * 合成対象キー (`block-land` / `block-clear`) を WebAudio で鳴らす。
   * 鳴らせたら true。対象外キー・AudioContext 不在・合成失敗時は false で、
   * 呼び出し側が従来のファイル再生にフォールバックする。
   * `block-splash` はサンプル再生の失敗時フォールバックとして
   * `playSplashSample` からだけ呼ばれる (Issue #165)。
   */
  private playSynth(key: SfxKey): boolean {
    if (key !== 'block-land' && key !== 'block-clear' && key !== 'block-splash')
      return false
    const ctx = this.ensureContext()
    if (ctx === null) return false
    // running でなければ音は出ない。resume を試みても (ensureContext 内)
    // まだ 'suspended' / 'interrupted' なら、凍った currentTime に対して
    // ノードをスケジュールしない (後から一斉に鳴るのを防ぐ)。鳴らせた
    // ことにせず false を返し、ファイル再生にフォールバックさせる。
    if (ctx.state !== 'running') return false
    // 出力先 (Issue #345): SE バスが生成済みならバス経由、無ければ
    // 従来通り destination 直結 (sfxSynth 側の既定と同じ意味だが、
    // バスの有無はここが正本のため明示的に渡す)。
    const output = this.seBus ?? ctx.destination
    try {
      if (key === 'block-land') {
        playGlassLand(
          ctx,
          glassLandParams(this.random),
          this.sfxVolume,
          this.random,
          output
        )
      } else if (key === 'block-clear') {
        playGlassCrack(
          ctx,
          glassCrackParams(this.random),
          this.sfxVolume,
          this.random,
          output
        )
      } else {
        playSplash(
          ctx,
          splashParams(this.random),
          this.sfxVolume,
          this.random,
          output
        )
      }
      return true
    } catch (e) {
      // 少なくとも 1 ノードが鳴り始めていれば再生済みとして扱う。
      // ファイル再生に落とすと二重再生になるため true を返す。
      if (e instanceof SynthPartialPlaybackError) return true
      return false
    }
  }

  private stopFadeTimer(): void {
    if (this.fadeTimer !== null) {
      clearInterval(this.fadeTimer)
      this.fadeTimer = null
    }
  }

  /**
   * SoundManager のリソースを解放する (N19)。
   *
   * - 進行中の cross-fade interval を停止
   * - 現在の BGM を pause し、`src` を空にして参照を解除
   * - mute listener を全クリア
   * - SampleBank のバッファキャッシュを破棄 (Issue #313)
   * - AudioContext を close する (失敗は無視)
   *
   * 本 SPA では `bootstrap` の `sound` インスタンスを使い回すため、main.ts 側で
   * destroy を呼ぶ必要は無い。ホットリロードや将来のテスト・組込みシナリオで
   * SoundManager を安全に破棄するための API として用意する。
   */
  destroy(): void {
    this.stopFadeTimer()
    if (this.currentBgm) {
      try {
        this.currentBgm.pause()
        this.currentBgm.src = ''
      } catch {
        /* DOM 解放済み等は無視 */
      }
      this.currentBgm = null
      this.currentBgmKey = null
    }
    this.muteListeners.clear()
    this.endSeRecording()
    if (this.seBus !== null) {
      try {
        this.seBus.disconnect()
      } catch {
        /* 無視 */
      }
      this.seBus = null
    }
    this.sampleBank.clear()
    if (this.ctx !== null) {
      try {
        void this.ctx.close()
      } catch {
        /* 無視 */
      }
      this.ctx = null
    }
  }
}

/**
 * 実効バリアント本数テーブルを構築する。
 * 既定テーブルに注入分を重ねるが、値が有限数でないエントリ
 * (undefined / NaN / ±Infinity) は落とす: 注入側の非有限値では
 * 既定テーブル側の値が残り、既定に無いキーは未登録扱いになる。
 * 有限な負数・小数はそのまま残し、`pickVariation` のクランプ /
 * floor に委ねる。
 */
function buildVariantCounts(
  injected?: Partial<Record<SfxKey, number>>
): Partial<Record<SfxKey, number>> {
  const result: Partial<Record<SfxKey, number>> = {}
  for (const source of [SFX_VARIANT_COUNTS, injected] as const) {
    if (!source) continue
    for (const [key, value] of Object.entries(source) as Array<
      [SfxKey, number | undefined]
    >) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        result[key] = value
      }
    }
  }
  return result
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0
  if (v < 0) return 0
  if (v > 1) return 1
  return v
}
