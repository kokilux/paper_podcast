import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('base-path', () => {
  it('withBasePath prefixes root-relative paths and is idempotent', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/paper_podcast');
    vi.resetModules();
    const { withBasePath, BASE_PATH } = await import('@/lib/base-path');
    expect(BASE_PATH).toBe('/paper_podcast');
    expect(withBasePath('/pdfjs/pdf.worker.min.mjs')).toBe('/paper_podcast/pdfjs/pdf.worker.min.mjs');
    expect(withBasePath('/paper_podcast')).toBe('/paper_podcast');
    expect(withBasePath('/paper_podcast/pdfjs')).toBe('/paper_podcast/pdfjs');
    expect(withBasePath('https://example.com/x')).toBe('https://example.com/x');
  });

  it('withBasePath is a no-op when base path is empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '');
    vi.resetModules();
    const { withBasePath, BASE_PATH } = await import('@/lib/base-path');
    expect(BASE_PATH).toBe('');
    expect(withBasePath('/pdfjs/x')).toBe('/pdfjs/x');
  });

  it('normalizeEntryUrl redirects /<base> to /<base>/ keeping query and hash', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/paper_podcast');
    vi.resetModules();
    const { normalizeEntryUrl } = await import('@/lib/url');
    expect(normalizeEntryUrl({ pathname: '/paper_podcast', search: '?a=1', hash: '#h' })).toBe('/paper_podcast/?a=1#h');
    expect(normalizeEntryUrl({ pathname: '/paper_podcast/', search: '', hash: '' })).toBeNull();
    expect(normalizeEntryUrl({ pathname: '/other', search: '', hash: '' })).toBeNull();
  });

  it('normalizeEntryUrl does nothing without a base path', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '');
    vi.resetModules();
    const { normalizeEntryUrl } = await import('@/lib/url');
    expect(normalizeEntryUrl({ pathname: '/', search: '', hash: '' })).toBeNull();
  });
});
