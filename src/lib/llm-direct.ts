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
import { LENGTH_TARGET_CHARS } from './defaults';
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
  /** ストリーミング受信した文字数（進捗表示用） */
  onDelta?: (chars: number) => void;
  /** 応答がこれだけ無ければ打ち切る（既定 45 秒）。 */
  idleTimeoutMs?: number;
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
    return new ApiClientError(
      `APIの無料枠の上限（回数/分）に達しました。少し待つか、別のモデルへ切り替えてください。 ${trimmed}`.trim(),
      429,
      'rate_limited',
    );
  }
  if (status === 503 || status === 502 || status === 500) {
    return new ApiClientError(
      `AIプロバイダーが混雑しています（HTTP ${status}）。少し待って再試行してください。 ${trimmed}`.trim(),
      503,
      'provider_unavailable',
    );
  }
  if (status === 404) {
    return new ApiClientError(`モデルまたはエンドポイントが見つかりません。モデル名を確認してください。 ${trimmed}`.trim(), 404, 'not_found');
  }
  if (status === 400) {
    return new ApiClientError(`リクエストが受け付けられませんでした。 ${trimmed}`.trim(), 400, 'bad_request');
  }
  return new ApiClientError(`台本生成APIでエラーが発生しました（HTTP ${status}）。 ${trimmed}`.trim(), 502, 'provider_error');
}

const DEFAULT_IDLE_TIMEOUT_MS = 45_000;

/**
 * OpenAI 互換の SSE ストリーム（data: {...}\n\n）を読み、delta.content を連結して返す。
 * 最初の delta が来たら onFirstDelta を呼ぶ。累積文字数を onDelta に通知する。
 */
async function readSseContent(
  response: Response,
  onDelta: ((chars: number) => void) | undefined,
  idle: { arm: () => void; disarm: () => void },
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new ApiClientError('台本生成APIの応答ストリームを読み取れませんでした。', 502, 'empty_response');
  }
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      idle.arm();
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let chunk: any;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = chunk?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          content += delta;
          onDelta?.(content.length);
        } else if (typeof chunk?.choices?.[0]?.text === 'string') {
          content += chunk.choices[0].text;
          onDelta?.(content.length);
        }
      }
    }
    // 残りバッファに data: があれば処理
    const tail = buffer.trim();
    if (tail.startsWith('data:')) {
      const data = tail.slice(5).trim();
      if (data && data !== '[DONE]') {
        try {
          const chunk = JSON.parse(data);
          const delta = chunk?.choices?.[0]?.delta?.content ?? chunk?.choices?.[0]?.text;
          if (typeof delta === 'string') {
            content += delta;
            onDelta?.(content.length);
          }
        } catch {
          // ignore
        }
      }
    }
  } finally {
    idle.disarm();
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  return content;
}

/**
 * ブラウザから直接 /chat/completions を呼び出して台本を生成する。
 *
 * - stream: true で SSE 受信し、文字数が増えるたびに onDelta を呼ぶ
 * - 上流が応答を返さないまま idleTimeoutMs を超えたら必ず打ち切る（無限待ち防止）
 * - 失敗した場合は ApiClientError（または AbortError）を投げる
 */
