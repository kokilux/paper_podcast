import type { LlmProvider, PaperMeta, ScriptLength, ScriptStyle } from '../types';
import { buildSystemPrompt, buildUserPrompt } from '../shared/prompts';
import { LENGTH_TARGET_CHARS } from '../defaults';

export interface LlmCallInput {
  provider: LlmProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  text: string;
  meta: PaperMeta;
  style: ScriptStyle;
  length: ScriptLength;
  /** response_format を付けずに呼ぶ（非対応ゲートウェイ向けの再試行用） */
  jsonMode?: boolean;
  /** reasoning_effort を付けずに呼ぶ（未対応モデル向けの再試行用） */
  noReasoningEffort?: boolean;
}

export interface LlmCallResult {
  content: string;
  model: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export class ProviderError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'provider_error') {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.code = code;
  }
}

/** プロバイダーごとの既定の OpenAI 互換エンドポイント。 */
export function resolveChatBaseUrl(provider: LlmProvider, baseUrl?: string): string {
  const custom = baseUrl?.trim();
  if (custom) return custom.replace(/\/+$/, '');
  switch (provider) {
    case 'gemini':
      return 'https://generativelanguage.googleapis.com/v1beta/openai';
    case 'openai':
      return 'https://api.openai.com/v1';
    default:
      throw new ProviderError('カスタムプロバイダーのベースURLを設定してください。', 400, 'missing_base_url');
  }
}

/** OpenAI 互換の /chat/completions を呼び出す。 */
export async function callChatCompletion(input: LlmCallInput): Promise<LlmCallResult> {
  const baseUrl = resolveChatBaseUrl(input.provider, input.baseUrl);
  const endpoint = `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.apiKey.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`;

  const body: Record<string, unknown> = {
    model: input.model,
    messages: [
      { role: 'system', content: buildSystemPrompt(input.style, input.length) },
      { role: 'user', content: buildUserPrompt(input) },
    ],
    temperature: 0.6,
    max_tokens: Math.min(12000, Math.round(LENGTH_TARGET_CHARS[input.length] * 2.2) + 600),
  };
  if (input.jsonMode !== false) {
    body.response_format = { type: 'json_object' };
  }
  // Gemini 4 系の thinking 既定値は high で応答が遅くなるため low に抑える
  if (input.provider === 'gemini' && !input.noReasoningEffort) {
    body.reasoning_effort = 'low';
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProviderError(`台本生成APIに接続できませんでした: ${reason}`, 502, 'network_error');
  }

  const rawText = await response.text();
  let payload: any = null;
  try {
    payload = JSON.parse(rawText);
  } catch {
    // 非 JSON 応答
  }

  if (!response.ok) {
    // response_format 非対応のゲートウェイ向けに一度だけ再試行
    if (
      input.jsonMode !== false &&
      response.status === 400 &&
      /response_format|json_object|json mode/i.test(rawText)
    ) {
      return callChatCompletion({ ...input, jsonMode: false });
    }
    if (
      !input.noReasoningEffort &&
      response.status === 400 &&
      /reasoning_effort|thinking/i.test(rawText)
    ) {
      return callChatCompletion({ ...input, noReasoningEffort: true });
    }
    const detail = describeProviderError(payload) || rawText.slice(0, 300);
    throw mapHttpError(response.status, detail);
  }

  const content = extractContent(payload);
  if (!content) {
    throw new ProviderError('台本生成APIからテキストが返りませんでした。', 502, 'empty_response');
  }

  return {
    content,
    model: typeof payload?.model === 'string' ? payload.model : input.model,
    usage: {
      inputTokens: payload?.usage?.prompt_tokens,
      outputTokens: payload?.usage?.completion_tokens,
    },
  };
}

function extractContent(payload: any): string | null {
  const choice = payload?.choices?.[0];
  if (!choice) return null;
  const content = choice?.message?.content;
  if (typeof content === 'string') return content;
  // マルチパート形式のコンテンツ
  if (Array.isArray(content)) {
    const joined = content
      .map((part: any) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('');
    return joined || null;
  }
  if (typeof choice?.text === 'string') return choice.text;
  return null;
}

function describeProviderError(payload: any): string {
  if (!payload) return '';
  if (typeof payload.error === 'string') return payload.error;
  if (typeof payload.error?.message === 'string') return payload.error.message;
  if (typeof payload.message === 'string') return payload.message;
  if (typeof payload.detail === 'string') return payload.detail;
  return '';
}

function mapHttpError(status: number, detail: string): ProviderError {
  const trimmed = detail.replace(/\s+/g, ' ').slice(0, 240);
  if (status === 401 || status === 403) {
    return new ProviderError(`APIキーが拒否されました（認証エラー）。キーを確認してください。 ${trimmed}`.trim(), 401, 'auth_error');
  }
  if (status === 429) {
    return new ProviderError('APIの利用上限に達しました。しばらく待つか、プランを確認してください。', 429, 'rate_limited');
  }
  if (status === 404) {
    return new ProviderError(`モデルまたはエンドポイントが見つかりません。モデル名・ベースURLを確認してください。 ${trimmed}`.trim(), 404, 'not_found');
  }
  if (status === 400) {
    return new ProviderError(`リクエストが受け付けられませんでした。 ${trimmed}`.trim(), 400, 'bad_request');
  }
  return new ProviderError(`台本生成APIでエラーが発生しました（HTTP ${status}）。 ${trimmed}`.trim(), 502, 'provider_error');
}
