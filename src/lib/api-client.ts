'use client';

import type { ApiErrorBody, PodcastScript, ScriptLength, ScriptStyle, ScriptTurn, SpeechResponse, TtsProvider } from './types';
import { cleanForSpeech, splitForSpeech } from './text';
import { base64ToBytes, concatWavClips, encodeWav, guessAudioMime, isWav, wavDurationSec } from './audio';
import { ApiClientError } from './errors';
import { IS_STATIC_EXPORT } from './base-path';
import { GEMINI_FALLBACK_LLM_MODEL } from './defaults';
import { requestScriptDirect } from './llm-direct';
import { requestSpeechDirect } from './tts-direct';

export { ApiClientError };

/**
 * AI 呼び出しの優先順位:
 * 1. ブラウザからプロバイダーへ直接リクエスト（キーはブラウザにのみ存在する）
 * 2. 直接接続が CORS / ネットワークで失敗したら、自前サーバーの /api/* にフォールバック
 *
 * これにより、サーバーがプロバイダーへ到達できない環境（ローカル/preview サンドボックス）でも
 * ブラウザにインターネット接続があれば動作する。
 */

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

export interface ScriptStreamOptions {
  /** ストリーミングで受信した累積文字数（進捗表示用） */
  onDelta?: (chars: number) => void;
  /** 応答がこれだけ無ければ打ち切る（ミリ秒）。既定 45000 */
  idleTimeoutMs?: number;
  /** リトライ・フォールバックの経過を通知（進捗表示用） */
  onNotice?: (message: string) => void;
}

/** 混雑・一時エラー・タイムアウト・レート制限は再試行で回復しうる。 */
function isRetryableProviderError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return false;
  return ['timeout', 'provider_unavailable', 'rate_limited'].includes(error.code);
}

/** Gemini 既定モデルが混雑/上限のときに試す代替モデル。 */
function fallbackModelsFor(params: GenerateScriptParams): string[] {
  if (params.provider !== 'gemini') return [];
  if (params.baseUrl?.trim()) return []; // カスタムURLはモデル名の互換性が不明なため触らない
  return GEMINI_FALLBACK_LLM_MODEL && GEMINI_FALLBACK_LLM_MODEL !== params.model ? [GEMINI_FALLBACK_LLM_MODEL] : [];
}

function looksLikeCorsFailure(error: unknown): boolean {
  if (error instanceof ApiClientError) return error.code === 'direct_network_error';
  // ブラウザの fetch は CORS 失敗を TypeError として投げる
  return error instanceof TypeError;
}

export async function requestScript(
  params: GenerateScriptParams,
  signal?: AbortSignal,
  options: ScriptStreamOptions = {},
): Promise<{ script: PodcastScript; model: string }> {
  let directError: unknown = null;
  let firstError: unknown = null;

  // 1回目: そのまま生成。混雑・タイムアウト等なら短縮プロンプトで再試行し、
  // さらに Gemini 既定モデルなら代替モデル（無料枠が大きい Flash-Lite）も試す。
  const attempt = async (
    model: string,
    text: string,
    notice?: string,
  ): Promise<{ script: PodcastScript; model: string }> => {
    if (notice) options.onNotice?.(notice);
    const result = await requestScriptDirect({
      ...params,
      model,
      text,
      signal,
      onDelta: options.onDelta,
      idleTimeoutMs: options.idleTimeoutMs,
    });
    return { script: result.script, model: result.model };
  };

  const maxChars = params.length === 'deep' ? 14000 : params.length === 'standard' ? 10000 : 7000;
  const shortenedText = params.text.length > maxChars ? params.text.slice(0, maxChars) : params.text;

  const plan: { model: string; text: string; notice?: string }[] = [
    { model: params.model, text: params.text },
    {
      model: params.model,
      text: shortenedText,
      notice: 'AIの応答が遅いため、論文の抜粋を短くして再試行しています…',
    },
    ...fallbackModelsFor(params).map((model) => ({
      model,
      text: shortenedText,
      notice: `別のモデル（${model}）で再試行しています…`,
    })),
  ];

  for (let i = 0; i < plan.length; i++) {
    const step = plan[i];
    try {
      return await attempt(step.model, step.text, step.notice);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      if (i === 0) firstError = error;
      if (!isRetryableProviderError(error) && !looksLikeCorsFailure(error)) throw error;
      if (looksLikeCorsFailure(error)) {
        directError = error;
        break; // サーバー経由へフォールバック（静的版なら下でそのまま投げる）
      }
      // 次のステップへ（最後のステップならループを抜けてエラー処理へ）
      if (i === plan.length - 1) throw error;
    }
  }
  if (!directError && firstError) {
    // ループを抜けたが直接エラーが無い場合（通常起きない）
    throw firstError;
  }

  // 静的エクスポート（GitHub Pages）にはサーバーAPIが無いので直接呼び出しのみ
  if (IS_STATIC_EXPORT) {
    throw directError ?? new ApiClientError('ブラウザからAIプロバイダーに接続できませんでした。', 0, 'direct_network_error');
  }

  // フォールバック: サーバー経由
  try {
    const payload = await postJson<{ script: PodcastScript; model: string }>('/api/script', params, signal);
    return { script: payload.script, model: payload.model };
  } catch (error) {
    if (error instanceof ApiClientError && error.code === 'network_error' && directError) {
      throw directError;
    }
    throw error;
  }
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
  /** 進捗メッセージの通知（「1回のリクエストでまとめて生成」等） */
  onMessage?: (message: string) => void;
}

