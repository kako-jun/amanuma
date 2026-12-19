/**
 * ファイル SFX の WebAudio サンプルバンク (Issue #313)。
 *
 * ファイル SFX を `HTMLAudioElement` (`new Audio(src)` → `play()`) で鳴らすと、
 * 再生のたびにファイル取得とデコードが走り、発音までラグが出る
 * (着水音 `block-splash` で kako が実プレイで検知, Issue #313)。
 * 本モジュールは URL をキーに `AudioBuffer` を事前デコードしてキャッシュし、
 * 再生は `AudioBufferSourceNode` を `ctx.currentTime` に即時スケジュール
 * (`start(ctx.currentTime)`) することで、発音遅延をほぼゼロにする。
 *
 * 設計:
 * - 状態を持つ小さなクラスとして `SoundManager` から分離する
 *   (doctrine: 独立サブシステムの切り出し)。依存は注入可能:
 *   `getContext` は AudioContext の「参照」だけを返し、生成はしない
 *   (生成と resume は `SoundManager.ensureContext` / `unlock` の責務)。
 *   `fetchFn` はテスト注入用で、既定はグローバルの `fetch`。
 * - **機能検出で黙って無効化**される: `fetch` / `decodeAudioData` /
 *   `createBufferSource` のいずれかが無い環境 (既存テストの最小モック含む)
 *   では `load` は何もせず `play` は常に false を返し、加えて `createGain`
 *   が無い環境でも `play` は常に false を返すため、呼び出し側は従来の
 *   HTMLAudio 経路にそのまま落ちる。
 * - ロードは fire-and-forget。失敗 (404 / ネットワーク / デコード失敗) は
 *   黙殺し、URL と失敗時刻を記録して再試行を抑止する (404 のたびに
 *   fetch が走り続けないため)。ただし抑止は恒久ではなく、
 *   `FAILED_RETRY_INTERVAL_MS` を過ぎたら 1 回だけ再試行を許可する
 *   (unlock 時のプリロードが一時的なネットワーク失敗で落ちても、
 *   セッション中に WebAudio 経路へ復帰できるように)。再び失敗したら
 *   また間隔を空けるため、恒常 404 でも fetch は最大で間隔に 1 回まで。
 *   呼び出し側の HTMLAudio 経路が従来通り `error` 黙殺で無音になる
 *   ので、利用者には何も見えない。
 * - WebAudio 経路で鳴らすのは `ctx.state === 'running'` のときだけ
 *   (`SoundManager.playSynth` の既存規則と同じ)。suspended のまま
 *   スケジュールして後から一斉に鳴る事故を防ぐ。
 * - ピッチ揺らぎは `playbackRate` で付ける。ピッチと速度が連動する点は
 *   HTMLAudio 経路の `preservesPitch = false` + `playbackRate` と等価。
 */

/**
 * ロード失敗の再試行を抑止する間隔 [ms]。失敗からこの間隔が過ぎたら
 * 次の `load` で 1 回だけ再試行を許可し、再失敗したらまたこの間隔を
 * 空ける (恒常 404 でも fetch は最大で間隔に 1 回まで)。
 */
export const FAILED_RETRY_INTERVAL_MS = 30_000

/** サンプルバンクの注入依存。 */
export interface SampleBankDeps {
  /**
   * 現在の AudioContext を返す (無ければ null)。生成はしないこと:
   * バンクは既存の context を借りるだけで、ライフサイクルは持たない。
   */
  getContext: () => AudioContext | null
  /**
   * 再生の出力先ノードを返す (任意、Issue #345)。SoundManager が SE
   * バス (録画タップ用) を差し込むための口で、バスが有効な間は
   * バスを返し、それ以外は null を返す想定。未指定または null の
   * ときは従来通り `ctx.destination` へ直結する。
   */
  getOutput?: () => AudioNode | null
  /** fetch 実装 (テスト注入用)。既定はグローバルの `fetch`。 */
  fetchFn?: typeof fetch
  /** 現在時刻 [ms] (失敗抑止の間隔判定用、テスト注入可)。既定 `Date.now`。 */
  nowFn?: () => number
}

export class SampleBank {
  private readonly getContext: () => AudioContext | null
  private readonly getOutput: (() => AudioNode | null) | null
  private readonly fetchFn: typeof fetch | null
  private readonly nowFn: () => number
  /** URL → デコード済みバッファ。 */
  private readonly buffers = new Map<string, AudioBuffer>()
  /** URL → ロード中タスク (多重ロード抑止)。 */
  private readonly pending = new Map<string, Promise<void>>()
  /**
   * ロードに失敗した URL → 失敗時刻 [ms] (再試行抑止。404 で fetch が
   * 走り続けないため)。`FAILED_RETRY_INTERVAL_MS` 経過後は 1 回だけ
   * 再試行を許可する。
   */
  private readonly failed = new Map<string, number>()
  /**
   * clear() の世代カウンタ。破棄後に解決したロードが、破棄済みの
   * キャッシュへバッファを書き戻さないようにするためのガード。
   */
  private generation = 0

