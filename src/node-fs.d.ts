/**
 * @types/node は導入していないため、テスト (plates.test.ts の
 * beaker.jpg 寸法検証、Issue #92 レビュー S1、および
 * visit-counter.test.ts の静的ガード) が使う node:fs の
 * 最小限の型だけを宣言する。実行時は Vitest の Node 環境が実体を持つ。
 *
 * Issue #194 で plates.test.ts が title-logo*.png の列挙に
 * readdirSync を、メニュー PNG の sha256 ピンに node:crypto の
 * createHash を使うため、その最小限の型もここに足す。
 *
 * Issue #188 で nixie アセットの実ファイル検証 (nixie.test.ts /
 * nixie-regen.test.ts) が使う node モジュールと `process.env` の
 * 最小限の型も、同じ考え方でここに足す。
 *
 * Issue #204 で BackButton.test.ts の src 走査 (BB204-T01) が使う
 * `readdirSync(path, { withFileTypes: true })` と Dirent の最小限の
 * 型 (name / isDirectory のみ) も、同じ考え方でここに足す。
 */
declare module 'node:fs' {
  export interface Dirent {
    name: string
    isDirectory(): boolean
  }
  export function readFileSync(path: URL): Uint8Array
  export function readFileSync(path: string): Uint8Array
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: URL): string[]
  export function existsSync(path: string): boolean
  export function mkdtempSync(prefix: string): string
  export function readdirSync(path: string): string[]
  export function readdirSync(
    path: string,
    options: { withFileTypes: true }
  ): Dirent[]
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: Uint8Array): Hash
    digest(encoding: 'hex'): string
  }
  export function createHash(algorithm: string): Hash
}

declare module 'node:zlib' {
  export function inflateSync(data: Uint8Array): Uint8Array
}

declare module 'node:path' {
  export function dirname(path: string): string
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}

declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args: readonly string[],
    options: { cwd?: string; encoding: 'utf8' }
  ): string
}

// 注意: @types/node を導入すると、その global な `process` 宣言と衝突するため、この宣言は削除すること。
declare const process: {
  env: Record<string, string | undefined>
}