export interface GeneratedAudio {
  blob: Blob;
  mime: string;
  durationHint?: number;
}

type Segment = { speaker: 'host' | 'expert'; text: string; voice: string };

function buildSegments(params: GenerateSpeechParams): Segment[] {
  const segments: Segment[] = [];
  for (const turn of params.turns) {
    const text = cleanForSpeech(turn.text);
    if (!text) continue;
    for (const chunk of splitForSpeech(text, 1800)) {
      segments.push({
        speaker: turn.speaker,
        text: chunk,
        voice: turn.speaker === 'expert' ? params.voiceExpert : params.voiceHost,
      });
    }
  }
  return segments;
}

/** Gemini がヘッダなし PCM を返す場合に備え、WAV でなければ 24kHz mono 16bit として包む。 */
function ensureWav(bytes: Uint8Array, mime: string): { bytes: Uint8Array; mime: string } {
  if (isWav(bytes)) return { bytes, mime: 'audio/wav' };
  if (/wav|l16|pcm/i.test(mime)) {
    return { bytes: encodeWav(bytes, 24000, 1, 16), mime: 'audio/wav' };
  }
  return { bytes, mime: mime || guessAudioMime(bytes) };
}

function assembleAudio(clips: { bytes: Uint8Array; mime: string }[]): GeneratedAudio {
  if (clips.length === 0) {
    throw new ApiClientError('音声データを取得できませんでした。', 502, 'empty_audio');
  }

  // すべて WAV なら1本に結合（クリップ間の無音もここで付与）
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

/** Gemini TTS は1リクエストの上限が厳しい（無料枠: 1日10回程度）ため、会話をまとめて1回で合成する。 */
const GEMINI_BATCH_CHARS = 2400;

function buildGeminiBatches(segments: Segment[]): { lines: { speaker: 'host' | 'expert'; text: string }[] }[] {
  const batches: { lines: { speaker: 'host' | 'expert'; text: string }[] }[] = [];
  let current: { speaker: 'host' | 'expert'; text: string }[] = [];
  let chars = 0;
  for (const seg of segments) {
    if (current.length > 0 && chars + seg.text.length > GEMINI_BATCH_CHARS) {
      batches.push({ lines: current });
      current = [];
      chars = 0;
    }
    current.push({ speaker: seg.speaker, text: seg.text });
    chars += seg.text.length;
  }
  if (current.length > 0) batches.push({ lines: current });
  return batches;
}

async function requestSpeechDirectAll(segments: Segment[], params: GenerateSpeechParams): Promise<GeneratedAudio> {
  if (params.provider === 'gemini') {
    const batches = buildGeminiBatches(segments);
    const result = await requestSpeechDirect({
      provider: 'gemini',
      apiKey: params.apiKey,
      model: params.model,
      baseUrl: params.baseUrl,
      batches,
      speakers: [
        { speaker: 'host', voice: params.voiceHost },
        { speaker: 'expert', voice: params.voiceExpert },
      ],
      instructions: params.instructions,
      signal: params.signal,
      onProgress: params.onProgress,
      onMessage: params.onMessage,
    });
    const clips = result.clips.map((c) => ensureWav(c.bytes, c.mime));
    return assembleAudio(clips);
  }

  const result = await requestSpeechDirect({
    provider: params.provider,
    apiKey: params.apiKey,
    model: params.model,
    baseUrl: params.baseUrl,
    segments,
    instructions: params.instructions,
    signal: params.signal,
    onProgress: params.onProgress,
    onMessage: params.onMessage,
  });
  const clips = result.clips.map((c) => ensureWav(c.bytes, c.mime));
  return assembleAudio(clips);
}

async function requestSpeechViaServer(segments: Segment[], params: GenerateSpeechParams): Promise<GeneratedAudio> {
  const BATCH_SIZE = 10;
  const clips: { bytes: Uint8Array; mime: string }[] = [];
  let done = 0;

  for (let offset = 0; offset < segments.length; offset += BATCH_SIZE) {
    const batch = segments.slice(offset, offset + BATCH_SIZE);
    const payload = await postJson<SpeechResponse & { merged?: boolean; audioBase64?: string; mime?: string }>(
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

  return assembleAudio(clips);
}

/**
 * 台本を読み上げ用セグメントに分割して音声合成し、1本の音声ファイルにまとめる。
 * まずブラウザから直接プロバイダーを呼び、CORS/ネットワークで失敗したらサーバー経由に切り替える。
 */
export async function requestSpeech(params: GenerateSpeechParams): Promise<GeneratedAudio> {
  const segments = buildSegments(params);
  if (segments.length === 0) {
    throw new ApiClientError('読み上げるテキストがありません。', 400, 'empty_script');
  }

  let directError: unknown = null;
  try {
    return await requestSpeechDirectAll(segments, params);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    if (!looksLikeCorsFailure(error)) throw error;
    directError = error;
  }

  // 静的エクスポート（GitHub Pages）にはサーバーAPIが無いので直接呼び出しのみ
  if (IS_STATIC_EXPORT) {
    throw directError ?? new ApiClientError('ブラウザから音声合成APIに接続できませんでした。', 0, 'direct_network_error');
  }

  try {
    return await requestSpeechViaServer(segments, params);
  } catch (error) {
    if (error instanceof ApiClientError && error.code === 'network_error' && directError) {
      throw directError;
    }
    throw error;
  }
}

/** WAV バイナリから再生時間（秒）を計算する。 */
export function durationOfWav(bytes: Uint8Array): number | undefined {
  return wavDurationSec(bytes);
}
