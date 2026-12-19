/**
 * ハイライトクリップの GIF フレーム収集器 (Issue #346)。
 *
 * canvas を一定間隔でキャプチャし、先頭フレームから作った単一の
 * グローバルパレットへ写像したインデックス列だけを保持する
 * (生 RGBA を全フレーム保持しない: 400×325×約58 フレームでも
 * インデックス列は約 7.5MB に収まる)。停止時に {@link encodeGifAsync}
 * で GIF89a (無限ループ) へ符号化して Blob を返す。音は持たない。
 *
 * キャプチャ元は注入する (`captureFrame`): 実体は main.ts が Pixi の
 * `renderer.extract.canvas` で組み立てる。WebGL canvas を
 * `drawImage` で読む方式は `preserveDrawingBuffer` なしでは空に
 * なるため使わない。
 */
import { buildPalette, encodeGifAsync, mapPixelsToPalette } from './gifEncoder'

/**
 * クリップレコーダの最小契約 (Issue #346)。ReplayScene が使う形で、
 * 旧 MediaRecorder クリップと同じ契約にしてシーン側の変更を最小化
 * する。
 */
export interface ReplayGifRecorderLike {
  /** 録画を開始する。開始できたら true。 */
  start(): boolean
  /** 録画を止め、GIF Blob を返す。フレームが無ければ null。 */
  stop(): Promise<Blob | null>
  /** 保存ファイルの拡張子 (`gif`)。 */
  readonly extension: string
}

/** GifClipRecorder の注入依存。 */
export interface GifClipRecorderOptions {
  /**
   * 現在の画面の canvas を返す。取れない場合は null を返してよく、
   * そのフレームは飛ばされる (開始時点で取れなければ開始失敗)。
   */
  captureFrame: () => HTMLCanvasElement | null
  /** キャプチャ間隔 [ms] (既定 125 = 8 fps 相当)。 */
  frameIntervalMs?: number
  /** 目標幅 [px] (既定 400)。高さはアスペクト比なり。 */
  targetWidth?: number
  /** タイマ関数の注入 (テスト用、任意)。 */
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void
  /** 符号化時の小休止の注入 (テスト用、任意)。 */
  yieldFn?: () => Promise<void>
}

/**
 * 既定のキャプチャ間隔 [ms] (8 fps 相当、Issue #346)。
 *
 * 軽量化の実測根拠 (ブラウザ受入): 当初の 480px / 10 fps では
 * 1.6 秒 (17 フレーム) のクリップが 480×390 で 1,495,360 バイト
 * (≈88KB/フレーム) となり、最長クリップ (8 ステップ + テール =
 * 7.2 秒 = 72 フレーム) では約 6.3MB に達して重すぎたため、
 * 125ms / 400px へ調整した。GIF のフレーム遅延は 10ms 単位しか
 * 持てないため {@link GifClipRecorder.stop} で切り捨てて 12cs
 * (再生 8.33 fps、実時間との誤差 4%) になる。
 */
export const GIF_FRAME_INTERVAL_MS = 125
/** 既定の目標幅 [px] (Issue #346、軽量化の実測根拠は {@link GIF_FRAME_INTERVAL_MS})。 */
export const GIF_TARGET_WIDTH_PX = 400

export class GifClipRecorder implements ReplayGifRecorderLike {
  readonly extension = 'gif'
  private readonly captureFrame: () => HTMLCanvasElement | null
  private readonly frameIntervalMs: number
  private readonly targetWidth: number
  private readonly setIntervalFn: NonNullable<
    GifClipRecorderOptions['setIntervalFn']
  >
  private readonly clearIntervalFn: NonNullable<
    GifClipRecorderOptions['clearIntervalFn']
  >
  private readonly yieldFn: GifClipRecorderOptions['yieldFn']
  /** 縮小・読み取り用の作業 canvas (録画ごとに作り直す)。 */
  private workCanvas: HTMLCanvasElement | null = null
  private workCtx: CanvasRenderingContext2D | null = null
  private palette: Uint8Array | null = null
  private width = 0
  private height = 0
  private frames: Uint8Array[] = []
  private timer: ReturnType<typeof setInterval> | null = null
  /**
   * 停止処理 (符号化) の進行中フラグ (レビュー S1)。`stop()` の
   * 符号化は非同期で時間がかかるため、その間に `start()` されると
   * 旧 stop が新しい録画の状態を奪う再入競合が起きうる。符号化中は
   * `start()` を false にして競合自体を無くし、加えて `stop()` は
   * 開始時点でフレーム列・パレット・寸法をローカルへ退避してから
   * 状態を空にするため、符号化が参照するデータは退避分だけになる。
   */
  private encoding = false

