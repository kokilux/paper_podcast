'use client';

import { useEffect } from 'react';
import { normalizeEntryUrl } from '@/lib/url';

/** サブパス公開（GitHub Pages 等）で末尾スラッシュなしのURLを正規化する。 */
export function EntryRedirect() {
  useEffect(() => {
    const target = normalizeEntryUrl(window.location);
    if (target) window.location.replace(target);
  }, []);
  return null;
}
