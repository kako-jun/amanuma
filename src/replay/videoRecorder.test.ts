/**
 * ReplayVideoRecorder のユニットテスト (Issue #345、テスト設計書
 * N345-VR 系)。
 *
 * `src/replay/**` は vitest の environmentMatchGlobs で node 環境に
 * なるため、MediaRecorder / MediaStream / canvas はすべて注入
 * フェイクで賄い、グローバル実装には依存しない。
 *
 * 設計書からの読み替え (実 API に合わせたもの):
 * - VR-13: 保存 Blob の type は、実装が選択した MIME 文字列
 *   (コーデック指定込み) そのままになる。設計書の「基本 type」
 *   ではなく実装の実挙動を pin する。
 * - VR-17 (録画中 onerror): エラーは保存 callback とは別口の
 *   deps.onError で通知し、部分チャンクは保存しない (どちらか一方に
 *   決める、の確定としてこの形を pin する)。
 * - Issue #352: 完了受け渡しは deps.onSave (即保存) から
 *   deps.onComplete (シーンへ Blob を渡す) へ変わった。本ファイルの
 *   「保存」は onComplete への完了受け渡しの意で読む。また破棄停止
 *   (abort) が追加された (VR-22 / VR-23 が最小 pin)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUDIO_BITRATE_BPS,
  ReplayVideoRecorder,
  VIDEO_BITRATE_BPS,
  VIDEO_FRAME_RATE,
  VIDEO_MIME_CANDIDATES,
  pickVideoMimeType,
  replayVideoFilename,
  videoFileExtension,
  type ReplayVideoRecorderDeps,
} from './videoRecorder'

interface FakeTrack {
  kind: string
  id: string
}

class FakeMediaStream {
  static instances: FakeMediaStream[] = []
  readonly tracks: FakeTrack[]
  constructor(tracks: FakeTrack[] = []) {
    this.tracks = tracks
    FakeMediaStream.instances.push(this)
  }
  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter(t => t.kind === 'video')
  }
  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter(t => t.kind === 'audio')
  }
}

interface FakeRecorderOptions {
  mimeType?: string
  videoBitsPerSecond?: number
  audioBitsPerSecond?: number
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = []
  static supported: (mimeType: string) => boolean = () => true
  static ctorThrows = false
  static startThrows = false
  /** true の間 stop() は受理されずに throw する (QA-24 が使う)。 */
  static stopThrows = false
  /** true の間 stop() は onstop を発火させない (非同期停止の再現)。 */
  static deferOnstop = false
  /**
   * true の間、実 MediaRecorder の state 遷移を再現する: start() で
   * 'recording'、stop() で 'inactive' へ遷移し、'inactive' での
   * stop() は InvalidStateError を throw する (VR-21 が使う)。
   */
  static statefulStop = false
  readonly stream: unknown
  readonly options: FakeRecorderOptions
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: { error?: unknown }) => void) | null = null
  startCalls = 0
  stopCalls = 0
  state: 'inactive' | 'recording' = 'inactive'
  constructor(stream: unknown, options: FakeRecorderOptions = {}) {
    if (FakeMediaRecorder.ctorThrows) {
      throw new Error('MediaRecorder unavailable')
    }
    this.stream = stream
    this.options = options
    FakeMediaRecorder.instances.push(this)
  }
  static isTypeSupported(mimeType: string): boolean {
    return FakeMediaRecorder.supported(mimeType)
  }
  start(): void {
    this.startCalls++
    if (FakeMediaRecorder.startThrows) throw new Error('start failed')
    this.state = 'recording'
  }
  stop(): void {
    this.stopCalls++
    if (FakeMediaRecorder.stopThrows) throw new Error('stop failed')
    if (FakeMediaRecorder.statefulStop) {
      if (this.state !== 'recording') {
        const error = new Error('stop() called while inactive')
        error.name = 'InvalidStateError'
        throw error
      }
      this.state = 'inactive'
    }
    if (!FakeMediaRecorder.deferOnstop) this.onstop?.()
  }
  emitData(data: Blob): void {
    this.ondataavailable?.({ data })
  }
  emitError(error: unknown): void {
    this.onerror?.({ error })
  }
}

