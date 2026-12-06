/**
 * @types/node は導入していないため、テスト (plates.test.ts の
 * beaker.jpg 寸法検証、Issue #92 レビュー S1) が使う node:fs の
 * 最小限の型だけを宣言する。実行時は Vitest の Node 環境が実体を持つ。
 */
declare module 'node:fs' {
  export function readFileSync(path: URL): Uint8Array
}
