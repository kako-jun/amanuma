/**
 * 棋譜ダウンロードヘルパーのテスト (Issue #168、観点 #62〜#63)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { downloadBlobFile, downloadTextFile, kifuFilename } from './download'
import type { KifuRecord } from './types'

function recordWith(playedAt: string): KifuRecord {
  return {
    format: 'amanuma-kifu',
    version: 1,
    playedAt,
    mode: 'scoreAttack',
    difficulty: 'normal',
    battle: false,
    cols: 5,
    rows: 10,
    initialBoards: [Array.from({ length: 10 }, () => '.....')],
    pieces: [[]],
    moves: [],
    result: { kind: 'gameover', winner: null, scores: [0], elapsedMs: 0 },
    finalBoards: [Array.from({ length: 10 }, () => '.....')],
  }
}

describe('kifuFilename (#62)', () => {
  it('playedAt の UTC 表記から YYYYMMDD-HHmm を作る', () => {
    expect(kifuFilename(recordWith('2026-12-12T01:30:00.000Z'))).toBe(
      'amanuma-kifu-20261212-0130.yaml'
    )
  })

  it('月日・時分はゼロ埋めされる', () => {
    expect(kifuFilename(recordWith('2026-01-05T03:07:00.000Z'))).toBe(
      'amanuma-kifu-20260105-0307.yaml'
    )
  })
})

describe('downloadTextFile (#63)', () => {
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  afterEach(() => {
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function stubDom(clickImpl?: () => void) {
    const click = vi.fn(clickImpl)
    const anchor = { href: '', download: '', click, remove: vi.fn() }
    const appendChild = vi.fn()
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild },
    })
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:fake-url')
    const revokeObjectURL = vi.fn((_url: string) => {})
    URL.createObjectURL = createObjectURL as never
    URL.revokeObjectURL = revokeObjectURL as never
    return { anchor, click, appendChild, createObjectURL, revokeObjectURL }
  }

  it('Blob の中身と MIME が正確で、anchor が click され revoke される', async () => {
    const dom = stubDom()
    let captured: Blob | undefined
    dom.createObjectURL.mockImplementation((b: Blob) => {
      captured = b
      return 'blob:fake-url'
    })
    downloadTextFile('a.yaml', 'format: amanuma-kifu\n', 'text/yaml')
    expect(captured).toBeInstanceOf(Blob)
    expect(captured!.type).toBe('text/yaml')
    expect(await captured!.text()).toBe('format: amanuma-kifu\n')
    expect(dom.anchor.href).toBe('blob:fake-url')
    expect(dom.anchor.download).toBe('a.yaml')
    expect(dom.appendChild).toHaveBeenCalledWith(dom.anchor)
    expect(dom.click).toHaveBeenCalledTimes(1)
    expect(dom.anchor.remove).toHaveBeenCalledTimes(1)
    expect(dom.revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
  })

  it('click が throw しても revokeObjectURL は呼ばれる', () => {
    const dom = stubDom(() => {
      throw new Error('click failed')
    })
    expect(() => downloadTextFile('a.md', '# x', 'text/markdown')).toThrow(
      'click failed'
    )
    expect(dom.revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
  })
})

describe('downloadBlobFile (DL346)', () => {
  const originalCreate = URL.createObjectURL
  const originalRevoke = URL.revokeObjectURL
  afterEach(() => {
    URL.createObjectURL = originalCreate
    URL.revokeObjectURL = originalRevoke
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function stubDom(clickImpl?: () => void) {
    const click = vi.fn(clickImpl)
    const anchor = { href: '', download: '', click, remove: vi.fn() }
    const appendChild = vi.fn()
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild },
    })
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:fake-url')
    const revokeObjectURL = vi.fn((_url: string) => {})
    URL.createObjectURL = createObjectURL as never
    URL.revokeObjectURL = revokeObjectURL as never
    return { anchor, click, appendChild, createObjectURL, revokeObjectURL }
  }

  it('DL346-01: 渡した Blob そのものを createObjectURL へ渡し、anchor の download=ファイル名で click され revoke される', () => {
    const dom = stubDom()
    const blob = new Blob(['video'], { type: 'video/webm' })
    downloadBlobFile('amanuma-clip-chain-1m05s.webm', blob)
    expect(dom.createObjectURL).toHaveBeenCalledTimes(1)
    expect(dom.createObjectURL).toHaveBeenCalledWith(blob)
    expect(dom.anchor.href).toBe('blob:fake-url')
    expect(dom.anchor.download).toBe('amanuma-clip-chain-1m05s.webm')
    expect(dom.appendChild).toHaveBeenCalledWith(dom.anchor)
    expect(dom.click).toHaveBeenCalledTimes(1)
    expect(dom.anchor.remove).toHaveBeenCalledTimes(1)
    expect(dom.revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
  })

  it('DL346-02: click が throw しても revokeObjectURL は呼ばれる', () => {
    const dom = stubDom(() => {
      throw new Error('click failed')
    })
    expect(() =>
      downloadBlobFile('a.webm', new Blob(['x'], { type: 'video/webm' }))
    ).toThrow('click failed')
    expect(dom.revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
  })

  it('DL346-03: downloadTextFile は従来通り動く (回帰)', async () => {
    const dom = stubDom()
    let captured: Blob | undefined
    dom.createObjectURL.mockImplementation((b: Blob) => {
      captured = b
      return 'blob:fake-url'
    })
    downloadTextFile('a.yaml', 'format: amanuma-kifu\n', 'text/yaml')
    expect(captured).toBeInstanceOf(Blob)
    expect(captured!.type).toBe('text/yaml')
    expect(await captured!.text()).toBe('format: amanuma-kifu\n')
    expect(dom.anchor.download).toBe('a.yaml')
    expect(dom.click).toHaveBeenCalledTimes(1)
    expect(dom.revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
  })
})
