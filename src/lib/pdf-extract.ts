'use client';

/**
 * ブラウザ内で PDF からテキストを抽出する。
 * 論文のファイルはサーバーに送信されない（プライバシー保護）。
 *
 * pdfjs-dist を動的 import し、ワーカー・cMap・標準フォント・wasm は
 * /public/pdfjs/ 配下（postinstall で配置）から読み込む。
 */

import { withBasePath } from './base-path';

export interface ExtractedPdf {
  /** 抽出した全ページのテキスト（正規化済み） */
  text: string;
  /** ページごとの生テキスト */
  pages: string[];
  pageCount: number;
  /** 抽出できた文字数 */
  charCount: number;
  /** タイトル候補（PDF メタデータ優先） */
  title?: string;
  authors?: string[];
}

export class PdfExtractError extends Error {
  code: 'invalid_file' | 'password_protected' | 'no_text' | 'failed';

  constructor(message: string, code: PdfExtractError['code']) {
    super(message);
    this.name = 'PdfExtractError';
    this.code = code;
  }
}

export async function extractPdfText(
  file: File,
  onProgress?: (page: number, total: number) => void,
): Promise<ExtractedPdf> {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    throw new PdfExtractError('PDFファイルを選択してください。', 'invalid_file');
  }
  if (file.size > 60 * 1024 * 1024) {
    throw new PdfExtractError('PDFのサイズが大きすぎます（60MBまで）。', 'invalid_file');
  }

  const data = new Uint8Array(await file.arrayBuffer());
  return extractPdfBytes(data, {
    assetBase: withBasePath('/pdfjs'),
    onProgress,
    workerSrc: withBasePath('/pdfjs/pdf.worker.min.mjs'),
  });
}

export interface ExtractBytesOptions {
  /** 静的アセット（worker / cmaps / standard_fonts / wasm）の配置ディレクトリURL */
  assetBase: string;
  workerSrc?: string;
  onProgress?: (page: number, total: number) => void;
  /** Node テスト用: 使用する pdfjs モジュールを差し替える */
  pdfjsModule?: typeof import('pdfjs-dist');
  /** Node テスト用: ワーカーを無効化する */
  disableWorker?: boolean;
}

/**
 * バイト列からPDFテキストを抽出する中核ロジック。
 * ブラウザ（extractPdfText）とテストの両方から使う。
 */
export async function extractPdfBytes(data: Uint8Array, options: ExtractBytesOptions): Promise<ExtractedPdf> {
  const base = options.assetBase.replace(/\/+$/, '');

  let pdfjs: typeof import('pdfjs-dist') | undefined = options.pdfjsModule;
  if (!pdfjs) {
    try {
      pdfjs = await import('pdfjs-dist');
    } catch (error) {
      throw new PdfExtractError(
        `PDF解析ライブラリを読み込めませんでした: ${error instanceof Error ? error.message : String(error)}`,
        'failed',
      );
    }
  }

  try {
    if (options.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = options.workerSrc;
  } catch {
    // ワーカー設定に失敗してもメインスレッドで解析を試みる
  }

  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${base}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}/standard_fonts/`,
    wasmUrl: `${base}/wasm/`,
    useSystemFonts: true,
    ...(options.disableWorker ? { disableWorker: true } : {}),
  } as Parameters<typeof pdfjs.getDocument>[0]);

  try {
    doc = await task.promise;
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'PasswordException') {
      throw new PdfExtractError('パスワード保護されたPDFには対応していません。', 'password_protected');
    }
    throw new PdfExtractError(
      `PDFを読み込めませんでした。ファイルが壊れていないか確認してください。`,
      'failed',
    );
  }

  const pages: string[] = [];
  const total = doc.numPages;
  if (total > 400) {
    await task.destroy().catch(() => {});
    throw new PdfExtractError('ページ数が多すぎます（400ページまで）。論文PDFを選択してください。', 'invalid_file');
  }
  try {
    for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = itemsToText(
        content.items as { str?: string; hasEOL?: boolean; transform?: number[] }[],
      );
      pages.push(pageText);
      options.onProgress?.(pageNumber, total);
      // 巨大PDFでブラウザが固まらないよう、ページごとに処理を譲る
      if (pageNumber % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  } catch {
    if (pages.length === 0) {
      throw new PdfExtractError('PDFのページを解析できませんでした。', 'failed');
    }
    // 一部のページだけ読めた場合は続行
  }

  let metaTitle = '';
  let authors: string[] | undefined;
  try {
    const metadata = await doc.getMetadata();
    const info = metadata?.info as { Title?: string; Author?: string } | undefined;
    metaTitle = info?.Title?.trim() ?? '';
    const authorRaw = info?.Author?.trim();
    if (authorRaw) {
      authors = authorRaw
        .split(/[,;、]/)
        .map((a) => a.trim())
        .filter(Boolean)
        .slice(0, 12);
    }
  } catch {
    // メタデータなしでも続行
  }

  await task.destroy().catch(() => {});

  const text = pages.join('\n\n').trim();
  const charCount = text.replace(/\s+/g, '').length;
  if (charCount < 200) {
    throw new PdfExtractError(
      'テキストをほとんど抽出できませんでした。スキャン画像のみのPDFには対応していません。',
      'no_text',
    );
  }

  return {
    text,
    pages,
    pageCount: total,
    charCount,
    title: metaTitle || undefined,
    authors,
  };
}

/**
 * pdf.js の TextItem 配列を、既存の改行を活かしつつ1ページ分のテキストにする。
 */
function itemsToText(
  items: { str?: string; hasEOL?: boolean; transform?: number[] }[],
): string {
  let out = '';
  for (const item of items) {
    const str = item.str ?? '';
    out += str;
    if (item.hasEOL) out += '\n';
  }
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
