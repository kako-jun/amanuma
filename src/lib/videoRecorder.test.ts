/**
 * canvas 録画基盤のテスト (Issue #346、観点 VR-01〜VR-21)。
 *
 * `MediaRecorder` は `vi.stubGlobal` のフェイクで差し替え、
 * canvas は `captureStream` を持つ最小の偽物を使う。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CanvasClipRecorder,
  createCanvasClipRecorder,
  pickRecordingMimeType,
  recordingExtensionForMimeType,
} from './videoRecorder'

const VP9 = 'video/webm;codecs=vp9,opus'
const VP8 = 'video/webm;codecs=vp8,opus'
const WEBM = 'video/webm'
const MP4 = 'video/mp4'

class FakeMediaStream {
  tracks: unknown[] = []
  addTrack = vi.fn((track: unknown) => {
    this.tracks.push(track)
  })
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = []
  static supported: (mimeType: string) => boolean = () => true
  static ctorThrows = false
  static isTypeSupported = vi.fn((mimeType: string) =>
    FakeMediaRecorder.supported(mimeType)
  )

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  stream: unknown
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  start = vi.fn((_timeslice?: number) => {
    this.state = 'recording'
  })
  stop = vi.fn(() => {
    this.state = 'inactive'
    this.onstop?.()
  })

  constructor(stream: unknown, opts: { mimeType: string }) {
    if (FakeMediaRecorder.ctorThrows) {
      throw new Error('MediaRecorder unavailable')
    }
    this.stream = stream
    this.mimeType = opts.mimeType
    FakeMediaRecorder.instances.push(this)
  }
}

function fakeCanvas(stream = new FakeMediaStream()) {
  return {
    captureStream: vi.fn((_fps?: number) => stream),
    stream,
  }
}

function asCanvas(c: unknown): HTMLCanvasElement {
  return c as HTMLCanvasElement
}

beforeEach(() => {
  FakeMediaRecorder.instances = []
  FakeMediaRecorder.supported = () => true
  FakeMediaRecorder.ctorThrows = false
  FakeMediaRecorder.isTypeSupported.mockClear()
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pickRecordingMimeType (VR-01〜VR-07、DT-4)', () => {
  it('VR-01: 引数 null では null', () => {
    expect(pickRecordingMimeType(null)).toBeNull()
  })

  it('VR-02: vp9 のみ対応なら vp9 を返す', () => {
    expect(pickRecordingMimeType(m => m === VP9)).toBe(VP9)
  })

  it('VR-03: vp9 が false で vp8 が true なら vp8 を返す', () => {
    expect(pickRecordingMimeType(m => m === VP8)).toBe(VP8)
  })

  it('VR-04: webm 系が全滅で mp4 のみ対応なら mp4 を返す', () => {
    expect(pickRecordingMimeType(m => m === MP4)).toBe(MP4)
  })

  it('VR-05: 全て false なら null', () => {
    expect(pickRecordingMimeType(() => false)).toBeNull()
  })

  it('VR-06: 判定が throw した候補は飛ばして後続の候補を使う', () => {
    const fn = (m: string): boolean => {
      if (m === VP9) throw new Error('unsupported query')
      return m === VP8
    }
    expect(pickRecordingMimeType(fn)).toBe(VP8)
  })

  it('VR-07: 全候補で throw しても例外は漏れず null', () => {
    const fn = (): boolean => {
      throw new Error('always throws')
    }
    expect(() => pickRecordingMimeType(fn)).not.toThrow()
    expect(pickRecordingMimeType(fn)).toBeNull()
  })
})

describe('recordingExtensionForMimeType (VR-08)', () => {
  it("VR-08: mp4 を含めば 'mp4'、それ以外は 'webm'", () => {
    expect(recordingExtensionForMimeType(MP4)).toBe('mp4')
    expect(recordingExtensionForMimeType(WEBM)).toBe('webm')
    expect(recordingExtensionForMimeType(VP9)).toBe('webm')
  })
})

describe('createCanvasClipRecorder (VR-09 / VR-21)', () => {
  it('VR-09a: MediaRecorder が無い環境では null', () => {
    vi.stubGlobal('MediaRecorder', undefined)
    expect(createCanvasClipRecorder(asCanvas(fakeCanvas()))).toBeNull()
  })

  it('VR-09b: captureStream が無い canvas では null', () => {
    expect(createCanvasClipRecorder(asCanvas({}))).toBeNull()
  })

  it('VR-09c: 対応 mime が無い環境では null', () => {
    FakeMediaRecorder.supported = () => false
    expect(createCanvasClipRecorder(asCanvas(fakeCanvas()))).toBeNull()
  })

  it('VR-21: opts.mimeType の上書きが交渉より優先され extension も追随する', () => {
    FakeMediaRecorder.supported = () => false
    const recorder = createCanvasClipRecorder(asCanvas(fakeCanvas()), {
      mimeType: MP4,
    })
    expect(recorder).not.toBeNull()
    expect(recorder!.mimeType).toBe(MP4)
    expect(recorder!.extension).toBe('mp4')
  })
})

describe('CanvasClipRecorder (VR-10〜VR-20)', () => {
  function makeRecorder(
    opts: ConstructorParameters<typeof CanvasClipRecorder>[2] = {},
    canvas = fakeCanvas()
  ) {
    const recorder = new CanvasClipRecorder(asCanvas(canvas), WEBM, opts)
    return { recorder, canvas }
  }

  it('VR-10: start は captureStream(30) を呼び MediaRecorder を mime 指定で作り start(200) する', () => {
    const { recorder, canvas } = makeRecorder()
    expect(recorder.start()).toBe(true)
    expect(canvas.captureStream).toHaveBeenCalledWith(30)
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    const mr = FakeMediaRecorder.instances[0]
    expect(mr.mimeType).toBe(WEBM)
    expect(mr.stream).toBe(canvas.stream)
    expect(mr.start).toHaveBeenCalledWith(200)
    expect(recorder.isRecording).toBe(true)
  })

  it('VR-11: frameRate 指定が captureStream へ渡る', () => {
    const { recorder, canvas } = makeRecorder({ frameRate: 24 })
    expect(recorder.start()).toBe(true)
    expect(canvas.captureStream).toHaveBeenCalledWith(24)
  })

  it('VR-12a: getAudioStream の音声トラックだけが映像ストリームへ追加される', () => {
    const audioTrack = { kind: 'audio', id: 'a1' }
    const videoTrack = { kind: 'video', id: 'v1' }
    const audioStream = {
      getAudioTracks: () => [audioTrack],
      getTracks: () => [audioTrack, videoTrack],
    }
    const { recorder, canvas } = makeRecorder({
      getAudioStream: () => audioStream as unknown as MediaStream,
    })
    expect(recorder.start()).toBe(true)
    expect(canvas.stream.addTrack).toHaveBeenCalledTimes(1)
    expect(canvas.stream.addTrack).toHaveBeenCalledWith(audioTrack)
  })

  it('VR-12b: getAudioStream が null なら映像のみで録画する', () => {
    const { recorder, canvas } = makeRecorder({
      getAudioStream: () => null,
    })
    expect(recorder.start()).toBe(true)
    expect(canvas.stream.addTrack).not.toHaveBeenCalled()
  })

  it('VR-13: 録画中の 2 回目の start は false で MediaRecorder は作り直されない', () => {
    const { recorder } = makeRecorder()
    expect(recorder.start()).toBe(true)
    expect(recorder.start()).toBe(false)
    expect(FakeMediaRecorder.instances).toHaveLength(1)
  })

  it('VR-14: MediaRecorder 生成が throw する start は false で isRecording=false のまま再試行できる', () => {
    const { recorder } = makeRecorder()
    FakeMediaRecorder.ctorThrows = true
    expect(recorder.start()).toBe(false)
    expect(recorder.isRecording).toBe(false)
    FakeMediaRecorder.ctorThrows = false
    expect(recorder.start()).toBe(true)
    expect(recorder.isRecording).toBe(true)
  })

  it('VR-14b: start が音声ストリーム取得後に MediaRecorder 生成で失敗したら releaseAudioStream が呼ばれる (バグ疑い3)', () => {
    const releaseAudioStream = vi.fn()
    const audioStream = { getAudioTracks: () => [] }
    const { recorder } = makeRecorder({
      getAudioStream: () => audioStream as unknown as MediaStream,
      releaseAudioStream,
    })
    FakeMediaRecorder.ctorThrows = true
    expect(recorder.start()).toBe(false)
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
  })

  it('VR-15: stop はチャンクを mime タイプの Blob にまとめ、サイズ 0 の dataavailable は含めない', async () => {
    const { recorder } = makeRecorder()
    recorder.start()
    const mr = FakeMediaRecorder.instances[0]
    mr.ondataavailable?.({ data: new Blob(['abc']) })
    mr.ondataavailable?.({ data: new Blob([]) })
    mr.ondataavailable?.({ data: new Blob(['de']) })
    const blob = await recorder.stop()
    expect(blob).not.toBeNull()
    expect(blob!.type).toBe(WEBM)
    expect(blob!.size).toBe(5)
    expect(await blob!.text()).toBe('abcde')
  })

  it('VR-16: 録画していない stop は null で releaseAudioStream も呼ばれない', async () => {
    const releaseAudioStream = vi.fn()
    const { recorder } = makeRecorder({ releaseAudioStream })
    await expect(recorder.stop()).resolves.toBeNull()
    expect(releaseAudioStream).not.toHaveBeenCalled()
  })

  it('VR-17: stop 成功時は releaseAudioStream が 1 回呼ばれ、2 回目の stop は null', async () => {
    const releaseAudioStream = vi.fn()
    const { recorder } = makeRecorder({ releaseAudioStream })
    recorder.start()
    const mr = FakeMediaRecorder.instances[0]
    mr.ondataavailable?.({ data: new Blob(['x']) })
    const blob = await recorder.stop()
    expect(blob).not.toBeNull()
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
    await expect(recorder.stop()).resolves.toBeNull()
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
  })

  it('VR-18: チャンクが無い stop は null だが releaseAudioStream は呼ばれる', async () => {
    const releaseAudioStream = vi.fn()
    const { recorder } = makeRecorder({ releaseAudioStream })
    recorder.start()
    await expect(recorder.stop()).resolves.toBeNull()
    expect(releaseAudioStream).toHaveBeenCalledTimes(1)
  })

  it('VR-19: recorder.state が inactive の stop は onstop を待たずにチャンクを返す', async () => {
    const { recorder } = makeRecorder()
    recorder.start()
    const mr = FakeMediaRecorder.instances[0]
    mr.ondataavailable?.({ data: new Blob(['zz']) })
    // 既に inactive で onstop は二度と発火しない状態を再現する。
    mr.state = 'inactive'
    mr.stop = vi.fn(() => {
      throw new Error('must not be called')
    })
    const blob = await recorder.stop()
    expect(blob).not.toBeNull()
    expect(blob!.size).toBe(2)
    expect(mr.stop).not.toHaveBeenCalled()
  })

  it('VR-20: recorder.stop() が throw し onstop も発火しない stop() はハングせずチャンクまたは null が返る (バグ疑い1)', async () => {
    const { recorder } = makeRecorder()
    recorder.start()
    const mr = FakeMediaRecorder.instances[0]
    mr.ondataavailable?.({ data: new Blob(['q']) })
    mr.stop = vi.fn(() => {
      throw new Error('stop failed')
    })
    const result = await Promise.race([
      recorder.stop(),
      new Promise<string>(resolve =>
        setTimeout(() => resolve('__timeout__'), 300)
      ),
    ])
    expect(result).not.toBe('__timeout__')
    expect(
      result === null || (result as Blob).size === 1
    ).toBe(true)
  })
})
