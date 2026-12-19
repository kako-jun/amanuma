// @vitest-environment jsdom
/**
 * GIF クリップレコーダのテスト (Issue #346、観点 GR-01〜GR-16)。
 *
 * 注入の形は実装準拠: `captureFrame`、`setIntervalFn` /
 * `clearIntervalFn` (コールバックを捕捉するフェイクタイマ)、
 * `yieldFn` (手動解決プロミス可)。作業 canvas は
 * `document.createElement('canvas')` 経由なので、`getContext('2d')`
 * が `{ drawImage, getImageData }` を返すフェイク canvas を
 * プロトタイプ差し替えで差す (jsdom 標準の getContext は null)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GIF_FRAME_INTERVAL_MS,
  GIF_TARGET_WIDTH_PX,
  GifClipRecorder,
} from './gifClipRecorder'
import { buildPalette } from './gifEncoder'

type PixelAt = (x: number, y: number) => [number, number, number, number]

const pixelSources = new WeakMap<HTMLCanvasElement, PixelAt>()

function makeSource(
  width: number,
  height: number,
  pixelAt: PixelAt
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  pixelSources.set(canvas, pixelAt)
  return canvas
}

const solid =
  (r: number, g: number, b: number, a = 255): PixelAt =>
  () => [r, g, b, a]

// ----------------------------------------------------------------------
// フェイク 2D コンテキスト (getContext の差し替え)
// ----------------------------------------------------------------------

interface CtxState {
  source: HTMLCanvasElement | null
  /** getImageData をこの回数だけ例外にする。 */
  throwCount: number
}

let ctxState: CtxState
let contextReturnsNull = false
const originalGetContext = HTMLCanvasElement.prototype.getContext

function makeFakeCtx(state: CtxState) {
  return {
    drawImage(source: HTMLCanvasElement) {
      state.source = source
    },
    getImageData(_x: number, _y: number, w: number, h: number) {
      if (state.throwCount > 0) {
        state.throwCount--
        throw new Error('getImageData failed')
      }
      const src = state.source
      const pixelAt = src ? pixelSources.get(src) : undefined
      const srcW = src?.width ?? w
      const srcH = src?.height ?? h
      const data = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const sx = Math.min(srcW - 1, Math.floor((x * srcW) / w))
          const sy = Math.min(srcH - 1, Math.floor((y * srcH) / h))
          const [r, g, b, a] = pixelAt?.(sx, sy) ?? [0, 0, 0, 255]
          const o = (y * w + x) * 4
          data[o] = r
          data[o + 1] = g
          data[o + 2] = b
          data[o + 3] = a
        }
      }
      return { data, width: w, height: h }
    },
  }
}

beforeEach(() => {
  ctxState = { source: null, throwCount: 0 }
  contextReturnsNull = false
  HTMLCanvasElement.prototype.getContext = function () {
    if (contextReturnsNull) return null
    return makeFakeCtx(ctxState)
  } as typeof HTMLCanvasElement.prototype.getContext
})

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

// ----------------------------------------------------------------------
// フェイクタイマ
// ----------------------------------------------------------------------

function fakeTimers() {
  let callback: (() => void) | null = null
  let registeredMs: number | null = null
  const timerId = 4242
  const clearedIds: unknown[] = []
  const setIntervalFn = vi.fn((fn: () => void, ms: number) => {
    callback = fn
    registeredMs = ms
    return timerId as unknown as ReturnType<typeof setInterval>
  })
  const clearIntervalFn = vi.fn((id: ReturnType<typeof setInterval>) => {
    clearedIds.push(id)
    if (id === (timerId as unknown as ReturnType<typeof setInterval>)) {
      callback = null
    }
  })
  return {
    setIntervalFn,
    clearIntervalFn,
    clearedIds,
    timerId,
    tick: () => callback?.(),
    get hasTimer() {
      return callback !== null
    },
    get ms() {
      return registeredMs
    },
  }
}

// ----------------------------------------------------------------------
// Blob の構造パース (フレーム数・遅延・GCT)
// ----------------------------------------------------------------------

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer())
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

interface GifSummary {
  width: number
  height: number
  gct: Uint8Array
  delays: number[]
  hasNetscape: boolean
  lastByte: number
}

