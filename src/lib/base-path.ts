/**
 * サブパス配信（GitHub Pages の https://user.github.io/<repo>/ 等）対応。
 * NEXT_PUBLIC_BASE_PATH は next.config.ts の env でビルド時に注入される。
 */
export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '');

/** ルート相対パスに basePath を付与する。 */
export function withBasePath(pathname: string): string {
  if (!pathname.startsWith('/')) return pathname;
  if (!BASE_PATH) return pathname;
  if (pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`)) return pathname;
  return `${BASE_PATH}${pathname}`;
}

/** 静的エクスポート（GitHub Pages）ビルドかどうか。サーバーAPIは存在しない。 */
export const IS_STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === '1';
