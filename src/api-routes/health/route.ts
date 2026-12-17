import { NextResponse } from 'next/server';
import { SAMPLE_PAPER_TEXT } from '@/lib/sample';

export const runtime = 'nodejs';

/** ヘルスチェック（デプロイ確認用）。外部サービスには接続しない。 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'paper-podcast',
    time: new Date().toISOString(),
    sampleChars: SAMPLE_PAPER_TEXT.length,
  });
}
