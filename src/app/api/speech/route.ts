import { NextResponse } from 'next/server';
import { z } from 'zod';
import { SPEAKERS } from '@/lib/types';
import { ProviderError } from '@/lib/server/llm';
import { synthesizeSpeech } from '@/lib/server/tts';
import { bytesToBase64, concatWavClips, isWav } from '@/lib/audio';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_SEGMENTS = 60;
const MAX_SEGMENT_CHARS = 4000;

const requestSchema = z.object({
  segments: z
    .array(
      z.object({
        speaker: z.enum(SPEAKERS, { message: '話者の指定が不正です。' }),
        text: z.string().min(1, '読み上げテキストが空です。').max(MAX_SEGMENT_CHARS, '読み上げテキストが長すぎます。'),
        voice: z.string().max(100, '声の名前が長すぎます。').default(''),
      }),
    )
    .min(1, '読み上げるセグメントがありません。')
    .max(MAX_SEGMENTS, `1回のリクエストで扱えるセグメントは${MAX_SEGMENTS}件までです。`),
  provider: z.enum(['gemini', 'openai'], { message: '音声プロバイダーの指定が不正です。' }),
  apiKey: z.string().max(500, 'APIキーが長すぎます。').default(''),
  model: z.string().min(1, '音声モデル名を指定してください。').max(200, '音声モデル名が長すぎます。'),
  baseUrl: z.string().max(500, 'ベースURLが長すぎます。').optional(),
  instructions: z.string().max(2000, '話し方の指示が長すぎます。').optional(),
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

  if (!input.apiKey.trim() && !input.baseUrl?.trim()) {
    return NextResponse.json({ error: '音声合成のAPIキーを設定画面で入力してください。', code: 'missing_api_key' }, { status: 400 });
  }
  if (input.baseUrl && !/^https?:\/\//i.test(input.baseUrl)) {
    return NextResponse.json({ error: 'ベースURLは http(s) で始まるURLを指定してください。', code: 'bad_request' }, { status: 400 });
  }

  try {
    const result = await synthesizeSpeech({
      provider: input.provider,
      apiKey: input.apiKey,
      model: input.model,
      baseUrl: input.baseUrl,
      segments: input.segments,
      instructions: input.instructions,
    });

    // すべて WAV で揃っていれば、クリップ間の無音込みでサーバー側で1本に結合して返す。
    // 形式が混在する場合はクリップ単位で返し、クライアント側で結合する。
    const allWav = result.clips.every((clip) => isWav(clip.bytes));
    if (allWav) {
      const gapSec = 0.35;
      const merged = concatWavClips(
        result.clips.map((c) => c.bytes),
        gapSec,
      );
      return NextResponse.json({
        merged: true,
        audioBase64: bytesToBase64(merged),
        mime: 'audio/wav',
        model: result.model,
        clips: result.clips.map((c) => ({ speaker: c.speaker, text: c.text, mime: c.mime })),
      });
    }

    return NextResponse.json({
      merged: false,
      model: result.model,
      clips: result.clips.map((c) => ({
        speaker: c.speaker,
        text: c.text,
        audioBase64: bytesToBase64(c.bytes),
        mime: c.mime,
      })),
    });
  } catch (error) {
    if (error instanceof ProviderError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const message = error instanceof Error ? error.message : '音声の生成中に予期しないエラーが発生しました。';
    console.error('[api/speech] failed:', message);
    return NextResponse.json({ error: message, code: 'internal_error' }, { status: 500 });
  }
}
