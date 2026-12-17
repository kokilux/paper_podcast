/**
 * ブラウザから AI の音声合成 API を直接呼び出すクライアント。
 * 台本生成と同様、API キーはブラウザにのみ存在するため直接呼び出す。
 * CORS 非対応の接続先（カスタムゲートウェイ等）はサーバー経由にフォールバックする。
 */

import type { SpeechSegment, TtsProvider } from './types';
import { ApiClientError } from './errors';

export type DirectTtsProvider = Exclude<TtsProvider, 'browser'>;

export interface DirectTtsParams {
  provider: DirectTtsProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  segments: SpeechSegment[];
  instructions?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface DirectTtsClip {
  speaker: SpeechSegment['speaker'];
  text: string;
  bytes: Uint8Array;
  mime: string;
}

/** TTS エンドポイントを組み立てる（Gemini は :generateContent、OpenAI は /audio/speech）。 */
export function ttsEndpointFor(provider: DirectTtsProvider, model: string, baseUrl?: string): string {
  const custom = baseUrl?.trim();
  if (provider === 'gemini') {
    const base = (custom || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    return `${base}/models/${encodeURIComponent(model)}:generateContent`;
  }
  const base = (custom || 'https://api.openai.com/v1').replace(/\/+$/, '');
  return `${base}/audio/speech`;
}

const CONCURRENCY = 3;

const TTS_TIMEOUT_MS = 90_000;

/** ユーザー中断 (signal) と1リクエストのタイムアウトを合成した AbortSignal を作る。 */
function withTimeout(parent: AbortSignal | undefined, ms: number): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  const onParent = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onParent, { once: true });
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParent);
    },
  };
}


export async function requestSpeechDirect(params: DirectTtsParams): Promise<{ clips: DirectTtsClip[]; model: string }> {
  if (params.segments.length === 0) {
    throw new ApiClientError('読み上げるセグメントがありません。', 400, 'empty_segments');
  }

  const clips: DirectTtsClip[] = new Array(params.segments.length);
  let cursor = 0;
  let done = 0;

  async function worker(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= params.segments.length) return;
      const segment = params.segments[index];
      const audio =
        params.provider === 'gemini'
          ? await synthesizeGeminiDirect(segment, params)
          : await synthesizeOpenAiDirect(segment, params);
      clips[index] = { speaker: segment.speaker, text: segment.text, bytes: audio.bytes, mime: audio.mime };
      done++;
      params.onProgress?.(done, params.segments.length);
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, params.segments.length) }, () => worker());
  await Promise.all(workers);
  return { clips, model: params.model };
}

interface ClipAudio {
  bytes: Uint8Array;
  mime: string;
}

function b64ToBytes(data: string): Uint8Array {
  const binary = atob(data);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function mapTtsHttpError(status: number, detail: string): ApiClientError {
  const trimmed = detail.replace(/\s+/g, ' ').slice(0, 240);
  if (status === 401 || status === 403) {
    return new ApiClientError(`音声合成のAPIキーが拒否されました。キーを確認してください。 ${trimmed}`.trim(), 401, 'auth_error');
  }
  if (status === 429) {
    return new ApiClientError('音声合成APIの利用上限に達しました。しばらく待つか、プランを確認してください。', 429, 'rate_limited');
  }
  if (status === 404) {
    return new ApiClientError(`音声合成のモデルまたはエンドポイントが見つかりません。 ${trimmed}`.trim(), 404, 'not_found');
  }
  if (status === 400) {
    return new ApiClientError(`音声合成リクエストが受け付けられませんでした。 ${trimmed}`.trim(), 400, 'bad_request');
  }
  return new ApiClientError(`音声合成APIでエラーが発生しました（HTTP ${status}）。 ${trimmed}`.trim(), 502, 'provider_error');
}

async function synthesizeGeminiDirect(segment: SpeechSegment, params: DirectTtsParams): Promise<ClipAudio> {
  const endpoint = ttsEndpointFor('gemini', params.model, params.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey.trim()) headers['x-goog-api-key'] = params.apiKey.trim();

  const part: Record<string, unknown> = { text: segment.text };
  if (params.instructions?.trim()) part.speech_metadata = { style: params.instructions.trim() };

  const body = {
    contents: [{ role: 'user', parts: [part] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      responseFormat: { audio: { mimeType: 'AUDIO_WAV', sampleRate: 24000 } },
      speechConfig: {
        voiceConfig: { voice: segment.voice || 'Kore' },
        languageCode: 'ja-JP',
      },
    },
  };

  const guard = withTimeout(params.signal, TTS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: guard.signal,
    });
  } catch (error) {
    guard.cleanup();
    if (guard.didTimeout()) {
      throw new ApiClientError('音声合成APIから応答がありませんでした（タイムアウト）。', 504, 'timeout');
    }
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError('ブラウザから音声合成APIに接続できませんでした（ネットワークまたはCORSの制限）。', 0, 'direct_network_error');
  }
  const rawText = await response.text().catch(() => '');
  guard.cleanup();
  let payload: any = null;
  try {
    payload = JSON.parse(rawText);
  } catch {
    // 非JSON
  }

  if (!response.ok) {
    throw mapTtsHttpError(response.status, payload?.error?.message ?? rawText.slice(0, 300));
  }

  const inline = payload?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    const blockReason = payload?.promptFeedback?.blockReason;
    throw new ApiClientError(
      blockReason
        ? `音声合成がブロックされました（${blockReason}）。`
        : 'Gemini の音声合成から音声データが返りませんでした。モデル名がTTS対応かを確認してください。',
      502,
      'empty_audio',
    );
  }

  const mime = String(inline.mimeType ?? 'audio/wav').toLowerCase();
  return { bytes: b64ToBytes(inline.data), mime: mime.includes('wav') || mime.includes('l16') ? 'audio/wav' : 'audio/wav' };
}

async function synthesizeOpenAiDirect(segment: SpeechSegment, params: DirectTtsParams): Promise<ClipAudio> {
  const endpoint = ttsEndpointFor('openai', params.model, params.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey.trim()) headers.Authorization = `Bearer ${params.apiKey.trim()}`;

  const body: Record<string, unknown> = {
    model: params.model,
    input: segment.text,
    voice: segment.voice || 'nova',
    response_format: 'wav',
  };
  if (params.instructions?.trim() && !/^tts-1/i.test(params.model)) {
    body.instructions = params.instructions.trim();
  }

  const guard = withTimeout(params.signal, TTS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: guard.signal,
    });
  } catch (error) {
    guard.cleanup();
    if (guard.didTimeout()) {
      throw new ApiClientError('音声合成APIから応答がありませんでした（タイムアウト）。', 504, 'timeout');
    }
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError('ブラウザから音声合成APIに接続できませんでした（ネットワークまたはCORSの制限）。', 0, 'direct_network_error');
  }
  guard.cleanup();

  if (!response.ok) {
    const rawText = await response.text();
    let payload: any = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      // 非JSON
    }
    throw mapTtsHttpError(response.status, payload?.error?.message ?? rawText.slice(0, 300));
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) {
    throw new ApiClientError('音声合成APIから音声データが返りませんでした。', 502, 'empty_audio');
  }
  return { bytes, mime: 'audio/wav' };
}
