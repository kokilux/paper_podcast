// ビルド方式に応じて API Route Handler を出し分ける。
//
// - 通常ビルド（next start / Vercel など）: src/api-routes/* を src/app/api へ配置
//   → ブラウザ直呼び出しが CORS で失敗した場合のフォールバック経路として使う
// - 静的エクスポート（GITHUB_PAGES=1 / STATIC_EXPORT=1）: src/app/api を削除
//   → サーバーが存在しない GitHub Pages 向け。アプリはブラウザ直呼び出しのみで動作する
//
// 使い方: node scripts/select-routes.mjs [--static]
import { cp, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const sourceDir = path.join(root, 'src', 'api-routes');
const targetDir = path.join(root, 'src', 'app', 'api');
const staticMode =
  process.argv.includes('--static') ||
  process.env.GITHUB_PAGES === '1' ||
  process.env.STATIC_EXPORT === '1';

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await rm(targetDir, { recursive: true, force: true });
  if (staticMode) {
    console.log('[select-routes] static export mode: API routes disabled');
    return;
  }
  if (!(await exists(sourceDir))) {
    console.warn('[select-routes] src/api-routes not found; skipping API routes');
    return;
  }
  await cp(sourceDir, targetDir, { recursive: true });
  console.log('[select-routes] API routes enabled (server mode)');
}

main().catch((error) => {
  console.error('[select-routes] failed:', error?.message ?? error);
  process.exit(1);
});
