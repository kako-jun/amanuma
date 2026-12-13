/** ビルド日 (日本時間, YYYY-MM-DD)。同日ビルドは常に同じ値。vite.config.ts の define から使う。 */
export function jstBuildDate(now: number = Date.now()): string {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

/**
 * ビルド識別子 (日本時間, YYYY-MM-DD-HHmmss)。Service Worker の
 * CACHE_NAME 専用 (Issue #269): 日付のみだと同日の再デプロイが
 * 同じキャッシュ名を共有し、古い JS と現行アセットが混在して
 * ハッシュ付きアセットが 404 になる事故が起きるため、秒まで含めて
 * デプロイごとに一意にする。package.json の build スクリプトが
 * dist/sw.js の `__BUILD_STAMP__` へ同じ形式でスタンプする
 * (そちらは TS を実行できないためインラインで同式を再現している)。
 * フッターのバージョン表示は従来通り {@link jstBuildDate} を使う。
 * なお秒粒度のため、同秒内の再ビルドではスタンプが衝突しうる。
 */
export function jstBuildStamp(now: number = Date.now()): string {
  return new Date(now + 9 * 60 * 60 * 1000)
    .toISOString()
    .replace('T', '-')
    .replace(/:/g, '')
    .split('.')[0]
}