/** isTypeSupported の照会列を記録する述語を作る。 */
function supportedOnly(...mimes: string[]): {
  fn: (m: string) => boolean
  queries: string[]
} {
  const queries: string[] = []
  return {
    queries,
    fn: (m: string) => {
      queries.push(m)
      return mimes.includes(m)
    },
  }
}

function makeDeps(overrides: Partial<ReplayVideoRecorderDeps> = {}): {
  deps: ReplayVideoRecorderDeps
  onComplete: ReturnType<typeof vi.fn>
  captureStream: ReturnType<typeof vi.fn>
  canvasStream: FakeMediaStream
  videoTrack: FakeTrack
} {
  const videoTrack: FakeTrack = { kind: 'video', id: 'video-1' }
  const canvasStream = new FakeMediaStream([videoTrack])
  const captureStream = vi.fn((_fps?: number) => canvasStream)
  const canvas = { captureStream }
  const onComplete = vi.fn()
  const deps: ReplayVideoRecorderDeps = {
    getCanvas: () => canvas as unknown as HTMLCanvasElement,
    onComplete,
    mediaRecorderCtor: FakeMediaRecorder as unknown as typeof MediaRecorder,
    mediaStreamCtor: FakeMediaStream as unknown as typeof MediaStream,
    nowFn: () => new Date(2026, 11, 19, 3, 4, 5),
    ...overrides,
  }
  return { deps, onComplete, captureStream, canvasStream, videoTrack }
}

