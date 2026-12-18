import type { SpeechSegment, TtsProvider } from '../types';
import { ProviderError } from './llm';

export type ServerTtsProvider = Exclude<TtsProvider, 'browser'>;

export interface SpeechCallInput {
  provider: ServerTtsProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  segments: SpeechSegment[];
  instructions?: string;
}

export interface SpeechCallResult {
  clips: {
    speaker: SpeechSegment['speaker'];
    text: string;
    voice: string;
    bytes: Uint8Array;
    mime: string;
  }[];
  model: string;
}

/** TTS プロバイダーごとの既定ベースURL（接続先パスはプロバイダーで異なる）。 */
export function resolveTtsBaseUrl(provider: ServerTtsProvider, baseUrl?: string): string {
  const custom = baseUrl?.trim();
  if (custom) return custom.replace(/\/+$/, '');
  switch (provider) {
    case 'gemini':
      return 'https://generativelanguage.googleapis.com/v1beta';
    case 'openai':
      return 'https://api.openai.com/v1';
    default:
      throw new ProviderError('TTSのベースURLを設定してください。', 400, 'missing_base_url');
  }
}

/** セグメント数が多くても過剰な同時接続を避けるため、小分けに並列実行する。 */
const CONCURRENCY = 3;

export async function synthesizeSpeech(input: SpeechCallInput): Promise<SpeechCallResult> {
  if (input.segments.length === 0) {
    throw new ProviderError('読み上げるセグメントがありません。', 400, 'empty_segments');
  }

  const clips: SpeechCallResult['clips'] = new Array(input.segments.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= input.segments.length) return;
      const segment = input.segments[index];
      const result =
        input.provider === 'gemini'
          ? await synthesizeGemini(segment, input)
          : await synthesizeOpenAi(segment, input);
      clips[index] = {
        speaker: segment.speaker,
        text: segment.text,
        voice: segment.voice,
        bytes: result.bytes,
        mime: result.mime,
      };
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, input.segments.length) }, () => worker());
  await Promise.all(workers);

  return { clips, model: input.model };
}

interface ClipAudio {
  bytes: Uint8Array;
  mime: string;
}

/** Gemini TTS（generateContent、WAV 返却）。 */
async function synthesizeGemini(segment: SpeechSegment, input: SpeechCallInput): Promise<ClipAudio> {
  const baseUrl = resolveTtsBaseUrl('gemini', input.baseUrl);
  const endpoint = `${baseUrl}/models/${encodeURIComponent(input.model)}:generateContent`;

  const part: Record<string, unknown> = { text: segment.text };
  if (input.instructions?.trim()) {
    part.speech_metadata = { style: input.instructions.trim() };
  }

  const body = {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      responseFormat: { audio: { mimeType: 'AUDIO_WAV', sampleRate: 24000 } },
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: segment.voice || 'Kore' } },
        languageCode: 'ja-JP',
      },
    },
  };

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.apiKey.trim()) headers['x-goog-api-key'] = input.apiKey.trim();

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });

  const rawText = await response.text();
  let payload: any = null;
  try {
    payload = JSON.parse(rawText);
  } catch {
    // 非 JSON 応答
  }

  if (!response.ok) {
    const detail = payload?.error?.message ?? rawText.slice(0, 300);
    throw mapTtsError(response.status, detail);
  }

  const inline = payload?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    const blockReason = payload?.promptFeedback?.blockReason;
    throw new ProviderError(
      blockReason
        ? `音声合成がブロックされました（${blockReason}）。`
        : 'Gemini の音声合成から音声データが返りませんでした。モデル名とTTS対応モデルかを確認してください。',
      502,
      'empty_audio',
    );
  }

  return { bytes: decodeBase64(inline.data), mime: normalizeAudioMime(inline.mimeType, 'audio/wav') };
}

/** OpenAI Speech API（/audio/speech、WAV を要求）。 */
async function synthesizeOpenAi(segment: SpeechSegment, input: SpeechCallInput): Promise<ClipAudio> {
  const baseUrl = resolveTtsBaseUrl('openai', input.baseUrl);
  const endpoint = `${baseUrl}/audio/speech`;

  const body: Record<string, unknown> = {
    model: input.model,
    input: segment.text,
    voice: segment.voice || 'nova',
    response_format: 'wav',
  };
  if (input.instructions?.trim() && !/^tts-1/i.test(input.model)) {
    body.instructions = input.instructions.trim();
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.apiKey.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });

  if (!response.ok) {
    const rawText = await response.text();
    let payload: any = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      // 非 JSON
    }
    const detail = payload?.error?.message ?? rawText.slice(0, 300);
    throw mapTtsError(response.status, detail);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    throw new ProviderError('音声合成APIから音声データが返りませんでした。', 502, 'empty_audio');
  }

  const contentType = response.headers.get('content-type') ?? '';
  return { bytes, mime: normalizeAudioMime(contentType, guessFromBytes(bytes)) };
}

function decodeBase64(data: string): Uint8Array {
  const buf = Buffer.from(data, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function normalizeAudioMime(mime: string | undefined, fallback: string): string {
  if (!mime) return fallback;
  const lower = mime.toLowerCase();
  if (lower.includes('l16') || lower.includes('pcm')) return 'audio/wav';
  if (lower.includes('wav')) return 'audio/wav';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'audio/mpeg';
  if (lower.includes('ogg')) return 'audio/ogg';
  return fallback;
}

function guessFromBytes(bytes: Uint8Array): string {
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return 'audio/wav';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  return 'audio/wav';
}

function mapTtsError(status: number, detail: string): ProviderError {
  const trimmed = detail.replace(/\s+/g, ' ').slice(0, 240);
  if (status === 401 || status === 403) {
    return new ProviderError(`音声合成のAPIキーが拒否されました。キーを確認してください。 ${trimmed}`.trim(), 401, 'auth_error');
  }
  if (status === 429) {
    return new ProviderError(
      '音声合成APIの利用上限に達しました（Gemini TTS の無料枠は1日10回・毎分3回程度）。日次上限は太平洋時間の0時にリセットされます。',
      429,
      'rate_limited',
    );
  }
  if (status === 404) {
    return new ProviderError(`音声合成のモデルまたはエンドポイントが見つかりません。 ${trimmed}`.trim(), 404, 'not_found');
  }
  if (status === 400) {
    return new ProviderError(`音声合成リクエストが受け付けられませんでした。 ${trimmed}`.trim(), 400, 'bad_request');
  }
  return new ProviderError(`音声合成APIでエラーが発生しました（HTTP ${status}）。 ${trimmed}`.trim(), 502, 'provider_error');
}
