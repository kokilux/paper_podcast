'use client';

import type {
  ApiErrorBody,
  PodcastScript,
  ScriptLength,
  ScriptStyle,
  ScriptTurn,
  SpeechResponse,
  TtsProvider,
} from './types';
import { cleanForSpeech, splitForSpeech } from './text';
import { base64ToBytes, concatWavClips, guessAudioMime, isWav, wavDurationSec } from './audio';

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = 'error') {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError('サーバーに接続できませんでした。ネットワークを確認してください。', 0, 'network_error');
  }

  const payload = (await response.json().catch(() => null)) as (T & ApiErrorBody) | null;
  if (!response.ok) {
    const message = payload?.error || `リクエストに失敗しました（HTTP ${response.status}）。`;
    throw new ApiClientError(message, response.status, payload?.code ?? 'error');
  }
  if (!payload) {
    throw new ApiClientError('サーバーから不正な応答が返りました。', response.status, 'bad_response');
  }
  return payload;
}

export interface GenerateScriptParams {
  text: string;
  meta: { title: string; fileName?: string; pageCount?: number; charCount?: number; authors?: string[] };
  provider: 'gemini' | 'openai' | 'custom';
  apiKey: string;
  model: string;
  baseUrl?: string;
  style: ScriptStyle;
  length: ScriptLength;
}

export async function requestScript(params: GenerateScriptParams, signal?: AbortSignal): Promise<{ script: PodcastScript; model: string }> {
  const payload = await postJson<{ script: PodcastScript; model: string }>('/api/script', params, signal);
  return { script: payload.script, model: payload.model };
}

export interface GenerateSpeechParams {
  turns: ScriptTurn[];
  provider: Exclude<TtsProvider, 'browser'>;
  apiKey: string;
  model: string;
  baseUrl?: string;
  voiceHost: string;
  voiceExpert: string;
  instructions?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

export interface GeneratedAudio {
  blob: Blob;
  mime: string;
  durationHint?: number;
}

/**
 * 台本を読み上げ用のセグメントに分割して /api/speech に送り、
 * 返ってきた音声を（必要ならクライアント側で）1本の音声ファイルにまとめる。
 *
 * サーバーの maxDuration と台本の長さを考慮して、30セグメントごとにバッチ分割する。
 */
export async function requestSpeech(params: GenerateSpeechParams): Promise<GeneratedAudio> {
  const segments: { speaker: 'host' | 'expert'; text: string; voice: string }[] = [];

  for (const turn of params.turns) {
    const text = cleanForSpeech(turn.text);
    if (!text) continue;
    const chunks = splitForSpeech(text, 1800);
    for (const chunk of chunks) {
      segments.push({
        speaker: turn.speaker,
        text: chunk,
        voice: turn.speaker === 'expert' ? params.voiceExpert : params.voiceHost,
      });
    }
  }

  if (segments.length === 0) {
    throw new ApiClientError('読み上げるテキストがありません。', 400, 'empty_script');
  }

  const BATCH_SIZE = 10;
  const clips: { bytes: Uint8Array; mime: string }[] = [];
  let done = 0;

  for (let offset = 0; offset < segments.length; offset += BATCH_SIZE) {
    const batch = segments.slice(offset, offset + BATCH_SIZE);
    const payload = await postJson<
      SpeechResponse & { merged?: boolean; audioBase64?: string; mime?: string }
    >(
      '/api/speech',
      {
        segments: batch,
        provider: params.provider,
        apiKey: params.apiKey,
        model: params.model,
        baseUrl: params.baseUrl,
        instructions: params.instructions,
      },
      params.signal,
    );

    if (payload.merged && payload.audioBase64) {
      // サーバー側で1バッチ分が WAV に結合済み
      clips.push({ bytes: base64ToBytes(payload.audioBase64), mime: payload.mime || 'audio/wav' });
    } else if (payload.clips?.length) {
      for (const clip of payload.clips) {
        const bytes = base64ToBytes(clip.audioBase64);
        clips.push({ bytes, mime: clip.mime || guessAudioMime(bytes) });
      }
    } else {
      throw new ApiClientError('音声データを取得できませんでした。', 502, 'empty_audio');
    }

    done += batch.length;
    params.onProgress?.(Math.min(done, segments.length), segments.length);
  }

  if (clips.length === 0) {
    throw new ApiClientError('音声データを取得できませんでした。', 502, 'empty_audio');
  }

  // すべて WAV なら1本に結合（バッチ間の無音もここで付与）
  if (clips.every((c) => isWav(c.bytes))) {
    const merged = concatWavClips(
      clips.map((c) => c.bytes),
      0.35,
    );
    return { blob: new Blob([merged.slice()], { type: 'audio/wav' }), mime: 'audio/wav' };
  }

  // MP3 など WAV 以外が混在する場合はバイト連結（同一エンコード前提）で返す
  const mime = clips[0].mime;
  const blob = new Blob(
    clips.map((c) => c.bytes.slice()),
    { type: mime },
  );
  return { blob, mime };
}

/** WAV バイナリから再生時間（秒）を計算する。 */
export function durationOfWav(bytes: Uint8Array): number | undefined {
  return wavDurationSec(bytes);
}
