/**
 * リプレイ全編動画の録画 (Issue #345、Issue #352 で完了受け渡しと
 * 破棄停止を追加)。
 *
 * リプレイ画面の再生を、ブラウザ標準の `MediaRecorder` で軽い動画
 * ファイルとして録画する。映像はゲーム canvas の
 * `captureStream(30)`、音声は効果音だけを `SoundManager` の SE タップ
 * (Issue #345、`beginSeRecording`) から借り、1 本の `MediaStream` に
 * 合成して録画する。BGM (HTMLAudio) は一切接続しない (録音されるのは
 * SE バスを通る効果音のみ)。
 *
 * 録画の完了した Blob は即ダウンロードせず、完了 callback
 * (`onComplete`) で呼び出し側 (ReplayScene) へ渡して保持させる
 * (Issue #352)。保存 / 共有は ready 状態で動画行をタップしたときに
 * シーン側が行う。また、停止には Blob を渡す通常停止 (`stop`) と
 * 渡さずに破棄する破棄停止 (`abort`) の 2 種があり、エンコード中の
 * 手動操作・離脱・差し替えでは `abort` で破棄する (Issue #352)。
 *
 * 形式はブラウザ任せ: 候補を上から `MediaRecorder.isTypeSupported`
 * で試し、最初に通ったものを使う (WebM 優先、Safari は MP4 に落ちる)。
 * ビットレートは軽さ優先の固定値 (映像 1.5 Mbps / 音声 96 kbps) で、
 * 解像度は canvas の実寸そのまま (拡縮しない)。
 *
 * 設計 (sampleBank.ts の流儀):
 * - 依存は注入可能: canvas 取得、音声ストリームの貸出 / 返却、
 *   `MediaRecorder` / `MediaStream` のコンストラクタ、完了 callback、
 *   現在時刻。テストではモックを差し替えられる。
 * - **機能検出で黙って無効化**される: `MediaRecorder` が無い /
 *   `captureStream` が無い / 形式候補が全滅のいずれかでは
 *   `isSupported()` が false を返し、呼び出し側 (ReplayScene) は
 *   動画行自体を出さない。
 * - 音声タップが使えない環境 (`getAudioStream` が null を返す) では
 *   映像のみで録画する (フォールバック)。
 * - 形式選択と拡張子決定・ファイル名生成は純粋関数として export し、
 *   テストで直接検証できるようにする。
 */

/** 映像ビットレート [bps] (Issue #345: 軽い全編動画)。 */
export const VIDEO_BITRATE_BPS = 1_500_000
/** 音声ビットレート [bps] (効果音のみ)。 */
export const AUDIO_BITRATE_BPS = 96_000
/** 映像のキャプチャフレームレート [fps]。 */
export const VIDEO_FRAME_RATE = 30

/**
 * 録画形式の候補 (優先順)。最初に `isTypeSupported` を通過したものを
 * 使う。Chrome / Firefox は WebM (vp9 → vp8 → 素の webm)、Safari は
 * MP4 に落ちる想定。
 */
export const VIDEO_MIME_CANDIDATES: readonly string[] = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
]

/**
 * 形式候補から最初にサポートされる MIME を選ぶ (純粋関数)。
 * 全滅なら null (= 録画非対応)。
 */
export function pickVideoMimeType(
  isTypeSupported: (mimeType: string) => boolean
): string | null {
  for (const candidate of VIDEO_MIME_CANDIDATES) {
    let supported = false
    try {
      supported = isTypeSupported(candidate)
    } catch {
      supported = false
    }
    if (supported) return candidate
  }
  return null
}

/**
 * MIME からファイル拡張子を決める (純粋関数)。コーデック指定
 * (`;codecs=...`) は無視する。未知の形式は 'webm' に倒す
 * (候補は webm / mp4 のみのため通常は到達しない)。
 */
export function videoFileExtension(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase()
  if (base === 'video/mp4') return 'mp4'
  return 'webm'
}