function summarizeGif(bytes: Uint8Array): GifSummary {
  const u16 = (off: number): number => bytes[off] | (bytes[off + 1] << 8)
  const width = u16(6)
  const height = u16(8)
  const gct = bytes.subarray(13, 13 + 768)
  let pos = 13 + 768
  const delays: number[] = []
  let hasNetscape = false
  const skipSubBlocks = (): void => {
    while (pos < bytes.length) {
      const len = bytes[pos]
      pos++
      if (len === 0) break
      pos += len
    }
  }
  while (pos < bytes.length) {
    const marker = bytes[pos]
    if (marker === 0x3b) break
    if (marker === 0x21) {
      const label = bytes[pos + 1]
      if (label === 0xf9) delays.push(u16(pos + 4))
      if (label === 0xff) hasNetscape = true
      pos += 2
      skipSubBlocks()
      continue
    }
    if (marker === 0x2c) {
      pos += 10
      pos++ // 最小符号サイズ
      skipSubBlocks()
      continue
    }
    throw new Error(`unknown marker 0x${marker.toString(16)} at ${pos}`)
  }
  return {
    width,
    height,
    gct,
    delays,
    hasNetscape,
    lastByte: bytes[bytes.length - 1],
  }
}

/** 手動で解決する yieldFn ゲート (符号化の保留用)。 */
function manualYield() {
  let resolveGate: (() => void) | null = null
  let calls = 0
  const yieldFn = (): Promise<void> => {
    calls++
    if (calls === 1) {
      return new Promise<void>(resolve => {
        resolveGate = resolve
      })
    }
    return Promise.resolve()
  }
  return {
    yieldFn,
    release: () => resolveGate?.(),
    get calls() {
      return calls
    },
  }
}