  constructor(opts: GifClipRecorderOptions) {
    this.captureFrame = opts.captureFrame
    this.frameIntervalMs = opts.frameIntervalMs ?? GIF_FRAME_INTERVAL_MS
    this.targetWidth = opts.targetWidth ?? GIF_TARGET_WIDTH_PX
    this.setIntervalFn = opts.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms))
    this.clearIntervalFn = opts.clearIntervalFn ?? (id => clearInterval(id))
    this.yieldFn = opts.yieldFn
  }

  /**
   * 録画を開始する。最初のフレームを即時キャプチャしてパレットを
   * 構築し、そのフレームも保持する。以後は間隔ごとにキャプチャ
   * する。最初のフレームが取れなければ false (開始失敗)。
   */
  start(): boolean {
    if (this.timer !== null || this.encoding) return false
    this.frames = []
    this.palette = null
    const first = this.captureFrame()
    if (first === null) return false
    const width = Math.max(
      1,
      first.width > this.targetWidth ? this.targetWidth : first.width
    )
    const scale = width / first.width
    const height = Math.max(1, Math.round(first.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (ctx === null) return false
    this.workCanvas = canvas
    this.workCtx = ctx
    this.width = width
    this.height = height
    if (!this.captureInto(first)) {
      this.workCanvas = null
      this.workCtx = null
      return false
    }
    this.timer = this.setIntervalFn(() => {
      const frame = this.captureFrame()
      if (frame !== null) this.captureInto(frame)
    }, this.frameIntervalMs)
    return true
  }

  /**
   * 作業 canvas へ 1 フレーム描いて読み取り、パレットへ写像した
   * インデックス列を保持する。先頭フレームではパレットも構築する。
   * 失敗したら false (そのフレームは飛ばす)。
   */
  private captureInto(source: HTMLCanvasElement): boolean {
    const ctx = this.workCtx
    const canvas = this.workCanvas
    if (ctx === null || canvas === null) return false
    try {
      ctx.drawImage(source, 0, 0, this.width, this.height)
      const imageData = ctx.getImageData(0, 0, this.width, this.height)
      if (this.palette === null) {
        this.palette = buildPalette(imageData.data, this.width, this.height)
      }
      this.frames.push(mapPixelsToPalette(imageData.data, this.palette))
      return true
    } catch {
      return false
    }
  }

  /**
   * 録画を止める。最終フレームを 1 枚キャプチャしてから、フレーム
   * 単位で小休止を挟む非同期符号化で GIF Blob を作る。フレームが
   * 0 枚なら null。
   */
  async stop(): Promise<Blob | null> {
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer)
      this.timer = null
    }
    const last = this.captureFrame()
    if (last !== null) this.captureInto(last)
    const frames = this.frames
    const palette = this.palette
    const width = this.width
    const height = this.height
    this.frames = []
    this.palette = null
    this.workCanvas = null
    this.workCtx = null
    if (frames.length === 0 || palette === null) return null
    // 遅延は 10ms 単位 (cs) へ切り捨てる: 既定 125ms → 12cs となり、
    // 再生 8.33 fps で実時間との誤差は 4% に収まる (実測根拠は
    // GIF_FRAME_INTERVAL_MS のコメント)。
    const delayCs = Math.max(1, Math.floor(this.frameIntervalMs / 10))
    this.encoding = true
    try {
      const bytes = await encodeGifAsync(
        frames,
        width,
        height,
        palette,
        delayCs,
        this.yieldFn
      )
      return new Blob([bytes.buffer as ArrayBuffer], { type: 'image/gif' })
    } finally {
      this.encoding = false
    }
  }
}
