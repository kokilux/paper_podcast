import type { NextConfig } from 'next';

const isStaticExport = process.env.GITHUB_PAGES === '1' || process.env.STATIC_EXPORT === '1';
// GitHub Pages のプロジェクトサイトは /<repo>/ 配下で配信されるため basePath が必要
const basePath = isStaticExport ? (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '') : '';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next 16 が dev/build 時に AGENTS.md を自動生成するのを止める
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_STATIC_EXPORT: isStaticExport ? '1' : '',
  },
  ...(isStaticExport
    ? {
        output: 'export' as const,
        ...(basePath ? { basePath } : {}),
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
