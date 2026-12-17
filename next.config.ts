import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next 16 が dev/build 時に AGENTS.md を自動生成するのを止める
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
