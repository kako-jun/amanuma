// @vitest-environment jsdom
/**
 * Web Share API ラッパのテスト (Issue #346、観点 SH-01〜SH-11)。
 *
 * 注入の形は実装準拠: `shareFiles(files, nav)` /
 * `canShareFiles(files, nav)`、第 2 引数は
 * `NavigatorShareLike | null`。分岐はフェイク Navigator で固定する。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  canShareFiles,
  shareFiles,
  type NavigatorShareLike,
} from './shareFiles'

function fileOf(name = 'clip.gif'): File {
  return new File(['gif'], name, { type: 'image/gif' })
}

describe('shareFiles / canShareFiles (SH-01〜SH-11)', () => {
  it('SH-01: nav = null では unsupported で canShareFiles は false', async () => {
    const files = [fileOf()]
    await expect(shareFiles(files, null)).resolves.toBe('unsupported')
    expect(canShareFiles(files, null)).toBe(false)
  })

  it('SH-02: share が無ければ unsupported (canShare だけ有っても unsupported)', async () => {
    const files = [fileOf()]
    await expect(shareFiles(files, {})).resolves.toBe('unsupported')
    expect(canShareFiles(files, {})).toBe(false)
    const canShareOnly: NavigatorShareLike = { canShare: () => true }
    await expect(shareFiles(files, canShareOnly)).resolves.toBe('unsupported')
    expect(canShareFiles(files, canShareOnly)).toBe(false)
  })

  it('SH-03: share が有り canShare が無ければ unsupported (現行契約の固定)', async () => {
    const files = [fileOf()]
    const share = vi.fn(async () => {})
    const nav: NavigatorShareLike = { share }
    await expect(shareFiles(files, nav)).resolves.toBe('unsupported')
    expect(canShareFiles(files, nav)).toBe(false)
    expect(share).not.toHaveBeenCalled()
  })

  it('SH-04: canShare が false では unsupported で share は呼ばれない', async () => {
    const files = [fileOf()]
    const share = vi.fn(async () => {})
    const nav: NavigatorShareLike = { share, canShare: () => false }
    await expect(shareFiles(files, nav)).resolves.toBe('unsupported')
    expect(canShareFiles(files, nav)).toBe(false)
    expect(share).not.toHaveBeenCalled()
  })

  it('SH-05: canShare が例外を投げると unsupported で share は呼ばれない', async () => {
    const files = [fileOf()]
    const share = vi.fn(async () => {})
    const nav: NavigatorShareLike = {
      share,
      canShare: () => {
        throw new Error('canShare boom')
      },
    }
    await expect(shareFiles(files, nav)).resolves.toBe('unsupported')
    expect(canShareFiles(files, nav)).toBe(false)
    expect(share).not.toHaveBeenCalled()
  })

  it('SH-06: canShare true + share 解決で shared、share は 1 回・引数 { files } の中身が渡したまま', async () => {
    const files = [fileOf('a.gif'), fileOf('b.gif')]
    const share = vi.fn(async (_data: { files?: File[] }) => {})
    const nav: NavigatorShareLike = { share, canShare: () => true }
    await expect(shareFiles(files, nav)).resolves.toBe('shared')
    expect(share).toHaveBeenCalledTimes(1)
    const arg = share.mock.calls[0][0]
    expect(arg.files).toBe(files)
    expect(arg.files).toHaveLength(2)
    expect(arg.files![0]).toBe(files[0])
    expect(arg.files![0].name).toBe('a.gif')
    expect(arg.files![0].type).toBe('image/gif')
    expect(arg.files![1]).toBe(files[1])
  })

  it("SH-07: share が DOMException('AbortError') で reject すると cancelled", async () => {
    const files = [fileOf()]
    const nav: NavigatorShareLike = {
      share: async () => {
        throw new DOMException('user aborted', 'AbortError')
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, nav)).resolves.toBe('cancelled')
  })

  it("SH-08: share が name='AbortError' の素のオブジェクト / Error で reject しても cancelled", async () => {
    const files = [fileOf()]
    const plainObject: NavigatorShareLike = {
      share: async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw { name: 'AbortError' }
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, plainObject)).resolves.toBe('cancelled')
    const namedError = new Error('aborted')
    namedError.name = 'AbortError'
    const errorNav: NavigatorShareLike = {
      share: async () => {
        throw namedError
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, errorNav)).resolves.toBe('cancelled')
  })

  it('SH-09: share が NotAllowedError / 一般 Error / 文字列で reject すると failed', async () => {
    const files = [fileOf()]
    const notAllowed: NavigatorShareLike = {
      share: async () => {
        throw new DOMException('not allowed', 'NotAllowedError')
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, notAllowed)).resolves.toBe('failed')
    const general: NavigatorShareLike = {
      share: async () => {
        throw new Error('boom')
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, general)).resolves.toBe('failed')
    const stringReject: NavigatorShareLike = {
      share: async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'nope'
      },
      canShare: () => true,
    }
    await expect(shareFiles(files, stringReject)).resolves.toBe('failed')
  })

  it('SH-10: canShareFiles 単体: true ケースで canShare の引数が { files } で渡した配列そのもの', () => {
    const files = [fileOf()]
    const canShare = vi.fn((_data: { files?: File[] }) => true)
    const nav: NavigatorShareLike = { share: async () => {}, canShare }
    expect(canShareFiles(files, nav)).toBe(true)
    expect(canShare).toHaveBeenCalledTimes(1)
    expect(canShare.mock.calls[0][0].files).toBe(files)
  })

  it('SH-11: 既定引数 (nav 省略) では jsdom の navigator (share 無し) で false / unsupported', async () => {
    const files = [fileOf()]
    expect('share' in navigator).toBe(false)
    expect(canShareFiles(files)).toBe(false)
    await expect(shareFiles(files)).resolves.toBe('unsupported')
  })
})
