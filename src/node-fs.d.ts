/**
 * @types/node は導入していないため、テスト (plates.test.ts の
 * beaker.jpg 寸法検証、Issue #92 レビュー S1、および
 * visit-counter.test.ts の静的ガード) が使う node:fs の
 * 最小限の型だけを宣言する。実行時は Vitest の Node 環境が実体を持つ。
 *
 * Issue #194 で plates.test.ts が title-logo*.png の列挙に
 * readdirSync を、メニュー PNG の sha256 ピンに node:crypto の
 * createHash を使うため、その最小限の型もここに足す。
 */
declare module 'node:fs' {
  export function readFileSync(path: URL): Uint8Array
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: URL): string[]
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: Uint8Array): Hash
    digest(encoding: 'hex'): string
  }
  export function createHash(algorithm: 'sha256'): Hash
}