export async function requestScriptDirect(params: DirectScriptParams): Promise<DirectScriptResult> {
  const endpoint = chatEndpointFor(params.provider, params.baseUrl);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.apiKey.trim()) headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  const idleTimeoutMs = params.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  const body: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: 'system', content: buildSystemPrompt(params.style, params.length) },
      { role: 'user', content: buildUserPrompt(params) },
    ],
    temperature: 0.6,
    // 台本の目標文字数から上限を決める（長引き・過剰生成の防止）
    max_tokens: Math.min(12000, Math.round(LENGTH_TARGET_CHARS[params.length] * 2.2) + 600),
    response_format: { type: 'json_object' },
    stream: true,
  };
  // Gemini 4 系は thinking が既定 high で、思考トークンが出力に含まれて応答が大幅に遅くなる。
  // 台本生成は推論タスクではないので low に抑える（誤りは 400 時に reasoning_effort を外して再試行）。
  if (params.provider === 'gemini') {
    body.reasoning_effort = 'low';
  }
  const retryBody: Record<string, unknown> = { ...body };
  delete (retryBody as { response_format?: unknown }).response_format;

  // 親の中断 (中止ボタン) と無応答タイムアウトを1つの AbortController にまとめる
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, idleTimeoutMs);
  };
  const disarm = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const onParentAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) controller.abort();
    else params.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const idle = { arm, disarm };

  const timeoutError = () =>
    new ApiClientError(
      `台本生成APIから${Math.round(idleTimeoutMs / 1000)}秒間応答がありませんでした。無料枠の混雑・回数制限、またはネットワークの影響が考えられます。少し待って再試行するか、設定でモデルを変えてみてください。`,
      504,
      'timeout',
    );

  try {
    arm();
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) throw timeoutError();
      if (params.signal?.aborted) throw error;
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      // CORS エラーもここに来る（ブラウザは詳細を隠すため TypeError: Failed to fetch）
      throw new ApiClientError(
        'ブラウザからAIプロバイダーに接続できませんでした（ネットワークまたはCORSの制限）。',
        0,
        'direct_network_error',
      );
    }
    arm();
    const contentType = response.headers.get('content-type') ?? '';

    if (!response.ok) {
      const rawText = await response.text().catch(() => '');
      // response_format / stream 非対応の互換API向けに1回だけ再試行
      if (
        response.status === 400 &&
        /response_format|json_object|json mode|stream|reasoning_effort|thinking/i.test(rawText)
      ) {
        const fallbackBody = { ...retryBody };
        delete (fallbackBody as { stream?: unknown }).stream;
        delete (fallbackBody as { reasoning_effort?: unknown }).reasoning_effort;
        arm();
        let retry: Response;
        try {
          retry = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(fallbackBody),
            signal: controller.signal,
          });
        } catch (error) {
          if (timedOut) throw timeoutError();
          if (params.signal?.aborted) throw error;
          if (error instanceof DOMException && error.name === 'AbortError') throw error;
          throw new ApiClientError('AIプロバイダーへの再接続に失敗しました。', 0, 'direct_network_error');
        }
        const retryText = await retry.text().catch(() => '');
        let retryPayload: any = null;
        try {
          retryPayload = JSON.parse(retryText);
        } catch {
          // 非JSON
        }
        if (retry.ok) {
          const content = extractContent(retryPayload);
          if (content) return finishScript(content, retryPayload, params);
          throw new ApiClientError('台本生成APIからテキストが返りませんでした。', 502, 'empty_response');
        }
        throw mapProviderHttpError(retry.status, providerErrorMessage(retryPayload) || retryText.slice(0, 300));
      }
      let payload: any = null;
      try {
        payload = JSON.parse(rawText);
      } catch {
        // 非JSON
      }
      throw mapProviderHttpError(response.status, providerErrorMessage(payload) || rawText.slice(0, 300));
    }

    // SSE ストリーミング
    if (contentType.includes('text/event-stream')) {
      let content: string;
      try {
        content = await readSseContent(response, params.onDelta, idle);
      } catch (error) {
        if (timedOut) throw timeoutError();
        if (params.signal?.aborted) throw error;
        if (error instanceof ApiClientError) throw error;
        throw new ApiClientError('台本生成APIのストリーム受信に失敗しました。', 502, 'stream_error');
      }
      if (!content) {
        throw new ApiClientError('台本生成APIからテキストが返りませんでした。', 502, 'empty_response');
      }
      return finishScript(content, null, params);
    }

    // 非ストリーミング JSON
    const rawText = await response.text().catch(() => '');
    let payload: any = null;
    try {
      payload = JSON.parse(rawText);
    } catch {
      // 非JSON
    }
    const content = extractContent(payload);
    if (!content) {
      throw new ApiClientError('台本生成APIからテキストが返りませんでした。', 502, 'empty_response');
    }
    return finishScript(content, payload, params);
  } catch (error) {
    if (timedOut && !(error instanceof ApiClientError)) throw timeoutError();
    throw error;
  } finally {
    disarm();
    if (params.signal) params.signal.removeEventListener('abort', onParentAbort);
  }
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
