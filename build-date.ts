/** ビルド日 (日本時間, YYYY-MM-DD)。同日ビルドは常に同じ値。vite.config.ts の define から使う。 */
export function jstBuildDate(now: number = Date.now()): string {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
}