describe('ReplayVideoRecorder (Issue #345)', () => {
  beforeEach(() => {
    FakeMediaRecorder.instances = []
    FakeMediaRecorder.supported = () => true
    FakeMediaRecorder.ctorThrows = false
    FakeMediaRecorder.startThrows = false
    FakeMediaRecorder.stopThrows = false
    FakeMediaRecorder.deferOnstop = false
    FakeMediaRecorder.statefulStop = false
    FakeMediaStream.instances = []
  })

  it('N345-VR-01: 全候補対応では最初の候補 video/webm;codecs=vp9,opus が選ばれる', () => {
    const queries: string[] = []
    const picked = pickVideoMimeType(m => {
      queries.push(m)
      return true
    })
    expect(picked).toBe('video/webm;codecs=vp9,opus')
    expect(picked).toBe(VIDEO_MIME_CANDIDATES[0])
    // 最初の候補で確定し、後続は照会しない。
    expect(queries).toEqual(['video/webm;codecs=vp9,opus'])
  })

  it('N345-VR-02: vp9 のみ未対応では vp8 に落ち、照会は候補順で通過時点で止まる', () => {
    const { fn, queries } = supportedOnly('video/webm;codecs=vp8,opus')
    expect(pickVideoMimeType(fn)).toBe('video/webm;codecs=vp8,opus')
    expect(queries).toEqual([
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
    ])
  })

  it('N345-VR-03: vp9 / vp8 とも未対応では素の video/webm が選ばれる', () => {
    const { fn, queries } = supportedOnly('video/webm')
    expect(pickVideoMimeType(fn)).toBe('video/webm')
    expect(queries).toEqual([
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ])
  })

  it('N345-VR-04: webm 系全滅で mp4 のみ対応 (Safari 相当) では video/mp4 が選ばれる', () => {
    const { fn, queries } = supportedOnly('video/mp4')
    expect(pickVideoMimeType(fn)).toBe('video/mp4')
    expect(queries).toEqual([...VIDEO_MIME_CANDIDATES])
  })

  it('N345-VR-05: 全候補未対応では isSupported() が false で、captureStream も MediaRecorder 生成も起きない', () => {
    FakeMediaRecorder.supported = () => false
    const { deps, captureStream } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.isSupported()).toBe(false)
    expect(captureStream).not.toHaveBeenCalled()
    expect(FakeMediaRecorder.instances).toHaveLength(0)
    expect(recorder.start()).toBe(false)
    expect(FakeMediaRecorder.instances).toHaveLength(0)
  })

  it('N345-VR-06: MediaRecorder が無い (ctor null) / isTypeSupported が関数でない環境では例外なく対応不可になる', () => {
    const noCtor = makeDeps({ mediaRecorderCtor: null })
    const recorderA = new ReplayVideoRecorder(noCtor.deps)
    expect(recorderA.isSupported()).toBe(false)
    expect(recorderA.start()).toBe(false)

    class NoIsTypeSupported {
      static instances = 0
      constructor() {
        NoIsTypeSupported.instances++
      }
    }
    const noFn = makeDeps({
      mediaRecorderCtor: NoIsTypeSupported as unknown as typeof MediaRecorder,
    })
    const recorderB = new ReplayVideoRecorder(noFn.deps)
    expect(recorderB.isSupported()).toBe(false)
    expect(recorderB.start()).toBe(false)
    expect(NoIsTypeSupported.instances).toBe(0)
  })

  it('N345-VR-07: captureStream が無い canvas では対応不可、throw する canvas では start が失敗して MediaRecorder は作られない', () => {
    const noCapture = makeDeps({
      getCanvas: () => ({}) as unknown as HTMLCanvasElement,
    })
    const recorderA = new ReplayVideoRecorder(noCapture.deps)
    expect(recorderA.isSupported()).toBe(false)
    expect(recorderA.start()).toBe(false)

    const throwing = makeDeps({
      getCanvas: () =>
        ({
          captureStream: () => {
            throw new Error('captureStream failed')
          },
        }) as unknown as HTMLCanvasElement,
    })
    const recorderB = new ReplayVideoRecorder(throwing.deps)
    expect(() => recorderB.start()).not.toThrow()
    expect(recorderB.start()).toBe(false)
    expect(recorderB.isRecording()).toBe(false)
    expect(FakeMediaRecorder.instances).toHaveLength(0)
  })

  it('N345-VR-08: 拡張子は webm 系 3 候補すべて webm、mp4 は mp4 で、コーデック指定は混入しない', () => {
    expect(videoFileExtension('video/webm;codecs=vp9,opus')).toBe('webm')
    expect(videoFileExtension('video/webm;codecs=vp8,opus')).toBe('webm')
    expect(videoFileExtension('video/webm')).toBe('webm')
    expect(videoFileExtension('video/mp4')).toBe('mp4')
    expect(videoFileExtension('video/mp4;codecs=avc1')).toBe('mp4')
  })

  it('N345-VR-09: 保存ファイル名は amanuma-replay-<ローカル日時>.<ext> で、注入日時に一致する', () => {
    const date = new Date(2026, 11, 19, 3, 4, 5)
    expect(replayVideoFilename(date, 'webm')).toBe(
      'amanuma-replay-20261219-030405.webm'
    )
    expect(replayVideoFilename(date, 'mp4')).toMatch(
      /^amanuma-replay-.+\.(webm|mp4)$/
    )
    // レコーダ経由の保存でも onComplete へ同じ形式の名前が渡る。
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete.mock.calls[0][1]).toBe(
      'amanuma-replay-20261219-030405.webm'
    )
  })

  it('N345-VR-10: start は captureStream(30) を 1 回呼び、映像+音声トラックを合成し、形式と 1.5Mbps / 96kbps で録画を開始する', () => {
    const audioTrack: FakeTrack = { kind: 'audio', id: 'audio-1' }
    const audioStream = new FakeMediaStream([audioTrack])
    const getAudioStream = vi.fn(() => audioStream as unknown as MediaStream)
    const releaseAudioStream = vi.fn()
    const { deps, captureStream, videoTrack } = makeDeps({
      getAudioStream,
      releaseAudioStream,
    })
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording()).toBe(true)
    expect(captureStream).toHaveBeenCalledTimes(1)
    expect(captureStream).toHaveBeenCalledWith(30)
    expect(captureStream.mock.calls[0]).toHaveLength(1)
    expect(VIDEO_FRAME_RATE).toBe(30)
    expect(getAudioStream).toHaveBeenCalledTimes(1)
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    const instance = FakeMediaRecorder.instances[0]
    // 合成ストリームは映像トラック + 音声トラック (同一参照)。
    const composed = instance.stream as FakeMediaStream
    expect(composed).not.toBeUndefined()
    expect(composed.getVideoTracks()).toEqual([videoTrack])
    expect(composed.getAudioTracks()).toEqual([audioTrack])
    expect(instance.options).toEqual({
      mimeType: 'video/webm;codecs=vp9,opus',
      videoBitsPerSecond: 1_500_000,
      audioBitsPerSecond: 96_000,
    })
    expect(VIDEO_BITRATE_BPS).toBe(1_500_000)
    expect(AUDIO_BITRATE_BPS).toBe(96_000)
    expect(instance.startCalls).toBe(1)
    // 停止で借りた音声は返却される。
    recorder.stop()
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
  })

  it('N345-VR-11: 音声ストリームが null でも映像のみで録画でき、stop で映像だけの Blob が保存される', async () => {
    const { deps, onComplete, canvasStream } = makeDeps({
      getAudioStream: () => null,
    })
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    // 合成は行われず、canvas のストリームがそのまま使われる。
    expect(instance.stream).toBe(canvasStream)
    instance.emitData(new Blob(['video-only']))
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(await blob.text()).toBe('video-only')
  })

  it('N345-VR-12: 録画中の二重 start は 2 個目の MediaRecorder を作らず、例外も投げない', () => {
    const { deps, captureStream } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    expect(recorder.start()).toBe(false)
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    expect(captureStream).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(true)
  })

  it('N345-VR-13: stop はチャンクを流れた順序で結合して 1 回だけ保存する', async () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['aa']))
    instance.emitData(new Blob(['b']))
    instance.emitData(new Blob(['ccc']))
    recorder.stop()
    expect(instance.stopCalls).toBe(1)
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(blob.size).toBe(6)
    expect(await blob.text()).toBe('aabccc')
    // 実装は選択 MIME (コーデック指定込み) をそのまま Blob type に使う。
    expect(blob.type).toBe('video/webm;codecs=vp9,opus')
    expect(onComplete.mock.calls[0][1]).toBe(
      'amanuma-replay-20261219-030405.webm'
    )
    expect(recorder.isRecording()).toBe(false)
  })

  it('N345-VR-14: チャンク 0 件で stop しても例外なく空 Blob が 1 回だけ保存される', async () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(blob.size).toBe(0)
    expect(await blob.text()).toBe('')
  })

  it('N345-VR-15: stop 後の遅延チャンクと二重 stop で保存は増えない', () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['x']))
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    // 停止完了後に遅れて届いたチャンクと、録画中でない stop は no-op。
    instance.emitData(new Blob(['late']))
    expect(() => recorder.stop()).not.toThrow()
    expect(instance.stopCalls).toBe(1)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
  })

  it('N345-VR-16: MediaRecorder 生成が throw する start は状態を変えず、復旧後の再 start が成功する', () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    FakeMediaRecorder.ctorThrows = true
    expect(() => recorder.start()).not.toThrow()
    expect(recorder.start()).toBe(false)
    expect(recorder.isRecording()).toBe(false)
    expect(onComplete).not.toHaveBeenCalled()
    // 失敗はキャッシュされない。
    FakeMediaRecorder.ctorThrows = false
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording()).toBe(true)

    // recorder.start() 自体が throw する経路でも同じく状態不変。
    const second = makeDeps()
    const recorder2 = new ReplayVideoRecorder(second.deps)
    FakeMediaRecorder.startThrows = true
    expect(recorder2.start()).toBe(false)
    expect(recorder2.isRecording()).toBe(false)
    expect(second.onComplete).not.toHaveBeenCalled()
    FakeMediaRecorder.startThrows = false
    expect(recorder2.start()).toBe(true)
  })

  it('N345-VR-17: 録画中エラーは onError へ通知され、録画状態と音声貸出が畳まれ、部分チャンクは保存されない', () => {
    const audioTrack: FakeTrack = { kind: 'audio', id: 'audio-1' }
    const audioStream = new FakeMediaStream([audioTrack])
    const releaseAudioStream = vi.fn()
    const onError = vi.fn()
    const { deps, onComplete } = makeDeps({
      getAudioStream: () => audioStream as unknown as MediaStream,
      releaseAudioStream,
      onError,
    })
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    // onerror が配線されていること自体を pin する。
    expect(instance.onerror).not.toBeNull()
    instance.emitData(new Blob(['partial']))
    const failure = new Error('recorder exploded')
    expect(() => instance.emitError(failure)).not.toThrow()
    // エラーは保存とは別口で、同じエラー参照のまま通知される。
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBe(failure)
    // 録画中フラグは残留せず、借りた音声は返却される。
    expect(recorder.isRecording()).toBe(false)
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
    // 部分チャンクでの保存はしない。エラー後の遅延 onstop / stop
    // でも保存は起きない (ハンドラは外れている)。
    expect(onComplete).not.toHaveBeenCalled()
    expect(instance.onstop).toBeNull()
    expect(() => recorder.stop()).not.toThrow()
    instance.stop()
    expect(onComplete).not.toHaveBeenCalled()
    // エラーは恒常無効化にならない: 次回 start が成功し、通常どおり
    // 保存まで進む (onError は増えない)。
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording()).toBe(true)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(releaseAudioStream).toHaveBeenCalledTimes(2)
  })

  it('N345-VR-18: isTypeSupported が throw する候補は未対応として読み替え、次候補へ進む', () => {
    const picked = pickVideoMimeType(m => {
      if (m === 'video/webm;codecs=vp9,opus') {
        throw new Error('isTypeSupported exploded')
      }
      return true
    })
    expect(picked).toBe('video/webm;codecs=vp8,opus')
    // 全候補 throw なら対応不可 (null)。
    expect(
      pickVideoMimeType(() => {
        throw new Error('always throws')
      })
    ).toBeNull()
    FakeMediaRecorder.supported = () => {
      throw new Error('always throws')
    }
    const { deps } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.isSupported()).toBe(false)
    expect(recorder.start()).toBe(false)
  })

  it('N345-VR-19: 終了通知は stop() 直後ではなく onstop 完了時に 1 回だけ発火し、購読解除先には届かない', () => {
    FakeMediaRecorder.deferOnstop = true
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    const endedRemoved = vi.fn()
    recorder.onRecordingEnded(ended)
    const unsubscribe = recorder.onRecordingEnded(endedRemoved)
    unsubscribe()
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    recorder.stop()
    expect(instance.stopCalls).toBe(1)
    // stop() を呼んだだけではまだ終わっていない (実 MediaRecorder の
    // 非同期 onstop 相当): 録画中のままで、通知も保存も起きない。
    expect(recorder.isRecording()).toBe(true)
    expect(ended).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    // onstop 完了で idle に戻り、終了通知がちょうど 1 回発火する。
    instance.onstop?.()
    expect(recorder.isRecording()).toBe(false)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(endedRemoved).not.toHaveBeenCalled()
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('N345-VR-20: 録画中エラーの復帰でも終了通知が 1 回発火し、遅延 onstop では再通知されない', () => {
    const onError = vi.fn()
    const { deps, onComplete } = makeDeps({ onError })
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitError(new Error('recorder exploded'))
    // エラー復帰で idle に戻り、終了通知がエラー通知と並んで発火する。
    expect(recorder.isRecording()).toBe(false)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()
    // ハンドラは外れているため、遅れて onstop が来ても通知・保存は
    // 増えない。
    expect(instance.onstop).toBeNull()
    instance.onstop?.()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()
  })
  it('N345-VR-21: 停止処理中 (onstop 未着) の二重 stop は no-op で、保存はちょうど 1 回起きる (レビュー M1)', async () => {
    // 実 MediaRecorder の state 遷移 + 非同期 onstop を再現する:
    // 1 回目の stop で inactive 化し、2 回目の stop は本来
    // InvalidStateError を throw する。
    FakeMediaRecorder.statefulStop = true
    FakeMediaRecorder.deferOnstop = true
    const audioTrack: FakeTrack = { kind: 'audio', id: 'audio-1' }
    const audioStream = new FakeMediaStream([audioTrack])
    const releaseAudioStream = vi.fn()
    const { deps, onComplete } = makeDeps({
      getAudioStream: () => audioStream as unknown as MediaStream,
      releaseAudioStream,
    })
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['kept']))
    // 停止を開始する。実レコーダは inactive 化するが onstop は未着。
    expect(() => recorder.stop()).not.toThrow()
    expect(instance.stopCalls).toBe(1)
    expect(instance.state).toBe('inactive')
    // 停止処理中の 2 回目・3 回目の stop はラッパ側で no-op になる:
    // 実レコーダへは委譲されず (throw しない)、チャンク破棄・
    // ハンドラ解除・貸出返却・終了通知のいずれも起きない。
    expect(() => recorder.stop()).not.toThrow()
    expect(() => recorder.stop()).not.toThrow()
    expect(instance.stopCalls).toBe(1)
    expect(recorder.isRecording()).toBe(true)
    expect(instance.onstop).not.toBeNull()
    expect(releaseAudioStream).not.toHaveBeenCalled()
    expect(ended).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    // キュー済みの onstop が到着すれば、保存はちょうど 1 回起き、
    // チャンクは保たれ、貸出返却と終了通知も 1 回ずつになる。
    instance.onstop?.()
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(await blob.text()).toBe('kept')
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
    // フラグはリセットされている: 次の録画も通常どおり停止できる。
    expect(recorder.start()).toBe(true)
    const second = FakeMediaRecorder.instances[1]
    recorder.stop()
    expect(second.stopCalls).toBe(1)
    second.onstop?.()
    expect(onComplete).toHaveBeenCalledTimes(2)
    expect(ended).toHaveBeenCalledTimes(2)
  })

  it('N345-VR-22: abort は停止完了しても Blob を渡さず、チャンク破棄・音声返却・終了通知だけを行う (Issue #352)', () => {
    const audioTrack: FakeTrack = { kind: 'audio', id: 'audio-1' }
    const audioStream = new FakeMediaStream([audioTrack])
    const releaseAudioStream = vi.fn()
    const { deps, onComplete } = makeDeps({
      getAudioStream: () => audioStream as unknown as MediaStream,
      releaseAudioStream,
    })
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['discarded']))
    recorder.abort()
    expect(instance.stopCalls).toBe(1)
    // 停止完了 (onstop) しても完了受け渡しは起きず、後始末だけが
    // 通常停止と同じに行われる。
    expect(onComplete).not.toHaveBeenCalled()
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
    // 録画中でない abort は no-op で、次の録画は通常どおり完了する。
    expect(() => recorder.abort()).not.toThrow()
    expect(recorder.start()).toBe(true)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('N345-VR-23: 通常停止の処理中 (onstop 未着) の abort は停止を破棄へ格上げする (Issue #352)', () => {
    FakeMediaRecorder.deferOnstop = true
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['discarded']))
    recorder.stop()
    expect(instance.stopCalls).toBe(1)
    // 停止処理中の abort は実レコーダへ二重に委譲せず、フラグだけ
    // 立てる: onstop 到着時に Blob は渡らない。
    recorder.abort()
    expect(instance.stopCalls).toBe(1)
    expect(recorder.isRecording()).toBe(true)
    instance.onstop?.()
    expect(onComplete).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
  })

  it('N345-VR-24: 世代番号は開始成功ごとに増え、完了受け渡しにそのセッションの番号が同伴する (Issue #352 世代ガード)', () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.sessionId()).toBe(0)
    // 開始失敗では増えない。
    FakeMediaRecorder.ctorThrows = true
    expect(recorder.start()).toBe(false)
    expect(recorder.sessionId()).toBe(0)
    FakeMediaRecorder.ctorThrows = false
    expect(recorder.start()).toBe(true)
    expect(recorder.sessionId()).toBe(1)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete.mock.calls[0][2]).toBe(1)
    // 次のセッションは 2 になり、完了にも 2 が同伴する。
    expect(recorder.start()).toBe(true)
    expect(recorder.sessionId()).toBe(2)
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(2)
    expect(onComplete.mock.calls[1][2]).toBe(2)
  })

  it('N352-QA-27: ファイル名は日付境界 (ゼロ埋め / 年末 / 年跨ぎ) でも YYYYMMDD-HHmmss で固定される', () => {
    // 1 桁の月・日・時・分・秒はゼロ埋めされる。
    expect(replayVideoFilename(new Date(2027, 0, 5, 9, 8, 7), 'webm')).toBe(
      'amanuma-replay-20270105-090807.webm'
    )
    // 年末 23:59:59。
    expect(
      replayVideoFilename(new Date(2026, 11, 31, 23, 59, 59), 'webm')
    ).toBe('amanuma-replay-20261231-235959.webm')
    // 年跨ぎ (翌年 1 月 1 日 00:00:00)。
    expect(replayVideoFilename(new Date(2027, 0, 1, 0, 0, 0), 'webm')).toBe(
      'amanuma-replay-20270101-000000.webm'
    )
  })

  it('N352-QA-05: abort 処理中 (onstop 未着) の stop() は破棄を格下げせず、受け渡しは起きない (表 C7)', () => {
    FakeMediaRecorder.deferOnstop = true
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['discarded']))
    recorder.abort()
    expect(instance.stopCalls).toBe(1)
    // 破棄停止の処理中に通常の stop() を呼んでも、実レコーダへは
    // 委譲されず、破棄フラグも下がらない。
    recorder.stop()
    expect(instance.stopCalls).toBe(1)
    expect(recorder.isRecording()).toBe(true)
    instance.onstop?.()
    expect(onComplete).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
  })

  it('N352-QA-06: stop / abort 処理中 (onstop 未着) の onerror は状態を畳み、終了通知・onError 各 1 回で次回 start が成功する (表 C8)', () => {
    FakeMediaRecorder.deferOnstop = true
    // 通常停止の処理中にエラーが来る経路。
    const onError = vi.fn()
    const first = makeDeps({ onError })
    const recorder = new ReplayVideoRecorder(first.deps)
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['partial']))
    recorder.stop()
    expect(instance.stopCalls).toBe(1)
    expect(recorder.isRecording()).toBe(true)
    const failure = new Error('stop pending error')
    instance.emitError(failure)
    // 受け渡しはなく、終了通知と onError が 1 回ずつ、状態は畳まれる。
    expect(first.onComplete).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBe(failure)
    expect(recorder.isRecording()).toBe(false)
    // ハンドラは外れているため、遅延 onstop では何も起きない。
    expect(instance.onstop).toBeNull()
    instance.onstop?.()
    expect(ended).toHaveBeenCalledTimes(1)
    expect(first.onComplete).not.toHaveBeenCalled()
    // 状態が畳まれているため次回 start が成功する。
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording()).toBe(true)

    // 破棄停止の処理中にエラーが来る経路も同じ後始末になる。
    const onError2 = vi.fn()
    const second = makeDeps({ onError: onError2 })
    const recorder2 = new ReplayVideoRecorder(second.deps)
    const ended2 = vi.fn()
    recorder2.onRecordingEnded(ended2)
    expect(recorder2.start()).toBe(true)
    const instance2 =
      FakeMediaRecorder.instances[FakeMediaRecorder.instances.length - 1]
    recorder2.abort()
    expect(instance2.stopCalls).toBe(1)
    const failure2 = new Error('abort pending error')
    instance2.emitError(failure2)
    expect(second.onComplete).not.toHaveBeenCalled()
    expect(ended2).toHaveBeenCalledTimes(1)
    expect(onError2).toHaveBeenCalledTimes(1)
    expect(onError2.mock.calls[0][0]).toBe(failure2)
    expect(recorder2.isRecording()).toBe(false)
    expect(recorder2.start()).toBe(true)
    expect(recorder2.isRecording()).toBe(true)
  })

  it('N352-QA-23: onRecordingError 購読へは終了通知より先にエラーが届き、購読解除後は届かない (レビュー S1)', () => {
    const { deps } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    const order: string[] = []
    const onErr = vi.fn((_error: unknown) => {
      order.push('error')
    })
    const unsubscribe = recorder.onRecordingError(onErr)
    recorder.onRecordingEnded(() => {
      order.push('ended')
    })
    expect(recorder.start()).toBe(true)
    const failure = new Error('subscribed error')
    FakeMediaRecorder.instances[0].emitError(failure)
    expect(onErr).toHaveBeenCalledTimes(1)
    expect(onErr.mock.calls[0][0]).toBe(failure)
    // 発火順序: エラー通知 → 終了通知 (S1 の世代無効化が保留再試行の
    // 新世代を巻き添えにしないための順序)。
    expect(order).toEqual(['error', 'ended'])
    // 購読解除後は届かない。
    unsubscribe()
    expect(recorder.start()).toBe(true)
    FakeMediaRecorder.instances[
      FakeMediaRecorder.instances.length - 1
    ].emitError(new Error('after unsubscribe'))
    expect(onErr).toHaveBeenCalledTimes(1)
  })

  it('N352-QA-24: stop() 自体が throw する後始末でも、エラー通知 → 終了通知の順で届き、完了受け渡しは起きず次回 start が可能になる (レビュー第2ラウンド N-R2-1)', () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    const order: string[] = []
    const onErr = vi.fn((_error: unknown) => {
      order.push('error')
    })
    recorder.onRecordingError(onErr)
    recorder.onRecordingEnded(() => {
      order.push('ended')
    })
    expect(recorder.start()).toBe(true)
    FakeMediaRecorder.instances[0].emitData(new Blob(['a']))
    FakeMediaRecorder.stopThrows = true
    recorder.stop()
    // catch 経路でも契約は統一される: エラー通知が先、終了通知が後。
    // 受け側 (ReplayScene) の受け入れ世代はエラー通知で無効化される。
    expect(onErr).toHaveBeenCalledTimes(1)
    expect(onErr.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(order).toEqual(['error', 'ended'])
    expect(onComplete).not.toHaveBeenCalled()
    expect(recorder.isRecording()).toBe(false)
    // 状態は畳まれており、次の録画を開始できる。
    FakeMediaRecorder.stopThrows = false
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording()).toBe(true)
  })

  it('N352-QA-07: abort 要求後・onstop 前に届いたチャンクも破棄され、次の録画へ混入しない', async () => {
    FakeMediaRecorder.deferOnstop = true
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['a']))
    recorder.abort()
    // 破棄要求の後、onstop 到着前に滑り込んだチャンクも破棄対象で、
    // 完了受け渡しは起きない。
    instance.emitData(new Blob(['late']))
    instance.onstop?.()
    expect(onComplete).not.toHaveBeenCalled()
    expect(recorder.isRecording()).toBe(false)
    // 破棄したチャンクは次の録画の Blob へ混入しない。
    expect(recorder.start()).toBe(true)
    const second = FakeMediaRecorder.instances[1]
    second.emitData(new Blob(['b']))
    recorder.stop()
    second.onstop?.()
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(blob.size).toBe(1)
    expect(await blob.text()).toBe('b')
  })

  it('N352-QA-29: size 0 のチャンクと data が null の dataavailable は Blob に混入しない', async () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob([]))
    instance.ondataavailable?.({ data: null as unknown as Blob })
    instance.emitData(new Blob(['x']))
    recorder.stop()
    expect(onComplete).toHaveBeenCalledTimes(1)
    const blob = onComplete.mock.calls[0][0] as Blob
    expect(blob.size).toBe(1)
    expect(await blob.text()).toBe('x')
  })

  it('N352-QA-30: 終了通知の購読者が throw しても onComplete は呼ばれ、他の購読者へも届き、状態は idle に戻る', () => {
    const { deps, onComplete } = makeDeps()
    const recorder = new ReplayVideoRecorder(deps)
    recorder.onRecordingEnded(() => {
      throw new Error('listener exploded')
    })
    const ended = vi.fn()
    recorder.onRecordingEnded(ended)
    expect(recorder.start()).toBe(true)
    const instance = FakeMediaRecorder.instances[0]
    instance.emitData(new Blob(['x']))
    expect(() => recorder.stop()).not.toThrow()
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(recorder.isRecording()).toBe(false)
  })
})
