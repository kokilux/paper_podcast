/**
 * ブラウザから AI プロバイダーを直接呼び出すクライアント。
 *
 * なぜ直接呼ぶのか:
 * - API キーはユーザーのブラウザにしか存在しない（BYOK）ため、サーバー経由にする必然性がない
 * - サーバー（Vercel リージョンやサンドボックス）からプロバイダーへ到達できない環境でも動作する
 * - ブラウザ→プロバイダー間は HTTPS で保護され、キーは Google/OpenAI にのみ送られる
 *
 * カスタム（OpenAI互換ゲートウェイ）など CORS 非対応の接続先は、
 * サーバー経由（/api/script）にフォールバックする。
 */

import type { LlmProvider, PaperMeta, PodcastScript, ScriptLength, ScriptStyle } from './types';
import { buildSystemPrompt, buildUserPrompt } from './shared/prompts';
import { extractJsonObject } from './shared/prompts';
import { normalizeScript } from './shared/schema';
import { ApiClientError } from './errors';

export interface DirectScriptParams {
  text: string;
  meta: PaperMeta;
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  style: ScriptStyle;
  length: ScriptLength;
  signal?: AbortSignal;
}

export interface DirectScriptResult {
  script: PodcastScript;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

/** OpenAI 互換のチャットエンドポイント URL を組み立てる。 */
export function chatEndpointFor(provider: LlmProvider, baseUrl?: string): string {
  const custom = baseUrl?.trim();
  let base: string;
  if (custom) {
    base = custom.replace(/\/+$/, '');
  } else if (provider === 'gemini') {
    base = 'https://generativelanguage.googleapis.com/v1beta/openai';
  } else if (provider === 'openai') {
    base = 'https://api.openai.com/v1';
  } else {
    throw new ApiClientError('カスタムプロバイダーのベースURLを設定してください。', 400, 'missing_base_url');
  }
  return `${base}/chat/completions`;
}

function extractContent(payload: any): string | null {
  const choice = payload?.choices?.[0];
  if (!choice) return null;
  const content = choice?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const joined = content
      .map((part: any) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
    return joined || null;
  }
  if (typeof choice?.text === 'string') return choice.text;
  return null;
}

function providerErrorMessage(payload: any): string {
  if (!payload) return '';
  if (typeof payload.error === 'string') return payload.error;
  if (typeof payload.error?.message === 'string') return payload.error.message;
  if (typeof payload.message === 'string') return payload.message;
  return '';
}

function mapProviderHttpError(status: number, detail: string): ApiClientError {
  const trimmed = detail.replace(/\s+/g, ' ').slice(0, 240);
  if (status === 401 || status === 403) {
    return new ApiClientError(`APIキーが拒否されました（認証エラー）。キーを確認してください。 ${trimmed}`.trim(), 401, 'auth_error');
  }
  if (status === 429) {
    return new ApiClientError('APIの利用上限に達しました。しばらく待つか、プランを確認してください。', 429, 'rate_limited');
  }
  if (status === 404) {
    return new ApiClientError(`モデルまたはエンドポイントが見つかりません。モデル名を確認してください。 ${trimmed}`.trim(), 404, 'not_found');
  }
  if (status === 400) {
    return new ApiClientError(`リクエストが受け付けられませんでした。 ${trimmed}`.trim(), 400, 'bad_request');
  }
  return new ApiClientError(`台本生成APIでエラーが発生しました（HTTP ${status}）。 ${trimmed}`.trim(), 502, 'provider_error');
}

/**
 * ブラウザから直接 /chat/completions を呼び出して台本を生成する。
 * 失敗した場合は ApiClientError（または AbortError）を投げる。
 */
export async function requestScriptDirect(params: DirectScriptParams): Promise<DirectScriptResult> {
  const endpoint = chatEndpointFor(params.provider, params.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey.trim()) headers.Authorization = `Bearer ${params.apiKey.trim()}`;

  const body: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: 'system', content: buildSystemPrompt(params.style, params.length) },
      { role: 'user', content: buildUserPrompt(params) },
    ],
    temperature: 0.6,
    response_format: { type: 'json_object' },
  };

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: params.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    // CORS エラーもここに来る（ブラウザは詳細を隠すため TypeError: Failed to fetch）
    throw new ApiClientError(
      'ブラウザからAIプロバイダーに接続できませんでした（ネットワークまたはCORSの制限）。',
      0,
      'direct_network_error',
    );
  }

  const rawText = await response.text();
  let payload: any = null;
  try {
    payload = JSON.parse(rawText);
  } catch {
    // 非JSON
  }

  if (!response.ok) {
    // response_format 非対応の互換API向けに1回だけ再試行
    if (response.status === 400 && /response_format|json_object|json mode/i.test(rawText)) {
      const retryBody = { ...body };
      delete (retryBody as { response_format?: unknown }).response_format;
      let retry: Response;
      try {
        retry = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(retryBody),
          signal: params.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        throw new ApiClientError('AIプロバイダーへの再接続に失敗しました。', 0, 'direct_network_error');
      }
      if (retry.ok) {
        const retryPayload = await retry.json().catch(() => null);
        const content = extractContent(retryPayload);
        if (content) return finishScript(content, retryPayload, params);
      }
      const retryText = await retry.text().catch(() => '');
      throw mapProviderHttpError(retry.status, retryText.slice(0, 300));
    }
    throw mapProviderHttpError(response.status, providerErrorMessage(payload) || rawText.slice(0, 300));
  }

  const content = extractContent(payload);
  if (!content) {
    throw new ApiClientError('台本生成APIからテキストが返りませんでした。', 502, 'empty_response');
  }
  return finishScript(content, payload, params);
}

function finishScript(content: string, payload: any, params: DirectScriptParams): DirectScriptResult {
  let raw: unknown;
  try {
    raw = extractJsonObject(content);
  } catch {
    throw new ApiClientError('AIの応答から台本のJSONを抽出できませんでした。もう一度お試しください。', 502, 'invalid_json');
  }
  const script = normalizeScript(raw, params.meta.title || '論文ポッドキャスト');
  return {
    script,
    model: typeof payload?.model === 'string' ? payload.model : params.model,
    usage: {
      inputTokens: payload?.usage?.prompt_tokens,
      outputTokens: payload?.usage?.completion_tokens,
    },
  };
}
