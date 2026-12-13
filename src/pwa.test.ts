/**
 * PWA 配線に対する静的ガード (Issue #196)。
 *
 * manifest / Service Worker / アイコン / index.html の登録スクリプト /
 * ビルド時の日付スタンプは、ブラウザのインストール判定と SW の
 * ライフサイクルに依存する配線であり、Vitest の Node 環境では
 * 実行時挙動を単体テストできない。そのため main.test.ts の
 * 静的ガードと同じ流儀で、リポジトリ内の実ファイルを文字列・
 * バイナリとして読み、契約の形そのものを固定する
 * (プロキシとしての静的検証であり、SW の実行時挙動の検証ではない)。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { jstBuildDate, jstBuildStamp } from '../build-date'

interface ManifestIcon {
  src: string
  sizes: string
  type: string
  purpose?: string
}

interface WebManifest {
  name: string
  short_name: string
  description: string
  lang: string
  theme_color: string
  background_color: string
  display: string
  orientation: string
  scope: string
  start_url: string
  icons: ManifestIcon[]
}

/** PNG の IHDR から幅・高さを読む (plates.test.ts の pngDimensions と同じ流儀)。 */
function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  // PNG シグネチャ。
  expect([...bytes.subarray(0, 8)]).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ])
  // IHDR の幅・高さはビッグエンディアンの 32 ビット値 (offset 16..24)。
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  }
}

/** バイト列の sha256 hex (nixie.test.ts の sha256Hex と同じ流儀)。 */
function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** public/ 配下のファイルをバイナリで読む (src/ から見た相対 URL)。 */
function readPublicFile(src: string): Uint8Array {
  return readFileSync(
    new URL(`../public/${src.replace(/^\//, '')}`, import.meta.url)
  )
}