/**
 * 録画ファイル名: `amanuma-replay-YYYYMMDD-HHmmss.<ext>` (純粋関数)。
 * 日時はローカル時刻 (棋譜ファイル名が UTC 表記の記録時刻を使うのと
 * 異なり、録画は「いま保存した」操作なので手元の時計で辿れる形)。
 */
export function replayVideoFilename(date: Date, extension: string): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `amanuma-replay-${stamp}.${extension}`
}

/** 録画の注入依存。 */
export interface ReplayVideoRecorderDeps {
  /** ゲーム canvas を返す (無ければ null)。 */
  getCanvas: () => HTMLCanvasElement | null
  /**
   * SE タップの音声ストリームを借りる (SoundManager.beginSeRecording)。
   * null を返したら映像のみで録画する。省略時は常に映像のみ。
   */
  getAudioStream?: () => MediaStream | null
  /** 借りた音声ストリームを返す (SoundManager.endSeRecording)。 */
  releaseAudioStream?: () => void
  /**
   * MediaRecorder コンストラクタ (テスト注入用)。undefined なら
   * グローバル、null なら非対応として扱う。
   */
  mediaRecorderCtor?: typeof MediaRecorder | null
  /**
   * MediaStream コンストラクタ (テスト注入用)。undefined なら
   * グローバル。映像 + 音声の合成にだけ使う (音声が無い場合は
   * canvas のストリームをそのまま使うため不要)。
   */
  mediaStreamCtor?: typeof MediaStream | null
  /**
   * 録画が正常停止で完了した Blob の受け渡し先 (Issue #352)。
   * ダウンロードはここでは行わない: 受け取った側 (ReplayScene) が
   * Blob を保持し、ready 状態で動画行がタップされたときに保存 /
   * 共有する。破棄停止 (`abort`)・録画中エラーでは呼ばれない。
   * 第 3 引数は録画セッションの世代番号 (`sessionId()` と同じ値):
   * 受け取り側が、差し替え・破棄を跨いだ旧セッション由来の遅延
   * 完了を捨てるための世代ガードに使う。
   */
  onComplete: (blob: Blob, filename: string, sessionId: number) => void
  /**
   * 録画中エラーの通知先 (任意、完了 callback とは別口)。録画中に
   * `MediaRecorder.onerror` が発火したら、録画状態を畳み音声貸出を
   * 返却したうえで、ここへエラー ( `MediaRecorderErrorEvent.error`、
   * 取れなければイベント自体) を渡す。部分チャンクは保存しない
   * (壊れた動画を「保存できたもの」として渡さない)。
   */
  onError?: (error: unknown) => void
  /** 現在時刻 (ファイル名用、テスト注入可)。既定は `new Date()`。 */
  nowFn?: () => Date
}

/**
 * ReplayScene が依存する録画の口 (構造的部分型)。テストでは本クラス
 * の代わりにこの形のフェイクを注入できる。
 */
