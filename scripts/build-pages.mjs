// GitHub Pages 向けの静的エクスポートビルド。
// - API Route Handler を無効化（静的サイトにはサーバーが存在しない）
// - basePath を NEXT_PUBLIC_BASE_PATH か /<リポジトリ名> に設定
//   例: https://<user>.github.io/paper_podcast/ → basePath=/paper_podcast
// 成果物は out/ に出力される。
import { spawnSync } from 'node:child_process';

const repoName = process.env.GITHUB_REPOSITORY?.split('/')[1] ?? 'paper_podcast';
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? `/${repoName}`).replace(/\/+$/, '');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(process.execPath, ['scripts/select-routes.mjs', '--static']);

let status = 0;
try {
  console.log(`[build-pages] static export with basePath="${basePath}"`);
  const result = spawnSync(npx, ['next', 'build'], {
    stdio: 'inherit',
    env: { ...process.env, GITHUB_PAGES: '1', NEXT_PUBLIC_BASE_PATH: basePath },
  });
  status = result.status ?? 1;
} finally {
  // ローカル開発用に API ルートを復元しておく
  spawnSync(process.execPath, ['scripts/select-routes.mjs'], { stdio: 'inherit' });
}
process.exit(status);