describe('PWA 静的ガード (Issue #196)', () => {
  // manifest は describe スコープで 1 回だけパースし、全ケースで共有する。
  const manifestText = readFileSync('public/manifest.webmanifest', 'utf8')
  const manifest = JSON.parse(manifestText) as WebManifest
  const html = readFileSync('index.html', 'utf8')
  const sw = readFileSync('public/sw.js', 'utf8')

  it('T196-01: manifest の基本フィールドが契約値と一致する', () => {
    expect(manifest.name).toBe('amanuma')
    expect(manifest.short_name).toBe('amanuma')
    expect(manifest.lang).toBe('ja')
    expect(manifest.theme_color).toBe('#0f0f1a')
    expect(manifest.background_color).toBe('#0f0f1a')
    expect(manifest.display).toBe('standalone')
    expect(manifest.orientation).toBe('any')
    expect(manifest.scope).toBe('/')
    expect(manifest.start_url).toBe('/')
    // description の文言自体は編集上の都合で変わりうるため固定せず、
    // 「文字列であり空でない」ことだけを契約とする。
    expect(typeof manifest.description).toBe('string')
    expect(manifest.description.length).toBeGreaterThan(0)
  })

  it('T196-02: manifest.icons の src 集合は 192 / 512 / maskable-512 の 3 点で、各ファイルが存在し空でない', () => {
    const srcs = new Set(manifest.icons.map(icon => icon.src))
    expect(srcs).toEqual(
      new Set([
        '/pwa-icon-192.png',
        '/pwa-icon-512.png',
        '/pwa-icon-maskable-512.png',
      ])
    )
    // ファイル一覧はハードコードせず、manifest の各エントリから辿る。
    for (const icon of manifest.icons) {
      const bytes = readPublicFile(icon.src)
      expect(bytes.byteLength, icon.src).toBeGreaterThan(0)
    }
  })

  it('T196-03: 各アイコンの実寸が宣言 sizes と一致し、type は image/png', () => {
    for (const icon of manifest.icons) {
      const [width, height] = icon.sizes.split('x').map(Number)
      expect(pngDimensions(readPublicFile(icon.src)), icon.src).toEqual({
        width,
        height,
      })
      expect(icon.type, icon.src).toBe('image/png')
    }
  })

  it('T196-04: (sizes, purpose) は 192 any / 512 any / 512 maskable を含む', () => {
    const pairs = manifest.icons.map(icon => ({
      sizes: icon.sizes,
      purposes: (icon.purpose ?? '').split(/\s+/).filter(Boolean),
    }))
    const hasPair = (sizes: string, token: string) =>
      pairs.some(
        pair => pair.sizes === sizes && pair.purposes.includes(token)
      )
    expect(hasPair('192x192', 'any')).toBe(true)
    expect(hasPair('512x512', 'any')).toBe(true)
    expect(hasPair('512x512', 'maskable')).toBe(true)
  })

  it('T196-05: index.html の manifest リンクは 1 つだけで href="/manifest.webmanifest"', () => {
    const tags = html.match(/<link\b[^>]*\brel="manifest"[^>]*>/g) ?? []
    expect(tags).toHaveLength(1)
    expect(tags[0]).toContain('href="/manifest.webmanifest"')
  })

  it('T196-06: index.html の apple-touch-icon リンクは 1 つだけで href="/apple-touch-icon.png"', () => {
    const tags =
      html.match(/<link\b[^>]*\brel="apple-touch-icon"[^>]*>/g) ?? []
    expect(tags).toHaveLength(1)
    expect(tags[0]).toContain('href="/apple-touch-icon.png"')
  })

  it('T196-07: theme-color メタは #0f0f1a で manifest.theme_color と一致する', () => {
    const tag = html.match(/<meta\b[^>]*\bname="theme-color"[^>]*>/)
    expect(tag).not.toBeNull()
    const content = tag![0].match(/\bcontent="([^"]+)"/)
    expect(content).not.toBeNull()
    expect(content![1]).toBe('#0f0f1a')
    expect(content![1]).toBe(manifest.theme_color)
  })

  it("T196-08: index.html は 'serviceWorker' in navigator ガード付きで /sw.js を scope '/' で登録する", () => {
    expect(html).toContain("'serviceWorker' in navigator")
    const register = html.match(
      /navigator\.serviceWorker\.register\(\s*'\/sw\.js'[^)]*\)/
    )
    expect(register).not.toBeNull()
    expect(register![0]).toContain("scope: '/'")
  })

  it("T196-09: sw.js の CACHE_NAME プレースホルダ 'amanuma-__BUILD_STAMP__' はちょうど 1 回現れる", () => {
    expect(
      sw.match(/CACHE_NAME = 'amanuma-__BUILD_STAMP__'/g)
    ).toHaveLength(1)
  })

  it("T196-10: PRECACHE_URLS は ['/', '/manifest.webmanifest'] の順で、ルート以外は public/ に実在する", () => {
    const block = sw.match(/PRECACHE_URLS = \[([^\]]*)\]/)
    expect(block).not.toBeNull()
    const urls = [...block![1].matchAll(/'([^']*)'/g)].map(m => m[1])
    expect(urls).toEqual(['/', '/manifest.webmanifest'])
    for (const url of urls.filter(u => u !== '/')) {
      const bytes = readPublicFile(url)
      expect(bytes.byteLength, url).toBeGreaterThan(0)
    }
  })

  it('T196-11: package.json の build は vite build の後に dist/sw.js の __BUILD_STAMP__ を置換する', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: { build: string }
    }
    const build = pkg.scripts.build
    expect(build).toContain('dist/sw.js')
    expect(build).toContain('__BUILD_STAMP__')
    expect(build).toMatch(/replace\('__BUILD_STAMP__'/)
    expect(build.indexOf('vite build')).toBeGreaterThanOrEqual(0)
    expect(build.indexOf('vite build')).toBeLessThan(
      build.indexOf('dist/sw.js')
    )
  })

  it('T196-12: sw.js は install / activate / fetch リスナと caches.match を持つ', () => {
    expect(sw).toContain("addEventListener('install'")
    expect(sw).toContain("addEventListener('activate'")
    expect(sw).toContain("addEventListener('fetch'")
    // sw.js では `caches\n.match(...)` と改行されて書かれるため、
    // リテラル 'caches.match' ではなく空白許容の正規表現で固定する。
    expect(sw).toMatch(/caches\s*\.\s*match/)
  })

  it('T196-13: tools/make-pwa-icons.py は 2 原画・出力先・SIZES・生成経路を固定している', () => {
    const py = readFileSync('tools/make-pwa-icons.py', 'utf8')
    expect(py.length).toBeGreaterThan(0)
    // #232 の 2 原画体制: 詳細原画と小原画が名前付き定数で定義され、
    // どちらも load_source で読み込まれる。
    expect(py).toContain(
      'SOURCE = REPO_ROOT / "tools" / "pwa-icon-source.png"'
    )
    expect(py).toContain(
      'SOURCE_SMALL = REPO_ROOT / "tools" / "pwa-icon-source-small.png"'
    )
    expect(py).toContain('load_source(SOURCE)')
    expect(py).toContain('load_source(SOURCE_SMALL)')
    expect(py).toMatch(/OUT_DIR = REPO_ROOT \/ "public"/)
    expect(py).toContain('SIZES = (192, 512)')
    expect(py).toContain('SIZE_SMALL, SIZE_LARGE = SIZES')
    // `pwa-icon-{size}.png` は #232 以降 512 any 専用の経路
    // (size = SIZE_LARGE) であり、192 は SIZE_SMALL を埋め込む別経路。
    expect(py).toContain('pwa-icon-{size}.png')
    expect(py).toContain('pwa-icon-{SIZE_SMALL}.png')
    // maskable は専用ファイル名リテラルで出す。
    expect(py).toContain('pwa-icon-maskable-512.png')
    // 生成経路の呼び出しピン: 512 any は詳細原画を compose し、
    // maskable は小原画を compose し、192 / apple-touch-icon は
    // 小原画を compose を通さず直接リサイズする。
    // なお文字列ピンは「その呼び出しが書かれている」ことの固定であり、
    // 余分な経路の不在までは証明できない。
    expect(py).toContain('compose(src)')
    expect(py).toContain('compose(src_small)')
    expect(py).toContain('save_resized(src_small, SIZE_SMALL,')
    expect(py).toMatch(
      /save_resized\(\s*src_small, APPLE_TOUCH_ICON_SIZE,/
    )
    // maskable の Ø80% セーフゾーン内側に置く最大半径 (半幅比) の不変値。
    expect(py).toContain('TARGET_MAX_RADIAL = 0.78')
    // apple-touch-icon は manifest 用 SIZES とは別の名前付き定数で出す。
    expect(py).toContain('APPLE_TOUCH_ICON_SIZE = 180')
    expect(py).toContain('apple-touch-icon.png')
  })

  it('T196-14: tools/pwa-icon-source.png は正方形の有効な PNG', () => {
    const bytes = readFileSync(
      new URL('../tools/pwa-icon-source.png', import.meta.url)
    )
    const { width, height } = pngDimensions(bytes)
    expect(width).toBeGreaterThan(0)
    expect(width).toBe(height)
  })

  it('T196-15: sw.js のライフサイクルと network-first + 503 フォールバックの形を固定する', () => {
    // install で即時有効化、activate で制御を即時取得する。
    expect(sw).toContain('skipWaiting')
    expect(sw).toContain('clients.claim')
    // activate ハンドラ内で、現行 CACHE_NAME 以外の旧キャッシュを消す。
    const activate = sw.slice(sw.indexOf("addEventListener('activate'"))
    expect(activate).toMatch(/\.filter\(/)
    expect(activate).toMatch(/!== CACHE_NAME/)
    expect(activate).toMatch(/caches\s*\.\s*delete/)
    // fetch ハンドラはまずネットワークを試し、失敗時にキャッシュへ落ち、
    // それも無ければ 503 'Offline' を返す (network-first)。
    const fetchHandler = sw.slice(sw.indexOf("addEventListener('fetch'"))
    expect(fetchHandler).toContain('fetch(event.request)')
    expect(fetchHandler).toMatch(/caches\s*\.\s*match/)
    expect(fetchHandler).toContain("'Offline'")
    expect(fetchHandler).toContain('status: 503')
  })

  it('T196-16: public/apple-touch-icon.png は Apple 慣例の 180x180', () => {
    expect(pngDimensions(readPublicFile('/apple-touch-icon.png'))).toEqual({
      width: 180,
      height: 180,
    })
  })

  it('T196-17: manifest.icons の (src, sizes, purpose) 三つ組集合は 192 any / 512 any / 512 maskable の 3 組ちょうど', () => {
    // #232 で maskable は 512 any とは別 src の専用ファイルに分離された。
    // 三つ組の集合をちょうどで固定し、maskable が 512 any の src に
    // 相乗りへ戻る (同一エントリの purpose 併記) 回帰を防ぐ。
    const triples = new Set(
      manifest.icons.map(
        icon => `${icon.src} ${icon.sizes} ${icon.purpose ?? ''}`
      )
    )
    expect(triples).toEqual(
      new Set([
        '/pwa-icon-192.png 192x192 any',
        '/pwa-icon-512.png 512x512 any',
        '/pwa-icon-maskable-512.png 512x512 maskable',
      ])
    )
  })

  it('T196-18: 出力 4 点は manifest に依存せず明示列挙で存在・非空・寸法を固定する', () => {
    // manifest が指す先だけを辿る T196-02/03 と違い、ここでは出力の
    // 全量を manifest 非依存に列挙する (manifest 側の欠落で出力の
    // 検証自体が消える事故を防ぐ)。
    const outputs: Array<[string, number]> = [
      ['/pwa-icon-192.png', 192],
      ['/pwa-icon-512.png', 512],
      ['/pwa-icon-maskable-512.png', 512],
      ['/apple-touch-icon.png', 180],
    ]
    for (const [src, size] of outputs) {
      const bytes = readPublicFile(src)
      expect(bytes.byteLength, src).toBeGreaterThan(0)
      expect(pngDimensions(bytes), src).toEqual({
        width: size,
        height: size,
      })
    }
  })

  it('T196-19: tools/pwa-icon-source-small.png は正方形の有効な PNG', () => {
    // T196-14 の小原画版。原画の解像度自体は生成側の都合で変わりうる
    // ため、寸法の絶対値は固定せず正方形であることだけを契約とする。
    const bytes = readFileSync(
      new URL('../tools/pwa-icon-source-small.png', import.meta.url)
    )
    const { width, height } = pngDimensions(bytes)
    expect(width).toBeGreaterThan(0)
    expect(width).toBe(height)
  })

  it('T196-20: 2 原画 (詳細原画と小原画) のバイト列は一致しない', () => {
    const detailed = readFileSync(
      new URL('../tools/pwa-icon-source.png', import.meta.url)
    )
    const small = readFileSync(
      new URL('../tools/pwa-icon-source-small.png', import.meta.url)
    )
    // @types/node を入れないため Buffer.equals ではなく sha256 で比べる。
    expect(sha256Hex(small)).not.toBe(sha256Hex(detailed))
  })

  it('T196-21: コミット済み出力 4 点の sha256 を固定する', () => {
    // 目的は意図せぬ差し替え・再生成ドリフトの検出。このテストは
    // コミット済みファイルを読むだけで再生成はしないため、Pillow 等の
    // 生成環境差の影響は受けない。原画や生成ロジックを意図的に変えて
    // 再生成した場合は、出力の目視確認とあわせてこの期待値も更新する。
    const expected = new Map<string, string>([
      [
        '/pwa-icon-512.png',
        'c5eca969f9be8848eb20a2227b4ea11a38ddbdf563b46ae62ccae18c8c8a6ebc',
      ],
      [
        '/pwa-icon-maskable-512.png',
        '566537e49ef888a777b448a0829595ac0be753d5858fdf78785966e0a6be1829',
      ],
      [
        '/pwa-icon-192.png',
        '6933bf59cffa1321715ec24764787ee2a9dbcc50242b8092420223122fdfcd2c',
      ],
      [
        '/apple-touch-icon.png',
        '5dd1f4163c44e9feda3485f6f38df291b030422b93afe89f12e0bc08feab8671',
      ],
    ])
    for (const [src, sha256] of expected) {
      const actual = createHash('sha256')
        .update(readPublicFile(src))
        .digest('hex')
      expect(actual, src).toBe(sha256)
    }
  })

  it('T196-22: pwa-icon-512.png と pwa-icon-maskable-512.png のバイト列は一致しない', () => {
    // any (詳細原画経由) と maskable (小原画経由) が同じ中身に
    // 潰れる回帰を防ぐ。
    const any = readPublicFile('/pwa-icon-512.png')
    const maskable = readPublicFile('/pwa-icon-maskable-512.png')
    // @types/node を入れないため Buffer.equals ではなく sha256 で比べる。
    expect(sha256Hex(maskable)).not.toBe(sha256Hex(any))
  })
})