export interface ReplayVideoRecorderLike {
  /** この環境で録画できるか。 */
  isSupported(): boolean
  /** 録画中か。 */
  isRecording(): boolean
  /**
   * 最後に開始した録画セッションの世代番号 (Issue #352)。開始が
   * 成功するたびに 1 ずつ増える (未開始は 0)。完了 callback には
   * そのセッションの世代番号が同伴し、受け取り側 (ReplayScene)
   * は現在の世代と一致する完了だけを受け入れる (世代ガード)。
   */
  sessionId(): number
  /** 録画を開始する。開始できたら true (失敗時は状態を変えない)。 */
  start(): boolean
  /**
   * 録画を停止する (完了 callback へ Blob が渡るのは停止完了時)。
   * 停止は非同期に完了するため、停止処理中 (onstop 未着) の
   * 2 回目以降の呼び出しは no-op (実 MediaRecorder は inactive 状態
   * での再 stop が throw するため、二重に委譲しない)。
   */
  stop(): void
  /**
   * 録画を破棄停止する (Issue #352)。停止完了しても完了 callback へ
   * Blob は渡らず、チャンクは破棄される。後始末 (音声貸出の返却・
   * 終了通知) は通常停止と同じ。録画中でなければ何もしない。
   * 通常停止の処理中 (onstop 未着) に呼ばれた場合は、その停止を
   * 破棄へ格上げする (完了しても Blob は渡らない)。
   */
  abort(): void
  /**
   * 録画が実際に終わった (状態が idle に戻った) ことの通知を購読
   * する。停止は非同期に完了するため、`stop()` を呼んだ直後はまだ
   * 録画中のことがある — 終了の確定はこの通知で知る。正常停止の
   * `onstop` 完了時と、録画中エラーの後始末 (状態復帰) 時に、録画
   * 1 回につきちょうど 1 回発火する。戻り値は購読解除関数。
   */
  onRecordingEnded(listener: () => void): () => void
  /**
   * 録画中エラーの通知を購読する (Issue #352 レビュー S1)。
   * `deps.onError` (生成側 = main.ts のログ配線) とは別口で、利用側
   * (ReplayScene) が受け入れ世代の無効化など自身の状態後始末を
   * 行うための口。発火順序は終了通知 (`onRecordingEnded`) より
   * **先**: 終了通知側で保留中の自動開始が再試行され新しい世代が
   * 立つ場合に、その新しい世代をエラー側の無効化が巻き添えに
   * しないため。戻り値は購読解除関数。
   */
  onRecordingError(listener: (error: unknown) => void): () => void
}

export class ReplayVideoRecorder implements ReplayVideoRecorderLike {
  private readonly deps: ReplayVideoRecorderDeps
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private mimeType: string | null = null
  /** 音声ストリームを借りている間 true (stop 完了時に返却する)。 */
  private audioBorrowed = false
  /**
   * 停止要求済みフラグ。stop() が実 MediaRecorder の stop を 1 回
   * 委譲したら true になり、onstop 到着 (状態リセット) まで
   * 2 回目以降の stop() を no-op にする。実 MediaRecorder は
   * 1 回目の stop で inactive へ遷移するため、停止処理中の再 stop は
   * InvalidStateError を throw する — それを catch 側の後始末
   * (ハンドラ解除・チャンク破棄・貸出返却) へ流すと、キュー済みの
   * onstop が発火せず保存が丸ごと失われる。
   */
  private stopRequested = false
  /**
   * 破棄停止フラグ (Issue #352)。`abort()` が呼ばれたら true になり、
   * onstop 到着時に Blob を作らずチャンクを破棄する (完了 callback
   * は呼ばない)。通常停止の処理中に `abort()` が来た場合もこの
   * フラグで破棄へ格上げする。状態リセット時に false へ戻す。
   */
  private discardOnStop = false
  /**
   * 録画セッションの世代番号 (Issue #352)。開始が成功するたびに
   * 1 ずつ増える。完了受け渡しに同伴させ、受け取り側の世代
   * ガード (現在のセッションからの完了だけを受け入れる) に使う。
   */
  private sessionCounter = 0
  /** 録画終了 (idle 復帰) の購読者。 */
  private readonly endedListeners = new Set<() => void>()
  /** 録画中エラーの購読者 (Issue #352 レビュー S1)。 */
  private readonly errorListeners = new Set<(error: unknown) => void>()

  constructor(deps: ReplayVideoRecorderDeps) {
    this.deps = deps
  }

  /**
   * 録画終了の通知を購読する (ReplayVideoRecorderLike 参照)。
   * 購読解除は戻り値の関数で行う。
   */
  onRecordingEnded(listener: () => void): () => void {
    this.endedListeners.add(listener)
    return () => {
      this.endedListeners.delete(listener)
    }
  }