  constructor(deps: SampleBankDeps) {
    this.getContext = deps.getContext
    this.getOutput = deps.getOutput ?? null
    this.fetchFn = deps.fetchFn ?? (typeof fetch === 'function' ? fetch : null)
    this.nowFn = deps.nowFn ?? Date.now
  }

  /**
   * WebAudio デコード経路が使える AudioContext を返す。機能検出に
   * 失敗したら null (= バンク無効、呼び出し側は HTMLAudio 経路へ)。
   */
  private decodableContext(): AudioContext | null {
    if (this.fetchFn === null) return null
    const ctx = this.getContext()
    if (ctx === null) return null
    if (typeof ctx.decodeAudioData !== 'function') return null
    if (typeof ctx.createBufferSource !== 'function') return null
    return ctx
  }

  /** URL のバッファが準備済みか (テスト・デバッグ用)。 */
  has(url: string): boolean {
    return this.buffers.has(url)
  }

  /**
   * URL の事前デコードを開始する (fire-and-forget、失敗は黙殺)。
   * 準備済み・ロード中の URL では何もしない。失敗記録済みの URL は
   * `FAILED_RETRY_INTERVAL_MS` の間は何もせず、間隔を過ぎていれば
   * 失敗記録を消して 1 回だけ再試行する。
   * 機能検出に失敗する環境でも何もしない。
   */
  load(url: string): void {
    if (this.buffers.has(url)) return
    if (this.pending.has(url)) return
    const failedAt = this.failed.get(url)
    if (
      failedAt !== undefined &&
      this.nowFn() - failedAt < FAILED_RETRY_INTERVAL_MS
    ) {
      return
    }
    const ctx = this.decodableContext()
    if (ctx === null || this.fetchFn === null) return
    // 再試行に入ることが確定してから失敗記録を消す (機能検出で弾かれた
    // 場合は記録を残し、無効環境で抑止が解けないようにする)。
    if (failedAt !== undefined) this.failed.delete(url)
    const fetchFn = this.fetchFn
    const gen = this.generation
    const task = Promise.resolve()
      .then(() => fetchFn(url))
      .then(res => {
        if (!res.ok) throw new Error(`sample load failed: ${res.status}`)
        return res.arrayBuffer()
      })
      .then(data => ctx.decodeAudioData(data))
      .then(buffer => {
        if (gen === this.generation) this.buffers.set(url, buffer)
      })
      .catch(() => {
        // 404・ネットワーク・デコード失敗は全て黙殺し、失敗時刻を
        // 記録して再試行を抑止する (間隔経過後は load が 1 回だけ許可)。
        // 実際の無音化は呼び出し側の HTMLAudio 経路 (error 黙殺) が担う。
        if (gen === this.generation) this.failed.set(url, this.nowFn())
      })
      .finally(() => {
        if (gen === this.generation) this.pending.delete(url)
      })
    this.pending.set(url, task)
  }

  /**
   * URL のサンプルを WebAudio で即時再生する。鳴らせたら true。
   *
   * - バッファ準備済みかつ `ctx.state === 'running'` なら、
   *   `AudioBufferSourceNode` を `ctx.currentTime` にスケジュールする
   *   (`start` の when 引数 = 現在時刻そのもの) ため、スケジュール
   *   遅延はゼロで、発音はオーディオスレッドの次のレンダークォンタム
   *   (最大 128 サンプル ≒ 3ms) から始まる。
   * - バッファ未準備ならロードを開始して false を返す (今回の再生は
   *   呼び出し側の HTMLAudio 経路に委ねる)。
   * - context が無い・suspended・機能検出失敗・ノード生成例外でも
   *   false を返し、例外は投げない。
   */
  play(url: string, volume: number, playbackRate: number): boolean {
    const buffer = this.buffers.get(url)
    if (buffer === undefined) {
      this.load(url)
      return false
    }
    const ctx = this.getContext()
    if (ctx === null) return false
    // suspended のままスケジュールすると resume 時に一斉に鳴る。
    // 鳴らせたことにせず false を返し、HTMLAudio 経路に委ねる。
    if (ctx.state !== 'running') return false
    if (typeof ctx.createBufferSource !== 'function') return false
    if (typeof ctx.createGain !== 'function') return false
    try {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      // playbackRate = ピッチ係数 (ピッチと速度が連動する。HTMLAudio の
      // preservesPitch = false + playbackRate と等価, Issue #302 / #313)。
      src.playbackRate.value = playbackRate
      const gain = ctx.createGain()
      gain.gain.value = volume
      src.connect(gain)
      // 出力先 (Issue #345): getOutput がノードを返せばそちらへ
      // (SE バス経由)、無ければ従来通り destination 直結。
      gain.connect(this.getOutput?.() ?? ctx.destination)
      src.start(ctx.currentTime)
      return true
    } catch {
      return false
    }
  }

  /**
   * キャッシュと失敗記録を全て破棄する (`SoundManager.destroy` 用)。
   * ロード中のタスクは世代ガードで書き戻しを抑止する。
   */
  clear(): void {
    this.generation++
    this.buffers.clear()
    this.pending.clear()
    this.failed.clear()
  }
}
