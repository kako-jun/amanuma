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
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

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

  it('T196-02: manifest.icons の src 集合は 192 / 512 の 2 点で、各ファイルが存在し空でない', () => {
    const srcs = new Set(manifest.icons.map(icon => icon.src))
    expect(srcs).toEqual(new Set(['/pwa-icon-192.png', '/pwa-icon-512.png']))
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

  it("T196-09: sw.js の CACHE_NAME プレースホルダ 'amanuma-__BUILD_DATE__' はちょうど 1 回現れる", () => {
    expect(
      sw.match(/CACHE_NAME = 'amanuma-__BUILD_DATE__'/g)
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

  it('T196-11: package.json の build は vite build の後に dist/sw.js の __BUILD_DATE__ を置換する', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: { build: string }
    }
    const build = pkg.scripts.build
    expect(build).toContain('dist/sw.js')
    expect(build).toContain('__BUILD_DATE__')
    expect(build).toMatch(/replace\('__BUILD_DATE__'/)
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

  it('T196-13: tools/make-pwa-icons.py は原画・出力先・SIZES・出力名パターンを固定している', () => {
    const py = readFileSync('tools/make-pwa-icons.py', 'utf8')
    expect(py.length).toBeGreaterThan(0)
    expect(py).toContain('pwa-icon-source.png')
    expect(py).toMatch(/OUT_DIR = REPO_ROOT \/ "public"/)
    expect(py).toContain('SIZES = (192, 512)')
    expect(py).toContain('pwa-icon-{size}.png')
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
})