  /**
   * 録画中エラーの通知を購読する (ReplayVideoRecorderLike 参照)。
   * 購読解除は戻り値の関数で行う。
   */
  onRecordingError(listener: (error: unknown) => void): () => void {
    this.errorListeners.add(listener)
    return () => {
      this.errorListeners.delete(listener)
    }
  }

  /**
   * 録画中エラーを購読者へ知らせる。終了通知より先に呼ぶ
   * (ReplayVideoRecorderLike の発火順序の注記参照)。購読者側の
   * 例外は録画側へ漏らさない。
   */
  private notifyRecordingError(error: unknown): void {
    for (const listener of [...this.errorListeners]) {
      try {
        listener(error)
      } catch {
        /* 購読先の例外は録画側へ漏らさない (状態は既に畳んである) */
      }
    }
  }

  /**
   * 録画が終わったことを購読者へ知らせる。状態を idle へ畳んだ
   * 後にだけ呼ぶ (正常停止の onstop / エラー復帰 / stop 自体の例外
   * 経路)。購読者側の例外は録画側へ漏らさない。
   */
  private notifyRecordingEnded(): void {
    for (const listener of [...this.endedListeners]) {
      try {
        listener()
      } catch {
        /* 購読先の例外は録画側へ漏らさない (状態は既に畳んである) */
      }
    }
  }

  private recorderCtor(): typeof MediaRecorder | null {
    if (this.deps.mediaRecorderCtor !== undefined) {
      return this.deps.mediaRecorderCtor
    }
    return typeof MediaRecorder !== 'undefined' ? MediaRecorder : null
  }

  private mediaStreamCtor(): typeof MediaStream | null {
    if (this.deps.mediaStreamCtor !== undefined) {
      return this.deps.mediaStreamCtor
    }
    return typeof MediaStream !== 'undefined' ? MediaStream : null
  }

  /** 録画に使える canvas を返す (captureStream 対応込みで判定)。 */
  private capturableCanvas(): HTMLCanvasElement | null {
    let canvas: HTMLCanvasElement | null
    try {
      canvas = this.deps.getCanvas()
    } catch {
      return null
    }
    if (canvas === null) return null
    if (typeof canvas.captureStream !== 'function') return null
    return canvas
  }

  /** この環境で録画できるか (MediaRecorder / captureStream / 形式)。 */
  isSupported(): boolean {
    const Ctor = this.recorderCtor()
    if (Ctor === null) return false
    if (typeof Ctor.isTypeSupported !== 'function') return false
    if (this.capturableCanvas() === null) return false
    return pickVideoMimeType(m => Ctor.isTypeSupported(m)) !== null
  }

  isRecording(): boolean {
    return this.recorder !== null
  }

  /**
   * 最後に開始した録画セッションの世代番号 (開始成功ごとに +1、
   * 未開始は 0)。onstop の完了受け渡しには、その録画を開始した
   * 時点の世代番号を同伴させる (クロージャで捕捉するため、後続
   * セッションの開始に影響されない)。
   */
  sessionId(): number {
    return this.sessionCounter
  }

