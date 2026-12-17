import { NextResponse } from 'next/server';
import { z } from 'zod';
import { LLM_PROVIDERS, SCRIPT_LENGTHS, SCRIPT_STYLES } from '@/lib/types';
import { callChatCompletion, ProviderError } from '@/lib/server/llm';
import { extractJsonObject } from '@/lib/server/prompts';
import { normalizeScript } from '@/lib/server/schema';

export const runtime = 'nodejs';
export const maxDuration = 60;

const metaSchema = z.object({
  title: z.string().max(300).default(''),
  fileName: z.string().max(300).optional(),
  pageCount: z.number().int().min(0).max(10000).optional(),
  charCount: z.number().int().min(0).max(100_000_000).optional(),
  authors: z.array(z.string().max(200)).max(50).optional(),
});

const requestSchema = z.object({
  text: z.string().min(200, '論文本文が短すぎます。').max(400_000, '論文本文が長すぎます。'),
  meta: metaSchema,
  provider: z.enum(LLM_PROVIDERS, { message: 'プロバイダーの指定が不正です。' }),
  apiKey: z.string().max(500, 'APIキーが長すぎます。').default(''),
  model: z.string().min(1, 'モデル名を指定してください。').max(200, 'モデル名が長すぎます。'),
  baseUrl: z.string().max(500, 'ベースURLが長すぎます。').optional(),
  style: z.enum(SCRIPT_STYLES, { message: '台本の形式の指定が不正です。' }).default('conversation'),
  length: z.enum(SCRIPT_LENGTHS, { message: '台本の長さの指定が不正です。' }).default('standard'),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'リクエストが不正です。', code: 'bad_request' },
      { status: 400 },
    );
  }

  const input = parsed.data;

  if (input.provider !== 'custom' && !input.apiKey.trim()) {
    return NextResponse.json(
      { error: 'APIキーを設定画面で入力してください。', code: 'missing_api_key' },
      { status: 400 },
    );
  }
  if (input.baseUrl && !/^https?:\/\//i.test(input.baseUrl)) {
    return NextResponse.json({ error: 'ベースURLは http(s) で始まるURLを指定してください。', code: 'bad_request' }, { status: 400 });
  }

  try {
    const result = await callChatCompletion({
      provider: input.provider,
      apiKey: input.apiKey,
      model: input.model,
      baseUrl: input.baseUrl,
      text: input.text,
      meta: input.meta,
      style: input.style,
      length: input.length,
    });

    const raw = extractJsonObject(result.content);
    const script = normalizeScript(raw, input.meta.title || '論文ポッドキャスト');

    return NextResponse.json({
      script,
      model: result.model,
      usage: result.usage,
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : '台本の生成中に予期しないエラーが発生しました。';
    console.error('[api/script] failed:', message);
    return NextResponse.json({ error: message, code: 'internal_error' }, { status: 500 });
  }
}
