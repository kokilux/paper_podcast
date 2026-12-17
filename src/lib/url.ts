import { BASE_PATH } from './base-path';

/** GitHub Pages のサブパス公開時、/paper_podcast や /paper_podcast/ をルートへ正規化する。 */
export function normalizeEntryUrl(loc: { pathname: string; search: string; hash: string }): string | null {
  if (!BASE_PATH) return null;
  const baseNoSlash = BASE_PATH.replace(/\/+$/, '');
  const baseSlash = `${baseNoSlash}/`;
  if (loc.pathname !== baseNoSlash) return null;
  return `${baseSlash}${loc.search}${loc.hash}`;
}
