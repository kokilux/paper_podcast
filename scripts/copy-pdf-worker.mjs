// pdfjs-dist のブラウザ用アセット（ワーカー・cMap・標準フォント・wasm）を
// public/pdfjs/ にコピーする。日本語PDFのテキスト抽出に cMap が必要。
// 生成物は .gitignore 済みで、install 時に毎回再生成される。
import { copyFile, cp, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
const outDir = path.resolve('public', 'pdfjs');

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await mkdir(outDir, { recursive: true });

  let copiedWorker = false;
  for (const rel of ['build/pdf.worker.min.mjs', 'build/pdf.worker.mjs']) {
    const src = path.join(pkgDir, rel);
    if (await exists(src)) {
      await copyFile(src, path.join(outDir, 'pdf.worker.min.mjs'));
      copiedWorker = true;
      break;
    }
  }
  if (!copiedWorker) {
    console.warn('[copy-pdf-worker] pdf.worker file was not found in pdfjs-dist; skipping worker.');
  }

  for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
    const src = path.join(pkgDir, dir);
    if (!(await exists(src))) continue;
    const dest = path.join(outDir, dir);
    await cp(src, dest, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.warn('[copy-pdf-worker] failed to copy pdfjs assets:', error?.message ?? error);
});
