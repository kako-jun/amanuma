/**
 * SampleBank のユニットテスト (Issue #313)。
 *
 * ファイル SFX の WebAudio サンプルバンク (`sampleBank.ts`) を、
 * AudioContext と fetch を注入モックして検証する:
 * - ロード成功でバッファが登録され、play が `ctx.currentTime` に
 *   厳密に一致する when で即時スケジュールされること
 * - 失敗 (404 / fetch reject / decode reject) は黙殺され再試行が
 *   抑止されること、ただし FAILED_RETRY_INTERVAL_MS 経過後は
 *   nowFn 注入で 1 回だけ再試行が許可されること
 * - 機能検出に失敗する環境では黙って無効化されること
 * - clear() の世代ガードが破棄後の書き戻しと世代 race を防ぐこと
 *
 * 非同期 flush は microtask + macrotask の await で統一する
 * (fake timers は使わない)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FAILED_RETRY_INTERVAL_MS, SampleBank } from './sampleBank'

const URL_A = '/sounds/block-splash-1.ogg'
/** currentTime は 0 でない識別可能な値にし、start の when と厳密一致を見る。 */
const CURRENT_TIME = 3.75

/** 非同期ロードチェーンを最後まで流す (microtask + macrotask)。 */
async function flushAsync(): Promise<void> {
  await Promise.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
  await Promise.resolve()
}