  /**
   * 録画を開始する。開始できたら true。非対応・開始失敗時は false で、
   * 状態は変えない (借りた音声ストリームは即座に返却する)。
   */
  start(): boolean {
    if (this.recorder !== null) return false
    const Ctor = this.recorderCtor()
    const canvas = this.capturableCanvas()
    if (Ctor === null || canvas === null) return false
    if (typeof Ctor.isTypeSupported !== 'function') return false
    const mimeType = pickVideoMimeType(m => Ctor.isTypeSupported(m))
    if (mimeType === null) return false

    let stream: MediaStream
    try {
      stream = canvas.captureStream(VIDEO_FRAME_RATE)
    } catch {
      return false
    }
    // 音声タップ (効果音のみ)。借りられなければ映像のみで続ける。
    let audioStream: MediaStream | null = null
    try {
      audioStream = this.deps.getAudioStream?.() ?? null
    } catch {
      audioStream = null
    }
    if (audioStream !== null) {
      // 貸出を受けた時点で返却義務を持つ (以降の失敗経路はすべて
      // releaseAudio 経由で返す)。
      this.audioBorrowed = true
      const StreamCtor = this.mediaStreamCtor()
      const audioTracks =
        typeof audioStream.getAudioTracks === 'function'
          ? audioStream.getAudioTracks()
          : []
      if (StreamCtor !== null && audioTracks.length > 0) {
        try {
          stream = new StreamCtor([...stream.getVideoTracks(), ...audioTracks])
        } catch {
          // 合成に失敗したら映像のみで録画し、貸出は取り消す。
          this.releaseAudio()
        }
      } else {
        // 合成手段が無い貸出は保持しない (タップだけ掴んで使わない
        // 状態を避ける)。
        this.releaseAudio()
      }
    }

    let recorder: MediaRecorder
    try {
      recorder = new Ctor(stream, {
        mimeType,
        videoBitsPerSecond: VIDEO_BITRATE_BPS,
        audioBitsPerSecond: AUDIO_BITRATE_BPS,
      })
    } catch {
      this.releaseAudio()
      return false
    }
    this.chunks = []
    this.mimeType = mimeType
    // 世代番号は開始成功時に確定する (onstop はその後にしか来ない
    // ため、クロージャは確定後の値を読む)。
    let sessionId = 0
    recorder.ondataavailable = (event: BlobEvent): void => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data)
    }
    recorder.onstop = (): void => {
      recorder.onerror = null
      const discard = this.discardOnStop
      const type = this.mimeType ?? mimeType
      // Blob の type は選択した mimeType 全体 (codecs 指定込み) で、
      // 実 MediaRecorder が生成する Blob の type と同じになる。
      // 破棄停止 (Issue #352) では Blob 自体を作らない。
      const blob = discard ? null : new Blob(this.chunks, { type })
      this.chunks = []
      this.recorder = null
      this.mimeType = null
      this.stopRequested = false
      this.discardOnStop = false
      this.releaseAudio()
      // 停止が実際に完了した (idle に戻った) ことを購読者へ知らせる。
      // 完了 callback より先に通知し、受け渡し側で例外が起きても
      // 購読者の状態追随 (ReplayScene のラベル復帰) が巻き添えに
      // ならないようにする。
      this.notifyRecordingEnded()
      if (blob !== null) {
        const filename = replayVideoFilename(
          this.deps.nowFn?.() ?? new Date(),
          videoFileExtension(type)
        )
        this.deps.onComplete(blob, filename, sessionId)
      }
    }
    recorder.onerror = (event: Event): void => {
      this.handleRecorderError(recorder, event)
    }
    try {
      recorder.start()
    } catch {
      recorder.ondataavailable = null
      recorder.onstop = null
      recorder.onerror = null
      this.chunks = []
      this.mimeType = null
      this.releaseAudio()
      return false
    }
    this.recorder = recorder
    this.stopRequested = false
    this.discardOnStop = false
    // 開始が成功した時点で新しい世代になる。
    sessionId = ++this.sessionCounter
    return true
  }

  /**
   * 録画を停止する。チャンクの Blob 化と完了 callback への受け渡し
   * は MediaRecorder の onstop で行う (停止は非同期に完了する)。
   * 録画中でなければ何もしない。停止処理中の 2 回目以降の呼び出し
   * も何もしない (停止要求済みフラグ、フィールドの注記参照)。
   */
  stop(): void {
    this.requestStop(false)
  }

  /**
   * 録画を破棄停止する (Issue #352)。停止完了しても Blob は渡らず、
   * チャンクは破棄される。通常停止の処理中に呼ばれた場合は、その
   * 停止を破棄へ格上げする (フラグだけ立て、実レコーダへの二重の
   * stop 委譲はしない)。録画中でなければ何もしない。
   */
  abort(): void {
    this.requestStop(true)
  }

  /**
   * 停止要求の実体。`discard` が true なら破棄フラグを立ててから
   * 実レコーダの stop を 1 回だけ委譲する。
   */
  private requestStop(discard: boolean): void {
    const recorder = this.recorder
    if (recorder === null) return
    if (discard) this.discardOnStop = true
    // 停止処理中 (1 回目の stop は受理済みで onstop 未着) の再 stop は
    // no-op。実 MediaRecorder へ二重に委譲すると inactive 状態での
    // stop が throw し、後始末でキュー済み onstop を潰して保存が
    // 失われる (レビュー M1)。onstop 到着までは isRecording() が
    // true のままでよい。
    if (this.stopRequested) return
    this.stopRequested = true
    try {
      recorder.stop()
    } catch (error) {
      // ここに来るのは stop が一度も受理されていない場合だけ
      // (2 回目以降は上のフラグで弾かれる)。stop 自体が投げる壊れた
      // 実装では onstop が来ない前提で、状態だけを畳んで音声貸出を
      // 返す。完了受け渡しはハンドラを外した時点で構造的に起きない
      // が、エラー経路の契約 (エラー通知 → 終了通知の順、Issue #352
      // レビュー S1 / 第2ラウンド N-R2-1) はここでも統一し、利用側の
      // 受け入れ世代が残留しないようにする。
      recorder.ondataavailable = null
      recorder.onstop = null
      recorder.onerror = null
      this.recorder = null
      this.chunks = []
      this.mimeType = null
      this.stopRequested = false
      this.discardOnStop = false
      this.releaseAudio()
      this.notifyRecordingError(error)
      this.notifyRecordingEnded()
    }
  }

  /**
   * 録画中エラー (MediaRecorder の onerror) の後始末。録画中フラグと
   * 音声貸出を残留させず、次回 start が可能な状態へ戻す。部分
   * チャンクは保存しない (ハンドラを外すので、エラー後に onstop が
   * 遅れて来ても保存は起きない)。エラーは完了 callback とは別口の
   * `deps.onError` で呼び出し側へ知らせる。
   */
  private handleRecorderError(recorder: MediaRecorder, event: Event): void {
    // 既に畳んだ旧レコーダからの遅延エラーは現行セッションに触らない。
    if (this.recorder !== recorder) return
    recorder.ondataavailable = null
    recorder.onstop = null
    recorder.onerror = null
    this.recorder = null
    this.chunks = []
    this.mimeType = null
    this.stopRequested = false
    this.discardOnStop = false
    this.releaseAudio()
    const error = (event as { error?: unknown }).error ?? event
    // Issue #352 レビュー S1: 利用側 (ReplayScene) のエラー購読へは
    // 終了通知より先に知らせる。終了通知側で保留中の自動開始が
    // 再試行され新しい受け入れ世代が立った後に、エラー側の
    // 無効化がそれを巻き添えにしないため。
    this.notifyRecordingError(error)
    // エラー復帰でも録画は終わっている: 購読者 (ReplayScene の
    // ラベル等) が「録画中」のまま残らないよう、エラー通知とは
    // 別に終了を通知する。
    this.notifyRecordingEnded()
    try {
      this.deps.onError?.(error)
    } catch {
      /* 通知先の例外は録画側へ漏らさない (状態は既に畳んである) */
    }
  }

  /** 貸出中の音声ストリームを返す (release callback 経由)。 */
  private releaseAudio(): void {
    if (!this.audioBorrowed) return
    this.audioBorrowed = false
    this.releaseAudioCall()
  }

  private releaseAudioCall(): void {
    try {
      this.deps.releaseAudioStream?.()
    } catch {
      /* 返却失敗は黙殺 (録画側の状態は既に畳んである) */
    }
  }
}
