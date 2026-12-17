import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { extractPdfBytes, PdfExtractError } from '@/lib/pdf-extract';

/** 最小構成の英語PDFを生成する。 */
function makeEnglishPdf(text: string, pages = 1): Uint8Array {
  const objs: string[] = [];
  const pageIds: number[] = [];
  // 1: catalog, 2: pages, then per page: page obj + content obj + font shared
  // 先にオブジェクト番号を確保する
  const totalObjs = 2 + pages * 2 + 1;
  const fontId = totalObjs;
  for (let i = 0; i < pages; i++) {
    const contentId = 3 + i * 2 + 1;
    pageIds.push(3 + i * 2);
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`,
    );
    // ページ幅に収まるよう 90 文字程度で折り返して複数行にする
    const words = `${text} page ${i + 1}`.split(' ');
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > 90) {
        lines.push(line.trim());
        line = w;
      } else {
        line = `${line} ${w}`;
      }
    }
    if (line.trim()) lines.push(line.trim());
    const ops = lines.map((l, idx) => `1 0 0 1 72 ${700 - idx * 16} Tm (${l}) Tj`).join(' ');
    const stream = `BT /F1 14 Tf ${ops} ET`;
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ');
  const all = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    ...objs,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let out = '%PDF-1.4\n';
  const offsets = [0];
  all.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'binary'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(out, 'binary');
  out += `xref\n0 ${all.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= all.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'binary'));
}

/** 日本語（CID フォント + ToUnicode CMap）のPDFを生成する。 */
function makeJapanesePdf(text: string): Uint8Array {
  const hex = Array.from(text)
    .map((ch) => ch.codePointAt(0)!.toString(16).padStart(4, '0'))
    .join('');
  const toUnicode = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <ffff>
endcodespacerange
1 beginbfrange
<0000> <ffff> <0000>
endbfrange
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  // ページ幅に収まるよう 20 文字ごとに改行する
  const chunks: string[] = [];
  const hexChars = hex.match(/.{4}/g) ?? [];
  for (let i = 0; i < hexChars.length; i += 20) chunks.push(hexChars.slice(i, i + 20).join(''));
  const ops = chunks.map((c, idx) => `1 0 0 1 72 ${720 - idx * 26} Tm <${c}> Tj`).join(' ');
  const stream = `BT /F1 18 Tf ${ops} ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansJP /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansJP /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 8 0 R /DW 1000 >>',
    `<< /Length ${toUnicode.length} >>\nstream\n${toUnicode}\nendstream`,
    '<< /Type /FontDescriptor /FontName /NotoSansJP /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'binary'));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xrefPos = Buffer.byteLength(out, 'binary');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'binary'));
}

const assetBase = path.resolve(process.cwd(), 'public/pdfjs');

async function loadNodePdfjs() {
  const legacy = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return legacy as unknown as typeof import('pdfjs-dist');
}

describe('extractPdfBytes', () => {
  it('extracts English text across multiple pages with progress callbacks', async () => {
    const pdfjsModule = await loadNodePdfjs();
    const progress: [number, number][] = [];
    const longText = Array.from({ length: 12 }, (_, i) =>
      `Line ${i + 1}: Transformer architecture and attention mechanisms enable parallel sequence modeling.`,
    ).join(' ');
    const result = await extractPdfBytes(
      makeEnglishPdf(longText, 2),
      {
        assetBase,
        pdfjsModule,
        disableWorker: true,
        onProgress: (page, total) => progress.push([page, total]),
      },
    );
    expect(result.pageCount).toBe(2);
    expect(result.pages).toHaveLength(2);
    expect(result.text).toContain('Transformer architecture and attention mechanisms');
    expect(result.text).toContain('page 1');
    expect(result.text).toContain('page 2');
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it('extracts Japanese text via ToUnicode CMap', async () => {
    const pdfjsModule = await loadNodePdfjs();
    const expected =
      '注意機構だけで構成された変換器を提案します。再帰や畳み込みを使わず、並列化しやすいのが特徴です。' +
      '従来の逐次的なモデルと比べて学習時間を大幅に短縮し、翻訳の品質も向上しました。' +
      'さらに長い系列に対しても依存関係を効率的に学習できる点が評価されています。' +
      'この手法は自然言語処理だけでなく、画像や音声などさまざまな分野へ応用されています。'.repeat(3);
    const result = await extractPdfBytes(makeJapanesePdf(expected), {
      assetBase,
      pdfjsModule,
      disableWorker: true,
    });
    // 行折り返しの改行を除いて比較する
    const strip = (v: string) => v.replace(/\s+/g, '');
    expect(strip(result.text)).toBe(strip(expected));
    expect(result.text.startsWith('注意機構だけで構成された')).toBe(true);
  });

  it('throws PdfExtractError when there is almost no text (scanned PDF)', async () => {
    const pdfjsModule = await loadNodePdfjs();
    await expect(
      extractPdfBytes(makeEnglishPdf('x', 1), { assetBase, pdfjsModule, disableWorker: true }),
    ).rejects.toBeInstanceOf(PdfExtractError);
  });
});
