/**
 * canvas 録画の共有基盤 (Issue #346、Issue #345 と共用)。
 *
 * ブラウザ標準 API (`canvas.captureStream` + `MediaRecorder`) だけで
 * 実現し、依存パッケージは追加しない。形式はブラウザ任せで、WebM 系を
 * 優先し、Safari 向けに MP4 をフォールバックとして交渉する。
 * 未対応環境では録画器を作らず (null)、呼び出し側は書き出し導線を
 * 出さない。
 */

/**
 * 形式交渉の候補 (優先順、Issue #346)。
 * WebM (vp9 → vp8 → 容器のみ) を優先し、WebM に未対応の Safari では
 * MP4 へ落ちる。
 */
export const RECORDING_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4',
] as const

/**
 * `MediaRecorder.isTypeSupported` の既定実装を返す。
 * `MediaRecorder` 自体が無い環境では null。
 */
function defaultIsTypeSupported(): ((mimeType: string) => boolean) | null {
  if (typeof MediaRecorder === 'undefined') return null
  if (typeof MediaRecorder.isTypeSupported !== 'function') return null
  return (mimeType: string) => MediaRecorder.isTypeSupported(mimeType)
}

/**
 * 対応 mime を選ぶ (純粋関数、Issue #346)。
 *
 * `isTypeSupported` を注入できる純粋関数として切り出し、テストでは
 * ブラウザ API なしに交渉だけを検証できる。未対応 (候補が全滅、または
 * 判定関数が無い) なら null。
 */
export function pickRecordingMimeType(
  isTypeSupported:
    | ((mimeType: string) => boolean)
    | null = defaultIsTypeSupported()
): string | null {
  if (isTypeSupported === null) return null
  for (const candidate of RECORDING_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(candidate)) return candidate
    } catch {
      // 判定が投げる実装ではその候補を未対応として次へ進む。
    }
  }
  return null
}

/** mime からファイル拡張子を決める (純粋関数)。MP4 系は `mp4`、それ以外は `webm`。 */
export function recordingExtensionForMimeType(mimeType: string): string {
  return mimeType.includes('mp4') ? 'mp4' : 'webm'
}

/** 録画器の最小契約 (リプレイのクリップ書き出しが使う形、Issue #346)。 */
export interface ClipRecorder {
  /** 録画を開始する。開始できたら true。 */
  start(): boolean
  /** 録画を止め、録画 Blob を返す。録画していなければ null。 */
  stop(): Promise<Blob | null>
  /** 保存ファイルの拡張子 (`webm` / `mp4`)。 */
  readonly extension: string
  /** 交渉で決まった mime。 */
  readonly mimeType: string
}

/** CanvasClipRecorder の注入依存。 */
export interface CanvasClipRecorderOptions {
  /**
   * 追加の音声ストリーム (SE の録画用タップ等) を返す関数。
   * 録画開始時に 1 回だけ呼ばれ、そのトラックを映像ストリームへ混ぜる。
   */
  getAudioStream?: () => MediaStream | null
  /** 録画停止時に音声ストリーム側の後片付けを行う関数 (任意)。 */
  releaseAudioStream?: () => void
  /** mime の上書き (通常は交渉に任せる)。 */
  mimeType?: string
  /** captureStream のフレームレート。既定 30。 */
  frameRate?: number
}

type CaptureStreamCanvas = HTMLCanvasElement & {
  captureStream?: (frameRequestRate?: number) => MediaStream
}

/**
 * canvas の映像 (+ 任意の音声) を録画する録画器 (Issue #346)。
 * 生成は {@link createCanvasClipRecorder} 経由を推奨する (未対応なら null)。
 */
export class CanvasClipRecorder implements ClipRecorder {
  readonly mimeType: string
  readonly extension: string
  private readonly canvas: CaptureStreamCanvas
  private readonly opts: CanvasClipRecorderOptions
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []

  constructor(
    canvas: HTMLCanvasElement,
    mimeType: string,
    opts: CanvasClipRecorderOptions = {}
  ) {
    this.canvas = canvas as CaptureStreamCanvas
    this.mimeType = mimeType
    this.extension = recordingExtensionForMimeType(mimeType)
    this.opts = opts
  }

  start(): boolean {
    if (this.recorder !== null) return false
    if (typeof MediaRecorder === 'undefined') return false
    if (typeof this.canvas.captureStream !== 'function') return false
    let audioAcquired = false
    try {
      const stream = this.canvas.captureStream(this.opts.frameRate ?? 30)
      const audio = this.opts.getAudioStream?.() ?? null
      if (audio) {
        audioAcquired = true
        for (const track of audio.getAudioTracks()) stream.addTrack(track)
      }
      const recorder = new MediaRecorder(stream, {
        mimeType: this.mimeType,
      })
      this.chunks = []
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) this.chunks.push(event.data)
      }
      this.recorder = recorder
      recorder.start(200)
      return true
    } catch {
      this.recorder = null
      if (audioAcquired) {
        // 音声ストリーム取得後に失敗したら、録画用タップを残さない
        // よう解放する (取得前の失敗では呼ばない)。
        try {
          this.opts.releaseAudioStream?.()
        } catch {
          // 解放の失敗でも start の false 返却は妨げない。
        }
      }
      return false
    }
  }

  async stop(): Promise<Blob | null> {
    const recorder = this.recorder
    if (recorder === null) return null
    this.recorder = null
    if (recorder.state !== 'inactive') {
      const stopped = new Promise<void>(resolve => {
        recorder.onstop = () => resolve()
      })
      let stopThrew = false
      try {
        recorder.stop()
      } catch {
        // stop が投げても、集まったチャンクは可能な限り返す。
        // この場合 onstop は発火しないことがあるため、待たずに進む
        // (待つと stop() の Promise が無期限に解決しない)。
        stopThrew = true
      }
      if (!stopThrew) {
        await stopped.catch(() => undefined)
      }
    }
    this.opts.releaseAudioStream?.()
    if (this.chunks.length === 0) return null
    const blob = new Blob(this.chunks, { type: this.mimeType })
    this.chunks = []
    return blob
  }

  /** 録画中か (テスト・観測用)。 */
  get isRecording(): boolean {
    return this.recorder !== null
  }
}

/**
 * canvas から録画器を作る (Issue #346 / #345 共用ファクトリ)。
 * `MediaRecorder` / `canvas.captureStream` / 対応 mime のいずれかが
 * 無ければ null を返し、呼び出し側は書き出し導線を出さない。
 */
export function createCanvasClipRecorder(
  canvas: HTMLCanvasElement,
  opts: CanvasClipRecorderOptions = {}
): CanvasClipRecorder | null {
  if (typeof MediaRecorder === 'undefined') return null
  const c = canvas as CaptureStreamCanvas
  if (typeof c.captureStream !== 'function') return null
  const mimeType = opts.mimeType ?? pickRecordingMimeType()
  if (mimeType === null) return null
  return new CanvasClipRecorder(canvas, mimeType, opts)
}