describe('GifClipRecorder (GR-01〜GR-16)', () => {
  it('GR-01: start() 成功で即時キャプチャ 1 回とタイマ登録 (既定 125ms / カスタム値) が起き true', () => {
    const timers = fakeTimers()
    const captureFrame = vi.fn(() => makeSource(8, 6, solid(10, 20, 30)))
    const recorder = new GifClipRecorder({
      captureFrame,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    expect(recorder.start()).toBe(true)
    expect(captureFrame).toHaveBeenCalledTimes(1)
    expect(timers.setIntervalFn).toHaveBeenCalledTimes(1)
    expect(timers.ms).toBe(125)
    expect(timers.hasTimer).toBe(true)

    const timers2 = fakeTimers()
    const custom = new GifClipRecorder({
      captureFrame,
      frameIntervalMs: 250,
      setIntervalFn: timers2.setIntervalFn,
      clearIntervalFn: timers2.clearIntervalFn,
    })
    expect(custom.start()).toBe(true)
    expect(timers2.ms).toBe(250)
  })

  it('GR-02: 開始時 captureFrame が null では false でタイマ未登録、その後正常な source で再 start 成功', () => {
    const timers = fakeTimers()
    let source: HTMLCanvasElement | null = null
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    expect(recorder.start()).toBe(false)
    expect(timers.setIntervalFn).not.toHaveBeenCalled()
    expect(timers.hasTimer).toBe(false)
    source = makeSource(8, 6, solid(1, 2, 3))
    expect(recorder.start()).toBe(true)
    expect(timers.hasTimer).toBe(true)
  })

  it('GR-03: 開始時 getContext が null / 初回 getImageData が例外では false でタイマ未登録', () => {
    const source = makeSource(8, 6, solid(1, 2, 3))
    const timersA = fakeTimers()
    contextReturnsNull = true
    const a = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timersA.setIntervalFn,
      clearIntervalFn: timersA.clearIntervalFn,
    })
    expect(a.start()).toBe(false)
    expect(timersA.setIntervalFn).not.toHaveBeenCalled()

    contextReturnsNull = false
    ctxState.throwCount = 1
    const timersB = fakeTimers()
    const b = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timersB.setIntervalFn,
      clearIntervalFn: timersB.clearIntervalFn,
    })
    expect(b.start()).toBe(false)
    expect(timersB.setIntervalFn).not.toHaveBeenCalled()
  })

  it('GR-04: 録画中の 2 回目の start() は false で、追加キャプチャ・追加タイマなし', () => {
    const timers = fakeTimers()
    const captureFrame = vi.fn(() => makeSource(8, 6, solid(5, 5, 5)))
    const recorder = new GifClipRecorder({
      captureFrame,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    expect(recorder.start()).toBe(true)
    expect(recorder.start()).toBe(false)
    expect(captureFrame).toHaveBeenCalledTimes(1)
    expect(timers.setIntervalFn).toHaveBeenCalledTimes(1)
  })

  it('GR-05: 間隔キャプチャは tick ごとに 1 フレーム増え、null フレームの回はスキップされる', async () => {
    const timers = fakeTimers()
    let source: HTMLCanvasElement | null = makeSource(8, 6, solid(9, 9, 9))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    expect(recorder.start()).toBe(true) // 即時 1
    timers.tick() // +1
    source = null
    timers.tick() // スキップ
    source = makeSource(8, 6, solid(9, 9, 9))
    timers.tick() // +1
    const blob = await recorder.stop() // 最終 +1
    expect(blob).not.toBeNull()
    const summary = summarizeGif(await blobBytes(blob!))
    expect(summary.delays).toHaveLength(4) // 即時1 + 成功tick2 + 最終1
  })

  it('GR-06: tick 中の getImageData 例外はそのフレームだけスキップされ、録画は継続する', async () => {
    const timers = fakeTimers()
    const source = makeSource(8, 6, solid(3, 3, 3))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    expect(recorder.start()).toBe(true) // 即時 1
    ctxState.throwCount = 1
    timers.tick() // 例外でスキップ
    timers.tick() // 復帰して +1
    const blob = await recorder.stop() // 最終 +1
    const summary = summarizeGif(await blobBytes(blob!))
    expect(summary.delays).toHaveLength(3)
  })

  it('GR-07: stop() でタイマが登録 id で解除され、最終フレームが追加され、Blob は GIF89a / NETSCAPE / 0x3B 終端', async () => {
    const timers = fakeTimers()
    const source = makeSource(8, 6, solid(7, 7, 7))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    recorder.start()
    timers.tick()
    const blob = await recorder.stop()
    expect(timers.clearIntervalFn).toHaveBeenCalledTimes(1)
    expect(timers.clearedIds[0]).toBe(
      timers.timerId as unknown as ReturnType<typeof setInterval>
    )
    expect(blob).not.toBeNull()
    expect(blob!.type).toBe('image/gif')
    const bytes = await blobBytes(blob!)
    expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe('GIF89a')
    const summary = summarizeGif(bytes)
    expect(summary.hasNetscape).toBe(true)
    expect(summary.lastByte).toBe(0x3b)
    expect(summary.delays).toHaveLength(3) // 即時1 + tick1 + 最終1
  })

  it('GR-08: フレーム遅延は既定 125ms → 12cs (10ms 単位へ切り捨て)、カスタム 50ms → 5cs', async () => {
    const source = makeSource(8, 6, solid(1, 1, 1))
    const timersA = fakeTimers()
    const a = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timersA.setIntervalFn,
      clearIntervalFn: timersA.clearIntervalFn,
    })
    a.start()
    const blobA = await a.stop()
    expect(summarizeGif(await blobBytes(blobA!)).delays).toEqual([12, 12])

    const timersB = fakeTimers()
    const b = new GifClipRecorder({
      captureFrame: () => source,
      frameIntervalMs: 50,
      setIntervalFn: timersB.setIntervalFn,
      clearIntervalFn: timersB.clearIntervalFn,
    })
    b.start()
    const blobB = await b.stop()
    expect(summarizeGif(await blobBytes(blobB!)).delays).toEqual([5, 5])
  })

  it('GR-09: 縮小は幅 400 上限・アスペクト比維持・拡大なし・高さ最小 1', async () => {
    const cases: {
      src: [number, number]
      expected: [number, number]
    }[] = [
      { src: [960, 600], expected: [400, 250] },
      { src: [100, 50], expected: [100, 50] },
      { src: [1000, 1], expected: [400, 1] },
    ]
    for (const { src, expected } of cases) {
      const timers = fakeTimers()
      const source = makeSource(src[0], src[1], solid(2, 2, 2))
      const recorder = new GifClipRecorder({
        captureFrame: () => source,
        setIntervalFn: timers.setIntervalFn,
        clearIntervalFn: timers.clearIntervalFn,
      })
      expect(recorder.start()).toBe(true)
      const blob = await recorder.stop()
      const summary = summarizeGif(await blobBytes(blob!))
      expect([summary.width, summary.height]).toEqual(expected)
    }
  })

  it('GR-10: フレーム 0 枚では stop() は null (未開始 / 停止後の再 stop)', async () => {
    const timers = fakeTimers()
    const source = makeSource(8, 6, solid(4, 4, 4))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    await expect(recorder.stop()).resolves.toBeNull()
    expect(recorder.start()).toBe(true)
    await expect(recorder.stop()).resolves.not.toBeNull()
    await expect(recorder.stop()).resolves.toBeNull()
  })

  it('GR-11: S1 再入: 符号化保留中は start() が false で、タイマ由来の追加キャプチャも起きない', async () => {
    const timers = fakeTimers()
    const gate = manualYield()
    const source = makeSource(8, 6, solid(6, 6, 6))
    const captureFrame = vi.fn(() => source)
    const recorder = new GifClipRecorder({
      captureFrame,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      yieldFn: gate.yieldFn,
    })
    recorder.start()
    timers.tick()
    const stopPromise = recorder.stop()
    // 符号化は yieldFn の初回で保留されている (encoding 中)。
    expect(gate.calls).toBe(1)
    expect(recorder.start()).toBe(false)
    const capturesAtPending = captureFrame.mock.calls.length
    timers.tick() // タイマは解除済みなので何も起きない
    expect(captureFrame.mock.calls.length).toBe(capturesAtPending)
    gate.release()
    await expect(stopPromise).resolves.not.toBeNull()
  })

  it('GR-12: S1 退避: 保留中に得た Blob のフレーム数は stop 時点の退避分だけ、完了後は再 start 成功', async () => {
    const timers = fakeTimers()
    const gate = manualYield()
    const source = makeSource(8, 6, solid(8, 8, 8))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      yieldFn: gate.yieldFn,
    })
    recorder.start() // 即時 1
    timers.tick() // +1
    const stopPromise = recorder.stop() // 最終 +1 = 退避 3 フレーム
    expect(recorder.start()).toBe(false)
    gate.release()
    const blob = await stopPromise
    expect(blob).not.toBeNull()
    const summary = summarizeGif(await blobBytes(blob!))
    expect(summary.delays).toHaveLength(3)
    // encoding が解けて再び開始できる。
    expect(recorder.start()).toBe(true)
    await recorder.stop()
  })

  it('GR-13: 符号化が reject しても finally で encoding が解け、次回 start() が成功する', async () => {
    const timers = fakeTimers()
    const source = makeSource(8, 6, solid(1, 3, 5))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      yieldFn: async () => {
        throw new Error('yield boom')
      },
    })
    recorder.start()
    await expect(recorder.stop()).rejects.toThrow('yield boom')
    expect(recorder.start()).toBe(true)
    await recorder.stop().catch(() => undefined)
  })

  it('GR-14: 符号化中の 2 回目の stop() は null を返すだけで、進行中の Blob は壊れない', async () => {
    const timers = fakeTimers()
    const gate = manualYield()
    const source = makeSource(8, 6, solid(2, 4, 6))
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      yieldFn: gate.yieldFn,
    })
    recorder.start() // 即時 1
    const first = recorder.stop() // 最終 +1 = 2 フレームで符号化保留
    await expect(recorder.stop()).resolves.toBeNull()
    gate.release()
    const blob = await first
    expect(blob).not.toBeNull()
    const summary = summarizeGif(await blobBytes(blob!))
    expect(summary.delays).toHaveLength(2)
  })

  it('GR-15: パレットは先頭フレームからのみ作られる (2 フレーム目の初出色は GCT に影響しない)', async () => {
    const timers = fakeTimers()
    const red = makeSource(4, 4, solid(255, 0, 0))
    const blue = makeSource(4, 4, solid(0, 0, 255))
    let source = red
    const recorder = new GifClipRecorder({
      captureFrame: () => source,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
    })
    recorder.start() // 先頭フレーム = 赤
    source = blue
    timers.tick() // 2 フレーム目で初めて青が出る
    source = red
    const blob = await recorder.stop()
    const summary = summarizeGif(await blobBytes(blob!))
    const firstFramePixels = new Uint8ClampedArray(4 * 4 * 4)
    for (let i = 0; i < 16; i++) {
      firstFramePixels[i * 4] = 255
      firstFramePixels[i * 4 + 3] = 255
    }
    expect(summary.gct).toEqual(buildPalette(firstFramePixels, 4, 4))
  })

  it("GR-16: extension === 'gif' で、定数は GIF_FRAME_INTERVAL_MS = 125 / GIF_TARGET_WIDTH_PX = 400", () => {
    const recorder = new GifClipRecorder({ captureFrame: () => null })
    expect(recorder.extension).toBe('gif')
    expect(GIF_FRAME_INTERVAL_MS).toBe(125)
    expect(GIF_TARGET_WIDTH_PX).toBe(400)
  })
})
