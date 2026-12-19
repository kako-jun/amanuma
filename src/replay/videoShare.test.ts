/**
 * NavigatorVideoShare / 共有判定のユニットテスト (Issue #352、最小 pin)。
 *
 * `src/replay/**` は vitest の environmentMatchGlobs で node 環境に
 * なるため、`navigator` は注入フェイクで賄い、`File` / `Blob` は
 * Node のグローバル実装を使う。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  NavigatorVideoShare,
  buildVideoFile,
  canShareVideoFile,
  type ShareNavigatorLike,
} from './videoShare'

const FILENAME = 'amanuma-replay-20261219-030405.webm'

function makeBlob(): Blob {
  return new Blob(['video'], { type: 'video/webm' })
}

function makeFile(): File {
  return buildVideoFile(makeBlob(), FILENAME, File) as File
}

describe('buildVideoFile (Issue #352)', () => {
  it('ファイル名・type・内容を引き継いだ File を作る', async () => {
    const file = makeFile()
    expect(file).not.toBeNull()
    expect(file.name).toBe(FILENAME)
    expect(file.type).toBe('video/webm')
    expect(await file.text()).toBe('video')
  })

  it('File コンストラクタが無い / throw する環境では null を返す', () => {
    expect(buildVideoFile(makeBlob(), FILENAME, null)).toBeNull()
    const throwing = class {
      constructor() {
        throw new Error('no File')
      }
    } as unknown as typeof File
    expect(buildVideoFile(makeBlob(), FILENAME, throwing)).toBeNull()
  })
})

describe('canShareVideoFile (Issue #352)', () => {
  it('share と canShare が揃い canShare が true なら共有可', () => {
    const nav: ShareNavigatorLike = {
      share: vi.fn(async () => {}),
      canShare: vi.fn(() => true),
    }
    expect(canShareVideoFile(nav, makeFile())).toBe(true)
    expect(nav.canShare).toHaveBeenCalledWith({ files: [expect.any(File)] })
  })

  it('share が無い / canShare が無い / canShare が false・throw では共有不可', () => {
    const file = makeFile()
    expect(canShareVideoFile(null, file)).toBe(false)
    expect(canShareVideoFile({}, file)).toBe(false)
    expect(canShareVideoFile({ share: async () => {} }, file)).toBe(false)
    expect(
      canShareVideoFile({ share: async () => {}, canShare: () => false }, file)
    ).toBe(false)
    expect(
      canShareVideoFile(
        {
          share: async () => {},
          canShare: () => {
            throw new Error('canShare exploded')
          },
        },
        file
      )
    ).toBe(false)
    expect(
      canShareVideoFile({ share: async () => {}, canShare: () => true }, null)
    ).toBe(false)
  })
})

describe('NavigatorVideoShare (Issue #352)', () => {
  it('canShareFile は File 化と canShare 判定を通し、shareFile は同じ File で share を呼ぶ', async () => {
    const share = vi.fn(async (_data: ShareData) => {})
    const videoShare = new NavigatorVideoShare({
      navigatorLike: { share, canShare: () => true },
    })
    const blob = makeBlob()
    expect(videoShare.canShareFile(blob, FILENAME)).toBe(true)
    await videoShare.shareFile(blob, FILENAME)
    expect(share).toHaveBeenCalledTimes(1)
    const data = share.mock.calls[0][0]
    expect(data.files).toHaveLength(1)
    expect(data.files?.[0].name).toBe(FILENAME)
    expect(data.files?.[0].type).toBe('video/webm')
  })

  it('share の reject (AbortError = シートのキャンセル) はそのまま伝播する', async () => {
    const abort = new Error('cancelled')
    abort.name = 'AbortError'
    const videoShare = new NavigatorVideoShare({
      navigatorLike: {
        share: async () => {
          throw abort
        },
        canShare: () => true,
      },
    })
    await expect(videoShare.shareFile(makeBlob(), FILENAME)).rejects.toBe(abort)
  })

  it('navigator が無い環境では canShareFile が false で shareFile は throw する', async () => {
    const videoShare = new NavigatorVideoShare({ navigatorLike: null })
    expect(videoShare.canShareFile(makeBlob(), FILENAME)).toBe(false)
    await expect(videoShare.shareFile(makeBlob(), FILENAME)).rejects.toThrow()
  })

  it('N352-QA-14: shareFile は呼び出し直後 (await 前) に nav.share を同期的に呼ぶ', async () => {
    const share = vi.fn(async (_data: ShareData) => {})
    const videoShare = new NavigatorVideoShare({
      navigatorLike: { share, canShare: () => true },
    })
    // タップのジェスチャ文脈 (transient activation) を保つため、
    // shareFile の呼び出しから await を挟まずに nav.share へ届く
    // ことを固定する: 戻り promise を await する前に既に呼ばれて
    // いなければならない。
    const pending = videoShare.shareFile(makeBlob(), FILENAME)
    expect(share).toHaveBeenCalledTimes(1)
    await pending
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('N352-QA-28: 空文字ファイル名で File 化が throw する環境では buildVideoFile は null になり canShareFile は false になる', () => {
    // 空名を拒否する File 実装を持つ環境の再現 (コンストラクタが
    // 空文字の name で throw する)。
    class EmptyNameRejectingFile extends File {
      constructor(parts: BlobPart[], name: string, options?: FilePropertyBag) {
        if (name === '') {
          throw new TypeError('File name must not be empty')
        }
        super(parts, name, options)
      }
    }
    const ctor = EmptyNameRejectingFile as unknown as typeof File
    // 通常のファイル名では File 化できる (throw は空名だけ)。
    expect(buildVideoFile(makeBlob(), FILENAME, ctor)).not.toBeNull()
    // 空文字ファイル名では File 化できず null になる。
    expect(buildVideoFile(makeBlob(), '', ctor)).toBeNull()
    // その結果、共有可否判定も false に倒れる (例外は漏れない)。
    const videoShare = new NavigatorVideoShare({
      navigatorLike: { share: async () => {}, canShare: () => true },
      fileCtor: ctor,
    })
    expect(videoShare.canShareFile(makeBlob(), '')).toBe(false)
    expect(videoShare.canShareFile(makeBlob(), FILENAME)).toBe(true)
  })
})