/**
 * SW キャッシュ名の一意性 (Issue #269)。
 *
 * 今回のデグレ: CACHE_NAME が日付のみ (amanuma-YYYY-MM-DD) だったため、
 * 同日の再デプロイが同じキャッシュを共有し、古い JS と現行アセットが
 * 混在してハッシュ付きアセットが 404 になり、ビーカー等のプレートが
 * 無言で消えた。スタンプが「日付のみへ戻る」回帰を、関数・sw.js・
 * package.json の 3 点それぞれで固定する。
 */
describe('SW キャッシュ名の一意スタンプ (Issue #269)', () => {
  const sw = readFileSync('public/sw.js', 'utf8')
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts: { build: string }
  }

  it('T269-01: jstBuildStamp は日付のみでなく時刻部 (HHmmss) を含む形式である', () => {
    const stamp = jstBuildStamp(Date.UTC(2026, 11, 13, 14, 36, 26))
    // JST では 2026-12-13 23:36:26 (実装コミットの実例と同形式)。
    expect(stamp).toBe('2026-12-13-233626')
    expect(stamp).toMatch(/^\d{4}-\d{2}-\d{2}-\d{6}$/)
    // 日付のみの形式 (旧 __BUILD_DATE__ 形式) には一致しない。
    expect(stamp).not.toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(stamp.length).toBeGreaterThan(jstBuildDate().length)
  })

  it('T269-02: 同日でも 1 秒違えば jstBuildStamp は異なり、jstBuildDate は同じまま', () => {
    const base = Date.UTC(2026, 11, 13, 14, 36, 26)
    expect(jstBuildStamp(base + 1000)).toBe('2026-12-13-233627')
    expect(jstBuildStamp(base + 1000)).not.toBe(jstBuildStamp(base))
    // フッター表示用の日付は従来通り同日で不変 (時刻を含めない)。
    expect(jstBuildDate(base + 1000)).toBe(jstBuildDate(base))
    expect(jstBuildDate(base)).toBe('2026-12-13')
  })

  it('T269-03: jstBuildStamp は JST の日界をまたぐと日付部も切り替わる', () => {
    // UTC 15:00 = JST 翌日 00:00:00。
    expect(jstBuildStamp(Date.UTC(2026, 11, 13, 15, 0, 0))).toBe(
      '2026-12-14-000000'
    )
    expect(jstBuildStamp(Date.UTC(2026, 11, 13, 14, 59, 59))).toBe(
      '2026-12-13-235959'
    )
  })

  it("T269-04: sw.js の CACHE_NAME は __BUILD_STAMP__ 由来で、__BUILD_DATE__ を含まない", () => {
    const line = sw.match(/const CACHE_NAME = '[^']*'/)
    expect(line).not.toBeNull()
    expect(line![0]).toBe("const CACHE_NAME = 'amanuma-__BUILD_STAMP__'")
    expect(line![0]).toContain('__BUILD_STAMP__')
    expect(sw).not.toContain('__BUILD_DATE__')
  })

  it('T269-05: package.json の build は sw.js へ __BUILD_DATE__ ではなく __BUILD_STAMP__ を置換し、スタンプ式が時刻 (秒まで) を含む', () => {
    const build = pkg.scripts.build
    // 置換対象は __BUILD_STAMP__ のみで、日付のみの __BUILD_DATE__ は
    // build スクリプトのどこにも現れない。
    expect(build).not.toContain('__BUILD_DATE__')
    expect(build).toContain('dist/sw.js')
    expect(build).toMatch(/replace\('__BUILD_STAMP__',/)
    // インラインのスタンプ式が JST 換算 (+9h) で日付と時刻を繋ぎ、
    // コロンを除いて秒まで残す形であること (日付のみへの後退検出)。
    expect(build).toContain('9*36e5')
    expect(build).toContain(".replace('T','-')")
    expect(build).toContain(".replace(/:/g,'')")
    expect(build).toContain(".split('.')[0]")
  })

  it('T269-07: package.json のインラインスタンプ式を固定した Date.now で実際に評価すると jstBuildStamp(同値) と完全一致する', () => {
    // T269-05 は式の文字列形状のピンに留まるため、ここでは式そのものを
    // 実行して TS 実装と比較する。抽出は式の内部構造 (メソッド連鎖の
    // 並びや演算子の形) には依存せず、build スクリプトの
    // `node -e "..."` 本体を丸ごと取り出し、fs をスタブに差し替えて
    // 実際に走らせる (依存するのは「node -e で dist/sw.js を読み書き
    // する」という T196-11 が既に固定した外形だけ)。Date は固定値を
    // 返すサブクラスに差し替えるため、式が Date.now() をどう使っても
    // 同じ瞬間で評価できる。式が壊れれば (toISOString 落ち・秒落ち・
    // JST 換算の演算順序入替等) 出力文字列が変わり、このテストが落ちる。
    const scriptMatch = pkg.scripts.build.match(/-e\s*"((?:[^"\\]|\\.)*)"/)
    expect(scriptMatch).not.toBeNull()
    const script = scriptMatch![1].replace(/\\(.)/g, '$1')

    const runStampScript = (fixedNow: number): string => {
      let written: string | null = null
      const fakeFs = {
        readFileSync: (path: string): string => {
          expect(path).toBe('dist/sw.js')
          return "const CACHE_NAME = 'amanuma-__BUILD_STAMP__'"
        },
        writeFileSync: (_path: string, content: string): void => {
          written = content
        },
      }
      const FixedDate = class extends Date {
        static override now(): number {
          return fixedNow
        }
      }
      const run = new Function('require', 'Date', script) as (
        requireFn: (name: string) => unknown,
        dateCtor: unknown
      ) => void
      run((name: string) => {
        if (name !== 'fs') throw new Error(`unexpected require: ${name}`)
        return fakeFs
      }, FixedDate)
      expect(written).not.toBeNull()
      return written!
    }

    const cases: Array<{ now: number; stamp: string; label: string }> = [
      {
        // 通常日時 (JST 2026-12-13 23:36:26)。
        now: Date.UTC(2026, 11, 13, 14, 36, 26),
        stamp: '2026-12-13-233626',
        label: '通常日時',
      },
      {
        // JST 日界またぎ直前 (JST 2026-12-13 23:59:59)。
        now: Date.UTC(2026, 11, 13, 14, 59, 59),
        stamp: '2026-12-13-235959',
        label: 'JST 日界またぎ直前',
      },
      {
        // JST 日界またぎ直後 (JST 2026-12-14 00:00:00)。
        now: Date.UTC(2026, 11, 13, 15, 0, 0),
        stamp: '2026-12-14-000000',
        label: 'JST 日界またぎ直後',
      },
      {
        // 1 桁の月・日 (JST 2027-01-05 10:02:03、ゼロ埋めの固定)。
        now: Date.UTC(2027, 0, 5, 1, 2, 3),
        stamp: '2027-01-05-100203',
        label: '1桁月日',
      },
    ]
    for (const { now, stamp, label } of cases) {
      // TS 実装側の期待値自体もケースごとに固定したうえで、
      // インライン式の実行結果がそれと完全一致することを見る。
      expect(jstBuildStamp(now), label).toBe(stamp)
      expect(runStampScript(now), label).toBe(
        `const CACHE_NAME = 'amanuma-${jstBuildStamp(now)}'`
      )
    }
  })

  it('T269-06: フッター表示用 __BUILD_DATE__ は vite.config.ts で従来通り jstBuildDate (日付のみ) のまま', () => {
    const viteConfig = readFileSync('vite.config.ts', 'utf8')
    expect(viteConfig).toContain(
      '__BUILD_DATE__: JSON.stringify(jstBuildDate())'
    )
    // 一意スタンプは SW 専用であり、表示用 define へは混入しない。
    expect(viteConfig).not.toContain('jstBuildStamp')
  })
})