/** 手動で解決できる Promise。 */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (v: T) => void
} {
  let resolve!: (v: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

interface SrcRec {
  buffer: unknown
  playbackRate: { value: number }
  connect: ReturnType<typeof vi.fn>
  start: ReturnType<typeof vi.fn>
}
interface GainRec {
  gain: { value: number }
  connect: ReturnType<typeof vi.fn>
}
interface CtxRec {
  currentTime: number
  state: string
  destination: { kind: string }
  sources: SrcRec[]
  gains: GainRec[]
  decodeAudioData: ReturnType<typeof vi.fn>
}

/**
 * SampleBank 用の AudioContext モック。
 * `playbackRate: { value: 1 }` と start 引数の記録が無いと、
 * 実装側の TypeError → false で偽陰性/偽陽性になるため必須。
 */
function makeCtx(
  opts: {
    state?: string
    decoded?: unknown
    throwOnCreateBufferSource?: boolean
    throwOnStart?: boolean
    decodeImpl?: (data: unknown) => Promise<unknown>
  } = {}
): CtxRec {
  const rec: CtxRec = {
    currentTime: CURRENT_TIME,
    state: opts.state ?? 'running',
    destination: { kind: 'destination' },
    sources: [],
    gains: [],
    decodeAudioData: vi.fn((data: unknown) =>
      opts.decodeImpl
        ? opts.decodeImpl(data)
        : Promise.resolve(opts.decoded ?? { kind: 'decoded-buffer' })
    ),
  }
  const ctx = rec as unknown as Record<string, unknown>
  ctx.createBufferSource = (): SrcRec => {
    if (opts.throwOnCreateBufferSource) {
      throw new Error('buffer source unavailable')
    }
    const src: SrcRec = {
      buffer: null,
      playbackRate: { value: 1 },
      connect: vi.fn(),
      start: vi.fn(() => {
        if (opts.throwOnStart) throw new Error('start failed')
      }),
    }
    rec.sources.push(src)
    return src
  }
  ctx.createGain = (): GainRec => {
    const gain: GainRec = { gain: { value: 0 }, connect: vi.fn() }
    rec.gains.push(gain)
    return gain
  }
  return rec
}

function asAudioContext(rec: CtxRec): AudioContext {
  return rec as unknown as AudioContext
}

/** 成功する fetch レスポンス (arrayBuffer は渡した参照をそのまま返す)。 */
function okResponse(arrayBuffer: ArrayBuffer): {
  ok: boolean
  status: number
  arrayBuffer: () => Promise<ArrayBuffer>
} {
  return {
    ok: true,
    status: 200,
    arrayBuffer: () => Promise.resolve(arrayBuffer),
  }
}

function makeOkFetch(arrayBuffer: ArrayBuffer): ReturnType<typeof vi.fn> {
  return vi.fn(() => Promise.resolve(okResponse(arrayBuffer)))
}

describe('SampleBank (Issue #313)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('SB-01: load 成功で fetch が正確な URL で 1 回呼ばれ、decodeAudioData が arrayBuffer の戻りと同一参照を受け取り、解決後 has() が true になる', async () => {
    const ab = new ArrayBuffer(8)
    const decoded = { kind: 'buffer-a' }
    const ctx = makeCtx({ decoded })
    const fetchFn = makeOkFetch(ab)
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledWith(URL_A)
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1)
    expect(ctx.decodeAudioData.mock.calls[0][0]).toBe(ab)
    expect(bank.has(URL_A)).toBe(true)
  })

  it('SB-02: 準備済み + running で play は true を返し、start が ctx.currentTime (3.75) と厳密に等しい when で 1 回呼ばれる', async () => {
    const ctx = makeCtx()
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].start).toHaveBeenCalledTimes(1)
    expect(ctx.sources[0].start.mock.calls[0][0]).toBe(3.75)
    expect(ctx.sources[0].start.mock.calls[0][0]).toBe(ctx.currentTime)
  })

  it('SB-03: play は src.buffer に同一参照のバッファ、playbackRate.value にピッチ係数、gain.gain.value に volume を設定し src→gain→destination と接続する', async () => {
    const decoded = { kind: 'buffer-identity' }
    const ctx = makeCtx({ decoded })
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.play(URL_A, 0.7, 1.02)).toBe(true)
    const src = ctx.sources[0]
    const gain = ctx.gains[0]
    expect(src.buffer).toBe(decoded)
    expect(src.playbackRate.value).toBe(1.02)
    expect(gain.gain.value).toBe(0.7)
    expect(src.connect).toHaveBeenCalledTimes(1)
    expect(src.connect).toHaveBeenCalledWith(gain)
    expect(gain.connect).toHaveBeenCalledTimes(1)
    expect(gain.connect).toHaveBeenCalledWith(ctx.destination)
  })

  it('SB-04: 未準備の play は false を返してロードを開始し、完了後の 2 回目の play は true になる', async () => {
    const ctx = makeCtx()
    const fetchFn = makeOkFetch(new ArrayBuffer(8))
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(true)
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources).toHaveLength(1)
  })

  it('SB-05: suspended では play は false で start は呼ばれず、running 化後は true になる (状態遷移)', async () => {
    const ctx = makeCtx({ state: 'suspended' })
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    expect(ctx.sources).toHaveLength(0)
    ctx.state = 'running'
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources).toHaveLength(1)
    expect(ctx.sources[0].start).toHaveBeenCalledTimes(1)
  })

  it('SB-06: ctx null / createBufferSource 不在 / createGain 不在では play は false を返し例外は出ない', async () => {
    const full = makeCtx()
    let current: CtxRec | null = full
    const bank = new SampleBank({
      getContext: () => (current === null ? null : asAudioContext(current)),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)

    current = null
    expect(() => bank.play(URL_A, 0.7, 1)).not.toThrow()
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)

    const noSrc = makeCtx()
    delete (noSrc as unknown as Record<string, unknown>).createBufferSource
    current = noSrc
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    expect(noSrc.sources).toHaveLength(0)

    const noGain = makeCtx()
    delete (noGain as unknown as Record<string, unknown>).createGain
    current = noGain
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
  })

  it('SB-07: createBufferSource の throw / start の throw でも play は false を返し例外は外へ出ない', async () => {
    const decoded = { kind: 'buffer-throw' }
    let current = makeCtx({ decoded })
    const bank = new SampleBank({
      getContext: () => asAudioContext(current),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)

    current = makeCtx({ decoded, throwOnCreateBufferSource: true })
    expect(() => bank.play(URL_A, 0.7, 1)).not.toThrow()
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)

    current = makeCtx({ decoded, throwOnStart: true })
    expect(() => bank.play(URL_A, 0.7, 1)).not.toThrow()
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    expect(current.sources).toHaveLength(2)
    expect(current.sources[0].start).toHaveBeenCalledTimes(1)
  })

  it('SB-08: 連続 play 2 回で BufferSource が 2 個生成され両方 start される (ノード使い回しでない)', async () => {
    const ctx = makeCtx()
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources).toHaveLength(2)
    expect(ctx.sources[0]).not.toBe(ctx.sources[1])
    expect(ctx.sources[0].start).toHaveBeenCalledTimes(1)
    expect(ctx.sources[1].start).toHaveBeenCalledTimes(1)
  })

  it('SB-09: ロード中に load / play を重ねても fetch は 1 回だけ走る (並行・二重実行の抑止)', async () => {
    const ctx = makeCtx()
    const fetchFn = makeOkFetch(new ArrayBuffer(8))
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    bank.load(URL_A)
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(true)
    // 準備済み後の load も no-op。
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('SB-10: 404 (res.ok=false) では has は false のままで、繰り返し load / play しても fetch 回数は 1 回のまま (再試行抑止)', async () => {
    const ctx = makeCtx()
    const fetchFn = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 404,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    )
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(false)
    expect(ctx.decodeAudioData).not.toHaveBeenCalled()
    bank.load(URL_A)
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(false)
  })

  it('SB-11: fetch reject / decode reject でも SB-10 と同じ帰結 (失敗登録・再試行抑止) で、例外も unhandled rejection も出ない', async () => {
    const ctx = makeCtx({
      decodeImpl: () => Promise.reject(new Error('decode failed')),
    })
    const fetchFn = vi.fn((url: string) => {
      if (url === '/sounds/reject-fetch.ogg') {
        return Promise.reject(new Error('network down'))
      }
      return Promise.resolve(okResponse(new ArrayBuffer(8)))
    })
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load('/sounds/reject-fetch.ogg')
    bank.load('/sounds/reject-decode.ogg')
    await flushAsync()
    expect(bank.has('/sounds/reject-fetch.ogg')).toBe(false)
    expect(bank.has('/sounds/reject-decode.ogg')).toBe(false)
    expect(() => {
      bank.load('/sounds/reject-fetch.ogg')
      bank.load('/sounds/reject-decode.ogg')
      expect(bank.play('/sounds/reject-fetch.ogg', 0.7, 1)).toBe(false)
      expect(bank.play('/sounds/reject-decode.ogg', 0.7, 1)).toBe(false)
    }).not.toThrow()
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('SB-12: 機能検出の各欠落 (fetchFn 解決不能 / decodeAudioData 不在 / createBufferSource 不在 / ctx null) で load は no-op、play は false、例外なし', async () => {
    // decodeAudioData 不在の ctx。
    const fetchSpy = makeOkFetch(new ArrayBuffer(8))
    const noDecodeCtx = makeCtx()
    ;(noDecodeCtx as unknown as Record<string, unknown>).decodeAudioData =
      undefined
    const bankNoDecode = new SampleBank({
      getContext: () => asAudioContext(noDecodeCtx),
      fetchFn: fetchSpy as unknown as typeof fetch,
    })
    bankNoDecode.load(URL_A)
    await flushAsync()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(bankNoDecode.play(URL_A, 0.7, 1)).toBe(false)

    // createBufferSource 不在の ctx。
    const noSrcCtx = makeCtx()
    delete (noSrcCtx as unknown as Record<string, unknown>).createBufferSource
    const bankNoSrc = new SampleBank({
      getContext: () => asAudioContext(noSrcCtx),
      fetchFn: fetchSpy as unknown as typeof fetch,
    })
    bankNoSrc.load(URL_A)
    await flushAsync()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(bankNoSrc.play(URL_A, 0.7, 1)).toBe(false)

    // ctx null。
    const bankNull = new SampleBank({
      getContext: () => null,
      fetchFn: fetchSpy as unknown as typeof fetch,
    })
    bankNull.load(URL_A)
    await flushAsync()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(bankNull.play(URL_A, 0.7, 1)).toBe(false)

    // fetchFn 解決不能 (グローバル fetch が無い状態で fetchFn 未注入)。
    vi.stubGlobal('fetch', undefined)
    try {
      const bankNoFetch = new SampleBank({
        getContext: () => asAudioContext(makeCtx()),
      })
      expect(() => bankNoFetch.load(URL_A)).not.toThrow()
      await flushAsync()
      expect(bankNoFetch.has(URL_A)).toBe(false)
      expect(bankNoFetch.play(URL_A, 0.7, 1)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('SB-13: clear 世代ガード — ロード開始後に clear すると、解決後も has() は false のまま (破棄済みキャッシュへ書き戻さない)', async () => {
    const ctx = makeCtx()
    const d = deferred<ReturnType<typeof okResponse>>()
    const fetchFn = vi.fn(() => d.promise)
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    bank.clear()
    d.resolve(okResponse(new ArrayBuffer(8)))
    await flushAsync()
    expect(bank.has(URL_A)).toBe(false)
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
  })

  it('SB-14: clear 後は同じ URL を再ロードでき fetch が再び走る (失敗済み URL も再試行可能になる)', async () => {
    const ctx = makeCtx()
    let mode: 'ok' | '404' = 'ok'
    const fetchFn = vi.fn(() =>
      mode === 'ok'
        ? Promise.resolve(okResponse(new ArrayBuffer(8)))
        : Promise.resolve({
            ok: false,
            status: 404,
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
          })
    )
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    bank.clear()
    expect(bank.has(URL_A)).toBe(false)
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(bank.has(URL_A)).toBe(true)

    // 失敗済み URL も clear 後は再試行できる。
    bank.clear()
    mode = '404'
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(false)
    expect(fetchFn).toHaveBeenCalledTimes(3)
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(3)
    bank.clear()
    mode = 'ok'
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(4)
    expect(bank.has(URL_A)).toBe(true)
  })

  it('SB-15: 世代 race — clear 前開始と clear 後開始の同一 URL ロードが競合しても、古い解決が新しい buffers を上書きしない', async () => {
    const abOld = new ArrayBuffer(4)
    const abNew = new ArrayBuffer(8)
    const bufOld = { kind: 'old-buffer' }
    const bufNew = { kind: 'new-buffer' }
    const ctx = makeCtx({
      decodeImpl: (data: unknown) =>
        Promise.resolve(data === abOld ? bufOld : bufNew),
    })
    const dOld = deferred<ReturnType<typeof okResponse>>()
    const dNew = deferred<ReturnType<typeof okResponse>>()
    let call = 0
    const fetchFn = vi.fn(() => {
      call++
      return call === 1 ? dOld.promise : dNew.promise
    })
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    bank.clear()
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    // 新しい世代を先に解決する。
    dNew.resolve(okResponse(abNew))
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)
    // 古い世代が後から解決しても、新しいバッファを消さない・上書きしない。
    dOld.resolve(okResponse(abOld))
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources[0].buffer).toBe(bufNew)
  })

  it('SB-17: 失敗直後から間隔内は再試行しない (nowFn 注入、間隔 - 1ms でも fetch は増えない)', async () => {
    const ctx = makeCtx()
    let now = 1_000
    const fetchFn = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 404,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    )
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
      nowFn: () => now,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(false)
    now += FAILED_RETRY_INTERVAL_MS - 1
    bank.load(URL_A)
    expect(bank.play(URL_A, 0.7, 1)).toBe(false)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(false)
  })

  it('SB-18: 間隔経過後は再試行し、成功すれば has() が true になり play が WebAudio で鳴る', async () => {
    const ctx = makeCtx()
    let now = 1_000
    let mode: '404' | 'ok' = '404'
    const fetchFn = vi.fn(() =>
      mode === 'ok'
        ? Promise.resolve(okResponse(new ArrayBuffer(8)))
        : Promise.resolve({
            ok: false,
            status: 404,
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
          })
    )
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
      nowFn: () => now,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(bank.has(URL_A)).toBe(false)
    mode = 'ok'
    now += FAILED_RETRY_INTERVAL_MS
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(bank.has(URL_A)).toBe(true)
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    expect(ctx.sources).toHaveLength(1)
  })

  it('SB-19: 再試行が再び失敗したら再度抑止され、次の間隔経過まで fetch は増えない', async () => {
    const ctx = makeCtx()
    let now = 1_000
    const fetchFn = vi.fn(() =>
      Promise.resolve({
        ok: false,
        status: 404,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      })
    )
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
      nowFn: () => now,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // 間隔経過で 1 回だけ再試行し、再失敗する。
    now += FAILED_RETRY_INTERVAL_MS
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(bank.has(URL_A)).toBe(false)
    // 再失敗直後〜次の間隔内は再び抑止される。
    bank.load(URL_A)
    now += FAILED_RETRY_INTERVAL_MS - 1
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(2)
    // さらに間隔が過ぎればまた 1 回だけ再試行できる。
    now += 1
    bank.load(URL_A)
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('SB-16: 空文字 URL は現行挙動の記録のみ — fetchFn が空文字で呼ばれる (呼び出し側が生成しないため防御は仕様化しない)', async () => {
    const ctx = makeCtx()
    const fetchFn = makeOkFetch(new ArrayBuffer(8))
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    bank.load('')
    await flushAsync()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledWith('')
    expect(bank.has('')).toBe(true)
  })
})

describe('SampleBank 録画用タップ (Issue #346)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('SM346-13: play は extraDestination 未指定/null では追加 connect せず、指定時のみ追加で connect する', async () => {
    const ctx = makeCtx()
    const bank = new SampleBank({
      getContext: () => asAudioContext(ctx),
      fetchFn: makeOkFetch(new ArrayBuffer(8)) as unknown as typeof fetch,
    })
    bank.load(URL_A)
    await flushAsync()
    expect(bank.has(URL_A)).toBe(true)

    // 未指定: destination への 1 回だけ。
    expect(bank.play(URL_A, 0.7, 1)).toBe(true)
    const gainA = ctx.gains[ctx.gains.length - 1]
    expect(gainA.connect).toHaveBeenCalledTimes(1)
    expect(gainA.connect).toHaveBeenCalledWith(ctx.destination)

    // null 指定: 同じく追加 connect なし。
    expect(bank.play(URL_A, 0.7, 1, null)).toBe(true)
    const gainB = ctx.gains[ctx.gains.length - 1]
    expect(gainB.connect).toHaveBeenCalledTimes(1)
    expect(gainB.connect).toHaveBeenCalledWith(ctx.destination)

    // 指定時: destination + extraDestination の 2 回。
    const extra = { kind: 'recording-tap' }
    expect(bank.play(URL_A, 0.7, 1, extra as unknown as AudioNode)).toBe(true)
    const gainC = ctx.gains[ctx.gains.length - 1]
    expect(gainC.connect).toHaveBeenCalledTimes(2)
    expect(gainC.connect).toHaveBeenCalledWith(ctx.destination)
    expect(gainC.connect).toHaveBeenCalledWith(extra)
  })
})
